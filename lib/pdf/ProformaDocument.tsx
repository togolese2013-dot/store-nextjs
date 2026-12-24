import type { ComponentProps } from "react";
import path from "node:path";
import { Defs, Document, Font, LinearGradient, Page, Rect, Stop, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Devis } from "@/lib/admin-db";
import { montantEnLettres } from "@/lib/montant-en-lettres";
import { ECHELLES, SHOP, dateLongue, estSerre } from "@/lib/proforma";
import { parseItems } from "@/lib/recu";
import { formatPrice } from "@/lib/utils";

type Style = Exclude<ComponentProps<typeof View>["style"], undefined | unknown[]>;

const font = (weight: string) => path.join(process.cwd(), "public", "fonts", `Montserrat-${weight}.ttf`);
Font.register({ family: "Montserrat", fonts: [
  { src: font("Regular"), fontWeight: 400 }, { src: font("SemiBold"), fontWeight: 600 }, { src: font("Bold"), fontWeight: 700 },
] });
Font.registerHyphenationCallback(word => [word]);

const INK = "#16211c", MUTED = "#5b6963", GREEN = "#065f46", LINE = "#bccac3";

/** The narrow no-break spaces of the French amounts are not in the font: thin ones are. */
const prix = (n: number) => formatPrice(n).replace(/\u202f/g, "\u2009").replace(/ /g, "\u00a0");

/** Text that may take several lines. react-pdf miscounts the letters of a text with accents and
 *  cuts its lines inside words, so every word is laid out on its own. */
function Mots({ text, size, style, label }: { text: string; size: number; style?: Style; label?: string }) {
  return (
    <View>
      {text.trim().split("\n").map((line, i) => (
        <View key={i} style={{ flexDirection: "row", flexWrap: "wrap", columnGap: size * 0.27 }}>
          {i === 0 && label && <Text style={{ fontSize: size, fontWeight: 600 }}>{label}</Text>}
          {(line.match(/\S{1,32}/g) ?? ["\u00a0"]).map((word, j) => <Text key={j} style={{ ...style, fontSize: size }}>{word}</Text>)}
        </View>
      ))}
    </View>
  );
}

