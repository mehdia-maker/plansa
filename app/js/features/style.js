/**
 * FONCTION style (nav : Personnalisation)
 * Jour, image, textes, grilles, logo et thème — un seul studio.
 */
import { store } from "../core/store.js";
import { uid } from "../core/id.js";
import { uploadFile } from "../core/api.js";
import { h, toast, infoDot, whenMoved } from "../core/dom.js";
import { renderSlide, withVenue, isVideoMime, VIDEO_CLIP_MAX, FONTS } from "../core/slide.js";
import {
  BOUND_PLACE, PLACE_PRESETS, blankStamp, themeOf, stampsOf, withEventAnim,
  bindStamp, imageStamp,
} from "../core/style.js";
import { dateFormatValue, toISODate } from "../core/dates.js";
import { mountStudio, unmountStudio } from "./editor.js";

let unsub = null;
let selectedId = null;
let dragging = false;
let skipPaint = false;
let fileInput = null;

const BINDS = [
  ["title", "Titre"],
  ["date", "Date"],
  ["time", "Heure"],
  ["clock", "Maintenant"],
  ["venue", "Lieu"],
];

function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

function writeTheme(themeId, stamps, extra = {}) {
  const s = store.get();
  const themes = (s.style?.themes || []).map((t) => (t.id === themeId ? { ...t, stamps, ...extra } : t));
  if (!themes.some((t) => t.id === themeId)) {
    themes.push({ id: themeId, name: extra.name || "Style", stamps, ...extra });
  }
  const partial = { style: { themes } };
  if (themeId === (s.style?.activeId || themeId)) partial.animation = { stamps };
  store.patch(partial);
}

function activeTheme() {
  return themeOf(store.get(), null);
}

function stampById(id) {
  return (activeTheme().stamps || []).find((s) => s.id === id) || null;
}

export function sampleEvent() {
  const s = store.get();
  const events = s.events || [];
  const src = events.find((e) => e.imageId || e.videoId) || events[0];
  const today = toISODate(new Date());
  const base = src
    ? { ...src, styleId: src.styleId || s.style?.activeId || null }
    : { title: "Soirée", date: today, start: "20:00", overlays: [], imageFit: "cover" };
  return {
    ...base,
    venue: base.venue || s.agenda?.venue || "Lieu",
  };
}

function patchStamp(id, partial, { live = false } = {}) {
  const theme = activeTheme();
  const stamps = (theme.stamps || []).map((s) => (s.id === id ? { ...s, ...partial } : s));
  if (live) {
    skipPaint = true;
    writeTheme(theme.id, stamps);
    skipPaint = false;
    applyLive(id, partial);
    return;
  }
  writeTheme(theme.id, stamps);
}

function applyLive(id, partial) {
  const node = document.querySelector(`#style-root .ov[data-id="${id}"]`);
  if (!node) return;
  if (partial.x != null) node.style.left = `${partial.x}%`;
  if (partial.y != null) node.style.top = `${partial.y}%`;
  if (partial.color) node.style.color = partial.color;
  if (partial.size != null) {
    const o = stampById(id);
    if (o?.type === "image") node.style.width = `${partial.size}%`;
    else node.style.fontSize = `${(partial.size / 4).toFixed(3)}cqh`;
  }
}

function toggleBind(bind) {
  const theme = activeTheme();
  const stamps = [...(theme.stamps || [])];
  const i = stamps.findIndex((x) => x.bind === bind);
  if (i >= 0) {
    if (selectedId === stamps[i].id) selectedId = null;
    stamps.splice(i, 1);
  } else {
    const added = blankStamp({ type: "text", bind, ...(BOUND_PLACE[bind] || {}) });
    stamps.push(added);
    selectedId = added.id;
  }
  writeTheme(theme.id, stamps);
}

function editBind(bind) {
  const theme = activeTheme();
  let stamps = [...(theme.stamps || [])];
  let hit = stamps.find((s) => s.bind === bind);
  if (!hit) {
    hit = blankStamp({ type: "text", bind, ...(BOUND_PLACE[bind] || {}) });
    stamps.push(hit);
    selectedId = hit.id;
    writeTheme(theme.id, stamps);
    const label = BINDS.find((x) => x[0] === bind)?.[1] || bind;
    toast(`${label} — glissez-le sur l'image`);
    return hit.id;
  }
  selectedId = hit.id;
  return hit.id;
}

