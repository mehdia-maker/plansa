/** Rendu d'une diapo (agenda, éditeur, bibliothèque, écran). */
import { api } from "./api.js";
import { h } from "./dom.js";
import { formatDayLong, formatDayNumeric, formatEventWhen, parseISODate } from "./dates.js";
import { fxDurCss, overlayFxOf, overlayFxSpeedOf } from "./fx.js";

export const FONTS = [
  { id: "display", label: "Titre serif", css: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif' },
  { id: "georgia", label: "Georgia", css: "Georgia, serif" },
  { id: "garamond", label: "Garamond", css: 'Garamond, "Times New Roman", serif' },
  { id: "times", label: "Times", css: '"Times New Roman", Times, serif' },
  { id: "ui", label: "Segoe", css: '"Segoe UI", system-ui, sans-serif' },
  { id: "arial", label: "Arial", css: "Arial, Helvetica, sans-serif" },
  { id: "calibri", label: "Calibri", css: "Calibri, Candara, sans-serif" },
  { id: "verdana", label: "Verdana", css: "Verdana, Geneva, sans-serif" },
  { id: "trebuchet", label: "Trebuchet", css: '"Trebuchet MS", sans-serif' },
  { id: "impact", label: "Impact", css: 'Impact, "Arial Black", sans-serif' },
  { id: "black", label: "Arial Black", css: '"Arial Black", Impact, sans-serif' },
  { id: "courier", label: "Courrier", css: '"Courier New", Courier, monospace' },
  { id: "comic", label: "Comic", css: '"Comic Sans MS", "Segoe UI", sans-serif' },
];

export function fontCss(id) {
  return (FONTS.find((f) => f.id === id) || FONTS[0]).css;
}

export function isVideoMime(mime) {
  return String(mime || "").startsWith("video/");
}

export function isGifMime(mime) {
  return String(mime || "").toLowerCase().includes("gif");
}

export const VIDEO_CLIP_MAX = 12;

export function clipRange(src) {
  const start = Math.max(0, Number(src?.clipStart) || 0);
  const cap = Math.max(VIDEO_CLIP_MAX, Number(src?.clipMax) || VIDEO_CLIP_MAX);
  let dur = Number(src?.clipDur);
  if (!Number.isFinite(dur) || dur <= 0) dur = Math.min(cap, VIDEO_CLIP_MAX);
  dur = Math.min(cap, Math.max(0.5, dur));
  return { start, end: start + dur, dur };
}

function attachVideoClip(video, src, playMedia) {
  const { start, end } = clipRange(src);
  video.loop = false;
  const jump = () => {
    const total = video.duration;
    if (!Number.isFinite(total) || total <= 0) return;
    const a = Math.min(start, Math.max(0, total - 0.12));
    const b = Math.min(end, total);
    if (video.currentTime < a - 0.04 || video.currentTime >= b - 0.05) {
      video.currentTime = a;
      if (playMedia) video.play?.().catch(() => {});
    }
  };
  video.addEventListener("loadedmetadata", () => {
    jump();
    if (playMedia) video.play?.().catch(() => {});
  });
  video.addEventListener("timeupdate", jump);
  video.addEventListener("ended", () => {
    const total = video.duration || 0;
    video.currentTime = Math.min(start, Math.max(0, total - 0.12));
    if (playMedia) video.play?.().catch(() => {});
  });
  if (!playMedia) {
    video.addEventListener("loadeddata", () => {
      try { video.currentTime = start || 0.05; } catch { /* ignore */ }
    }, { once: true });
  }
}

export function mediaNode(id, mime, attrs = {}) {
  const { playMedia = true, clipStart, clipDur, clipMax, ...rest } = attrs;
  const src = api.imageUrl(id);
  if (isVideoMime(mime)) {
    const v = h("video", {
      src,
      muted: true,
      playsinline: true,
      draggable: "false",
      preload: playMedia ? "auto" : "metadata",
      autoplay: playMedia ? true : undefined,
      ...rest,
    });
    v.muted = true;
    v.playsInline = true;
    attachVideoClip(v, { clipStart, clipDur, clipMax }, playMedia);
    if (playMedia) v.play?.().catch(() => {});
    return v;
  }
  return h("img", { src, draggable: "false", ...rest });
}

export const INFO_BINDS = ["title", "date", "time", "datetime"];

export function isInfoBind(o) {
  return INFO_BINDS.includes(o?.bind);
}

export function formatBoundDate(event, format) {
  if (!event?.date) return "";
  const d = parseISODate(event.date);
  if (format === "full") return formatDayLong(d);
  if (format === "weekday") return d.toLocaleDateString("fr-FR", { weekday: "long" });
  return formatDayNumeric(d);
}

export function overlayAnchorX(align) {
  if (align === "left") return "0";
  if (align === "right") return "-100%";
  return "-50%";
}

export function formatNowClock() {
  return new Date().toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function overlayText(o, event) {
  if (!o) return "";
  if (o.bind === "title") return event?.title || "";
  if (o.bind === "date") return formatBoundDate(event, o.dateFormat);
  if (o.bind === "time") return formatEventWhen(event);
  if (o.bind === "datetime") {
    const day = formatBoundDate(event, o.dateFormat);
    const when = formatEventWhen(event);
    return [day, when].filter(Boolean).join(" · ");
  }
  if (o.bind === "venue") return event?.venue || "";
  if (o.bind === "clock") return formatNowClock();
  return o.text || "";
}

export function tickClockOverlays(root = document) {
  const text = formatNowClock();
  (root.querySelectorAll?.(".ov[data-bind='clock']") || []).forEach((el) => {
    if (el.querySelector(".ov-edit")) return;
    let tn = null;
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { tn = n; break; }
    }
    if (tn) tn.textContent = text;
    else el.insertBefore(document.createTextNode(text), el.firstChild);
  });
}

export function withVenue(event, agenda) {
  if (!event) return event;
  return { ...event, venue: event.venue || agenda?.venue || "" };
}

export function resolveBg(event) {
  if (!event) return null;
  const mode = event.showMedia || "auto";
  const img = event.imageId ? { id: event.imageId, mime: event.imageMime || "image/jpeg" } : null;
  const vid = event.videoId
    ? { id: event.videoId, mime: event.videoMime || "video/mp4", clipStart: event.clipStart, clipDur: event.clipDur, clipMax: event.clipMax }
    : null;
  if (mode === "image") return img || vid;
  if (mode === "video") return vid || img;
  return vid || img;
}

export function hasBg(event) {
  return !!(event?.imageId || event?.videoId);
}

export function thumbMedia(event) {
  if (event?.imageId) return { id: event.imageId, mime: event.imageMime };
  if (event?.videoId) return { id: event.videoId, mime: event.videoMime };
  return null;
}

export function fillThumb(el, event) {
  const m = thumbMedia(event);
  if (!m || !el) return el;
  if (isVideoMime(m.mime)) {
    const node = mediaNode(m.id, m.mime, { playMedia: false });
    node.classList.add("thumb-media");
    el.prepend(node);
  } else {
    el.style.backgroundImage = `url(${api.imageUrl(m.id)})`;
  }
  return el;
}

export function autoTextsOn(event) {
  return !!event?.autoTexts;
}

export function manualTextsOn(event) {
  return event?.manualTexts !== false;
}

const HUD_BINDS = ["clock", "venue"];

function isHudBind(o) {
  return HUD_BINDS.includes(o?.bind);
}

export function playbackOverlays(event, anim = {}) {
  const hideInfo = !!event?.hideTexts;
  const hidden = new Set(event?.hideBinds || []);
  const isLogo = (o) => o?.type === "image" && (o.stamp || String(o.id || "").startsWith("st_"));
  const keep = (o) => {
    if (o.inPlayback === false) return false;
    if (hideInfo && isInfoBind(o)) return false;
    if (hidden.has(o.id)) return false;
    if (o.bind && hidden.has(o.bind)) return false;
    if (isLogo(o) && hidden.has("logo")) return false;
    return true;
  };
  const auto = autoTextsOn(event) && !event?.imageHasInfo;
  const manual = manualTextsOn(event) && !auto;
  const textsOn = (auto || manual) && !event?.imageHasInfo;
  const own = manual ? (event?.overlays || []).filter(keep) : [];
  const ownBinds = new Set(own.map((o) => o.bind).filter(Boolean));
  const theme = anim?.stamps || [];
  const hud = textsOn
    ? theme.filter(isHudBind).filter(keep).filter((s) => !ownBinds.has(s.bind))
    : [];
  const stamps = auto ? theme.filter((s) => !isHudBind(s)).filter(keep) : [];
  return [...hud, ...stamps, ...own].sort((a, b) => (a.z ?? 1) - (b.z ?? 1));
}

export function applyImageFit(el, event, { isBox = false } = {}) {
  const fit = event.imageFit || "cover";
  const t = event.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 };
  if (fit === "custom") {
    el.style.position = "absolute";
    el.style.left = `${t.x ?? 50}%`;
    el.style.top = `${t.y ?? 50}%`;
    el.style.width = `${(t.scaleX ?? 1) * 100}%`;
    el.style.height = `${(t.scaleY ?? 1) * 100}%`;
    el.style.transform = "translate(-50%, -50%)";
    el.style.maxWidth = "none";
    el.style.maxHeight = "none";
    el.style.inset = "auto";
    if (!isBox) {
      el.style.objectFit = "cover";
      el.style.objectPosition = "center";
    }
    return;
  }
  el.style.position = "absolute";
  el.style.inset = "0";
  el.style.width = "100%";
  el.style.height = "100%";
  el.style.left = "";
  el.style.top = "";
  el.style.maxWidth = "none";
  el.style.transform = "";
  if (fit === "fill") {
    el.style.objectFit = "fill";
  } else {
    el.style.objectFit = fit === "contain" ? "contain" : "cover";
    el.style.objectPosition = `${t.x ?? 50}% ${t.y ?? 50}%`;
  }
}

