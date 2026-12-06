/**
 * FONCTION agenda
 * Calendrier mois / semaine. Clic + = dépliant (jour, tous les jeudis, bibliothèque).
 * Images en format 16:9, pas de miniature.
 */
import { store, blankEvent, cloneVisual, eventToLibraryItem, eventToLayoutItem } from "../core/store.js";
import { uid } from "../core/id.js";
import { h, toast, openContextMenu, ico } from "../core/dom.js";
import { navigate } from "../core/nav.js";
import { lanInfo, pageUrl } from "../core/lan.js";
import { shareVisual } from "../core/pair.js";
import { shareBar } from "../core/share.js";
import * as pack from "../core/pack.js";
import { themeOf, withEventAnim } from "../core/style.js";
import { uploadFile } from "../core/api.js";
import {
  addDays, endOfWeek, formatDayShort, formatEventWhen, formatMonthTitle,
  isSameDay, JOURS_COURT, minutesOf, monthMatrix,
  startOfWeek, toISODate, tousLesLabel, weekdayDatesInMonth, parseISODate,
} from "../core/dates.js";
import { renderSlide, withVenue, isVideoMime, VIDEO_CLIP_MAX } from "../core/slide.js";
import { openEventEditor } from "./editor.js";

let cursor = new Date();
let mode = "month";
let unsub = null;
const ZOOM_MIN = 60;
const ZOOM_MAX = 180;
const ZOOM_STEP = 10;
let zoom = 100;
let snap = "";
let lanCache = null;

function zoomOf(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 100;
  const stepped = Math.round(n / ZOOM_STEP) * ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped));
}

function snapAgenda(s) {
  return JSON.stringify({
    events: s.events,
    library: s.library,
    features: s.features,
    style: s.style,
    agenda: { ...s.agenda, zoom: 0 },
  });
}

function applyZoomStyle() {
  const el = document.querySelector("#agenda-root .month-grid, #agenda-root .week-grid");
  if (el) el.style.zoom = String(zoom / 100);
}

function updateZoomUi() {
  const label = document.getElementById("ag-zoom-val");
  if (label) label.textContent = `${zoom} %`;
  const minus = document.getElementById("ag-zoom-out");
  const plus = document.getElementById("ag-zoom-in");
  if (minus) minus.disabled = zoom <= ZOOM_MIN;
  if (plus) plus.disabled = zoom >= ZOOM_MAX;
}

function setZoom(n) {
  const next = zoomOf(n);
  if (next === zoom) {
    applyZoomStyle();
    updateZoomUi();
    return;
  }
  zoom = next;
  applyZoomStyle();
  updateZoomUi();
  store.patch({ agenda: { zoom } });
}

function onZoomWheel(e) {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  setZoom(zoom + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
}

function onZoomKey(e) {
  if (!document.getElementById("agenda-root")) return;
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.target?.closest?.("input, textarea, select")) return;
  if (e.key === "+" || e.key === "=") {
    e.preventDefault();
    setZoom(zoom + ZOOM_STEP);
  } else if (e.key === "-" || e.key === "_") {
    e.preventDefault();
    setZoom(zoom - ZOOM_STEP);
  } else if (e.key === "0") {
    e.preventDefault();
    setZoom(100);
  }
}

function settings() {
  return store.get().agenda;
}

function eventsOn(iso) {
  return store.events().filter((e) => e.date === iso);
}

function createOn(iso, extras = {}, opts = {}) {
  const ev = { ...blankEvent(iso), id: uid("ev"), ...extras };
  if (extras.overlays) ev.overlays = structuredClone(extras.overlays);
  if (extras.imageTransform) ev.imageTransform = structuredClone(extras.imageTransform);
  store.upsertEvent(ev);
  if (opts.open !== false && store.featureOn("editor")) openEventEditor(ev);
  return ev;
}

function applyLibrary(libId, iso) {
  const item = store.get().library.find((x) => x.id === libId);
  if (!item) return;
  createOn(iso, {
    title: item.name,
    ...cloneVisual(item),
  });
}

