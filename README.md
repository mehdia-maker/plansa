# Agendact

Application pour composer un planning visuel (images, texte, emoji, GIF, vidéo) et le **projeter sur un écran** en boucle, comme une vidéo pub.

Adresse publique : **https://agendact.onrender.com/** (Render). Double-clic `Lancer.bat` ouvre l'app **en ligne**. Le PC peut rester éteint. `.\Lancer.ps1 -Local` relance le Python Wi-Fi si besoin. Publication : `python tools/publish.py`.

---

## Liste des fonctions (tout est codé)

1. **Agenda mois** — grille du mois, + sur chaque jour, cartes d'événements 16:9, taille − / +.
2. **Agenda semaine** — 7 jours (samedi et dimanche inclus), blocs selon l'heure.
3. **Créer / ouvrir un événement** — clic + ou clic sur une carte.
4. **Média du jour** — image et vidéo séparées, Afficher l'une ou l'autre, Texte déjà sur l'image évite d'écrire par-dessus. Vidéo rognée 12 s max.
5. **Étirement d'image** — Recadrer · Entier · Étirer · Manuel (jauges + souris / poignées / molette).
6. **Texte, emoji, image** — + Texte écrit tout de suite, + Image sur la diapo, calques N1/N2/N3, transparence, titre/date/heure liés, police, alignement, flèches du clavier.
7. **Fin d'événement optionnelle** — champ grisé si vide.
8. **Agenda plein format** — cartes 16:9, + = dépliant (jour, tous les jeudis, bibliothèque), clic droit.
9. **Média** — pubs, photos d'événement, vidéos, présentations pour le diaporama (import, recadrage, rognage jusqu'à 60 s, durée, texte et images posés sur la diapo). Sans date d'agenda.
10. **Diaporama** — liste à cocher des jours et médias : cocher pour projeter, décocher pour garder sans afficher. Sur chaque média / pub : durée à l'écran (s) et fréquence (toutes les N diapos, ou à la fin).
11. **Bibliothèque** — clic pour modifier, Dupliquer, poser, glisser, appliquer à tous les jeudis, mises en page.
12. **Lancer le planning** — semaine ou mois, aperçu ici ou fenêtre écran.
13. **Événement en cours** — un seul à la fois, bandeau, plus long, revient après N images, les autres continuent.
14. **Aperçu dans l'app** ou **fenêtre écran** (à glisser sur le moniteur, F11).
15. **Timeline** — Comme les autres, ou sur-mesure par événement, test de séquence.
16. **Paramètres agenda** — nom de l'app, début de semaine, plage horaire, taille, week-end.
17. **Paramètres animation** — durée, transition, pause, boucle, léger zoom, événement en cours.
18. **Paramètres fonctions** — activer / désactiver chaque module sans toucher au code.
19. **Personnalisation** — un clic sur un événement ouvre cet écran : jour, image, textes et grilles ensemble (calque auto/manuel, chips, logo, grilles compactes), thème (lieu, couleur, modèles). Agenda : A barré masque le texte, ◆ choisit un modèle.
20. **Transitions et effets** — fondu, glissement, zoom, clignote, vitesse réglable.
21. **Persistance** — en ligne : lien d'agenda (JSON + fichiers). En local (`-Local`) : `data/db.json` + `data/images/`. Google Drive optionnel.
22. **Cloud Google** — Paramètres → Cloud : le même agenda et les mêmes médias sur PC, tablette et téléphone, dans **votre** Drive (15 Go gratuits). Les outils du diaporama restent ceux de l'app.

---

## Comment l'app fonctionne (rapide)

```
Lancer.ps1      →  URL publique (Render) par défaut
Lancer.ps1 -Local → server.py (port 4848)  /api/state  /api/images  /api/media
Navigateur      →  app.js  (store + fonctions)
Écran           →  display.html  (même agenda, tablette allumée)
```

- **Données** : un seul objet JSON (événements, bibliothèque, réglages, flags de fonctions). En local : `data/db.json`. Connecté à Google : dossier `Agendact/` dans **votre** Drive.
- **Diapo** : `js/core/slide.js` dessine la même image partout (éditeur, bibliothèque, écran).
- **Navigation** : `navigate("agenda")`, `navigate("editor", { id })`.
- **Communication interne** : `js/core/bus.js` si une fonction doit parler à une autre sans import circulaire.

### Ajouter une fonction

1. Copier `app/js/features/_template.js` vers `app/js/features/ma-fonction.js`.
2. Dans `app/js/app.js` : `import` + `register(maFonction)`.
3. Optionnel : clé dans `store.features` pour le panneau Paramètres → Fonctions.

### Retirer une fonction

- **Sans code** : Paramètres → Fonctions → décocher.
- **Avec code** : commenter le `register(...)` dans `app.js`, ou supprimer le fichier.

---

## Cloud (PC, tablette, téléphone)

Pas besoin de compte. Le lien en ligne porte le planning et les médias du diaporama (limites de taille). Ce n'est pas un disque générique.

| | Rôle |
|---|---|
| **Lien en ligne** | Carré à l'accueil. PC éteint, 4G, même planning (images 5 Mo, vidéos 20 Mo). |
| **Wi-Fi local** | `Lancer.ps1 -Local` : le PC tourne, le téléphone ouvre l'adresse. |
| **QR / envoi direct** | Secours si les appareils ne sont pas sur le même Wi-Fi (les deux allumés). |
| **Cet appareil** | Sans serveur : coffre navigateur. 25 Mo / fichier, 40 médias, 150 Mo. |
| **Copie à emporter** | Fichier `.json` que *vous* rangez (USB, Fichiers, mail). |
| **Google Drive** | Optionnel. Dossier `Agendact/` dans *votre* Drive. |

Uniquement jpg, png, webp, gif, mp4, webm — pour les diapos, pas pour stocker n'importe quoi.

---

## Écran

1. Composez les jours dans l'agenda.
2. **Lancer l'écran** → Semaine ou Mois.
3. Cochez **événement actuel** si besoin (un seul), réglez fréquence et durée dans la Timeline.
4. **Ouvrir l'écran** → glisser la fenêtre sur le second moniteur → **F11**.
   Barre bas : précédent, lecture, pause, suivant, **Modifier**. En édition : glisser logo/textes, clic droit (couleur, caractères, dupliquer, avant/arrière), ✕ pour retirer. Espace = lecture/pause, **E** = modifier, **F** = plein écran.

---

## Fichiers utiles

| Fichier | Rôle |
|---|---|
| `server.py` | HTTP + JSON, stdlib Python uniquement |
| `app/js/app.js` | Branchement des fonctions |
| `app/js/features/` | Une fonction = un module |
| `app/js/core/` | Store, dates, API, diapo, registre |
| `data/db.json` | Sauvegarde |
| `ARCHITECTURE.md` | Carte du code et modèle de données |
