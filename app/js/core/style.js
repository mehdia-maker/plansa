/** Modèles de style : textes / logo sur toutes les images, positions. */
import { uid } from "./id.js";

export const BOUND_PLACE = {
  title: { x: 50, y: 84, size: 42, align: "center" },
  date: { x: 6, y: 10, size: 22, align: "left" },
  time: { x: 94, y: 10, size: 22, align: "right" },
  datetime: { x: 50, y: 10, size: 22, align: "center" },
  venue: { x: 6, y: 22, size: 18, align: "left" },
  clock: { x: 94, y: 22, size: 18, align: "right" },
};

export const HUD_BINDS = ["clock", "venue"];

export const PLACE_PRESETS = [
  {
    id: "classic", name: "Classique",
    title: { x: 50, y: 84, size: 42, align: "center" },
    date: { x: 6, y: 10, size: 22, align: "left" },
    time: { x: 94, y: 10, size: 22, align: "right" },
    venue: { x: 6, y: 22, size: 18, align: "left" },
    clock: { x: 94, y: 22, size: 18, align: "right" },
  },
  {
    id: "banner", name: "Bandeau",
    title: { x: 50, y: 88, size: 36, align: "center" },
    date: { x: 6, y: 88, size: 18, align: "left" },
    time: { x: 94, y: 88, size: 18, align: "right" },
    venue: { x: 6, y: 8, size: 16, align: "left" },
    clock: { x: 94, y: 8, size: 16, align: "right" },
  },
  {
    id: "top", name: "Haut",
    title: { x: 50, y: 18, size: 38, align: "center" },
    date: { x: 6, y: 8, size: 18, align: "left" },
    time: { x: 94, y: 8, size: 18, align: "right" },
    venue: { x: 6, y: 30, size: 16, align: "left" },
    clock: { x: 94, y: 30, size: 16, align: "right" },
  },
  {
    id: "poster", name: "Affiche",
    title: { x: 50, y: 78, size: 48, align: "center" },
    date: { x: 50, y: 12, size: 22, align: "center" },
    time: { x: 50, y: 20, size: 22, align: "center" },
    venue: { x: 50, y: 92, size: 16, align: "center" },
    clock: { x: 94, y: 8, size: 18, align: "right" },
  },
];

export function blankStamp(partial = {}) {
  const bind = partial.bind || null;
  const preset = (bind && BOUND_PLACE[bind]) || {};
  return {
    id: uid("st"),
    type: partial.type || "text",
    text: partial.text ?? "",
    bind,
    imageId: partial.imageId || null,
    imageMime: partial.imageMime || null,
    x: partial.x ?? preset.x ?? 50,
    y: partial.y ?? preset.y ?? (partial.type === "image" ? 18 : 84),
    size: partial.size ?? preset.size ?? (partial.type === "image" ? 22 : 36),
    color: partial.color || "#f4efe4",
    font: partial.font || "display",
    weight: partial.weight ?? 700,
    align: partial.align || "center",
    rotation: partial.rotation ?? 0,
    shadow: partial.shadow !== false,
    opacity: partial.opacity ?? 1,
    z: partial.z ?? 40,
    inPlayback: partial.inPlayback !== false,
    dateFormat: partial.dateFormat || "short",
    stamp: true,
    clipStart: partial.clipStart,
    clipDur: partial.clipDur,
  };
}

export function themeOf(state, event) {
  const st = state?.style || {};
  const themes = st.themes || [];
  const id = event?.styleId || st.activeId;
  return themes.find((t) => t.id === id) || themes[0] || {
    id: "style_base",
    name: "Standard",
    stamps: state?.animation?.stamps || [],
  };
}

export function stampsOf(state, event) {
  return themeOf(state, event).stamps || [];
}

export function withEventAnim(state, event) {
  return { ...(state?.animation || {}), stamps: stampsOf(state, event) };
}

export function bindStamp(stamps, bind) {
  return (stamps || []).find((s) => s.bind === bind) || null;
}

export function imageStamp(stamps) {
  return (stamps || []).find((s) => s.type === "image") || null;
}
