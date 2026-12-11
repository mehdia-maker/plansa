/** Lien d'agenda en ligne : même planning sur 4G et PC, sans Google.
 *  JSON + fichiers BrewPage (SDP/médias du diaporama seulement). */
import { h, toast, openModal } from "./dom.js";
import { qrImg } from "./qr.js";
import { urlField } from "./pair.js";
import { uid } from "./id.js";
import { vault, mediaIdsOf, okMediaMime } from "./vault.js";

const LS = "agendact-pack";
const JSON_API = "https://brewpage.app/api/json";
const FILES_API = "https://brewpage.app/api/files";
const IMG_MAX = 5 * 1024 * 1024;
const VID_MAX = 20 * 1024 * 1024;
const JSON_BYTES = 720000;
const DEFAULT_PUBLIC = "https://agendact.onrender.com/";

let ref = null;
const files = new Map();
let publicBase = DEFAULT_PUBLIC;
const shareListeners = new Set();
let keepTimer = 0;
let keepGetState = null;
let nudgeBusy = false;

function isLoopback() {
  const host = location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

export function isPublicHttps() {
  return location.protocol === "https:" && !isLoopback();
}

function filesApiAllowed() {
  const host = location.hostname;
  return host === "brewpage.app" || host.endsWith(".brewpage.app");
}

export function isOn() {
  return !!(ref?.id && ref?.token);
}

function parseRef(raw) {
  const parts = String(raw || "").trim().split(".");
  if (parts.length < 3) return null;
  const ns = parts[0];
  const id = parts[1];
  const token = parts.slice(2).join(".");
  if (!ns || !id || !token) return null;
  return { ns, id, token };
}

export function fromUrl() {
  return parseRef(new URLSearchParams(location.search).get("pack"));
}

function readLs() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS) || "null");
    if (raw?.id && raw?.token) return raw;
  } catch { /* */ }
  return null;
}

function persist() {
  if (!isOn()) localStorage.removeItem(LS);
  else localStorage.setItem(LS, JSON.stringify(ref));
}

export function packKey() {
  if (!isOn()) return "";
  return `${ref.ns}.${ref.id}.${ref.token}`;
}

export function publicUrl() {
  return String(publicBase || DEFAULT_PUBLIC).replace(/\/?$/, "/");
}

export function shareUrl() {
  const u = new URL(publicUrl());
  if (isOn()) u.searchParams.set("pack", packKey());
  return u.toString();
}

/** Lien du QR : ouvre la page de synchronisation (Paramètres → Appareils) avec ce planning. */
export function syncPageUrl() {
  const u = new URL(shareUrl());
  u.searchParams.set("view", "settings");
  u.searchParams.set("sync", "1");
  return u.toString();
}

const QR_SHOWN = "agendact-qr-shown";

/** Le QR a-t-il déjà été généré (bouton) pour ce planning, sur cet appareil ? */
export function qrShown() {
  if (!isOn()) return false;
  try { return localStorage.getItem(QR_SHOWN) === packKey(); } catch { return false; }
}

export function setQrShown(on) {
  try {
    if (on && isOn()) localStorage.setItem(QR_SHOWN, packKey());
    else localStorage.removeItem(QR_SHOWN);
  } catch { /* stockage indisponible */ }
}

function emitShare() {
  const url = shareUrl();
  for (const fn of shareListeners) {
    try { fn(url); } catch { /* */ }
  }
}

export function watchShare(fn) {
  shareListeners.add(fn);
  fn(shareUrl());
  return () => shareListeners.delete(fn);
}

