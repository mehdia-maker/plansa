/**
 * Écran de projection / « vidéo » du planning.
 * Query : range, from, to, now, nowInAnim, nowText, ids
 * Barre bas : précédent, lecture, pause, suivant, crayon (éléments déjà dans l'app).
 */
import { store } from "./core/store.js";
import { cloud } from "./core/cloud.js";
import { api } from "./core/api.js";
import { h, toast, openContextMenu, closeContextMenu, onContextMenu, whenMoved, ensureHold } from "./core/dom.js";
import { uid } from "./core/id.js";
import { renderSlide, withVenue, EMOJIS, INFO_BINDS, FONTS, overlayText, autoTextsOn, manualTextsOn, tickClockOverlays } from "./core/slide.js";
import { withEventAnim, stampsOf, bindStamp, imageStamp, BOUND_PLACE, themeOf } from "./core/style.js";
import { compareEvents, eventIsNow } from "./core/dates.js";
import { durationMsOf, fxSpeedFor, interleaveMedia, interleaveNow, nowEveryOf, nowMessageOf, repeatsOf, slideFxOf, transitionOf, usesAuto } from "./core/fx.js";

const params = new URLSearchParams(location.search);
const FROM = params.get("from");
const TO = params.get("to");
const HIGHLIGHT_NOW = params.get("now") === "1";
const NOW_IN_ANIM = params.get("nowInAnim") === "1";
const NOW_TEXT = params.get("nowText") || "";
const IDS = (params.get("ids") || "").split(",").map((s) => s.trim()).filter(Boolean);

const CATALOG = [
  ["title", "Titre"],
  ["date", "Date"],
  ["time", "Heure"],
  ["clock", "Maintenant"],
  ["venue", "Lieu"],
];

const CHROME_HOME = {
  venue: { x: 14, y: 10 },
  date: { x: 86, y: 12 },
  clock: { x: 86, y: 24 },
  now: { x: 50, y: 10 },
  empty: { x: 50, y: 50 },
};

const root = document.getElementById("screen");
const meta = document.getElementById("chrome");
const progress = document.getElementById("progress");
const dockTitle = document.getElementById("dock-title");
const sheet = document.getElementById("edit-sheet");

let state = null;
let slides = [];
let index = 0;
let timer = null;
let paused = false;
let editing = false;
let selectedId = null;
let selectedChrome = null;
let dragging = false;
let editingText = false;
let startedAt = 0;
let durationArmed = 0;
let remainMs = 0;
let hotTimer = null;

function inRange(ev) {
  if (IDS.length) return IDS.includes(ev.id);
  if (!FROM || !TO) return true;
  return ev.date >= FROM && ev.date <= TO;
}

function slideAnim(ev, anim, live, cycleIndex = null) {
  return {
    durationMs: durationMsOf(ev, anim, { live }),
    transition: transitionOf(ev, anim, live),
    fx: slideFxOf(ev, live, anim, cycleIndex),
    fxSpeed: fxSpeedFor(ev, anim, live),
  };
}

function buildSlides(st) {
  const anim = st.animation;
  const all = (st.events || []).filter((e) => e.includeInPlayback !== false).sort(compareEvents);
  let events;
  if (IDS.length) {
    const order = new Map(IDS.map((id, i) => [id, i]));
    events = all.filter((e) => IDS.includes(e.id)).sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
  } else {
    events = all.filter(inRange);
  }
  const flagged = all.find((e) => e.isCurrent) || null;
  const timed = events.find((e) => eventIsNow(e)) || all.find((e) => eventIsNow(e)) || null;
  const live = flagged || timed;
  if (live && !IDS.length) {
    const seen = new Set();
    const merged = [];
    for (const e of [...events, ...all]) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      merged.push(e);
    }
    events = merged.sort(compareEvents);
    if (!events.some((e) => e.id === live.id)) events = [live, ...events];
  }
  const nowText = NOW_TEXT || (live ? nowMessageOf(live, anim) : (anim.nowMessage || ""));
  const insertNow = !!flagged || (HIGHLIGHT_NOW && NOW_IN_ANIM && !!live);
  const others = [];
  let cycleI = 0;
  for (const e of events) {
    if (insertNow && live && e.id === live.id) continue;
    const n = repeatsOf(e);
    for (let i = 0; i < n; i++) {
      const idx = usesAuto(e, anim) ? cycleI++ : null;
      others.push({
        kind: "event",
        event: e,
        live: false,
        ...slideAnim(e, anim, false, idx),
      });
    }
  }
  let nowItem = null;
  if (insertNow && (live || nowText)) {
    const src = live || {
      title: nowText || "En ce moment",
      imageFit: "cover",
      overlays: [{
        id: "now-text",
        type: "text",
        text: nowText || "En ce moment",
        x: 50, y: 50, size: 56, color: "#f4efe4", weight: 700, align: "center", shadow: true, fx: "grow",
      }],
    };
    nowItem = {
      kind: "now",
      event: src,
      live: true,
      badge: nowText || nowMessageOf(src, anim),
      ...slideAnim(src, anim, true),
    };
  }
  let list = nowItem ? interleaveNow(others, nowItem, nowEveryOf(anim)) : others;
  const mediaSlides = (st.media || [])
    .filter((m) => m.includeInPlayback !== false && (m.imageId || m.videoId))
    .map((m) => {
      const ev = { ...m, title: m.name || "Média", date: "", start: "", allDay: true };
      return {
        kind: "media",
        event: ev,
        live: false,
        ...slideAnim(ev, anim, false),
      };
    });
  list = interleaveMedia(list, mediaSlides);
  if (!list.length) {
    list.push({
      kind: "empty",
      event: {
        title: st.agenda?.title || "Agendact",
        overlays: [],
      },
      durationMs: 8000,
      transition: "fade",
      fx: "none",
    });
  }
  return list;
}

