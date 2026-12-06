/** État global. Une seule source. Persistance debounce vers /api/state. */
import { api } from "./api.js";
import { emit } from "./bus.js";

const DEFAULTS = {
  version: 1,
  features: {
    agenda: true,
    editor: true,
    overlays: true,
    library: true,
    player: true,
    timeline: true,
    animation: true,
    style: true,
    layout: true,
    media: true,
    playlist: true,
    settingsAgenda: true,
    settingsAnimation: true,
    display: true,
    nowEvent: true,
  },
  agenda: {
    title: "Agendact",
    subtitle: "",
    weekStartsOn: 1,
    showWeekends: true,
    dayStart: "08:00",
    dayEnd: "23:00",
    accent: "#c8894a",
    showClock: true,
    showDate: true,
    showVenue: true,
    showEmptyLabel: true,
    chromePos: {},
    venue: "",
    zoom: 100,
  },
  animation: {
    auto: true,
    defaultDurationMs: 6000,
    defaultTransition: "fade",
    defaultFx: "none",
    defaultFxSpeed: 50,
    defaultOverlayFx: "none",
    defaultOverlayFxSpeed: 50,
    bindFx: { title: "none", date: "none", time: "none", datetime: "none", venue: "none", clock: "none" },
    fxCycle: [],
    defaultNowDurationMs: 18000,
    gapMs: 400,
    loop: true,
    easing: "ease-in-out",
    kenBurns: true,
    nowMessage: "Vous pouvez rentrer",
    showNowBadge: true,
    nowBadgePos: null,
    nowEvery: 3,
    nowDurationMs: 18000,
    nowFollowTransition: true,
    nowFollowFx: true,
    nowTransition: "fade",
    nowFx: "none",
    nowFxSpeed: 50,
    stamps: [],
  },
  style: {
    activeId: "style_base",
    themes: [{ id: "style_base", name: "Standard", stamps: [] }],
    places: [],
    autoPlaceId: "classic",
  },
  events: [],
  library: [],
  media: [],
};

let state = structuredClone(DEFAULTS);
let saveTimer = null;
const subs = new Set();