function createWeekdaySeries(date, extras = {}, opts = {}) {
  const days = weekdayDatesInMonth(date, { fromThisDay: true });
  let first = null;
  for (const d of days) {
    const iso = toISODate(d);
    const ev = {
      ...blankEvent(iso),
      id: uid("ev"),
      ...extras,
    };
    if (extras.overlays) ev.overlays = structuredClone(extras.overlays);
    if (extras.imageTransform) ev.imageTransform = structuredClone(extras.imageTransform);
    store.upsertEvent(ev);
    if (!first) first = ev;
  }
  toast(`${days.length} événement(s) — ${tousLesLabel(date)} du mois`);
  if (opts.open !== false && first && store.featureOn("editor")) openEventEditor(first);
  return first;
}

function pickImageFile(cb) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*,image/gif,video/mp4,video/webm,video/quicktime";
  input.hidden = true;
  input.addEventListener("change", () => {
    const f = input.files?.[0];
    input.remove();
    if (f) cb(f);
  });
  document.body.append(input);
  input.click();
}

async function extrasFromReadyFile(file) {
  const rec = await uploadFile(file);
  const t = file.type || "";
  const title = file.name.replace(/\.[^.]+$/, "");
  const extras = {
    title,
    imageHasInfo: true,
    hideTexts: true,
    overlays: [],
  };
  if (isVideoMime(rec.mime) || t.startsWith("video/")) {
    extras.videoId = rec.id;
    extras.videoMime = rec.mime;
    extras.showMedia = "video";
    extras.clipStart = 0;
    extras.clipDur = VIDEO_CLIP_MAX;
  } else {
    extras.imageId = rec.id;
    extras.imageMime = rec.mime;
    extras.showMedia = "image";
  }
  return extras;
}

function addReadyImage(iso) {
  pickImageFile(async (file) => {
    try {
      const extras = await extrasFromReadyFile(file);
      createOn(iso, extras, { open: false });
      toast("Image avec texte — rien d'écrit par-dessus");
    } catch (err) {
      toast(err.message || "Import impossible", "err");
    }
  });
}

function addReadyImageSeries(date) {
  pickImageFile(async (file) => {
    try {
      const extras = await extrasFromReadyFile(file);
      createWeekdaySeries(date, extras, { open: false });
    } catch (err) {
      toast(err.message || "Import impossible", "err");
    }
  });
}

function repeatEventWeekdays(ev) {
  const date = parseISODate(ev.date);
  const days = weekdayDatesInMonth(date, { fromThisDay: true })
    .map(toISODate)
    .filter((iso) => iso !== ev.date);
  if (!days.length) {
    toast("Aucun autre jour ce mois-ci");
    return;
  }
  const extras = {
    title: ev.title,
    start: ev.start,
    end: ev.end,
    allDay: ev.allDay,
    ...cloneVisual(ev),
    imageHasInfo: !!ev.imageHasInfo,
    hideTexts: !!(ev.hideTexts || ev.imageHasInfo),
  };
  for (const iso of days) {
    const copy = { ...blankEvent(iso), id: uid("ev"), ...extras, date: iso, isCurrent: false };
    if (extras.overlays) copy.overlays = structuredClone(extras.overlays);
    if (extras.imageTransform) copy.imageTransform = structuredClone(extras.imageTransform);
    store.upsertEvent(copy);
  }
  toast(`${days.length} copie(s) — ${tousLesLabel(date)} du mois`);
}

function applyLibraryWeekday(libId, date) {
  const item = store.get().library.find((x) => x.id === libId);
  if (!item) return;
  createWeekdaySeries(date, {
    title: item.name,
    ...cloneVisual(item),
  });
}

function saveEventToLibrary(event) {
  store.upsertLibrary(eventToLibraryItem(event));
  toast("Sauvegardé dans la bibliothèque");
}