function overlayNode(o, event, { interactive = false, selectedId, markStamps = false, playMedia = true, anim = null } = {}) {
  const text = overlayText(o, event);
  if (o.type === "emoji" && !text) return null;
  if (o.type === "image" && !o.imageId) return null;
  const opacity = o.opacity == null ? 1 : o.opacity;
  const rot = o.rotation || 0;
  const align = o.type === "image" ? "center" : (o.align || "center");
  const tx = overlayAnchorX(align);
  const fxId = overlayFxOf(o, anim);
  const fx = fxId && fxId !== "none" ? fxId : "";
  const stamp = markStamps && (o.stamp || String(o.id || "").startsWith("st_"));
  const node = h("div", {
    class: `ov ov-${o.type}${selectedId === o.id ? " is-selected" : ""}${fx ? ` ov-fx-${fx}` : ""}${stamp ? " ov-stamp" : ""}`,
    dataset: { id: o.id, bind: o.bind || "" },
    style: {
      left: `${o.x ?? 50}%`,
      top: `${o.y ?? 50}%`,
      color: o.color || "#f4efe4",
      fontFamily: o.type === "text" ? fontCss(o.font) : "",
      fontWeight: o.weight || (o.type === "text" ? 700 : 400),
      textAlign: align,
      transform: `translate(${tx}, -50%) rotate(${rot}deg)`,
      textShadow: o.shadow === false || o.type === "image" ? "none" : "0 2px 18px rgba(0,0,0,.55)",
      opacity: String(opacity),
      zIndex: String(o.z ?? 1),
      "--ov-tx": tx,
      "--ov-rot": `${rot}deg`,
    },
  });
  if (fx) node.style.setProperty("--fx-dur", fxDurCss(fx, overlayFxSpeedOf(o, anim)));
  if (o.type === "image") {
    node.style.width = `${o.size || 36}%`;
    node.style.fontSize = "0";
    node.append(mediaNode(o.imageId, o.imageMime, {
      alt: text || event?.title || "",
      playMedia,
      clipStart: o.clipStart,
      clipDur: o.clipDur,
    }));
  } else {
    const px = o.size || (o.type === "emoji" ? 56 : 36);
    node.style.fontSize = `${px}px`;
    node.style.fontSize = `${(px / 4).toFixed(3)}cqh`;
    if (text) node.append(document.createTextNode(text));
  }
  if (fx === "arrows") {
    node.append(
      h("span", { class: "ov-arrows", "aria-hidden": "true" },
        h("i", { class: "arr arr-l" }, "◀"),
        h("i", { class: "arr arr-r" }, "▶"),
        h("i", { class: "arr arr-t" }, "▲"),
        h("i", { class: "arr arr-b" }, "▼"),
      ),
    );
  }
  if (interactive) node.style.pointerEvents = "auto";
  return node;
}

