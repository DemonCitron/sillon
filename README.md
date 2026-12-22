# Sillon

Analyse ta bibliothèque Spotify et génère des playlists par genre, mood, époque, artiste, ou laisse l'app détecter tes ambiances toute seule.

100 % navigateur : pas de serveur, pas de secret (OAuth PKCE). Les données restent dans IndexedDB.

**Version en ligne** : <https://vatax3.github.io/sillon/>. Il faut ton propre Client ID Spotify, et la Redirect URI `https://vatax3.github.io/sillon/callback` déclarée dans ton app Spotify.

## Démarrage

1. Crée une app sur <https://developer.spotify.com/dashboard> (API : **Web API**). Le compte propriétaire doit être **Premium**.
2. Ajoute la Redirect URI : `http://127.0.0.1:5173/callback`. Spotify refuse `localhost`, il faut l'IP.
3. Dans **User Management**, ajoute l'e-mail des comptes autorisés (5 max en mode dev).
4. Lance l'app :

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

Colle le Client ID à l'écran d'accueil, ou mets-le dans `.env` (voir `.env.example`).

5. **Reconnexion tous les six mois** : depuis 2026, Spotify limite la durée d'une connexion. Sillon prévient deux semaines avant ; tes données ne bougent pas.
6. Optionnel mais conseillé : une [clé API Last.fm](https://www.last.fm/api/account/create) gratuite, à saisir dans Réglages. Elle rend l'enrichissement des genres environ 4× plus rapide.

## Fonctionnalités

L'interface tient en cinq onglets, plus ⚙ (Réglages et, en mode serveur, Automatisations). L'onglet ouvert est dans l'URL (`#/creer/sur-mesure`) : un rechargement garde la page et le bouton Retour fonctionne.

| Onglet | Ce qu'il fait |
|---|---|
| **Stats** | *Bibliothèque* : familles de genres, genres précis, moods, décennies, artistes les plus présents, profil sonore, likes par année, doublons probables ; chaque barre est cliquable et ouvre le Créateur pré-rempli. *Écoutes* : import de ton historique Spotify (export « streaming étendu »), puis stats sur n'importe quelle période (temps d'écoute réel, carte heure × jour, tops par minutes, séries, taux de skip, époques, obsessions, fidélité, humeur × moment, machine à remonter le temps, comparaison année par année). *Rétro* : bilan d'une année ou d'un mois, avec image à partager et playlist. Import des scrobbles **Last.fm** (ceux que Spotify connaît déjà sont ignorés). *Amis* : carte de goûts exportable, compatibilité détaillée, artistes à se faire découvrir, **Blend** à deux. |
| **Créer** | *Idées* (ambiances détectées par clustering, moods, genres, époques, redécouvertes) et *Sur mesure*, le Créateur à règles : genre, mood, artistes, années, énergie, tempo, et avec l'historique importé nombre d'écoutes, dernière écoute, taux de skip, date de découverte ; genres et moods **à exclure**, titres **de telle playlist** ou **absents de telle autre**, instrumental ; **étapes** (échauffement, effort, retour au calme…) ; durée maximale ; 16 ordres dont **Mix DJ**, **Arc d'énergie** et **par artiste**. Toutes les playlists créées sont **sans doublons** (une seule version de chaque morceau ; un live ou un remix reste distinct). Retirer un titre de l'aperçu le remplace et l'exclut des actualisations. |
| **Mes playlists** | Les playlists créées par Sillon : **recettes** (« Actualiser » refait un tirage, tes retouches sont gardées ; « Modifier » rouvre la recette dans le Créateur et réécrit la même playlist Spotify) et **découvertes** (voir Découvrir). Chacune peut aussi être retouchée à la main, dupliquée, rendue à Spotify (« Ne plus gérer ») ou **supprimée** (après une sauvegarde, restaurable depuis Ranger). Son contenu est sauvegardé avant chaque actualisation, et une recette qui ne trouve plus rien laisse la playlist telle quelle. **Pochettes** dessinées par Sillon, à la demande ou à chaque création. En mode serveur : plannings par playlist et playlists automatiques (Radar, Il y a un an, Top du mois). Enfin, **éditeur manuel** pour toutes tes playlists : glisser-déposer, ajout depuis ta bibliothèque ou Spotify, retrait, tri, doublons, nom et description, annulation. |
| **Découvrir** | *Recommandations* à partir de tes écoutes récentes, de tes favoris, d'**un genre** (k-pop, shoegaze, afrobeats… : artistes du tag Last.fm, des playlists Deezer du genre et voisins de tes artistes déjà classés dedans), d'artistes précis ou d'une playlist à prolonger ; extraits 30 s ; tout ce que tu connais déjà est écarté. Le résultat devient une **playlist de découvertes vivante** : un titre que tu likes ou ranges dans une playlist y est remplacé par une nouvelle découverte, rien n'est jamais reproposé, et elle se renouvelle chaque semaine ou chaque mois (mode serveur). Elle **apprend** de tes likes, retraits et skips, et se règle entre titres connus et confidentiels. *Playlists des autres* : ouvre une playlist suivie ou un lien, vois ce que tu connais déjà, pioche le reste ou prolonge-la. *Radar de sorties* de tes artistes. *À creuser* : artistes très écoutés mais absents de ta bibliothèque, albums à écouter en entier. |
| **Ranger** | Titres de tes playlists non likés (like groupé). Trieur des likés sans playlist, avec suggestions et raccourcis clavier. Doublons dans une playlist (y compris les autres versions d'un même morceau), playlists qui se recouvrent, fusion, découpage par genre/décennie/mood, réordonnancement sur place. Artistes à suivre. Sauvegardes, différences et restauration. |
| **Lecteur** | Pilote ton appareil Spotify actif (Premium) : lire une playlist générée sans la créer, file d'attente, suivant/précédent, ❤ et ajout du titre en cours à une playlist. |

Sillon s'installe comme une application (menu du navigateur › Installer, ou « Sur l'écran d'accueil »). Hors ligne, la version navigateur affiche les données déjà synchronisées.

**Export complet** (Réglages) : toutes tes données dans un fichier JSON, à restaurer dans un autre navigateur ou sur un serveur Sillon. Il contient tes réglages, clés comprises : garde-le pour toi.

## Auto-hébergement (Docker)

Sillon peut tourner sur ton serveur. L'interface est la même, mais :

| Ce que ça apporte | Détail |
|---|---|
| **Playlists automatiques** | *Radar de sorties*, *Il y a un an*, *Top du mois*. Chacune garde le même lien Spotify d'une fois sur l'autre. L'ancienne *Découvertes de la semaine* devient automatiquement une playlist de découvertes dans Mes playlists. |
| **Playlists planifiées** | Chaque recette peut s'actualiser seule et chaque playlist de découvertes se renouveler (quotidien, hebdo, mensuel), en gardant tes titres épinglés et exclus. Les titres de découvertes likés depuis l'app Spotify sont remplacés dans l'heure. |
| **Historique continu** | Tes écoutes sont relevées toutes les 30 min, sans onglet ouvert. Le worker Cloudflare devient inutile. |
| **Synchro et enrichissement de nuit** | La bibliothèque se met à jour seule, et genres et moods se complètent en tâche de fond. |
| **Tous tes appareils** | Données, réglages et playlists vivantes sont sur le serveur, donc les mêmes sur ton téléphone et ton ordinateur. Les modifications concurrentes ne s'écrasent pas. |
| **Notifications** | Nouvelles sorties, playlists générées, bilan du mois, connexion Spotify bientôt expirée, échecs de tâche : via [ntfy](https://ntfy.sh) (appli mobile gratuite), Discord ou un webhook. |
| **Sauvegardes** | Instantané quotidien des playlists et export JSON complet dans `/data/exports`, avec rétention. Un export se restaure depuis Réglages ; l'état d'avant est d'abord copié à côté. |
| **Plusieurs comptes** | Jusqu'à 5 comptes Spotify (limite du mode dev). Leurs cartes de goûts se comparent directement, sans échange de fichiers. Voir « Ouvrir Sillon à tes proches ». |
| **Journal** | Historique des tâches, prochaines exécutions, bouton « Lancer maintenant ». |

### Installation

1. **App Spotify** : sur le [dashboard](https://developer.spotify.com/dashboard), crée une app (compte propriétaire Premium) et ajoute la Redirect URI `https://TON-DOMAINE/auth/callback`. Dans *User Management*, ajoute chaque compte qui utilisera le serveur.
2. **Configuration** : récupère [`docker-compose.yml`](docker-compose.yml) et renseigne `SPOTIFY_CLIENT_ID` et `BASE_URL`.
3. **Démarrage** :
   ```bash
   docker compose up -d
   docker compose logs -f sillon   # affiche la Redirect URI attendue
   ```
4. Ouvre `BASE_URL`, connecte-toi, puis règle **⚙ › Automatisations**.

L'image `ghcr.io/vatax3/sillon` est publiée pour `amd64` et `arm64` (Raspberry Pi 4/5, serveurs ARM). Pour la mettre à jour : `docker compose pull && docker compose up -d`.

### HTTPS : obligatoire pour Spotify

Spotify n'accepte comme Redirect URI que du **HTTPS**, ou `http://127.0.0.1`. Trois options :

- **Nom de domaine + Caddy** : HTTPS automatique avec Let's Encrypt. Un service Caddy commenté est prêt dans `docker-compose.yml`, avec le [`Caddyfile`](Caddyfile). Traefik ou Nginx Proxy Manager conviennent aussi.
- **Tailscale** : `tailscale serve --bg 8080` donne une URL `https://machine.tailnet.ts.net` accessible depuis tes appareils, sans rien ouvrir sur Internet.
- **Tunnel SSH** : `ssh -L 8080:127.0.0.1:8080 ton-serveur` et `BASE_URL=http://127.0.0.1:8080`. Pratique pour tester, mais l'accès se limite à cette machine.

### Variables d'environnement

| Variable | Obligatoire | Rôle |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | oui | Client ID de l'app Spotify |
| `BASE_URL` | oui | URL publique, sans `/` final (sert à la Redirect URI et aux cookies sécurisés) |
| `TZ` | | Fuseau des planifications (défaut `Europe/Paris`) |
| `SPOTIFY_CLIENT_SECRET` | | Secret de l'app. Sans lui, le serveur utilise PKCE. |
| `LASTFM_API_KEY` | | Clé Last.fm pour tous les comptes (genres plus rapides et plus riches) |
| `ALLOWED_SPOTIFY_IDS` | | Liste d'ids Spotify autorisés, séparés par des virgules |
| `ADMIN_CONTACT` | | Contact affiché à un proche dont le compte n'est pas encore autorisé (e-mail, pseudo…) |
| `PUID`, `PGID` | | Utilisateur propriétaire des données (défaut `1000`/`1000`, Unraid : `99`/`100`) |
| `PORT`, `DATA_DIR` | | `8080` et `/data` par défaut |

### Ouvrir Sillon à tes proches

Tes proches n'ont **pas besoin de compte développeur**. Pour chacun, ajoute l'adresse e-mail de son compte Spotify (celle avec laquelle il se connecte à Spotify) dans *User Management* de ton app Spotify. Il lui suffit ensuite d'ouvrir `BASE_URL` et de se connecter.

- **5 comptes au plus, toi compris** : c'est la limite du mode développement de Spotify. Le quota étendu est réservé aux entreprises.
- Un compte pas encore ajouté voit un écran qui lui explique quoi te demander, avec ton contact si `ADMIN_CONTACT` est défini.
- Chaque compte a ses propres données, playlists et automatisations. Les cartes de goûts se comparent dans Stats › Amis.

### Données et sécurité

- Tout est dans le volume `/data` : la base `sillon.db` (SQLite) et les exports `exports/<compte>/`. Sauvegarder ce volume suffit.
- Les jetons Spotify ne quittent jamais le serveur, sauf les jetons d'accès courts dont l'interface a besoin. La session est un cookie `HttpOnly`, et les écritures exigent un en-tête anti-CSRF.
- Le conteneur ne démarre en root que pour corriger les droits de `/data` (utile avec un dossier monté comme `./data:/data`). Il s'exécute ensuite en utilisateur non privilégié (`PUID`/`PGID`), sans aucune dépendance npm à l'exécution : le serveur est un seul fichier JS.
- La connexion Spotify d'un compte dure six mois. Une notification part deux semaines puis trois jours avant la fin ; si elle expire (ou si l'accès est révoqué), les tâches du compte s'arrêtent jusqu'à la reconnexion.

### Construire l'image soi-même

```bash
docker build -t sillon .
# ou, sans Docker :
npm ci && npm run build && npm run build:server
SPOTIFY_CLIENT_ID=… BASE_URL=http://127.0.0.1:8080 npm start
```

## Enregistrement continu sans serveur (optionnel)

Sans auto-hébergement, l'API ne garde que tes 50 dernières écoutes. Le dossier [`worker/`](worker/) contient un worker Cloudflare gratuit qui les relève toutes les 30 minutes. Sillon les récupère ensuite à chaque ouverture. Voir [worker/README.md](worker/README.md).

## Contraintes de l'API Spotify (2026) et contournements

Depuis nov. 2024, avec de nouvelles règles tout au long de 2026, les apps en *Development Mode* n'ont plus accès à :

| Supprimé | Contournement dans Sillon |
|---|---|
| `audio-features`, `recommendations` | [ReccoBeats](https://reccobeats.com) : features au format Spotify, par ID Spotify, sans clé. Tous les titres ne sont pas couverts. |
| Genres d'artistes (`genres: null`) | Tags Last.fm (avec clé) ou MusicBrainz (sans clé, ~1 artiste/s), nettoyés puis regroupés en ~18 familles. |
| Batch `GET /artists?ids=` | Inutile : les genres viennent d'ailleurs. |
| `POST /users/{id}/playlists`, `/playlists/{id}/tracks` | `POST /me/playlists`, `/playlists/{id}/items`. |
| Popularité | Remplacée par un score d'*affinité* personnel : tops, écoutes récentes, présence dans tes playlists. |
| `recommendations`, `related-artists`, `browse/new-releases` | Artistes similaires et titres phares via l'API publique **Deezer** (JSONP, sans clé), résolus sur Spotify par recherche. Le radar de sorties interroge chaque artiste. |
| Historique au-delà de 50 écoutes | Import de l'export RGPD de Spotify + worker optionnel. |
| Playlists créées par Spotify | Illisibles. Celles des autres utilisateurs le sont de nouveau : Sillon les lit à la demande, sans les compter dans tes stats. |
| Connexion sans limite de durée | Six mois au plus : la date est suivie, avec un rappel avant l'échéance. |

Le quota d'appels est partagé entre toutes les apps d'un même compte développeur. Pour l'économiser, la synchro ne relit que les playlists modifiées et les nouveaux likes (relecture complète tous les 14 jours), et rien n'est réessayé une fois le quota épuisé.

L'enrichissement est interruptible et reprend où il s'était arrêté. Les artistes les plus présents dans ta bibliothèque passent en premier.

## Développement

```bash
npm test             # tests unitaires + intégration contre une fausse API Spotify
npm run typecheck
npm run build
npm run build:pages  # version GitHub Pages (sous /sillon/)
npm run dev:server   # serveur local (variables dans .env.server)
SILLON_SERVER=http://127.0.0.1:8080 npm run dev   # interface en dev contre ce serveur
```

La CI GitHub vérifie typecheck, tests et build à chaque push, puis publie `main` sur GitHub Pages.

Structure :

```
src/lib/        logique pure : auth PKCE, client Spotify, sync, enrichissement, genres/moods,
                indexation, générateur, ordonnancement, suggestions, stats, historique, rétro, export,
                recommandations (Deezer), radar, outils de rangement, social
server/         serveur auto-hébergé : API, connexion Spotify, SQLite, planificateur, tâches
public/         manifeste, icônes et service worker (application installable)
worker/         worker Cloudflare optionnel d'enregistrement des écoutes (sans serveur)
src/components/ écrans React
src/store.tsx   état global + persistance IndexedDB
```

## Pistes pour la suite

- Déployer sur un domaine HTTPS (Vercel, Netlify) : ajouter la Redirect URI correspondante.
- Concerts de tes artistes : Bandsintown et Songkick exigent une clé partenaire, à brancher si tu en obtiens une.
- Web Playback SDK : faire de Sillon lui-même un appareil de lecture.