function duplicateEvent(src, iso = src.date) {
  const ev = {
    ...structuredClone(src),
    id: uid("ev"),
    date: iso,
    isCurrent: false,
  };
  store.upsertEvent(ev);
  toast("Événement dupliqué");
  if (store.featureOn("editor")) openEventEditor(ev);
}

function dayMenuItems(iso, date) {
  const nom = tousLesLabel(date);
  const items = [
    { label: "Nouvel événement", onClick: () => createOn(iso) },
    { label: `${nom} du mois`, onClick: () => createWeekdaySeries(date) },
    {
      label: "Image avec texte",
      onClick: () => setTimeout(() => addReadyImage(iso), 0),
      side: {
        label: nom,
        onClick: () => setTimeout(() => addReadyImageSeries(date), 0),
      },
    },
  ];
  const lib = store.get().library || [];
  if (lib.length) {
    items.push({ sep: true });
    items.push({ kind: "label", label: "Bibliothèque" });
    for (const item of lib) {
      items.push({
        label: `${item.kind === "layout" ? "Mise en page · " : ""}${item.name || "Sans nom"}`,
        onClick: () => applyLibrary(item.id, iso),
        side: {
          label: nom,
          onClick: () => applyLibraryWeekday(item.id, date),
        },
      });
    }
  }
  return items;
}

function openDayMenu(iso, date, e) {
  openContextMenu(e, dayMenuItems(iso, date));
}

function openStyleMenu(ev, e) {
  const s = store.get();
  const themes = s.style?.themes || [];
  const active = ev.styleId || s.style?.activeId;
  openContextMenu(e, [
    {
      label: (ev.hideTexts || ev.imageHasInfo) ? "Réafficher les textes" : "Masquer les textes",
      onClick: () => {
        const hidden = !!(ev.hideTexts || ev.imageHasInfo);
        store.upsertEvent({ ...ev, hideTexts: !hidden, imageHasInfo: hidden ? false : ev.imageHasInfo });
      },
    },
    { sep: true },
    { kind: "label", label: "Style" },
    {
      label: `Global${ev.styleId ? "" : " ✓"}`,
      onClick: () => store.upsertEvent({ ...ev, styleId: null }),
    },
    ...themes.map((t) => ({
      label: `${t.name}${t.id === active ? " ✓" : ""}`,
      onClick: () => store.upsertEvent({ ...ev, styleId: t.id }),
    })),
  ]);
}

function eventBadges(ev) {
  const s = store.get();
  const custom = !!(ev.styleId && ev.styleId !== s.style?.activeId);
  const hide = !!(ev.hideTexts || ev.imageHasInfo);
  const theme = custom ? themeOf(s, ev) : null;
  const mark = hide || custom;
  return h("div", {
    class: `ev-badges${mark ? " has-mark" : ""}`,
    onClick: (e) => e.stopPropagation(),
    onPointerdown: (e) => e.stopPropagation(),
    onContextmenu: (e) => e.stopPropagation(),
  },
    h("button", {
      type: "button",
      class: `ev-badge${hide ? " is-on" : ""}`,
      tip: hide ? "Textes masqués. Cliquer pour les réafficher." : "Masquer titre, date et heure.",
      onClick: (e) => {
        e.stopPropagation();
        const next = !hide;
        store.upsertEvent({ ...ev, hideTexts: next, imageHasInfo: next ? ev.imageHasInfo : false });
      },
    }, h("span", { class: "letter-off" }, "A")),
    h("button", {
      type: "button",
      class: `ev-badge${custom ? " is-on" : ""}`,
      tip: custom ? `Style : ${theme?.name || ""}` : "Choisir un style.",
      onClick: (e) => {
        e.stopPropagation();
        openStyleMenu(ev, e);
      },
    }, custom ? (theme?.name || "S").slice(0, 1).toUpperCase() : "◆"),
  );
}

