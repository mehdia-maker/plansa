/**
 * FONCTION settings
 * Onglets : Cloud · Agenda · Animation · Fonctions.
 */
import { store, TRANSITIONS } from "../core/store.js";
import { h, toast, infoDot, ico } from "../core/dom.js";
import { list as listFeatures } from "../core/registry.js";
import { navigate } from "../core/nav.js";
import { cloud, setClientId } from "../core/cloud.js";
import { api } from "../core/api.js";
import { vault } from "../core/vault.js";
import { shareVisual } from "../core/pair.js";
import { shareBar } from "../core/share.js";
import { lanInfo, pageUrl } from "../core/lan.js";
import * as pack from "../core/pack.js";

let tab = "cloud";
let unsub = null;
let unsubCloud = null;

const FEATURE_HELP = {
  agenda: "Calendrier mois / semaine",
  editor: "Éditeur d'image, texte, étirement",
  overlays: "Texte, emoji et images sur la diapo, calques N1/N2/N3, transparence",
  library: "Modèles d'événements réutilisables",
  media: "Pubs, menus, photos, vidéos ; texte sur la diapo",
  playlist: "Liste à cocher + lecture",
  player: "Lancer le planning en vidéo / écran",
  timeline: "Durées et ordre des diapos",
  animation: "Un effet par événement",
  style: "Textes, grilles, logo, lieu",
  layout: "Grilles de textes dans Personnalisation",
  settingsAgenda: "Réglages du calendrier",
  settingsAnimation: "Réglages d'animation",
  display: "Fenêtre écran",
  nowEvent: "Mettre en avant l'événement en cours",
};

function paint() {
  const root = document.getElementById("settings-root");
  if (!root) return;
  const s = store.get();
  if (tab === "agenda" && s.features?.settingsAgenda === false) tab = "cloud";
  if (tab === "animation" && s.features?.settingsAnimation === false) tab = "cloud";
  const tabs = h("div", { class: "settings-tabs" });
  tabs.append(settingsTab("cloud", "Appareils", "Téléphone, copie, Google", "phone"));
  if (s.features?.settingsAgenda !== false) {
    tabs.append(settingsTab("agenda", "Agenda", "Calendrier, horaires, taille", "agenda"));
  }
  if (s.features?.settingsAnimation !== false) {
    tabs.append(settingsTab("animation", "Lecture", "Durées, transitions, événement en cours", "play"));
  }
  tabs.append(settingsTab("fonctions", "Avancé", "Afficher ou masquer un écran", "settings"));

  let body;
  if (tab === "cloud") body = cloudForm();
  else if (tab === "agenda") body = agendaForm(s);
  else if (tab === "animation") body = animForm(s);
  else body = featuresForm(s);

  root.replaceChildren(
    h("header", { class: "view-head" },
      h("div", {},
        h("h1", { class: "row" }, "Paramètres", infoDot("Appareils, Agenda, Lecture, Avancé.")),
      ),
    ),
    tabs,
    body,
  );
}

function driveHasAgenda(remote) {
  if (!remote || typeof remote !== "object") return false;
  return !!(remote.events || []).length
    || !!(remote.media || []).length
    || !!(remote.library || []).length;
}

async function connectGoogle() {
  try {
    const remote = await cloud.signIn();
    if (driveHasAgenda(remote)) {
      await store.load();
      await cloud.hydrate(store.get());
      store.patch({}, { persist: false });
      toast("Agenda chargé depuis votre Drive");
    } else {
      await cloud.saveState(store.get());
      await cloud.pushLocalMedia(store.get());
      toast("Agenda enregistré dans votre Drive");
    }
  } catch (err) {
    toast(err.message || "connexion Google impossible", "err");
  }
  paint();
}

let lastUsage = { files: 0, bytes: 0 };

function fmtBytes(n) {
  const x = Number(n) || 0;
  if (x < 1024) return `${x} o`;
  if (x < 1024 * 1024) return `${Math.round(x / 1024)} Ko`;
  return `${(x / (1024 * 1024)).toFixed(1)} Mo`;
}

