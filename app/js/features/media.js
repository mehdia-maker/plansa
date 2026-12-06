/**
 * FONCTION media
 * Photos, vidéos, pubs et présentations pour le diaporama, hors agenda.
 * Import + petit éditeur (recadrage, rognage, durée, texte).
 */
import { store } from "../core/store.js";
import { api, uploadFile } from "../core/api.js";
import { uid } from "../core/id.js";
import { h, toast, infoDot, openContextMenu, ico, whenMoved } from "../core/dom.js";
import { navigate } from "../core/nav.js";
import { renderSlide, isVideoMime, VIDEO_CLIP_MAX } from "../core/slide.js";
import { durationMsOf } from "../core/fx.js";

const KINDS = [
  { id: "ad", label: "Publicité" },
  { id: "menu", label: "Menu" },
  { id: "photo", label: "Photo" },
  { id: "video", label: "Vidéo" },
  { id: "show", label: "Présentation" },
];

const FITS = [
  { id: "cover", label: "Recadrer" },
  { id: "contain", label: "Entier" },
  { id: "fill", label: "Étirer" },
];

export const MEDIA_CLIP_MAX = 60;

let unsub = null;
let selectedId = null;
let selectedOvId = null;
let kindFilter = "all";
let fileInput = null;
let ovFile = null;
let replaceOnPick = false;
let dragging = false;
let editingText = false;

function items() {
  return store.get().media || [];
}

function selected() {
  return items().find((x) => x.id === selectedId) || null;
}

function kindLabel(id) {
  return KINDS.find((k) => k.id === id)?.label || "Média";
}

function blankMedia(partial = {}) {
  return {
    id: uid("med"),
    name: "Média",
    kind: "photo",
    imageId: null,
    imageMime: null,
    videoId: null,
    videoMime: null,
    showMedia: "auto",
    clipStart: 0,
    clipDur: VIDEO_CLIP_MAX,
    clipMax: MEDIA_CLIP_MAX,
    mediaDur: null,
    imageFit: "cover",
    imageTransform: { scaleX: 1, scaleY: 1, x: 50, y: 50 },
    imageOpacity: 1,
    imageZ: 0,
    overlays: [],
    autoTexts: false,
    manualTexts: true,
    imageHasInfo: true,
    hideTexts: true,
    hideBinds: ["clock", "venue", "date", "time", "title", "logo"],
    includeInPlayback: true,
    slot: "every",
    every: 3,
    animation: { auto: false, durationMs: 6000, fx: "none", transition: "fade" },
    createdAt: new Date().toISOString(),
    ...partial,
  };
}

function patch(partial) {
  const cur = selected();
  if (!cur) return;
  store.upsertMedia({ ...cur, ...partial });
}

function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

function nextZ(item) {
  const zs = (item?.overlays || []).map((o) => o.z ?? 1);
  return (zs.length ? Math.max(...zs) : 0) + 1;
}

function overlayOf(item, id) {
  return (item?.overlays || []).find((o) => o.id === id) || null;
}

function patchOverlay(id, partial) {
  const cur = selected();
  if (!cur) return;
  patch({
    overlays: (cur.overlays || []).map((o) => (o.id === id ? { ...o, ...partial } : o)),
  });
}

function previewSlide() {
  return document.querySelector("#media-root .media-preview .slide");
}

function addText() {
  const cur = selected();
  if (!cur) return;
  const n = (cur.overlays || []).length;
  const o = {
    id: uid("ov"),
    type: "text",
    text: "",
    x: 50,
    y: Math.min(88, 50 + n * 8),
    size: 36,
    color: "#f4efe4",
    font: "display",
    weight: 700,
    align: "center",
    shadow: true,
    opacity: 1,
    z: nextZ(cur),
    inPlayback: true,
  };
  selectedOvId = o.id;
  patch({ overlays: [...(cur.overlays || []), o], manualTexts: true });
  requestAnimationFrame(() => requestAnimationFrame(() => startTextEdit(o.id)));
}

async function addImageOv(file) {
  const cur = selected();
  if (!cur || !file) return;
  try {
    const rec = await uploadFile(file);
    const live = store.mediaById(cur.id);
    if (!live) return;
    const o = {
      id: uid("ov"),
      type: "image",
      text: "",
      imageId: rec.id,
      imageMime: rec.mime,
      x: 50,
      y: 50,
      size: 36,
      opacity: 1,
      z: nextZ(live),
      inPlayback: true,
    };
    selectedOvId = o.id;
    store.upsertMedia({
      ...live,
      overlays: [...(live.overlays || []), o],
      manualTexts: true,
    });
    toast("Image posée — glissez-la sur l'aperçu");
  } catch (err) {
    toast(err.message || "Image impossible", "err");
  }
}