function editLogo() {
  const img = imageStamp(activeTheme().stamps || []);
  if (!img) {
    fileInput?.click();
    return;
  }
  selectedId = img.id;
}

function applyPlace(place) {
  const theme = activeTheme();
  let stamps = [...(theme.stamps || [])];
  for (const bind of ["title", "date", "time", "venue", "clock"]) {
    const pos = place[bind];
    if (!pos) continue;
    const i = stamps.findIndex((x) => x.bind === bind);
    if (i >= 0) stamps[i] = { ...stamps[i], ...pos };
    else stamps.push(blankStamp({ type: "text", bind, ...(BOUND_PLACE[bind] || {}), ...pos }));
  }
  if (place.image) {
    const i = stamps.findIndex((x) => x.type === "image");
    if (i >= 0) stamps[i] = { ...stamps[i], ...place.image };
  }
  writeTheme(theme.id, stamps);
  store.patch({ style: { autoPlaceId: place.id } });
}

export function autoLayoutPanel(s, opts = {}) {
  const places = [...PLACE_PRESETS, ...(s.style?.places || [])];
  const active = s.style?.autoPlaceId;
  const show = store.featureOn("layout") !== false;
  if (!show) return null;
  return h("div", { class: "layout-strip" },
    h("div", { class: "row wrap layout-head" },
      h("p", { class: "label" }, "Grille"),
      h("button", { type: "button", class: "btn ghost", onClick: savePlace }, "Garder"),
      opts.onApplyLayout
        ? h("button", { type: "button", class: "btn primary", onClick: opts.onApplyLayout }, "Appliquer au jour")
        : null,
    ),
    h("div", { class: "place-grid is-compact" },
      ...places.map((p) => placeCard(p, active, opts)),
    ),
    opts.layoutPicker || null,
  );
}

function savePlace() {
  const name = (prompt("Nom de la position", "Ma position") || "").trim();
  if (!name) return;
  const stamps = activeTheme().stamps || [];
  const pick = (bind) => {
    const o = bindStamp(stamps, bind);
    return o ? { x: o.x, y: o.y, size: o.size, font: o.font, color: o.color, align: o.align } : null;
  };
  const img = imageStamp(stamps);
  const place = {
    id: uid("pl"),
    name,
    title: pick("title"),
    date: pick("date"),
    time: pick("time"),
    venue: pick("venue"),
    clock: pick("clock"),
    image: img ? { x: img.x, y: img.y, size: img.size } : null,
  };
  const places = [...(store.get().style?.places || []), place];
  store.patch({ style: { places, autoPlaceId: place.id } });
  toast("Mise en page gardée");
}

function removePlace(id) {
  store.patch({ style: { places: (store.get().style?.places || []).filter((p) => p.id !== id) } });
}

async function onStampImage(file) {
  const t = file?.type || "";
  if (!t.startsWith("image/") && !t.startsWith("video/")) {
    toast("Image, GIF ou vidéo requis", "err");
    return;
  }
  try {
    const rec = await uploadFile(file);
    const theme = activeTheme();
    const added = blankStamp({
      type: "image",
      imageId: rec.id,
      imageMime: rec.mime,
      x: 50,
      y: 18,
      size: 22,
      clipStart: t.startsWith("video/") ? 0 : undefined,
      clipDur: t.startsWith("video/") ? VIDEO_CLIP_MAX : undefined,
    });
    const stamps = [...(theme.stamps || [])].filter((x) => x.type !== "image");
    stamps.push(added);
    selectedId = added.id;
    writeTheme(theme.id, stamps);
    toast("Logo ajouté — glissez-le, poignées pour agrandir");
  } catch (err) {
    toast(err.message || "Import impossible", "err");
  }
}

function removeStampImage() {
  const theme = activeTheme();
  const img = imageStamp(theme.stamps || []);
  if (img && selectedId === img.id) selectedId = null;
  writeTheme(theme.id, (theme.stamps || []).filter((x) => x.type !== "image"));
}