function whereLabel() {
  const w = api.where();
  if (w === "google") return "Google Drive (votre compte)";
  if (w === "pack") return "lien d'agenda en ligne";
  if (w === "server") return "PC local (fichiers sur ce PC)";
  return "cet appareil (navigateur)";
}

let lanCache = null;
function refreshLan() {
  lanInfo().then((info) => {
    const key = info?.url || "";
    if (lanCache?.url === key) return;
    lanCache = info || { url: pageUrl(), loop: true };
    if (document.getElementById("settings-root") && tab === "cloud") paint();
  }).catch(() => {});
}

function quotaBar(used, max) {
  const pct = Math.min(100, Math.round((used / Math.max(1, max)) * 100));
  return h("div", { class: "quota", title: `${fmtBytes(used)} / ${fmtBytes(max)}` },
    h("i", { style: { width: `${pct}%` } }),
  );
}

function cloudForm() {
  const on = cloud.isOn();
  const p = cloud.profile();
  const device = api.where() === "device";
  if (device) {
    vault.usage().then((u) => {
      if (u.files === lastUsage.files && u.bytes === lastUsage.bytes) return;
      lastUsage = u;
      if (document.getElementById("settings-root") && tab === "cloud") paint();
    }).catch(() => {});
  }
  const idInput = h("input", {
    type: "text",
    value: cloud.clientId(),
    placeholder: "xxxx.apps.googleusercontent.com",
    spellcheck: "false",
    onChange: (e) => setClientId(e.target.value),
  });
  const online = pack.isPublicHttps();
  if (online && !pack.shareUrl()) {
    pack.ensure(store.get()).then(() => {
      if (document.getElementById("settings-root") && tab === "cloud") paint();
    }).catch(() => {});
  }
  if (!online) refreshLan();
  const shareUrl = online ? (pack.shareUrl() || pageUrl()) : (lanCache?.url || pageUrl());
  return h("div", { class: "col cloud-stack" },
    h("section", { class: "panel is-tight share-panel" },
      h("h3", { class: "row" }, ico("phone"), "Téléphone", infoDot(online
        ? "Le planning est en ligne. Le PC peut être éteint. L'écran de diffusion (tablette ou clé) reste allumé."
        : "Les fichiers restent sur le PC. L'écran de projection peut être fermé : Lancer.bat suffit.")),
      shareVisual(shareUrl, { loop: online ? !pack.shareUrl() : !lanCache?.lan, online }),
      h("p", { class: "muted" }, `Enregistré : ${whereLabel()}.`),
      device
        ? h("div", { class: "col share-quota" },
          h("p", { class: "muted" }, `${lastUsage.files} / ${vault.maxFiles} médias · ${fmtBytes(lastUsage.bytes)} / ${fmtBytes(vault.maxBytes)}`),
          quotaBar(lastUsage.bytes, vault.maxBytes),
        )
        : null,
    ),
    shareBar(shareUrl, { allowImport: true, onImport: () => paint() }),
    h("section", { class: "panel is-tight" },
      h("h3", { class: "row" }, ico("cloud"), "Google Drive", infoDot("Si vous avez Gmail : le même agenda se met à jour tout seul. Les fichiers restent DANS VOTRE Drive, dossier Agendact. Sans Google, utilisez la copie à emporter.")),
      on
        ? h("p", { class: "lede" }, `Connecté : ${p?.email || "Google"}.`)
        : h("p", { class: "lede" }, "Inutile si vous n'avez pas Google. iPhone : même compte Gmail, ou une copie à emporter."),
      on
        ? h("div", { class: "row wrap" },
          h("button", { type: "button", class: "btn talk ghost", onClick: () => { cloud.signOut(); toast("Déconnecté"); paint(); } }, ico("close"), "Déconnecter"),
          h("button", {
            type: "button",
            class: "btn talk primary",
            onClick: async () => {
              try {
                await cloud.saveState(store.get());
                await cloud.pushLocalMedia(store.get());
                toast("Synchronisé");
              } catch (err) {
                toast(err.message || "sync impossible", "err");
              }
            },
          }, ico("cloud"), "Synchroniser"),
        )
        : h("button", { type: "button", class: "btn talk ghost", onClick: connectGoogle }, ico("cloud"), "Continuer avec Google"),
    ),
    h("details", { class: "share-more tech-fold" },
      h("summary", {}, "Réglage Google (une fois)"),
      h("p", { class: "muted" }, "Seulement pour Drive."),
      field("ID client", idInput, "Se termine par .apps.googleusercontent.com."),
    ),
  );
}

