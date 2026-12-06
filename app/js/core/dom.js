/** Helpers DOM. Tout le rendu passe par h() pour rester lisible. */

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") {
      const type = k.slice(2).toLowerCase();
      if (type === "contextmenu") onContextMenu(el, v);
      else el.addEventListener(type, v);
    }
    else if (k === "tip") {
      el.dataset.tip = String(v);
      if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", String(v));
    }
    else if (k === "html") el.innerHTML = v;
    else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
    } else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function ico(name) {
  return h("span", { class: `ico ico-${name}`, "aria-hidden": "true" });
}

const HOLD_MS = 480;
const HOLD_PX = 14;
const ctxHandlers = new WeakMap();
let holdTimer = 0;
let holdStartX = 0;
let holdStartY = 0;
let holdArmed = false;
let holdLocked = false;
let holdEl = null;
let swallowClickUntil = 0;

function isTouchPtr(e) {
  return e.pointerType === "touch" || e.pointerType === "pen";
}

function isCoarsePointer() {
  try {
    return window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  } catch {
    return navigator.maxTouchPoints > 0;
  }
}

function isTypingTarget(node) {
  return !!node?.closest?.("input, textarea, select, [contenteditable='true']");
}

function swallowClicks(ms = 700) {
  swallowClickUntil = Math.max(swallowClickUntil, Date.now() + ms);
}

function clearHoldTimer() {
  if (holdTimer) {
    clearTimeout(holdTimer);
    holdTimer = 0;
  }
  holdArmed = false;
}

function nearestCtxTarget(node) {
  let el = node;
  while (el && el !== document && el !== document.documentElement) {
    if (ctxHandlers.has(el)) return el;
    el = el.parentElement;
  }
  return null;
}

function holdFake(e, el) {
  return {
    type: "contextmenu",
    clientX: e.clientX ?? holdStartX,
    clientY: e.clientY ?? holdStartY,
    target: e.target,
    currentTarget: el,
    pointerType: e.pointerType || "touch",
    button: 0,
    preventDefault() { e.preventDefault?.(); },
    stopPropagation() { e.stopPropagation?.(); },
  };
}

function fireHold(e, el) {
  const handler = ctxHandlers.get(el);
  if (!handler) return;
  holdTimer = 0;
  holdArmed = false;
  holdLocked = true;
  el._holdFired = true;
  swallowClicks();
  try { navigator.vibrate?.(12); } catch { /* pas de vibreur */ }
  handler(holdFake(e, el));
}

function onHoldPointerDown(e) {
  if (!isTouchPtr(e) && !(isCoarsePointer() && e.pointerType !== "mouse")) return;
  if (e.button && e.button !== 0) return;
  if (isTypingTarget(e.target)) return;
  if (e.target.closest?.(".ctx-menu")) return;
  const el = nearestCtxTarget(e.target);
  if (!el) return;
  if (!ctxHandlers.get(el)) return;
  el._holdFired = false;
  holdEl = el;
  holdArmed = true;
  holdStartX = e.clientX;
  holdStartY = e.clientY;
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => fireHold(e, el), HOLD_MS);
}

function onHoldPointerMove(e) {
  if (!holdTimer) return;
  if (Math.hypot(e.clientX - holdStartX, e.clientY - holdStartY) > HOLD_PX) clearHoldTimer();
}

function onHoldPointerUp() {
  const el = holdEl;
  const fired = !!(el && el._holdFired);
  clearHoldTimer();
  holdLocked = false;
  holdEl = null;
  if (fired) {
    swallowClicks(500);
    setTimeout(() => { el._holdFired = false; }, 500);
  }
}

function onNativeContextMenu(e) {
  const el = nearestCtxTarget(e.target);
  if (!el) return;
  if (holdArmed || el._holdFired || Date.now() < swallowClickUntil || isCoarsePointer()) {
    e.preventDefault();
  }
}