function liveEvent(item) {
  const id = item?.event?.id;
  if (!id) return item?.event || null;
  if (item.kind === "media") {
    const m = store.mediaById(id) || item.event;
    return m ? { ...m, title: m.name || m.title || "Média" } : item.event;
  }
  return store.eventById(id) || item.event;
}

function currentEvent() {
  const item = slides[index];
  if (!item || item.kind === "empty") return null;
  return liveEvent(item);
}

function activeFrame() {
  const all = [...root.querySelectorAll(".frame")];
  return all.findLast((f) => !f.classList.contains("is-leaving")) || all.at(-1) || null;
}

function dropFrame(el) {
  if (!el || !el.isConnected) return;
  el.querySelectorAll("video").forEach((v) => {
    try { v.pause(); } catch { /* ignore */ }
  });
  el.remove();
}

function show(i, dir = 1, { restart = true } = {}) {
  if (!slides.length) return;
  index = (i + slides.length) % slides.length;
  const item = slides[index];
  const event = liveEvent(item) || item.event;
  const anim = state.animation;
  const hidden = new Set(event?.hideBinds || []);
  const nowOn = anim?.showNowBadge !== false && !hidden.has("now");
  const emptyOff = hidden.has("empty") || state.agenda?.showEmptyLabel === false;
  const frame = document.createElement("div");
  const trans = item.transition || "fade";
  frame.className = editing ? "frame is-editing" : `frame enter-${trans} ${dir < 0 ? "reverse" : ""}`;
  if (item.kind === "media") frame.classList.add("is-media");
  frame.dataset.kind = item.kind || "event";
  renderSlide(frame, withVenue(event, state.agenda), {
    kenBurns: !editing && item.kind !== "media" && item.kind !== "empty" && anim.kenBurns !== false && item.fx === "none",
    nowBadge: nowOn ? (item.kind === "now" ? item.badge : (item.live ? nowMessageOf(event, anim) : null)) : null,
    slideFx: editing ? "none" : (item.fx || "none"),
    fxSpeed: item.fxSpeed,
    playback: true,
    interactive: editing,
    selectedOverlayId: editing ? selectedId : null,
    anim: withEventAnim(state, event),
    emptyLabel: emptyOff ? "" : (item.kind === "empty" ? "Aucun événement sur cette période" : ""),
  });
  const outgoing = [...root.querySelectorAll(".frame")];
  const current = outgoing.findLast((f) => !f.classList.contains("is-leaving")) || outgoing.at(-1) || null;
  for (const f of outgoing) {
    if (f !== current) dropFrame(f);
  }
  const fromMedia = !!current?.classList.contains("is-media");
  const toMedia = item.kind === "media";
  const cut = editing || fromMedia || toMedia;
  if (current) {
    if (cut) dropFrame(current);
    else {
      for (const c of [...current.classList]) {
        if (c.startsWith("enter-") || c === "reverse") current.classList.remove(c);
      }
      current.classList.add("is-leaving", `leave-${trans}`);
      current.style.zIndex = "1";
      const drop = () => dropFrame(current);
      current.addEventListener("animationend", (e) => {
        if (e.target === current) drop();
      });
      setTimeout(drop, 1000);
    }
  }
  frame.style.zIndex = "2";
  root.append(frame);
  if (editing) {
    bindEdit(frame);
    mountOvBar(frame);
  }
  paintChrome(item, event);
  placeChrome();
  if (editing) mountChromeHits();
  paintDock();
  if (restart && !paused && !editing) arm(item.durationMs);
  else if (paused || editing) {
    clearTimeout(timer);
    durationArmed = item.durationMs;
    remainMs = item.durationMs;
    progress.style.transition = "none";
    progress.style.width = "0%";
  }
  if (editing) paintEdit();
}

function refreshCurrent() {
  state = store.get();
  const id = slides[index]?.event?.id;
  const kind = slides[index]?.kind;
  slides = buildSlides(state);
  if (id) {
    const i = slides.findIndex((s) => s.event?.id === id && (kind !== "now" || s.kind === "now"));
    if (i >= 0) index = i;
    else {
      const j = slides.findIndex((s) => s.event?.id === id);
      if (j >= 0) index = j;
    }
  }
  show(index, 1, { restart: false });
}

function paintChrome(item, event) {
  const ag = state.agenda;
  const chrome = document.getElementById("chrome");
  if (chrome) chrome.classList.add("is-hud");
  document.getElementById("brand").textContent = "";
  const whenEl = document.getElementById("when");
  const whenWrap = document.getElementById("event-when");
  if (whenEl) whenEl.textContent = "";
  if (whenWrap) whenWrap.hidden = true;
  const venueEl = document.getElementById("venue");
  if (venueEl) venueEl.textContent = "";
  const clockWrap = document.getElementById("now-clock");
  if (clockWrap) clockWrap.hidden = true;
  document.documentElement.style.setProperty("--copper", ag?.accent || "#c8894a");
  tickClock();
}

function paintDock() {
  const item = slides[index];
  const ev = liveEvent(item);
  if (dockTitle) dockTitle.textContent = ev?.title || item?.event?.title || "";
  const play = document.getElementById("dock-play");
  const pauseBtn = document.getElementById("dock-pause");
  if (play) play.classList.toggle("is-on", paused);
  if (pauseBtn) pauseBtn.classList.toggle("is-on", !paused);
  const editBtn = document.getElementById("dock-edit");
  if (editBtn) {
    editBtn.classList.toggle("is-on", editing);
    editBtn.textContent = editing ? "OK" : "✎ Modifier";
  }
  document.body.classList.toggle("is-playing", !paused && !editing);
  document.body.classList.toggle("is-editing", editing);
}

