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

const HOLD_MS = 520;
const HOLD_HINT_MS = 160;
const HOLD_PX = 14;
const HOLD_PX_COARSE = 22;
const ctxHandlers = new WeakMap();
let holdTimer = 0;
let holdHintTimer = 0;
let holdStartX = 0;
let holdStartY = 0;
let holdArmed = false;
let holdLocked = false;
let holdEl = null;
let holdPtr = null;
let swallowClickUntil = 0;

function isTouchPtr(e) {
  const t = e?.pointerType;
  if (t === "touch" || t === "pen") return true;
  if (t === "mouse" && !isCoarsePointer()) return false;
  return isCoarsePointer() || !t;
}

function isCoarsePointer() {
  try {
    return window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  } catch {
    return navigator.maxTouchPoints > 0;
  }
}

function holdSlop() {
  return isCoarsePointer() ? HOLD_PX_COARSE : HOLD_PX;
}

function isTypingTarget(node) {
  return !!node?.closest?.("input, textarea, select, [contenteditable='true']");
}

function swallowClicks(ms = 800) {
  swallowClickUntil = Math.max(swallowClickUntil, Date.now() + ms);
}

function markHolding(on) {
  holdEl?.classList.toggle("is-holding", !!on);
}

function clearHoldTimer() {
  if (holdTimer) {
    clearTimeout(holdTimer);
    holdTimer = 0;
  }
  if (holdHintTimer) {
    clearTimeout(holdHintTimer);
    holdHintTimer = 0;
  }
  markHolding(false);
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

function blockNextClick(el) {
  const block = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  el.addEventListener("click", block, true);
  setTimeout(() => el.removeEventListener("click", block, true), 900);
}

function fireHold(e, el) {
  const handler = ctxHandlers.get(el);
  if (!handler || el._holdFired) return;
  holdTimer = 0;
  holdArmed = false;
  holdLocked = true;
  el._holdFired = true;
  markHolding(false);
  swallowClicks(900);
  blockNextClick(el);
  try { el.releasePointerCapture?.(holdPtr); } catch { /* déjà libéré */ }
  try { navigator.vibrate?.(12); } catch { /* pas de vibreur */ }
  handler(holdFake(e, el));
}

function onHoldPointerDown(e) {
  if (e.isPrimary === false) return;
  if (e.button && e.button !== 0) return;
  if (!isTouchPtr(e) && !isCoarsePointer()) return;
  if (isTypingTarget(e.target)) return;
  if (e.target.closest?.(".ctx-menu, .add-fold, .fly-select, .fold.is-flyout, .emoji-pop")) return;
  const el = nearestCtxTarget(e.target);
  if (!el || !ctxHandlers.get(el)) return;
  el._holdFired = false;
  holdEl = el;
  holdPtr = e.pointerId;
  holdArmed = true;
  holdStartX = e.clientX;
  holdStartY = e.clientY;
  clearTimeout(holdTimer);
  clearTimeout(holdHintTimer);
  try { el.setPointerCapture?.(e.pointerId); } catch { /* capture optionnelle */ }
  holdHintTimer = setTimeout(() => markHolding(true), HOLD_HINT_MS);
  holdTimer = setTimeout(() => fireHold(e, el), HOLD_MS);
}

function onHoldPointerMove(e) {
  if (!holdArmed) return;
  if (holdPtr != null && e.pointerId !== holdPtr) return;
  if (Math.hypot(e.clientX - holdStartX, e.clientY - holdStartY) > holdSlop()) {
    try { holdEl?.releasePointerCapture?.(holdPtr); } catch { /* déjà libéré */ }
    clearHoldTimer();
    holdEl = null;
    holdPtr = null;
  }
}

function onHoldPointerUp(e) {
  if (holdPtr != null && e?.pointerId != null && e.pointerId !== holdPtr && e.type !== "pointercancel") return;
  const el = holdEl;
  const fired = !!(el && el._holdFired);
  try { el?.releasePointerCapture?.(holdPtr); } catch { /* déjà libéré */ }
  clearHoldTimer();
  holdLocked = false;
  holdEl = null;
  holdPtr = null;
  if (fired) {
    swallowClicks(800);
    setTimeout(() => { if (el) el._holdFired = false; }, 800);
  }
}

function onHoldPointerCancel(e) {
  if (holdArmed && Math.hypot((e.clientX ?? holdStartX) - holdStartX, (e.clientY ?? holdStartY) - holdStartY) <= holdSlop()) {
    return;
  }
  onHoldPointerUp(e);
}

function onNativeContextMenu(e) {
  const el = nearestCtxTarget(e.target);
  if (!el) return;
  e.preventDefault();
}

let holdBound = false;
export function ensureHold() {
  if (holdBound || typeof document === "undefined") return;
  holdBound = true;
  document.addEventListener("pointerdown", onHoldPointerDown, true);
  document.addEventListener("pointermove", onHoldPointerMove, true);
  document.addEventListener("pointerup", onHoldPointerUp, true);
  document.addEventListener("pointercancel", onHoldPointerCancel, true);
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
    e.stopPropagation();
    const fn = ctxHandlers.get(el);
    if (el._holdFired || Date.now() < swallowClickUntil) return;
    clearHoldTimer();
    el._holdFired = true;
    swallowClicks(900);
    blockNextClick(el);
    try { navigator.vibrate?.(12); } catch { /* pas de vibreur */ }
    fn?.(e);
  });
  return el;
}

