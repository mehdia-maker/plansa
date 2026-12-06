/** Partage qui tient avec beaucoup de photos.
 *  Carré Wi-Fi = tout reste sur le PC.
 *  USB = copie complète.
 *  WhatsApp / Mail = trop petit pour les vidéos. */
import { store } from "./store.js";
import { api } from "./api.js";
import { h, toast } from "./dom.js";
import { vault, mediaIdsOf, okMediaMime, blobToDataUrl, dataUrlToBlob } from "./vault.js";
import { openSendModal } from "./pair.js";
import * as pack from "./pack.js";

function copyName() {
  return `agendact-${new Date().toISOString().slice(0, 10)}.json`;
}

function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function fmtMo(n) {
  const x = Number(n) || 0;
  if (x < 1024 * 1024) return `${Math.max(1, Math.round(x / 1024))} Ko`;
  return `${(x / (1024 * 1024)).toFixed(1)} Mo`;
}

export async function buildCopy() {
  const state = store.get();
  const files = [];
  let bytes = 0;
  for (const id of mediaIdsOf(state)) {
    const blob = await api.readBlob(id);
    if (!blob) continue;
    const mime = blob.type || "application/octet-stream";
    if (!okMediaMime(mime)) continue;
    bytes += blob.size;
    if (bytes > vault.maxBytes) throw new Error("Copie trop lourde (150 Mo). Retirez des médias.");
    files.push({ id, mime, name: id, data: await blobToDataUrl(blob) });
  }
  const pack = {
    v: 1,
    app: "agendact",
    exportedAt: new Date().toISOString(),
    state,
    files,
  };
  const blob = new Blob([JSON.stringify(pack)], { type: "application/json" });
  const name = copyName();
  const file = new File([blob], name, { type: "application/json" });
  return { blob, name, file, bytes: blob.size };
}

export async function downloadCopy() {
  try {
    toast("Préparation de la copie…");
    const { blob, name, bytes } = await buildCopy();
    saveBlob(blob, name);
    toast(`Copie prête (${fmtMo(bytes)}) — clé USB ou dossier Documents`);
  } catch (err) {
    toast(err.message || "export impossible", "err");
  }
}

export async function importCopy(file) {
  const pack = JSON.parse(await file.text());
  if (!["agendact", "plansa", "ecranplan"].includes(pack?.app) || !pack.state || typeof pack.state !== "object") {
    throw new Error("Ce n'est pas une copie Agendact");
  }
  const list = Array.isArray(pack.files) ? pack.files : [];
  if (list.length > vault.maxFiles) throw new Error("Trop de médias dans ce fichier (40 max)");
  let bytes = 0;
  for (const rec of list) {
    const blob = dataUrlToBlob(rec.data);
    if (!okMediaMime(rec.mime || blob.type)) continue;
    bytes += blob.size;
    if (bytes > vault.maxBytes) throw new Error("Copie trop lourde (150 Mo max)");
    await api.putBlob(rec.id, blob, rec.mime || blob.type, rec.name || rec.id);
  }
  store.set(pack.state);
  await api.hydrate(store.get());
  store.patch({}, { persist: false });
}

let importInput = null;

export function pickCopy(onDone) {
  if (!importInput) {
    importInput = h("input", {
      type: "file",
      accept: "application/json,.json",
      style: { display: "none" },
      onChange: () => {
        const f = importInput.files?.[0];
        importInput.value = "";
        if (!f) return;
        importCopy(f)
          .then(() => {
            toast("Copie ouverte");
            onDone?.();
          })
          .catch((err) => toast(err.message || "import impossible", "err"));
      },
    });
    document.body.append(importInput);
  }
  importInput.click();
}

function tile(icon, title, sub, onClick) {
  return h("button", { type: "button", class: "talk-tile", onClick },
    h("span", { class: `picto picto-${icon}`, "aria-hidden": "true" }),
    h("strong", {}, title),
    h("em", {}, sub),
  );
}

export function shareBar(url, { allowImport = false, onImport } = {}) {
  const online = pack.isPublicHttps();
  return h("div", { class: "talk-grid share-ways" },
    online
      ? tile("cloud", "Lien en ligne", "PC éteint, 4G, même planning", () => pack.openShareModal())
      : tile("send", "Pas le même Wi-Fi", "L'autre téléphone vise un carré. Plus long s'il y a des vidéos.", () => openSendModal()),
    tile("download", "Copie USB", "Toutes les photos, même les lourdes", () => downloadCopy()),
    allowImport
      ? tile("folder", "Ouvrir une copie", "Un fichier déjà reçu (USB, Fichiers)", () => pickCopy(onImport))
      : null,
  );
}