function removeOverlay(id) {
  const cur = selected();
  if (!cur) return;
  if (selectedOvId === id) selectedOvId = null;
  patch({ overlays: (cur.overlays || []).filter((o) => o.id !== id) });
}

function overlayLabel(o) {
  if (o.type === "image") return "Image";
  const t = String(o.text || "").trim();
  return t || "Texte";
}

function asEvent(item) {
  return { ...item, title: item.name || "Média", date: "", start: "", allDay: true };
}

function slider(label, value, min, max, onChange, unit = "", step = 1) {
  const shown = step < 1 ? Number(value).toFixed(1) : String(Math.round(value));
  const val = h("span", { class: "slider-val" }, `${shown}${unit}`);
  return h("label", { class: "slider compact" },
    h("span", {}, label),
    h("input", {
      type: "range", min, max, step: String(step), value: String(value),
      onInput: (e) => {
        const n = Number(e.target.value);
        val.textContent = `${step < 1 ? n.toFixed(1) : Math.round(n)}${unit}`;
        onChange(n);
      },
    }),
    val,
  );
}

function probeVideo(id, onDur) {
  const v = document.createElement("video");
  v.preload = "metadata";
  v.src = api.imageUrl(id);
  v.addEventListener("loadedmetadata", () => {
    const d = Number(v.duration);
    if (Number.isFinite(d) && d > 0) onDur(d);
    v.removeAttribute("src");
    v.load();
  }, { once: true });
}

