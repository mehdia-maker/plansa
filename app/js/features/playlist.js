/**
 * FONCTION playlist
 * Ce qui passe à l'écran : jours et médias, à cocher ou décocher.
 */
import { store, TRANSITIONS } from "../core/store.js";
import { h, toast, infoDot, ico } from "../core/dom.js";
import { compareEvents, eventIsLive, formatDayShort, parseISODate } from "../core/dates.js";
import { durationMsOf, nowMessageOf, OVERLAY_FX, repeatsOf, SLIDE_FX } from "../core/fx.js";
import { fillThumb } from "../core/slide.js";
import { openEventEditor } from "./editor.js";
import { navigate } from "../core/nav.js";
import { buildDisplayUrl } from "./player.js";

const MEDIA_KINDS = {
  ad: "Publicité",
  menu: "Menu",
  photo: "Photo",
  video: "Vidéo",
  show: "Présentation",
};

let unsub = null;
let filter = "all";

function isOn(item) {
  return item?.includeInPlayback !== false;
}

function events() {
  return store.events().slice().sort(compareEvents);
}

function mediaItems() {
  return (store.get().media || []).slice();
}

function asMediaEvent(item) {
  return { ...item, title: item.name || "Média", date: "", start: "", allDay: true };
}

function visible(list) {
  if (filter === "on") return list.filter(isOn);
  if (filter === "off") return list.filter((x) => !isOn(x));
  return list;
}

function setEventOn(ev, on) {
  store.upsertEvent({ ...ev, includeInPlayback: on });
}

function setMediaOn(item, on) {
  const cur = store.mediaById(item.id) || item;
  store.upsertMedia({ ...cur, includeInPlayback: on });
}

function liveMedia(id) {
  return store.mediaById(id);
}

function setMediaDuration(id, seconds) {
  const cur = liveMedia(id);
  if (!cur) return;
  const s = Math.min(180, Math.max(1, Number(seconds) || 6));
  store.upsertMedia({
    ...cur,
    animation: { ...(cur.animation || {}), auto: false, durationMs: Math.round(s * 1000) },
  });
}

function setMediaEvery(id, n) {
  const cur = liveMedia(id);
  if (!cur) return;
  store.upsertMedia({
    ...cur,
    slot: "every",
    every: Math.min(20, Math.max(1, Math.round(Number(n) || 3))),
  });
}

function setMediaSlot(id, slot) {
  const cur = liveMedia(id);
  if (!cur) return;
  store.upsertMedia({
    ...cur,
    slot,
    every: Math.min(20, Math.max(1, Number(cur.every) || 3)),
  });
}

function setAll(on) {
  const days = visible(events());
  const medias = visible(mediaItems());
  if (!days.length && !medias.length) {
    toast("Rien à modifier");
    return;
  }
  store.update((s) => {
    const dayIds = new Set(days.map((e) => e.id));
    const mediaIds = new Set(medias.map((m) => m.id));
    s.events = (s.events || []).map((e) => (dayIds.has(e.id) ? { ...e, includeInPlayback: on } : e));
    s.media = (s.media || []).map((m) => (mediaIds.has(m.id) ? { ...m, includeInPlayback: on } : m));
    return s;
  });
}

function testPlaylist() {
  const days = events().filter(isOn);
  const medias = mediaItems().filter((m) => isOn(m) && (m.imageId || m.videoId));
  if (!days.length && !medias.length) {
    toast("Rien à tester", "err");
    return;
  }
  const dates = days.map((e) => e.date).filter(Boolean).sort();
  const live = days.find((e) => eventIsLive(e));
  const url = buildDisplayUrl({
    range: "test",
    from: dates[0] || "",
    to: dates[dates.length - 1] || "",
    ids: days.map((e) => e.id).join(",") || "__none__",
    highlightNow: !!live,
    nowInAnim: true,
    nowText: live ? nowMessageOf(live, store.get().animation) : "",
  });
  navigate("preview", { url });
}