function removeSelected() {
  const o = stampById(selectedId);
  if (!o) return;
  const theme = activeTheme();
  selectedId = null;
  writeTheme(theme.id, (theme.stamps || []).filter((s) => s.id !== o.id));
}

function setActive(id) {
  const s = store.get();
  const theme = (s.style?.themes || []).find((t) => t.id === id);
  if (!theme) return;
  selectedId = null;
  store.patch({ style: { activeId: id }, animation: { stamps: theme.stamps || [] } });
  toast(`${theme.name} — appliqué à tout`);
}

function applyToAll() {
  const theme = activeTheme();
  store.update((s) => {
    s.style = { ...s.style, activeId: theme.id };
    s.animation = { ...s.animation, stamps: theme.stamps || [] };
    s.events = (s.events || []).map((e) => ({ ...e, styleId: null }));
    return s;
  });
  toast("Mis sur toutes les cartes");
}

function saveTheme() {
  const src = activeTheme();
  const name = (prompt("Nom du style", `${src.name || "Style"} copie`) || "").trim();
  if (!name) return;
  const theme = { id: uid("style"), name, stamps: structuredClone(src.stamps || []) };
  selectedId = null;
  store.patch({ style: { themes: [...(store.get().style?.themes || []), theme], activeId: theme.id }, animation: { stamps: theme.stamps } });
  toast("Style enregistré");
}

function renameTheme(id) {
  const s = store.get();
  const theme = (s.style?.themes || []).find((t) => t.id === id);
  if (!theme) return;
  const name = (prompt("Nom", theme.name) || "").trim();
  if (!name) return;
  const themes = s.style.themes.map((t) => (t.id === id ? { ...t, name } : t));
  store.patch({ style: { themes } });
}

function deleteTheme(id) {
  const s = store.get();
  const themes = (s.style?.themes || []).filter((t) => t.id !== id);
  if (!themes.length) {
    toast("Gardez au moins un style", "err");
    return;
  }
  const activeId = s.style.activeId === id ? themes[0].id : s.style.activeId;
  const stamps = (themes.find((t) => t.id === activeId) || themes[0]).stamps || [];
  selectedId = null;
  store.patch({ style: { themes, activeId }, animation: { stamps } });
}

function nudgeSize(dir) {
  const o = stampById(selectedId);
  if (!o) return;
  const f = dir < 0 ? 0.9 : 1.1;
  const min = o.type === "image" ? 8 : 12;
  const max = o.type === "image" ? 90 : 160;
  patchStamp(selectedId, { size: clamp(Math.round((o.size || 40) * f), min, max) });
}