export async function loadPublicBase() {
  try {
    const r = await fetch("host.json", { cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    if (/^https:\/\//i.test(j?.url || "")) publicBase = String(j.url).replace(/\/?$/, "/");
  } catch { /* défaut agendact.onrender.com */ }
}

export async function nudgeShare(state) {
  if (nudgeBusy) {
    emitShare();
    return shareUrl();
  }
  nudgeBusy = true;
  try {
    await ensure(state);
    if (isOn() && state) {
      try { await saveState(state); } catch { /* lien déjà valable */ }
    }
    emitShare();
  } catch {
    emitShare();
  } finally {
    nudgeBusy = false;
  }
  return shareUrl();
}

export function startKeepAlive(getState) {
  keepGetState = getState;
  if (keepTimer) return;
  nudgeShare(typeof getState === "function" ? getState() : null);
  keepTimer = setInterval(() => {
    nudgeShare(typeof keepGetState === "function" ? keepGetState() : null);
  }, 45000);
}

export function stopKeepAlive() {
  if (keepTimer) {
    clearInterval(keepTimer);
    keepTimer = 0;
  }
}

export function withQuery(href) {
  if (!isOn()) return href;
  try {
    const u = new URL(href, location.href);
    u.searchParams.set("pack", packKey());
    if (/^https?:/i.test(href)) return u.toString();
    return u.pathname + u.search + u.hash;
  } catch {
    return href;
  }
}

export function syncUrl() {
  if (!isOn() || !isPublicHttps()) return;
  const u = new URL(location.href);
  if (u.searchParams.get("pack") === packKey()) return;
  u.searchParams.set("pack", packKey());
  history.replaceState({}, "", u.pathname + u.search + u.hash);
}

function hasAgenda(state) {
  if (!state) return false;
  if ((state.events || []).length || (state.media || []).length || (state.library || []).length) return true;
  return mediaIdsOf(state).length > 0;
}

function fileApiUrl(meta) {
  const ns = meta.namespace || "my";
  const id = meta.id;
  return meta.ownerLink || `${FILES_API}/${ns}/${id}`;
}

function bytesToB64(bytes) {
  const chunk = 0x8000;
  let s = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

function b64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function compressImage(blob) {
  if (typeof createImageBitmap !== "function") return blob;
  let bmp;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    return blob;
  }
  try {
    const s = Math.min(1, 1920 / bmp.width, 1080 / bmp.height);
    const w = Math.max(1, Math.round(bmp.width * s));
    const h = Math.max(1, Math.round(bmp.height * s));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bmp, 0, 0, w, h);
    for (const q of [0.82, 0.7, 0.55, 0.4, 0.28]) {
      const out = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", q));
      if (out && out.size <= JSON_BYTES) return out;
    }
    return blob;
  } finally {
    bmp.close?.();
  }
}

async function postJsonMedia(id, blob, mime, name) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const body = JSON.stringify({
    v: 1,
    app: "agendact-media",
    id,
    mime,
    name: name || id,
    data: bytesToB64(bytes),
  });
  if (body.length > 1048576) throw new Error("média trop lourd pour l'envoi en ligne");
  const res = await fetch(`${JSON_API}?ttl=30`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body,
  });
  if (!res.ok) throw new Error("Envoi du média impossible");
  const meta = await res.json();
  if (!meta?.id) throw new Error("Envoi du média impossible");
  return {
    jsonNs: meta.namespace || "my",
    jsonId: meta.id,
    mime,
    name: name || id,
    size: blob.size,
  };
}