function eventMenu(ev, e) {
  e.stopPropagation();
  openContextMenu(e, [
    { label: "Ouvrir", onClick: () => store.featureOn("editor") && openEventEditor(ev) },
    { label: (ev.hideTexts || ev.imageHasInfo) ? "Réafficher les textes" : "Masquer les textes", onClick: () => {
      const hidden = !!(ev.hideTexts || ev.imageHasInfo);
      store.upsertEvent({ ...ev, hideTexts: !hidden, imageHasInfo: hidden ? false : ev.imageHasInfo });
    } },
    { label: "Style…", onClick: () => openStyleMenu(ev, e) },
    { label: `${tousLesLabel(parseISODate(ev.date))} du mois`, onClick: () => repeatEventWeekdays(ev) },
    store.featureOn("library")
      ? { label: "Sauvegarder dans la bibliothèque", onClick: () => saveEventToLibrary(ev) }
      : null,
    store.featureOn("library")
      ? { label: "Enregistrer la mise en page", onClick: () => {
          store.upsertLibrary(eventToLayoutItem(ev));
          toast("Mise en page enregistrée");
        } }
      : null,
    { label: "Dupliquer", onClick: () => duplicateEvent(ev) },
    { sep: true },
    {
      label: "Supprimer",
      danger: true,
      onClick: () => {
        if (!confirm("Supprimer cet événement ?")) return;
        store.removeEvent(ev.id);
        toast("Événement supprimé");
      },
    },
  ].filter(Boolean));
}

function bindDayDrop(el, iso) {
  el.addEventListener("dragover", (e) => {
    e.preventDefault();
    el.classList.add("drop-over");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drop-over"));
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    el.classList.remove("drop-over");
    const libId = e.dataTransfer.getData("application/x-sert-library");
    if (libId) {
      applyLibrary(libId, iso);
      return;
    }
    const file = e.dataTransfer.files?.[0];
    const t = file?.type || "";
    if (file && (t.startsWith("image/") || t.startsWith("video/"))) {
      uploadFile(file)
        .then((rec) => {
          const title = file.name.replace(/\.[^.]+$/, "");
          if (isVideoMime(rec.mime) || t.startsWith("video/")) {
            createOn(iso, {
              videoId: rec.id,
              videoMime: rec.mime,
              showMedia: "video",
              clipStart: 0,
              clipDur: VIDEO_CLIP_MAX,
              title,
            });
          } else {
            createOn(iso, { imageId: rec.id, imageMime: rec.mime, showMedia: "image", title });
          }
        })
        .catch((err) => toast(err.message, "err"));
    }
  });
}