function arm(ms) {
  clearTimeout(timer);
  durationArmed = Math.max(0, Number(ms) || 0);
  remainMs = durationArmed;
  startedAt = performance.now();
  progress.style.transition = "none";
  progress.style.width = "0%";
  void progress.offsetWidth;
  if (paused || durationArmed <= 0) return;
  progress.style.transition = `width ${durationArmed}ms linear`;
  progress.style.width = "100%";
  const gap = state.animation.gapMs || 0;
  timer = setTimeout(onSlideEnd, durationArmed + gap);
}

function onSlideEnd() {
  if (paused) return;
  const last = index === slides.length - 1;
  if (last && state.animation.loop === false) {
    setPaused(true);
    return;
  }
  show(index + 1, 1);
}

function freezeProgress() {
  const elapsed = performance.now() - startedAt;
  const total = durationArmed || 1;
  const pct = Math.min(100, Math.max(0, (elapsed / total) * 100));
  remainMs = Math.max(0, durationArmed - elapsed);
  progress.style.transition = "none";
  progress.style.width = `${pct}%`;
}

function resumeArm() {
  const item = slides[index];
  const ms = Math.max(80, remainMs || item?.durationMs || 400);
  const total = item?.durationMs || ms;
  const donePct = Math.min(99, Math.max(0, 100 * (1 - ms / total)));
  durationArmed = ms;
  remainMs = ms;
  startedAt = performance.now();
  progress.style.transition = "none";
  progress.style.width = `${donePct}%`;
  void progress.offsetWidth;
  progress.style.transition = `width ${ms}ms linear`;
  progress.style.width = "100%";
  const gap = state.animation.gapMs || 0;
  timer = setTimeout(onSlideEnd, ms + gap);
}

function setPaused(on) {
  if (on) {
    if (paused) {
      paintDock();
      return;
    }
    paused = true;
    clearTimeout(timer);
    freezeProgress();
  } else {
    if (!paused) {
      paintDock();
      return;
    }
    paused = false;
    resumeArm();
  }
  paintDock();
}

function bumpHot() {
  document.body.classList.add("dock-hot");
  clearTimeout(hotTimer);
  hotTimer = setTimeout(() => document.body.classList.remove("dock-hot"), 2200);
}

function tickClock() {
  const wrap = document.getElementById("now-clock");
  if (wrap) wrap.hidden = true;
  const el = document.getElementById("clock");
  if (el) el.textContent = "";
  tickClockOverlays(root);
}

function patchEvent(partial, { refresh = true } = {}) {
  const cur = currentEvent();
  if (!cur?.id) return;
  if (slides[index]?.kind === "media") {
    const base = store.mediaById(cur.id) || cur;
    store.upsertMedia({ ...base, ...partial });
  } else {
    store.upsertEvent({ ...cur, ...partial });
  }
  if (refresh && !dragging && !editingText) refreshCurrent();
}

function hiddenSet(event) {
  return new Set(event?.hideBinds || []);
}

function hideChrome(key) {
  if (key === "clock") store.patch({ agenda: { showClock: false } });
  else if (key === "date") store.patch({ agenda: { showDate: false } });
  else if (key === "venue") store.patch({ agenda: { showVenue: false } });
  else if (key === "now") store.patch({ animation: { showNowBadge: false } });
  else if (key === "empty") {
    const cur = currentEvent();
    if (cur) {
      patchEvent({ hideBinds: [...hiddenSet(cur), "empty"] });
      selectedChrome = null;
      return;
    }
    store.patch({ agenda: { showEmptyLabel: false } });
  }
  selectedChrome = null;
  refreshCurrent();
}

function toggleChrome(key) {
  const s = store.get();
  const ag = s.agenda || {};
  const anim = s.animation || {};
  if (key === "clock") store.patch({ agenda: { showClock: ag.showClock === false } });
  else if (key === "date") store.patch({ agenda: { showDate: ag.showDate === false } });
  else if (key === "venue") store.patch({ agenda: { showVenue: ag.showVenue === false } });
  else if (key === "now") store.patch({ animation: { showNowBadge: anim.showNowBadge === false } });
  else if (key === "empty") {
    const cur = currentEvent();
    if (cur) {
      const hide = hiddenSet(cur);
      if (hide.has("empty")) hide.delete("empty");
      else hide.add("empty");
      patchEvent({ hideBinds: [...hide] });
      return;
    }
    store.patch({ agenda: { showEmptyLabel: ag.showEmptyLabel === false } });
  }
  refreshCurrent();
}

function decorateHit(el, key) {
  if (!el || el.hidden) return;
  const clone = el.cloneNode(true);
  clone.querySelectorAll(".chrome-del").forEach((n) => n.remove());
  if (!(clone.textContent || "").trim()) return;
  el.classList.add("chrome-hit");
  el.dataset.chrome = key;
  el.classList.toggle("is-on", selectedChrome === key);
  el.querySelector(":scope > .chrome-del")?.remove();
  el.append(h("button", {
    type: "button",
    class: "chrome-del",
    title: "Supprimer ce texte",
    onPointerdown: (e) => e.stopPropagation(),
    onClick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideChrome(key);
    },
  }, "✕"));
}

