import type mysql from "mysql2/promise";
import { createFinanceEntry, ENCAISSEMENT_SQL } from "./admin-db";
import type { AdminPermissions } from "./admin-permissions";
import { hasCaisse } from "./caisse-acces";
import { CLOTURE_MODES, MOUVEMENTS_SQL, ensureCloturesSchema, getAttendu } from "./clotures";
import type { ClotureMode } from "./clotures";
import { CreanceError, inTransaction } from "./creances";
import { db } from "./db";
import { lirePlannings } from "./presence";
import { lundiDe, plusJours, rappelDe, type Rappel } from "./semaine-caisse";

// One cash till per seller. `null` is the main till, which also holds everything recorded
// before the tills existed. The balance always comes from finance_entries.

export type CaisseId = number | null;

export interface CaisseResume {
  id:         CaisseId;
  nom:        string;
  solde:      number; // cash
  en_attente: number; // handed over, not confirmed yet: still in the balance
  /** Today for the main till, the week from Monday for a seller */
  periode: {
    debut:         number;
    ventes:        number; // cash, sales of the period only
    encaissements: number; // cash, received for older sales
    encaissements_autres: number; // same, other ways of paying: part of autres_modes
    autres_modes:  number;
    virement:      number; // part of autres_modes
    paiements:     number;
    depenses:      number; // cash
    depenses_autres: number; // paid from the shared accounts
    nb_depenses:   number;
    transferts:    number; // cash in minus cash out, between accounts
    autres:        number; // handovers, and for the main till manual entries
  };
  /** Monday of the week shown; null for the main till, which goes by the day */
  semaine:          string | null;
  /** What the seller still has to do for the week that ends */
  rappel:           Rappel | null;
  derniere_cloture: { created_at: string; ecart: number } | null;
  /** Main till: last day on which handovers were received */
  remises_recues:   { jour: string; montant: number } | null;
}

/** One account as a seller sees it: their own cash, or an account shared by the whole shop. */
export interface CompteVendeur {
  mode:       ClotureMode;
  disponible: number; // shared account: what it holds, everybody included
  // Done by this seller since Monday
  entrees:    number; // cancelled sales deducted
  sorties:    number;
}

/** What a seller did on one account. A transfer shows on both accounts, with its sign on each. */
export interface Operation {
  id:          number;
  genre:       "vente" | "annulation" | "encaissement" | "rentree" | "depense" | "transfert" | "remise" | "don";
  date_entree: string;
  created_at:  string;
  client:      string | null;
  reference:   string | null;
  categorie:   string | null;
  description: string | null;
  autre:       ClotureMode | null; // transfer: the account on the other side
  montant:     number; // signed
}

export interface Remise {
  id:         number;
  created_at: string;
  staff_id:   number;
  staff_nom:  string;
  montant:    number;
  note:       string | null;
  statut:     "attente" | "recue" | "refusee";
  traite_par: string | null;
}

export interface VenteCaisse {
  id:          number;
  date_entree: string;
  created_at:  string;
  client:      string;
  reference:   string;
  mode:        string;
  montant:     number;
}

export const PAGE = 50;

// ─── Schema ───────────────────────────────────────────────────────────────────

let schemaReady: Promise<void> | null = null;

export function ensureCaissesSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  await ensureCloturesSchema(); // also adds finance_entries.caisse_id
  await db.execute(`
    CREATE TABLE IF NOT EXISTS caisse_remises (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      created_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      staff_id         INT           NOT NULL,
      staff_nom        VARCHAR(150)  NOT NULL,
      montant          DECIMAL(15,2) NOT NULL,
      note             VARCHAR(500)  NULL,
      statut           ENUM('attente','recue','refusee') NOT NULL DEFAULT 'attente',
      traite_le        DATETIME      NULL,
      traite_par       VARCHAR(150)  NULL,
      finance_entry_id INT           NULL,
      INDEX idx_cr_statut (statut),
      INDEX idx_cr_staff (staff_id),
      INDEX idx_cr_entry (finance_entry_id)
    )
  `);
  // Reminders already sent, so that none is sent twice
  await db.execute(`
    CREATE TABLE IF NOT EXISTS caisse_rappels (
      staff_id   INT         NOT NULL,
      semaine    DATE        NOT NULL,
      etape      VARCHAR(10) NOT NULL,
      created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (staff_id, semaine, etape)
    )
  `);
}

// ─── Reads ────────────────────────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10); // Lomé is on UTC all year

