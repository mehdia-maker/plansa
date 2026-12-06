/** Copie locale dans le navigateur. Pas un disque cloud : seulement les médias du diaporama. */
import { uid } from "./id.js";

const DB_NAME = "agendact-vault";
const DB_VER = 1;
const MAX_FILE = 25 * 1024 * 1024;
const MAX_BYTES = 150 * 1024 * 1024;
const MAX_FILES = 40;
const OK_MIME = /^(image\/(jpeg|jpg|png|webp|gif)|video\/(mp4|webm|quicktime))$/i;

let db = null;
const blobUrls = new Map();

export function okMediaMime(t) {
  const m = String(t || "").split(";")[0].trim().toLowerCase();
  return OK_MIME.test(m === "image/jpg" ? "image/jpeg" : m);
}

export function mediaIdsOf(state) {
  const ids = new Set();
  const add = (id) => { if (id) ids.add(id); };
  const walk = (list) => {
    for (const item of list || []) {
      add(item.imageId);
      add(item.videoId);
      for (const o of item.overlays || []) add(o.imageId);
      for (const st of item.stamps || []) add(st.imageId);
    }
  };
  walk(state?.events);
  walk(state?.media);
  walk(state?.library);
  walk(state?.animation?.stamps);
  for (const t of state?.style?.themes || []) walk(t.stamps);
  return [...ids];
}

function timeout(ms, label = "timeout") {
  return new Promise((_, rej) => setTimeout(() => rej(new Error(label)), ms));
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("kv")) d.createObjectStore("kv");
      if (!d.objectStoreNames.contains("files")) d.createObjectStore("files", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB"));
  });
}

function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error("coffre fermé"));
      return;
    }
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const vault = {
  maxFile: MAX_FILE,
  maxBytes: MAX_BYTES,
  maxFiles: MAX_FILES,
  ready() {
    return !!db;
  },
  cachedUrl(id) {
    return (id && blobUrls.get(id)) || "";
  },
  async open() {
    if (db) return db;
    try {
      db = await Promise.race([openDb(), timeout(800)]);
    } catch {
      db = null;
    }
    return db;
  },
  async loadState() {
    if (!db) return null;
    try {
      const raw = await tx("kv", "readonly", (s) => s.get("state"));
      return raw && typeof raw === "object" ? raw : null;
    } catch {
      return null;
    }
  },
  async saveState(state) {
    if (!db) await this.open();
    if (!db) return state;
    await tx("kv", "readwrite", (s) => s.put(state, "state"));
    const keep = new Set(mediaIdsOf(state));
    const all = await tx("files", "readonly", (s) => s.getAll());
    for (const rec of all || []) {
      if (keep.has(rec.id)) continue;
      await tx("files", "readwrite", (s) => s.delete(rec.id));
      const prev = blobUrls.get(rec.id);
      if (prev) URL.revokeObjectURL(prev);
      blobUrls.delete(rec.id);
    }
    return state;
  },
  async usage() {
    if (!db) return { files: 0, bytes: 0 };
    const all = await tx("files", "readonly", (s) => s.getAll()).catch(() => []);
    const bytes = (all || []).reduce((n, r) => n + (Number(r.size) || 0), 0);
    return { files: (all || []).length, bytes };
  },
  async assertRoom(extraBytes = 0) {
    const u = await this.usage();
    if (u.files >= MAX_FILES) {
      throw new Error("Trop de médias (40 max). Agendact n'est pas un disque : retirez-en un.");
    }
    if (u.bytes + extraBytes > MAX_BYTES) {
      throw new Error("150 Mo max sur cet appareil. Agendact n'est pas un lieu de stockage.");
    }
  },
  async putFile(file, { id } = {}) {
    const mime = file.type || "application/octet-stream";
    if (!okMediaMime(mime)) throw new Error("Image (jpg, png, webp, gif) ou vidéo (mp4, webm) uniquement");
    if (file.size > MAX_FILE) throw new Error("25 Mo max par fichier (diaporama, pas un disque)");
    if (!db) await this.open();
    if (!db) throw new Error("copie locale indisponible");
    const recId = id || uid("img");
    const existing = await tx("files", "readonly", (s) => s.get(recId)).catch(() => null);
    const extra = file.size - (existing?.size || 0);
    if (!existing) await this.assertRoom(file.size);
    else if (extra > 0) await this.assertRoom(extra);
    const blob = file instanceof Blob ? file : new Blob([file], { type: mime });
    await tx("files", "readwrite", (s) => s.put({
      id: recId,
      mime,
      name: file.name || recId,
      blob,
      size: blob.size,
    }));
    const prev = blobUrls.get(recId);
    if (prev) URL.revokeObjectURL(prev);
    const url = URL.createObjectURL(blob);
    blobUrls.set(recId, url);
    return { id: recId, name: file.name || "media", mime, url, size: blob.size };
  },
  async getBlob(id) {
    if (!id) return null;
    if (!db) await this.open();
    if (!db) return null;
    const rec = await tx("files", "readonly", (s) => s.get(id)).catch(() => null);
    return rec?.blob || null;
  },
  async blobUrl(id) {
    if (!id) return "";
    if (blobUrls.has(id)) return blobUrls.get(id);
    const blob = await this.getBlob(id);
    if (!blob) return "";
    const u = URL.createObjectURL(blob);
    blobUrls.set(id, u);
    return u;
  },
  async deleteFile(id) {
    if (!id) return { ok: true, id };
    if (db) await tx("files", "readwrite", (s) => s.delete(id)).catch(() => {});
    const prev = blobUrls.get(id);
    if (prev) URL.revokeObjectURL(prev);
    blobUrls.delete(id);
    return { ok: true, id };
  },
  async hydrate(state) {
    const ids = mediaIdsOf(state);
    await Promise.all(ids.map((id) => this.blobUrl(id).catch(() => "")));
  },
};

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl) {
  const [head, b64] = String(dataUrl || "").split(",", 2);
  if (!b64) throw new Error("fichier illisible");
  const mime = /data:([^;]+)/.exec(head)?.[1] || "application/octet-stream";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