function paint() {
  const root = document.getElementById("agenda-root");
  if (!root) return;
  const ag = settings();
  const weekStartsOn = ag.weekStartsOn ?? 1;
  const showWeekends = ag.showWeekends !== false;
  const today = new Date();

  zoom = zoomOf(ag.zoom ?? zoom);
  const head = h("header", { class: "view-head" },
    h("div", {},
      h("h1", {}, mode === "month" ? formatMonthTitle(cursor) : weekTitle(cursor, weekStartsOn)),
    ),
    h("div", { class: "head-actions" },
      h("div", { class: "seg" },
        h("button", { type: "button", class: mode === "month" ? "is-on" : "", onClick: () => { mode = "month"; paint(); } }, "Mois"),
        h("button", { type: "button", class: mode === "week" ? "is-on" : "", onClick: () => { mode = "week"; paint(); } }, "Semaine"),
      ),
      h("div", { class: "zoom-ctrl", tip: "Agrandir ou rétrécir l'agenda. Ctrl + molette, Ctrl 0 pour 100 %." },
        h("button", {
          type: "button",
          class: "icon-btn",
          id: "ag-zoom-out",
          tip: "Rétrécir",
          disabled: zoom <= ZOOM_MIN ? true : undefined,
          onClick: () => setZoom(zoom - ZOOM_STEP),
        }, "−"),
        h("button", {
          type: "button",
          class: "zoom-val",
          id: "ag-zoom-val",
          tip: "Remettre à 100 %",
          onClick: () => setZoom(100),
        }, `${zoom} %`),
        h("button", {
          type: "button",
          class: "icon-btn",
          id: "ag-zoom-in",
          tip: "Agrandir",
          disabled: zoom >= ZOOM_MAX ? true : undefined,
          onClick: () => setZoom(zoom + ZOOM_STEP),
        }, "+"),
      ),
      h("div", { class: "head-nav" },
        h("button", { type: "button", class: "btn ghost chev", tip: "Mois précédent", onClick: () => shift(-1) }, "‹"),
        h("button", { type: "button", class: "btn ghost", onClick: () => { cursor = new Date(); paint(); } }, "Aujourd'hui"),
        h("button", { type: "button", class: "btn ghost chev", tip: "Mois suivant", onClick: () => shift(1) }, "›"),
      ),
      store.featureOn("library")
        ? h("button", { type: "button", class: "btn talk ghost", onClick: () => navigate("library") }, ico("folder"), "Modèles")
        : null,
    ),
  );

  const online = pack.isPublicHttps();
  if (online && !pack.shareUrl()) {
    pack.ensure(store.get()).then(() => {
      if (document.getElementById("agenda-root")) paint();
    }).catch(() => {});
  }
  if (!online && !lanCache) {
    lanInfo().then((info) => {
      lanCache = info || { url: pageUrl(), loop: true };
      if (document.getElementById("agenda-root")) paint();
    }).catch(() => {
      lanCache = { url: pageUrl(), loop: true };
    });
  }
  const shareUrl = online ? (pack.shareUrl() || pageUrl()) : (lanCache?.url || pageUrl());
  const share = h("section", { class: "home-share" },
    shareVisual(shareUrl, { loop: online ? !pack.shareUrl() : !lanCache?.lan, online }),
    shareBar(shareUrl),
    store.featureOn("media")
      ? h("div", { class: "talk-grid" },
        h("button", {
          type: "button",
          class: "talk-tile",
          onClick: () => navigate("media"),
        },
          h("span", { class: "picto picto-media", "aria-hidden": "true" }),
          h("strong", {}, "Ajouter des photos"),
          h("em", {}, "Pub, menu, vidéo — glissez-les ici"),
        ),
      )
      : null,
  );

  const body = mode === "month"
    ? renderMonth(today, weekStartsOn, showWeekends)
    : renderWeek(today, weekStartsOn, ag);

  const hint = store.events().length
    ? null
    : h("p", { class: "lede home-empty" }, ico("plus"), " Touchez + sur un jour pour poser une image.");
  root.replaceChildren(...[head, share, hint, body].filter(Boolean));
}

function shift(dir) {
  if (mode === "month") cursor = new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
  else cursor = addDays(cursor, dir * 7);
  paint();
}

function weekTitle(date, weekStartsOn) {
  const a = startOfWeek(date, weekStartsOn);
  const b = endOfWeek(date, weekStartsOn);
  return `${a.getDate()} – ${b.getDate()} ${formatMonthTitle(b)}`;
}

function dowLabels(weekStartsOn, showWeekends) {
  const labels = [];
  for (let i = 0; i < 7; i++) {
    const idx = (weekStartsOn + i) % 7;
    if (!showWeekends && (idx === 0 || idx === 6)) continue;
    labels.push(JOURS_COURT[idx]);
  }
  return labels;
}

function visibleDay(date, showWeekends) {
  if (showWeekends) return true;
  const d = date.getDay();
  return d !== 0 && d !== 6;
}