const parsePermissions = (value: unknown): AdminPermissions | null => {
  if (typeof value !== "string") return (value as AdminPermissions | null) ?? null;
  try { return JSON.parse(value); } catch { return null; }
};

/** The main till first, then every active seller, and anyone whose till still holds cash. */
export async function listCaisses(): Promise<CaisseResume[]> {
  await ensureCaissesSchema();
  const maintenant = new Date().toISOString().slice(0, 16).replace("T", " ");
  const jour = maintenant.slice(0, 10), lundi = lundiDe(jour), precedent = plusJours(lundi, -7);
  // First day shown: today for the main till, Monday for a seller
  const depuis = (caisse: string) => `BETWEEN IF(${caisse} IS NULL, ?, ?) AND ?`, bornes = [jour, lundi, jour];
  const cash = "COALESCE(e.mode_paiement, 'especes') = 'especes'";
  const [[equipe], [soldes], [jours], [recus], [clotures], [attentes], [recues], plannings] = await Promise.all([
    db.query<mysql.RowDataPacket[]>("SELECT id, nom, actif, permissions FROM utilisateurs ORDER BY nom"),
    db.query<mysql.RowDataPacket[]>(
      `SELECT caisse, SUM(montant) AS solde, SUM(IF(date_entree ${depuis("caisse")}, montant, 0)) AS net,
              SUM(date_entree BETWEEN ? AND ?) AS actif, SUM(date_entree >= ? AND date_entree < ?) AS actif_avant
       FROM (${MOUVEMENTS_SQL}) m WHERE mode = 'especes' GROUP BY caisse`, [...bornes, lundi, jour, precedent, lundi]
    ),
    db.query<mysql.RowDataPacket[]>(
      `SELECT e.caisse_id AS caisse,
              SUM(IF(e.type = 'vente' AND ${cash} AND NOT ${ENCAISSEMENT_SQL}, e.montant, 0)) AS ventes,
              SUM(IF(${ENCAISSEMENT_SQL} AND ${cash}, e.montant, 0)) AS encaissements,
              SUM(IF(${ENCAISSEMENT_SQL} AND NOT (${cash}), e.montant, 0)) AS encaissements_autres,
              SUM(IF(e.type = 'vente' AND NOT (${cash}), e.montant, 0)) AS autres_modes,
              SUM(IF(e.type = 'vente' AND e.mode_paiement = 'virement_bancaire', e.montant, 0)) AS virement,
              SUM(e.type = 'vente' AND e.montant > 0 AND NOT ${ENCAISSEMENT_SQL}) AS paiements,
              SUM(IF(e.type = 'depense' AND ${cash}, e.montant, 0)) AS depenses,
              SUM(IF(e.type = 'depense' AND NOT (${cash}), e.montant, 0)) AS depenses_autres,
              SUM(e.type = 'depense') AS nb_depenses,
              SUM(IF(e.type = 'transfert', IF(e.compte_destination = 'especes' AND e.caisse_destination IS NULL, e.montant, 0) - IF(${cash}, e.montant, 0), 0)) AS transferts,
              SUM(IF(e.type = 'transfert' AND ${cash} AND e.compte_destination = 'especes' AND e.caisse_destination IS NULL, e.montant, 0)) AS remises
       FROM finance_entries e LEFT JOIN factures f ON f.id = e.facture_id WHERE e.date_entree ${depuis("e.caisse_id")} GROUP BY e.caisse_id`, bornes
    ),
    // Cash given by the main till: the entry belongs to the one that gives
    db.query<mysql.RowDataPacket[]>(
      `SELECT caisse_destination AS caisse, SUM(montant) AS montant FROM finance_entries
       WHERE type = 'transfert' AND caisse_destination IS NOT NULL AND date_entree BETWEEN ? AND ? GROUP BY caisse_destination`, [lundi, jour]
    ),
    db.query<mysql.RowDataPacket[]>(
      `SELECT c.caisse_id AS caisse, c.created_at, SUM(m.compte - m.attendu) AS ecart
       FROM caisse_clotures c JOIN caisse_cloture_montants m ON m.cloture_id = c.id
       WHERE c.id IN (SELECT MAX(id) FROM caisse_clotures GROUP BY caisse_id)
       GROUP BY c.id, c.caisse_id, c.created_at`
    ),
    db.query<mysql.RowDataPacket[]>("SELECT staff_id, SUM(montant) AS montant FROM caisse_remises WHERE statut = 'attente' GROUP BY staff_id"),
    db.query<mysql.RowDataPacket[]>(
      `SELECT DATE_FORMAT(traite_le, '%Y-%m-%d') AS jour, SUM(montant) AS montant
       FROM caisse_remises WHERE statut = 'recue' GROUP BY jour ORDER BY jour DESC LIMIT 1`
    ),
    lirePlannings(precedent, plusJours(lundi, 6)),
  ]);

  const find = (rows: mysql.RowDataPacket[], id: CaisseId) => rows.find(r => (r.caisse === null ? null : Number(r.caisse)) === id);
  const resume = (id: CaisseId, nom: string): CaisseResume => {
    const s = find(soldes, id), j = find(jours, id), c = find(clotures, id);
    const solde = Number(s?.solde ?? 0), net = Number(s?.net ?? 0);
    const ventes = Number(j?.ventes ?? 0), encaissements = Number(j?.encaissements ?? 0), depenses = Number(j?.depenses ?? 0);
    const transferts = Number(j?.transferts ?? 0) + Number(find(recus, id)?.montant ?? 0); // a handover, from cash to cash, counts for nothing here
    const en_attente = Number(attentes.find(a => Number(a.staff_id) === id)?.montant ?? 0);
    return {
      id, nom, solde, en_attente,
      semaine: id === null ? null : lundi,
      rappel:  id === null ? null : rappelDe({
        maintenant, dispo: solde - en_attente,
        avant:       solde - net - Number(j?.remises ?? 0) - en_attente,
        planning:    plannings.get(id) ?? { horaires: [], conges: [] },
        cloture_le:  c ? new Date(c.created_at).toISOString().slice(0, 10) : null,
        actif:       Number(s?.actif ?? 0) > 0,
        actif_avant: Number(s?.actif_avant ?? 0) > 0,
      }),
      periode: {
        debut:        solde - net,
        ventes, encaissements, depenses, transferts,
        encaissements_autres: Number(j?.encaissements_autres ?? 0),
        autres_modes: Number(j?.autres_modes ?? 0),
        virement:     Number(j?.virement ?? 0),
        paiements:    Number(j?.paiements ?? 0),
        depenses_autres: Number(j?.depenses_autres ?? 0),
        nb_depenses:  Number(j?.nb_depenses ?? 0),
        autres:       net - ventes - encaissements + depenses - transferts,
      },
      derniere_cloture: c ? { created_at: c.created_at, ecart: Number(c.ecart) } : null,
      remises_recues:   id === null && recues[0] ? { jour: String(recues[0].jour), montant: Number(recues[0].montant) } : null,
    };
  };

  return [
    resume(null, "Caisse principale"),
    ...equipe
      .map(u => ({ caisse: resume(Number(u.id), String(u.nom)), active: !!u.actif && hasCaisse("staff", parsePermissions(u.permissions)) }))
      .filter(({ caisse, active }) => active || Math.abs(caisse.solde) >= 0.01 || caisse.en_attente > 0)
      .map(({ caisse }) => caisse),
  ];
}

