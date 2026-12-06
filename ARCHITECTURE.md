# Architecture Agendact

Objectif : **ajouter ou retirer une fonction en 2 minutes**, sans chercher dans tout le projet.

## Démarrage

`Lancer.ps1` ouvre l'URL publique (PC éteint OK). `Lancer.ps1 -Local` lance `server.py` (Python stdlib, port **4848**) puis le navigateur.
Le serveur local sert `app/` et expose :

- `GET/PUT /api/state` — tout l'état
- `POST /api/images` — `{ name, mime, data }` (data-URL base64, images/GIF)
- `POST /api/media` — corps binaire, `Content-Type` + `X-Filename` (vidéo mp4/webm, gros GIF, 64 Mo)
- `GET/DELETE /api/images/:id`
- `GET /api/health`

## Noyau (`app/js/core/`)

| Module | Rôle |
|---|---|
| `store.js` | État unique, persisté (debounce 350 ms) |
| `registry.js` | Liste des fonctions, `register()` / `get()` |
| `nav.js` | `navigate(id, payload)` |
| `slide.js` | Rendu 16:9 (image + overlays) |
| `dates.js` | Semaine, mois, « en cours » |
| `api.js` | Drive, sinon lien d'agenda (HTTPS), sinon Python local, sinon coffre |
| `lan.js` | Adresse Wi-Fi du PC pour téléphone / tablette (`-Local`) |
| `pack.js` | Lien d'agenda en ligne (JSON + fichiers), PC éteint |
| `cloud.js` | Google Drive optionnel : GIS, dossier `Agendact/` |
| `vault.js` | IndexedDB : agenda + médias du diaporama (pas un disque) |
| `pair.js` | QR / lien WebRTC : envoi PC → téléphone, barre de chargement |
| `contact.js` | Message + image/PDF vers l'auteur, sans afficher l'adresse |
| `dom.js` | `h()`, modale, toast |
| `bus.js` | Pub/sub interne |
| `id.js` | `uid("ev")` |

## Fonctions (`app/js/features/`)

Chaque fichier exporte `feature = { id, title, icon, nav, order, mount, unmount, init }`.

| id | Écran nav | Ce qu'elle fait |
|---|---|---|
| `agenda` | oui | Calendrier |
| `editor` | non | Image, étirement, overlays |
| `overlays` | non | Flag : texte / emoji |
| `library` | oui | Modèles réutilisables |
| `media` | oui | Pubs, photos, vidéos ; texte et images posés sur la diapo |
| `playlist` | oui (Diaporama) | Liste à cocher ; sur chaque média : `animation.durationMs`, `every`, `slot` |
| `animation` | oui | Effet par événement (image et textes) |
| `style` | oui (Personnalisation) | Studio unique : jour (titre+date), image, Sur l'image (calques + chips + grilles + inspect), Thème (lieu+couleur+modèles). Clic agenda → cet écran |
| `layout` | non | Grilles 4 col. compactes dans Sur l'image (flag) |
| `timeline` | oui | Durées / transitions |
| `player` | bouton | Dialogue lancer + événement en cours |
| `nowEvent` | non | Flag du dépliant « en cours » |
| `settings` | oui | Cloud Google / calendrier / animation / fonctions |
| `display` | non | Fenêtre `display.html` |
| `preview` | non | Iframe d'aperçu |

`app.js` est **le seul fichier à modifier** pour brancher une fonction.

## Modèle d'un événement

```json
{
  "id": "ev_…",
  "title": "Soirée",
  "date": "2026-11-22",
  "start": "20:00",
  "end": "",
  "allDay": false,
  "imageId": "img_…",
  "imageMime": "image/jpeg | image/gif | …",
  "videoId": "img_…",
  "videoMime": "video/mp4 | video/webm | …",
  "showMedia": "auto | image | video",
  "clipStart": 0,
  "clipDur": 12,
  "imageFit": "cover | contain | fill | custom",
  "imageTransform": { "scaleX": 1, "scaleY": 1, "x": 50, "y": 50 },
  "imageOpacity": 1,
  "imageZ": 0,
  "venue": "",
  "overlays": [
    {
      "id": "ov_…",
      "type": "text|emoji|image",
      "text": "…",
      "bind": "title|date|time|datetime|venue|null",
      "font": "display",
      "dateFormat": "long|short|weekday",
      "inPlayback": true,
      "imageId": null,
      "x": 50, "y": 80, "size": 40,
      "color": "#f4efe4", "align": "center", "rotation": 0,
      "opacity": 1, "z": 1,
      "fx": "none|blink|grow|pulse|glow|bounce|arrows",
      "fxSpeed": 50
    }
  ],
  "imageHasInfo": false,
  "hideTexts": false,
  "hideBinds": ["title", "logo"],
  "includeInPlayback": true,
  "importance": 1,
  "isCurrent": false,
  "nowMessage": "",
  "animation": { "durationMs": 6000, "transition": "fade", "fx": "pulse", "fxSpeed": 50, "nowDurationMs": 10000 }
}
```