async function blobFromRec(rec) {
  if (rec?.jsonNs && rec?.jsonId) {
    const res = await fetch(`${JSON_API}/${encodeURIComponent(rec.jsonNs)}/${encodeURIComponent(rec.jsonId)}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const doc = await res.json();
    if (!doc?.data) return null;
    return new Blob([b64ToBytes(doc.data)], { type: doc.mime || rec.mime || "application/octet-stream" });
  }
  if (rec?.url && filesApiAllowed()) {
    try {
      const res = await fetch(rec.url);
      if (res.ok) return res.blob();
    } catch { /* /api/files refuse l'origine Render */ }
  }
  return null;
}

async function hydrateFiles() {
  await vault.open();
  await Promise.all([...files.entries()].map(async ([id, rec]) => {
    try {
      if (await vault.getBlob(id)) {
        await vault.blobUrl(id);
        return;
      }
      const blob = await blobFromRec(rec);
      if (!blob) return;
      const mime = rec.mime || blob.type || "application/octet-stream";
      await vault.putFile(new File([blob], rec.name || id, { type: mime }), { id });
    } catch { /* média optionnel */ }
  }));
}

async function readDoc() {
  const res = await fetch(`${JSON_API}/${encodeURIComponent(ref.ns)}/${encodeURIComponent(ref.id)}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (res.status === 404 || res.status === 410) throw new Error("Lien d'agenda expiré. Recréez-le sur le téléphone.");
  if (!res.ok) throw new Error("Agenda en ligne indisponible");
  return res.json();
}

async function writeDoc(doc) {
  const res = await fetch(`${JSON_API}/${encodeURIComponent(ref.ns)}/${encodeURIComponent(ref.id)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Owner-Token": ref.token,
    },
    body: JSON.stringify(doc),
  });
  if (!res.ok) throw new Error("Enregistrement en ligne impossible");
}

function applyFiles(map) {
  files.clear();
  for (const [id, rec] of Object.entries(map || {})) {
    if (rec?.url || rec?.jsonId) files.set(id, rec);
  }
}

export async function init() {
  await loadPublicBase();
  ref = fromUrl() || readLs();
  if (!isOn()) {
    ref = null;
    emitShare();
    return;
  }
  persist();
  try {
    const doc = await readDoc();
    applyFiles(doc.files);
    await hydrateFiles();
    syncUrl();
    emitShare();
  } catch {
    if (fromUrl()) throw new Error("Lien d'agenda illisible ou expiré.");
    ref = null;
    persist();
    emitShare();
  }
}

export function stripUrl() {
  syncUrl();
}

export async function create(state) {
  const doc = {
    v: 1,
    app: "agendact",
    state: state && typeof state === "object" ? state : {},
    files: {},
    ts: Date.now(),
  };
  let res;
  try {
    res = await fetch(`${JSON_API}?ttl=365`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(doc),
    });
  } catch {
    throw new Error("Réseau indisponible. Réessayez.");
  }
  if (res.status === 429) throw new Error("Service occupé. Réessayez.");
  if (!res.ok) throw new Error("Impossible de créer le lien d'agenda");
  const meta = await res.json();
  if (!meta?.id || !meta?.ownerToken) throw new Error("Impossible de créer le lien d'agenda");
  ref = { ns: meta.namespace || "my", id: meta.id, token: meta.ownerToken };
  files.clear();
  persist();
  emitShare();
  return ref;
}

export async function ensure(state) {
  if (isOn()) return ref;
  return create(state || {});
}

export async function loadState() {
  if (!isOn()) return null;
  const doc = await readDoc();
  applyFiles(doc.files);
  await hydrateFiles();
  return doc.state && typeof doc.state === "object" ? doc.state : {};
}

export async function saveState(state) {
  if (!isOn()) return state;
  const keep = new Set(mediaIdsOf(state));
  for (const id of [...files.keys()]) {
    if (!keep.has(id)) files.delete(id);
  }
  await writeDoc({
    v: 1,
    app: "agendact",
    state,
    files: Object.fromEntries(files),
    ts: Date.now(),
  });
  try { await vault.saveState(state); } catch { /* cache local */ }
  return state;
}

export function remoteUrl(id) {
  const rec = id && files.get(id);
  if (!rec || rec.jsonId) return "";
  return rec.url || "";
}

export function cachedUrl(id) {
  return vault.cachedUrl(id) || remoteUrl(id) || "";
}

async function rememberFiles() {
  if (!isOn()) return;
  const doc = await readDoc().catch(() => ({ state: {}, files: {} }));
  doc.files = Object.fromEntries(files);
  doc.ts = Date.now();
  if (doc.state == null) doc.state = {};
  await writeDoc(doc);
}

async function pushBlob(id, blob, mime, name) {
  const type = mime || blob.type || "application/octet-stream";
  if (!okMediaMime(type)) throw new Error("Image (jpg, png, webp, gif) ou vidéo (mp4, webm) uniquement");
  if (type.startsWith("video/") && blob.size > VID_MAX) {
    throw new Error("20 Mo max par vidéo en ligne");
  }
  const file = blob instanceof File ? blob : new File([blob], name || id, { type });
  try { await vault.putFile(file, { id }); } catch { /* cache optionnel */ }

  if (filesApiAllowed() && (type.startsWith("video/") || blob.size <= IMG_MAX)) {
    try {
      const fd = new FormData();
      fd.append("file", file, file.name || `${id}`);
      const res = await fetch(`${FILES_API}?ttl=30`, { method: "POST", body: fd });
      if (res.ok) {
        const meta = await res.json();
        const url = fileApiUrl(meta);
        if (url) {
          files.set(id, {
            url,
            mime: type,
            name: file.name || id,
            size: blob.size,
            fileId: meta.id,
            fileNs: meta.namespace || "my",
          });
          return { id, name: file.name || "media", mime: type, url, size: blob.size };
        }
      }
    } catch { /* origin brewpage uniquement */ }
  }

  let payload = file;
  let payloadMime = type;
  if (type.startsWith("image/") && !/gif/i.test(type) && file.size > JSON_BYTES) {
    const compressed = await compressImage(file);
    if (compressed && compressed.size <= JSON_BYTES) {
      payload = compressed;
      payloadMime = compressed.type || "image/jpeg";
    }
  }
  if (payload.size <= JSON_BYTES) {
    const rec = await postJsonMedia(id, payload, payloadMime, file.name || id);
    files.set(id, rec);
    return { id, name: file.name || "media", mime: type, url: vault.cachedUrl(id), size: blob.size };
  }
  return { id, name: file.name || "media", mime: type, url: vault.cachedUrl(id), size: blob.size };
}

export async function addFile(file, { id } = {}) {
  await ensure();
  await vault.open();
  const recId = id || uid("img");
  const local = await vault.putFile(file, { id: recId });
  const useId = local.id;
  try {
    await pushBlob(useId, file, file.type, file.name);
    await rememberFiles();
  } catch { /* l'image reste dans le coffre de cet appareil */ }
  const url = vault.cachedUrl(useId) || local.url || remoteUrl(useId);
  if (!url) throw new Error("import impossible");
  return { id: useId, name: file.name || "media", mime: file.type, url, size: file.size };
}

export async function putBlob(id, blob, mime, name) {
  await ensure();
  const rec = await pushBlob(id, blob, mime, name);
  try { await rememberFiles(); } catch { /* coffre local déjà à jour */ }
  return rec;
}

export async function readBlob(id) {
  const fromVault = await vault.getBlob(id);
  if (fromVault) return fromVault;
  const rec = files.get(id);
  if (rec) {
    const blob = await blobFromRec(rec);
    if (blob) {
      try {
        await vault.putFile(new File([blob], rec.name || id, { type: rec.mime || blob.type }), { id });
      } catch { /* */ }
      return blob;
    }
  }
  return null;
}

export async function syncUp(state) {
  await ensure(state);
  for (const id of mediaIdsOf(state)) {
    if (files.has(id) && files.get(id).url) continue;
    const blob = await vault.getBlob(id);
    if (!blob) continue;
    try {
      await pushBlob(id, blob, blob.type, id);
    } catch (err) {
      console.error("pack media", id, err);
    }
  }
  await saveState(state);
  return shareUrl();
}

export function shouldAdopt(state) {
  return isPublicHttps() && !isOn() && hasAgenda(state);
}

export async function shareOrCreate(state) {
  if (!isOn()) {
    await ensure(state);
  }
  const st = state;
  if (!st) throw new Error("Agenda vide");
  if (!isOn()) await syncUp(st);
  else if (hasAgenda(st)) {
    for (const id of mediaIdsOf(st)) {
      if (files.has(id)) continue;
      const blob = await vault.getBlob(id);
      if (blob) await pushBlob(id, blob, blob.type, id).catch(() => {});
    }
    await saveState(st);
  }
  const url = shareUrl();
  emitShare();
  if (!url) throw new Error("Lien d'agenda indisponible");
  return url;
}

export function openShareModal() {
  const qrWrap = h("div", { class: "pair-qr-wrap share-qr is-lg" });
  const links = urlField(shareUrl());
  const hint = h("p", { class: "lede" }, "Scannez le carré, ou copiez le lien.");
  const body = h("div", { class: "col pair-send" },
    hint,
    qrWrap,
    links.box,
  );
  function show(url) {
    if (url && isOn()) url = syncPageUrl();
    links.set(url);
    try {
      qrWrap.replaceChildren(h("a", {
        href: url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: url,
      }, qrImg(url, { size: 320, alt: "Ouvrir le planning", class: "pair-qr" })));
    } catch {
      qrWrap.replaceChildren(h("p", { class: "muted" }, "Copiez le lien ci-dessous."));
    }
  }
  const unwatch = watchShare(show);
  openModal({
    title: "Même agenda partout",
    body,
    width: "480px",
    actions: [{ label: "Fermer", kind: "ghost" }],
    onClose: () => unwatch(),
  });
  (async () => {
    try {
      const { store } = await import("./store.js");
      show(await shareOrCreate(store.get()));
    } catch (err) {
      toast(err.message || "lien impossible", "err");
    }
  })();
}
