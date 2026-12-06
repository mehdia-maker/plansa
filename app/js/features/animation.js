/**
 * FONCTION animation
 * Effets généraux (avec « Aucune ») et un effet par événement.
 */
import { store } from "../core/store.js";
import { h, infoDot } from "../core/dom.js";
import { compareEvents, formatDayShort, parseISODate } from "../core/dates.js";
import { OVERLAY_FX, SLIDE_FX, usesAuto } from "../core/fx.js";
import { overlayText, fillThumb } from "../core/slide.js";
import { openEventEditor } from "./editor.js";

let unsub = null;

function paint() {
  const root = document.getElementById("animation-root");
  if (!root) return;
  const anim = store.get().animation;
  const events = store.events().slice().sort(compareEvents);
  const imgFx = anim.defaultFx || "none";
  const txtFx = anim.defaultOverlayFx || "none";

  root.replaceChildren(
    h("header", { class: "view-head" },
      h("h1", { class: "row" }, "Animation", infoDot("En haut : pour tous. « Aucune » enlève l'effet. En dessous : chaque événement.")),
    ),
    h("section", { class: "panel is-tight" },
      h("h3", { class: "row" }, "Tous les événements", infoDot("Effet commun. « Aucune » l'enlève.")),
      h("div", { class: "tl-card-grid" },
        h("label", { class: "field compact" },
          h("span", {}, "Image"),
          selectOpts(SLIDE_FX, imgFx, (v) => store.patch({ animation: { defaultFx: v, fxCycle: v === "none" ? [] : (anim.fxCycle || []) } })),
        ),
        h("label", { class: "field compact" },
          h("span", {}, "Texte"),
          selectOpts(OVERLAY_FX, txtFx, (v) => store.patch({ animation: { defaultOverlayFx: v } })),
        ),
      ),
    ),
    events.length
      ? h("div", { class: `anim-ev-list${events.length > 6 ? " is-scroll" : ""}` }, ...events.map((e) => eventRow(e, anim)))
      : h("p", { class: "muted" }, "Aucun événement. Créez-en dans l'agenda."),
  );
}

function eventRow(e, anim) {
  const auto = usesAuto(e, anim);
  const fx = auto ? "auto" : (e.animation?.fx || "none");
  return h("article", { class: `anim-ev${e.isCurrent ? " is-live" : ""}` },
    fillThumb(h("div", { class: "tl-thumb" }), e),
    h("div", { class: "anim-ev-meta" },
      h("strong", {}, e.title),
      h("span", { class: "muted" }, `${formatDayShort(parseISODate(e.date))}${e.start && !e.allDay ? ` · ${e.start}` : ""}`),
    ),
    h("label", { class: "field compact" },
      h("span", {}, "Image"),
      selectOpts(
        [{ id: "auto", label: "Comme les autres" }, ...SLIDE_FX],
        fx,
        (v) => setEventFx(e, v),
      ),
    ),
    h("div", { class: "anim-ev-ovs" },
      ...(e.overlays || []).filter((o) => o.type !== "bg").map((o) => h("label", { class: "field compact" },
        h("span", {}, overlayLabel(o, e)),
        selectOpts(
          [{ id: "", label: "Comme les autres" }, ...OVERLAY_FX],
          o.fx == null ? "" : o.fx,
          (v) => patchOverlayFx(e, o.id, v === "" ? null : v),
        ),
      )),
    ),
    store.featureOn("editor")
      ? h("button", { type: "button", class: "icon-btn", tip: "Ouvrir l'image.", onClick: () => openEventEditor(e) }, "✎")
      : null,
  );
}

function overlayLabel(o, e) {
  if (o.type === "image") return o.imageMime?.startsWith("video/") ? "Vidéo" : "Image";
  if (o.type === "emoji") return o.text || "Emoji";
  if (o.bind === "title") return "Titre";
  if (o.bind === "date") return "Date";
  if (o.bind === "time") return "Heure";
  if (o.bind === "datetime") return "Date+heure";
  if (o.bind === "venue") return "Lieu";
  if (o.bind === "clock") return "Maintenant";
  return (overlayText(o, e) || o.text || "Texte").slice(0, 18);
}

function setEventFx(e, v) {
  if (v === "auto") {
    store.upsertEvent({ ...e, animation: null });
    return;
  }
  store.upsertEvent({
    ...e,
    animation: {
      auto: false,
      durationMs: e.animation?.durationMs ?? store.get().animation.defaultDurationMs,
      transition: e.animation?.transition ?? store.get().animation.defaultTransition,
      fx: v,
      fxSpeed: e.animation?.fxSpeed ?? store.get().animation.defaultFxSpeed,
    },
  });
}

function patchOverlayFx(e, id, fx) {
  store.upsertEvent({
    ...e,
    overlays: (e.overlays || []).map((o) => {
      if (o.id !== id) return o;
      const next = { ...o };
      if (fx == null) delete next.fx;
      else next.fx = fx;
      return next;
    }),
  });
}

function selectOpts(list, value, onChange) {
  const sel = h("select", { onChange: (e) => onChange(e.target.value) });
  for (const t of list) {
    const opt = h("option", { value: t.id }, t.label);
    if (String(t.id) === String(value)) opt.selected = true;
    sel.append(opt);
  }
  return sel;
}

export const feature = {
  id: "animation",
  title: "Animation",
  icon: "✦",
  nav: false,
  order: 41,
  mount(stage) {
    const root = h("div", { id: "animation-root", class: "view" });
    stage.replaceChildren(root);
    paint();
    unsub = store.subscribe(() => {
      if (!document.getElementById("animation-root")) return;
      if (document.activeElement?.tagName === "SELECT") return;
      paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
  },
};