/** Same sheet as the preview (ProformaDocPrint), which is measured in pixels: 1 px = 0.75 pt. */
function ProformaDocument({ devis, echelle }: { devis: Devis; echelle: number }) {
  const items = parseItems(devis.items);
  const remise = Number(devis.remise), total = Number(devis.total);
  const serre = estSerre(items.length);
  const px = (n: number) => n * 0.75 * echelle;

  const gras   = { fontWeight: 600 } as const;
  const muted  = { color: MUTED };
  const cell   = { paddingVertical: px(serre ? 8 : 14) };
  // The columns of the amounts follow the longest one, as in a table of the preview
  const longest = (amounts: number[]) => Math.max(11, ...amounts.map(n => prix(n).length));
  const PRIX   = { width: px(longest(items.map(i => i.prix)) * 8.4 + 12), textAlign: "right" } as const;
  const TOTAL  = { width: px(longest(items.map(i => i.total)) * 8.8 + 31), paddingRight: px(17), textAlign: "right" } as const;
  const boxTitle = { paddingHorizontal: px(17), paddingVertical: px(8), backgroundColor: "#f3f7f5", borderBottomWidth: px(1), borderBottomColor: LINE,
    borderTopLeftRadius: px(11), borderTopRightRadius: px(11) };
  const box    = { flex: 1, borderWidth: px(1), borderColor: LINE, borderRadius: px(12) };
  const boxBody = { paddingHorizontal: px(17), paddingVertical: px(14) };

  const ligne = (label: string, value: string, style: Style = {}) => (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text style={muted}>{label}</Text><Text style={style}>{value}</Text></View>
  );

  const contact = (label: string, value: string) => (
    <View style={{ flexDirection: "row" }}><Text style={{ ...gras, color: GREEN }}>{label} :{"\u00a0"}</Text><Text>{value}</Text></View>
  );

  return (
    <Document title={`Proforma ${devis.reference}`} author="Togolese" language="fr">
      <Page size="A4" style={{ paddingVertical: 34, paddingHorizontal: 36.85, fontFamily: "Montserrat", fontSize: px(13.5), lineHeight: 1.55, color: INK }}>
        {/* ── Shop ── */}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: px(16) }}>
            <View style={{ width: px(60), height: px(60), borderRadius: px(14), backgroundColor: GREEN, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: "#fff", fontSize: px(29), fontWeight: 700, lineHeight: 1.2 }}>T</Text>
            </View>
            <View>
              <Text style={{ fontSize: px(29), fontWeight: 700, lineHeight: 1.15, letterSpacing: px(-0.8) }}>Togolese.</Text>
              <Text style={muted}>togolese.tg · Vente et distribution</Text>
            </View>
          </View>
          <View style={{ alignItems: "flex-end", gap: px(2.7) }}>
            <Text>{SHOP.adresse}</Text>
            {contact("Tél", SHOP.tel)}
            {contact("Email", SHOP.email)}
          </View>
        </View>
        <Svg viewBox="0 0 700 4" preserveAspectRatio="none" style={{ width: "100%", height: px(4), marginTop: px(serre ? 16 : 24), marginBottom: px(serre ? 20 : 32) }}>
          <Defs>
            <LinearGradient id="barre" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={GREEN} /><Stop offset="0.6" stopColor="#10b981" /><Stop offset="1" stopColor="#d1fae5" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="700" height="4" rx="2" ry="2" fill="url('#barre')" />
        </Svg>

        {/* ── Client and offer ── */}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: px(serre ? 16 : 24) }}>
          <Text style={{ fontSize: px(37), fontWeight: 600, lineHeight: 1.1, letterSpacing: px(-1.2) }}>Proforma</Text>
          <View style={{ paddingHorizontal: px(16), paddingVertical: px(6), borderWidth: px(1), borderColor: "#6fb79b", borderRadius: px(10), backgroundColor: "#ecfdf5" }}>
            <Text style={{ ...gras, color: GREEN, fontSize: px(15.5), letterSpacing: px(0.4) }}>{devis.reference}</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: px(16), marginBottom: px(serre ? 20 : 28) }}>
          <View style={box}>
            <View style={boxTitle}><Text style={{ ...gras, fontSize: px(13.5), lineHeight: 1.1 }}>Client</Text></View>
            <View style={boxBody}>
              <Mots text={devis.client_nom} size={px(19)} style={{ ...gras, color: GREEN, lineHeight: 1.375 }} />
              {devis.client_tel && <Text style={{ marginTop: px(4) }}>{devis.client_tel}</Text>}
            </View>
          </View>
          <View style={box}>
            <View style={boxTitle}><Text style={{ ...gras, fontSize: px(13.5), lineHeight: 1.1 }}>Offre</Text></View>
            <View style={{ ...boxBody, gap: px(8) }}>
              {ligne("Émise le", dateLongue(devis.created_at), gras)}
              {devis.valide_jusqu && ligne("Valable jusqu'au", dateLongue(devis.valide_jusqu), { ...gras, color: GREEN })}
            </View>
          </View>
        </View>

        {/* ── Products: the titles come back on every page ── */}
        <View>
          <View fixed style={{ flexDirection: "row", paddingVertical: px(12), borderRadius: px(10), backgroundColor: GREEN, color: "#fff", ...gras }}>
            <Text style={{ width: px(62), textAlign: "center" }}>Qté</Text><Text style={{ flex: 1 }}>Produit</Text><Text style={PRIX}>Prix unitaire</Text><Text style={TOTAL}>Montant</Text>
          </View>
          {items.map((item, i) => (
            <View key={i} wrap={false} style={{ ...cell, flexDirection: "row", borderBottomWidth: px(1), borderBottomColor: "#dfe6e2" }}>
              <Text style={{ ...gras, width: px(62), textAlign: "center" }}>{item.qty}</Text>
              <View style={{ flex: 1 }}><Mots text={item.nom} size={px(15)} style={{ ...gras, lineHeight: 1.375 }} />{item.reference && <Text style={muted}>{item.reference}</Text>}</View>
              <Text style={PRIX}>{prix(item.prix)}</Text>
              <Text style={{ ...TOTAL, ...gras }}>{prix(item.total)}</Text>
            </View>
          ))}
        </View>

        {/* ── Kept together, so the total is never cut or left without its signature ── */}
        <View wrap={false} style={{ flexGrow: 1 }}>
          <View style={{ flexDirection: "row", gap: px(32), alignItems: "flex-end", marginTop: px(serre ? 16 : 24) }}>
            <View style={{ flex: 1 }}>
              <Text style={muted}>Arrêté le présent proforma à la somme de</Text>
              <Mots text={montantEnLettres(total)} size={px(15.5)} style={{ ...gras, lineHeight: 1.375 }} />
            </View>
            <View style={{ width: px(330), borderWidth: px(1), borderColor: GREEN, borderRadius: px(12) }}>
              {remise > 0 && (
                <View style={{ paddingHorizontal: px(17), paddingVertical: px(12), gap: px(6) }}>
                  {ligne("Sous-total", prix(Number(devis.sous_total)))}
                  {ligne("Remise", `− ${prix(remise)}`)}
                </View>
              )}
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: px(17), paddingVertical: px(14), backgroundColor: GREEN, color: "#fff", ...gras,
                borderBottomLeftRadius: px(11), borderBottomRightRadius: px(11), ...(remise > 0 ? {} : { borderTopLeftRadius: px(11), borderTopRightRadius: px(11) }) }}>
                <Text style={{ fontSize: px(15.5) }}>Total</Text>
                <Text style={{ fontSize: px(23), lineHeight: 1.25, letterSpacing: px(-0.3) }}>{prix(total)}</Text>
              </View>
            </View>
          </View>
          {devis.note?.trim() && <View style={{ marginTop: px(serre ? 16 : 24) }}><Mots label="Note :" text={devis.note} size={px(13.5)} /></View>}

          <View style={{ marginTop: "auto", paddingTop: px(serre ? 16 : 32) }}>
            <Text style={{ ...gras, alignSelf: "flex-end", width: px(330), height: px(serre ? 100 : 140), textAlign: "center", fontSize: px(15) }}>Signature et cachet</Text>
          </View>
          <View style={{ marginTop: px(serre ? 12 : 24), paddingTop: px(serre ? 10 : 14), borderTopWidth: px(2), borderTopColor: INK, textAlign: "center" }}>
            <Text style={{ ...gras, fontSize: px(15) }}>Merci pour votre confiance !</Text>
            <Text style={{ ...muted, fontSize: px(13) }}>Ce proforma n&apos;est pas une facture et n&apos;est pas une preuve de paiement.</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}

