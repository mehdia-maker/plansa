/**
 * FONCTION timeline
 * Durées, importance, événement en cours, effets, test de séquence.
 */
import { store, TRANSITIONS } from "../core/store.js";
import { h, toast, infoDot, flySelect, placeFlyout, clearFlyHost } from "../core/dom.js";
import { compareEvents, eventIsLive, formatDayShort, parseISODate } from "../core/dates.js";
import { durationMsOf, fxSpeedOf, IMPORTANCE, nowDurationMsOf, nowEveryOf, nowFollowFx, nowFollowTransition, nowMessageOf, OVERLAY_FX, repeatsOf, SLIDE_FX, transitionOf, usesAuto } from "../core/fx.js";
import { overlayText, fillThumb } from "../core/slide.js";
import { openEventEditor } from "./editor.js";
import { buildDisplayUrl } from "./player.js";
import { navigate } from "../core/nav.js";

let unsub = null;
let stdFoldOpen = false;
let nowFxOpen = false;
const extraOpen = new Set();

function durationOf(ev, anim) {
  return durationMsOf(ev, anim, { live: false });
}

function animOf(e, anim) {
  return {
    durationMs: durationOf(e, anim),
    transition: transitionOf(e, anim),
    fx: e.animation?.fx || "none",
    fxSpeed: fxSpeedOf(e.animation?.fxSpeed),
    nowDurationMs: e.animation?.nowDurationMs ?? null,
  };
}

function patchAnim(e, partial) {
  store.upsertEvent({
    ...e,
    animation: { ...animOf(e, store.get().animation), auto: false, ...partial },
  });
}

function setEventAuto(e, on) {
  if (on) {
    extraOpen.delete(e.id);
    store.upsertEvent({ ...e, animation: null });
    toast("Paramètres standard appliqués");
    return;
  }
  extraOpen.add(e.id);
  store.upsertEvent({
    ...e,
    animation: { ...animOf(e, store.get().animation), auto: false },
  });
}

function playableEvents() {
  return store.events().filter((e) => e.includeInPlayback !== false).slice().sort(compareEvents);
}

export function testPlayback({ ids, fromId } = {}) {
  let list = playableEvents();
  if (ids?.length) list = list.filter((e) => ids.includes(e.id));
  else if (fromId) {
    const i = list.findIndex((e) => e.id === fromId);
    list = i >= 0 ? list.slice(i) : list;
  }
  const mediaOn = (store.get().media || []).some((m) => m.includeInPlayback !== false && (m.imageId || m.videoId));
  if (!list.length && !mediaOn) {
    toast("Rien à tester", "err");
    return;
  }
  const dates = list.map((e) => e.date).filter(Boolean).sort();
  const live = list.some((e) => eventIsLive(e));
  const url = buildDisplayUrl({
    range: "test",
    from: dates[0] || "",
    to: dates[dates.length - 1] || "",
    ids: list.map((e) => e.id).join(",") || "__none__",
    highlightNow: live,
    nowInAnim: true,
    nowText: live ? nowMessageOf(list.find((e) => eventIsLive(e)), store.get().animation) : "",
  });
  navigate("preview", { url });
}

