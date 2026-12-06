/** Google Drive = cloud du compte Google. Gratuit (15 Go). iCloud web n'existe pas sans compte Apple payant. */
import { uid } from "./id.js";
import { vault } from "./vault.js";

const LS_CLIENT = "agendact-google-client";
const LS_SESSION = "agendact-google-session";
const FOLDER_NAME = "Agendact";
const STATE_NAME = "agendact-state.json";
const SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
const MIME_EXT = {
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
};

let clientId = "";
let token = "";
let tokenExp = 0;
let profile = null;
let folderId = null;
let stateFileId = null;
let fileIndex = new Map();
let blobUrls = new Map();
const listeners = new Set();

function emit() {
  for (const fn of listeners) fn();
}

function getStoredClient() {
  return (localStorage.getItem(LS_CLIENT) || "").trim();
}

export function setClientId(id) {
  clientId = String(id || "").trim();
  if (clientId) localStorage.setItem(LS_CLIENT, clientId);
  else localStorage.removeItem(LS_CLIENT);
}

function saveSession() {
  if (!token) {
    localStorage.removeItem(LS_SESSION);
    return;
  }
  localStorage.setItem(LS_SESSION, JSON.stringify({
    token, exp: tokenExp, email: profile?.email || "", name: profile?.name || "",
  }));
}

function readSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_SESSION) || "null");
    if (!raw) return;
    if (raw.email) profile = { email: raw.email, name: raw.name || raw.email };
    if (!raw.token || !raw.exp || Date.now() > raw.exp - 30000) return;
    token = raw.token;
    tokenExp = raw.exp;
  } catch { /* */ }
}

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Google indisponible"));
    document.head.appendChild(s);
  });
}

async function loadConfig() {
  const fromLs = getStoredClient();
  if (fromLs) {
    clientId = fromLs;
    return;
  }
  try {
    const res = await fetch("/cloud.json", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    clientId = String(data.googleClientId || "").trim();
  } catch { /* */ }
}

function requestToken(prompt) {
  return new Promise((resolve, reject) => {
    if (!clientId) {
      reject(new Error("Collez l'ID client Google dans Paramètres → Cloud"));
      return;
    }
    const tc = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error) {
          reject(new Error(resp.error_description || resp.error));
          return;
        }
        token = resp.access_token;
        tokenExp = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
        saveSession();
        resolve(token);
      },
    });
    tc.requestAccessToken({ prompt: prompt || "" });
  });
}

async function ensureToken() {
  if (token && Date.now() < tokenExp - 60000) return token;
  await loadGis();
  try {
    return await requestToken(token ? "" : "consent");
  } catch (err) {
    return requestToken("consent");
  }
}