function mountChromeHits() {
  document.querySelectorAll(".chrome-hit").forEach((n) => {
    n.classList.remove("chrome-hit", "is-on");
    delete n.dataset.chrome;
  });
  document.querySelectorAll(".chrome-del").forEach((n) => n.remove());
  if (!editing) return;
  const frame = activeFrame();
  if (!frame) return;
  decorateHit(frame.querySelector(".now-badge"), "now");
  decorateHit(frame.querySelector(".slide-empty"), "empty");
}

function pickChrome(key) {
  selectedChrome = key || null;
  if (selectedId) selectOnSlide(null);
  mountChromeHits();
}

function frameRect() {
  const frame = activeFrame();
  return (frame || root).getBoundingClientRect();
}

function chromePosOf(key) {
  if (key === "now") {
    const p = state?.animation?.nowBadgePos;
    if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) return { x: Number(p.x), y: Number(p.y) };
    return CHROME_HOME.now;
  }
  const p = state?.agenda?.chromePos?.[key];
  if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) return { x: Number(p.x), y: Number(p.y) };
  return CHROME_HOME[key] || { x: 50, y: 50 };
}

function saveChromePos(key, x, y) {
  const pos = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  if (key === "now") store.patch({ animation: { nowBadgePos: pos } });
  else store.patch({ agenda: { chromePos: { [key]: pos } } });
  state = store.get();
}

function resetChromePos(key) {
  const home = CHROME_HOME[key] || { x: 50, y: 50 };
  saveChromePos(key, home.x, home.y);
  placeChrome();
}

function applyChromePos(el, key, pos) {
  if (!el || el.hidden) return;
  const p = pos || chromePosOf(key);
  const align = p.x > 66 ? "right" : p.x < 33 ? "left" : "center";
  if (key === "now" || key === "empty") {
    el.style.position = "absolute";
    el.style.left = `${p.x}%`;
    el.style.top = `${p.y}%`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.style.margin = "0";
    el.style.transform = "translate(-50%, -50%)";
    return;
  }
  const fr = frameRect();
  el.style.position = "fixed";
  el.style.left = `${fr.left + (p.x / 100) * fr.width}px`;
  el.style.top = `${fr.top + (p.y / 100) * fr.height}px`;
  el.style.right = "auto";
  el.style.bottom = "auto";
  el.style.margin = "0";
  el.style.transform = "translate(-50%, -50%)";
  el.style.textAlign = align;
  el.style.zIndex = "21";
}

function placeChrome() {
  if (dragging) return;
  const frame = activeFrame();
  if (!frame) return;
  applyChromePos(frame.querySelector(".now-badge"), "now");
  applyChromePos(frame.querySelector(".slide-empty"), "empty");
}