function settingsTab(id, title, sub, icon) {
  return h("button", {
    type: "button",
    class: `settings-tab${tab === id ? " is-on" : ""}`,
    onClick: () => { tab = id; paint(); },
  },
    icon ? h("span", { class: `picto sm picto-${icon}`, "aria-hidden": "true" }) : null,
    h("span", { class: "tab-copy" },
      h("strong", {}, title),
      h("em", {}, sub),
    ),
  );
}

function agendaForm(s) {
  const a = s.agenda;
  return h("section", { class: "panel is-tight form-grid" },
    field("Nom de l'app", input(a.title, (v) => patchAgenda({ title: v })), "Nom dans l'application. Lieu, couleur et horloge : Personnalisation."),
    field("Semaine commence", select(
      [["1", "Lundi"], ["0", "Dimanche"]],
      String(a.weekStartsOn ?? 1),
      (v) => patchAgenda({ weekStartsOn: Number(v) }),
    )),
    field("Première heure", h("input", { type: "time", value: a.dayStart, onChange: (e) => patchAgenda({ dayStart: e.target.value }) })),
    field("Dernière heure", h("input", { type: "time", value: a.dayEnd, onChange: (e) => patchAgenda({ dayEnd: e.target.value }) })),
    field("Taille de l'agenda", h("input", {
      type: "range", min: "60", max: "180", step: "10",
      value: String(Math.min(180, Math.max(60, Number(a.zoom) || 100))),
      onInput: (e) => patchAgenda({ zoom: Number(e.target.value) }),
    }), "Agrandir ou rétrécir le calendrier. Aussi − / + en haut de l'agenda."),
    check("Week-end dans le mois", a.showWeekends !== false, (v) => patchAgenda({ showWeekends: v }), "Décochez pour masquer samedi et dimanche dans la vue mois."),
  );
}

function animForm(s) {
  const a = s.animation;
  return h("section", { class: "panel is-tight form-grid" },
    h("div", { class: "row wrap", style: { gridColumn: "1 / -1" } },
      h("button", {
        type: "button",
        class: "btn ghost",
        tip: "Cochez les diapos et réglez la lecture.",
        onClick: () => navigate("playlist"),
      }, "Diaporama"),
      h("button", {
        type: "button",
        class: "btn ghost",
        tip: "Durée d'un jour en particulier.",
        onClick: () => navigate("timeline"),
      }, "Par jour"),
    ),
    field("Durée d'une diapo (s)", h("input", {
      type: "number", min: "1", max: "120", step: "0.5",
      value: (a.defaultDurationMs / 1000).toString(),
      onChange: (e) => store.patch({ animation: { defaultDurationMs: Math.round(Number(e.target.value) * 1000) } }),
    }), "Temps d'affichage de chaque visuel."),
    field("Transition", select(
      TRANSITIONS.map((t) => [t.id, t.label]),
      a.defaultTransition,
      (v) => store.patch({ animation: { defaultTransition: v } }),
    )),
    field("Pause (s)", h("input", {
      type: "number", min: "0", max: "10", step: "0.1",
      value: ((a.gapMs || 0) / 1000).toString(),
      onChange: (e) => store.patch({ animation: { gapMs: Math.round(Number(e.target.value) * 1000) } }),
    })),
    check("Boucle", a.loop !== false, (v) => store.patch({ animation: { loop: v } })),
    check("Léger zoom", a.kenBurns !== false, (v) => store.patch({ animation: { kenBurns: v } }), "L'image avance un peu pendant l'affichage."),
    check("Bandeau actuel", a.showNowBadge !== false, (v) => store.patch({ animation: { showNowBadge: v } }), "Message sur la diapo de l'événement en cours."),
    field("Message actuel", input(a.nowMessage || "Vous pouvez rentrer", (v) => store.patch({ animation: { nowMessage: v } })), "Bandeau de l'événement en cours."),
    field("Après N images", h("input", {
      type: "number", min: "1", max: "20", step: "1",
      value: String(a.nowEvery || 3),
      onChange: (e) => store.patch({ animation: { nowEvery: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 3))) } }),
    }), "L'événement actuel revient après N autres diapos."),
    field("Durée actuel (s)", h("input", {
      type: "number", min: "1", max: "180", step: "0.5",
      value: ((a.nowDurationMs || a.defaultNowDurationMs || 18000) / 1000).toString(),
      onChange: (e) => {
        const ms = Math.round(Number(e.target.value) * 1000);
        store.patch({ animation: { nowDurationMs: ms, defaultNowDurationMs: ms } });
      },
    })),
  );
}