let holdBound = false;
export function ensureHold() {
  if (holdBound || typeof document === "undefined") return;
  holdBound = true;
  document.addEventListener("pointerdown", onHoldPointerDown, true);
  document.addEventListener("pointermove", onHoldPointerMove, true);
  document.addEventListener("pointerup", onHoldPointerUp, true);
  document.addEventListener("pointercancel", onHoldPointerUp, true);
  document.addEventListener("contextmenu", onNativeContextMenu, true);
  document.addEventListener("click", (e) => {
    if (Date.now() < swallowClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
}

/** Clic droit souris, appui prolongé tactile / stylet — même menu. */
export function onContextMenu(el, handler) {
  if (!el || typeof handler !== "function") return el;
  ensureHold();
  const already = ctxHandlers.has(el);
  ctxHandlers.set(el, handler);
  el.classList.add("has-ctx");
  if (already) return el;
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const fn = ctxHandlers.get(el);
    if (holdArmed || el._holdFired || Date.now() < swallowClickUntil) {
      e.stopPropagation();
      return;
    }
    if (isCoarsePointer() && e.button !== 2) {
      e.stopPropagation();
      return;
    }
    fn?.(e);
  });
  return el;
}

/** Sur tactile, n'appelle start qu'après un vrai glisser (l'appui prolongé garde le menu). */
export function whenMoved(e, start, px = HOLD_PX) {
  if (!isTouchPtr(e) && e.pointerType === "mouse") {
    start(e);
    return;
  }
  if (!isTouchPtr(e) && !isCoarsePointer()) {
    start(e);
    return;
  }
  const sx = e.clientX;
  const sy = e.clientY;
  const root = e.currentTarget;
  const move = (ev) => {
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) <= px) return;
    stop();
    if (root?._holdFired || holdLocked || Date.now() < swallowClickUntil) return;
    start(ev);
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

export function clear(el) {
  if (!el) return;
  el.replaceChildren();
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

let modalLayer;

export function ensureModalLayer() {
  if (!modalLayer) {
    modalLayer = document.getElementById("modal-root");
  }
  return modalLayer;
}

export function openModal({ title, body, actions = [], width = "720px", onClose } = {}) {
  const layer = ensureModalLayer();
  const backdrop = h("div", { class: "modal-backdrop" });
  const dialog = h("div", { class: "modal", style: { maxWidth: width }, role: "dialog" });
  const close = () => {
    backdrop.remove();
    onClose?.();
  };
  dialog.append(
    h("header", { class: "modal-head" },
      h("h2", {}, title || ""),
      h("button", { class: "icon-btn", type: "button", onClick: close, title: "Fermer" }, "×"),
    ),
    h("div", { class: "modal-body" }, body),
  );
  if (actions.length) {
    const foot = h("footer", { class: "modal-foot" });
    for (const a of actions) {
      foot.append(
        h("button", {
          class: `btn talk ${a.kind || "ghost"}`,
          type: "button",
          tip: a.tip || undefined,
          onClick: async () => {
            const result = await a.onClick?.(close);
            if (result !== false && a.close !== false) close();
          },
        }, a.icon ? ico(a.icon) : null, a.label),
      );
    }
    dialog.append(foot);
  }
  backdrop.append(dialog);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  layer.append(backdrop);
  return { close, dialog, backdrop };
}

export function toast(message, kind = "ok") {
  const host = document.getElementById("toasts");
  if (!host) return;
  const el = h("div", { class: `toast toast-${kind}` }, message);
  host.append(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 280);
  }, 2600);
}

export function infoDot(text) {
  return h("button", {
    type: "button",
    class: "info-dot",
    tip: text,
    onClick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      toast(text);
    },
  }, "i");
}

let ctxMenu = null;
let ctxCloser = null;

export function closeContextMenu() {
  ctxMenu?.remove();
  ctxMenu = null;
  if (ctxCloser) {
    window.removeEventListener("pointerdown", ctxCloser, true);
    window.removeEventListener("keydown", ctxCloser, true);
    ctxCloser = null;
  }
}

/**
 * Menu clic droit / dépliant.
 * items: { label, onClick, danger, sep, kind: "label"|"node", node, keepOpen, side?: { label, onClick } }
 */
