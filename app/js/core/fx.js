/** Effets visuels et fréquence (combien de fois la diapo revient). */

export const IMPORTANCE = [
  { id: 1, label: "Normal", repeats: 1 },
  { id: 2, label: "Souvent", repeats: 2 },
  { id: 3, label: "Très souvent", repeats: 3 },
];

export const SLIDE_FX = [
  { id: "none", label: "Aucune" },
  { id: "zoom-in", label: "Zoom avant" },
  { id: "zoom-out", label: "Zoom arrière" },
  { id: "zoom", label: "Zoom aller-retour" },
  { id: "pulse", label: "Intermittence" },
  { id: "blink", label: "Clignote" },
  { id: "shake", label: "Tremblement" },
  { id: "flash", label: "Flash" },
  { id: "sway", label: "Balancement" },
];

export const OVERLAY_FX = [
  { id: "none", label: "Aucune" },
  { id: "blink", label: "Texte qui clignote" },
  { id: "grow", label: "Le texte grossit" },
  { id: "pulse", label: "Fondu" },
  { id: "glow", label: "Halo" },
  { id: "bounce", label: "Rebond" },
  { id: "arrows", label: "Flèches autour" },
];

const FX_BASE_MS = {
  pulse: 1150,
  blink: 700,
  shake: 420,
  zoom: 3600,
  "zoom-in": 4200,
  "zoom-out": 4200,
  flash: 900,
  sway: 2400,
  grow: 1500,
  glow: 1400,
  bounce: 1200,
  arrows: 1200,
};

export function fxSpeedOf(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(1, Math.round(n)));
}

export function fxDurCss(kind, speed) {
  const base = FX_BASE_MS[kind] || 1100;
  const s = fxSpeedOf(speed);
  const factor = s <= 50
    ? 4 - ((s - 1) / 49) * 3
    : 1 - ((s - 50) / 50) * 0.75;
  return `${Math.round(base * factor)}ms`;
}

export function usesAuto(ev, anim) {
  if (ev?.animation?.auto === false) return false;
  return anim?.auto !== false;
}

export function repeatsOf(ev) {
  const n = Number(ev?.importance) || 1;
  return Math.min(3, Math.max(1, n));
}

export function nowEveryOf(anim) {
  const n = Number(anim?.nowEvery);
  if (!Number.isFinite(n) || n < 1) return 3;
  return Math.min(20, Math.max(1, Math.round(n)));
}

export function nowDurationMsOf(anim, ev) {
  const n = Number(anim?.nowDurationMs ?? anim?.defaultNowDurationMs ?? ev?.animation?.nowDurationMs);
  if (Number.isFinite(n) && n >= 500) return n;
  return 18000;
}

export function interleaveNow(others, nowItem, every) {
  if (!nowItem) return others.slice();
  if (!others.length) return [nowItem];
  const n = Math.max(1, Number(every) || 3);
  const out = [];
  let c = 0;
  for (const item of others) {
    out.push(item);
    c += 1;
    if (c >= n) {
      out.push(nowItem);
      c = 0;
    }
  }
  if (c > 0) out.push(nowItem);
  return out;
}

export function interleaveMedia(slides, mediaSlides) {
  const list = Array.isArray(mediaSlides) ? mediaSlides.filter(Boolean) : [];
  if (!list.length) return slides.slice();
  const every = list.filter((s) => s.event?.slot !== "end");
  const tail = list.filter((s) => s.event?.slot === "end");
  let out = slides.slice();
  if (!out.length) return [...every, ...tail];
  for (const item of every) {
    const n = Math.max(1, Number(item.event?.every) || 3);
    out = interleaveNow(out, item, n);
  }
  return [...out, ...tail];
}

export function nowFollowTransition(anim) {
  return anim?.nowFollowTransition !== false;
}

export function nowFollowFx(anim) {
  return anim?.nowFollowFx !== false;
}

export function transitionOf(ev, anim, live = false) {
  if (live && anim) {
    if (nowFollowTransition(anim)) return anim.defaultTransition || "fade";
    return anim.nowTransition || anim.defaultTransition || "fade";
  }
  if (usesAuto(ev, anim)) return anim?.defaultTransition || "fade";
  return ev?.animation?.transition || anim?.defaultTransition || "fade";
}

export function fxCycleOf(anim) {
  const list = Array.isArray(anim?.fxCycle) ? anim.fxCycle : [];
  return list.filter((id) => id && id !== "none");
}

export function slideFxOf(ev, live = false, anim = null, cycleIndex = null) {
  if (live && anim) {
    if (nowFollowFx(anim)) return cycleOrDefault(anim, cycleIndex);
    return anim.nowFx || "none";
  }
  if (anim && usesAuto(ev, anim)) return cycleOrDefault(anim, cycleIndex);
  return ev?.animation?.fx || "none";
}

function cycleOrDefault(anim, cycleIndex) {
  const cycle = fxCycleOf(anim);
  if (cycle.length && cycleIndex != null) return cycle[cycleIndex % cycle.length];
  if (cycle.length && cycleIndex == null) return cycle[0];
  return anim?.defaultFx || "none";
}

function isLogoStamp(o) {
  return o?.type === "image" && !!(o.stamp || String(o.id || "").startsWith("st_"));
}

export function overlayFxOf(o, anim) {
  if (isLogoStamp(o)) return "none";
  if (o?.fx && o.fx !== "none") return o.fx;
  if (o?.fx === "none") return "none";
  const bind = o?.bind;
  const bf = bind && anim?.bindFx?.[bind];
  if (bf && bf !== "none") return bf;
  const d = anim?.defaultOverlayFx;
  if (d && d !== "none") return d;
  return "none";
}

export function overlayFxSpeedOf(o, anim) {
  if (o?.fxSpeed != null) return fxSpeedOf(o.fxSpeed);
  return fxSpeedOf(anim?.defaultOverlayFxSpeed);
}

export function fxSpeedFor(ev, anim, live = false) {
  if (live && anim) {
    if (nowFollowFx(anim)) return fxSpeedOf(anim.defaultFxSpeed);
    return fxSpeedOf(anim.nowFxSpeed ?? anim.defaultFxSpeed);
  }
  if (anim && usesAuto(ev, anim)) return fxSpeedOf(anim.defaultFxSpeed);
  return fxSpeedOf(ev?.animation?.fxSpeed ?? anim?.defaultFxSpeed);
}

export function durationMsOf(ev, anim, { live = false } = {}) {
  const auto = usesAuto(ev, anim);
  const base = auto
    ? (anim?.defaultDurationMs ?? 6000)
    : (ev?.animation?.durationMs ?? anim?.defaultDurationMs ?? 6000);
  if (live) {
    const custom = Number(ev?.animation?.nowDurationMs);
    if (!auto && Number.isFinite(custom) && custom >= 500) return custom;
    return nowDurationMsOf(anim, ev);
  }
  return base;
}

export function nowMessageOf(ev, anim) {
  const custom = (ev?.nowMessage || "").trim();
  if (custom) return custom;
  const global = (anim?.nowMessage || "").trim();
  if (global) return global;
  return ev?.title ? `En ce moment — ${ev.title}` : "En ce moment";
}
