/** Lien d'agenda en ligne : même planning sur 4G et PC, sans Google.
 *  JSON + fichiers BrewPage (SDP/médias du diaporama seulement). */
import { h, toast, openModal, ico } from "./dom.js";
import { qrImg } from "./qr.js";
import { vault, mediaIdsOf, okMediaMime } from "./vault.js";

const LS = "agendact-pack";
const JSON_API = "https://brewpage.app/api/json";
const FILES_API = "https://brewpage.app/api/files";
const IMG_MAX = 5 * 1024 * 1024;
const VID_MAX = 20 * 1024 * 1024;

let ref = null;
const files = new Map();

function isLoopback() {
  const host = location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

export function isPublicHttps() {
  return location.protocol === "https:" && !isLoopback();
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

export function shareUrl() {
  if (!isOn()) return "";
  const u = new URL(location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("pack", packKey());
  return u.toString();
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
    if (rec?.url) files.set(id, rec);
  }
}

export async function init() {
  ref = fromUrl() || readLs();
  if (!isOn()) {
    ref = null;
    return;
  }
  persist();
  try {
    const doc = await readDoc();
    applyFiles(doc.files);
    syncUrl();
  } catch {
    if (fromUrl()) throw new Error("Lien d'agenda illisible ou expiré.");
    ref = null;
    persist();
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
  const res = await fetch(`${JSON_API}?ttl=30`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(doc),
  });
  if (res.status === 429) throw new Error("Service occupé. Réessayez.");
  if (!res.ok) throw new Error("Impossible de créer le lien d'agenda");
  const meta = await res.json();
  if (!meta?.id || !meta?.ownerToken) throw new Error("Impossible de créer le lien d'agenda");
  ref = { ns: meta.namespace || "my", id: meta.id, token: meta.ownerToken };
  files.clear();
  persist();
  return ref;
}

export async function ensure(state) {
  if (isOn()) return ref;
  if (!isPublicHttps()) return null;
  return create(state || {});
}

export async function loadState() {
  if (!isOn()) return null;
  const doc = await readDoc();
  applyFiles(doc.files);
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
  return (id && files.get(id)?.url) || "";
}

export function cachedUrl(id) {
  return remoteUrl(id) || vault.cachedUrl(id) || "";
}

async function pushBlob(id, blob, mime, name) {
  const type = mime || blob.type || "application/octet-stream";
  if (!okMediaMime(type)) throw new Error("Image (jpg, png, webp, gif) ou vidéo (mp4, webm) uniquement");
  const max = type.startsWith("video/") ? VID_MAX : IMG_MAX;
  if (blob.size > max) {
    throw new Error(type.startsWith("video/") ? "20 Mo max par vidéo en ligne" : "5 Mo max par image en ligne");
  }
  const file = blob instanceof File ? blob : new File([blob], name || id, { type });
  try { await vault.putFile(file, { id }); } catch { /* cache optionnel */ }
  const fd = new FormData();
  fd.append("file", file, file.name || `${id}`);
  const res = await fetch(`${FILES_API}?ttl=30`, { method: "POST", body: fd });
  if (!res.ok) throw new Error("Envoi du média impossible");
  const meta = await res.json();
  const url = fileApiUrl(meta);
  if (!url) throw new Error("Envoi du média impossible");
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

export async function addFile(file, { id } = {}) {
  await ensure();
  const recId = id || undefined;
  const local = await vault.putFile(file, recId ? { id: recId } : {}).catch(() => null);
  const useId = local?.id || recId;
  if (!useId) throw new Error("import impossible");
  const blob = file instanceof Blob ? file : local && await vault.getBlob(useId);
  await pushBlob(useId, blob || file, file.type, file.name);
  if (isOn()) {
    const doc = await readDoc().catch(() => ({ state: {}, files: {} }));
    doc.files = Object.fromEntries(files);
    doc.ts = Date.now();
    if (doc.state == null) doc.state = {};
    await writeDoc(doc);
  }
  return { id: useId, name: file.name || "media", mime: file.type, url: remoteUrl(useId) || local?.url, size: file.size };
}

export async function putBlob(id, blob, mime, name) {
  await ensure();
  return pushBlob(id, blob, mime, name);
}

export async function readBlob(id) {
  const url = remoteUrl(id);
  if (url) {
    try {
      const res = await fetch(url);
      if (res.ok) return res.blob();
    } catch { /* */ }
  }
  return vault.getBlob(id);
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
  if (!isPublicHttps() && !isOn()) {
    throw new Error("Ouvrez l'adresse publique https pour lier le téléphone et le PC.");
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
  if (!url) throw new Error("Lien d'agenda indisponible");
  return url;
}

export function openShareModal() {
  const qrWrap = h("div", { class: "pair-qr-wrap" });
  const linkEl = h("input", { type: "text", readOnly: true, value: "Préparation du lien…", class: "pair-link" });
  const hint = h("p", { class: "lede" }, "Scannez le carré. C'est votre planning, même si le PC est éteint.");
  const body = h("div", { class: "col pair-send" },
    hint,
    qrWrap,
    h("div", { class: "row wrap" },
      h("button", {
        type: "button",
        class: "btn talk primary",
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(linkEl.value);
            toast("Prêt à coller sur le téléphone");
          } catch {
            linkEl.select();
            toast("Copiez le lien");
          }
        },
      }, ico("copy"), "Copier"),
    ),
    h("details", { class: "share-more" },
      h("summary", {}, "Autre moyen"),
      linkEl,
    ),
  );
  openModal({
    title: "Même agenda partout",
    body,
    width: "480px",
    actions: [{ label: "Fermer", kind: "ghost" }],
  });
  (async () => {
    try {
      const { store } = await import("./store.js");
      const url = await shareOrCreate(store.get());
      linkEl.value = url;
      try {
        qrWrap.replaceChildren(qrImg(url, { size: 240, alt: "Carré à scanner", class: "pair-qr" }));
      } catch {
        qrWrap.replaceChildren(h("p", { class: "muted" }, "Copiez le lien ci-dessous."));
      }
    } catch (err) {
      linkEl.value = "";
      toast(err.message || "lien impossible", "err");
    }
  })();
}