export function renderOverlays(layer, overlays, opts = {}) {
  layer.replaceChildren();
  const list = (overlays || []).slice().sort((a, b) => (a.z ?? 1) - (b.z ?? 1));
  for (const o of list) {
    const node = overlayNode(o, opts.event, opts);
    if (node) layer.append(node);
  }
}

export function renderSlide(el, event, opts = {}) {
  const { interactive = false, selectedOverlayId, kenBurns = false, nowBadge, manual = false, slideFx = "none", fxSpeed, playback = false, includeStamps = false, anim = null, playMedia = true } = opts;
  el.classList.add("slide");
  el.replaceChildren();
  const media = h("div", { class: "slide-media" });
  if (slideFx && slideFx !== "none") {
    media.classList.add(`fx-${slideFx}`);
    media.style.setProperty("--fx-dur", fxDurCss(slideFx, fxSpeed ?? event?.animation?.fxSpeed));
  }
  media.style.zIndex = String(Math.max(0, Number(event?.imageZ) || 0));
  const bg = resolveBg(event);
  if (bg?.id) {
    const img = mediaNode(bg.id, bg.mime, {
      alt: event.title || "",
      playMedia,
      clipStart: bg.clipStart,
      clipDur: bg.clipDur,
      clipMax: bg.clipMax,
    });
    img.style.opacity = String(event.imageOpacity ?? 1);
    const t = event.imageTransform || { scaleX: 1, scaleY: 1, x: 50, y: 50 };
    const nearlyFill = (t.scaleX ?? 1) >= 0.9 && (t.scaleY ?? 1) >= 0.9;
    const useCustomBox = event.imageFit === "custom" && (manual || !nearlyFill);
    if (useCustomBox) {
      const box = h("div", { class: "slide-bg" });
      applyImageFit(box, event, { isBox: true });
      img.style.width = "100%";
      img.style.height = "100%";
      img.style.objectFit = "cover";
      img.style.objectPosition = "center";
      img.style.maxWidth = "none";
      img.style.display = "block";
      box.append(img);
      if (manual) {
        for (const c of ["nw", "ne", "sw", "se"]) {
          box.append(h("i", { class: `img-handle h-${c}`, dataset: { corner: c } }));
        }
      }
      media.append(box);
    } else {
      const fitEvent = event.imageFit === "custom"
        ? { ...event, imageFit: "cover" }
        : event;
      applyImageFit(img, fitEvent);
      if (kenBurns && slideFx === "none") img.classList.add("kenburns");
      media.append(img);
    }
  } else {
    media.classList.add("is-empty");
    const emptyText = opts.emptyLabel !== undefined ? opts.emptyLabel : (event?.title || "Sans image");
    media.append(h("div", { class: "slide-empty" }, emptyText));
  }
  const layer = h("div", { class: "slide-overlays" });
  let overlays;
  if (playback) overlays = playbackOverlays(event, anim || {});
  else if (includeStamps) {
    if (opts.forceAuto) overlays = anim?.stamps || [];
    else overlays = playbackOverlays(event, anim || {});
  }
  else overlays = manualTextsOn(event) ? event?.overlays : [];
  renderOverlays(layer, overlays, {
    interactive,
    selectedId: selectedOverlayId,
    event,
    markStamps: includeStamps && !playback,
    playMedia,
    anim,
  });
  if (selectedOverlayId && interactive) {
    const selected = (overlays || []).find((o) => o.id === selectedOverlayId);
    if (selected && selected.type !== "bg") {
      const node = layer.querySelector(`[data-id="${selected.id}"]`);
      if (node) {
        for (const c of ["nw", "ne", "sw", "se"]) {
          node.append(h("i", { class: `ov-handle h-${c}`, dataset: { corner: c, id: selected.id } }));
        }
      }
    }
  }
  el.append(media, layer);
  if (nowBadge) {
    el.append(h("div", { class: "now-badge" }, nowBadge));
  }
  return el;
}

export const EMOJIS = [
  "🎵", "🎤", "🎸", "🎧", "🎬", "🎭", "🎉", "🥂", "🍻", "🍷",
  "🍕", "⭐", "🔥", "💃", "🕺", "🌙", "☀️", "🪩", "📸", "🎶",
  "🏆", "❤️", "✨", "🎫", "🗓️", "📍", "⏰", "🆕", "💥", "👑",
];