const compteSql = (column: string) => `IF(e.${column} = 'tmoney', 'mix_by_yas', COALESCE(e.${column}, 'especes'))`;

/** Everything one seller did, on every account. Its cash lines add up to the balance of the till. Takes the seller twice. */
const OPERATIONS_SQL = `
  SELECT e.id, e.type, e.date_entree, e.created_at, e.categorie, e.description, e.facture_id, FALSE AS don,
         ${compteSql("mode_paiement")} AS mode, IF(e.type = 'transfert', ${compteSql("compte_destination")}, NULL) AS autre,
         IF(e.type IN ('caisse', 'rentree', 'vente'), e.montant, -e.montant) AS montant
  FROM finance_entries e WHERE e.caisse_id = ?
  UNION ALL
  SELECT e.id, e.type, e.date_entree, e.created_at, e.categorie, e.description, e.facture_id, e.caisse_destination IS NOT NULL,
         ${compteSql("compte_destination")}, ${compteSql("mode_paiement")}, e.montant
  FROM finance_entries e
  WHERE e.type = 'transfert' AND e.compte_destination IS NOT NULL
    AND COALESCE(e.caisse_destination, IF(${compteSql("mode_paiement")} = 'especes' AND e.compte_destination = 'especes', NULL, e.caisse_id)) = ?`;

