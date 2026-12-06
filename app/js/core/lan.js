/** Adresse Wi-Fi du PC : le téléphone ouvre ça, l'écran de projection peut être fermé. */
import { api } from "./api.js";

export async function lanInfo() {
  try {
    const h = await api.health();
    if (!h?.ok) return null;
    const port = h.port || 4848;
    const lan = String(h.lan || "").trim();
    const loop = !lan || lan === "127.0.0.1" || lan === "0.0.0.0";
    const url = loop ? `http://127.0.0.1:${port}/` : `http://${lan}:${port}/`;
    return { lan: loop ? "" : lan, port, url, loop };
  } catch {
    return null;
  }
}

export function pageUrl() {
  return location.origin.replace(/\/$/, "") + "/";
}
