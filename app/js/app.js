/**
 * Point d'entrée Agendact.
 * Pour ajouter une fonction : import + register() ci-dessous.
 * Pour retirer : commenter le register, ou Paramètres → Fonctions.
 */
import { store } from "./core/store.js";
import { register, get, list } from "./core/registry.js";
import { setNavigator } from "./core/nav.js";
import { h, initTips } from "./core/dom.js";
import { cloud } from "./core/cloud.js";
import { api } from "./core/api.js";
import { pairIdFromUrl, runReceive } from "./core/pair.js";
import * as pack from "./core/pack.js";
import { feature as agenda } from "./features/agenda.js";
import { feature as editor } from "./features/editor.js";
import { feature as library } from "./features/library.js";
import { feature as media } from "./features/media.js";
import { feature as timeline } from "./features/timeline.js";
import { feature as playlist } from "./features/playlist.js";
import { feature as animation } from "./features/animation.js";
import { feature as style, layoutFeature } from "./features/style.js";
import { feature as settings } from "./features/settings.js";
import { feature as player, previewFeature, openLaunch } from "./features/player.js";

register(agenda);
register(editor);
register(media);
register(library);
register(playlist);
register(timeline);
register(animation);
register(layoutFeature);
register(style);
register(settings);
register(player);
register(previewFeature);
register({ id: "overlays", title: "Éléments plaçables", icon: "Aa", nav: false, order: 16 });
register({ id: "nowEvent", title: "Événement en cours", icon: "●", nav: false, order: 6 });
register({ id: "settingsAgenda", title: "Paramètres agenda", nav: false, order: 81 });
register({ id: "settingsAnimation", title: "Paramètres animation", nav: false, order: 82 });
register({ id: "display", title: "Écran", nav: false, order: 7 });

let current = { id: "agenda", payload: null };
let mounted = null;

setNavigator((id, payload) => {
  current = { id, payload };
  mountView();
  syncNav();
});

function isOn(f) {
  if (typeof f.enabled === "function") return f.enabled(store.get());
  return store.featureOn(f.id);
}

function navFeatures() {
  return list().filter((f) => f.nav && isOn(f)).sort((a, b) => (a.order || 50) - (b.order || 50));
}

function renderRail() {
  const nav = document.getElementById("rail-nav");
  const launch = document.getElementById("rail-launch");
  nav.replaceChildren();
  for (const f of navFeatures()) {
    nav.append(
      h("button", {
        type: "button",
        class: `rail-item ${current.id === f.id ? "is-on" : ""}`,
        dataset: { id: f.id },
        tip: ({
          agenda: "Planning du mois : jours, programme, activités.",
          media: "Pubs, menus, photos et vidéos sans date.",
          library: "Modèles à réutiliser.",
          playlist: "Ce qui passe à l'écran, durées et effets.",
          timeline: "Durée d'un jour en particulier.",
          animation: "Effet d'un jour en particulier.",
          layout: "Grilles de textes (dans Style).",
          style: "Textes, grilles, logo et lieu sur les images.",
          settings: "Téléphone, copie, agenda, lecture.",
        })[f.id] || f.title,
        onClick: () => {
          mounted?.unmount?.();
          current = { id: f.id, payload: null };
          mountView();
          syncNav();
        },
      },
        h("span", { class: `rail-ico ico ico-${f.id}`, "aria-hidden": "true" }),
        h("span", {}, f.title),
      ),
    );
  }
  launch.hidden = !store.featureOn("player");
}

function syncNav() {
  for (const btn of document.querySelectorAll(".rail-item")) {
    btn.classList.toggle("is-on", btn.dataset.id === current.id);
  }
}

function mountView() {
  const stage = document.getElementById("stage");
  mounted?.unmount?.();
  // Un écran s'ouvre toujours en haut (l'agenda peut être descendu jusqu'au jour cliqué).
  stage.scrollTop = 0;
  window.scrollTo(0, 0);
  let feat = get(current.id);
  if (!feat || (feat.nav && !isOn(feat))) feat = get("agenda") || list()[0];
  mounted = feat;
  feat.mount?.(stage, { payload: current.payload, store });
}

