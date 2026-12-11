/**
 * FONCTION editor — studio Personnalisation.
 * Jour, image, éléments, actions + textes/logo/écran (même écran).
 * Un clic agenda ouvre cet écran.
 */
import { store, blankEvent, cloneVisual, eventToLayoutItem, eventToLibraryItem } from "../core/store.js";
import { api, uploadFile } from "../core/api.js";
import { uid } from "../core/id.js";
import { h, toast, clear, openContextMenu, closeContextMenu, infoDot, onContextMenu, whenMoved, placeFlyout, flySelect, clearFlyHost } from "../core/dom.js";
import { navigate } from "../core/nav.js";
import { renderSlide, EMOJIS, FONTS, overlayText, withVenue, isVideoMime, isGifMime, VIDEO_CLIP_MAX, resolveBg, hasBg, autoTextsOn, manualTextsOn, tickClockOverlays } from "../core/slide.js";
import { compareEvents, dateFormatValue, formatDayLong, parseISODate, toISODate } from "../core/dates.js";
import { IMPORTANCE, OVERLAY_FX, SLIDE_FX, fxSpeedFor, fxSpeedOf, nowMessageOf, slideFxOf } from "../core/fx.js";
import { themeOf, stampsOf, withEventAnim, BOUND_PLACE, bindStamp, imageStamp } from "../core/style.js";
import { paintStyleCol, sampleEvent } from "./style.js";

let selectedOverlayId = null;
let currentId = null;
let currentLibraryId = null;
let unsub = null;
let stageEl = null;
let dragging = false;
let editingText = false;
let addFoldOpen = false;
let previewPlay = false;
let dayExtraOpen = false;
let imgFxOpen = false;
let layersOpen = false;
let clockTimer = null;
let persoFocus = null;
let els = {};

function itemToEvent(item) {
  if (!item) return null;
  return {
    ...blankEvent(toISODate(new Date())),
    id: item.id,
    title: item.name || "Modèle",
    ...cloneVisual(item),
  };
}

function ev() {
  if (currentLibraryId) {
    const item = (store.get().library || []).find((x) => x.id === currentLibraryId);
    return itemToEvent(item);
  }
  if (!currentId) return null;
  return store.eventById(currentId);
}

function previewEvent() {
  return ev() || sampleEvent();
}

function studioNav() {
  return store.featureOn("style") ? "style" : "editor";
}

function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

function patch(partial) {
  const cur = ev();
  if (!cur) return;
  if (currentLibraryId) {
    const item = (store.get().library || []).find((x) => x.id === currentLibraryId);
    if (!item) return;
    const merged = { ...cur, ...partial };
    store.upsertLibrary({
      ...item,
      name: merged.title || item.name,
      ...cloneVisual(merged),
    });
    return;
  }
  store.upsertEvent({ ...cur, ...partial });
}

function patchOverlay(id, partial) {
  const cur = ev();
  if (!cur) return;
  patch({
    overlays: (cur.overlays || []).map((o) => (o.id === id ? { ...o, ...partial } : o)),
  });
}

function stamps() {
  return stampsOf(store.get(), ev());
}

function writeStamps(next) {
  const s = store.get();
  const theme = themeOf(s, ev());
  const themes = (s.style?.themes || []).map((t) => (t.id === theme.id ? { ...t, stamps: next } : t));
  if (!themes.some((t) => t.id === theme.id)) {
    themes.push({ id: theme.id, name: theme.name || "Standard", stamps: next });
  }
  const partial = { style: { themes } };
  if (theme.id === (s.style?.activeId || theme.id) && !ev()?.styleId) {
    partial.animation = { stamps: next };
  }
  store.patch(partial);
}

function isStamp(id) {
  return !!(id && stamps().some((s) => s.id === id));
}

function patchStamp(id, partial) {
  writeStamps(stamps().map((s) => (s.id === id ? { ...s, ...partial } : s)));
}

function patchSelected(partial) {
  const id = selectedOverlayId;
  if (!id || id === "__bg__") return;
  if (isStamp(id)) patchStamp(id, partial);
  else patchOverlay(id, partial);
}

function selectedItem(event) {
  if (!selectedOverlayId || selectedOverlayId === "__bg__") {
    return selectedOverlayId === "__bg__" ? { id: "__bg__", type: "bg" } : null;
  }
  const st = stamps().find((s) => s.id === selectedOverlayId);
  if (st) return { ...st, stamp: true };
  return (event?.overlays || []).find((o) => o.id === selectedOverlayId) || null;
}

function overlayLabelOf(o, event) {
  const live = overlayText(o, event);
  if (o.type === "image") {
    if (isVideoMime(o.imageMime)) return "Vidéo";
    if (isGifMime(o.imageMime)) return "GIF";
    return "Image";
  }
  if (o.type === "emoji") return o.text || "Emoji";
  if (o.bind === "title") return "Titre";
  if (o.bind === "date") return "Date";
  if (o.bind === "time") return "Heure";
  if (o.bind === "datetime") return "Date et heure";
  if (o.bind === "venue") return "Lieu";
  if (o.bind === "clock") return "Maintenant";
  return (live || o.text || "Texte").slice(0, 28);
}

function layersOf(event) {
  const rows = [];
  const bg = resolveBg(event);
  if (bg?.id) {
    rows.push({
      key: "__bg__",
      z: event.imageZ ?? 0,
      type: "bg",
      label: isVideoMime(bg.mime) ? "Vidéo de fond" : "Image de fond",
    });
  }
  for (const s of stamps()) {
    rows.push({
      key: s.id,
      z: s.z ?? 40,
      type: s.type,
      label: `Style · ${overlayLabelOf(s, event)}`,
      o: { ...s, stamp: true },
      stamp: true,
    });
  }
  for (const o of event?.overlays || []) {
    rows.push({ key: o.id, z: o.z ?? 1, type: o.type, label: overlayLabelOf(o, event), o });
  }
  rows.sort((a, b) => (a.z ?? 0) - (b.z ?? 0) || 0);
  return rows;
}

function applyLayerOrder(keys) {
  const cur = ev();
  if (!cur) return;
  let imageZ = cur.imageZ ?? 0;
  const overlays = (cur.overlays || []).map((o) => ({ ...o }));
  const nextStamps = stamps().map((s) => ({ ...s }));
  keys.forEach((key, i) => {
    const z = i + 1;
    if (key === "__bg__") imageZ = z;
    else {
      const hit = overlays.find((o) => o.id === key);
      if (hit) hit.z = z;
      const st = nextStamps.find((s) => s.id === key);
      if (st) st.z = z;
    }
  });
  patch({ imageZ, overlays });
  writeStamps(nextStamps);
}

function moveLayer(key, dir) {
  const keys = layersOf(ev()).map((r) => r.key);
  const i = keys.indexOf(key);
  if (i < 0) return;
  const j = i + dir;
  if (j < 0 || j >= keys.length) return;
  const next = keys.slice();
  [next[i], next[j]] = [next[j], next[i]];
  applyLayerOrder(next);
}

function nextZ() {
  const rows = layersOf(ev());
  return rows.length + 1;
}

function clearBg() {
  const cur = ev();
  if (!cur) return;
  patch({
    imageId: null,
    imageMime: null,
    videoId: null,
    videoMime: null,
    clipStart: 0,
    clipDur: VIDEO_CLIP_MAX,
    mediaDur: null,
    showMedia: "auto",
  });
  if (selectedOverlayId === "__bg__") selectedOverlayId = null;
  paintFit();
  paintInspect();
  toast("Image retirée");
}

function removeOverlay(id) {
  if (id === "__bg__") {
    clearBg();
    return;
  }
  if (isStamp(id)) {
    writeStamps(stamps().filter((s) => s.id !== id));
    if (selectedOverlayId === id) selectedOverlayId = null;
    paintInspect();
    return;
  }
  const cur = ev();
  if (!cur) return;
  patch({ overlays: (cur.overlays || []).filter((o) => o.id !== id) });
  if (selectedOverlayId === id) selectedOverlayId = null;
  paintInspect();
}

function addOverlay(type, extra = {}) {
  const cur = ev();
  if (!cur) {
    toast("Choisissez un jour dans Agenda");
    return;
  }
  const o = {
    id: uid("ov"),
    type,
    text: extra.text ?? (type === "emoji" ? "✨" : extra.bind === "title" ? (cur.title || "Titre") : type === "image" ? "" : extra.bind ? "" : ""),
    bind: extra.bind || null,
    imageId: extra.imageId || null,
    x: extra.x ?? 50,
    y: extra.y ?? (type === "text" ? 82 : type === "image" ? 50 : 18),
    size: extra.size ?? (type === "emoji" ? 64 : type === "image" ? 36 : 40),
    color: "#f4efe4",
    font: extra.font || "display",
    weight: 700,
    align: "center",
    rotation: 0,
    shadow: true,
    opacity: 1,
    z: extra.z ?? nextZ(),
    inPlayback: extra.inPlayback !== false,
    dateFormat: extra.dateFormat || "short",
  };
  Object.assign(o, extra);
  selectedOverlayId = o.id;
  addFoldOpen = false;
  patch({ overlays: [...(cur.overlays || []), o], autoTexts: false, manualTexts: true });
  paintInspect();
  if (type === "text" && !o.bind) queueTextEdit(o.id);
}

function queueTextEdit(id) {
  requestAnimationFrame(() => requestAnimationFrame(() => startTextEdit(id)));
}

function startTextEdit(id) {
  if (previewPlay) return;
  selectedOverlayId = id;
  const o = selectedItem(ev());
  if (!o || o.type !== "text" || o.bind) return;
  const node = els.slide?.querySelector(`[data-id="${id}"]`);
  if (!node) return;
  node.querySelector(".ov-edit")?.remove();
  editingText = true;
  const input = h("textarea", {
    class: "ov-edit",
    rows: "1",
    placeholder: "Écrivez ici",
    onPointerdown: (e) => e.stopPropagation(),
    onClick: (e) => e.stopPropagation(),
    onInput: (e) => {
      patchSelected({ text: e.target.value });
      e.target.style.height = "auto";
      e.target.style.height = `${e.target.scrollHeight}px`;
    },
    onKeydown: (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        endTextEdit();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        endTextEdit();
      }
    },
    onBlur: () => endTextEdit(),
  });
  node.append(input);
  input.value = o.text || "";
  input.focus();
  input.select();
}

function endTextEdit() {
  if (!editingText) return;
  editingText = false;
  paintSlide();
  paintInspect();
}