function startDrag(e, node) {
  e.preventDefault();
  const id = node.dataset.id;
  const needPaint = selectedId !== id;
  selectedId = id;
  dragging = true;
  if (needPaint) paint();
  const slide = document.querySelector("#style-root .style-preview");
  if (!slide) {
    dragging = false;
    return;
  }
  const rect = slide.getBoundingClientRect();
  const live = slide.querySelector(`[data-id="${id}"]`) || node;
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
    if (pending) patchStamp(id, pending);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startResize(e, id, corner) {
  e.preventDefault();
  e.stopPropagation();
  selectedId = id;
  const o = stampById(id);
  if (!o) return;
  const slide = document.querySelector("#style-root .style-preview");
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
    patchStamp(id, { size });
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function bindPreview(slide) {
  slide.addEventListener("pointerdown", (e) => {
    if (e.button === 2) return;
    if (e.target.closest(".ov-bar")) return;
    const handle = e.target.closest(".ov-handle");
    if (handle) {
      startResize(e, handle.dataset.id, handle.dataset.corner);
      return;
    }
    const node = e.target.closest(".ov");
    if (node) {
      whenMoved(e, (ev) => startDrag(ev, node));
      return;
    }
    if (selectedId) {
      selectedId = null;
      paint();
    }
  });
  slide.addEventListener("wheel", (e) => {
    if (!selectedId) return;
    e.preventDefault();
    const o = stampById(selectedId);
    if (!o) return;
    const dir = e.deltaY < 0 ? 1 : -1;
    const min = o.type === "image" ? 8 : 12;
    const max = o.type === "image" ? 90 : 160;
    patchStamp(selectedId, { size: clamp(Math.round((o.size || 36) + dir * 2), min, max) }, { live: true });
  }, { passive: false });
}

function mountOvBar(slide) {
  if (!selectedId) return;
  const node = slide.querySelector(`[data-id="${selectedId}"]`);
  if (!node) return;
  node.append(
    h("div", {
      class: "ov-bar",
      onPointerdown: (e) => e.stopPropagation(),
      onClick: (e) => e.stopPropagation(),
    },
      h("button", { type: "button", tip: "Réduire.", onClick: () => nudgeSize(-1) }, "−"),
      h("button", { type: "button", tip: "Agrandir.", onClick: () => nudgeSize(1) }, "+"),
      h("button", { type: "button", class: "is-del", tip: "Retirer partout.", onClick: removeSelected }, "✕"),
    ),
  );
}

function onStyleKey(e) {
  if (!document.getElementById("style-root")) return;
  if (!selectedId) return;
  if (e.target?.closest?.("input, textarea, select")) return;
  const o = stampById(selectedId);
  if (!o) return;
  const step = e.shiftKey ? 5 : 1;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    patchStamp(selectedId, { x: clamp((o.x ?? 50) - step, 0, 100) }, { live: true });
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    patchStamp(selectedId, { x: clamp((o.x ?? 50) + step, 0, 100) }, { live: true });
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    patchStamp(selectedId, { y: clamp((o.y ?? 50) - step, 0, 100) }, { live: true });
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    patchStamp(selectedId, { y: clamp((o.y ?? 50) + step, 0, 100) }, { live: true });
  } else if (e.key === "+" || e.key === "=") {
    e.preventDefault();
    nudgeSize(1);
  } else if (e.key === "-") {
    e.preventDefault();
    nudgeSize(-1);
  } else if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    removeSelected();
  }
}

function patchAgenda(partial) {
  store.patch({ agenda: partial });
  if (partial.accent) document.documentElement.style.setProperty("--copper", partial.accent);
}

function screenFields(ag) {
  return h("div", { class: "screen-inline" },
    h("label", { class: "field compact" },
      h("span", {}, "Lieu"),
      h("input", { type: "text", value: ag.venue || "", onChange: (e) => patchAgenda({ venue: e.target.value }) }),
    ),
    h("label", { class: "field compact" },
      h("span", {}, "Couleur"),
      h("input", {
        type: "color",
        value: ag.accent || "#c8894a",
        onInput: (e) => patchAgenda({ accent: e.target.value }),
      }),
    ),
  );
}

function screenPanel(ag) {
  return h("section", { class: "panel is-tight" },
    h("h3", { class: "row" }, "Lieu et couleur", infoDot("Nom du lieu sur l'image. Couleur de l'app.")),
    screenFields(ag),
  );
}

function themeMixPanel(s) {
  const themes = s.style?.themes || [];
  return h("section", { class: "panel is-tight" },
    h("h3", { class: "row" }, "Thème", infoDot("Lieu et couleur. Un modèle pose les textes partout, sauf si une carte en choisit un autre.")),
    screenFields(s.agenda || {}),
    h("p", { class: "label" }, "Modèles"),
    h("div", { class: `theme-list${themes.length > 5 ? " is-scroll" : ""}` },
      ...themes.map((t) => themeRow(t, s.style?.activeId)),
    ),
    h("div", { class: "row wrap" },
      h("button", { type: "button", class: "btn ghost", onClick: saveTheme }, "Nouveau"),
      h("button", { type: "button", class: "btn primary", onClick: applyToAll }, "Mettre partout"),
    ),
  );
}