async function importFiles(files) {
  const list = [...(files || [])].filter((f) => /^(image|video)\//.test(f.type || ""));
  if (!list.length) {
    toast("Image, GIF ou vidéo (mp4, webm)", "err");
    return;
  }
  let last = null;
  for (const file of list) {
    try {
      const rec = await uploadFile(file);
      const video = isVideoMime(rec.mime);
      const name = (file.name || "Média").replace(/\.[^.]+$/, "");
      const item = blankMedia({
        name,
        kind: video ? "video" : "photo",
        imageId: video ? null : rec.id,
        imageMime: video ? null : rec.mime,
        videoId: video ? rec.id : null,
        videoMime: video ? rec.mime : null,
        showMedia: video ? "video" : "image",
        clipDur: video ? MEDIA_CLIP_MAX : undefined,
        animation: { auto: false, durationMs: video ? 8000 : 6000, fx: "none", transition: "fade" },
      });
      store.upsertMedia(item);
      last = item;
      if (video) {
        probeVideo(rec.id, (d) => {
          const cur = store.mediaById(item.id);
          if (!cur) return;
          const clip = Math.min(MEDIA_CLIP_MAX, Math.max(0.5, d));
          store.upsertMedia({
            ...cur,
            mediaDur: d,
            clipStart: 0,
            clipDur: clip,
            animation: { ...cur.animation, auto: false, durationMs: Math.round(clip * 1000) },
          });
        });
      }
    } catch (err) {
      toast(err.message || "Import impossible", "err");
    }
  }
  if (last) {
    selectedId = last.id;
    toast(list.length > 1 ? `${list.length} médias importés` : "Média importé");
  }
}

async function replaceFile(file) {
  const cur = selected();
  if (!cur || !file) return;
  try {
    const rec = await uploadFile(file);
    const video = isVideoMime(rec.mime);
    const next = {
      imageId: video ? null : rec.id,
      imageMime: video ? null : rec.mime,
      videoId: video ? rec.id : null,
      videoMime: video ? rec.mime : null,
      showMedia: video ? "video" : "image",
      mediaDur: null,
      clipStart: 0,
      clipDur: video ? MEDIA_CLIP_MAX : cur.clipDur,
    };
    if (video && !["video", "ad", "show"].includes(cur.kind)) next.kind = "video";
    if (!video && cur.kind === "video") next.kind = "photo";
    patch(next);
    if (video) {
      probeVideo(rec.id, (d) => {
        const live = store.mediaById(cur.id);
        if (!live) return;
        const clip = Math.min(MEDIA_CLIP_MAX, Math.max(0.5, d));
        store.upsertMedia({
          ...live,
          mediaDur: d,
          clipDur: clip,
          animation: { ...(live.animation || {}), auto: false, durationMs: Math.round(clip * 1000) },
        });
      });
    }
    toast("Fichier remplacé");
  } catch (err) {
    toast(err.message || "Import impossible", "err");
  }
}

function duplicateItem(item) {
  const copy = blankMedia({
    ...structuredClone(item),
    id: uid("med"),
    name: `${(item.name || "Média").replace(/ copie$/, "")} copie`,
    createdAt: new Date().toISOString(),
  });
  store.upsertMedia(copy);
  selectedId = copy.id;
  toast("Copie créée");
}

function removeItem(item) {
  if (!confirm(`Retirer « ${item.name || "ce média"} » ?`)) return;
  store.removeMedia(item.id);
  if (selectedId === item.id) selectedId = null;
  toast("Média retiré");
}

function startOvDrag(e, node, slide) {
  e.preventDefault();
  const id = node.dataset.id;
  const needPaint = selectedOvId !== id;
  selectedOvId = id;
  dragging = true;
  if (needPaint) paint();
  const host = previewSlide() || slide;
  const rect = host.getBoundingClientRect();
  const live = host.querySelector(`[data-id="${id}"]`) || node;
  const move = (ev) => {
    const x = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
    const y = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);
    live.style.left = `${x}%`;
    live.style.top = `${y}%`;
    patchOverlay(id, { x, y });
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    paint();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startOvResize(e, id, corner) {
  e.preventDefault();
  e.stopPropagation();
  selectedOvId = id;
  const o = overlayOf(selected(), id);
  if (!o) return;
  const host = previewSlide();
  if (!host) return;
  const rect = host.getBoundingClientRect();
  const ox = e.clientX;
  const start = o.size || 36;
  dragging = true;
  const live = host.querySelector(`[data-id="${id}"]`);
  const move = (ev) => {
    const dx = (ev.clientX - ox) / rect.width;
    const sign = corner.includes("e") ? 1 : -1;
    const size = clamp(Math.round(start + sign * dx * 120), o.type === "image" ? 8 : 12, o.type === "image" ? 90 : 160);
    if (live) {
      if (o.type === "image") live.style.width = `${size}%`;
      else live.style.fontSize = `${(size / 4).toFixed(3)}cqh`;
    }
    patchOverlay(id, { size });
  };
  const up = () => {
    dragging = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    paint();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startTextEdit(id) {
  const item = selected();
  const o = overlayOf(item, id);
  if (!o || o.type !== "text") return;
  selectedOvId = id;
  const host = previewSlide();
  const node = host?.querySelector(`[data-id="${id}"]`);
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
      patchOverlay(id, { text: e.target.value });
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
  paint();
}

function bindPreview(slide, item) {
  if (!item) return;
  slide.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".ov-edit")) return;
    const handle = e.target.closest(".ov-handle");
    if (handle) {
      startOvResize(e, handle.dataset.id, handle.dataset.corner);
      return;
    }
    const ov = e.target.closest(".ov");
    if (ov?.dataset.id) {
      whenMoved(e, (ev) => startOvDrag(ev, ov, slide));
      return;
    }
    if (selectedOvId) {
      selectedOvId = null;
      paint();
    }
  });
  slide.addEventListener("dblclick", (e) => {
    const ov = e.target.closest(".ov-text");
    if (ov?.dataset.id) startTextEdit(ov.dataset.id);
  });
  slide.addEventListener("wheel", (e) => {
    const ov = e.target.closest(".ov");
    if (!ov) return;
    const o = overlayOf(selected(), ov.dataset.id);
    if (!o) return;
    e.preventDefault();
    const next = clamp((o.size || 36) + (e.deltaY > 0 ? -4 : 4), o.type === "image" ? 8 : 12, o.type === "image" ? 90 : 160);
    selectedOvId = o.id;
    applyLiveSize(ov, o.type, next);
    dragging = true;
    patchOverlay(o.id, { size: next });
    dragging = false;
  }, { passive: false });
}

function applyLiveSize(node, type, size) {
  if (!node) return;
  if (type === "image") node.style.width = `${size}%`;
  else node.style.fontSize = `${(size / 4).toFixed(3)}cqh`;
}