function paint() {
  clearFlyHost("timeline");
  const root = document.getElementById("timeline-root");
  if (!root) return;
  const anim = store.get().animation;
  const events = store.events().slice().sort(compareEvents);
  const playable = events.filter((e) => e.includeInPlayback !== false);
  const total = playable.reduce((s, e) => {
    const live = eventIsLive(e);
    return s + durationMsOf(e, anim, { live }) * repeatsOf(e) + (anim.gapMs || 0);
  }, 0);

  const nowInput = h("input", {
    type: "text",
    value: anim.nowMessage || "Vous pouvez rentrer",
    placeholder: "Vous pouvez rentrer",
    onChange: (e) => store.patch({ animation: { nowMessage: e.target.value } }),
  });
  const followT = nowFollowTransition(anim);
  const followFx = nowFollowFx(anim);
  const nowEvery = nowEveryOf(anim);
  const nowDur = nowDurationMsOf(anim);
  const nowFxBody = nowFxOpen
    ? h("div", { class: "fold" },
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: followT ? true : undefined,
          onChange: (e) => store.patch({ animation: { nowFollowTransition: e.target.checked } }),
        }),
        "Même transition que la timeline",
      ),
      followT ? null : field("Transition", selectOpts(TRANSITIONS, anim.nowTransition || anim.defaultTransition || "fade", (v) => store.patch({ animation: { nowFollowTransition: false, nowTransition: v } }))),
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: followFx ? true : undefined,
          onChange: (e) => store.patch({ animation: { nowFollowFx: e.target.checked } }),
        }),
        "Même animation d'image que la timeline",
      ),
      followFx ? null : h("div", { class: "tl-card-grid" },
        field("Animation image", selectOpts(SLIDE_FX, anim.nowFx || "none", (v) => store.patch({ animation: { nowFollowFx: false, nowFx: v } }))),
        speedBar(anim.nowFxSpeed, (v) => store.patch({ animation: { nowFollowFx: false, nowFxSpeed: v } })),
      ),
    )
    : null;
  const nowFxBtn = h("button", {
    type: "button",
    class: `fold-toggle${nowFxOpen ? " is-open" : ""}`,
    onClick: () => { nowFxOpen = !nowFxOpen; paint(); },
  }, nowFxOpen ? "Moins d'animations" : "Animations");
  const nowPanel = h("section", { class: "panel is-tight" },
    h("h3", { class: "row" }, "Événement en cours", infoDot("Cochez Actuel sur une carte. Ici : fréquence, durée, animations.")),
    h("div", { class: "tl-card-grid" },
      field("Message", nowInput),
      h("label", { class: "field compact" },
        h("span", { class: "row" }, "Après N images", infoDot("3 = trois diapos, puis l'événement actuel, et ça recommence.")),
        h("input", {
          type: "number", min: "1", max: "20", step: "1",
          value: String(nowEvery),
          onChange: (e) => store.patch({ animation: { nowEvery: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 3))) } }),
        }),
      ),
      field("Temps (s)", h("input", {
        type: "number", min: "1", max: "180", step: "0.5",
        value: (nowDur / 1000).toString(),
        onChange: (e) => {
          const ms = Math.round(Number(e.target.value) * 1000);
          store.patch({ animation: { nowDurationMs: ms, defaultNowDurationMs: ms } });
        },
      })),
    ),
    nowFxBtn,
    nowFxBody,
  );

  const autoOn = anim.auto !== false;
  const stdFold = h("div", { class: "fold", hidden: stdFoldOpen ? undefined : true },
    h("div", { class: "tl-card-grid" },
      field("Durée d'affichage (s)", h("input", {
        type: "number", min: "1", max: "120", step: "0.5",
        value: (anim.defaultDurationMs / 1000).toString(),
        onChange: (e) => store.patch({ animation: { defaultDurationMs: Math.round(Number(e.target.value) * 1000) } }),
      })),
      field("Transition", selectOpts(TRANSITIONS, anim.defaultTransition, (v) => store.patch({ animation: { defaultTransition: v } }))),
      field("Pause entre diapos (s)", h("input", {
        type: "number", min: "0", max: "10", step: "0.1",
        value: ((anim.gapMs || 0) / 1000).toString(),
        onChange: (e) => store.patch({ animation: { gapMs: Math.round(Number(e.target.value) * 1000) } }),
      })),
      field("Animation image", selectOpts(SLIDE_FX, anim.defaultFx || "none", (v) => store.patch({ animation: { defaultFx: v, fxCycle: v === "none" ? [] : (anim.fxCycle || []) } }))),
      field("Animation texte", selectOpts(OVERLAY_FX, anim.defaultOverlayFx || "none", (v) => store.patch({ animation: { defaultOverlayFx: v } }))),
      speedBar(anim.defaultFxSpeed, (v) => store.patch({ animation: { defaultFxSpeed: v } })),
    ),
    h("div", { class: "row wrap" },
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: anim.loop !== false ? true : undefined,
          onChange: (e) => store.patch({ animation: { loop: e.target.checked } }),
        }),
        "Boucle infinie",
      ),
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: anim.kenBurns !== false ? true : undefined,
          onChange: (e) => store.patch({ animation: { kenBurns: e.target.checked } }),
        }),
        "Léger zoom",
      ),
    ),
  );

  const stdFoldBtn = h("button", {
    type: "button",
    class: `fold-toggle is-inline${stdFoldOpen ? " is-open" : ""}`,
    onClick: () => { stdFoldOpen = !stdFoldOpen; paint(); },
  }, stdFoldOpen ? "Masquer" : "Réglages standard");
  const global = h("section", { class: "panel is-tight timeline-global" },
    h("div", { class: "row wrap" },
      h("h3", { class: "row" }, "Réglages", infoDot(`Boucle ${(total / 1000).toFixed(1)} s · ${playable.length} événement(s).`)),
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: autoOn ? true : undefined,
          onChange: (e) => {
            const on = e.target.checked;
            extraOpen.clear();
            store.update((s) => {
              s.animation = { ...s.animation, auto: on };
              if (on) s.events = s.events.map((ev) => ({ ...ev, animation: null }));
              return s;
            });
            if (on) toast("Réglages standard pour tous");
          },
        }),
        "Comme les autres",
        infoDot(autoOn
          ? "Tous les événements suivent ces réglages. « Régler » pour un seul."
          : "Chaque événement a ses propres réglages."),
      ),
      stdFoldBtn,
    ),
    stdFold,
  );

  const ruler = h("div", { class: "tl-ruler" });
  const sum = playable.reduce((s, e) => s + durationOf(e, anim) * repeatsOf(e), 0) || 1;
  for (const e of playable) {
    const w = (durationOf(e, anim) * repeatsOf(e) / sum) * 100;
    const clip = fillThumb(h("button", {
      type: "button",
      class: `tl-clip${eventIsLive(e) ? " is-live" : ""}`,
      style: { width: `${w}%` },
      title: `${e.title} ×${repeatsOf(e)}`,
      onClick: () => document.getElementById(`tl-${e.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }),
    }, h("span", {}, `${e.title}${repeatsOf(e) > 1 ? ` ×${repeatsOf(e)}` : ""}`)), e);
    ruler.append(clip);
  }

  const list = h("div", { class: `tl-list${events.length > 5 ? " is-scroll" : ""}` });
  if (!events.length) {
    list.append(h("p", { class: "muted" }, "Aucun événement. Créez-en depuis l'agenda."));
  }
  for (const e of events) {
    list.append(eventCard(e, anim));
  }

  root.replaceChildren(
    h("header", { class: "view-head" },
      h("h1", {}, "Durées"),
      h("div", { class: "head-actions" },
        store.featureOn("playlist")
          ? h("button", { type: "button", class: "btn back", tip: "Retour au diaporama.", onClick: () => navigate("playlist") }, "Diaporama")
          : null,
        h("button", { type: "button", class: "btn primary", tip: "Joue la séquence comme à l'écran.", onClick: () => testPlayback() }, "Tester"),
      ),
    ),
    nowPanel,
    global,
    h("p", { class: "label" }, "Séquence"),
    ruler,
    list,
  );
  if (nowFxOpen && nowFxBody) {
    requestAnimationFrame(() => placeFlyout(nowFxBody, { anchor: nowFxBtn, prefer: "below", host: "timeline" }));
  }
  if (stdFoldOpen) {
    stdFold.hidden = false;
    requestAnimationFrame(() => placeFlyout(stdFold, { anchor: stdFoldBtn, prefer: "below", host: "timeline" }));
  }
}

function eventCard(e, anim) {
  const custom = animOf(e, anim);
  const live = eventIsLive(e);
  const auto = usesAuto(e, anim);
  const extra = auto ? null : h("div", { class: "tl-extra fold" },
    h("div", { class: "tl-card-grid" },
      field("Date", h("input", {
        type: "date", value: e.date,
        onChange: (ev) => store.upsertEvent({ ...e, date: ev.target.value }),
      })),
      field("Heure", h("input", {
        type: "time", value: e.start || "20:00",
        onChange: (ev) => store.upsertEvent({ ...e, start: ev.target.value }),
      })),
      field("Durée (s)", h("input", {
        type: "number", min: "1", max: "180", step: "0.5",
        value: (custom.durationMs / 1000).toString(),
        onChange: (ev) => patchAnim(e, { durationMs: Math.round(Number(ev.target.value) * 1000) }),
      })),
      field("Plus long si actuel (s)", h("input", {
        type: "number", min: "1", max: "180", step: "0.5",
        value: ((custom.nowDurationMs ?? Math.max(custom.durationMs * 3, 12000)) / 1000).toString(),
        onChange: (ev) => patchAnim(e, { nowDurationMs: Math.round(Number(ev.target.value) * 1000) }),
      })),
      field("Transition", selectOpts(TRANSITIONS, custom.transition, (v) => patchAnim(e, { transition: v }))),
      field("Animation image", selectOpts(SLIDE_FX, custom.fx, (v) => patchAnim(e, { fx: v }))),
      speedBar(custom.fxSpeed, (v) => patchAnim(e, { fxSpeed: v })),
      field("Message actuel", h("input", {
        type: "text",
        value: e.nowMessage || "",
        placeholder: anim.nowMessage || "Vous pouvez rentrer",
        onChange: (ev) => store.upsertEvent({ ...e, nowMessage: ev.target.value }),
      })),
    ),
    overlayFxRow(e),
    anim.auto !== false
      ? h("button", { type: "button", class: "btn ghost", onClick: () => setEventAuto(e, true) }, "Comme les autres")
      : null,
  );

  return h("article", { class: `tl-card${live ? " is-live" : ""}${auto ? " is-auto" : ""}`, id: `tl-${e.id}` },
    h("div", { class: "tl-card-top" },
      fillThumb(h("div", { class: "tl-thumb" }), e),
      h("div", { class: "tl-meta" },
        h("strong", {}, e.title),
        h("span", { class: "muted" }, `${formatDayShort(parseISODate(e.date))}${e.allDay ? " · journée" : e.start ? ` · ${e.start}` : ""}`),
        h("span", { class: "muted" }, auto ? "Comme les autres" : "Sur mesure"),
      ),
      h("div", { class: "row" },
        h("button", { type: "button", class: "btn ghost", tip: "Joue seulement cette diapo.", onClick: () => testPlayback({ ids: [e.id] }) }, "Tester"),
        h("button", { type: "button", class: "btn ghost", tip: "Joue la séquence à partir de cet événement.", onClick: () => testPlayback({ fromId: e.id }) }, "À partir d'ici"),
        store.featureOn("editor")
          ? h("button", { type: "button", class: "icon-btn", tip: "Ouvrir l'éditeur d'image et de textes.", onClick: () => openEventEditor(e) }, "✎")
          : null,
      ),
    ),
    h("div", { class: "row wrap tl-card-flags" },
      h("label", { class: "field compact" },
        h("span", { class: "row" }, "Fréquence", infoDot("Souvent = la diapo revient deux fois dans la boucle.")),
        selectOpts(IMPORTANCE.map((x) => ({ id: String(x.id), label: x.label })), String(e.importance || 1), (v) => store.upsertEvent({ ...e, importance: Number(v) })),
      ),
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: e.isCurrent ? true : undefined,
          onChange: (ev) => store.upsertEvent({ ...e, isCurrent: ev.target.checked }),
        }),
        "Actuel",
        infoDot("Bandeau à l'écran, diapo plus longue. Les autres continuent."),
      ),
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: e.includeInPlayback !== false ? true : undefined,
          onChange: (ev) => store.upsertEvent({ ...e, includeInPlayback: ev.target.checked }),
        }),
        "À l'écran",
      ),
      auto
        ? h("button", { type: "button", class: "btn ghost", tip: "Durée, transition et effets propres à cet événement.", onClick: () => setEventAuto(e, false) }, "Régler")
        : null,
    ),
    extra,
  );
}

function overlayLabel(o, e) {
  if (o.type === "image") return "Image";
  if (o.type === "emoji") return o.text || "Emoji";
  const live = overlayText(o, e);
  if (o.bind === "title") return "Titre";
  if (o.bind === "date") return "Date";
  if (o.bind === "time") return "Heure";
  if (o.bind === "datetime") return "Date et heure";
  return (live || o.text || "Texte").slice(0, 28);
}

function overlayFxRow(e) {
  const list = e.overlays || [];
  if (!list.length) return null;
  return h("div", { class: "tl-ov-fx" },
    h("span", { class: "label" }, "Animation par élément"),
    h("div", { class: "tl-card-grid" },
      ...list.map((o) => h("div", { class: "tl-ov-item" },
        field(overlayLabel(o, e), selectOpts(OVERLAY_FX, o.fx || "none", (v) => {
          store.upsertEvent({
            ...e,
            overlays: (e.overlays || []).map((x) => (x.id === o.id ? { ...x, fx: v } : x)),
          });
        })),
        speedBar(o.fxSpeed, (v) => {
          store.upsertEvent({
            ...e,
            overlays: (e.overlays || []).map((x) => (x.id === o.id ? { ...x, fxSpeed: v } : x)),
          });
        }),
      )),
    ),
  );
}

function speedBar(value, onChange) {
  const v = fxSpeedOf(value);
  const shown = h("span", { class: "slider-val" }, String(v));
  return h("label", { class: "slider compact" },
    h("span", {}, "Vitesse"),
    h("input", {
      type: "range", min: "1", max: "100", value: String(v),
      onInput: (e) => {
        const n = Number(e.target.value);
        shown.textContent = String(n);
        onChange(n);
      },
    }),
    shown,
  );
}

function field(label, input) {
  return h("label", { class: "field compact" }, h("span", {}, label), input);
}

function selectOpts(list, value, onChange) {
  return flySelect(list, value, onChange);
}

export const feature = {
  id: "timeline",
  title: "Durées",
  icon: "▹",
  nav: false,
  order: 42,
  mount(stage) {
    const root = h("div", { id: "timeline-root", class: "view" });
    stage.replaceChildren(root);
    paint();
    unsub = store.subscribe(() => {
      if (!document.getElementById("timeline-root")) return;
      if (document.activeElement?.type === "range") return;
      if (document.querySelector(".ctx-menu")) return;
      paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
    clearFlyHost("timeline");
  },
};
