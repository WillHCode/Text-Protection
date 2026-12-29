# text-protection

Affiche un texte lisible à l'écran, mais brouillé dans le HTML. Pour les sites [Astro](https://astro.build) hébergés chez Cloudflare, sur **Workers** ou sur **Pages**.

- Le HTML ne contient que des emplacements vides.
- Le texte arrive bloc par bloc, au défilement, après une vérification [Turnstile](https://developers.cloudflare.com/turnstile/).
- Chaque bloc est envoyé avec sa propre police. Sans elle, il n'est que du charabia.
- Chaque bloc existe en 12 variantes. Le décodage de l'une ne sert pas pour les autres.

## Ce que ça bloque, et ce que ça ne bloque pas

| Tentative | Résultat |
| --- | --- |
| Télécharger la page (`curl`, robot simple) | page sans texte |
| Copier-coller, lire le DOM | charabia |
| Demander un bloc sans session | refusé |
| Navigateur automatisé, capture d'écran et OCR | **lit le texte**, si Turnstile est passé |
| Analyser la forme des lettres dans la police reçue | **retrouve le texte** |

Le but est de rendre la copie automatique lente et coûteuse, pas impossible.

**Contrepartie :** le texte protégé n'est lisible ni par les lecteurs d'écran, ni par Google, ni par les outils de traduction. Garde en clair les titres et les informations pratiques, et propose une version accessible avec l'option `contact`.

## Installation

Il faut Node 24 et Python 3.11, ou plus récents. Python ne sert qu'à générer les fichiers sur ton PC, pas à la mise en ligne.

```sh
npm install ../Text-Protection
python -m pip install fonttools brotli
```

Ce chemin local ne marche que sur ton PC. Pour que Cloudflare puisse construire le site, installe plutôt le package depuis son dépôt : `npm install github:compte/text-protection`.

### 1. Configurer

`text-protection.config.json`, à la racine du site :

```json
{
  "source": "src/protected",
  "fonts": {
    "p": "public/fonts/MaPolice.woff2",
    "quote": "public/fonts/MaPolice-Italic.woff2"
  }
}
```

| Réglage | Défaut | Rôle |
| --- | --- | --- |
| `source` | `src/protected` | dossier des textes en clair |
| `fonts.p` | obligatoire | police des paragraphes |
| `fonts.quote` | `fonts.p` | police des citations |
| `variants` | `12` | variantes par bloc |
| `slots` | `160` | nombre visé de codes par bloc |
| `publicDir` | `public` | dossier des fichiers statiques |
| `apiBase` | `/api/reader` | adresse des routes |
| `assetBase` | `/_protected` | dossier des fichiers brouillés |

Une police variable est utilisée dans son style par défaut. **Vérifie que la licence de la police autorise sa modification et sa diffusion.**

### 2. Écrire et brouiller un texte

`src/protected/mon-texte.md` : un paragraphe devient un bloc, et `>` en fait une citation. Les autres marques Markdown ne sont pas interprétées.

```md
> Une citation.

Un paragraphe.
```

```sh
npx text-protection build
```

Commite les fichiers générés (`public/_protected/`, `manifest.json` et `.lock.json`). Seuls les textes modifiés sont régénérés.

**Le dépôt du site doit rester privé :** il contient les textes en clair.

### 3. Brancher Astro

```js
// astro.config.mjs
import { defineConfig } from 'astro/config';
import textProtection from 'text-protection/astro';

export default defineConfig({
    integrations: [textProtection({ contact: 'mailto:contact@exemple.be' })],
});
```

```astro
---
import ProtectedText from 'text-protection/ProtectedText.astro';
---
<ProtectedText doc="mon-texte" />
```

L'option `labels` remplace les textes de l'interface : `loading`, `failed`, `retry`, `note`, `contact`, `noscript`.

Le build **échoue** si six mots consécutifs d'un texte protégé apparaissent en clair dans le site. `npx text-protection check` refait ce contrôle à la demande.

### 4. Brancher le serveur

#### Workers (conseillé)

```js
// worker.js
import { textProtection } from 'text-protection/worker';
import manifest from './src/protected/manifest.json';

export default textProtection({ manifest });
```

```jsonc
// wrangler.jsonc
{
  "name": "mon-site",
  "main": "worker.js",
  "compatibility_date": "2026-12-01",
  "workers_dev": false,
  "preview_urls": false,
  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "not_found_handling": "404-page",
    "run_worker_first": ["/api/reader/*", "/_protected/*"]
  },
  "ratelimits": [
    { "name": "READER_LIMITER", "namespace_id": "1001", "simple": { "limit": 60, "period": 60 } }
  ]
}
```

`run_worker_first` ne fait passer que le texte protégé par le Worker. Le reste du site est servi en statique et ne consomme pas le quota. `READER_LIMITER` est facultatif : ici, 60 blocs par minute et par session.

Si tout le site doit passer par ton code (mot de passe, par exemple), mets `"run_worker_first": true` et passe ta fonction : `textProtection({ manifest, next: (request, env, ctx) => … })`. Les routes du package répondent avant `next`.

#### Pages

```js
// functions/_middleware.js
import { textProtection } from 'text-protection/pages';
import manifest from '../src/protected/manifest.json';

export const onRequest = [textProtection({ manifest })];
```

Place-le après tes autres middlewares. Un middleware à la racine fait passer **toutes** les requêtes par les Functions. Si seul ce package en a besoin, ajoute `public/_routes.json` :

```json
{ "version": 1, "include": ["/api/reader/*", "/_protected/*"], "exclude": [] }
```

### 5. Clés

| Variable | Contenu |
| --- | --- |
| `TURNSTILE_SITE_KEY` | clé publique du widget Turnstile |
| `TURNSTILE_SECRET` | clé secrète du même widget |
| `READER_SECRET` | valeur aléatoire d'au moins 32 caractères |

Pour créer `READER_SECRET` :

```sh
node -e "console.log(crypto.randomBytes(32).toString('hex'))"
```

En local, mets dans `.dev.vars` (à ignorer dans Git) les clés de test publiques de Cloudflare :

```sh
TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
READER_SECRET=valeur-locale
```

Ces clés acceptent tout le monde. Hors de `localhost`, le serveur les refuse et répond 503.

`astro dev` n'exécute pas le serveur Cloudflare : pour voir le texte, lance `npx wrangler dev` (Workers) ou `npx wrangler pages dev dist` (Pages) après un build.

## Sécurité

- **Session :** cookie signé (HMAC-SHA256), `HttpOnly`, valable 30 minutes (`sessionMinutes`) et lié au navigateur qui l'a obtenu.
- **Turnstile :** le jeton est vérifié côté serveur, avec son domaine et son action.
- **Limite par IP :** elle n'est pas dans le package. Ajoute une règle de limitation Cloudflare sur `/api/reader/`, qui agit avant le Worker.
- **CSP :** si ton site en a une, ajoute `https://challenges.cloudflare.com` à `script-src` et `frame-src`.

## Développement

```sh
npm test
```
