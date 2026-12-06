/**
 * Registre des fonctions.
 *
 * Ajouter une fonction :
 *   1. Copier js/features/_template.js vers js/features/ma-fonction.js
 *   2. import { feature as maFonction } from "./features/ma-fonction.js";
 *   3. register(maFonction) dans app.js
 *   4. (optionnel) ajouter une clé dans store.features
 *
 * Retirer une fonction :
 *   - Paramètres → Fonctions (désactive l'UI), ou
 *   - commenter register(...) dans app.js, ou
 *   - supprimer le fichier + l'import.
 */
const features = [];

export function register(feature) {
  if (!feature?.id) throw new Error("feature.id obligatoire");
  if (features.some((f) => f.id === feature.id)) {
    console.warn(`[registry] ${feature.id} déjà enregistré`);
    return;
  }
  features.push(feature);
}

export function list() {
  return features.slice();
}

export function get(id) {
  return features.find((f) => f.id === id) || null;
}

export function enabledList(store) {
  return features.filter((f) => {
    if (typeof f.enabled === "function") return f.enabled(store.get());
    return store.featureOn(f.id);
  });
}