function addBound(bind) {
  const cur = ev();
  const hit = (cur?.overlays || []).find((o) => o.bind === bind);
  if (hit) {
    selectedOverlayId = hit.id;
    addFoldOpen = false;
    paintSlide();
    paintInspect();
    toast("Déjà sur l'image — glissez-le, ou Placement auto / manuel");
    return;
  }
  addOverlay("text", { bind, ...(BOUND_PLACE[bind] || {}) });
}

function addStamp(type, extra = {}) {
  const o = {
    id: uid("st"),
    type,
    text: extra.text ?? (type === "emoji" ? "✨" : extra.bind ? "" : ""),
    bind: extra.bind || null,
    imageId: extra.imageId || null,
    x: extra.x ?? 50,
    y: extra.y ?? (type === "image" ? 18 : 88),
    size: extra.size ?? (type === "image" ? 18 : 22),
    color: "#f4efe4",
    font: extra.font || "display",
    weight: 700,
    align: "center",
    rotation: 0,
    shadow: true,
    opacity: 1,
    z: extra.z ?? nextZ(),
    inPlayback: true,
    dateFormat: extra.dateFormat || "short",
    stamp: true,
  };
  Object.assign(o, extra);
  selectedOverlayId = o.id;
  addFoldOpen = false;
  writeStamps([...stamps(), o]);
  paintInspect();
  if (type === "text" && !o.bind) queueTextEdit(o.id);
  else toast("Sur toutes les images");
}

function makeRecurring() {
  const cur = ev();
  const o = selectedItem(cur);
  if (!o || o.type === "bg" || o.stamp) return;
  const copy = { ...o, id: uid("st"), stamp: true, inPlayback: true };
  writeStamps([...stamps(), copy]);
  selectedOverlayId = copy.id;
  toast("Visible sur toutes les images");
}

const ANCHORS = [
  { x: 14, y: 16, label: "↖", title: "Haut gauche" },
  { x: 50, y: 14, label: "↑", title: "Haut" },
  { x: 86, y: 16, label: "↗", title: "Haut droit" },
  { x: 14, y: 50, label: "←", title: "Gauche" },
  { x: 50, y: 50, label: "●", title: "Centre" },
  { x: 86, y: 50, label: "→", title: "Droite" },
  { x: 14, y: 84, label: "↙", title: "Bas gauche" },
  { x: 50, y: 84, label: "↓", title: "Bas" },
  { x: 86, y: 84, label: "↘", title: "Bas droit" },
];

function placeSelected(x, y) {
  if (!selectedOverlayId || selectedOverlayId === "__bg__") return;
  patchSelected({ x, y });
}

function layoutPos(bind, stamps) {
  const st = bindStamp(stamps, bind);
  if (st) return { x: st.x, y: st.y, size: st.size, align: st.align };
  return BOUND_PLACE[bind] || null;
}

function placedOverlays(cur) {
  const ovs = cur?.overlays || [];
  const stamps = stampsOf(store.get(), cur);
  const texts = ovs.filter((o) => o.type === "text");
  const emojis = ovs.filter((o) => o.type === "emoji");
  const images = ovs.filter((o) => o.type === "image" && !o.stamp && !String(o.id || "").startsWith("st_"));
  const title = texts.find((o) => o.bind === "title")
    || texts.slice().sort((a, b) => (b.size || 0) - (a.size || 0) || String(b.text || "").length - String(a.text || "").length)[0];
  const logo = imageStamp(stamps);
  const emojiSlots = [
    { x: 14, y: 16 }, { x: 86, y: 16 }, { x: 14, y: 50 }, { x: 86, y: 50 }, { x: 50, y: 16 },
  ];
  let otherI = 0;
  return ovs.map((o) => {
    if (o.type === "emoji") {
      const slot = emojiSlots[emojis.indexOf(o) % emojiSlots.length];
      return { ...o, x: slot.x, y: slot.y };
    }
    if (o.bind) {
      const p = layoutPos(o.bind, stamps);
      if (p) return { ...o, ...p };
    }
    if (o.type === "image") {
      if (logo && (o.stamp || String(o.id || "").startsWith("st_"))) {
        return { ...o, x: logo.x, y: logo.y, size: logo.size };
      }
      const i = images.indexOf(o);
      return { ...o, x: 50, y: 42 + Math.max(0, i) * 10 };
    }
    if (o === title) {
      const p = layoutPos("title", stamps) || { x: 50, y: 84, align: "center" };
      return { ...o, ...p };
    }
    const y = 70 - otherI * 12;
    otherI += 1;
    return { ...o, x: 50, y: Math.max(28, y), align: "center" };
  });
}

function autoPlaceOverlays() {
  const cur = ev();
  if (!cur) return;
  const ovs = cur.overlays || [];
  if (!ovs.length) {
    toast("Textes du style : choisissez une grille ou glissez-les");
    return;
  }
  patch({ overlays: placedOverlays(cur) });
  toast("Mise en page automatique");
}

function applyAutoLayout() {
  const cur = ev();
  if (!cur) {
    toast("Choisissez un événement");
    return;
  }
  const hideBinds = (cur.hideBinds || []).filter((k) => !["title", "date", "time", "datetime", "venue", "logo", "clock"].includes(k));
  patch({
    overlays: placedOverlays(cur),
    hideTexts: false,
    imageHasInfo: false,
    hideBinds,
    autoTexts: true,
    manualTexts: false,
  });
  toast("Mise en page automatique");
}

function toggleTextLayer(kind) {
  const cur = ev();
  if (!cur) return;
  if (kind === "auto") {
    const next = !autoTextsOn(cur);
    patch({
      autoTexts: next,
      manualTexts: false,
      ...(next ? { imageHasInfo: false, hideTexts: false } : {}),
    });
  } else {
    patch({ manualTexts: !manualTextsOn(cur), autoTexts: false });
  }
}

function timeOn(day) {
  if (!day) return false;
  if (day.hideTexts) return false;
  const hidden = new Set(day.hideBinds || []);
  return !hidden.has("time") && !hidden.has("datetime");
}

function toggleHour() {
  const cur = ev();
  if (!cur) return;
  const hidden = new Set(cur.hideBinds || []);
  if (hidden.has("time")) hidden.delete("time");
  else hidden.add("time");
  hidden.delete("datetime");
  patch({ hideBinds: [...hidden], hideTexts: false });
}

function paintTextLayerBtns() {
  const day = ev();
  const autoBtn = document.getElementById("btn-text-auto");
  const manBtn = document.getElementById("btn-text-manual");
  const hourBtn = document.getElementById("btn-text-hour");
  if (!day) return;
  if (autoBtn) {
    autoBtn.classList.toggle("ghost", !autoTextsOn(day));
    autoBtn.classList.toggle("is-on", autoTextsOn(day));
  }
  if (manBtn) {
    manBtn.classList.toggle("ghost", !manualTextsOn(day));
    manBtn.classList.toggle("is-on", manualTextsOn(day));
  }
  if (hourBtn) {
    const on = timeOn(day);
    hourBtn.classList.toggle("ghost", !on);
    hourBtn.classList.toggle("is-on", on);
  }
}

function autoPlaceOne(o) {
  const p = layoutPos(o?.bind, stampsOf(store.get(), ev())) || BOUND_PLACE[o?.bind] || { x: 50, y: 84 };
  patchSelected({ x: p.x, y: p.y, size: p.size, align: p.align });
  toast("Placement automatique — glissez pour ajuster");
}

function placePad() {
  const grid = h("div", { class: "place-pad", title: "Placer l'élément" });
  for (const a of ANCHORS) {
    grid.append(h("button", {
      type: "button",
      title: a.title,
      onClick: () => placeSelected(a.x, a.y),
    }, a.label));
  }
  return h("div", {},
    h("p", { class: "label row" }, "Placement", infoDot("Cases, glisser, ou flèches du clavier. Shift + flèche = plus grand pas.")),
    h("div", { class: "row wrap" },
      h("button", {
        type: "button",
        class: "btn ghost",
        tip: "Mise en page du titre, date et heure sur l'image.",
        onClick: () => {
          const o = selectedItem(ev());
          if (o && o.type !== "bg") autoPlaceOne(o);
        },
      }, "Mise en page auto"),
    ),
    grid,
  );
}

function pickDayMedia() {
  els.ovFile?.click();
}

function promoteOverlayToBg(o) {
  if (!o?.imageId) return;
  const cur = ev();
  if (!cur) return;
  const overlays = (cur.overlays || []).filter((x) => x.id !== o.id);
  const video = isVideoMime(o.imageMime);
  selectedOverlayId = "__bg__";
  patch(video
    ? {
      overlays,
      videoId: o.imageId,
      videoMime: o.imageMime,
      clipStart: o.clipStart ?? 0,
      clipDur: o.clipDur ?? VIDEO_CLIP_MAX,
      showMedia: "video",
    }
    : {
      overlays,
      imageId: o.imageId,
      imageMime: o.imageMime,
      showMedia: "image",
    });
  paintSlide();
  paintFit();
  paintInspect();
}

function adoptLoneOverlayAsBg(event) {
  if (!event || hasBg(event)) return false;
  const imgs = (event.overlays || []).filter((o) => o.type === "image" && o.imageId && !o.stamp);
  if (imgs.length !== 1) return false;
  promoteOverlayToBg(imgs[0]);
  return true;
}

async function onImageFile(file, { overlay = false } = {}) {
  const t = file?.type || "";
  if (!t.startsWith("image/") && !t.startsWith("video/")) {
    toast("Image, GIF ou vidéo requis", "err");
    return;
  }
  try {
    const rec = await uploadFile(file);
    const kind = t.startsWith("video/") ? "Vidéo" : t.includes("gif") ? "GIF" : "Image";
    if (overlay && hasBg(ev())) {
      addOverlay("image", {
        imageId: rec.id,
        imageMime: rec.mime,
        size: 40,
        clipStart: t.startsWith("video/") ? 0 : undefined,
        clipDur: t.startsWith("video/") ? VIDEO_CLIP_MAX : undefined,
      });
      toast(`${kind} ajouté sur la diapo`);
    } else if (t.startsWith("video/")) {
      selectedOverlayId = "__bg__";
      patch({
        videoId: rec.id,
        videoMime: rec.mime,
        clipStart: 0,
        clipDur: VIDEO_CLIP_MAX,
        showMedia: "video",
      });
      toast(`${kind} ajouté`);
      paintFit();
      paintInspect();
    } else {
      selectedOverlayId = "__bg__";
      patch({
        imageId: rec.id,
        imageMime: rec.mime,
        showMedia: "image",
      });
      toast(`${kind} ajouté`);
      paintFit();
      paintInspect();
    }
  } catch (err) {
    toast(err.message || "Import impossible", "err");
  }
}