/** The accounts of a seller: what each holds, and what they did on it this week. */
export async function listComptesVendeur(staffId: number): Promise<CompteVendeur[]> {
  await ensureCaissesSchema();
  const jour = today();
  const [caisse, boutique, [rows]] = await Promise.all([
    getAttendu(staffId),
    getAttendu(null),
    db.query<mysql.RowDataPacket[]>(
      `SELECT mode, SUM(IF(type = 'vente' OR montant > 0, montant, 0)) AS entrees, SUM(IF(type <> 'vente' AND montant < 0, -montant, 0)) AS sorties
       FROM (${OPERATIONS_SQL}) o WHERE date_entree BETWEEN ? AND ? GROUP BY mode`, [staffId, staffId, lundiDe(jour), jour]
    ),
  ]);
  return CLOTURE_MODES.map(mode => {
    const r = rows.find(row => row.mode === mode);
    return { mode, disponible: (mode === "especes" ? caisse : boutique)[mode], entrees: Number(r?.entrees ?? 0), sorties: Number(r?.sorties ?? 0) };
  });
}

export async function listOperations(staffId: number, mode: ClotureMode, offset: number): Promise<{ items: Operation[]; total: number }> {
  await ensureCaissesSchema();
  const params = [staffId, staffId, mode];
  const [[rows], [[count]]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT e.*, ${ENCAISSEMENT_SQL} AS encaissement, f.reference, f.client_nom
       FROM (${OPERATIONS_SQL}) e LEFT JOIN factures f ON f.id = e.facture_id
       WHERE e.mode = ? ORDER BY e.date_entree DESC, e.id DESC LIMIT ${PAGE} OFFSET ${Number(offset)}`, params
    ),
    db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS total FROM (${OPERATIONS_SQL}) e WHERE e.mode = ?`, params),
  ]);
  const genre = (r: mysql.RowDataPacket): Operation["genre"] => {
    if (r.type === "vente")     return r.encaissement ? "encaissement" : Number(r.montant) < 0 ? "annulation" : "vente";
    if (r.type === "transfert") return r.don ? "don" : r.mode === r.autre ? "remise" : "transfert";
    return r.type === "depense" ? "depense" : "rentree";
  };
  return {
    total: Number(count.total),
    items: rows.map(r => ({
      id: Number(r.id), genre: genre(r), date_entree: r.date_entree, created_at: r.created_at,
      client: r.client_nom, reference: r.reference, categorie: r.categorie, description: r.description,
      autre: r.autre, montant: Number(r.montant),
    })),
  };
}

/** Payments of older sales are left out: they are in the list of income. */
export async function listVentesCaisse(caisse: CaisseId, offset: number): Promise<{ items: VenteCaisse[]; total: number }> {
  await ensureCaissesSchema();
  const from = `FROM finance_entries e LEFT JOIN factures f ON f.id = e.facture_id
    WHERE e.type = 'vente' AND e.caisse_id <=> ? AND NOT ${ENCAISSEMENT_SQL}`;
  const [[rows], [[count]]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(
      `SELECT e.id, e.date_entree, e.created_at, e.description, e.montant,
              IF(e.mode_paiement = 'tmoney', 'mix_by_yas', COALESCE(e.mode_paiement, 'especes')) AS mode,
              f.reference, f.client_nom
       ${from} ORDER BY e.date_entree DESC, e.id DESC LIMIT ${PAGE} OFFSET ${Number(offset)}`, [caisse]
    ),
    db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS total ${from}`, [caisse]),
  ]);
  return {
    total: Number(count.total),
    items: rows.map(r => ({
      id: Number(r.id), date_entree: r.date_entree, created_at: r.created_at,
      client:    r.client_nom || r.description || "Vente",
      reference: r.reference ?? "",
      mode:      String(r.mode),
      montant:   Number(r.montant),
    })),
  };
}

const toRemise = (r: mysql.RowDataPacket): Remise => ({
  id: Number(r.id), created_at: r.created_at, staff_id: Number(r.staff_id), staff_nom: r.staff_nom,
  montant: Number(r.montant), note: r.note, statut: r.statut, traite_par: r.traite_par,
});

/** Handovers of one seller, or of everyone for the main till that receives them. */
export async function listRemises(caisse: CaisseId, offset: number): Promise<{ items: Remise[]; total: number }> {
  await ensureCaissesSchema();
  const where  = caisse === null ? "" : "WHERE staff_id = ?";
  const params = caisse === null ? [] : [caisse];
  const [[rows], [[count]]] = await Promise.all([
    db.query<mysql.RowDataPacket[]>(`SELECT * FROM caisse_remises ${where} ORDER BY id DESC LIMIT ${PAGE} OFFSET ${Number(offset)}`, params),
    db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS total FROM caisse_remises ${where}`, params),
  ]);
  return { items: rows.map(toRemise), total: Number(count.total) };
}

