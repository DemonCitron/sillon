# Sillon

Analyse ta bibliothèque Spotify et génère des playlists par genre, ambiance, époque ou artiste, ou en propose toute seule.

100 % navigateur : pas de serveur, pas de secret (OAuth PKCE). Les données restent dans IndexedDB.

**Version en ligne** : <https://vatax3.github.io/sillon/>. Un bouton **Voir la démo** permet de l'essayer sans compte. Pour s'y connecter, voir « Site publié » plus bas.

## Démarrage

1. Crée une app sur <https://developer.spotify.com/dashboard> (API : **Web API**). Le compte propriétaire doit être **Premium**.
2. Ajoute la Redirect URI : `http://127.0.0.1:5173/callback`. Spotify refuse `localhost`, il faut l'IP.
3. Dans **User Management**, ajoute l'e-mail des personnes invitées : 5 au plus, en plus du propriétaire de l'app.
4. Lance l'app :

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

Colle le Client ID à l'écran d'accueil (« Utiliser ma propre app Spotify »), ou mets-le dans `.env` (voir `.env.example`).

5. **Reconnexion tous les six mois** : depuis 2026, Spotify limite la durée d'une connexion. Sillon prévient deux semaines avant ; tes données ne bougent pas.
6. Optionnel mais conseillé : une [clé API Last.fm](https://www.last.fm/api/account/create) gratuite, à saisir dans Réglages. Elle rend la recherche des genres environ 4× plus rapide.

### Site publié

Pour que la connexion se fasse en un clic, sans rien coller, donne au site le Client ID de ton app :

1. Dans ton app Spotify, ajoute la Redirect URI `https://vatax3.github.io/sillon/callback`.
2. Sur GitHub : Settings › Secrets and variables › Actions › Variables, crée `SPOTIFY_CLIENT_ID`. Le Client ID est public ; le **Client Secret**, lui, ne sert pas et ne doit être mis nulle part.
3. Relance la publication (un push sur `main`, ou l'onglet Actions).

Spotify limite l'app à son propriétaire et 5 personnes invitées. Les autres peuvent utiliser leur propre app, depuis le même écran.

## Fonctionnalités

Rien à lancer : à la connexion, Sillon lit ta bibliothèque puis l'analyse en arrière-plan, et les premières playlists arrivent avant la fin. **Voir la démo** (écran d'accueil, ou lien `?demo`) montre tout avec une bibliothèque inventée, sans compte ni appel à Spotify.

Cinq menus (en bas de l'écran sur téléphone), les réglages sous ta photo, et une recherche partout (**Ctrl+K**) : artiste, genre, playlist, titre ou réglage. La page ouverte est dans l'URL (`#/creer/sur-mesure`) : un rechargement la garde et le bouton Retour fonctionne. Créer, supprimer, liker, ranger, suivre, réécrire : chacune de ces actions propose **Annuler** juste après.

| Menu | Ce qu'il fait |
|---|---|
| **Accueil** | Ton moment fort de la semaine et son disque (un sillon par jour, un tour par 24 h), des playlists prêtes qui changent chaque jour, et ce qui mérite un coup d'œil, dont les artistes que tu adorais et n'as pas écoutés depuis longtemps. |
| **Créer** | Une seule page. En haut, une phrase : « une playlist calme d'une heure, avec de tout, parmi mes titres oubliés », dont on change les mots en regardant le résultat. La durée peut être celle d'un **trajet** (« 35 minutes pile ») : le total tombe juste et la fin est douce. En dessous, des idées : ambiances trouvées dans ta musique, genres, époques, redécouvertes. **Plus de réglages** ouvre le détail : genre, ambiance, artistes, années, énergie, tempo, et avec l'historique importé nombre d'écoutes, dernière écoute, taux de titres passés, date de découverte ; genres et ambiances **à exclure**, titres **de telle playlist** ou **absents de telle autre**, instrumental ; **étapes** (échauffement, effort, retour au calme…) ; nombre de titres au choix ou **illimité** (tout ce qui correspond, jusqu'aux 10 000 qu'accepte Spotify), durée maximale ou exacte ; 16 ordres dont **Mix DJ**, **Arc d'énergie** et **par artiste**. Toutes les playlists créées sont **sans doublons** (une seule version de chaque morceau ; un live ou un remix reste distinct). Retirer un titre de l'aperçu le remplace et l'exclut des actualisations. |
| **Playlists** | *Mes playlists* : les playlists créées par Sillon : **recettes** (« Actualiser » refait un tirage, tes retouches sont gardées ; « Modifier » rouvre la recette dans le Créateur et réécrit la même playlist Spotify) et **découvertes** (voir Découvrir). Chacune peut aussi être retouchée à la main, dupliquée, rendue à Spotify (« Ne plus gérer ») ou **supprimée** (après une sauvegarde, restaurable depuis Ranger › Sauvegardes). Son contenu est sauvegardé avant chaque actualisation, et une recette qui ne trouve plus rien laisse la playlist telle quelle. **Pochettes** dessinées par Sillon, à la demande ou à chaque création. En mode serveur : plannings par playlist et playlists automatiques (Radar, Il y a un an, Top du mois). Enfin, **éditeur manuel** pour toutes tes playlists : glisser-déposer, ajout depuis ta bibliothèque ou Spotify, retrait, tri, doublons, nom et description, annulation. *Ranger* : likés sans playlist, à glisser vers la droite pour ranger ou vers la gauche pour passer (ou au clavier) ; titres de tes playlists non likés. Doublons dans une playlist (y compris les autres versions d'un même morceau), playlists qui se recouvrent, fusion, découpage par genre/décennie/ambiance, réordonnancement sur place. Artistes à suivre. Sauvegardes, différences et restauration. |
| **Découvrir** | *Pour toi* : recommandations à partir de tes écoutes récentes, de tes favoris, d'**un genre** (k-pop, shoegaze, afrobeats… : artistes du tag Last.fm, des playlists Deezer du genre et voisins de tes artistes déjà classés dedans), d'artistes précis ou d'une playlist à prolonger ; extraits 30 s ; tout ce que tu connais déjà est écarté. Le résultat devient une **playlist de découvertes vivante** : un titre que tu likes ou ranges dans une playlist y est remplacé par une nouvelle découverte, rien n'est jamais reproposé, et elle se renouvelle chaque semaine ou chaque mois (mode serveur). Elle **apprend** de tes likes, retraits et titres passés, et se règle entre titres connus et confidentiels. *Playlists des autres* : ouvre une playlist suivie ou un lien, vois ce que tu connais déjà, pioche le reste ou prolonge-la. Les titres se présentent en pile de cartes, à garder ou à passer d'un geste (ou au clavier), ou en liste. *Sorties* de tes artistes. *À creuser* : artistes très écoutés mais absents de ta bibliothèque, albums à écouter en entier. |
| **Stats** | *Bibliothèque* : familles de genres, genres précis, ambiances, décennies, artistes les plus présents, profil sonore, likes par année, doublons probables ; chaque barre est cliquable et ouvre le Créateur pré-rempli. *Écoutes* : import de ton historique Spotify (export « streaming étendu »), puis stats sur n'importe quelle période (temps d'écoute réel, disque de ta semaine, genres, tops par minutes, séries, taux de skip, époques, obsessions, fidélité, humeur × moment, machine à remonter le temps, comparaison année par année, **frise de tes goûts** mois par mois, qui se rejoue). *Rétro* : bilan d'une année ou d'un mois, en plein écran, avec image à partager et playlist. Import des scrobbles **Last.fm** (ceux que Spotify connaît déjà sont ignorés). *Carte* : tes artistes en constellation, à réunir d'un doigt dans une playlist. *Amis* : carte de goûts exportable, compatibilité détaillée, artistes à se faire découvrir, **Blend** à deux ou mélange à plusieurs. |
| **Lecteur** | Pilote ton appareil Spotify actif (Premium), en barre ou en plein écran : lire une playlist générée sans la créer, file d'attente, suivant/précédent, déplacement dans le titre, volume, lecture aléatoire, choix de l'appareil, ❤ et ajout du titre en cours à une playlist. Sur téléphone, il s'ouvre et se ferme en glissant le doigt. |
| **Menu « ⋯ »** | Le même sur chaque titre : écouter, file d'attente, liker, ajouter à une playlist, artiste, et **Plus comme ça**, qui cherche des titres proches dans ta bibliothèque ou à découvrir. |
| **Fiche d'artiste** | Votre histoire année par année, tes titres préférés, ceux que tu as oubliés, et une playlist en un geste. |

Sillon s'installe comme une application (menu du navigateur › Installer, ou « Sur l'écran d'accueil »). Un appui long sur son icône mène droit à la création, aux découvertes ou aux écoutes. Hors ligne, la version navigateur affiche les données déjà chargées.

**Export complet** (Réglages) : toutes tes données dans un fichier JSON, à restaurer dans un autre navigateur ou sur un serveur Sillon. Il contient tes réglages, clés comprises : garde-le pour toi.

## Auto-hébergement (Docker)

Sillon peut tourner sur ton serveur. L'interface est la même, mais :

| Ce que ça apporte | Détail |
|---|---|
| **Playlists automatiques** | *Radar de sorties*, *Il y a un an*, *Top du mois*. Chacune garde le même lien Spotify d'une fois sur l'autre. L'ancienne *Découvertes de la semaine* devient automatiquement une playlist de découvertes dans Mes playlists. |
| **Playlists planifiées** | Chaque recette peut s'actualiser seule et chaque playlist de découvertes se renouveler (quotidien, hebdo, mensuel), en gardant tes titres épinglés et exclus. Les titres de découvertes likés depuis l'app Spotify sont remplacés dans l'heure. |
| **Historique continu** | Tes écoutes sont relevées toutes les 30 min, sans onglet ouvert. Le worker Cloudflare devient inutile. |
| **Mise à jour et analyse de nuit** | La bibliothèque se met à jour seule, et genres et ambiances se complètent en tâche de fond. |
| **Tous tes appareils** | Données, réglages et playlists vivantes sont sur le serveur, donc les mêmes sur ton téléphone et ton ordinateur. Les modifications concurrentes ne s'écrasent pas. |
| **Notifications** | Nouvelles sorties, playlists générées, bilan du mois, demandes d'accès, connexion Spotify bientôt expirée, échecs de tâche : directement dans l'app installée (Réglages › Recevoir sur cet appareil), et si tu veux via [ntfy](https://ntfy.sh), Discord ou un webhook. Il faut une adresse en HTTPS ; sur iPhone, Sillon doit être sur l'écran d'accueil. |
| **Playlist commune** | Faite avec les goûts de plusieurs comptes du serveur (ceux qui partagent leur carte), et renouvelée chaque semaine avec d'autres titres. Dans Stats › Amis. |
| **Sauvegardes** | Instantané quotidien des playlists et export JSON complet dans `/data/exports`, avec rétention. Un export se restaure depuis Réglages ; l'état d'avant est d'abord copié à côté. |
| **Plusieurs comptes** | Toi et 5 autres comptes Spotify au plus (limite de Spotify pour une app personnelle). Leurs cartes de goûts se comparent directement, sans échange de fichiers. Voir « Ouvrir Sillon à tes proches ». |
| **Journal** | Historique des tâches, prochaines exécutions, bouton « Lancer maintenant ». |

### Installation

1. **App Spotify** : sur le [dashboard](https://developer.spotify.com/dashboard), crée une app (compte propriétaire Premium) et ajoute la Redirect URI `https://TON-DOMAINE/auth/callback`. Dans *User Management*, ajoute chaque compte qui utilisera le serveur.
2. **Configuration** : récupère [`docker-compose.yml`](docker-compose.yml) et renseigne `SPOTIFY_CLIENT_ID` et `BASE_URL`.
3. **Démarrage** :
   ```bash
   docker compose up -d
   docker compose logs -f sillon   # affiche la Redirect URI attendue
   ```
4. Ouvre `BASE_URL`, connecte-toi, puis règle **Réglages › Automatisations** (sous ta photo).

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
| `ADMIN_SPOTIFY_ID` | | Id Spotify de la personne qui gère le serveur et reçoit les demandes d'accès (défaut : le premier compte connecté) |
| `ADMIN_CONTACT` | | Contact affiché à un proche dont le compte n'est pas encore autorisé (e-mail, pseudo…) |
| `PUID`, `PGID` | | Utilisateur propriétaire des données (défaut `1000`/`1000`, Unraid : `99`/`100`) |
| `PORT`, `DATA_DIR` | | `8080` et `/data` par défaut |

### Ouvrir Sillon à tes proches

Tes proches n'ont **pas besoin de compte développeur**. Pour chacun, ajoute l'adresse e-mail de son compte Spotify (celle avec laquelle il se connecte à Spotify) dans *User Management* de ton app Spotify. Il lui suffit ensuite d'ouvrir `BASE_URL` et de se connecter.

Le plus simple : **Réglages › Inviter un ami**. Tu envoies un lien, ton proche y laisse son prénom et cette adresse, et tu reçois une notification. Tu fais l'ajout dans Spotify (rien ne permet de l'automatiser), puis « Prévenir ». Le lien dure 14 jours et se désactive quand tu veux. Les adresses reçues ne quittent pas ton serveur, n'apparaissent pas dans les notifications et sont effacées dès que tu cliques « C'est fait », au plus tard après 60 jours.

- **5 personnes au plus, en plus de toi** : c'est la limite du mode développement de Spotify. Le quota étendu est réservé aux entreprises.
- Un compte pas encore ajouté peut envoyer sa demande depuis l'écran de connexion ; il y voit aussi ton contact si `ADMIN_CONTACT` est défini.
- Chaque compte a ses propres données, playlists et automatisations. Les cartes de goûts se comparent dans Stats › Amis.

### Données et sécurité

- Tout est dans le volume `/data` : la base `sillon.db` (SQLite) et les exports `exports/<compte>/`. Sauvegarder ce volume suffit.
- Les jetons Spotify ne quittent jamais le serveur, sauf les jetons d'accès courts dont l'interface a besoin. La session est un cookie `HttpOnly`, et les écritures exigent un en-tête anti-CSRF.
- Le conteneur ne démarre en root que pour corriger les droits de `/data` (utile avec un dossier monté comme `./data:/data`). Il s'exécute ensuite en utilisateur non privilégié (`PUID`/`PGID`), sans aucune dépendance npm à l'exécution : le serveur est un seul fichier JS.
- Les notifications de l'app passent par le service du navigateur (Google, Apple, Mozilla ou Microsoft), chiffrées de bout en bout : il ne peut pas les lire.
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

L'analyse se lance seule, peut être mise en pause et reprend où il s'était arrêté. Les artistes les plus présents dans ta bibliothèque passent en premier.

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
src/worker.ts   gros calculs (statistiques, import d'historique) hors du fil de l'écran
```

## Pistes pour la suite

- Déployer sur un domaine HTTPS (Vercel, Netlify) : ajouter la Redirect URI correspondante.
- Concerts de tes artistes : Bandsintown et Songkick exigent une clé partenaire, à brancher si tu en obtiens une.
- Web Playback SDK : faire de Sillon lui-même un appareil de lecture.