export function openContextMenu(e, items) {
  e?.preventDefault?.();
  e?.stopPropagation?.();
  closeContextMenu();
  const fromHold = e?.pointerType === "touch" || e?.pointerType === "pen"
    || e?.currentTarget?._holdFired || holdLocked || holdArmed;
  const menu = h("div", { class: "ctx-menu", role: "menu" });
  for (const item of items || []) {
    if (!item || item.sep) {
      menu.append(h("div", { class: "ctx-sep" }));
      continue;
    }
    if (item.kind === "label") {
      menu.append(h("div", { class: "ctx-label" }, item.label || ""));
      continue;
    }
    if (item.kind === "node") {
      menu.append(h("div", { class: "ctx-node", onPointerdown: (ev) => ev.stopPropagation() }, item.node));
      continue;
    }
    const btn = h("button", {
      type: "button",
      class: `ctx-item${item.danger ? " is-danger" : ""}`,
      onClick: (ev) => {
        if (menu.dataset.hold === "1") {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        ev.stopPropagation();
        if (!item.keepOpen) closeContextMenu();
        item.onClick?.();
      },
    }, item.label || "");
    if (item.side) {
      const row = h("div", { class: "ctx-row" },
        btn,
        h("button", {
          type: "button",
          class: "ctx-side",
          title: item.side.label,
          onClick: (ev) => {
            if (menu.dataset.hold === "1") {
              ev.preventDefault();
              ev.stopPropagation();
              return;
            }
            ev.stopPropagation();
            closeContextMenu();
            item.side.onClick?.();
          },
        }, item.side.label),
      );
      menu.append(row);
    } else {
      menu.append(btn);
    }
  }
  placeContextMenu(menu, e.clientX, e.clientY);
  ctxMenu = menu;
  if (fromHold) {
    menu.dataset.hold = "1";
    swallowClicks();
    const release = () => {
      window.removeEventListener("pointerup", release, true);
      setTimeout(() => {
        if (ctxMenu === menu) menu.dataset.hold = "";
      }, 80);
    };
    window.addEventListener("pointerup", release, true);
  }
  ctxCloser = (ev) => {
    if (ev.type === "keydown" && ev.key !== "Escape") return;
    if (ev.type === "pointerdown" && menu.contains(ev.target)) return;
    if (ev.type === "pointerdown" && menu.dataset.hold === "1") return;
    closeContextMenu();
  };
  window.addEventListener("pointerdown", ctxCloser, true);
  window.addEventListener("keydown", ctxCloser, true);
  return menu;
}

function placeContextMenu(menu, clientX, clientY) {
  const pad = 10;
  menu.style.visibility = "hidden";
  menu.style.left = "0px";
  menu.style.top = "0px";
  menu.style.maxHeight = "none";
  document.body.append(menu);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = menu.getBoundingClientRect();
  const w = Math.min(rect.width, vw - pad * 2);
  const maxH = vh - pad * 2;
  const naturalH = rect.height;
  const h = Math.min(naturalH, maxH);
  let x = clientX ?? pad;
  let y = clientY ?? pad;
  if (x + w + pad > vw) x = (clientX ?? 0) - w;
  if (x < pad) x = pad;
  if (x + w + pad > vw) x = Math.max(pad, vw - w - pad);
  const below = vh - (clientY ?? 0) - pad;
  const above = (clientY ?? 0) - pad;
  if (h <= below) y = clientY ?? pad;
  else if (h <= above) y = (clientY ?? 0) - h;
  else y = Math.max(pad, vh - h - pad);
  const needsScroll = naturalH > maxH;
  menu.classList.toggle("is-scroll", needsScroll);
  menu.style.left = `${Math.round(x)}px`;
  menu.style.top = `${Math.round(y)}px`;
  menu.style.maxHeight = needsScroll ? `${Math.round(h)}px` : "none";
  menu.style.visibility = "visible";
}

let tipTimer = null;
let tipBox = null;
let tipTarget = null;

function hideTip() {
  clearTimeout(tipTimer);
  tipTimer = null;
  tipTarget = null;
  tipBox?.remove();
  tipBox = null;
}

function showTip(el) {
  const text = el?.dataset?.tip;
  if (!text) return;
  tipBox?.remove();
  tipBox = h("div", { class: "app-tip", role: "tooltip" }, text);
  document.body.append(tipBox);
  const pad = 8;
  const r = el.getBoundingClientRect();
  const br = tipBox.getBoundingClientRect();
  let x = r.left;
  let y = r.bottom + 8;
  if (y + br.height > window.innerHeight - pad) y = r.top - br.height - 8;
  if (x + br.width > window.innerWidth - pad) x = window.innerWidth - br.width - pad;
  if (x < pad) x = pad;
  if (y < pad) y = pad;
  tipBox.style.left = `${Math.round(x)}px`;
  tipBox.style.top = `${Math.round(y)}px`;
}

export function initTips() {
  ensureHold();
  document.addEventListener("pointerover", (e) => {
    const el = e.target?.closest?.("[data-tip]");
    if (!el) return;
    if (el === tipTarget) return;
    hideTip();
    tipTarget = el;
    tipTimer = setTimeout(() => showTip(el), 650);
  }, true);
  document.addEventListener("pointerout", (e) => {
    const el = e.target?.closest?.("[data-tip]");
    if (!el || el !== tipTarget) return;
    const next = e.relatedTarget;
    if (next && (el.contains(next) || next.closest?.("[data-tip]") === el)) return;
    hideTip();
  }, true);
  document.addEventListener("pointerdown", hideTip, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideTip();
  });
}