function inspectBox(selected) {
  if (!selected) {
    return h("p", { class: "muted" }, "Cliquez ✎ ou un élément sur l'image, puis glissez. Poignées ou molette pour agrandir.");
  }
  const label = selected.type === "image"
    ? "Logo"
    : (BINDS.find((x) => x[0] === selected.bind)?.[1] || "Texte");
  const min = selected.type === "image" ? 8 : 12;
  const max = selected.type === "image" ? 90 : 160;
  const box = h("div", { class: "style-inspect" },
    h("p", { class: "label" }, label),
    slider("Taille", selected.size || 36, min, max, (v) => patchStamp(selected.id, { size: v }, { live: true }), selected.type === "image" ? "%" : "px"),
    h("div", { class: "row wrap" },
      h("button", { type: "button", class: "btn ghost", onClick: () => nudgeSize(-1) }, "−"),
      h("button", { type: "button", class: "btn ghost", onClick: () => nudgeSize(1) }, "+"),
    ),
  );
  if (selected.type !== "image") {
    box.append(
      field("Police", fontSelect(selected.font || "display", (v) => patchStamp(selected.id, { font: v }))),
      field("Couleur", h("input", {
        type: "color",
        value: toHex(selected.color || "#f4efe4"),
        onInput: (e) => patchStamp(selected.id, { color: e.target.value }, { live: true }),
      })),
    );
    if (selected.bind === "date") {
      box.append(field("Format", selectOpts([
        { id: "short", label: "23/11/2026" },
        { id: "full", label: "lundi 23 novembre 2026" },
        { id: "weekday", label: "lundi" },
      ], dateFormatValue(selected.dateFormat), (v) => patchStamp(selected.id, { dateFormat: v }))));
    }
  } else {
    box.append(
      h("div", { class: "row wrap" },
        h("button", { type: "button", class: "btn ghost", onClick: () => fileInput?.click() }, "Changer"),
        h("button", { type: "button", class: "btn ghost danger", onClick: removeStampImage }, "Retirer"),
      ),
    );
  }
  return box;
}

export function paintStyleCol(root, opts = {}) {
  if (!root) return;
  const onSelect = opts.onSelect || ((id) => { selectedId = id; if (document.getElementById("style-root")) paint(); });
  if (opts.selectedId !== undefined) selectedId = opts.selectedId;
  const s = store.get();
  const stamps = stampsOf(s, null);
  const img = imageStamp(stamps);
  const selected = stampById(selectedId);
  fileInput = h("input", {
    type: "file",
    accept: "image/*,image/gif,video/mp4,video/webm,video/quicktime",
    hidden: true,
    onChange: (e) => {
      const f = e.target.files?.[0];
      if (f) onStampImage(f);
      e.target.value = "";
    },
  });
  root.replaceChildren(
    h("section", { id: "perso-sur-image", class: "panel is-tight mix-on-image" },
      h("h3", { class: "row" }, "Sur l'image", infoDot("Calque auto ou manuel, allumez un texte, glissez, ou posez une grille.")),
      opts.layerRow || null,
      h("div", { class: "style-binds" },
        ...BINDS.map(([id, label]) => {
          const on = !!bindStamp(stamps, id);
          const editing = selected?.bind === id;
          return h("div", { class: `style-bind${on ? " is-on" : ""}${editing ? " is-edit" : ""}` },
            h("button", {
              type: "button",
              class: `chip${on ? " is-on" : ""}`,
              onClick: () => {
                toggleBind(id);
                const hit = bindStamp(stampsOf(store.get(), null), id);
                onSelect(hit?.id || null);
              },
            }, label),
            h("button", {
              type: "button",
              class: "icon-btn",
              tip: `Déplacer ${label.toLowerCase()}.`,
              onClick: () => onSelect(editBind(id)),
            }, "✎"),
          );
        }),
      ),
      h("div", { class: "row wrap logo-row" },
        h("span", { class: "label" }, "Logo"),
        h("button", { type: "button", class: "btn ghost", onClick: () => fileInput.click() }, img ? "Changer" : "Ajouter"),
        img ? h("button", {
          type: "button",
          class: `icon-btn${selected?.type === "image" ? " is-on" : ""}`,
          tip: "Déplacer le logo.",
          onClick: () => { editLogo(); onSelect(selectedId); },
        }, "✎") : null,
        img ? h("button", { type: "button", class: "btn ghost danger", onClick: removeStampImage }, "Retirer") : null,
      ),
      fileInput,
      autoLayoutPanel(s, { onApplyLayout: opts.onApplyLayout, layoutPicker: opts.layoutPicker }),
      opts.addRow || null,
      opts.inspect || null,
    ),
    themeMixPanel(s),
  );
}