function deepMerge(base, extra) {
  const out = structuredClone(base);
  if (!extra || typeof extra !== "object") return out;
  for (const [k, v] of Object.entries(extra)) {
    if (v && typeof v === "object" && !Array.isArray(v) && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function notify() {
  for (const fn of subs) fn(state);
  emit("state", state);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.saveState(state).catch((err) => console.error("save", err));
  }, 350);
}

export const store = {
  get: () => state,
  featureOn(id) {
    return state.features?.[id] !== false;
  },
  subscribe(fn) {
    subs.add(fn);
    return () => subs.delete(fn);
  },
  async load() {
    const remote = await api.loadState();
    state = deepMerge(DEFAULTS, remote);
    splitEventVideos(state);
    migrateStyle(state);
    notify();
    return state;
  },
  patch(partial, { persist = true } = {}) {
    state = deepMerge(state, partial);
    notify();
    if (persist) scheduleSave();
  },
  set(next, { persist = true } = {}) {
    state = next;
    notify();
    if (persist) scheduleSave();
  },
  update(fn, { persist = true } = {}) {
    state = fn(structuredClone(state));
    notify();
    if (persist) scheduleSave();
  },
  events() {
    return state.events || [];
  },
  eventById(id) {
    return (state.events || []).find((e) => e.id === id) || null;
  },
  upsertEvent(ev) {
    this.update((s) => {
      const list = s.events.slice();
      const i = list.findIndex((x) => x.id === ev.id);
      if (i >= 0) list[i] = ev;
      else list.push(ev);
      if (ev.isCurrent) {
        s.events = list.map((x) => (x.id === ev.id ? ev : { ...x, isCurrent: false }));
      } else {
        s.events = list;
      }
      return s;
    });
  },
  removeEvent(id) {
    this.update((s) => {
      s.events = s.events.filter((x) => x.id !== id);
      return s;
    });
  },
  upsertLibrary(item) {
    this.update((s) => {
      const i = s.library.findIndex((x) => x.id === item.id);
      if (i >= 0) s.library[i] = item;
      else s.library.push(item);
      return s;
    });
  },
  removeLibrary(id) {
    this.update((s) => {
      s.library = s.library.filter((x) => x.id !== id);
      return s;
    });
  },
  mediaById(id) {
    return (state.media || []).find((x) => x.id === id) || null;
  },
  upsertMedia(item) {
    this.update((s) => {
      const list = Array.isArray(s.media) ? s.media.slice() : [];
      const i = list.findIndex((x) => x.id === item.id);
      if (i >= 0) list[i] = item;
      else list.push(item);
      s.media = list;
      return s;
    });
  },
  removeMedia(id) {
    this.update((s) => {
      s.media = (s.media || []).filter((x) => x.id !== id);
      return s;
    });
  },
};

function splitEventVideos(s) {
  let changed = false;
  const move = (item) => {
    if (!item?.imageId || !String(item.imageMime || "").startsWith("video/") || item.videoId) return;
    item.videoId = item.imageId;
    item.videoMime = item.imageMime;
    item.imageId = null;
    item.imageMime = null;
    if (!item.showMedia || item.showMedia === "auto") item.showMedia = "video";
    changed = true;
  };
  for (const ev of s.events || []) move(ev);
  for (const it of s.library || []) move(it);
  for (const it of s.media || []) move(it);
  return changed;
}

function migrateStyle(s) {
  let changed = false;
  if (!s.style) {
    s.style = { activeId: "style_base", themes: [], places: [] };
    changed = true;
  }
  if (!Array.isArray(s.style.themes)) {
    s.style.themes = [];
    changed = true;
  }
  if (!Array.isArray(s.style.places)) {
    s.style.places = [];
    changed = true;
  }
  const live = [...(s.animation?.stamps || [])];
  if (!s.style.themes.length) {
    s.style.themes.push({ id: "style_base", name: "Standard", stamps: live });
    s.style.activeId = "style_base";
    changed = true;
  }
  if (!s.style.activeId) {
    s.style.activeId = s.style.themes[0].id;
    changed = true;
  }
  const active = s.style.themes.find((t) => t.id === s.style.activeId) || s.style.themes[0];
  if (active && live.length && !(active.stamps || []).length) {
    active.stamps = live;
    changed = true;
  }
  if (active && (active.stamps || []).length && !(s.animation.stamps || []).length) {
    s.animation.stamps = active.stamps;
    changed = true;
  }
  if (mergeHudStamps(s)) changed = true;
  return changed;
}

function hudStamp(bind, pos, align) {
  return {
    id: `st_hud_${bind}`,
    type: "text",
    text: "",
    bind,
    imageId: null,
    x: pos?.x ?? 50,
    y: pos?.y ?? 12,
    size: pos?.size ?? 22,
    color: "#f4efe4",
    font: "display",
    weight: 700,
    align: align || pos?.align || "center",
    rotation: 0,
    shadow: true,
    opacity: 1,
    z: 40,
    inPlayback: true,
    dateFormat: "short",
    stamp: true,
  };
}

function mergeHudStamps(s) {
  const pos = s.agenda?.chromePos || {};
  const defaults = {
    clock: { x: 86, y: 24, size: 22, align: "right" },
    venue: { x: 14, y: 10, size: 18, align: "left" },
  };
  let changed = false;
  for (const theme of s.style?.themes || []) {
    const stamps = [...(theme.stamps || [])];
    let dirty = false;
    for (const bind of ["clock", "venue"]) {
      if (stamps.some((x) => x.bind === bind)) continue;
      const p = pos[bind] || defaults[bind];
      stamps.push(hudStamp(bind, p, defaults[bind].align));
      dirty = true;
    }
    if (dirty) {
      theme.stamps = stamps;
      changed = true;
    }
  }
  const active = s.style?.themes?.find((t) => t.id === s.style.activeId) || s.style?.themes?.[0];
  if (changed && active) s.animation.stamps = active.stamps;
  return changed;
}

export function blankEvent(dateISO) {
  return {
    id: "",
    title: "Nouvel événement",
    date: dateISO,
    start: "20:00",
    end: "",
    allDay: false,
    imageId: null,
    imageMime: null,
    videoId: null,
    videoMime: null,
    showMedia: "auto",
    imageFit: "cover",
    imageTransform: { scaleX: 1, scaleY: 1, x: 50, y: 50 },
    imageOpacity: 1,
    imageZ: 0,
    overlays: [],
    venue: "",
    includeInPlayback: true,
    importance: 1,
    isCurrent: false,
    nowMessage: "",
    imageHasInfo: false,
    hideTexts: false,
    autoTexts: false,
    manualTexts: true,
    hideBinds: [],
    styleId: null,
    animation: null,
    notes: "",
  };
}

export function cloneVisual(from) {
  return {
    imageId: from.imageId || null,
    imageMime: from.imageMime || null,
    videoId: from.videoId || null,
    videoMime: from.videoMime || null,
    showMedia: from.showMedia || "auto",
    clipStart: from.clipStart,
    clipDur: from.clipDur,
    imageFit: from.imageFit || "cover",
    imageTransform: structuredClone(from.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 }),
    imageOpacity: from.imageOpacity ?? 1,
    imageZ: from.imageZ ?? 0,
    overlays: structuredClone(from.overlays || []),
    imageHasInfo: !!from.imageHasInfo,
    hideTexts: !!from.hideTexts,
    autoTexts: !!from.autoTexts,
    manualTexts: from.manualTexts !== false,
    hideBinds: Array.isArray(from.hideBinds) ? [...from.hideBinds] : [],
    styleId: from.styleId || null,
  };
}

export function eventToLibraryItem(event) {
  return {
    id: `lib_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: (event.title || "Modèle").trim(),
    kind: "visual",
    createdAt: new Date().toISOString(),
    ...cloneVisual(event),
  };
}

export function eventToLayoutItem(event) {
  return {
    id: `lay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: `Mise en page — ${(event.title || "sans titre").trim()}`,
    kind: "layout",
    createdAt: new Date().toISOString(),
    overlays: structuredClone(event.overlays || []),
  };
}

export const TRANSITIONS = [
  { id: "fade", label: "Fondu" },
  { id: "slide-left", label: "Glissement gauche" },
  { id: "slide-up", label: "Glissement haut" },
  { id: "zoom", label: "Zoom" },
  { id: "wipe", label: "Balayage" },
  { id: "flip", label: "Flip" },
];