function paintPreview(item) {
  const slide = h("div", { class: "slide" });
  if (!item) {
    slide.classList.add("is-empty");
    slide.append(h("div", { class: "slide-empty" }, "Importez une photo ou une vidéo"));
    return slide;
  }
  renderSlide(slide, asEvent(item), {
    playMedia: true,
    playback: false,
    interactive: true,
    selectedOverlayId: selectedOvId,
    emptyLabel: "Sans fichier",
  });
  bindPreview(slide, item);
  return slide;
}

function overlayPanel(item) {
  const ovs = item.overlays || [];
  if (selectedOvId && !ovs.some((o) => o.id === selectedOvId)) selectedOvId = null;
  const sel = overlayOf(item, selectedOvId);
  const list = ovs.length
    ? h("div", { class: "media-ov-list" }, ...ovs.map((o) => h("div", {
      class: `media-ov-row${o.id === selectedOvId ? " is-on" : ""}`,
      onClick: () => { selectedOvId = o.id; paint(); },
    },
      h("span", {}, overlayLabel(o)),
      h("button", {
        type: "button",
        class: "icon-btn",
        tip: "Retirer",
        onClick: (e) => { e.stopPropagation(); removeOverlay(o.id); },
      }, "✕"),
    )))
    : h("p", { class: "muted" }, "Aucun texte ni image posé.");
  const liveNode = () => (sel ? previewSlide()?.querySelector(`[data-id="${sel.id}"]`) : null);
  const inspect = !sel ? null
    : sel.type === "image"
      ? slider("Taille", sel.size || 36, 8, 90, (v) => {
        patchOverlay(sel.id, { size: v });
        applyLiveSize(liveNode(), "image", v);
      }, " %")
      : h("div", {},
        h("label", { class: "field compact" },
          h("span", {}, "Texte"),
          h("input", {
            type: "text",
            value: sel.text || "",
            placeholder: "Écrivez ici",
            onInput: (e) => {
              patchOverlay(sel.id, { text: e.target.value });
              const node = liveNode();
              if (node && !node.querySelector(".ov-edit")) {
                const handles = [...node.querySelectorAll(".ov-handle")];
                node.childNodes.forEach((c) => {
                  if (c.nodeType === 3) c.remove();
                });
                node.insertBefore(document.createTextNode(e.target.value), node.firstChild);
                handles.forEach((h) => node.append(h));
              }
            },
          }),
        ),
        slider("Taille", sel.size || 36, 12, 96, (v) => {
          patchOverlay(sel.id, { size: v });
          applyLiveSize(liveNode(), "text", v);
        }),
        h("label", { class: "field compact" },
          h("span", {}, "Couleur"),
          h("input", {
            type: "color",
            value: /^#/.test(sel.color || "") ? sel.color : "#f4efe4",
            onInput: (e) => {
              patchOverlay(sel.id, { color: e.target.value });
              const node = liveNode();
              if (node) node.style.color = e.target.value;
            },
          }),
        ),
      );
  return h("div", { class: "media-ov" },
    h("p", { class: "label row" }, "Sur l'image", infoDot("Texte et images par-dessus la photo ou la vidéo. Glissez sur l'aperçu. Double-clic pour écrire.")),
    h("div", { class: "row wrap" },
      h("button", { type: "button", class: "btn ghost", onClick: addText }, "+ Texte"),
      h("button", { type: "button", class: "btn ghost", onClick: () => ovFile?.click() }, "+ Image"),
    ),
    list,
    inspect,
  );
}