`end` vide = pas de fin (champ grisé). `bind` synchronise le texte avec titre / date / heure. `z` = calque N1, N2, N3… (N1 derrière). Mode `custom` : image entière, souris pour déplacer / réduire.

`animation: null` ou `animation.auto` omis → la timeline **Comme les autres** applique les réglages standard à tous. `animation.auto: false` = sur-mesure pour cet événement.

Effets : `defaultFx`, `fxCycle` (suite qui tourne), `defaultOverlayFx`, `bindFx.title|date|time`. `overlayFxOf` / `slideFxOf`. Zoom avant `zoom-in`, zoom arrière `zoom-out`. Écran nav `animation`.

Événement en cours : un seul `isCurrent` à la fois (`store.upsertEvent` décoche les autres). `nowEvery` (défaut 3) = après N autres diapos, `nowDurationMs` = temps d'affichage (surcharge par événement si `animation.auto: false`). `nowFollowTransition` / `nowFollowFx` (défaut true) reprennent la timeline, sinon `nowTransition` / `nowFx`. Intercalé par `interleaveNow`.

Miniatures agenda / bibliothèque : `renderSlide(..., { playMedia: false })` — les vidéos restent figées. Éditeur et écran jouent le média. Overlay type image = image, GIF ou vidéo (`+ Média`). Fond : `imageId` (photo/GIF) et `videoId` (vidéo) coexistent. `showMedia: image|video|auto` (`auto` = vidéo si présente, sinon image). `resolveBg` choisit le fond. Vidéo : `clipStart` + `clipDur` (max 12 s), boucle du morceau. Flèches du clavier déplacent l'élément sélectionné (Shift = 5 %). Alignement gauche / centre / droite sur les textes.

`imageHasInfo: true` (case « Texte déjà sur l'image », ou + du jour → Image avec texte) → l'image contient déjà titres/dates : `playbackOverlays` masque tout texte ajouté, chrome date/lieu masqué. `hideTexts: true` (icône A barré) masque titre/date/heure du style. `hideBinds` masque un tampon précis (`title|date|time|datetime|venue|logo`) pour cette carte, sans toucher au modèle. Barre bas de l'écran : précédent, lecture, pause, suivant, crayon (titre/date/heure/lieu/logo, emojis, bibliothèque). Copie du jour : bouton latéral du + (tous les jeudis…) ou clic droit sur la carte. `inPlayback: false` masque un élément à l'écran seulement.

`style.themes` : mises en page nommées (titre/date/heure/logo). `style.activeId` = style global. `event.styleId` = autre modèle pour cette carte. `style.places` = bibliothèque de positions. `animation.stamps` reste le jeu du modèle actif. Nav **Personnalisation** (`id: "style"`) : textes, logo, écran (lieu / couleur / horloge / date), aperçu interactif (glisser, poignées, molette, crayon ✎). Bibliothèque `kind: "layout"` = positions + polices + format, sans l'image de fond. `importance` 1/2/3 = Normal / Souvent / Très souvent (la diapo revient 1, 2 ou 3 fois).

`app.js` : `cloud.init()` puis `api.prepare()`. Version locale : Python `0.0.0.0:4848`, fichiers dans `data/`. Téléphone / tablette : même Wi-Fi, `/api/health` donne `lan`. L'écran de projection (`display.html`) peut être fermé. Rail : Agenda, Médias, Style, Diaporama, Paramètres. Bibliothèque, Timeline, Animation restent accessibles depuis ces écrans. QR P2P en secours. Copie `.json`. Drive optionnel. Pas de compte obligatoire. Images/vidéos uniquement. iCloud n'est pas branché.

## Écran (`display.html`)

Query : `range`, `from`, `to`, `now`, `nowInAnim`, `nowText`.
Construit la liste de diapos, enchaîne avec la transition de chaque événement.

## Règle d'or

Une fonction ne parle aux autres que par `store` / `navigate` / `bus`.
Pas d'import en chaîne hors `openEventEditor` (entrée unique de l'éditeur).