function tickClock() {
  const el = document.getElementById("rail-clock");
  if (!el) return;
  const n = new Date();
  el.textContent = n.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function applyAccent() {
  const c = store.get().agenda?.accent;
  if (c) document.documentElement.style.setProperty("--copper", c);
}

async function boot() {
  const errBox = document.getElementById("boot-error");
  await cloud.init();
  await api.prepare();
  try {
    await store.load();
    errBox.hidden = true;
  } catch (err) {
    errBox.hidden = false;
    errBox.textContent = cloud.isOn()
      ? ("Drive injoignable — " + err.message)
      : "Agenda sur cet appareil. Une copie à emporter se trouve dans Paramètres → Cloud.";
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  applyAccent();
  pack.startKeepAlive(() => store.get());
  const bootView = new URLSearchParams(location.search).get("view");
  const bootId = new URLSearchParams(location.search).get("id");
  if (bootView && get(bootView)) current = { id: bootView, payload: bootId ? { id: bootId } : null };
  renderRail();
  initTips();
  const launchBtn = document.getElementById("rail-launch");
  launchBtn.dataset.tip = "Ouvre le planning en plein écran (semaine ou mois).";
  launchBtn.addEventListener("click", openLaunch);
  const helpBtn = document.getElementById("rail-help");
  helpBtn.dataset.tip = "Petit guide des écrans Agenda, Image, Diaporama, Timeline et Lancer.";
  helpBtn.addEventListener("click", showHelp);
  for (const f of list()) f.init?.({ store });
  mountView();
  tickClock();
  setInterval(tickClock, 1000);
  api.hydrate(store.get())
    .then(() => store.patch({}, { persist: false }))
    .catch(() => {});
  const pair = pairIdFromUrl();
  if (pair) runReceive(pair);
  let featKey = JSON.stringify(store.get().features);
  store.subscribe(() => {
    applyAccent();
    const next = JSON.stringify(store.get().features);
    if (next !== featKey) {
      featKey = next;
      renderRail();
      syncNav();
    }
  });
  let fromScreen = null;
  window.addEventListener("message", (e) => {
    if (e.data?.type !== "agendact-state") return;
    clearTimeout(fromScreen);
    fromScreen = setTimeout(() => store.load(), 400);
  });
}

function showHelp() {
  current = { id: "__help", payload: null };
  mounted?.unmount?.();
  mounted = { unmount() {} };
  const stage = document.getElementById("stage");
  stage.replaceChildren(
    h("div", { class: "view help-view" },
      h("header", { class: "view-head" }, h("h1", {}, "Comment ça marche")),
      h("div", { class: "help-grid" },
        helpCard("1. Agenda", "Planning, programme, activités. + sur un jour : image, tous les jeudis, modèle. Clic droit ou appui prolongé sur une carte : menu.", "agenda"),
        helpCard("2. Médias", "Pubs, menus snack, photos, vidéos — sans date. Importez, posez du texte, cochez dans Diaporama.", "media"),
        helpCard("3. Style", "Textes, grilles, logo, lieu. Un clic agenda ouvre cet écran. Modèles : bouton dans l'agenda.", "style"),
        helpCard("4. Diaporama", "Cochez ce qui passe à l'écran. Durée et effets en haut. Tester, puis Lancer l'écran.", "playlist"),
        helpCard("5. Écran", "Tablette, clé TV ou PC branché sur le moniteur, F11. Cet appareil-là reste allumé. Le PC du bureau peut être éteint.", "monitor"),
        helpCard("6. Partager", "Carré à l'accueil : même planning en 4G, PC éteint. Gros fichiers : copie USB. WhatsApp ne porte pas les vidéos.", "send"),
        helpCard("7. Paramètres", "Lien en ligne, copie fichier, agenda, lecture. Google plus tard si besoin.", "settings"),
      ),
    ),
  );
  syncNav();
}

function helpCard(title, text, icon) {
  return h("article", { class: "panel is-tight help-card" },
    icon ? h("span", { class: `picto picto-${icon}`, "aria-hidden": "true" }) : null,
    h("h3", {}, title),
    h("p", {}, text),
  );
}

boot();