export async function listRemisesEnAttente(): Promise<Remise[]> {
  await ensureCaissesSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT * FROM caisse_remises WHERE statut = 'attente' ORDER BY id");
  return rows.map(toRemise);
}

// ─── Write ────────────────────────────────────────────────────────────────────

/** The seller announces a handover. Neither till moves until an administrator confirms it. */
export async function remettre(staff: { id: number; nom: string }, montant: number, note: string | null): Promise<number> {
  await ensureCaissesSchema();
  return inTransaction(async conn => {
    // One handover at a time per seller, so that two of them cannot exceed the balance together
    await conn.query("SELECT id FROM utilisateurs WHERE id = ? FOR UPDATE", [staff.id]);
    const { especes } = await getAttendu(staff.id, conn);
    const [[attente]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT COALESCE(SUM(montant), 0) AS total FROM caisse_remises WHERE staff_id = ? AND statut = 'attente'", [staff.id]
    );
    if (montant > especes - Number(attente.total) + 0.01) {
      throw new CreanceError("Montant supérieur à l'argent disponible dans votre caisse.", 409);
    }
    const [result] = await conn.execute<mysql.ResultSetHeader>(
      "INSERT INTO caisse_remises (staff_id, staff_nom, montant, note) VALUES (?,?,?,?)", [staff.id, staff.nom, montant, note]
    );
    return result.insertId;
  });
}

/**
 * Transfer between accounts made by a seller: cash moves in or out of their own till, the
 * other accounts are shared. Refused beyond what the source account holds.
 */
export async function transferer(
  staff: { id: number; nom: string },
  data: { source: ClotureMode; destination: ClotureMode; montant: number; description: string | null; date_entree: string }
): Promise<number> {
  await ensureCaissesSchema();
  return inTransaction(async conn => {
    await lockCaisses(conn);
    const cash = data.source === "especes";
    let disponible = (await getAttendu(cash ? staff.id : null, conn))[data.source];
    if (cash) {
      const [[attente]] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT COALESCE(SUM(montant), 0) AS total FROM caisse_remises WHERE staff_id = ? AND statut = 'attente'", [staff.id]
      );
      disponible -= Number(attente.total);
    }
    if (data.montant > disponible + 0.01) {
      throw new CreanceError(cash ? "Montant supérieur à l'argent disponible dans votre caisse." : TROP_COMPTE, 409);
    }
    return createFinanceEntry({
      type:               "transfert",
      mode_paiement:      data.source,
      compte_destination: data.destination,
      description:        data.description,
      montant:            data.montant,
      date_entree:        data.date_entree,
      admin_id:           staff.id,
      admin_nom:          staff.nom,
      caisse_id:          staff.id,
    }, conn);
  });
}

/** One at a time for the whole team, and none during a handover: the accounts are shared. */
const lockCaisses = (conn: mysql.PoolConnection) => conn.query("SELECT id FROM utilisateurs ORDER BY id FOR UPDATE");

const TROP_COMPTE = "Montant supérieur à l'argent disponible sur ce compte.";

/**
 * Money given by an administrator to a seller, from the cash of the main till or from a shared
 * account. It always arrives in cash: the till of a seller holds nothing else.
 */
export async function donner(
  actor: { id: number; nom: string }, vendeurId: number,
  data: { source: ClotureMode; montant: number; description: string | null; date_entree: string }
): Promise<{ id: number; nom: string }> {
  await ensureCaissesSchema();
  return inTransaction(async conn => {
    await lockCaisses(conn);
    const [[vendeur]] = await conn.query<mysql.RowDataPacket[]>("SELECT nom, permissions FROM utilisateurs WHERE id = ? AND actif = 1", [vendeurId]);
    if (!vendeur || !hasCaisse("staff", parsePermissions(vendeur.permissions))) throw new CreanceError("Cette personne n'a pas de caisse.", 404);
    if (data.montant > (await getAttendu(null, conn))[data.source] + 0.01) {
      throw new CreanceError(data.source === "especes" ? "Montant supérieur à l'argent disponible dans la caisse principale." : TROP_COMPTE, 409);
    }
    const nom = String(vendeur.nom).trim();
    const id  = await createFinanceEntry({
      type:               "transfert",
      mode_paiement:      data.source,
      compte_destination: "especes",
      caisse_destination: vendeurId,
      description:        data.description ?? `Argent donné à ${nom}`,
      montant:            data.montant,
      date_entree:        data.date_entree,
      admin_id:           actor.id,
      admin_nom:          actor.nom,
    }, conn);
    return { id, nom };
  });
}

