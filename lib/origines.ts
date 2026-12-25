// Where an order comes from.

export const ORIGINES = {
  site:      "Site",
  whatsapp:  "WhatsApp",
  facebook:  "Facebook",
  instagram: "Instagram",
  tiktok:    "TikTok",
  telephone: "Téléphone",
} as const;
export type Origine = keyof typeof ORIGINES;

export const isOrigine = (value: unknown): value is Origine => typeof value === "string" && Object.hasOwn(ORIGINES, value);

/** Links given out on these networks carry their name (?src=whatsapp). */
export const RESEAUX = ["whatsapp", "facebook", "instagram", "tiktok"] as const satisfies readonly Origine[];
export const isReseau = (value: unknown): value is (typeof RESEAUX)[number] => (RESEAUX as readonly unknown[]).includes(value);
export const ORIGINE_COOKIE = "ts_src";
