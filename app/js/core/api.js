/** HTTP local, Google Drive, ou coffre navigateur. */
import { fileToDataUrl } from "./dom.js";
import { cloud } from "./cloud.js";
import { vault, okMediaMime } from "./vault.js";
import * as pack from "./pack.js";

let localOk = null;

async function probeLocal() {
  if (localOk != null) return localOk;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 400);
    const res = await fetch("/api/health", { cache: "no-store", signal: ctrl.signal });
    clearTimeout(t);
    localOk = res.ok;
  } catch {
    localOk = false;
  }
  return localOk;
}

async function req(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error || res.statusText || "erreur réseau";
    throw new Error(msg);
  }
  return data;
}

async function uploadMedia(file, id) {
  const headers = {
    "Content-Type": file.type || "application/octet-stream",
    "X-Filename": encodeURIComponent(file.name || "media"),
  };
  if (id) headers["X-Image-Id"] = encodeURIComponent(id);
  const res = await fetch("/api/media", { method: "POST", headers, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "import impossible");
  return data;
}

function assertSlideFile(file) {
  if (!file) throw new Error("fichier manquant");
  if (!okMediaMime(file.type)) {
    throw new Error("Image (jpg, png, webp, gif) ou vidéo (mp4, webm) pour le diaporama — pas un disque de fichiers");
  }
}

async function keepLocal(file) {
  if (file.size > vault.maxFile) throw new Error("25 Mo max par fichier (diaporama, pas un disque)");
  await vault.open();
  return vault.putFile(file);
}

function uploadErr(err) {
  const m = String(err?.message || err || "");
  if (/failed to fetch|networkerror|load failed|invalid cors/i.test(m)) {
    return new Error("Image enregistrée sur cet appareil. L'envoi en ligne a échoué.");
  }
  return err instanceof Error ? err : new Error(m || "import impossible");
}

export async function uploadFile(file) {
  assertSlideFile(file);
  try {
    if (cloud.isOn()) {
      if (file.size > vault.maxFile) throw new Error("25 Mo max par fichier");
      return await cloud.uploadFile(file);
    }
    if (await probeLocal()) {
      if (file.size > 64 * 1024 * 1024) throw new Error("fichier trop lourd (64 Mo max)");
      if (file.type.startsWith("video/") || file.size > 3 * 1024 * 1024) return await uploadMedia(file);
      const data = await fileToDataUrl(file);
      return await req("/api/images", { method: "POST", body: JSON.stringify({ name: file.name, mime: file.type, data }) });
    }
    if (pack.isPublicHttps()) {
      try {
        return await pack.addFile(file);
      } catch (err) {
        try {
          return await keepLocal(file);
        } catch {
          throw uploadErr(err);
        }
      }
    }
    return await keepLocal(file);
  } catch (err) {
    throw uploadErr(err);
  }
}

export const api = {
  async prepare() {
    await probeLocal();
    await pack.init();
    if (pack.isPublicHttps() && !cloud.isOn()) {
      try {
        await pack.ensure({});
        pack.syncUrl();
      } catch { /* hors ligne : coffre navigateur */ }
    } else if (pack.fromUrl()) {
      pack.stripUrl();
    }
    if (!localOk && !cloud.isOn()) await vault.open();
  },
  hasServer() {
    return !!localOk;
  },
  where() {
    if (cloud.isOn()) return "google";
    if (pack.isOn()) return "pack";
    if (localOk) return "server";
    return "device";
  },
  health: () => req("/api/health"),
  async loadState() {
    if (cloud.isOn()) {
      const remote = await cloud.loadState();
      return remote && typeof remote === "object" ? remote : {};
    }
    if (pack.isOn()) {
      const remote = await pack.loadState();
      const packed = remote && typeof remote === "object" ? remote : {};
      const has = (s) => !!(s?.events || []).length || !!(s?.media || []).length || !!(s?.library || []).length;
      if (has(packed)) return packed;
      try {
        const local = await vault.loadState();
        if (has(local)) {
          await pack.saveState(local);
          return local;
        }
      } catch { /* coffre vide */ }
      return packed;
    }
    if (await probeLocal()) return req("/api/state");
    const local = await vault.loadState();
    return local && typeof local === "object" ? local : {};
  },
  async saveState(state) {
    if (cloud.isOn()) return cloud.saveState(state);
    if (pack.isOn()) return pack.saveState(state);
    if (await probeLocal()) return req("/api/state", { method: "PUT", body: JSON.stringify(state) });
    if (pack.isPublicHttps()) {
      await pack.ensure(state);
      return pack.saveState(state);
    }
    return vault.saveState(state);
  },
  uploadImage: (payload) => req("/api/images", { method: "POST", body: JSON.stringify(payload) }),
  uploadFile,
  async deleteImage(id) {
    if (cloud.isOn()) return cloud.deleteImage(id);
    if (await probeLocal()) return req(`/api/images/${id}`, { method: "DELETE" });
    return vault.deleteFile(id);
  },
  imageUrl: (id) => {
    if (!id) return "";
    return cloud.cachedUrl(id) || pack.cachedUrl(id) || vault.cachedUrl(id) || (localOk ? `/api/images/${id}` : "");
  },
  async readBlob(id) {
    if (!id) return null;
    const cached = cloud.cachedUrl(id) || pack.cachedUrl(id) || vault.cachedUrl(id);
    if (cached) {
      try {
        const res = await fetch(cached);
        if (res.ok) return res.blob();
      } catch { /* */ }
    }
    const fromPack = await pack.readBlob(id);
    if (fromPack) return fromPack;
    const fromVault = await vault.getBlob(id);
    if (fromVault) return fromVault;
    if (cloud.isOn()) {
      try {
        const url = await cloud.blobUrl(id);
        if (url) {
          const res = await fetch(url);
          if (res.ok) return res.blob();
        }
      } catch { /* */ }
    }
    try {
      const res = await fetch(`/api/images/${id}`);
      if (res.ok) return res.blob();
    } catch { /* */ }
    return null;
  },
  async putBlob(id, blob, mime, name) {
    const file = new File([blob], name || id, { type: mime || blob.type || "application/octet-stream" });
    assertSlideFile(file);
    if (cloud.isOn()) return cloud.putFile(file, { id });
    if (await probeLocal()) return uploadMedia(file, id);
    if (pack.isOn() || pack.isPublicHttps()) return pack.addFile(file, { id });
    return vault.putFile(file, { id });
  },
  async hydrate(state) {
    if (cloud.isOn()) return cloud.hydrate(state);
    if (localOk && !pack.isOn()) return;
    return vault.hydrate(state);
  },
};