function renderMonth(today, weekStartsOn, showWeekends) {
  const matrix = monthMatrix(cursor, weekStartsOn);
  const inMonth = cursor.getMonth();
  const grid = h("div", {
    class: `month-grid ${showWeekends ? "d7" : "d5"}`,
    style: { zoom: String(zoom / 100) },
  });
  for (const label of dowLabels(weekStartsOn, showWeekends)) {
    grid.append(h("div", { class: "dow" }, label));
  }
  for (const week of matrix) {
    for (const day of week) {
      if (!visibleDay(day, showWeekends)) continue;
      const iso = toISODate(day);
      const list = eventsOn(iso);
      const cell = h("div", {
        class: `day-cell ${day.getMonth() !== inMonth ? "out" : ""} ${isSameDay(day, today) ? "is-today" : ""}`,
        onContextmenu: (e) => {
          if (e.target.closest(".event-card")) return;
          openDayMenu(iso, day, e);
        },
      });
      cell.append(
        h("div", { class: "day-top" },
          h("div", { class: "row" },
            h("button", {
              type: "button",
              class: "day-num",
              onClick: (e) => openDayMenu(iso, day, e),
              tip: "Ajouter un événement, tous les jeudis du mois, ou un modèle.",
            }, String(day.getDate())),
            list.length > 1 ? h("span", { class: "day-count" }, String(list.length)) : null,
          ),
          h("button", {
            type: "button",
            class: "day-add",
            tip: "Ajouter un événement ou un modèle sur ce jour.",
            onClick: (e) => openDayMenu(iso, day, e),
          }, "+"),
        ),
      );
      const stack = h("div", { class: "day-events" });
      const compact = list.length > 2;
      const tiny = list.length > 4;
      for (const ev of list) stack.append(eventCard(ev, compact, tiny));
      cell.append(stack);
      bindDayDrop(cell, iso);
      grid.append(cell);
    }
  }
  return h("div", { class: "month-wrap" }, grid);
}

function previewEvent(ev) {
  if (!ev?.imageId && !ev?.videoId) return ev;
  return {
    ...ev,
    imageFit: "cover",
    imageTransform: { scaleX: 1, scaleY: 1, x: 50, y: 50 },
  };
}

function eventCard(ev, compact = false, tiny = false) {
  const state = store.get();
  const slide = h("div", { class: "slide mini" });
  renderSlide(slide, withVenue(previewEvent(ev), state.agenda), {
    playback: true,
    anim: withEventAnim(state, ev),
    playMedia: false,
  });
  const cap = ev.allDay ? ev.title : `${formatEventWhen(ev)} ${ev.title}`.trim();
  return h("button", {
    type: "button",
    class: `event-card${ev.isCurrent ? " is-live" : ""}${tiny ? " is-tiny" : compact ? " is-compact" : ""}`,
    onClick: (e) => {
      e.stopPropagation();
      if (store.featureOn("editor")) openEventEditor(ev);
    },
    onContextmenu: (e) => eventMenu(ev, e),
  }, slide, eventBadges(ev), h("span", { class: "event-card-cap" }, cap));
}