function startChromeDrag(e, el, key) {
  if (!editing || !el || !key) return;
  if (e.button === 2) return;
  if (e.target.closest(".chrome-del")) return;
  e.preventDefault();
  e.stopPropagation();
  selectedChrome = key;
  if (selectedId) selectOnSlide(null);
  document.querySelectorAll(".chrome-hit").forEach((n) => n.classList.toggle("is-on", n.dataset.chrome === key));
  dragging = true;
  const fr = frameRect();
  let pending = null;
  const move = (ev) => {
    const x = clamp(((ev.clientX - fr.left) / fr.width) * 100, 2, 98);
    const y = clamp(((ev.clientY - fr.top) / fr.height) * 100, 2, 98);
    pending = { x, y };
    applyChromePos(el, key, pending);
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (pending) saveChromePos(key, pending.x, pending.y);
    mountChromeHits();
    placeChrome();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function chromeMenu(e, key) {
  pickChrome(key);
  openContextMenu(e, [
    { label: "Replacer", onClick: () => resetChromePos(key) },
    { sep: true },
    { label: "Supprimer", danger: true, onClick: () => hideChrome(key) },
  ]);
}

function isHudBind(bind) {
  return bind === "clock" || bind === "venue";
}

function isBindOn(event, bind, stamps) {
  if (!event) return false;
  if (event.hideTexts && INFO_BINDS.includes(bind)) return false;
  if (hiddenSet(event).has(bind)) return false;
  const textsOn = (autoTextsOn(event) || manualTextsOn(event)) && !event.imageHasInfo;
  const auto = autoTextsOn(event) && !event.imageHasInfo;
  const st = bindStamp(stamps, bind);
  const stampOn = st && (isHudBind(bind) ? textsOn : auto);
  const ov = manualTextsOn(event) && !autoTextsOn(event) ? (event.overlays || []).find((o) => o.bind === bind) : null;
  const hit = stampOn ? st : ov;
  if (!hit || hit.inPlayback === false) return false;
  return true;
}

function isLogoOn(event, stamps) {
  if (!event || !autoTextsOn(event) || event.imageHasInfo) return false;
  if (hiddenSet(event).has("logo")) return false;
  const img = imageStamp(stamps);
  return !!(img && img.inPlayback !== false);
}

function toggleTextLayer(kind) {
  const cur = currentEvent();
  if (!cur) return;
  if (kind === "auto") {
    const next = !autoTextsOn(cur);
    patchEvent({
      autoTexts: next,
      manualTexts: false,
      ...(next ? { imageHasInfo: false, hideTexts: false } : {}),
    });
  } else {
    patchEvent({ manualTexts: !manualTextsOn(cur), autoTexts: false });
  }
}

function makeBound(bind) {
  const p = BOUND_PLACE[bind] || { x: 50, y: 80, size: 36 };
  return {
    id: uid("ov"),
    type: "text",
    text: "",
    bind,
    x: p.x, y: p.y, size: p.size,
    color: "#f4efe4",
    font: "display",
    weight: 700,
    align: "center",
    shadow: true,
    opacity: 1,
    z: 2,
    inPlayback: true,
  };
}

function toggleBind(bind) {
  const cur = currentEvent();
  if (!cur) return;
  const stamps = stampsOf(store.get(), cur);
  if (isBindOn(cur, bind, stamps)) {
    patchEvent({ hideBinds: [...hiddenSet(cur), bind] });
    return;
  }
  let hideBinds = (cur.hideBinds || []).filter((k) => k !== bind);
  let hideTexts = cur.hideTexts;
  let imageHasInfo = cur.imageHasInfo;
  if (imageHasInfo) imageHasInfo = false;
  if (hideTexts && INFO_BINDS.includes(bind)) {
    hideTexts = false;
    for (const b of INFO_BINDS) {
      if (b !== bind) hideBinds.push(b);
    }
    hideBinds = [...new Set(hideBinds)];
  }
  const hasStamp = !!bindStamp(stamps, bind);
  const hasOv = (cur.overlays || []).some((o) => o.bind === bind);
  if (hasStamp && (autoTextsOn(cur) || isHudBind(bind))) {
    patchEvent({ hideBinds, hideTexts, imageHasInfo: false });
  } else if (hasOv) {
    patchEvent({ hideBinds, hideTexts, imageHasInfo, autoTexts: false, manualTexts: true });
  } else {
    patchEvent({
      hideBinds, hideTexts, imageHasInfo,
      overlays: [...(cur.overlays || []), makeBound(bind)],
      autoTexts: false,
      manualTexts: true,
    });
  }
}

function toggleLogo() {
  const cur = currentEvent();
  if (!cur) return;
  const stamps = stampsOf(store.get(), cur);
  if (!imageStamp(stamps)) return;
  const hideBinds = hiddenSet(cur);
  if (hideBinds.has("logo")) hideBinds.delete("logo");
  else hideBinds.add("logo");
  patchEvent({ hideBinds: [...hideBinds] });
}

function removeOverlay(id) {
  const cur = currentEvent();
  if (!cur) return;
  const hit = findItem(id);
  if (selectedId === id) selectedId = null;
  const hide = hiddenSet(cur);
  hide.add(id);
  const o = hit?.item;
  if (o?.type === "image" && (o.stamp || String(o.id || "").startsWith("st_"))) hide.add("logo");
  if (o?.bind) hide.add(o.bind);
  if (hit?.kind === "stamp") {
    patchEvent({ hideBinds: [...hide] });
    return;
  }
  patchEvent({
    overlays: (cur.overlays || []).filter((x) => x.id !== id),
    hideBinds: [...hide],
  });
}

function addEmoji(text) {
  const cur = currentEvent();
  if (!cur) return;
  patchEvent({
    autoTexts: false,
    manualTexts: true,
    overlays: [...(cur.overlays || []), {
      id: uid("ov"),
      type: "emoji",
      text,
      x: 88, y: 16, size: 44,
      color: "#f4efe4",
      align: "center",
      shadow: true,
      opacity: 1,
      z: 5,
      inPlayback: true,
    }],
  });
}

function addLibrary(item) {
  const cur = currentEvent();
  if (!cur || !item) return;
  const extra = [];
  for (const o of item.overlays || []) {
    extra.push({ ...structuredClone(o), id: uid("ov") });
  }
  if (item.kind !== "layout" && item.imageId) {
    extra.push({
      id: uid("ov"),
      type: "image",
      imageId: item.imageId,
      imageMime: item.imageMime,
      x: 50, y: 50, size: 36,
      opacity: 1,
      z: 3,
      inPlayback: true,
    });
  }
  if (!extra.length) return;
  patchEvent({ overlays: [...(cur.overlays || []), ...extra], autoTexts: false, manualTexts: true });
}

function overlayLabel(o, event) {
  if (o.type === "image") return "Image";
  if (o.type === "emoji") return o.text || "Emoji";
  if (o.bind === "title") return "Titre";
  if (o.bind === "date") return "Date";
  if (o.bind === "time") return "Heure";
  if (o.bind === "datetime") return "Date et heure";
  if (o.bind === "venue") return "Lieu";
  if (o.bind === "clock") return "Maintenant";
  return (o.text || "Texte").slice(0, 28) || "Texte";
}

const TEXT_COLORS = [
  "#f4efe4", "#ffffff", "#111111", "#c8894a", "#e8c36a",
  "#f0b4aa", "#8ec8b8", "#7eb6e0", "#c9a0dc", "#ff6b4a",
];

function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

function findItem(id) {
  const cur = currentEvent();
  if (!cur || !id) return null;
  const st = stampsOf(store.get(), cur).find((s) => s.id === id);
  if (st) return { kind: "stamp", item: st };
  const ov = (cur.overlays || []).find((o) => o.id === id);
  if (ov) return { kind: "overlay", item: ov };
  return null;
}

function writeStamps(next) {
  const cur = currentEvent();
  const s = store.get();
  const theme = themeOf(s, cur);
  const themes = (s.style?.themes || []).map((t) => (t.id === theme.id ? { ...t, stamps: next } : t));
  const partial = { style: { themes } };
  if (theme.id === (s.style?.activeId || theme.id) && !cur?.styleId) {
    partial.animation = { stamps: next };
  }
  store.patch(partial);
  if (!dragging && !editingText) refreshCurrent();
}

function patchItem(id, partial) {
  const cur = currentEvent();
  if (!cur || !id) return;
  const stamps = stampsOf(store.get(), cur);
  if (stamps.some((s) => s.id === id)) {
    writeStamps(stamps.map((s) => (s.id === id ? { ...s, ...partial } : s)));
    return;
  }
  patchEvent({ overlays: (cur.overlays || []).map((o) => (o.id === id ? { ...o, ...partial } : o)) });
}

function selectOnSlide(id) {
  selectedId = id || null;
  const frame = activeFrame();
  if (!frame) return;
  frame.querySelectorAll(".ov").forEach((n) => n.classList.toggle("is-selected", n.dataset.id === selectedId));
  frame.querySelectorAll(".ov-bar, .ov-handle").forEach((n) => n.remove());
  const node = selectedId && frame.querySelector(`[data-id="${selectedId}"]`);
  if (!node) return;
  for (const c of ["nw", "ne", "sw", "se"]) {
    node.append(h("i", { class: `ov-handle h-${c}`, dataset: { corner: c, id: selectedId } }));
  }
  mountOvBar(frame);
}

function bindEdit(frame) {
  frame.addEventListener("pointerdown", (e) => {
    if (!editing || editingText) return;
    if (e.button === 2) return;
    if (e.target.closest(".ov-bar, .ov-edit")) return;
    const handle = e.target.closest(".ov-handle");
    if (handle) {
      startResize(e, handle.dataset.id, handle.dataset.corner);
      return;
    }
    const chrome = e.target.closest("[data-chrome]");
    if (chrome) {
      whenMoved(e, (ev) => startChromeDrag(ev, chrome, chrome.dataset.chrome));
      return;
    }
    const node = e.target.closest(".ov");
    if (node) {
      whenMoved(e, (ev) => startDrag(ev, node));
      return;
    }
    if (selectedChrome) pickChrome(null);
    if (selectedId) selectOnSlide(null);
  });
  onContextMenu(frame, (e) => {
    e.preventDefault();
    if (!editing) return;
    const chrome = e.target.closest("[data-chrome]");
    if (chrome) {
      chromeMenu(e, chrome.dataset.chrome);
      return;
    }
    const node = e.target.closest(".ov");
    if (node) openItemMenu(e, node.dataset.id);
    else openPlaceMenu(e);
  });
  frame.addEventListener("dblclick", (e) => {
    const node = e.target.closest(".ov");
    if (!node) return;
    selectedId = node.dataset.id;
    const hit = findItem(selectedId);
    if (hit?.item && hit.item.type !== "image") startTextEdit(selectedId);
  });
  frame.addEventListener("wheel", (e) => {
    if (!selectedId) return;
    e.preventDefault();
    const hit = findItem(selectedId);
    if (!hit) return;
    const o = hit.item;
    const dir = e.deltaY < 0 ? 1 : -1;
    const min = o.type === "image" ? 8 : 12;
    const max = o.type === "image" ? 90 : 160;
    patchItem(selectedId, { size: clamp(Math.round((o.size || 36) + dir * 2), min, max) });
  }, { passive: false });
}

function startDrag(e, node) {
  e.preventDefault();
  const id = node.dataset.id;
  if (selectedId !== id) selectOnSlide(id);
  const slide = activeFrame();
  const live = slide?.querySelector(`[data-id="${id}"]`) || node;
  const rect = (slide || node).getBoundingClientRect();
  dragging = true;
  let pending = null;
  const move = (ev) => {
    const x = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
    const y = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);
    live.style.left = `${x}%`;
    live.style.top = `${y}%`;
    pending = { x, y };
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (pending) patchItem(id, pending);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startResize(e, id, corner) {
  e.preventDefault();
  e.stopPropagation();
  selectedId = id;
  const hit = findItem(id);
  if (!hit) return;
  const o = hit.item;
  const slide = activeFrame();
  if (!slide) return;
  const rect = slide.getBoundingClientRect();
  const ox = e.clientX;
  const start = o.size || 36;
  dragging = true;
  const live = slide.querySelector(`[data-id="${id}"]`);
  let size = start;
  const move = (ev) => {
    const dx = (ev.clientX - ox) / rect.width;
    const sign = corner.includes("e") ? 1 : -1;
    size = clamp(Math.round(start + sign * dx * 120), o.type === "image" ? 8 : 12, o.type === "image" ? 90 : 160);
    if (live) {
      if (o.type === "image") live.style.width = `${size}%`;
      else live.style.fontSize = `${(size / 4).toFixed(3)}cqh`;
    }
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    patchItem(id, { size });
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function mountOvBar(frame) {
  if (!selectedId) return;
  const node = frame.querySelector(`[data-id="${selectedId}"]`);
  if (!node) return;
  node.append(
    h("div", {
      class: "ov-bar",
      onPointerdown: (e) => e.stopPropagation(),
      onClick: (e) => e.stopPropagation(),
    },
      h("button", { type: "button", title: "Modifier le texte", onClick: () => startTextEdit(selectedId) }, "✎"),
      h("button", { type: "button", title: "Réduire", onClick: () => nudge(-1) }, "−"),
      h("button", { type: "button", title: "Agrandir", onClick: () => nudge(1) }, "+"),
      h("button", { type: "button", class: "is-del", title: "Supprimer", onClick: () => removeOverlay(selectedId) }, "✕"),
    ),
  );
}

function nudge(dir) {
  const hit = findItem(selectedId);
  if (!hit) return;
  const o = hit.item;
  const f = dir < 0 ? 0.9 : 1.1;
  const min = o.type === "image" ? 8 : 12;
  const max = o.type === "image" ? 90 : 160;
  patchItem(selectedId, { size: clamp(Math.round((o.size || 40) * f), min, max) });
}

function detachBound(id) {
  const cur = currentEvent();
  const hit = findItem(id);
  if (!cur || !hit?.item?.bind) return id;
  const o = hit.item;
  const nid = uid("ov");
  const hide = hiddenSet(cur);
  hide.add(o.bind);
  hide.add(o.id);
  selectedId = nid;
  patchEvent({
    hideBinds: [...hide],
    overlays: [...(cur.overlays || []), {
      ...structuredClone(o),
      id: nid,
      stamp: false,
      bind: null,
      text: overlayText(o, cur) || o.text || "",
    }],
  });
  return nid;
}

function applyEditedText(id, value) {
  const hit = findItem(id);
  const o = hit?.item;
  if (!o) return;
  if (o.bind === "title") patchEvent({ title: value }, { refresh: false });
  else if (o.bind === "venue") patchEvent({ venue: value }, { refresh: false });
  else patchItem(id, { text: value });
}

function startTextEdit(id) {
  let hit = findItem(id);
  if (!hit || hit.item.type === "image") return;
  if (hit.item.bind === "date" || hit.item.bind === "time" || hit.item.bind === "datetime") {
    id = detachBound(id);
    hit = findItem(id);
    if (!hit) return;
  }
  selectedId = id;
  requestAnimationFrame(() => {
    const node = root.querySelector(`[data-id="${id}"]`);
    hit = findItem(id);
    if (!node || !hit) return;
    node.querySelector(".ov-edit")?.remove();
    editingText = true;
    const input = h("textarea", {
      class: "ov-edit",
      rows: "1",
      onPointerdown: (e) => e.stopPropagation(),
      onClick: (e) => e.stopPropagation(),
      onInput: (e) => applyEditedText(id, e.target.value),
      onKeydown: (e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          editingText = false;
          refreshCurrent();
        }
        if (e.key === "Escape") {
          e.preventDefault();
          editingText = false;
          refreshCurrent();
        }
      },
      onBlur: () => {
        editingText = false;
        refreshCurrent();
      },
    });
    input.value = overlayText(hit.item, currentEvent()) || hit.item.text || "";
    node.append(input);
    input.focus();
    input.select();
  });
}

function openItemMenu(e, id) {
  selectedId = id;
  const hit = findItem(id);
  const o = hit?.item;
  if (!o) return;
  const items = [];
  if (o.type === "text" || o.type === "emoji") {
    items.push({ kind: "label", label: "Police et couleur" });
    if (o.type === "text") items.push({ kind: "node", node: fontBox(o, id) });
    items.push({ kind: "node", node: colorBox(o, id) });
    items.push({ sep: true });
    items.push({ label: "Modifier le texte", onClick: () => startTextEdit(id) });
  }
  items.push(
    { label: "Avancer (devant)", onClick: () => patchItem(id, { z: (o.z ?? 1) + 1 }) },
    { label: "Reculer (derrière)", onClick: () => patchItem(id, { z: Math.max(0, (o.z ?? 1) - 1) }) },
    { label: "Dupliquer", onClick: () => duplicateItem(id) },
    { sep: true },
    { label: "Supprimer", danger: true, onClick: () => removeOverlay(id) },
  );
  openContextMenu(e, items);
}

function openPlaceMenu(e) {
  openContextMenu(e, [
    { kind: "label", label: "Ajouter" },
    ...CATALOG.map(([id, label]) => ({ label, onClick: () => toggleBind(id) })),
    { label: "Logo", onClick: toggleLogo },
    { sep: true },
    { label: "Texte", onClick: () => addFreeText(e) },
    { label: "Emoji ✨", onClick: () => addEmoji("✨") },
  ]);
}

function addFreeText(e) {
  const cur = currentEvent();
  if (!cur) {
    toast("Pas d'événement sur cette diapo");
    return;
  }
  const frame = activeFrame();
  const rect = frame?.getBoundingClientRect();
  const x = rect ? clamp(((e.clientX - rect.left) / rect.width) * 100, 4, 96) : 50;
  const y = rect ? clamp(((e.clientY - rect.top) / rect.height) * 100, 4, 96) : 50;
  const id = uid("ov");
  selectedId = id;
  patchEvent({
    autoTexts: false,
    manualTexts: true,
    overlays: [...(cur.overlays || []), {
      id, type: "text", text: "", x, y, size: 36,
      color: "#f4efe4", font: "display", weight: 700, align: "center",
      shadow: true, opacity: 1, z: 5, inPlayback: true,
    }],
  });
  startTextEdit(id);
}

function duplicateItem(id) {
  const cur = currentEvent();
  const hit = findItem(id);
  if (!cur || !hit) return;
  const src = hit.item;
  const copy = {
    ...structuredClone(src),
    id: uid("ov"),
    stamp: false,
    x: clamp((src.x ?? 50) + 4, 0, 100),
    y: clamp((src.y ?? 50) + 4, 0, 100),
    z: (src.z ?? 1) + 1,
  };
  delete copy.stamp;
  selectedId = copy.id;
  patchEvent({ overlays: [...(cur.overlays || []), copy], autoTexts: false, manualTexts: true });
}

function fontBox(o, id) {
  const sel = h("select", { onChange: (e) => patchItem(id, { font: e.target.value }) });
  for (const f of FONTS) {
    const opt = h("option", { value: f.id }, f.label);
    opt.style.fontFamily = f.css;
    if (f.id === (o.font || "display")) opt.selected = true;
    sel.append(opt);
  }
  return h("label", { class: "ctx-field" }, h("span", {}, "Caractères"), sel);
}

function colorBox(o, id) {
  const current = (o.color || "#f4efe4").length === 7 ? o.color : "#f4efe4";
  const picker = h("input", {
    type: "color",
    value: current,
    onPointerdown: (ev) => {
      ev.stopPropagation();
      const menu = ev.target.closest(".ctx-menu");
      if (menu) menu.dataset.hold = "1";
    },
    onInput: (ev) => patchItem(id, { color: ev.target.value }),
  });
  const row = h("div", { class: "ctx-swatches" });
  for (const c of TEXT_COLORS) {
    row.append(h("button", {
      type: "button",
      class: `ctx-swatch${c.toLowerCase() === current.toLowerCase() ? " is-on" : ""}`,
      style: { background: c },
      onClick: () => patchItem(id, { color: c }),
    }));
  }
  return h("label", { class: "ctx-field" }, h("span", {}, "Couleur"), picker, row);
}

function paintEdit() {
  if (!sheet) return;
  const cur = currentEvent();
  const s = store.get();
  const ag = s.agenda || {};
  const anim = s.animation || {};
  const stamps = cur ? stampsOf(s, cur) : [];
  const chips = [
    h("span", { class: "hint" }, "Glissez · ✕ pour enlever"),
    h("button", {
      type: "button",
      class: `chip${anim.showNowBadge !== false ? " is-on" : ""}`,
      onClick: () => toggleChrome("now"),
    }, "Message"),
  ];
  if (cur) {
    chips.push(
      h("button", {
        type: "button",
        class: `chip${autoTextsOn(cur) ? " is-on" : ""}`,
        onClick: () => toggleTextLayer("auto"),
      }, "Texte auto"),
      h("button", {
        type: "button",
        class: `chip${manualTextsOn(cur) ? " is-on" : ""}`,
        onClick: () => toggleTextLayer("manual"),
      }, "Texte manuel"),
      ...CATALOG.map(([id, label]) => h("button", {
        type: "button",
        class: `chip${isBindOn(cur, id, stamps) ? " is-on" : ""}`,
        onClick: () => toggleBind(id),
      }, label)),
      imageStamp(stamps)
        ? h("button", {
          type: "button",
          class: `chip${isLogoOn(cur, stamps) ? " is-on" : ""}`,
          onClick: toggleLogo,
        }, "Logo")
        : null,
    );
  }
  sheet.replaceChildren(...chips);
  sheet.hidden = false;
}

function setEditing(on) {
  editing = !!on;
  selectedId = null;
  selectedChrome = null;
  editingText = false;
  closeContextMenu();
  if (editing) {
    setPaused(true);
    if (sheet) sheet.hidden = false;
  } else if (sheet) {
    sheet.hidden = true;
    sheet.replaceChildren();
  }
  paintDock();
  refreshCurrent();
}

async function boot() {
  ensureHold();
  await cloud.init();
  await api.prepare();
  await store.load();
  try { await api.hydrate(store.get()); } catch { /* médias partiels */ }
  state = store.get();
  slides = buildSlides(state);
  tickClock();
  setInterval(tickClock, 1000);
  show(0, 1);
  document.getElementById("dock-prev")?.addEventListener("click", () => show(index - 1, -1));
  document.getElementById("dock-next")?.addEventListener("click", () => show(index + 1, 1));
  document.getElementById("dock-play")?.addEventListener("click", () => {
    if (editing) setEditing(false);
    setPaused(false);
  });
  document.getElementById("dock-pause")?.addEventListener("click", () => setPaused(true));
  document.getElementById("dock-edit")?.addEventListener("click", () => setEditing(!editing));
  window.addEventListener("keydown", (e) => {
    if (e.target?.closest?.("input, textarea, select") || editingText) return;
    if (editing && selectedChrome && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      hideChrome(selectedChrome);
      return;
    }
    if (editing && selectedId && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      removeOverlay(selectedId);
      return;
    }
    if (e.key === "Escape" && editing) {
      e.preventDefault();
      setEditing(false);
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      show(index + 1, 1);
    } else if (e.key === " ") {
      e.preventDefault();
      setPaused(!paused);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      show(index - 1, -1);
    } else if (e.key === "f" || e.key === "F11") {
      e.preventDefault();
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    } else if (e.key === "Escape" && document.fullscreenElement) {
      document.exitFullscreen?.();
    } else if (e.key === "p" || e.key === "P") {
      setPaused(!paused);
    } else if (e.key === "e" || e.key === "E") {
      setEditing(!editing);
    }
  });
  document.getElementById("fs")?.addEventListener("click", () => {
    document.documentElement.requestFullscreen?.();
  });
  meta.addEventListener("pointerdown", (e) => {
    if (!editing || editingText) return;
    if (e.target.closest(".chrome-del, #fs")) return;
    const hit = e.target.closest("[data-chrome]");
    if (!hit) return;
    whenMoved(e, (ev) => startChromeDrag(ev, hit, hit.dataset.chrome));
  });
  onContextMenu(meta, (e) => {
    if (!editing) return;
    const hit = e.target.closest("[data-chrome]");
    if (!hit) return;
    e.preventDefault();
    chromeMenu(e, hit.dataset.chrome);
  });
  window.addEventListener("resize", () => placeChrome());
  meta.addEventListener("dblclick", () => {
    if (editing) return;
    document.documentElement.requestFullscreen?.();
  });
  const syncFs = () => {
    document.body.classList.toggle("is-fs", !!document.fullscreenElement);
    placeChrome();
  };
  document.addEventListener("fullscreenchange", syncFs);
  syncFs();
  document.addEventListener("mousemove", bumpHot);
  document.addEventListener("pointerdown", bumpHot);
  bumpHot();
  store.subscribe(() => {
    try { window.parent?.postMessage({ type: "agendact-state" }, "*"); } catch { /* fenêtre seule */ }
  });
}

boot().catch((err) => {
  root.textContent = "Impossible de charger le planning : " + err.message;
});
