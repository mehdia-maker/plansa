/**
 * FONCTION player
 * Lance le planning en « vidéo » : semaine ou mois.
 * Option événement en cours → dépliant texte + inclusion dans l'animation.
 */
import { store } from "../core/store.js";
import { h, openModal, toast, infoDot } from "../core/dom.js";
import { endOfMonth, endOfWeek, eventIsLive, startOfMonth, startOfWeek, toISODate } from "../core/dates.js";
import { nowMessageOf } from "../core/fx.js";
import { getAgendaCursor } from "./agenda.js";
import { navigate } from "../core/nav.js";
import * as pack from "../core/pack.js";

function rangeFor(kind, date, weekStartsOn) {
  if (kind === "week") {
    const a = startOfWeek(date, weekStartsOn);
    const b = endOfWeek(date, weekStartsOn);
    return { from: toISODate(a), to: toISODate(b), label: "semaine" };
  }
  const a = startOfMonth(date);
  const b = endOfMonth(date);
  return { from: toISODate(a), to: toISODate(b), label: "mois" };
}

export function buildDisplayUrl(opts) {
  const q = new URLSearchParams({
    range: opts.range || "week",
    from: opts.from || "",
    to: opts.to || "",
    now: opts.highlightNow ? "1" : "0",
    nowInAnim: opts.nowInAnim ? "1" : "0",
    nowText: opts.nowText || "",
  });
  if (opts.ids) q.set("ids", opts.ids);
  return pack.withQuery(`/display.html?${q.toString()}`);
}

export function openLaunch() {
  if (!store.featureOn("player")) {
    toast("Fonction lecteur désactivée", "err");
    return;
  }
  const ag = store.get().agenda;
  const date = getAgendaCursor?.() || new Date();
  const nowOn = store.featureOn("nowEvent");
  const current = store.events().find((e) => eventIsLive(e)) || null;

  let kind = "week";
  let highlightNow = !!current?.isCurrent;
  let nowInAnim = true;
  let nowText = current ? nowMessageOf(current, store.get().animation) : (store.get().animation?.nowMessage || "");

  const fold = h("div", { class: "fold", hidden: highlightNow ? undefined : true });
  const nowTextInput = h("textarea", {
    rows: "3",
    placeholder: "Bandeau",
    onInput: (e) => { nowText = e.target.value; },
  });
  nowTextInput.value = nowText;
  if (current) fold.append(h("p", { class: "label" }, current.title));
  fold.append(
    h("label", { class: "field" }, h("span", { class: "row" }, "Bandeau", infoDot("Vide = titre seul.")), nowTextInput),
    h("label", { class: "check" },
      h("input", {
        type: "checkbox",
        checked: true,
        onChange: (e) => { nowInAnim = e.target.checked; },
      }),
      "À l'écran",
    ),
  );

  const nowCheck = h("label", { class: "check big" },
    h("input", {
      type: "checkbox",
      checked: highlightNow ? true : undefined,
      onChange: (e) => {
        highlightNow = e.target.checked;
        fold.hidden = !highlightNow;
      },
    }),
    h("span", {}, "Événement en cours"),
    infoDot(current
      ? `${current.title} — bandeau plus long, les autres continuent.`
      : "Cochez Actuel dans la Timeline, ou écrivez un bandeau."),
  );
  if (!nowOn) nowCheck.hidden = true;

  const themeName = store.get().style?.themes?.find((t) => t.id === store.get().style?.activeId)?.name || "Standard";
  let applyStyle = true;
  const body = h("div", { class: "launch-body" },
    h("div", { class: "seg" },
      h("button", { type: "button", class: "is-on", dataset: { k: "week" } }, "Planning de la semaine"),
      h("button", { type: "button", dataset: { k: "month" } }, "Planning du mois"),
    ),
    h("label", { class: "check" },
      h("input", {
        type: "checkbox",
        checked: true,
        onChange: (e) => { applyStyle = e.target.checked; },
      }),
      `Modèle « ${themeName} » partout`,
      infoDot("Titre, date, heure et logo sur toutes les images. A barré sur une carte masque le texte."),
    ),
    nowCheck,
    fold,
  );

  const seg = body.querySelector(".seg");
  for (const btn of seg.querySelectorAll("button")) {
    btn.addEventListener("click", () => {
      kind = btn.dataset.k;
      for (const b of seg.querySelectorAll("button")) b.classList.toggle("is-on", b === btn);
    });
  }

  const launch = (target) => {
    if (applyStyle) {
      const st = store.get();
      const theme = (st.style?.themes || []).find((t) => t.id === st.style?.activeId);
      if (theme) store.patch({ animation: { stamps: theme.stamps || [] }, style: { activeId: theme.id } });
    }
    const r = rangeFor(kind, date, ag.weekStartsOn ?? 1);
    const url = buildDisplayUrl({
      range: kind,
      from: r.from,
      to: r.to,
      highlightNow,
      nowInAnim: highlightNow && nowInAnim,
      nowText: highlightNow ? nowText : "",
    });
    if (target === "window") {
      const w = window.open(url, "sert-display", "popup=yes,width=1280,height=720");
      if (!w) toast("Autorisez les fenêtres pop-up pour l'écran", "err");
      else toast("Fenêtre écran ouverte — glissez-la sur le moniteur puis F11");
    } else {
      navigate("preview", { url });
    }
  };

  openModal({
    title: "Lancer le planning",
    width: "560px",
    body,
    actions: [
      store.featureOn("playlist")
        ? { label: "Choisir les images", kind: "ghost", icon: "playlist", tip: "Cochez ou décochez jours et médias.", onClick: (close) => { close(); navigate("playlist"); } }
        : null,
      { label: "Voir ici", kind: "ghost", icon: "play", tip: "Joue le planning dans l'app, sans quitter la fenêtre.", onClick: (close) => { launch("preview"); close(); } },
      { label: "Ouvrir l'écran", kind: "primary", icon: "monitor", tip: "Nouvelle fenêtre à glisser sur le moniteur, puis F11.", onClick: (close) => { launch("window"); close(); } },
    ].filter(Boolean),
  });
}

export const feature = {
  id: "player",
  title: "Lancer",
  icon: "▶",
  nav: false,
  order: 5,
  init(ctx) {
    ctx.railLaunch?.addEventListener("click", openLaunch);
  },
};

export const previewFeature = {
  id: "preview",
  title: "Aperçu",
  icon: "▣",
  nav: false,
  order: 99,
  enabled: () => true,
  mount(stage, ctx) {
    const url = ctx?.payload?.url || "/display.html";
    stage.replaceChildren(
      h("div", { class: "view preview-view" },
        h("header", { class: "view-head" },
          h("button", { type: "button", class: "btn back", onClick: () => navigate("agenda") }, "Retour"),
          h("h1", {}, "Aperçu écran"),
          h("button", { type: "button", class: "btn ghost", onClick: () => window.open(url, "sert-display", "popup=yes,width=1280,height=720") }, "Détacher"),
        ),
        h("iframe", { class: "preview-frame", src: url, title: "Aperçu planning" }),
      ),
    );
  },
};