function renderWeek(today, weekStartsOn, ag) {
  const start = startOfWeek(cursor, weekStartsOn);
  const days = [];
  for (let i = 0; i < 7; i++) days.push(addDays(start, i));
  const dayStart = minutesOf(ag.dayStart || "08:00");
  const dayEnd = minutesOf(ag.dayEnd || "23:00");
  const span = Math.max(60, dayEnd - dayStart);
  const hours = [];
  for (let m = dayStart; m < dayEnd; m += 60) hours.push(m);

  const table = h("div", { class: "week-grid", style: { "--cols": String(days.length), zoom: String(zoom / 100) } });
  const heads = h("div", { class: "week-heads", style: { "--cols": String(days.length) } });
  heads.append(h("div", { class: "week-corner" }));
  for (const d of days) {
    const iso = toISODate(d);
    const n = eventsOn(iso).length;
    heads.append(
      h("div", { class: `week-head ${isSameDay(d, today) ? "is-today" : ""}` },
        h("strong", {}, String(d.getDate())),
        h("span", {}, formatDayShort(d)),
        n > 1 ? h("span", { class: "day-count" }, String(n)) : null,
        h("button", {
          type: "button",
          class: "day-add week-add",
          tip: "Ajouter un événement ou un modèle sur ce jour.",
          onClick: (e) => openDayMenu(iso, d, e),
        }, "+"),
      ),
    );
  }
  table.append(heads);
  const body = h("div", { class: "week-body", style: { "--cols": String(days.length) } });
  const gutter = h("div", { class: "week-gutter" });
  for (const m of hours) {
    gutter.append(h("div", { class: "hour" }, `${String(Math.floor(m / 60)).padStart(2, "0")}:00`));
  }
  body.append(gutter);
  for (const d of days) {
    const iso = toISODate(d);
    const col = h("div", { class: "week-col" });
    for (const m of hours) col.append(h("div", { class: "hour-slot" }));
    const dayEvents = eventsOn(iso);
    if (!dayEvents.length) {
      col.append(h("button", {
        type: "button",
        class: "day-add week-col-add",
        tip: "Ajouter un événement ou un modèle sur ce jour.",
        onClick: (e) => {
          e.stopPropagation();
          openDayMenu(iso, d, e);
        },
      }, "+"));
    }
    for (const ev of dayEvents) {
      const a = ev.allDay ? dayStart : minutesOf(ev.start || ag.dayStart);
      const b = ev.allDay
        ? dayStart + 60
        : ev.end
          ? minutesOf(ev.end)
          : minutesOf(ev.start || ag.dayStart) + 60;
      const top = ((Math.max(a, dayStart) - dayStart) / span) * 100;
      const height = (Math.max(30, Math.min(b, dayEnd) - Math.max(a, dayStart)) / span) * 100;
      const slide = h("div", { class: "slide week-slide" });
      renderSlide(slide, withVenue(previewEvent(ev), store.get().agenda), {
        playback: true,
        anim: withEventAnim(store.get(), ev),
        playMedia: false,
      });
      const card = h("button", {
        type: "button",
        class: `week-event${ev.isCurrent ? " is-live" : ""}`,
        style: { top: `${top}%`, height: `${Math.max(height, 12)}%` },
        onClick: () => store.featureOn("editor") && openEventEditor(ev),
        onContextmenu: (e) => eventMenu(ev, e),
      });
      card.append(
        slide,
        eventBadges(ev),
        h("div", { class: "week-cap" },
          h("strong", {}, ev.title),
          h("span", {}, formatEventWhen(ev)),
        ),
      );
      col.append(card);
    }
    col.addEventListener("click", (e) => {
      if (e.target === col || e.target.classList.contains("hour-slot")) openDayMenu(iso, d, e);
    });
    col.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".week-event")) return;
      openDayMenu(iso, d, e);
    });
    bindDayDrop(col, iso);
    body.append(col);
  }
  table.append(body);
  return h("div", { class: "week-wrap" }, table);
}

export const feature = {
  id: "agenda",
  title: "Agenda",
  icon: "▦",
  nav: true,
  order: 10,
  mount(stage) {
    if (new URLSearchParams(location.search).get("mode") === "week") mode = "week";
    zoom = zoomOf(store.get().agenda?.zoom);
    const root = h("div", { id: "agenda-root", class: "view agenda-view" });
    stage.replaceChildren(root);
    paint();
    snap = snapAgenda(store.get());
    root.addEventListener("wheel", onZoomWheel, { passive: false });
    window.addEventListener("keydown", onZoomKey);
    unsub = store.subscribe(() => {
      if (!document.getElementById("agenda-root")) return;
      const s = store.get();
      const z = zoomOf(s.agenda?.zoom);
      if (z !== zoom) zoom = z;
      const next = snapAgenda(s);
      if (next === snap) {
        applyZoomStyle();
        updateZoomUi();
        return;
      }
      snap = next;
      paint();
    });
  },
  unmount() {
    unsub?.();
    unsub = null;
    window.removeEventListener("keydown", onZoomKey);
  },
};

export function getAgendaCursor() {
  return new Date(cursor);
}

export function getAgendaMode() {
  return mode;
}