function editPanel(item) {
  if (!item) {
    return h("section", { class: "panel is-tight" },
      h("h3", {}, "Édition"),
      h("p", { class: "muted" }, "Choisissez un média, ou importez-en un."),
    );
  }
  const video = !!(item.videoId && isVideoMime(item.videoMime));
  const durS = Math.round((item.animation?.durationMs || 6000) / 100) / 10;
  const fileDur = Number(item.mediaDur) || 0;
  const start = Math.max(0, Number(item.clipStart) || 0);
  let clip = Number(item.clipDur);
  if (!Number.isFinite(clip) || clip <= 0) clip = Math.min(MEDIA_CLIP_MAX, fileDur || MEDIA_CLIP_MAX);
  clip = Math.min(MEDIA_CLIP_MAX, Math.max(0.5, clip));
  const startMax = fileDur ? Math.max(0, fileDur - 0.5) : 120;
  const durMax = fileDur ? Math.min(MEDIA_CLIP_MAX, Math.max(0.5, fileDur - start)) : MEDIA_CLIP_MAX;

  return h("section", { class: "panel is-tight media-edit" },
    h("h3", { class: "row" }, "Édition", infoDot("Recadrage, durée, texte et images posés sur la diapo.")),
    h("label", { class: "field compact" },
      h("span", {}, "Nom"),
      h("input", { type: "text", value: item.name || "", onInput: (e) => patch({ name: e.target.value }) }),
    ),
    h("div", { class: "media-mix" },
      h("div", {},
        h("p", { class: "label" }, "Type"),
        h("div", { class: "chips" },
          ...KINDS.map((k) => h("button", {
            type: "button",
            class: `chip${item.kind === k.id ? " is-on" : ""}`,
            onClick: () => patch({ kind: k.id }),
          }, k.label)),
        ),
      ),
      h("div", {},
        h("p", { class: "label" }, "Image"),
        h("div", { class: "chips" },
          ...FITS.map((f) => h("button", {
            type: "button",
            class: `chip${(item.imageFit || "cover") === f.id ? " is-on" : ""}`,
            onClick: () => patch({ imageFit: f.id }),
          }, f.label)),
        ),
      ),
    ),
    video ? h("div", { class: "clip-box" },
      h("p", { class: "label row" }, "Rognage", infoDot(`Jusqu'à ${MEDIA_CLIP_MAX} s. Le morceau tourne en boucle.`)),
      slider("Début", start, 0, startMax, (v) => {
        const next = Math.min(clip, MEDIA_CLIP_MAX, Math.max(0.5, (fileDur || MEDIA_CLIP_MAX) - v));
        patch({ clipStart: v, clipDur: next });
      }, " s", 0.1),
      slider("Durée clip", Math.min(clip, durMax), 0.5, MEDIA_CLIP_MAX, (v) => patch({ clipDur: v }), " s", 0.1),
      fileDur
        ? h("p", { class: "muted" }, `${start.toFixed(1)} → ${(start + Math.min(clip, durMax)).toFixed(1)} s · fichier ${fileDur.toFixed(1)} s`)
        : null,
    ) : null,
    slider("Durée à l'écran", durS, 1, 180, (v) => patch({
      animation: { ...(item.animation || {}), auto: false, durationMs: Math.round(v * 1000) },
    }), " s", 0.5),
    overlayPanel(item),
    h("div", { class: "media-mix" },
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: item.includeInPlayback !== false ? true : undefined,
          onChange: (e) => patch({ includeInPlayback: e.target.checked }),
        }),
        "Dans le diaporama",
      ),
      h("div", {},
        h("p", { class: "label" }, "Placement"),
        h("div", { class: "chips" },
          h("button", {
            type: "button",
            class: `chip${item.slot !== "end" ? " is-on" : ""}`,
            onClick: () => patch({ slot: "every" }),
          }, "Entre les jours"),
          h("button", {
            type: "button",
            class: `chip${item.slot === "end" ? " is-on" : ""}`,
            onClick: () => patch({ slot: "end" }),
          }, "À la fin"),
        ),
      ),
    ),
    item.slot === "end" ? null : slider("Toutes les N diapos", item.every || 3, 1, 20, (v) => patch({ every: v })),
    h("div", { class: "row wrap" },
      h("button", { type: "button", class: "btn ghost", onClick: () => { replaceOnPick = true; fileInput?.click(); } }, "Remplacer le fichier"),
      h("button", { type: "button", class: "btn ghost", onClick: () => duplicateItem(item) }, "Dupliquer"),
      h("button", { type: "button", class: "btn ghost danger", onClick: () => removeItem(item) }, "Retirer"),
    ),
  );
}