function metaEvent(e) {
  const day = formatDayShort(parseISODate(e.date));
  const when = e.allDay ? "journée" : (e.start || "");
  const n = repeatsOf(e);
  const dur = Math.round(durationMsOf(e, store.get().animation) / 1000);
  const bits = [day, when, `${dur} s`];
  if (n > 1) bits.push(`×${n}`);
  if (e.isCurrent) bits.push("actuel");
  return bits.filter(Boolean).join(" · ");
}

function metaMedia(item) {
  return MEDIA_KINDS[item.kind] || "Média";
}

function numField(label, attrs) {
  return h("label", { class: "field compact" },
    h("span", {}, label),
    h("input", { type: "number", ...attrs }),
  );
}

function mediaTune(item) {
  const durS = Math.round((durationMsOf(asMediaEvent(item), store.get().animation) || 6000) / 100) / 10;
  const every = Math.max(1, Number(item.every) || 3);
  const atEnd = item.slot === "end";
  return h("div", { class: "play-tune" },
    numField("Durée (s)", {
      min: "1",
      max: "180",
      step: "0.5",
      value: String(durS),
      onChange: (e) => setMediaDuration(item.id, e.target.value),
      onBlur: () => paint(),
    }),
    atEnd
      ? null
      : numField("Toutes les N", {
        min: "1",
        max: "20",
        step: "1",
        value: String(every),
        onChange: (e) => setMediaEvery(item.id, e.target.value),
        onBlur: () => paint(),
      }),
    h("div", { class: "play-place" },
      h("span", { class: "label" }, "Fréquence"),
      h("div", { class: "chips" },
        h("button", {
          type: "button",
          class: `chip${atEnd ? "" : " is-on"}`,
          onClick: () => setMediaSlot(item.id, "every"),
        }, "Toutes les N"),
        h("button", {
          type: "button",
          class: `chip${atEnd ? " is-on" : ""}`,
          onClick: () => setMediaSlot(item.id, "end"),
        }, "À la fin"),
      ),
    ),
  );
}

function row({ on, title, sub, event, onToggle, onOpen, openLabel, extra, extraClass }) {
  const box = extra ? "div" : "label";
  const openBtn = onOpen
    ? h("button", {
      type: "button",
      class: "btn ghost",
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen();
      },
    }, openLabel || "Ouvrir")
    : null;
  return h(box, { class: `play-item${on ? "" : " is-off"}${extraClass ? ` ${extraClass}` : ""}` },
    h("input", {
      type: "checkbox",
      checked: on ? true : undefined,
      onChange: (e) => onToggle(e.target.checked),
    }),
    fillThumb(h("div", { class: "play-thumb", "aria-hidden": "true" }), event),
    h("div", { class: "play-meta" },
      h("div", { class: "play-title" },
        h("strong", {}, title || "Sans titre"),
        openBtn,
      ),
      h("span", { class: "muted" }, sub),
    ),
    extra || null,
  );
}

