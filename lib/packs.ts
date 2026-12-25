import type mysql from "mysql2/promise";
import { CreanceError, inTransaction } from "./creances";
import { db } from "./db";
import { cleComposant, contenuPack, memeComposition, type Pack, type PackComposant, type PackDemande } from "./packs-regles";
import { prixVente } from "./ventes-regles";

// Packs of the shop: see packs-regles.ts for what a pack becomes once sold.

let schemaReady: Promise<void> | null = null;

export function ensurePacksSchema(): Promise<void> {
  schemaReady ??= createSchema().catch(err => { schemaReady = null; throw err; });
  return schemaReady;
}

async function createSchema(): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS packs (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      nom        VARCHAR(255)  NOT NULL,
      prix       DECIMAL(15,2) NOT NULL,
      actif      TINYINT(1)    NOT NULL DEFAULT 1,
      created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS pack_produits (
      pack_id    INT NOT NULL,
      produit_id INT NOT NULL,
      variant_id INT NOT NULL DEFAULT 0,
      qty        INT NOT NULL,
      ordre      INT NOT NULL DEFAULT 0,
      PRIMARY KEY (pack_id, produit_id, variant_id),
      CONSTRAINT fk_pack_produits FOREIGN KEY (pack_id) REFERENCES packs(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

type Executor = Pick<mysql.Connection, "query">;

async function readPacks(conn: Executor, where: string, params: unknown[] = []): Promise<Pack[]> {
  // A deleted product stays in the list: the pack must not be sold without it
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT k.id, k.nom, k.prix, k.actif, c.produit_id, c.variant_id, c.qty,
            COALESCE(IF(v.id IS NULL, p.nom, CONCAT(p.nom, ' — ', v.nom)), 'Produit supprimé') AS produit
     FROM packs k JOIN pack_produits c ON c.pack_id = k.id
     LEFT JOIN produits p ON p.id = c.produit_id LEFT JOIN product_variants v ON v.id = c.variant_id AND v.produit_id = c.produit_id
     WHERE ${where} ORDER BY k.nom, k.id, c.ordre`, params
  );
  const packs = new Map<number, Pack>();
  for (const r of rows) {
    const id   = Number(r.id);
    const pack = packs.get(id) ?? { id, nom: String(r.nom), prix: Number(r.prix), actif: Number(r.actif) === 1, composants: [] };
    pack.composants.push({ produit_id: Number(r.produit_id), variant_id: Number(r.variant_id) || null, qty: Number(r.qty), nom: String(r.produit) });
    packs.set(id, pack);
  }
  return [...packs.values()];
}

export async function listPacks({ actifs = false } = {}): Promise<Pack[]> {
  await ensurePacksSchema();
  return readPacks(db, actifs ? "k.actif = 1" : "TRUE");
}

/** Packs of a sale being saved, refused when they are no longer those of the seller's screen. */
export async function lirePacksVendus(conn: mysql.PoolConnection, demandes: PackDemande[]): Promise<{ pack: Pack; qty: number }[]> {
  if (demandes.length === 0) return [];
  const packs = await readPacks(conn, "k.id IN (?)", [demandes.map(d => d.pack_id)]);
  return demandes.map(d => {
    const pack = packs.find(p => p.id === d.pack_id);
    if (!pack?.actif) throw new CreanceError(`${pack ? `Le pack « ${pack.nom} »` : "Un pack de cette vente"} n'est plus en vente. Retirez-le puis réessayez.`, 409);
    if (Math.abs(pack.prix - d.prix) > 0.01 || !memeComposition(pack.composants, d.composants)) {
      throw new CreanceError(`Le pack « ${pack.nom} » a changé. Retirez-le, puis ajoutez-le de nouveau.`, 409);
    }
    return { pack, qty: d.qty };
  });
}

export type PackSaisi = Omit<Pack, "id" | "composants"> & { composants: Omit<PackComposant, "nom">[] };

/** Returns the pack before and after the change. */
export async function enregistrerPack(id: number | null, data: PackSaisi): Promise<{ avant: Pack | null; apres: Pack }> {
  await ensurePacksSchema();
  if (data.composants.reduce((s, c) => s + c.qty, 0) < 2) throw new CreanceError("Un pack contient au moins deux articles.");
  if (new Set(data.composants.map(cleComposant)).size !== data.composants.length) throw new CreanceError("Un produit est deux fois dans le pack : changez plutôt sa quantité.");

  return inTransaction(async conn => {
    const ids = data.composants.map(c => c.produit_id);
    const [produits] = await conn.query<mysql.RowDataPacket[]>("SELECT id, nom, prix_unitaire, remise FROM produits WHERE id IN (?)", [ids]);
    const [variants] = await conn.query<mysql.RowDataPacket[]>("SELECT id, produit_id, prix, remise FROM product_variants WHERE produit_id IN (?)", [ids]);
    let valeur = 0;
    for (const c of data.composants) {
      const produit = produits.find(p => Number(p.id) === c.produit_id);
      if (!produit) throw new CreanceError("Un produit du pack n'existe plus : retirez-le.", 409);
      const siens   = variants.filter(v => Number(v.produit_id) === c.produit_id);
      const variant = siens.find(v => Number(v.id) === c.variant_id);
      if (siens.length > 0 && !variant) throw new CreanceError(`Choisissez la variante de « ${produit.nom} ».`);
      if (siens.length === 0 && c.variant_id) throw new CreanceError(`« ${produit.nom} » n'a plus cette variante : retirez-la.`, 409);
      valeur += c.qty * prixVente({ prix_unitaire: Number(variant && Number(variant.prix) > 0 ? variant.prix : produit.prix_unitaire), remise: (variant ?? produit).remise });
    }
    if (data.actif && data.prix > valeur) throw new CreanceError(`Le pack coûte plus cher que ses produits séparés (${valeur.toLocaleString("fr-FR")} FCFA).`);

    let avant: Pack | null = null;
    let packId = id;
    if (packId) {
      const [[locked]] = await conn.execute<mysql.RowDataPacket[]>("SELECT id FROM packs WHERE id = ? FOR UPDATE", [packId]);
      if (!locked) throw new CreanceError("Ce pack n'existe plus.", 404);
      [avant] = await readPacks(conn, "k.id = ?", [packId]);
      await conn.execute("UPDATE packs SET nom = ?, prix = ?, actif = ? WHERE id = ?", [data.nom, data.prix, data.actif ? 1 : 0, packId]);
      await conn.execute("DELETE FROM pack_produits WHERE pack_id = ?", [packId]);
    } else {
      const [result] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO packs (nom, prix, actif) VALUES (?,?,?)", [data.nom, data.prix, data.actif ? 1 : 0]);
      packId = result.insertId;
    }
    await conn.query("INSERT INTO pack_produits (pack_id, produit_id, variant_id, qty, ordre) VALUES ?",
      [data.composants.map((c, i) => [packId, c.produit_id, c.variant_id ?? 0, c.qty, i])]);
    const [apres] = await readPacks(conn, "k.id = ?", [packId]);
    return { avant: avant ?? null, apres };
  });
}

/** Sales already made keep their lines: they do not depend on the pack. */
export async function supprimerPack(id: number): Promise<Pack> {
  await ensurePacksSchema();
  const [pack] = await readPacks(db, "k.id = ?", [id]);
  if (!pack) throw new CreanceError("Ce pack n'existe plus.", 404);
  await db.execute("DELETE FROM packs WHERE id = ?", [id]);
  return pack;
}

/** What changed, for the history of actions. */
export function direPack(avant: Pack | null, apres: Pack): string[] {
  const contenu = contenuPack(apres.composants);
  if (!avant) return [`Prix : ${apres.prix} FCFA`, `Contenu : ${contenu}`];
  return [
    ...(avant.nom !== apres.nom ? [`Nom : ${avant.nom} → ${apres.nom}`] : []),
    ...(avant.prix !== apres.prix ? [`Prix : ${avant.prix} → ${apres.prix} FCFA`] : []),
    ...(avant.actif !== apres.actif ? [apres.actif ? "Remis en vente" : "Retiré de la vente"] : []),
    ...(memeComposition(avant.composants, apres.composants) ? [] : [`Contenu : ${contenuPack(avant.composants)} → ${contenu}`]),
  ];
}