/** Expense a seller pays straight from a shared account. The cash of their till does not move. */
export async function depenserCompte(
  staff: { id: number; nom: string },
  data: { source: Exclude<ClotureMode, "especes">; montant: number; categorie: string | null; description: string | null; date_entree: string }
): Promise<number> {
  await ensureCaissesSchema();
  return inTransaction(async conn => {
    await lockCaisses(conn);
    if (data.montant > (await getAttendu(null, conn))[data.source] + 0.01) throw new CreanceError(TROP_COMPTE, 409);
    return createFinanceEntry({
      type:          "depense",
      mode_paiement: data.source,
      categorie:     data.categorie,
      description:   data.description,
      montant:       data.montant,
      date_entree:   data.date_entree,
      admin_id:      staff.id,
      admin_nom:     staff.nom,
      caisse_id:     staff.id,
    }, conn);
  });
}

/** Answer of an administrator. Once received, the cash moves from the seller's till to the main one. */
export async function repondreRemise(id: number, recu: boolean, actor: { id: number; nom: string }): Promise<void> {
  await ensureCaissesSchema();
  await inTransaction(async conn => {
    const [[remise]] = await conn.query<mysql.RowDataPacket[]>("SELECT * FROM caisse_remises WHERE id = ? FOR UPDATE", [id]);
    if (!remise) throw new CreanceError("Remise introuvable.", 404);
    if (remise.statut !== "attente") throw new CreanceError("Cette remise a déjà une réponse.", 409);
    const entryId = !recu ? null : await createFinanceEntry({
      type:               "transfert",
      mode_paiement:      "especes",
      compte_destination: "especes",
      description:        `Remise de ${remise.staff_nom}${remise.note ? ` – ${remise.note}` : ""}`,
      montant:            Number(remise.montant),
      date_entree:        today(),
      admin_id:           actor.id,
      admin_nom:          actor.nom,
      caisse_id:          Number(remise.staff_id),
    }, conn);
    await conn.execute(
      "UPDATE caisse_remises SET statut = ?, traite_le = NOW(), traite_par = ?, finance_entry_id = ? WHERE id = ?",
      [recu ? "recue" : "refusee", actor.nom, entryId, id]
    );
  });
}

/** True the first time only: the reminder is then to be sent. */
export async function noterRappel(staffId: number, semaine: string, etape: "fin" | "retard"): Promise<boolean> {
  const [result] = await db.execute<mysql.ResultSetHeader>("INSERT IGNORE INTO caisse_rappels (staff_id, semaine, etape) VALUES (?,?,?)", [staffId, semaine, etape]);
  return result.affectedRows > 0;
}

export async function isRemiseEntry(entryId: number): Promise<boolean> {
  await ensureCaissesSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT id FROM caisse_remises WHERE finance_entry_id = ?", [entryId]);
  return rows.length > 0;
}

/** Money given to a seller: deleted and done again rather than changed, so that the balance is checked. */
export async function isDonEntry(entryId: number): Promise<boolean> {
  await ensureCaissesSchema();
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT id FROM finance_entries WHERE id = ? AND caisse_destination IS NOT NULL", [entryId]);
  return rows.length > 0;
}

/** Money of a sale: only the sale itself may change it. */
export async function isVenteEntry(entryId: number): Promise<boolean> {
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT id FROM finance_entries WHERE id = ? AND type = 'vente'", [entryId]);
  return rows.length > 0;
}

/** Deleting the entry of a handover undoes it: the cash is back in the seller's till. */
export async function supprimerEcriture(entryId: number): Promise<void> {
  await ensureCaissesSchema();
  await inTransaction(async conn => {
    await conn.execute("UPDATE caisse_remises SET statut = 'refusee', finance_entry_id = NULL WHERE finance_entry_id = ?", [entryId]);
    await conn.execute("DELETE FROM finance_entries WHERE id = ?", [entryId]);
  });
}