function nudgeSize(dir) {
  const o = selectedItem(ev());
  if (!o || o.type === "bg") return;
  const f = dir < 0 ? 0.9 : 1.1;
  const min = o.type === "image" ? 8 : 12;
  const max = o.type === "image" ? 90 : 160;
  patchSelected({ size: clamp(Math.round((o.size || 40) * f), min, max) });
  paintInspect();
}

function nudgeOverlay(dx, dy) {
  const o = selectedItem(ev());
  if (!o || o.type === "bg") return;
  patchSelected({
    x: clamp(Math.round(((o.x ?? 50) + dx) * 10) / 10, 0, 100),
    y: clamp(Math.round(((o.y ?? 50) + dy) * 10) / 10, 0, 100),
  });
}

function paintSlide() {
  const event = previewEvent();
  const slide = els.slide;
  if (!event || !slide) return;
  const anim = withEventAnim(store.get(), event);
  const view = withVenue(event, store.get().agenda);
  renderSlide(slide, view, {
    interactive: !previewPlay && store.featureOn("overlays"),
    selectedOverlayId: previewPlay ? null : selectedOverlayId,
    manual: !previewPlay && event.imageFit === "custom",
    emptyLabel: "",
    slideFx: slideFxOf(event, !!event.isCurrent, anim),
    fxSpeed: fxSpeedFor(event, anim, !!event.isCurrent),
    nowBadge: event.isCurrent ? nowMessageOf(event, anim) : null,
    playback: previewPlay,
    includeStamps: !previewPlay,
    forceAuto: !currentId && !currentLibraryId && !previewPlay,
    anim,
  });
  slide.classList.toggle("is-preview", previewPlay);
  if (els.previewBtn) els.previewBtn.textContent = previewPlay ? "Quitter l'aperçu" : "Aperçu";
  if (!previewPlay) {
    if (ev() || currentLibraryId) {
      mountPlus();
      mountSlideDel();
    }
    mountOvBar();
  }
  placeImageTools();
  if (els.persoNav) els.persoNav.hidden = !!previewPlay;
  paintPersoNav();
  tickClockOverlays(slide);
}

function mountOvBar() {
  if (!selectedOverlayId || selectedOverlayId === "__bg__") return;
  const node = els.slide?.querySelector(`[data-id="${selectedOverlayId}"]`);
  if (!node) return;
  node.append(
    h("div", {
      class: "ov-bar",
      onPointerdown: (e) => e.stopPropagation(),
      onClick: (e) => e.stopPropagation(),
    },
      h("button", { type: "button", tip: "Réduire le texte.", onClick: () => nudgeSize(-1) }, "−"),
      h("button", { type: "button", tip: "Agrandir le texte.", onClick: () => nudgeSize(1) }, "+"),
      h("button", { type: "button", class: "is-del", tip: "Supprimer cet élément.", onClick: () => removeOverlay(selectedOverlayId) }, "✕"),
    ),
  );
}

function placeImageTools() {
  const event = ev();
  const tools = els.imgTools;
  const under = els.imgUnder;
  const slot = els.imgSlot;
  if (!tools || !under || !slot) return;
  const has = hasBg(event);
  tools.classList.toggle("is-under", has);
  els.preview?.classList.toggle("has-img-tools", has);
  if (has) {
    if (tools.parentNode !== under) under.append(tools);
  } else if (tools.parentNode !== slot) {
    slot.append(tools);
  }
}

const PERSO_POINTS = [
  { id: "image", label: "Image" },
  { id: "video", label: "Vidéo" },
  { id: "text", label: "Texte" },
  { id: "emoji", label: "Emoji" },
  { id: "title", label: "Titre" },
  { id: "date", label: "Date" },
  { id: "time", label: "Heure" },
  { id: "venue", label: "Lieu" },
  { id: "logo", label: "Logo" },
];

function findPersoId(event, kind) {
  if (kind === "logo") return imageStamp(stamps())?.id || null;
  if (kind === "text") {
    const ov = (event?.overlays || []).find((o) => o.type === "text" && !o.bind);
    if (ov) return ov.id;
    return stamps().find((s) => s.type === "text" && !s.bind)?.id || null;
  }
  if (kind === "emoji") {
    return (event?.overlays || []).find((o) => o.type === "emoji")?.id
      || stamps().find((s) => s.type === "emoji")?.id
      || null;
  }
  const ov = (event?.overlays || []).find((o) => o.bind === kind);
  if (ov) return ov.id;
  return bindStamp(stamps(), kind)?.id || null;
}

function activePersoKind() {
  const event = ev() || previewEvent();
  const sel = selectedItem(event);
  if (!sel) return null;
  if (sel.type === "bg") {
    const bg = resolveBg(event);
    return isVideoMime(bg?.mime) ? "video" : "image";
  }
  if (sel.type === "image") return sel.stamp ? "logo" : "image";
  if (sel.type === "emoji") return "emoji";
  if (sel.bind) return sel.bind;
  if (sel.type === "text") return "text";
  return null;
}

