/** QR vers un vrai lien https (encodeur Kazuhiko Arase, MIT). */
import qrcode from "../vendor/qrcode-generator.js";

export function encodeQr(text, ec = "M") {
  const qr = qrcode(0, ec);
  qr.addData(String(text || ""), "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const mod = [];
  for (let y = 0; y < n; y++) {
    const row = new Uint8Array(n);
    for (let x = 0; x < n; x++) row[x] = qr.isDark(y, x) ? 1 : 0;
    mod.push(row);
  }
  return mod;
}

export function qrCanvas(text, size = 320) {
  const mod = encodeQr(String(text || ""), "M");
  const n = mod.length;
  const quiet = 4;
  const cell = Math.max(4, Math.floor(size / (n + quiet * 2)));
  const dim = cell * (n + quiet * 2);
  const canvas = document.createElement("canvas");
  canvas.width = dim;
  canvas.height = dim;
  canvas.style.imageRendering = "pixelated";
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = "#111110";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!mod[y][x]) continue;
      ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell);
    }
  }
  return canvas;
}

export function qrImg(text, { size = 320, alt = "Carré à scanner", class: cls = "pair-qr" } = {}) {
  const canvas = qrCanvas(text, size);
  canvas.className = cls;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", alt);
  return canvas;
}