function featuresForm(s) {
  const wrap = h("section", { class: "panel is-tight" },
    h("h3", { class: "row" }, "Écrans", infoDot("Décochez pour retirer un écran. Recochez pour le ramener.")),
  );
  const list = h("div", { class: "feat-list" });
  const known = listFeatures();
  const ids = new Set(known.map((f) => f.id));
  for (const f of known) {
    list.append(featureRow(f.id, f.title, FEATURE_HELP[f.id] || "", s.features?.[f.id] !== false));
  }
  for (const id of Object.keys(s.features || {})) {
    if (ids.has(id)) continue;
    list.append(featureRow(id, id, FEATURE_HELP[id] || "", s.features[id] !== false));
  }
  wrap.append(list);
  return wrap;
}

function featureRow(id, title, help, on) {
  return h("label", { class: "feat-row" },
    h("input", {
      type: "checkbox",
      checked: on ? true : undefined,
      onChange: (e) => {
        store.update((st) => {
          st.features = { ...st.features, [id]: e.target.checked };
          return st;
        });
        toast(e.target.checked ? `${title} activé` : `${title} retiré`);
      },
    }),
    h("div", { class: "row" },
      h("strong", {}, title),
      help ? infoDot(help) : null,
    ),
  );
}

function patchAgenda(partial) {
  store.patch({ agenda: partial });
}

function field(label, inputEl, info) {
  return h("label", { class: "field" },
    h("span", { class: "row" }, label, info ? infoDot(info) : null),
    inputEl,
  );
}

function input(value, onChange) {
  return h("input", { type: "text", value, onChange: (e) => onChange(e.target.value) });
}

function select(pairs, value, onChange) {
  const sel = h("select", { onChange: (e) => onChange(e.target.value) });
  for (const [id, label] of pairs) {
    const opt = h("option", { value: id }, label);
    if (String(id) === String(value)) opt.selected = true;
    sel.append(opt);
  }
  return sel;
}

function check(label, on, onChange, info) {
  return h("label", { class: "check" },
    h("input", { type: "checkbox", checked: on ? true : undefined, onChange: (e) => onChange(e.target.checked) }),
    label,
    info ? infoDot(info) : null,
  );
}

export const feature = {
  id: "settings",
  title: "Paramètres",
  icon: "⚙",
  nav: true,
  order: 80,
  enabled: () => true,
  mount(stage) {
    const root = h("div", { id: "settings-root", class: "view" });
    stage.replaceChildren(root);
    paint();
    unsub = store.subscribe(() => {
      if (document.getElementById("settings-root") && tab === "fonctions") paint();
    });
    unsubCloud = cloud.onChange(() => {
      if (document.getElementById("settings-root") && tab === "cloud") paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
    unsubCloud?.();
    unsubCloud = null;
  },
};