async function drive(path, opts = {}) {
  const { raw = false, headers = {}, _tried = false, ...rest } = opts;
  await ensureToken();
  const res = await fetch(`https://www.googleapis.com/drive/v3${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(rest.body && typeof rest.body === "string" ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  });
  if (res.status === 401) {
    if (_tried) throw new Error("session Google expirée");
    token = "";
    tokenExp = 0;
    await ensureToken();
    return drive(path, { raw, headers, _tried: true, ...rest });
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || res.statusText || "Drive");
  }
  if (res.status === 204) return null;
  if (raw) return res;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return res.json();
  return res;
}

async function loadProfile() {
  await ensureToken();
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return;
  const data = await res.json();
  profile = { email: data.email, name: data.name || data.email, picture: data.picture };
  saveSession();
}

async function ensureFolder() {
  if (folderId) return folderId;
  const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const data = await drive(`/files?q=${q}&fields=files(id,name)&pageSize=5`);
  folderId = data.files?.[0]?.id || null;
  if (!folderId) {
    const created = await drive("/files?fields=id", {
      method: "POST",
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
      }),
    });
    folderId = created.id;
  }
  return folderId;
}

async function refreshIndex() {
  const fid = await ensureFolder();
  const q = encodeURIComponent(`'${fid}' in parents and trashed=false`);
  const data = await drive(`/files?q=${q}&fields=files(id,name,mimeType)&pageSize=1000`);
  fileIndex = new Map();
  stateFileId = null;
  for (const f of data.files || []) {
    if (f.name === STATE_NAME) stateFileId = f.id;
    else {
      const stem = String(f.name || "").replace(/\.[^.]+$/, "");
      if (stem) fileIndex.set(stem, { id: f.id, name: f.name, mime: f.mimeType });
    }
  }
}

function extFor(mime, name = "") {
  const m = (mime || "").split(";")[0].trim().toLowerCase();
  if (MIME_EXT[m]) return MIME_EXT[m];
  const n = String(name).toLowerCase();
  const dot = n.lastIndexOf(".");
  if (dot >= 0) return n.slice(dot);
  return ".bin";
}

async function uploadBytes({ id, blob, mime, name, fileId }) {
  await ensureToken();
  const filename = `${id}${extFor(mime, name)}`;
  const meta = fileId
    ? { name: filename, mimeType: mime }
    : { name: filename, mimeType: mime, parents: [await ensureFolder()] };
  const boundary = `ag_${Date.now()}`;
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime || "application/octet-stream"}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  const headB = new TextEncoder().encode(head);
  const tailB = new TextEncoder().encode(tail);
  const raw = blob instanceof Blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array(blob);
  const body = new Uint8Array(headB.length + raw.length + tailB.length);
  body.set(headB, 0);
  body.set(raw, headB.length);
  body.set(tailB, headB.length + raw.length);
  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";
  const res = await fetch(url, {
    method: fileId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || "envoi Drive impossible");
  }
  const rec = await res.json();
  fileIndex.set(id, { id: rec.id, name: filename, mime });
  const prev = blobUrls.get(id);
  if (prev) URL.revokeObjectURL(prev);
  blobUrls.set(id, URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob], { type: mime })));
  return rec;
}

function collectMediaIds(state) {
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

export const cloud = {
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  hasClient() {
    return !!clientId;
  },
  clientId() {
    return clientId;
  },
  isOn() {
    return !!(token && Date.now() < tokenExp);
  },
  profile() {
    return profile;
  },
  cachedUrl(id) {
    return (id && blobUrls.get(id)) || "";
  },
  async init() {
    await loadConfig();
    readSession();
    if (!token && clientId && profile?.email) {
      try {
        await Promise.race([
          (async () => {
            await loadGis();
            await requestToken("");
            await loadProfile();
            await refreshIndex();
          })(),
          new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3500)),
        ]);
      } catch { /* rester déconnecté jusqu'au clic */ }
    } else if (token) {
      try {
        await loadProfile();
        await refreshIndex();
      } catch {
        token = "";
        tokenExp = 0;
        profile = null;
        saveSession();
      }
    }
    emit();
  },
  async signIn() {
    await loadGis();
    await requestToken("consent");
    await loadProfile();
    await refreshIndex();
    emit();
    return this.loadState();
  },
  signOut() {
    if (token && window.google?.accounts?.oauth2) {
      try { window.google.accounts.oauth2.revoke(token); } catch { /* */ }
    }
    token = "";
    tokenExp = 0;
    profile = null;
    folderId = null;
    stateFileId = null;
    fileIndex = new Map();
    for (const u of blobUrls.values()) URL.revokeObjectURL(u);
    blobUrls = new Map();
    saveSession();
    emit();
  },
  async loadState() {
    await refreshIndex();
    if (!stateFileId) return null;
    const res = await drive(`/files/${stateFileId}?alt=media`, { raw: true });
    const text = await res.text();
    try {
      const data = JSON.parse(text);
      return data && typeof data === "object" ? data : null;
    } catch {
      return null;
    }
  },
  async saveState(state) {
    const blob = new Blob([JSON.stringify(state)], { type: "application/json" });
    await ensureFolder();
    if (!stateFileId) await refreshIndex();
    await uploadBytes({
      id: "agendact-state",
      blob,
      mime: "application/json",
      name: STATE_NAME,
      fileId: stateFileId,
    });
    const rec = fileIndex.get("agendact-state");
    if (rec?.id) stateFileId = rec.id;
    return state;
  },
  async putFile(file, { id } = {}) {
    const t = file.type || "application/octet-stream";
    const recId = id || uid("img");
    await uploadBytes({
      id: recId,
      blob: file,
      mime: t,
      name: file.name,
      fileId: fileIndex.get(recId)?.id,
    });
    return {
      id: recId,
      name: file.name || "media",
      mime: t,
      url: blobUrls.get(recId) || "",
      size: file.size,
    };
  },
  async uploadFile(file) {
    return this.putFile(file);
  },
  async deleteImage(id) {
    const rec = fileIndex.get(id);
    if (rec?.id) {
      try { await drive(`/files/${rec.id}`, { method: "DELETE" }); } catch { /* */ }
    }
    fileIndex.delete(id);
    const prev = blobUrls.get(id);
    if (prev) URL.revokeObjectURL(prev);
    blobUrls.delete(id);
    return { ok: true, id };
  },
  async blobUrl(id) {
    if (!id) return "";
    if (blobUrls.has(id)) return blobUrls.get(id);
    let rec = fileIndex.get(id);
    if (!rec) {
      await refreshIndex();
      rec = fileIndex.get(id);
    }
    if (!rec?.id) return "";
    const res = await drive(`/files/${rec.id}?alt=media`, { raw: true });
    const blob = await res.blob();
    const u = URL.createObjectURL(blob);
    blobUrls.set(id, u);
    return u;
  },
  async hydrate(state) {
    const ids = collectMediaIds(state);
    await Promise.all(ids.map((id) => this.blobUrl(id).catch(() => "")));
  },
  async pushLocalMedia(state) {
    const ids = collectMediaIds(state);
    for (const id of ids) {
      if (fileIndex.has(id) || blobUrls.has(id)) continue;
      try {
        let blob = await vault.getBlob(id);
        if (!blob) {
          const res = await fetch(`/api/images/${id}`);
          if (!res.ok) continue;
          blob = await res.blob();
        }
        await uploadBytes({ id, blob, mime: blob.type || "application/octet-stream", name: id });
      } catch { /* fichier déjà seulement en local */ }
    }
  },
};
