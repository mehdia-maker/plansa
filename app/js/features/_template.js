/**
 * MODELE DE FONCTION
 * -------------------
 * 1. Copier ce fichier vers ma-fonction.js
 * 2. Changer id / title
 * 3. register() dans app.js
 *
 * Hooks disponibles :
 *   init(ctx)           au démarrage
 *   mount(stage, ctx)   quand on ouvre l'écran de la fonction (si nav:true)
 *   unmount()
 *   extendEditor(root, event, ctx)   boutons supplémentaires dans l'éditeur
 *   extendLaunch(form, ctx)          champs dans la fenêtre « Lancer »
 */
export const feature = {
  id: "exemple",
  title: "Exemple",
  icon: "◆",
  nav: false,
  order: 90,
  enabled: (state) => state.features?.exemple !== false,
  init() {},
  mount(stage) {
    stage.replaceChildren();
    stage.append("Nouvelle fonction.");
  },
  unmount() {},
};
