/**
 * FONCTION library
 * Sauvegarde des visuels d'événements fréquents pour les réutiliser.
 * Clic = modifier. Dupliquer. Glisser vers un jour de l'agenda.
 */
import { store, cloneVisual } from "../core/store.js";
import { h, toast, infoDot, openContextMenu } from "../core/dom.js";
import { renderSlide } from "../core/slide.js";
import { withEventAnim } from "../core/style.js";
import { uid } from "../core/id.js";
import { toISODate } from "../core/dates.js";
import { navigate } from "../core/nav.js";
import { openEventEditor, openLibraryEditor } from "./editor.js";

let unsub = null;
let libFilter = "all";

function paint() {
  const root = document.getElementById("library-root");
  if (!root) return;
  const all = store.get().library || [];
  const items = libFilter === "layout"
    ? all.filter((x) => x.kind === "layout")
    : libFilter === "visual"
      ? all.filter((x) => x.kind !== "layout")
      : all;
  const grid = h("div", { class: "lib-grid" });
  if (!items.length) {
    grid.append(
      h("div", { class: "empty-card" },
        h("h3", {}, all.length ? "Aucun dans ce filtre" : "Aucun modèle"),
        h("p", {}, "Dans un événement : Actions → Sauvegarder, ou clic droit / appui prolongé. Cliquez un modèle pour le modifier."),
      ),
    );
  }
  for (const item of items) {
    const slide = h("div", { class: "slide mini" });
    renderSlide(slide, item, { playMedia: false, playback: true, anim: withEventAnim(store.get(), item) });
    const card = h("article", {
      class: "lib-card",
      draggable: "true",
      tip: "Cliquer pour modifier. Glisser vers un jour.",
      onClick: (e) => {
        if (e.target.closest("button")) return;
        openItem(item);
      },
      onContextmenu: (e) => openItemMenu(item, e),
      onDragstart: (e) => {
        e.dataTransfer.setData("application/x-sert-library", item.id);
        e.dataTransfer.effectAllowed = "copy";
      },
    },
      slide,
      h("header", {},
        h("h3", {}, item.name || "Sans nom"),
        h("p", { class: "muted" }, item.kind === "layout"
          ? `Mise en page · ${(item.overlays || []).length} élément(s)`
          : `${(item.overlays || []).length} élément(s)`),
      ),
      h("div", { class: "row wrap lib-actions" },
        h("button", { type: "button", class: "icon-btn", tip: "Ouvrir pour modifier.", onClick: () => openItem(item) }, "✎"),
        h("button", { type: "button", class: "btn ghost", tip: "Créer une copie.", onClick: () => duplicateItem(item) }, "Dupliquer"),
        h("button", { type: "button", class: "btn ghost", tip: "Créer un événement aujourd'hui.", onClick: () => useToday(item) }, "Poser"),
        h("button", { type: "button", class: "icon-btn", tip: "Supprimer", onClick: () => removeItem(item) }, "✕"),
      ),
    );
    grid.append(card);
  }
  root.replaceChildren(
    h("header", { class: "view-head" },
      h("div", { class: "head-lead" },
        h("button", { type: "button", class: "btn back", onClick: () => navigate("agenda") }, "Agenda"),
        h("h1", { class: "row" }, "Modèles", infoDot("Cliquez pour modifier. Glissez un modèle sur un jour de l'agenda.")),
      ),
      h("div", { class: "row wrap" },
        h("button", { type: "button", class: `chip${libFilter === "all" ? " is-on" : ""}`, onClick: () => { libFilter = "all"; paint(); } }, "Tous"),
        h("button", { type: "button", class: `chip${libFilter === "visual" ? " is-on" : ""}`, onClick: () => { libFilter = "visual"; paint(); } }, "Images"),
        h("button", { type: "button", class: `chip${libFilter === "layout" ? " is-on" : ""}`, onClick: () => { libFilter = "layout"; paint(); } }, "Mises en page"),
      ),
    ),
    grid,
  );
}

function openItem(item) {
  if (!store.featureOn("editor")) {
    toast("Éditeur désactivé", "err");
    return;
  }
  openLibraryEditor(item);
}

function duplicateItem(item) {
  const copy = {
    ...structuredClone(item),
    id: uid(item.kind === "layout" ? "lay" : "lib"),
    name: `${(item.name || "Modèle").replace(/ copie$/, "")} copie`,
    createdAt: new Date().toISOString(),
  };
  store.upsertLibrary(copy);
  toast("Modèle dupliqué");
}

function removeItem(item) {
  if (!confirm(`Retirer « ${item.name || "ce modèle"} » ?`)) return;
  store.removeLibrary(item.id);
  toast("Modèle retiré");
}

function openItemMenu(item, e) {
  openContextMenu(e, [
    { label: "Modifier", onClick: () => openItem(item) },
    { label: "Dupliquer", onClick: () => duplicateItem(item) },
    { label: item.kind === "layout" ? "Poser aujourd'hui" : "Poser aujourd'hui", onClick: () => useToday(item) },
    { sep: true },
    { label: "Supprimer", danger: true, onClick: () => removeItem(item) },
  ]);
}

function useToday(item) {
  const ev = {
    id: uid("ev"),
    title: item.name,
    date: toISODate(new Date()),
    start: "20:00",
    end: "",
    allDay: false,
    includeInPlayback: true,
    animation: null,
    notes: "",
    ...cloneVisual(item),
  };
  store.upsertEvent(ev);
  toast("Événement créé pour aujourd'hui");
  if (store.featureOn("editor")) openEventEditor(ev);
}

export const feature = {
  id: "library",
  title: "Bibliothèque",
  icon: "▣",
  nav: false,
  order: 21,
  mount(stage) {
    const root = h("div", { id: "library-root", class: "view" });
    stage.replaceChildren(root);
    paint();
    unsub = store.subscribe(() => {
      if (document.getElementById("library-root")) paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
  },
};
