/** Words of the history of actions, shared by the API and the screen. */

export const DOMAINES = {
  ventes:     "Ventes",
  argent:     "Argent",
  produits:   "Produits",
  stock:      "Stock",
  clients:    "Clients",
  commandes:  "Commandes du site",
  equipe:     "Équipe",
  reglages:   "Réglages",
  connexions: "Connexions",
  alertes:    "Alertes",
} as const;

export type Domaine = keyof typeof DOMAINES;

export const isDomaine = (value: unknown): value is Domaine => typeof value === "string" && Object.hasOwn(DOMAINES, value);

/**
 * What each writing route of the admin does, keyed "method path" as in admin-policy.ts.
 * null: not worth a line (automatic, or already noted among the sign-ins). A route missing
 * from this list is still noted, under its address.
 */
export const ACTIONS: Record<string, [Domaine, string] | null> = {
  "post /auth/login":            null,
  "post /auth/login/code":       null,
  "post /auth/logout":           null,
  "post /compte/double-auth/preparer": null,
  "post /compte/double-auth/activer":  null,
  "delete /compte/double-auth":        null,
  "delete /users/:id/double-auth": ["equipe", "Double authentification d'un administrateur réinitialisée"],
  "delete /team/:id/double-auth":  ["equipe", "Double authentification d'un membre réinitialisée"],
  "post /auth/refresh":          null,
  "patch /auth/change-password": null,
  "post /upload":                null,
  "put /notifications":           null,
  "post /notifications/appareil": null,
  "delete /notifications/appareil": null,
  "post /notifications/essai":    null,
  "post /ventes/attente":        null,
  "delete /ventes/attente/:id":  null,
  "post /whatsapp/webhook":      null,

  "post /products":                       ["produits", "Produit ajouté"],
  "patch /products/:id":                  ["produits", "Produit modifié"],
  "delete /products/:id":                 ["produits", "Produit supprimé"],
  "post /products/generate-slugs":        ["produits", "Adresses des produits générées"],
  "post /products/:productId/variants":       ["produits", "Variante ajoutée"],
  "put /products/:productId/variants/:id":    ["produits", "Variante modifiée"],
  "delete /products/:productId/variants/:id": ["produits", "Variante supprimée"],
  "patch /products/:productId/variants/:id/boutique-transfer": ["stock", "Variante transférée"],
  "put /accessoires/:id":                 ["produits", "Accessoires modifiés"],
  "post /schema/migrate":                 ["reglages", "Base de données mise à jour"],
  "post /categories":                     ["produits", "Catégorie ajoutée"],
  "patch /categories/:id":                ["produits", "Catégorie modifiée"],
  "delete /categories/:id":               ["produits", "Catégorie supprimée"],
  "post /marques":                        ["produits", "Marque ajoutée"],
  "patch /marques/:id":                   ["produits", "Marque modifiée"],
  "delete /marques/:id":                  ["produits", "Marque supprimée"],
  "post /entrepots":                      ["produits", "Entrepôt ajouté"],
  "delete /entrepots/:id":                ["produits", "Entrepôt supprimé"],
  "post /packs":                          ["produits", "Pack ajouté"],
  "put /packs/:id":                       ["produits", "Pack modifié"],
  "delete /packs/:id":                    ["produits", "Pack supprimé"],

  "post /fournisseurs":                   ["stock", "Fournisseur ajouté"],
  "patch /fournisseurs/:id":              ["stock", "Fournisseur modifié"],
  "delete /fournisseurs/:id":             ["stock", "Fournisseur supprimé"],
  "post /achats":                         ["stock", "Achat ajouté"],
  "patch /achats/:id":                    ["stock", "Achat modifié"],
  "delete /achats/:id":                   ["stock", "Achat supprimé"],
  "post /stock/entree":                   ["stock", "Entrée de stock"],
  "post /stock/sortie":                   ["stock", "Sortie de stock"],
  "post /stock/ajustement":               ["stock", "Stock ajusté"],
  "post /stock/pending/:id/approve":      ["stock", "Mouvement de stock traité"],
  "post /stock-boutique/mouvement":       ["stock", "Mouvement du stock boutique"],

  "post /ventes/factures":                ["ventes", "Vente enregistrée"],
  "patch /ventes/factures/:id":           ["ventes", "Vente modifiée"],
  "delete /ventes/factures/:id":          ["ventes", "Vente supprimée"],
  "post /ventes/factures/:id/retour":     ["ventes", "Retour enregistré"],
  "post /ventes/remises":                 ["ventes", "Accord de remise demandé"],
  "patch /ventes/remises/:id":            ["ventes", "Demande de remise traitée"],
  "put /ventes/objectifs":                ["equipe", "Objectif modifié"],
  "post /ventes/devis":                   ["ventes", "Proforma ajouté"],
  "patch /ventes/devis/:id":              ["ventes", "Proforma modifié"],
  "delete /ventes/devis/:id":             ["ventes", "Proforma supprimé"],
  "post /ventes/backfill-entrepot-finance": ["argent", "Coûts des entrepôts recalculés"],
  "post /livraisons":                     ["ventes", "Livraison ajoutée"],
  "patch /livraisons/:id":                ["ventes", "Livraison modifiée"],
  "delete /livraisons/:id":               ["ventes", "Livraison supprimée"],
  "post /tombola":                        ["clients", "Tombola créée"],
  "delete /tombola/:id":                  ["clients", "Tombola supprimée"],
  "post /tombola/:id/spin":               ["clients", "Tombola tirée"],
  "post /tombola/:id/notify":             ["clients", "Gagnant de la tombola prévenu"],

  "post /creances/:id/paiement":          ["argent", "Paiement d'une créance"],
  "post /creances/:id/echeance":          ["argent", "Échéance reportée"],
  "post /creances/:id/relance":           ["clients", "Client relancé pour une créance"],
  "post /finance":                        ["argent", "Écriture de caisse ajoutée"],
  "patch /finance/:id":                   ["argent", "Écriture de caisse modifiée"],
  "delete /finance/:id":                  ["argent", "Écriture de caisse supprimée"],
  "delete /finance":                      ["argent", "Écritures de caisse supprimées"],
  "post /finance/remises":                ["argent", "Argent remis à la caisse principale"],
  "patch /finance/remises/:id":           ["argent", "Remise d'argent traitée"],
  "post /finance/clotures":               ["argent", "Caisse clôturée"],
  "post /commissions/valider":            ["argent", "Commission validée"],
  "post /commissions/:id/payer":          ["argent", "Commission payée"],
  "delete /commissions/:id":              ["argent", "Validation de commission annulée"],

  "post /boutique-clients":               ["clients", "Client ajouté"],
  "patch /boutique-clients/:id":          ["clients", "Client modifié"],
  "delete /boutique-clients/:id":         ["clients", "Client supprimé"],
  "post /relances-clients":               ["clients", "Client relancé"],
  "post /clients":                        ["clients", "Compte client ajouté"],
  "put /clients/:id":                     ["clients", "Compte client modifié"],
  "delete /clients/:id":                  ["clients", "Compte client supprimé"],
  "post /fidelite/:id/ajustement":        ["clients", "Points de fidélité ajustés"],
  "delete /newsletter":                   ["clients", "Inscrit retiré de la newsletter"],
  "delete /whatsapp/threads/:phone":          ["clients", "Conversation WhatsApp supprimée"],
  "post /whatsapp/threads/:phone/send":       ["clients", "Message WhatsApp envoyé"],
  "post /whatsapp/threads/:phone/send-audio": ["clients", "Message vocal WhatsApp envoyé"],
  "post /whatsapp/threads/:phone/send-image": ["clients", "Photo WhatsApp envoyée"],
  "post /whatsapp-campagne/send":         ["clients", "Campagne WhatsApp envoyée"],
  "post /social/publish":                 ["clients", "Publication sur les réseaux sociaux"],

  "post /orders":                         ["commandes", "Commande ajoutée"],
  "patch /orders/:id":                    ["commandes", "Commande modifiée"],
  "delete /orders/:id":                   ["commandes", "Commande supprimée"],
  "delete /payment-plans/:id":            ["commandes", "Paiement échelonné supprimé"],
  "patch /payment-tranches/:id":          ["commandes", "Tranche de paiement modifiée"],
  "post /coupons":                        ["commandes", "Coupon modifié"],
  "post /reviews":                        ["commandes", "Avis client traité"],
  "patch /verifications/:id":             ["commandes", "Vérification d'identité traitée"],
  "post /delivery-zones":                 ["reglages", "Zone de livraison modifiée"],
  "delete /delivery-zones/:id":           ["reglages", "Zone de livraison supprimée"],
  "post /referrals/settings":             ["reglages", "Parrainage réglé"],
  "post /referrals":                      ["commandes", "Parrainage ajouté"],
  "delete /referrals/:id":                ["commandes", "Parrainage supprimé"],

  "post /livreurs":                       ["equipe", "Livreur ajouté"],
  "patch /livreurs/:id":                  ["equipe", "Livreur modifié"],
  "delete /livreurs/:id":                 ["equipe", "Livreur supprimé"],
  "post /livreur-inscriptions/:id/approve": ["equipe", "Livreur accepté"],
  "post /livreur-inscriptions/:id/reject":  ["equipe", "Livreur refusé"],
  "post /commerciaux":                    ["equipe", "Commercial ajouté"],
  "patch /commerciaux/:id":               ["equipe", "Commercial modifié"],
  "put /commerciaux/:id/produits":        ["equipe", "Produits d'un commercial modifiés"],
  "post /users":                          ["equipe", "Administrateur ajouté"],
  "patch /users/:id":                     ["equipe", "Administrateur modifié"],
  "delete /users/:id":                    ["equipe", "Administrateur supprimé"],
  "put /users/:id/permissions":           ["equipe", "Droits d'un administrateur modifiés"],
  "post /team":                           ["equipe", "Membre de l'équipe ajouté"],
  "patch /team/:id":                      ["equipe", "Membre de l'équipe modifié"],
  "delete /team/:id":                     ["equipe", "Membre de l'équipe supprimé"],
  "put /team/:id/permissions":            ["equipe", "Droits d'un membre modifiés"],
  "post /presence/arrivee":               ["equipe", "Arrivée notée"],
  "post /presence/depart":                ["equipe", "Départ noté"],
  "put /presence/jour":                   ["equipe", "Présence corrigée"],
  "put /presence/horaires":               ["equipe", "Horaires modifiés"],

  "post /assistant/questions":            ["reglages", "Question posée à l'assistant"],
  "post /settings":                       ["reglages", "Réglages modifiés"],
  "post /backup":                         ["reglages", "Sauvegarde lancée"],
  "get /backups/:filename":               ["reglages", "Sauvegarde téléchargée"],

  // Noted elsewhere than in the admin routes
  "livreur accept":                       ["commandes", "Livraison prise en charge"],
  "livreur deliver":                      ["commandes", "Livraison confirmée"],
  "livreur fail":                         ["commandes", "Livraison non faite"],
  "site commande":                        ["commandes", "Commande passée sur le site"],
  "site paiement":                        ["commandes", "Paiement mobile reçu"],
  "alerte rafale":                        ["alertes", "Suppressions en série"],
  "alerte nuit":                          ["alertes", "Suppression la nuit"],
  "alerte payee":                         ["alertes", "Vente payée supprimée ou annulée"],
};

/** Sign-ins come from security_logs, under their own names. */
export const CONNEXIONS: Record<string, string> = {
  login_success:   "Connexion",
  login_failure:   "Connexion refusée",
  login_locked:    "Compte bloqué 15 minutes",
  logout:          "Déconnexion",
  password_change: "Mot de passe changé",
  code_failure:    "Code de connexion refusé",
  code_recovery:   "Connexion avec un code de secours",
  double_auth_on:    "Double authentification activée",
  double_auth_codes: "Nouveaux codes de secours",
  double_auth_off:   "Double authentification désactivée",
  double_auth_reset: "Double authentification réinitialisée",
};

export const libelleAction = (action: string) => ACTIONS[action]?.[1] ?? CONNEXIONS[action] ?? action;

export interface LigneJournal {
  id:      string; // unique across both sources
  date:    string; // ISO
  auteur:  string;
  domaine: Domaine;
  action:  string;
  cible:   string | null;
  /** "Prix : 5 000 → 6 000", never a password */
  details: string[];
  ip:      string | null; // sign-ins only
}
