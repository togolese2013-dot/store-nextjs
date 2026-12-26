# Serveur MCP Togolese (lecture seule)

Ce petit serveur laisse Claude lire les ventes et le stock de Togolese Shop. Il appelle l'API
existante (`backend/`, servie sur api.togolese.tg) et ne peut rien modifier.

## Outils

| Outil | Ce qu'il donne |
|---|---|
| `ventes_periode` | Ventes entre deux dates : total encaissé, chiffres par vendeur, produits les plus vendus, liste des ventes |
| `stock_actuel` | Stock de la boutique (ou du magasin), avec la valeur du stock boutique |
| `stock_faible` | Produits en rupture ou sous leur seuil d'alerte |
| `chercher_produit` | Prix du jour et stock boutique d'un produit, par nom ou référence |

## Comment il s'authentifie

- **Claude → serveur MCP** : un connecteur personnalisé de Claude n'envoie pas d'en-tête, donc l'adresse
  contient un secret long : `https://<hôte>/mcp/<MCP_PATH_SECRET>`. Toute autre adresse répond 404.
  Gardez cette adresse privée.
- **Serveur MCP → API** : en-tête `Authorization: Bearer <MCP_API_KEY>`. Côté backend
  (`backend/lib/auth.ts`), cette clé n'ouvre que quatre routes en GET :
  `/api/admin/ventes/factures`, `/api/admin/stock/produits`, `/api/admin/stock-boutique`,
  `/api/admin/products/search`. Toute autre route ou méthode avec cette clé répond 401.
  Sans `MCP_API_KEY` sur le backend, aucune clé n'est acceptée et rien ne change.

## Mise en ligne sur le serveur Hetzner (Docker + Caddy + Cloudflare)

1. Créer deux secrets sur le serveur, avec `openssl rand -hex 32` (une fois pour chacun).
2. Backend : ajouter `MCP_API_KEY=<premier secret>` dans son `.env`, puis le redémarrer avec cette branche.
3. Dans `mcp/`, créer `.env` à partir de `.env.example` : `API_URL=https://api.togolese.tg`,
   `MCP_API_KEY=<premier secret>`, `MCP_PATH_SECRET=<second secret>`. Puis `docker compose up -d --build`.
   Le service écoute sur `127.0.0.1:3333`, seulement en local.
4. Cloudflare : ajouter un enregistrement DNS `mcp` vers l'adresse du serveur, comme pour les autres sous-domaines.
5. Caddy : ajouter ce bloc, puis recharger Caddy :

   ```
   mcp.togolese.tg {
       reverse_proxy localhost:3333
       encode gzip
       header -Server
   }
   ```
6. Vérifier que `https://mcp.togolese.tg/` répond `{"status":"ok","service":"togolese-mcp"}`.
7. Dans Claude : Réglages > Plugins > Ajouter un connecteur personnalisé, adresse
   `https://mcp.togolese.tg/mcp/<MCP_PATH_SECRET>`.

## En local

```sh
cd mcp
npm install
API_URL=http://localhost:4000 MCP_API_KEY=... MCP_PATH_SECRET=... npm run dev
```