function scrollPerso(el) {
  if (!el) return;
  requestAnimationFrame(() => {
    const side = el.closest(".editor-side");
    const sideScrolls = side
      && side.scrollHeight > side.clientHeight + 8
      && getComputedStyle(side).overflowY !== "visible";
    if (sideScrolls && side.contains(el)) {
      const top = el.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop - 12;
      side.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      return;
    }
    const stage = document.getElementById("stage");
    if (stage && stage.contains(el)) {
      const top = el.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop - 16;
      stage.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

function jumpPerso(kind) {
  persoFocus = kind;
  const event = ev() || previewEvent();
  let target = null;
  if (kind === "image" || kind === "video") {
    const cur = ev();
    if (hasBg(cur)) selectedOverlayId = "__bg__";
    else if (kind === "image") selectedOverlayId = imageStamp(stamps())?.id || null;
    else selectedOverlayId = null;
    paintSlide();
    if (cur || currentLibraryId) paintInspect();
    paintPersoNav();
    target = (cur && els.imgTools?.isConnected)
      ? els.imgTools
      : (document.getElementById("perso-sur-image") || els.styleCol);
  } else {
    const id = findPersoId(event, kind);
    selectedOverlayId = id;
    paintSlide();
    if (ev() || currentLibraryId) paintInspect();
    paintPersoNav();
    target = (id && els.inspect)
      ? els.inspect
      : (document.getElementById("perso-sur-image") || els.styleCol);
  }
  scrollPerso(target);
}

function paintPersoNav() {
  const nav = els.persoNav;
  if (!nav) return;
  const on = activePersoKind() || persoFocus;
  nav.querySelectorAll(".perso-point").forEach((btn) => {
    btn.classList.toggle("is-on", btn.dataset.kind === on);
  });
}

function buildPersoNav() {
  return h("nav", { class: "perso-points", "aria-label": "Points de personnalisation" },
    h("p", { class: "label perso-points-label" }, "Points de personnalisation"),
    h("div", { class: "perso-points-row" },
      ...PERSO_POINTS.map((p) => h("button", {
        type: "button",
        class: "perso-point",
        dataset: { kind: p.id },
        tip: `Aller à ${p.label.toLowerCase()}.`,
        onClick: () => jumpPerso(p.id),
      }, p.label)),
    ),
  );
}

function removeAddFold() {
  document.querySelectorAll(".add-fold").forEach((n) => n.remove());
}

function placeAddFold(btn, fold) {
  const center = btn.classList.contains("is-center");
  placeFlyout(fold, {
    anchor: btn,
    prefer: center ? "over" : "above",
    host: "editor",
  });
}

function onDocFoldDown(e) {
  if (e.target.closest(".add-fold, .slide-plus, .ctx-menu, .fly-select, .fold-toggle, .fold.is-flyout, .ov-list.is-flyout, .emoji-pop")) return;
  if (addFoldOpen) {
    addFoldOpen = false;
    removeAddFold();
  }
  if (document.querySelector(".fold.is-flyout, .ov-list.is-flyout, .emoji-pop.is-portal")) {
    imgFxOpen = false;
    dayExtraOpen = false;
    layersOpen = false;
    els.emojiPop?.remove();
    els.emojiPop = null;
    clearFlyHost("editor");
    clearFlyHost("inspect");
    document.querySelectorAll(".fold-toggle.is-open").forEach((b) => b.classList.remove("is-open"));
  }
}

function mountPlus() {
  const slide = els.slide;
  const event = ev();
  if (!slide || !event) return;
  removeAddFold();
  const empty = !hasBg(event) && !(event.overlays || []).length;
  const btn = h("button", {
    type: "button",
    class: `slide-plus ${empty ? "is-center" : "is-corner"}`,
    tip: "Ajouter du texte, une image, un emoji, la date ou l'heure.",
    onClick: (e) => {
      e.stopPropagation();
      addFoldOpen = !addFoldOpen;
      paintSlide();
    },
  }, "+");
  slide.append(btn);
  if (addFoldOpen) placeAddFold(btn, buildAddFold());
}

function mountSlideDel() {
  const slide = els.slide;
  const event = ev();
  if (!slide || !event || !hasBg(event)) return;
  slide.append(h("button", {
    type: "button",
    class: "slide-del",
    tip: "Retirer l'image de ce jour.",
    onClick: (e) => {
      e.stopPropagation();
      clearBg();
    },
  }, "✕"));
}

function buildAddFold() {
  const close = () => { addFoldOpen = false; paintSlide(); };
  const item = (label, fn) => h("button", { type: "button", class: "fold-item", onClick: () => fn() }, label);
  return h("div", {
    class: "add-fold",
    onPointerdown: (e) => e.stopPropagation(),
    onClick: (e) => e.stopPropagation(),
  },
    h("p", { class: "label" }, "Cette image"),
    item("Image / vidéo", () => { pickDayMedia(); close(); }),
    item("Texte", () => { addOverlay("text"); close(); }),
    item("Emoji", () => { close(); openEmojiOnSlide(); }),
    item("Titre", () => { addBound("title"); close(); }),
    item("Date", () => { addBound("date"); close(); }),
    item("Heure", () => { addBound("time"); close(); }),
    item("Maintenant", () => { addBound("clock"); close(); }),
    item("Lieu", () => { addBound("venue"); close(); }),
    item("Mise en page auto", () => { applyAutoLayout(); close(); }),
    hasBg(ev()) ? item("Retirer l'image", () => { clearBg(); close(); }) : null,
  );
}

function openEmojiOnSlide() {
  document.querySelectorAll(".emoji-pop.on-slide").forEach((n) => n.remove());
  const slide = els.slide;
  const box = h("div", {
    class: "emoji-pop on-slide is-portal",
    onPointerdown: (e) => e.stopPropagation(),
  });
  for (const e of EMOJIS) {
    box.append(h("button", {
      type: "button",
      onClick: () => { addOverlay("emoji", { text: e }); box.remove(); },
    }, e));
  }
  placeFlyout(box, { anchor: slide, prefer: "over", host: "editor" });
}

function bindSlideOnce() {
  const slide = els.slide;
  if (!feature._onFoldDown) {
    feature._onFoldDown = onDocFoldDown;
    document.addEventListener("pointerdown", onDocFoldDown, true);
  }
  slide.addEventListener("pointerdown", (e) => {
    if (e.button === 2) return;
    if (previewPlay) return;
    if (e.target.closest(".ov-edit, .slide-plus, .slide-del, .add-fold, .emoji-pop, .ov-bar")) return;
    if (addFoldOpen) {
      addFoldOpen = false;
      removeAddFold();
    }
    const ovHandle = e.target.closest(".ov-handle");
    if (ovHandle) {
      startOvResize(e, ovHandle.dataset.id, ovHandle.dataset.corner);
      return;
    }
    const handle = e.target.closest(".img-handle");
    if (handle) {
      startImageResize(e, handle.dataset.corner);
      return;
    }
    const node = e.target.closest(".ov");
    if (node) {
      selectedOverlayId = node.dataset.id;
      paintSlide();
      paintInspect();
      whenMoved(e, (ev) => startOvDrag(ev, node));
      return;
    }
    const event = ev();
    selectedOverlayId = hasBg(event) ? "__bg__" : null;
    if (event?.imageFit === "custom" && hasBg(event)) {
      paintSlide();
      paintInspect();
      whenMoved(e, (ev) => startImageMove(ev));
      return;
    }
    paintSlide();
    paintInspect();
  });
  slide.addEventListener("wheel", (e) => {
    if (previewPlay) return;
    const event = ev();
    if (!event) return;
    if (selectedOverlayId && selectedOverlayId !== "__bg__") {
      e.preventDefault();
      const o = selectedItem(event);
      if (!o || o.type === "bg") return;
      const f = e.deltaY > 0 ? 0.94 : 1.06;
      const min = o.type === "image" ? 8 : 12;
      const max = o.type === "image" ? 90 : 160;
      patchSelected({ size: clamp(Math.round((o.size || 40) * f), min, max) });
      return;
    }
    if (event.imageFit === "custom" && hasBg(event)) {
      e.preventDefault();
      const t = event.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 };
      const f = e.deltaY > 0 ? 0.95 : 1.05;
      patch({
        imageTransform: {
          ...t,
          scaleX: clamp((t.scaleX ?? 1) * f, 0.15, 3),
          scaleY: clamp((t.scaleY ?? 1) * f, 0.15, 3),
        },
      });
      paintFit();
    }
  }, { passive: false });
  slide.addEventListener("dblclick", (e) => {
    if (previewPlay) return;
    const node = e.target.closest(".ov");
    if (!node) return;
    selectedOverlayId = node.dataset.id;
    const o = selectedItem(ev());
    if (o && o.type === "text" && !o.bind) startTextEdit(o.id);
  });
  onContextMenu(slide, (e) => {
    e.preventDefault();
    if (previewPlay) return;
    const node = e.target.closest(".ov");
    if (node) {
      selectedOverlayId = node.dataset.id;
      paintSlide();
      paintInspect();
      openOverlayMenu(e, node.dataset.id);
      return;
    }
    openSlideMenu(e);
  });
  slide.addEventListener("dragover", (e) => {
    e.preventDefault();
    slide.classList.add("drop-over");
  });
  slide.addEventListener("dragleave", () => slide.classList.remove("drop-over"));
  slide.addEventListener("drop", (e) => {
    e.preventDefault();
    slide.classList.remove("drop-over");
    const file = e.dataTransfer.files?.[0];
    if (file) onImageFile(file);
  });
}

function startOvDrag(e, node) {
  e.preventDefault();
  const id = node.dataset.id;
  selectedOverlayId = id;
  dragging = true;
  paintSlide();
  const rect = els.slide.getBoundingClientRect();
  const live = els.slide.querySelector(`[data-id="${id}"]`) || node;
  const move = (ev) => {
    const x = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
    const y = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);
    live.style.left = `${x}%`;
    live.style.top = `${y}%`;
    patchSelected({ x, y });
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    paintSlide();
    paintInspect();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  paintInspect();
}

function startImageMove(e) {
  e.preventDefault();
  const event = ev();
  const t = { ...(event.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 }) };
  const rect = els.slide.getBoundingClientRect();
  const ox = e.clientX;
  const oy = e.clientY;
  const sx = t.x ?? 50;
  const sy = t.y ?? 50;
  dragging = true;
  const box = els.slide.querySelector(".slide-bg");
  const move = (ev) => {
    const nx = clamp(sx + ((ev.clientX - ox) / rect.width) * 100, 0, 100);
    const ny = clamp(sy + ((ev.clientY - oy) / rect.height) * 100, 0, 100);
    if (box) {
      box.style.left = `${nx}%`;
      box.style.top = `${ny}%`;
    }
    patch({ imageTransform: { ...t, x: nx, y: ny } });
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    paintSlide();
    paintFit();
    paintInspect();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  paintInspect();
}

function startImageResize(e, corner) {
  e.preventDefault();
  e.stopPropagation();
  const event = ev();
  const t = { ...(event.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 }) };
  const rect = els.slide.getBoundingClientRect();
  const ox = e.clientX;
  const oy = e.clientY;
  const startSX = t.scaleX ?? 1;
  const startSY = t.scaleY ?? 1;
  dragging = true;
  const box = els.slide.querySelector(".slide-bg");
  const move = (ev) => {
    const dx = (ev.clientX - ox) / rect.width;
    const dy = (ev.clientY - oy) / rect.height;
    let sx = startSX;
    let sy = startSY;
    if (corner.includes("e")) sx = clamp(startSX + dx * 2, 0.15, 3);
    if (corner.includes("w")) sx = clamp(startSX - dx * 2, 0.15, 3);
    if (corner.includes("s")) sy = clamp(startSY + dy * 2, 0.15, 3);
    if (corner.includes("n")) sy = clamp(startSY - dy * 2, 0.15, 3);
    if (ev.shiftKey) sy = sx;
    if (box) {
      box.style.width = `${sx * 100}%`;
      box.style.height = `${sy * 100}%`;
    }
    patch({ imageTransform: { ...t, scaleX: sx, scaleY: sy } });
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    paintSlide();
    paintFit();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startOvResize(e, id, corner) {
  e.preventDefault();
  e.stopPropagation();
  selectedOverlayId = id;
  const o = selectedItem(ev());
  if (!o || o.type === "bg") return;
  const rect = els.slide.getBoundingClientRect();
  const ox = e.clientX;
  const start = o.size || 36;
  dragging = true;
  const live = els.slide.querySelector(`[data-id="${id}"]`);
  const move = (ev) => {
    const dx = (ev.clientX - ox) / rect.width;
    const sign = corner.includes("e") ? 1 : -1;
    const size = clamp(Math.round(start + sign * dx * 120), o.type === "image" ? 8 : 12, o.type === "image" ? 90 : 160);
    if (live) {
      if (o.type === "image") live.style.width = `${size}%`;
      else live.style.fontSize = `${(size / 4).toFixed(3)}cqh`;
    }
    patchSelected({ size });
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    paintSlide();
    paintInspect();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function openSlideMenu(e) {
  const items = [
    { label: "Texte", onClick: () => addOverlay("text") },
    { label: "Image / vidéo", onClick: () => pickDayMedia() },
    { label: "Emoji", onClick: () => openEmojiOnSlide() },
    { sep: true },
    { label: "Titre", onClick: () => addBound("title") },
    { label: "Date", onClick: () => addBound("date") },
    { label: "Heure", onClick: () => addBound("time") },
    { label: "Maintenant", onClick: () => addBound("clock") },
    { label: "Lieu", onClick: () => addBound("venue") },
    { label: "Mise en page auto", onClick: applyAutoLayout },
    { sep: true },
    { label: "Image de fond", onClick: () => els.imgFile?.click() },
    { label: "Vidéo de fond", onClick: () => els.vidFile?.click() },
    hasBg(ev()) ? { label: "Retirer l'image", danger: true, onClick: clearBg } : null,
    store.featureOn("library")
      ? { label: "Garder dans la bibliothèque", onClick: saveToLibrary }
      : null,
  ].filter(Boolean);
  openContextMenu(e, items);
}

function openOverlayMenu(e, id) {
  selectedOverlayId = id;
  const o = selectedItem(ev());
  const items = [];
  if (o && (o.type === "text" || o.type === "emoji")) {
    items.push({ kind: "label", label: "Police et couleur" });
    if (o.type === "text") items.push({ kind: "node", node: overlayFontBox(o) });
    items.push({ kind: "node", node: overlayColorBox(o) });
    items.push({ sep: true });
  }
  items.push(
    { label: "Avancer (devant)", onClick: () => moveLayer(id, 1) },
    { label: "Reculer (derrière)", onClick: () => moveLayer(id, -1) },
    { label: "Dupliquer", onClick: () => duplicateOverlay(id) },
  );
  if (o && !o.stamp && o.type !== "bg" && o.type !== "image") {
    items.push({ label: "Mettre sur toutes les images", onClick: makeRecurring });
  }
  items.push({ sep: true });
  items.push({ label: "Supprimer", danger: true, onClick: () => removeOverlay(id) });
  openContextMenu(e, items);
}

const TEXT_COLORS = [
  "#f4efe4", "#ffffff", "#111111", "#c8894a", "#e8c36a",
  "#f0b4aa", "#8ec8b8", "#7eb6e0", "#c9a0dc", "#ff6b4a",
];

function overlayFontBox(o) {
  return h("label", { class: "ctx-field" },
    h("span", {}, "Police"),
    fontSelect(o.font || "display", (v) => patchSelected({ font: v })),
  );
}

function overlayColorBox(o) {
  const current = toHex(o.color || "#f4efe4");
  const picker = h("input", {
    type: "color",
    value: current,
    onPointerdown: (e) => {
      e.stopPropagation();
      const menu = e.target.closest(".ctx-menu");
      if (menu) menu.dataset.hold = "1";
    },
    onInput: (e) => patchSelected({ color: e.target.value }),
    onChange: (e) => {
      patchSelected({ color: e.target.value });
      const menu = e.target.closest(".ctx-menu");
      if (menu) menu.dataset.hold = "";
    },
    onBlur: (e) => {
      const menu = e.target.closest(".ctx-menu");
      if (menu) menu.dataset.hold = "";
    },
  });
  const swatches = h("div", { class: "ctx-swatches" });
  for (const c of TEXT_COLORS) {
    swatches.append(h("button", {
      type: "button",
      class: `ctx-swatch${c.toLowerCase() === current.toLowerCase() ? " is-on" : ""}`,
      title: c,
      style: { background: c },
      onClick: (ev) => {
        ev.stopPropagation();
        picker.value = c;
        patchSelected({ color: c });
        for (const b of swatches.querySelectorAll(".ctx-swatch")) b.classList.toggle("is-on", b.title.toLowerCase() === c.toLowerCase());
      },
    }));
  }
  return h("div", { class: "ctx-field" },
    h("span", {}, "Couleur"),
    picker,
    swatches,
  );
}

function inspectColorSwatches(selected) {
  const current = toHex(selected.color || "#f4efe4");
  const row = h("div", { class: "ctx-swatches inspect-swatches" });
  for (const c of TEXT_COLORS) {
    row.append(h("button", {
      type: "button",
      class: `ctx-swatch${c.toLowerCase() === current.toLowerCase() ? " is-on" : ""}`,
      title: c,
      style: { background: c },
      onClick: () => {
        patchSelected({ color: c });
        paintInspect();
      },
    }));
  }
  return row;
}

function duplicateOverlay(id) {
  if (isStamp(id)) {
    const src = stamps().find((s) => s.id === id);
    if (!src) return;
    addStamp(src.type, {
      ...src,
      id: uid("st"),
      x: clamp((src.x ?? 50) + 4, 0, 100),
      y: clamp((src.y ?? 50) + 4, 0, 100),
      z: nextZ(),
    });
    return;
  }
  const cur = ev();
  const src = (cur?.overlays || []).find((o) => o.id === id);
  if (!src) return;
  addOverlay(src.type, {
    ...src,
    id: uid("ov"),
    x: clamp((src.x ?? 50) + 4, 0, 100),
    y: clamp((src.y ?? 50) + 4, 0, 100),
    z: nextZ(),
  });
}

function paintInspect() {
  clearFlyHost("inspect");
  const box = els.inspect;
  if (!box) return;
  const event = withVenue(previewEvent(), store.get().agenda);
  if (!event) return;
  const selected = selectedItem(event);
  clear(box);
  if (!store.featureOn("overlays")) {
    box.append(h("p", { class: "muted" }, "Fonction « éléments plaçables » désactivée."));
    return;
  }
  if (previewPlay) {
    box.append(h("p", { class: "label row" }, "Aperçu", infoDot("Seulement ce qui passe à l'écran.")));
  }
  if (selected?.type === "bg") {
    const bg = resolveBg(event);
    box.append(
      h("p", { class: "label" }, isVideoMime(bg?.mime) ? "Vidéo de fond" : "Image de fond"),
      slider("Transparence", Math.round((event.imageOpacity ?? 1) * 100), 0, 100, (v) => patch({ imageOpacity: v / 100 }), "%"),
      h("div", { class: "row wrap" },
        h("button", { type: "button", class: "chip", tip: "Remplacer par une photo.", onClick: () => els.imgFile?.click() }, "Changer l'image"),
        h("button", { type: "button", class: "chip", tip: "Remplacer par une vidéo.", onClick: () => els.vidFile?.click() }, "Changer la vidéo"),
        h("button", { type: "button", class: "btn danger", tip: "Retirer l'image de ce jour.", onClick: clearBg }, "Retirer l'image"),
      ),
    );
  } else if (selected) {
    box.append(h("p", { class: "label row" },
      selected.stamp ? "Style · "
        : "",
      selected.type === "emoji" ? "Emoji"
        : selected.type === "image"
          ? (isVideoMime(selected.imageMime) ? "Vidéo" : isGifMime(selected.imageMime) ? "GIF" : "Image")
          : selected.bind ? bindLabel(selected.bind)
            : "Texte",
      infoDot("Glisser pour déplacer. Poignées, − + ou flèches pour la taille. ✕ pour supprimer.")));
    if (selected.type !== "image") {
      if (selected.bind) {
        box.append(
          h("p", { class: "muted" }, overlayText(selected, event) || "—"),
          h("button", { type: "button", class: "btn ghost", onClick: () => patchSelected( { bind: null, text: overlayText(selected, event) }) }, "Texte libre"),
        );
      } else {
        box.append(h("input", {
          type: "text",
          value: selected.text || "",
          placeholder: selected.type === "emoji" ? "Emoji" : "Texte",
          onInput: (e) => {
            const val = e.target.value;
            if (selected.type === "emoji" && !val.trim()) {
              removeOverlay(selected.id);
              return;
            }
            patchSelected( { text: val });
          },
        }));
      }
    }
    box.append(h("div", { class: "row wrap" },
      h("button", { type: "button", class: "btn ghost", tip: "Réduire.", onClick: () => nudgeSize(-1) }, "Taille −"),
      h("button", { type: "button", class: "btn ghost", tip: "Agrandir.", onClick: () => nudgeSize(1) }, "Taille +"),
      h("button", { type: "button", class: "btn ghost", tip: "Copier cet élément à côté.", onClick: () => duplicateOverlay(selected.id) }, "Dupliquer"),
      h("button", { type: "button", class: "btn danger", tip: "Retirer cet élément de l'image.", onClick: () => removeOverlay(selected.id) }, "Supprimer"),
    ));
    if (selected.type === "image") {
      if (!selected.stamp) {
        box.append(h("button", {
          type: "button",
          class: "btn ghost",
          tip: "En fait le fond du jour : recadrage, étirement, Afficher.",
          onClick: () => promoteOverlayToBg(selected),
        }, "Image du jour"));
      }
      box.append(slider("Taille", selected.size || 36, 8, 90, (v) => patchSelected( { size: v }), "%"));
      if (isVideoMime(selected.imageMime)) {
        box.append(clipBox(selected, (partial) => {
          patchSelected(partial);
          if (partial.mediaDur) paintInspect();
        }));
      }
    } else {
      box.append(slider("Taille", selected.size || 36, 12, 140, (v) => patchSelected( { size: v }), "px"));
    }
    if (selected.type === "text") {
      box.append(field("Police", fontSelect(selected.font || "display", (v) => patchSelected( { font: v }))));
      box.append(h("div", { class: "row wrap" },
        h("button", {
          type: "button",
          class: `chip ${Number(selected.weight) === 400 ? "is-on" : ""}`,
          onClick: () => { patchSelected({ weight: 400 }); paintInspect(); },
        }, "Normal"),
        h("button", {
          type: "button",
          class: `chip ${Number(selected.weight) !== 400 ? "is-on" : ""}`,
          onClick: () => { patchSelected({ weight: 700 }); paintInspect(); },
        }, "Gras"),
      ));
      box.append(h("p", { class: "label" }, "Alignement"));
      box.append(h("div", { class: "row wrap" },
        ...["left", "center", "right"].map((a) => h("button", {
          type: "button",
          class: `chip ${(selected.align || "center") === a ? "is-on" : ""}`,
          tip: a === "left" ? "Texte à gauche." : a === "right" ? "Texte à droite." : "Texte centré.",
          onClick: () => { patchSelected({ align: a }); paintInspect(); },
        }, a === "left" ? "Gauche" : a === "right" ? "Droite" : "Centre")),
      ));
      box.append(field("Couleur", h("input", {
        type: "color",
        value: toHex(selected.color || "#f4efe4"),
        onInput: (e) => patchSelected({ color: e.target.value }),
      })));
      box.append(inspectColorSwatches(selected));
      box.append(h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: selected.shadow !== false ? true : undefined,
          onChange: (e) => patchSelected({ shadow: e.target.checked }),
        }),
        "Ombre portée",
      ));
    }
    box.append(slider("Rotation", selected.rotation || 0, -45, 45, (v) => patchSelected( { rotation: v }), "°"));
    box.append(slider("Transparence", Math.round((selected.opacity ?? 1) * 100), 0, 100, (v) => patchSelected( { opacity: v / 100 }), "%"));
    box.append(placePad());
    if (!(selected.stamp && selected.type === "image")) {
      box.append(field("Animation", selectFx(
        [{ id: "", label: "Défaut" }, ...OVERLAY_FX],
        selected.fx == null ? "" : selected.fx,
        (v) => patchSelected({ fx: v === "" ? null : v }),
      )));
      box.append(slider("Vitesse de l'animation", fxSpeedOf(selected.fxSpeed), 1, 100, (v) => patchSelected({ fxSpeed: v })));
    }
    if (selected.bind === "date" || selected.bind === "datetime") {
      box.append(field("Format de date", selectFx([
        { id: "short", label: "23/11/2026" },
        { id: "full", label: "lundi 23 novembre 2026" },
        { id: "weekday", label: "lundi" },
      ], dateFormatValue(selected.dateFormat), (v) => patchSelected({ dateFormat: v }))));
    }
    box.append(h("label", { class: "check" },
      h("input", {
        type: "checkbox",
        checked: selected.inPlayback !== false ? true : undefined,
        onChange: (e) => patchSelected({ inPlayback: e.target.checked }),
      }),
      "Voir à l'écran",
    ));
    if (!selected.stamp && selected.type !== "image") {
      box.append(h("button", { type: "button", class: "btn ghost", onClick: makeRecurring }, "Mettre sur toutes les images"));
    }
    box.append(h("button", { type: "button", class: "btn danger", onClick: () => removeOverlay(selected.id) }, selected.stamp ? "Retirer partout" : "Supprimer"));
  }
  const rows = layersOf(event);
  paintPersoNav();
  if (!rows.length) return;
  const btn = h("button", {
    type: "button",
    class: `fold-toggle${layersOpen ? " is-open" : ""}`,
    onClick: () => {
      layersOpen = !layersOpen;
      paintInspect();
    },
  }, layersOpen ? "Moins de calques" : `${rows.length} calques`);
  box.append(btn);
  if (!layersOpen) return;
  const list = h("ul", { class: `ov-list${rows.length > 6 ? " is-dense" : ""}` });
  rows.forEach((row, i) => {
    const n = `N${i + 1}`;
    const on = selectedOverlayId === row.key || (row.key === "__bg__" && selectedOverlayId === "__bg__");
    list.append(
      h("li", { class: on ? "is-on" : "" },
        h("span", { class: "ov-n", title: "Ordre d'affichage" }, n),
        h("button", {
          type: "button",
          class: "link",
          onClick: () => {
            selectedOverlayId = row.key;
            paintSlide();
            paintInspect();
          },
        }, `${row.type === "emoji" ? (row.o?.text || "☺") : row.type === "image" ? "🖼" : row.type === "bg" ? "▣" : "Aa"}  ${row.label}`),
        h("button", { type: "button", class: "icon-btn", tip: "Derrière", onClick: () => moveLayer(row.key, -1) }, "↑"),
        h("button", { type: "button", class: "icon-btn", tip: "Devant", onClick: () => moveLayer(row.key, 1) }, "↓"),
        h("button", { type: "button", class: "icon-btn", tip: "Supprimer", onClick: () => removeOverlay(row.key) }, "✕"),
      ),
    );
  });
  box.append(list);
  requestAnimationFrame(() => placeFlyout(list, { anchor: btn, prefer: "below", host: "inspect" }));
}

function bindLabel(bind) {
  return { title: "titre", date: "date", time: "heure", datetime: "date et heure", venue: "lieu", clock: "maintenant" }[bind] || bind;
}

function fontSelect(value, onChange) {
  return flySelect(FONTS, value, onChange);
}

function toggleEmoji(anchor) {
  if (els.emojiPop?.isConnected) {
    els.emojiPop.remove();
    els.emojiPop = null;
    return;
  }
  const box = h("div", {
    class: "emoji-pop is-portal",
    onPointerdown: (e) => e.stopPropagation(),
  });
  for (const e of EMOJIS) {
    box.append(h("button", { type: "button", onClick: () => { addOverlay("emoji", { text: e }); box.remove(); els.emojiPop = null; } }, e));
  }
  els.emojiPop = box;
  placeFlyout(box, { anchor: anchor || els.addRow, prefer: "below", host: "editor" });
}

function slider(label, value, min, max, onChange, unit = "", step = 1) {
  const shown = Number.isInteger(step) ? value : Number(value).toFixed(1);
  const val = h("span", { class: "slider-val" }, `${shown}${unit}`);
  return h("label", { class: "slider" },
    h("span", {}, label),
    h("input", {
      type: "range", min, max, step: String(step), value,
      onInput: (e) => {
        const v = Number(e.target.value);
        val.textContent = `${step < 1 ? v.toFixed(1) : v}${unit}`;
        onChange(v);
      },
    }),
    val,
  );
}

function clipBox(src, onChange) {
  const fileDur = Number(src.mediaDur) || 0;
  const start = Math.max(0, Number(src.clipStart) || 0);
  let len = Number(src.clipDur);
  if (!Number.isFinite(len) || len <= 0) len = Math.min(VIDEO_CLIP_MAX, fileDur || VIDEO_CLIP_MAX);
  len = Math.min(VIDEO_CLIP_MAX, Math.max(0.5, len));
  const startMax = fileDur ? Math.max(0, fileDur - 0.5) : 120;
  const durMax = fileDur ? Math.min(VIDEO_CLIP_MAX, Math.max(0.5, fileDur - start)) : VIDEO_CLIP_MAX;
  const end = Math.min(start + len, fileDur || start + len);
  const box = h("div", { class: "clip-box" },
    h("p", { class: "label row" }, "Rognage", infoDot(`${VIDEO_CLIP_MAX} s maximum. Début + durée du morceau lu en boucle.`)),
    slider("Début", start, 0, startMax, (v) => {
      const nextLen = Math.min(len, VIDEO_CLIP_MAX, Math.max(0.5, (fileDur || VIDEO_CLIP_MAX) - v));
      onChange({ clipStart: v, clipDur: nextLen });
    }, " s", 0.1),
    slider("Durée", Math.min(len, durMax), 0.5, VIDEO_CLIP_MAX, (v) => onChange({ clipDur: v }), " s", 0.1),
    h("p", { class: "muted" }, fileDur
      ? `${start.toFixed(1)} → ${end.toFixed(1)} s  ·  fichier ${fileDur.toFixed(1)} s  ·  max ${VIDEO_CLIP_MAX} s`
      : "Lecture de la durée…"),
  );
  const mediaId = src.videoId || src.imageId;
  if (!fileDur && mediaId) {
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.src = api.imageUrl(mediaId);
    probe.onloadedmetadata = () => {
      const d = probe.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      onChange({
        mediaDur: d,
        clipStart: Math.min(start, Math.max(0, d - 0.5)),
        clipDur: Math.min(len, VIDEO_CLIP_MAX, d),
      });
    };
  }
  return box;
}

function field(label, input, extraClass = "") {
  return h("label", { class: `field ${extraClass}`.trim() }, h("span", {}, label), input);
}

function selectFx(list, value, onChange) {
  return flySelect(list, value, onChange);
}

function toHex(c) {
  if (!c) return "#f4efe4";
  if (c.startsWith("#") && c.length === 7) return c;
  return "#f4efe4";
}

function paintFit() {
  const event = ev();
  if (!event || !els.fit) return;
  const t = event.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 };
  for (const btn of els.fit.querySelectorAll("[data-fit]")) {
    btn.classList.toggle("is-on", event.imageFit === btn.dataset.fit);
  }
  clear(els.sliders);
  if (event.imageFit === "custom" || event.imageFit === "contain") {
    els.sliders.append(
      slider("Position X", t.x ?? 50, 0, 100, (v) => patch({ imageTransform: { ...t, x: v } })),
      slider("Position Y", t.y ?? 50, 0, 100, (v) => patch({ imageTransform: { ...t, y: v } })),
    );
  }
  if (event.imageFit === "custom") {
    els.sliders.append(
      slider("Largeur", Math.round((t.scaleX ?? 1) * 100), 15, 300, (v) => patch({ imageTransform: { ...t, scaleX: v / 100 } }), "%"),
      slider("Hauteur", Math.round((t.scaleY ?? 1) * 100), 15, 300, (v) => patch({ imageTransform: { ...t, scaleY: v / 100 } }), "%"),
    );
    els.sliders.append(h("p", { class: "label row" }, "Manuel", infoDot("Glisser pour déplacer, poignées ou molette pour réduire.")));
  }
  els.sliders.append(
    slider("Transparence image", Math.round((event.imageOpacity ?? 1) * 100), 0, 100, (v) => patch({ imageOpacity: v / 100 }), "%"),
  );
  paintMediaPick();
  paintClip();
}

function paintMediaPick() {
  const box = els.showMedia;
  if (!box) return;
  clear(box);
  const event = ev();
  if (!event) return;
  const hasImg = !!event.imageId;
  const hasVid = !!event.videoId;
  if (!(hasImg && hasVid)) return;
  const shown = resolveBg(event);
  const showingVid = isVideoMime(shown?.mime);
  const chips = h("div", { class: "chips" });
  if (hasImg) {
    chips.append(h("button", {
      type: "button",
      class: `chip${hasImg && !showingVid ? " is-on" : ""}`,
      tip: "Montrer seulement la photo.",
      onClick: () => { patch({ showMedia: "image" }); paintFit(); },
    }, "Image"));
  }
  if (hasVid) {
    chips.append(h("button", {
      type: "button",
      class: `chip${showingVid ? " is-on" : ""}`,
      tip: "Montrer seulement la vidéo.",
      onClick: () => { patch({ showMedia: "video" }); paintFit(); },
    }, "Vidéo"));
  }
  box.append(
    h("p", { class: "label row" }, "Afficher", infoDot("Choisissez l'image ou la vidéo. Cochez Déjà le texte si le média contient déjà titres et dates.")),
    chips,
  );
}

function paintClip() {
  if (!els.clipSlot) return;
  clear(els.clipSlot);
  const event = ev();
  if (!event?.videoId) return;
  els.clipSlot.append(clipBox(event, (partial) => {
    patch(partial);
    if (partial.mediaDur) paintClip();
  }));
}

function saveToLibrary() {
  const event = ev();
  if (!event) return;
  store.upsertLibrary(eventToLibraryItem(event));
  toast("Sauvegardé dans la bibliothèque");
}

function saveLayout() {
  const event = ev();
  if (!event) return;
  store.upsertLibrary(eventToLayoutItem(event));
  toast("Mise en page enregistrée (positions, polices, format)");
}

function applyLayout(layout) {
  const cur = ev();
  if (!cur || !layout) return;
  const overlays = (layout.overlays || []).map((o) => ({ ...o, id: uid("ov") }));
  patch({ overlays });
  toast("Mise en page appliquée — glissez pour ajuster");
}

function layoutPicker() {
  const layouts = (store.get().library || []).filter((x) => x.kind === "layout");
  if (!layouts.length) return null;
  const btn = flySelect(
    [{ id: "", label: "Appliquer une mise en page…" }, ...layouts.map((l) => ({ id: l.id, label: l.name }))],
    "",
    (id) => {
      const item = layouts.find((x) => x.id === id);
      if (item) applyLayout(item);
    },
  );
  btn.classList.add("layout-pick");
  return btn;
}

function removeEvent() {
  if (currentLibraryId) {
    if (!confirm("Retirer ce modèle ?")) return;
    store.removeLibrary(currentLibraryId);
    toast("Modèle retiré");
    navigate("library");
    return;
  }
  if (!currentId) return;
  if (!confirm("Supprimer cet événement ?")) return;
  store.removeEvent(currentId);
  toast("Événement supprimé");
  navigate("agenda");
}

function refreshStyleCol() {
  if (!els.styleCol) return;
  const day = ev();
  paintStyleCol(els.styleCol, {
    selectedId: selectedOverlayId,
    onSelect: (id) => {
      selectedOverlayId = id || null;
      paintSlide();
      if (ev() || currentLibraryId) paintInspect();
      refreshStyleCol();
    },
    onApplyLayout: day ? applyAutoLayout : null,
    layerRow: (day && !currentLibraryId) ? els.layerRow : null,
    addRow: (day || currentLibraryId) ? els.addRow : null,
    inspect: (day || currentLibraryId) ? els.inspect : null,
    layoutPicker: day ? layoutPicker() : null,
  });
}

function selectEvent(id) {
  currentId = id || null;
  currentLibraryId = null;
  selectedOverlayId = null;
  if (stageEl) build(stageEl);
}

function createDay() {
  const draft = { ...blankEvent(toISODate(new Date())), id: uid("ev") };
  store.upsertEvent(draft);
  currentId = draft.id;
  currentLibraryId = null;
  selectedOverlayId = null;
  if (stageEl) build(stageEl);
}

function eventPicker() {
  if (currentLibraryId) return null;
  const events = store.events().slice().sort(compareEvents);
  const sel = flySelect(
    [{ id: "", label: "Modèle commun (toutes les images)" }, ...events.map((e) => ({ id: e.id, label: `${e.date} · ${e.title || "Sans titre"}` }))],
    currentId || "",
    (id) => selectEvent(id || null),
  );
  return h("section", { class: "panel is-tight" },
    h("h3", { class: "row" }, "Agenda", infoDot("Choisissez un jour pour régler titre, image, textes. Le modèle commun change toutes les images.")),
    sel,
    h("button", { type: "button", class: "btn ghost", onClick: createDay }, "Nouveau jour"),
  );
}

function build(stage) {
  stageEl = stage;
  const event = ev();
  if (event) {
    const emptyEmojis = (event.overlays || []).filter((o) => o.type === "emoji" && !String(o.text || "").trim());
    if (emptyEmojis.length) {
      patch({
        overlays: event.overlays.filter((o) => !(o.type === "emoji" && !String(o.text || "").trim())),
      });
    }
  }
  if (!previewEvent()) {
    stage.replaceChildren(h("p", { class: "muted" }, "Événement introuvable."));
    return;
  }
  addFoldOpen = false;
  els.slide = h("div", { class: "slide-frame", tabindex: "0" });
  els.inspect = h("div", { id: "perso-inspect", class: "overlay-inspect" });
  els.fit = h("div", { class: "chips" });
  els.sliders = h("div", { class: "sliders" });
  els.clipSlot = h("div", { class: "clip-slot" });
  els.showMedia = h("div", { class: "show-media" });
  els.imgFile = h("input", {
    type: "file", accept: "image/*,image/gif", hidden: true,
    onChange: (e) => {
      const f = e.target.files?.[0];
      if (f) onImageFile(f);
      e.target.value = "";
    },
  });
  els.vidFile = h("input", {
    type: "file", accept: "video/mp4,video/webm,video/quicktime", hidden: true,
    onChange: (e) => {
      const f = e.target.files?.[0];
      if (f) onImageFile(f);
      e.target.value = "";
    },
  });
  els.ovFile = h("input", {
    type: "file", accept: "image/*,image/gif,video/mp4,video/webm,video/quicktime", hidden: true,
    onChange: (e) => {
      const f = e.target.files?.[0];
      if (f) onImageFile(f, { overlay: true });
      e.target.value = "";
    },
  });
  els.stampFile = h("input", {
    type: "file", accept: "image/*,image/gif,video/mp4,video/webm,video/quicktime", hidden: true,
    onChange: async (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try {
        const rec = await uploadFile(f);
        const t = f.type || "";
        addStamp("image", {
          imageId: rec.id,
          imageMime: rec.mime,
          size: 22,
          clipStart: t.startsWith("video/") ? 0 : undefined,
          clipDur: t.startsWith("video/") ? VIDEO_CLIP_MAX : undefined,
        });
      } catch (err) {
        toast(err.message || "Import impossible", "err");
      }
    },
  });
  const labels = { cover: "Recadrer", contain: "Entier", fill: "Étirer", custom: "Manuel" };
  for (const fit of ["cover", "contain", "fill", "custom"]) {
    els.fit.append(h("button", {
      type: "button",
      class: "chip",
      dataset: { fit },
      tip: ({
        cover: "Recadre l'image pour remplir tout le cadre 16:9.",
        contain: "Montre l'image entière, avec des bords si besoin.",
        fill: "Étire l'image sur tout le cadre.",
        custom: "Déplacez et redimensionnez l'image à la souris.",
      })[fit],
      onClick: () => {
        const cur = ev();
        const next = { imageFit: fit };
        if (fit === "custom" && cur.imageFit !== "custom") {
          next.imageTransform = { scaleX: 1, scaleY: 1, x: 50, y: 50 };
        }
        patch(next);
        paintFit();
      },
    }, labels[fit]));
  }

  const day = event || previewEvent();
  const titleInput = h("input", { type: "text", value: day.title || "", onInput: (e) => {
    patch({ title: e.target.value });
    if (els.sub) {
      els.sub.textContent = currentLibraryId
        ? "Modèle"
        : `${e.target.value || "Événement"} · ${formatDayLong(parseISODate(ev()?.date || day.date))}`;
    }
  } });
  const dateInput = h("input", { type: "date", value: day.date, onInput: (e) => patch({ date: e.target.value }) });
  const startInput = h("input", { type: "time", value: day.start || "20:00", onInput: (e) => patch({ start: e.target.value }) });
  const endInput = h("input", {
    type: "time",
    value: day.end || "",
    class: day.end ? "" : "is-ghost",
    onInput: (e) => {
      patch({ end: e.target.value });
      endInput.classList.toggle("is-ghost", !e.target.value);
    },
  });
  const times = h("div", { class: "row", id: "time-row" },
    field("Début", startInput),
    field("Fin (optionnel)", endInput, "is-optional"),
  );
  times.hidden = !!day.allDay;

  els.imgUnder = h("div", { class: "img-under" });
  els.imgSlot = h("div", { class: "img-slot" });
  const imgFxBody = h("div", { class: "fold", hidden: imgFxOpen ? undefined : true },
    field("Animation de l'image", selectFx(SLIDE_FX, day.animation?.fx || "none", (v) => {
      const cur = ev();
      patch({ animation: { ...(cur.animation || {}), fx: v } });
    })),
    slider("Vitesse de l'animation", fxSpeedOf(day.animation?.fxSpeed), 1, 100, (v) => {
      const cur = ev();
      patch({ animation: { ...(cur.animation || {}), fxSpeed: v } });
    }),
  );
  const imgFxBtn = h("button", {
    type: "button",
    class: `fold-toggle${imgFxOpen ? " is-open" : ""}`,
    tip: "Effet visuel de l'image (clignote, zoom…). Le détail se règle aussi dans la Timeline.",
    onClick: () => {
      imgFxOpen = !imgFxOpen;
      imgFxBtn.classList.toggle("is-open", imgFxOpen);
      if (imgFxOpen) {
        imgFxBody.hidden = false;
        placeFlyout(imgFxBody, { anchor: imgFxBtn, prefer: "below", host: "editor" });
      } else {
        imgFxBody.hidden = true;
        imgFxBody.classList.remove("is-flyout");
        imgFxBtn.after(imgFxBody);
      }
    },
  }, "Animation de l'image");
  els.imgTools = h("section", { id: "perso-image", class: "panel img-tools is-tight" },
    h("h3", {}, "Image du jour"),
    h("div", { class: "row wrap" },
      h("button", { type: "button", class: "chip", tip: "Photo ou GIF. La vidéo reste à côté.", onClick: () => els.imgFile.click() }, "Image"),
      h("button", { type: "button", class: "chip", tip: "Vidéo, 12 s max. L'image reste à côté.", onClick: () => els.vidFile.click() }, "Vidéo"),
      h("button", {
        type: "button",
        class: "chip danger",
        tip: "Enlever la photo et la vidéo de ce jour.",
        onClick: clearBg,
      }, "Retirer l'image"),
    ),
    els.showMedia,
    h("label", { class: "check" },
      h("input", {
        type: "checkbox",
        checked: day.imageHasInfo ? true : undefined,
        onChange: (e) => patch({ imageHasInfo: e.target.checked, hideTexts: e.target.checked }),
      }),
      "Texte déjà sur l'image",
      infoDot("Rien d'autre n'est écrit par-dessus. Pour importer ce type d'image : + du jour → Image avec texte."),
    ),
    h("p", { class: "label" }, "Étirement"),
    els.fit,
    els.sliders,
    els.clipSlot,
    imgFxBtn,
    imgFxBody,
  );

  els.previewBtn = h("button", {
    type: "button",
    class: "btn ghost",
    tip: "Ce qui passera à l'écran.",
    onClick: () => {
      previewPlay = !previewPlay;
      if (els.previewBtn) els.previewBtn.textContent = previewPlay ? "Quitter l'aperçu" : "Aperçu";
      paintSlide();
      paintInspect();
    },
  }, "Aperçu");
  els.persoNav = buildPersoNav();
  const quickBtn = (label, tip, onClick, extra = "") => h("button", {
    type: "button",
    class: "quick-btn" + extra,
    tip,
    onClick,
  }, label);
  els.quickAdd = h("div", { class: "quick-add", role: "toolbar", "aria-label": "Ajouter rapidement" },
    h("span", { class: "quick-label" }, "Ajouter"),
    quickBtn("Image", "Photo ou GIF en fond de la diapo.", () => els.imgFile?.click()),
    quickBtn("Vidéo", "Vidéo en fond, 12 s max.", () => els.vidFile?.click()),
    quickBtn("+ Texte", "Écrire un texte sur l'image.", () => addOverlay("text")),
    quickBtn("+ Emoji", "Ajouter un emoji.", (e) => toggleEmoji(e.currentTarget)),
    quickBtn("+ Média", "Petite image, GIF ou vidéo posée sur la diapo.", () => els.ovFile?.click()),
    quickBtn("Titre", "Afficher ou placer le titre sur l'image.", () => jumpPerso("title")),
    quickBtn("Date", "Afficher ou placer la date sur l'image.", () => jumpPerso("date")),
    quickBtn("Heure", "Afficher ou placer l'heure sur l'image.", () => jumpPerso("time")),
  );
  els.preview = h("div", { class: "editor-preview" },
    els.slide,
    event || currentLibraryId ? els.quickAdd : null,
    els.persoNav,
    h("div", { class: "row wrap" },
      els.previewBtn,
      infoDot("Double-clic sur un texte pour l'écrire. Glisser, poignées, flèches, − + ✕."),
    ),
    els.imgUnder,
  );

  const dayExtra = h("div", { class: "fold", hidden: dayExtraOpen ? undefined : true },
    field("Lieu", h("input", {
      type: "text",
      value: day.venue || "",
      placeholder: store.get().agenda?.venue || "Lieu",
      onInput: (e) => patch({ venue: e.target.value }),
    })),
    h("label", { class: "check", tip: "Si décoché, cet événement ne passe pas dans la boucle écran." },
      h("input", {
        type: "checkbox",
        checked: day.includeInPlayback !== false ? true : undefined,
        onChange: (e) => patch({ includeInPlayback: e.target.checked }),
      }),
      "À l'écran",
    ),

    h("label", { class: "field" },
      h("span", { class: "row" }, "Fréquence", infoDot("Souvent = la diapo revient deux fois dans la boucle.")),
      selectFx(IMPORTANCE.map((x) => ({ id: String(x.id), label: x.label })), String(day.importance || 1), (v) => patch({ importance: Number(v) })),
    ),
    h("label", { class: "check" },
      h("input", {
        type: "checkbox",
        checked: day.isCurrent ? true : undefined,
        onChange: (e) => patch({ isCurrent: e.target.checked }),
      }),
      "Événement actuel",
      infoDot("Bandeau à l'écran, plus long. Détail : Timeline."),
    ),
    h("div", { class: "row wrap" },
      store.featureOn("playlist")
        ? h("button", { type: "button", class: "btn ghost", tip: "Cochez ce qui passe à l'écran.", onClick: () => navigate("playlist") }, "Diaporama")
        : null,
      store.featureOn("timeline")
        ? h("button", { type: "button", class: "btn ghost", tip: "Durée, fréquence, effets.", onClick: () => navigate("timeline") }, "Timeline")
        : null,
    ),
    field("Message si actuel", h("input", {
      type: "text",
      value: day.nowMessage || "",
      placeholder: "Vous pouvez rentrer",
      onInput: (e) => patch({ nowMessage: e.target.value }),
    })),
  );
  const dayExtraBtn = h("button", {
    type: "button",
    class: `fold-toggle${dayExtraOpen ? " is-open" : ""}`,
    onClick: () => {
      dayExtraOpen = !dayExtraOpen;
      dayExtraBtn.classList.toggle("is-open", dayExtraOpen);
      if (dayExtraOpen) {
        dayExtra.hidden = false;
        placeFlyout(dayExtra, { anchor: dayExtraBtn, prefer: "below", host: "editor" });
      } else {
        dayExtra.hidden = true;
        dayExtra.classList.remove("is-flyout");
        dayExtraBtn.after(dayExtra);
      }
    },
  }, dayExtraOpen ? "Moins" : "Plus");
  els.styleCol = h("div", { id: "style-col", class: "style-col" });
  els.layerRow = h("div", { class: "row wrap mix-layers" },
    h("button", {
      type: "button",
      id: "btn-text-auto",
      class: `btn${autoTextsOn(day) ? " is-on" : " ghost"}`,
      tip: "Titre, date, heure et logo du modèle. Coupe les textes posés à la main.",
      onClick: () => toggleTextLayer("auto"),
    }, "Texte auto"),
    h("button", {
      type: "button",
      id: "btn-text-manual",
      class: `btn${manualTextsOn(day) ? " is-on" : " ghost"}`,
      tip: "Textes que vous posez sur l'image. Coupe le modèle automatique.",
      onClick: () => toggleTextLayer("manual"),
    }, "Texte manuel"),
    h("button", {
      type: "button",
      id: "btn-text-hour",
      class: `btn${timeOn(day) ? " is-on" : " ghost"}`,
      tip: "Heure de cette soirée (20:00) sur l'image.",
      onClick: toggleHour,
    }, "Heure"),
  );
  els.addRow = h("div", { class: "row wrap mix-add" },
    h("button", { type: "button", class: "btn ghost", tip: "Écrire sur l'image.", onClick: () => addOverlay("text") }, "+ Texte"),
    h("button", { type: "button", class: "btn ghost", tip: "Petite image, GIF ou vidéo.", onClick: () => els.ovFile?.click() }, "+ Image"),
    h("button", { type: "button", class: "btn ghost", tip: "Ajouter un emoji.", onClick: (e) => toggleEmoji(e.currentTarget) }, "+ Emoji"),
  );
  const dayPanel = event || currentLibraryId
    ? h("section", { id: "perso-jour", class: "panel is-tight" },
      h("h3", {}, currentLibraryId ? "Le modèle" : "Le jour"),
      h("div", { class: currentLibraryId ? "" : "day-pair" },
        field("Titre", titleInput),
        currentLibraryId ? null : field("Date", dateInput),
      ),
      currentLibraryId ? null : h("label", { class: "check", tip: "Sans heure de début ni de fin." },
        h("input", {
          type: "checkbox",
          checked: day.allDay ? true : undefined,
          onChange: (e) => {
            patch({ allDay: e.target.checked });
            times.hidden = e.target.checked;
          },
        }),
        "Journée entière",
      ),
      currentLibraryId ? null : times,
      currentLibraryId ? null : h("div", { class: "row wrap" },
        dayExtraBtn,
        infoDot("Lieu de ce jour, fréquence, événement actuel."),
      ),
      currentLibraryId ? null : dayExtra,
    )
    : null;
  const actionsPanel = event || currentLibraryId
    ? h("section", { class: "panel is-tight" },
      h("h3", {}, "Actions"),
      h("div", { class: "col" },
        currentLibraryId
          ? h("p", { class: "muted" }, "Les changements sont gardés tout de suite.")
          : store.featureOn("library")
            ? h("button", { type: "button", class: "btn primary", tip: "Garde l'image et les textes pour les réutiliser un autre jour.", onClick: saveToLibrary }, "Sauvegarder dans la bibliothèque")
            : null,
        store.featureOn("library")
          ? h("button", { type: "button", class: "btn ghost", tip: "Garde seulement les positions, polices et formats, sans l'image.", onClick: saveLayout }, "Enregistrer la mise en page")
          : null,
        h("button", {
          type: "button",
          class: "btn danger",
          tip: currentLibraryId ? "Retire ce modèle de la bibliothèque." : "Supprime cet événement du planning.",
          onClick: removeEvent,
        }, currentLibraryId ? "Retirer le modèle" : "Supprimer l'événement"),
      ),
    )
    : null;
  const side = h("aside", { class: "editor-side" },
    eventPicker(),
    dayPanel,
    event || currentLibraryId ? els.imgSlot : null,
    els.styleCol,
    actionsPanel,
    els.imgFile,
    els.vidFile,
    els.ovFile,
    els.stampFile,
  );

  const subText = currentLibraryId
    ? "Modèle"
    : event
      ? `${event.title || "Événement"} · ${formatDayLong(parseISODate(event.date))}`
      : "Toutes les images · textes, grilles, lieu";
  els.sub = h("p", { class: "muted" }, subText);

  stage.replaceChildren(
    h("div", { id: "editor-root", class: "view editor-view" },
      h("header", { class: "view-head" },
        h("div", { class: "head-lead" },
          h("button", {
            type: "button",
            class: "btn back",
            tip: currentLibraryId ? "Retour aux modèles." : "Retour au calendrier.",
            onClick: () => navigate(currentLibraryId ? "library" : "agenda"),
          }, currentLibraryId ? "Modèles" : "Agenda"),
          !currentLibraryId && store.featureOn("library")
            ? h("button", { type: "button", class: "btn ghost", onClick: () => navigate("library") }, "Modèles")
            : null,
          h("div", {},
            h("h1", { class: "row" },
              "Style",
              infoDot("Jour, image, textes et grilles au même endroit. Un clic dans l'agenda ouvre cet écran."),
            ),
            els.sub,
          ),
        ),
      ),
      h("div", { class: "editor-grid" }, els.preview, side),
    ),
  );
  bindSlideOnce();
  paintSlide();
  paintFit();
  paintInspect();
  refreshStyleCol();
  if (event) adoptLoneOverlayAsBg(event);
  if (imgFxOpen) {
    imgFxBody.hidden = false;
    requestAnimationFrame(() => placeFlyout(imgFxBody, { anchor: imgFxBtn, prefer: "below", host: "editor" }));
  }
  if (dayExtraOpen) {
    dayExtra.hidden = false;
    requestAnimationFrame(() => placeFlyout(dayExtra, { anchor: dayExtraBtn, prefer: "below", host: "editor" }));
  }
}

export function openEventEditor(event) {
  if (!event?.id) {
    const draft = { ...blankEvent(event?.date), id: uid("ev"), ...event };
    store.upsertEvent(draft);
    navigate(studioNav(), { id: draft.id });
    return;
  }
  if (!store.eventById(event.id)) store.upsertEvent(event);
  navigate(studioNav(), { id: event.id });
}

export function openLibraryEditor(item) {
  if (!item?.id) return;
  navigate(studioNav(), { libraryId: item.id });
}

export function mountStudio(stage, ctx) {
  currentLibraryId = ctx?.payload?.libraryId || null;
  currentId = ctx?.payload?.id || null;
  selectedOverlayId = null;
  persoFocus = null;
  dragging = false;
  editingText = false;
  addFoldOpen = false;
  layersOpen = false;
  previewPlay = false;
  build(stage);
  clearInterval(clockTimer);
  clockTimer = setInterval(() => tickClockOverlays(els.slide || stage), 1000);
  unsub?.();
  unsub = store.subscribe(() => {
    if (dragging || editingText) return;
    if (!document.getElementById("editor-root")) return;
    paintSlide();
    paintTextLayerBtns();
    const t = document.activeElement?.type;
    const tag = document.activeElement?.tagName;
    if (t === "range" || t === "color" || t === "text" || t === "date" || t === "time" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (document.querySelector(".ctx-menu, .add-fold")) return;
    refreshStyleCol();
    if (ev() || currentLibraryId) paintInspect();
    paintFit();
  });
  const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || editingText) return;
      if (previewPlay) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedOverlayId) {
        e.preventDefault();
        removeOverlay(selectedOverlayId);
        return;
      }
      if ((e.key === "+" || e.key === "=") && selectedOverlayId && selectedOverlayId !== "__bg__") {
        e.preventDefault();
        nudgeSize(1);
        return;
      }
      if ((e.key === "-" || e.key === "_") && selectedOverlayId && selectedOverlayId !== "__bg__") {
        e.preventDefault();
        nudgeSize(-1);
        return;
      }
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
        && selectedOverlayId && selectedOverlayId !== "__bg__") {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        nudgeOverlay(dx, dy);
      }
    };
    window.addEventListener("keydown", onKey);
    feature._onKey = onKey;
}

export function unmountStudio() {
  clearInterval(clockTimer);
  clockTimer = null;
  unsub?.();
  unsub = null;
  addFoldOpen = false;
  removeAddFold();
  clearFlyHost("editor");
  clearFlyHost("inspect");
  document.querySelectorAll(".emoji-pop.on-slide, .emoji-pop.is-portal").forEach((n) => n.remove());
  closeContextMenu();
  if (feature._onKey) window.removeEventListener("keydown", feature._onKey);
  feature._onKey = null;
  if (feature._onFoldDown) document.removeEventListener("pointerdown", feature._onFoldDown, true);
  feature._onFoldDown = null;
  currentLibraryId = null;
  currentId = null;
  stageEl = null;
  els = {};
}

export const feature = {
  id: "editor",
  title: "Éditeur",
  icon: "✎",
  nav: false,
  order: 15,
  mount: mountStudio,
  unmount: unmountStudio,
};