/** Sur tactile, n'appelle start qu'après un vrai glisser (l'appui prolongé garde le menu). */
export function whenMoved(e, start, px = holdSlop()) {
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
export function openContextMenu(e, items, opts = {}) {
  e?.preventDefault?.();
  e?.stopPropagation?.();
  closeContextMenu();
  const fromHold = isTouchPtr(e)
    || e?.currentTarget?._holdFired || holdLocked || holdArmed
    || (isCoarsePointer() && e?.button !== 2);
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
  placeContextMenu(menu, e.clientX, e.clientY, opts);
  ctxMenu = menu;
  // Menu ouvert par un simple toucher (bouton + ou numéro du jour) : le doigt est déjà
  // relevé, donc le toucher suivant sur un choix doit marcher du premier coup.
  const openedByTap = e?.type === "click";
  if (fromHold && !openedByTap) {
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

function placeContextMenu(menu, clientX, clientY, opts = {}) {
  if (opts.anchor) placeFlyout(menu, { anchor: opts.anchor, prefer: "below", host: "ctx" });
  else placeFlyout(menu, { x: clientX, y: clientY, prefer: "point", host: "ctx" });
}

/** Panneau flottant sur body : dépasse les fenêtres internes, jamais coupé par overflow. */
export function placeFlyout(el, opts = {}) {
  const pad = 10;
  const prefer = opts.prefer || "below";
  el.classList.add("is-flyout");
  if (opts.host) el.dataset.flyHost = opts.host;
  el.style.position = "fixed";
  el.style.zIndex = "400";
  el.style.margin = "0";
  el.style.inset = "auto";
  el.style.visibility = "hidden";
  el.style.left = "0px";
  el.style.top = "0px";
  el.style.maxHeight = "none";
  document.body.append(el);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fr = el.getBoundingClientRect();
  const w = Math.min(fr.width || 240, vw - pad * 2);
  let h = fr.height;
  const maxH = vh - pad * 2;
  const needsScroll = h > maxH;
  if (needsScroll) {
    h = maxH;
    el.classList.add("is-scroll");
    el.style.maxHeight = `${Math.round(maxH)}px`;
  } else {
    el.classList.remove("is-scroll");
    el.style.maxHeight = "none";
  }
  let x = pad;
  let y = pad;
  const ar = opts.anchor?.getBoundingClientRect?.();
  if (ar) {
    if (prefer === "over") {
      x = ar.left + (ar.width - w) / 2;
      y = ar.top + Math.max(8, ar.height * 0.42);
    } else if (prefer === "above") {
      x = ar.right - w;
      y = ar.top - h - 8;
      if (y < pad) y = ar.bottom + 8;
    } else if (prefer === "right") {
      x = ar.right + 8;
      y = ar.top;
    } else {
      x = ar.left;
      y = ar.bottom + 8;
      if (y + h + pad > vh && ar.top - h - 8 >= pad) y = ar.top - h - 8;
    }
  } else {
    x = opts.x ?? pad;
    y = opts.y ?? pad;
    if (x + w + pad > vw) x = (opts.x ?? 0) - w;
    const below = vh - (opts.y ?? 0) - pad;
    const above = (opts.y ?? 0) - pad;
    if (h > below && h <= above) y = (opts.y ?? 0) - h;
  }
  if (x < pad) x = pad;
  if (x + w + pad > vw) x = Math.max(pad, vw - w - pad);
  if (y < pad) y = pad;
  if (y + h + pad > vh) y = Math.max(pad, vh - h - pad);
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
  el.style.visibility = "visible";
  return el;
}

export function clearFlyHost(host) {
  if (!host) return;
  document.querySelectorAll(`[data-fly-host="${host}"]`).forEach((n) => {
    if (n.classList.contains("ctx-menu") && n === ctxMenu) closeContextMenu();
    else n.remove();
  });
}

/** Liste déroulante hors panneau (pas de <select> natif, coupé par overflow). */
export function flySelect(list, value, onChange) {
  const current = (list || []).find((t) => String(t.id) === String(value)) || list?.[0];
  const btn = h("button", {
    type: "button",
    class: "fly-select",
    "aria-haspopup": "listbox",
  }, current?.label || "Choisir");
  if (current?.css) btn.style.fontFamily = current.css;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu(e, (list || []).map((t) => ({
      label: String(t.id) === String(value) ? `${t.label}  ✓` : t.label,
      onClick: () => onChange?.(t.id),
    })), { anchor: btn });
  });
  return btn;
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