function slider(label, value, min, max, onChange, unit = "") {
  const shown = h("span", { class: "slider-val" }, `${Math.round(value)}${unit}`);
  return h("label", { class: "slider compact" },
    h("span", {}, label),
    h("input", {
      type: "range", min, max, value: String(value),
      onInput: (e) => {
        const n = Number(e.target.value);
        shown.textContent = `${n}${unit}`;
        onChange(n);
      },
    }),
    shown,
  );
}

function field(label, inputEl) {
  return h("label", { class: "field compact" }, h("span", {}, label), inputEl);
}

function fontSelect(value, onChange) {
  const sel = h("select", { onChange: (e) => onChange(e.target.value) });
  for (const f of FONTS) {
    const opt = h("option", { value: f.id }, f.label);
    opt.style.fontFamily = f.css;
    if (f.id === value) opt.selected = true;
    sel.append(opt);
  }
  sel.style.fontFamily = FONTS.find((f) => f.id === value)?.css || FONTS[0].css;
  return sel;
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

function toHex(c) {
  if (!c) return "#f4efe4";
  if (c.startsWith("#") && c.length === 7) return c;
  return "#f4efe4";
}

function paint() {
  const root = document.getElementById("style-root");
  if (!root) return;
  const s = store.get();
  const theme = activeTheme();
  const stamps = stampsOf(s, null);
  if (selectedId && !stamps.some((x) => x.id === selectedId)) selectedId = null;
  const sample = sampleEvent();
  const slide = h("div", { class: "slide-frame style-preview" });
  renderSlide(slide, withVenue(sample, s.agenda), {
    interactive: true,
    selectedOverlayId: selectedId,
    playback: false,
    includeStamps: true,
    anim: withEventAnim(s, sample),
    playMedia: false,
    emptyLabel: "Aperçu",
  });
  bindPreview(slide);
  mountOvBar(slide);
  fileInput = h("input", {
    type: "file",
    accept: "image/*,image/gif,video/mp4,video/webm,video/quicktime",
    hidden: true,
    onChange: (e) => {
      const f = e.target.files?.[0];
      if (f) onStampImage(f);
      e.target.value = "";
    },
  });
  const img = imageStamp(stamps);
  const selected = stampById(selectedId);

  root.replaceChildren(
    h("header", { class: "view-head" },
      h("h1", { class: "row" }, "Personnalisation", infoDot("Textes, logo et écran pour toutes les images. Glissez sur l'aperçu. Agenda : A barré masque le texte.")),
    ),
    h("div", { class: "style-layout" },
      h("section", { class: "panel" },
        h("h3", { class: "row" }, "Aperçu", infoDot("Glissez un élément. Poignées, − +, molette ou jauge pour agrandir. ✎ à droite pour le choisir.")),
        slide,
        inspectBox(selected),
        h("p", { class: "muted" }, theme.name || "Standard"),
      ),
      h("div", { class: "style-col" },
        h("section", { class: "panel" },
          h("h3", { class: "row" }, "Textes et logo", infoDot("Tout sur l'image, y compris horloge et lieu. Le bouton allume ou éteint. ✎ pour déplacer.")),
          h("div", { class: "style-binds" },
            ...BINDS.map(([id, label]) => {
              const on = !!bindStamp(stamps, id);
              const editing = selected?.bind === id;
              return h("div", { class: `style-bind${on ? " is-on" : ""}${editing ? " is-edit" : ""}` },
                h("button", {
                  type: "button",
                  class: `chip${on ? " is-on" : ""}`,
                  onClick: () => toggleBind(id),
                }, label),
                h("button", {
                  type: "button",
                  class: "icon-btn",
                  tip: `Déplacer et agrandir ${label.toLowerCase()}.`,
                  onClick: () => editBind(id),
                }, "✎"),
              );
            }),
          ),
          h("p", { class: "label", style: { marginTop: "12px" } }, "Logo"),
          h("div", { class: "row wrap" },
            h("button", { type: "button", class: "btn ghost", onClick: () => fileInput.click() }, img ? "Changer" : "Ajouter"),
            img ? h("button", {
              type: "button",
              class: `icon-btn${selected?.type === "image" ? " is-on" : ""}`,
              tip: "Déplacer et agrandir le logo.",
              onClick: editLogo,
            }, "✎") : null,
            img ? h("button", { type: "button", class: "btn ghost danger", onClick: removeStampImage }, "Retirer") : null,
          ),
          fileInput,
          autoLayoutPanel(s),
        ),
        screenPanel(s.agenda || {}),
        h("section", { class: "panel" },
          h("h3", { class: "row" }, "Modèles", infoDot("Plusieurs mises en page. L'actif va partout, sauf si une carte en choisit un autre.")),
          h("div", { class: `theme-list${(s.style?.themes || []).length > 5 ? " is-scroll" : ""}` },
            ...(s.style?.themes || []).map((t) => themeRow(t, s.style.activeId)),
          ),
          h("div", { class: "row wrap" },
            h("button", { type: "button", class: "btn ghost", onClick: saveTheme }, "Nouveau modèle"),
            h("button", { type: "button", class: "btn primary", onClick: applyToAll }, "Mettre partout"),
          ),
        ),
      ),
    ),
  );
}

function placeCard(place, activeId, opts = {}) {
  const custom = !PLACE_PRESETS.some((p) => p.id === place.id);
  return h("button", {
    type: "button",
    class: `place-card${place.id === activeId ? " is-on" : ""}`,
    onClick: () => {
      applyPlace(place);
      if (opts.onApplyLayout) opts.onApplyLayout();
      else toast(place.name);
    },
    onContextmenu: custom
      ? (e) => {
        e.preventDefault();
        if (confirm(`Retirer « ${place.name} » ?`)) removePlace(place.id);
      }
      : undefined,
  },
    placeMini(place),
    h("span", {}, place.name),
  );
}

function placeMini(place) {
  const box = h("div", { class: "place-mini" });
  const marks = [
    ["title", 36, 5],
    ["date", 22, 4],
    ["time", 14, 4],
    ["venue", 18, 3],
    ["clock", 12, 3],
  ];
  for (const [bind, w, ht] of marks) {
    const p = place[bind];
    if (!p) continue;
    const align = p.align || "center";
    const tx = align === "left" ? "0" : align === "right" ? "-100%" : "-50%";
    box.append(h("i", {
      class: `place-mark ${bind}`,
      style: {
        left: `${p.x}%`,
        top: `${p.y}%`,
        width: `${w}%`,
        height: `${ht}px`,
        transform: `translate(${tx}, -50%)`,
      },
    }));
  }
  return box;
}

function themeRow(t, activeId) {
  const on = t.id === activeId;
  return h("div", { class: `theme-row${on ? " is-on" : ""}` },
    h("button", { type: "button", class: "theme-pick", onClick: () => setActive(t.id) },
      h("strong", {}, t.name),
      h("span", { class: "muted" }, `${(t.stamps || []).length} élément(s)${on ? " · actif" : ""}`),
    ),
    h("button", { type: "button", class: "icon-btn", tip: "Renommer", onClick: () => renameTheme(t.id) }, "✎"),
    (store.get().style?.themes || []).length > 1
      ? h("button", { type: "button", class: "icon-btn", tip: "Supprimer", onClick: () => {
        if (confirm(`Supprimer « ${t.name} » ?`)) deleteTheme(t.id);
      } }, "✕")
      : null,
  );
}

export const layoutFeature = {
  id: "layout",
  title: "Mise en page",
  icon: "⊞",
  nav: false,
  order: 17,
  enabled: () => store.featureOn("style") && store.featureOn("layout"),
  mount(stage, ctx) {
    mountStudio(stage, ctx);
  },
  unmount() {
    unmountStudio();
  },
};

export const feature = {
  id: "style",
  title: "Style",
  icon: "Aa",
  nav: true,
  order: 40,
  enabled: () => store.featureOn("style"),
  mount(stage, ctx) {
    mountStudio(stage, ctx);
  },
  unmount() {
    unmountStudio();
  },
};