function section(title, empty, children) {
  return h("section", { class: "play-sec" },
    h("h2", { class: "play-sec-title" }, title),
    children.length
      ? h("div", { class: "play-list" }, ...children)
      : h("p", { class: "muted" }, empty),
  );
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

function lectureBar() {
  const a = store.get().animation || {};
  return h("section", { class: "panel is-tight lecture-bar" },
    h("h3", { class: "row" }, "Lecture", infoDot("Durée et effets pour toutes les diapos. Un jour en particulier : Durées.")),
    h("div", { class: "tl-card-grid" },
      h("label", { class: "field compact" },
        h("span", {}, "Durée (s)"),
        h("input", {
          type: "number", min: "1", max: "120", step: "0.5",
          value: String((a.defaultDurationMs || 6000) / 1000),
          onChange: (e) => store.patch({ animation: { defaultDurationMs: Math.round(Number(e.target.value) * 1000) } }),
        }),
      ),
      h("label", { class: "field compact" },
        h("span", {}, "Transition"),
        selectOpts(TRANSITIONS, a.defaultTransition || "fade", (v) => store.patch({ animation: { defaultTransition: v } })),
      ),
      h("label", { class: "field compact" },
        h("span", {}, "Image"),
        selectOpts(SLIDE_FX, a.defaultFx || "none", (v) => store.patch({ animation: { defaultFx: v, fxCycle: v === "none" ? [] : (a.fxCycle || []) } })),
      ),
      h("label", { class: "field compact" },
        h("span", {}, "Texte"),
        selectOpts(OVERLAY_FX, a.defaultOverlayFx || "none", (v) => store.patch({ animation: { defaultOverlayFx: v } })),
      ),
    ),
  );
}

function paint() {
  const root = document.getElementById("playlist-root");
  if (!root) return;
  const days = events();
  const medias = mediaItems();
  const shownDays = visible(days);
  const shownMedia = visible(medias);
  const onCount = days.filter(isOn).length + medias.filter(isOn).length;
  const total = days.length + medias.length;
  const offCount = total - onCount;

  root.replaceChildren(
    h("header", { class: "view-head" },
      h("div", { class: "head-lead" },
        h("div", {},
          h("h1", { class: "row" }, "Diaporama", infoDot("Cochez ce qui passe à l'écran. Durée et effets en haut. Sur chaque média : fréquence.")),
          h("p", { class: "muted" }, total
            ? `${onCount} à l'écran${offCount ? ` · ${offCount} masqué${offCount > 1 ? "s" : ""}` : ""}`
            : "Ajoutez un jour dans l'agenda ou un média."),
        ),
      ),
      h("div", { class: "head-actions" },
        h("div", { class: "seg" },
          h("button", { type: "button", class: filter === "all" ? "is-on" : "", onClick: () => { filter = "all"; paint(); } }, "Tous"),
          h("button", { type: "button", class: filter === "on" ? "is-on" : "", onClick: () => { filter = "on"; paint(); } }, "À l'écran"),
          h("button", { type: "button", class: filter === "off" ? "is-on" : "", onClick: () => { filter = "off"; paint(); } }, "Masqués"),
        ),
        h("button", { type: "button", class: "btn talk ghost", onClick: () => setAll(true) }, ico("check"), "Tout cocher"),
        h("button", { type: "button", class: "btn talk ghost", onClick: () => setAll(false) }, ico("close"), "Tout décocher"),
        store.featureOn("timeline")
          ? h("button", { type: "button", class: "btn ghost", onClick: () => navigate("timeline") }, "Par jour")
          : null,
        h("button", { type: "button", class: "btn talk primary", tip: "Joue seulement ce qui est coché.", onClick: () => testPlaylist() }, ico("play"), "Voir à l'écran"),
      ),
    ),
    lectureBar(),
    section(
      `Jours${days.length ? ` (${shownDays.length})` : ""}`,
      filter === "all" ? "Aucun événement. Créez-en dans l'agenda." : "Aucun jour dans ce filtre.",
      shownDays.map((e) => row({
        on: isOn(e),
        title: e.title,
        sub: metaEvent(e),
        event: e,
        onToggle: (on) => setEventOn(e, on),
        onOpen: store.featureOn("editor") || store.featureOn("style")
          ? () => openEventEditor(e)
          : null,
        openLabel: "Jour",
      })),
    ),
    section(
      `Médias${medias.length ? ` (${shownMedia.length})` : ""}`,
      filter === "all" ? "Aucun média. Importez-en dans Média." : "Aucun média dans ce filtre.",
      shownMedia.map((m) => row({
        on: isOn(m),
        title: m.name || "Média",
        sub: metaMedia(m),
        event: asMediaEvent(m),
        onToggle: (on) => setMediaOn(m, on),
        extra: mediaTune(m),
        extraClass: "has-tune",
        onOpen: store.featureOn("media")
          ? () => navigate("media", { id: m.id })
          : null,
        openLabel: "Média",
      })),
    ),
  );
}

export const feature = {
  id: "playlist",
  title: "Diaporama",
  icon: "☑",
  nav: true,
  order: 30,
  mount(stage) {
    const root = h("div", { id: "playlist-root", class: "view" });
    stage.replaceChildren(root);
    paint();
    unsub = store.subscribe(() => {
      const root = document.getElementById("playlist-root");
      if (!root) return;
      const a = document.activeElement;
      if (a && root.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
      paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
  },
};