function card(item) {
  const slide = h("div", { class: "slide mini" });
  renderSlide(slide, asEvent(item), { playMedia: false, playback: true, emptyLabel: "Vide" });
  const on = item.includeInPlayback !== false;
  const dur = Math.round((durationMsOf(asEvent(item), store.get().animation) || 6000) / 1000);
  return h("article", {
    class: `lib-card${item.id === selectedId ? " is-on" : ""}`,
    onClick: (e) => {
      if (e.target.closest("button")) return;
      selectedId = item.id;
      paint();
    },
    onContextmenu: (e) => {
      e.preventDefault();
      selectedId = item.id;
      openContextMenu(e, [
        { label: "Éditer", onClick: () => { selectedId = item.id; paint(); } },
        { label: "Dupliquer", onClick: () => duplicateItem(item) },
        { sep: true },
        { label: "Supprimer", danger: true, onClick: () => removeItem(item) },
      ]);
    },
  },
    slide,
    h("header", {},
      h("h3", {}, item.name || "Sans nom"),
      h("p", { class: "muted" }, `${kindLabel(item.kind)} · ${dur} s${(item.overlays || []).length ? ` · ${(item.overlays || []).length} sur l'image` : ""}${on ? "" : " · hors écran"}`),
    ),
  );
}

function paint() {
  const root = document.getElementById("media-root");
  if (!root) return;
  const all = items();
  const list = kindFilter === "all" ? all : all.filter((x) => x.kind === kindFilter);
  if (selectedId && !all.some((x) => x.id === selectedId)) selectedId = list[0]?.id || all[0]?.id || null;
  if (!selectedId) selectedId = list[0]?.id || all[0]?.id || null;
  const item = selected();

  fileInput = h("input", {
    type: "file",
    accept: "image/*,image/gif,video/mp4,video/webm,video/quicktime",
    multiple: true,
    hidden: true,
    onChange: (e) => {
      const files = e.target.files;
      if (replaceOnPick) {
        replaceOnPick = false;
        replaceFile(files?.[0]);
      } else importFiles(files);
      e.target.value = "";
    },
  });
  ovFile = h("input", {
    type: "file",
    accept: "image/*,image/gif,video/mp4,video/webm,video/quicktime",
    hidden: true,
    onChange: (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (f) addImageOv(f);
    },
  });

  const grid = h("div", { class: "lib-grid" });
  if (!list.length) {
    grid.append(
      h("div", { class: "empty-card is-drop" },
        h("span", { class: "picto picto-media", "aria-hidden": "true" }),
        h("h3", {}, all.length ? "Aucun dans ce filtre" : "Ajoutez des photos"),
        h("p", {}, "Pub, menu, photo ou vidéo. Glissez-les ici, ou touchez le bouton."),
        h("button", { type: "button", class: "btn talk primary", onClick: () => { replaceOnPick = false; fileInput.click(); } }, ico("media"), "Ajouter des photos"),
      ),
    );
  } else {
    for (const it of list) grid.append(card(it));
  }

  const drop = (e) => {
    e.preventDefault();
    const files = e.dataTransfer?.files;
    if (e.target.closest(".media-preview") && selected()) {
      const f = [...(files || [])].find((x) => /^(image|video)\//.test(x.type || ""));
      if (f) { addImageOv(f); return; }
    }
    importFiles(files);
  };

  root.replaceChildren(
    h("header", { class: "view-head" },
      h("h1", { class: "row" }, "Médias", infoDot("Hors agenda : pubs, menus, photos, vidéos. Posez du texte sur la diapo, puis cochez-les dans Diaporama.")),
      h("div", { class: "row wrap" },
        h("button", {
          type: "button",
          class: `chip${kindFilter === "all" ? " is-on" : ""}`,
          onClick: () => { kindFilter = "all"; paint(); },
        }, "Tous"),
        ...KINDS.map((k) => h("button", {
          type: "button",
          class: `chip${kindFilter === k.id ? " is-on" : ""}`,
          onClick: () => { kindFilter = k.id; paint(); },
        }, k.label)),
        store.featureOn("playlist")
          ? h("button", { type: "button", class: "btn ghost", tip: "Cochez ce qui passe à l'écran.", onClick: () => navigate("playlist") }, "Diaporama")
          : null,
        h("button", { type: "button", class: "btn talk primary", onClick: () => { replaceOnPick = false; fileInput.click(); } }, ico("media"), "Ajouter des photos"),
      ),
    ),
    h("div", {
      class: `media-layout${item ? "" : " is-empty"}`,
      onDragover: (e) => { e.preventDefault(); },
      onDrop: drop,
    },
      grid,
      h("div", { class: "media-side" },
        h("div", { class: "slide-frame media-preview" }, paintPreview(item)),
        editPanel(item),
      ),
    ),
    fileInput,
    ovFile,
  );
}

export const feature = {
  id: "media",
  title: "Médias",
  icon: "▦",
  nav: true,
  order: 20,
  mount(stage, ctx) {
    const root = h("div", { id: "media-root", class: "view" });
    stage.replaceChildren(root);
    if (ctx?.payload?.id) selectedId = ctx.payload.id;
    paint();
    unsub = store.subscribe(() => {
      if (!document.getElementById("media-root")) return;
      if (dragging || editingText) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
    fileInput = null;
    ovFile = null;
    replaceOnPick = false;
    dragging = false;
    editingText = false;
  },
};