interface Glyph { codePoints: number[] }
interface FontFile { layout: (text: string, ...rest: unknown[]) => { glyphs: Glyph[] } }

/** react-pdf splits "é" into "e" and its accent, which then lands beside the letter and disturbs the text
 *  copied from the file. The letters are put back whole, still counting for the two signs they stand for. */
async function loadFonts() {
  for (const fontWeight of [400, 600, 700]) {
    const font = { fontFamily: "Montserrat", fontWeight };
    await Font.load(font);
    const file = Font.getFont(font)?.data as unknown as FontFile | undefined;
    if (!file || Object.hasOwn(file, "layout")) continue;
    const layout = file.layout.bind(file);
    file.layout = (text, ...rest) => {
      const run = layout(text.normalize("NFC"), ...rest);
      for (const glyph of run.glyphs) glyph.codePoints = Array.from(String.fromCodePoint(...glyph.codePoints).normalize("NFD"), c => c.codePointAt(0)!);
      return run;
    };
  }
}

const pageCount = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0;

/** On one page whenever a smaller size allows it, as the preview does. */
export async function proformaPdf(devis: Devis): Promise<Buffer> {
  await loadFonts();
  const render = (echelle: number) => renderToBuffer(<ProformaDocument devis={devis} echelle={echelle} />);
  const normal = await render(1);
  if (pageCount(normal) === 1) return normal;
  // If the smallest size does not fit, no other will
  const smallest = await render(ECHELLES[ECHELLES.length - 1]);
  if (pageCount(smallest) > 1) return normal;
  for (const echelle of ECHELLES.slice(1, -1)) {
    const pdf = await render(echelle);
    if (pageCount(pdf) === 1) return pdf;
  }
  return smallest;
}
