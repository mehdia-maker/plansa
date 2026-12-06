/** QR local (octet, correction M). Pas d'internet, pas d'adresse à taper. */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 256) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  if (!a || !b) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsPoly(ec) {
  let poly = [1];
  for (let i = 0; i < ec; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly.reverse();
}

function rsEncode(data, ec) {
  const gen = rsPoly(ec);
  const out = new Uint8Array(data.length + ec);
  out.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = out[i];
    if (!coef) continue;
    for (let j = 0; j < gen.length; j++) out[i + j] ^= gfMul(gen[j], coef);
  }
  return out.slice(data.length);
}

/** version, size, [ [nBlocks, dataPerBlock, ecPerBlock], ... ] */
const VERS = [
  [1, 21, [[1, 16, 10]]],
  [2, 25, [[1, 28, 16]]],
  [3, 29, [[1, 44, 26]]],
  [4, 33, [[2, 32, 18]]],
  [5, 37, [[2, 43, 24]]],
  [6, 41, [[4, 27, 16]]],
  [7, 45, [[4, 31, 18]]],
  [8, 49, [[2, 38, 22], [2, 39, 22]]],
  [9, 53, [[3, 36, 22], [2, 37, 22]]],
  [10, 57, [[4, 43, 26], [1, 44, 26]]],
];

const ALIGN = {
  2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};

function dataCapacity(groups) {
  let n = 0;
  for (const [nb, data] of groups) n += nb * data;
  return n;
}

function chooseVersion(bytes) {
  const need = bytes + 2 + 1;
  for (const row of VERS) {
    if (dataCapacity(row[2]) >= need) return row;
  }
  throw new Error("Lien trop long pour le carré");
}

function bitsPush(bits, value, len) {
  for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function bytesToCodewords(text, cap, version) {
  const data = new TextEncoder().encode(text);
  const bits = [];
  bitsPush(bits, 0b0100, 4);
  bitsPush(bits, data.length, version >= 10 ? 16 : 8);
  for (const b of data) bitsPush(bits, b, 8);
  const maxBits = cap * 8;
  const remain = maxBits - bits.length;
  bitsPush(bits, 0, Math.min(4, remain));
  while (bits.length % 8) bits.push(0);
  const pad = [0b11101100, 0b00010001];
  let p = 0;
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] || 0);
    out.push(v);
  }
  while (out.length < cap) out.push(pad[p++ % 2]);
  return out.slice(0, cap);
}

function interleave(groups, data) {
  const blocks = [];
  let off = 0;
  let maxData = 0;
  let ecLen = 0;
  for (const [nb, dlen, ec] of groups) {
    ecLen = ec;
    for (let i = 0; i < nb; i++) {
      const slice = data.slice(off, off + dlen);
      off += dlen;
      blocks.push({ data: slice, ec: rsEncode(slice, ec) });
      if (dlen > maxData) maxData = dlen;
    }
  }
  const out = [];
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const b of blocks) out.push(b.ec[i]);
  }
  return out;
}

function finder(mod, x, y) {
  for (let dy = -1; dy <= 7; dy++) {
    for (let dx = -1; dx <= 7; dx++) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= mod.length || yy >= mod.length) continue;
      let on = false;
      if (dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6) {
        on = dx === 0 || dx === 6 || dy === 0 || dy === 6
          || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
      }
      mod[yy][xx] = on ? 1 : 0;
    }
  }
}

function alignment(mod, cx, cy) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const on = dx === -2 || dx === 2 || dy === -2 || dy === 2 || (dx === 0 && dy === 0);
      mod[cy + dy][cx + dx] = on ? 1 : 0;
    }
  }
}

function reserved(size, version) {
  const r = Array.from({ length: size }, () => new Uint8Array(size));
  const mark = (x, y) => {
    if (x >= 0 && y >= 0 && x < size && y < size) r[y][x] = 1;
  };
  const box = (x, y, w, h) => {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) mark(x + dx, y + dy);
  };
  box(0, 0, 9, 9);
  box(size - 8, 0, 8, 9);
  box(0, size - 8, 9, 8);
  for (let i = 0; i < size; i++) {
    mark(i, 6);
    mark(6, i);
  }
  for (const y of ALIGN[version] || []) {
    for (const x of ALIGN[version] || []) {
      if ((x < 9 && y < 9) || (x > size - 10 && y < 9) || (x < 9 && y > size - 10)) continue;
      box(x - 2, y - 2, 5, 5);
    }
  }
  if (version >= 7) {
    box(0, size - 11, 6, 3);
    box(size - 11, 0, 3, 6);
  }
  return r;
}

function placeData(mod, res, bytes) {
  const size = mod.length;
  let bit = 0;
  const total = bytes.length * 8;
  const get = () => {
    if (bit >= total) return 0;
    const b = bytes[bit >> 3];
    const v = (b >> (7 - (bit & 7))) & 1;
    bit += 1;
    return v;
  };
  let dir = -1;
  for (let x = size - 1; x > 0; x -= 2) {
    if (x === 6) x -= 1;
    for (let i = 0; i < size; i++) {
      const y = dir < 0 ? size - 1 - i : i;
      for (const dx of [0, -1]) {
        const xx = x + dx;
        if (res[y][xx]) continue;
        mod[y][xx] = get();
      }
    }
    dir *= -1;
  }
}

function maskFn(id) {
  return [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x, y) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ][id];
}

function applyMask(mod, res, id) {
  const fn = maskFn(id);
  const size = mod.length;
  const out = mod.map((row) => row.slice());
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!res[y][x] && fn(x, y)) out[y][x] ^= 1;
    }
  }
  return out;
}

function bch15(data) {
  let d = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((d >>> i) & 1) d ^= 0x537 << (i - 10);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function bch18(data) {
  let d = data << 12;
  for (let i = 17; i >= 12; i--) {
    if ((d >>> i) & 1) d ^= 0x1f25 << (i - 12);
  }
  return (data << 12) | d;
}

function drawFormat(mod, mask) {
  const bits = bch15((0b00 << 3) | mask);
  const size = mod.length;
  for (let i = 0; i < 15; i++) {
    const on = (bits >> i) & 1;
    if (i < 6) mod[i][8] = on;
    else if (i < 8) mod[i + 1][8] = on;
    else mod[size - 15 + i][8] = on;
    if (i < 8) mod[8][size - 1 - i] = on;
    else if (i < 9) mod[8][15 - i] = on;
    else mod[8][14 - i] = on;
  }
  mod[size - 8][8] = 1;
}

function drawVersion(mod, version) {
  if (version < 7) return;
  const bits = bch18(version);
  const size = mod.length;
  let k = 0;
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 3; j++) {
      const on = (bits >> k) & 1;
      mod[i][size - 11 + j] = on;
      mod[size - 11 + j][i] = on;
      k += 1;
    }
  }
}

function score(mod) {
  const size = mod.length;
  let s = 0;
  const run = (get, n) => {
    let last = -1;
    let len = 0;
    for (let i = 0; i < n; i++) {
      const v = get(i);
      if (v === last) len += 1;
      else {
        if (len >= 5) s += 3 + (len - 5);
        last = v;
        len = 1;
      }
    }
    if (len >= 5) s += 3 + (len - 5);
  };
  for (let y = 0; y < size; y++) run((x) => mod[y][x], size);
  for (let x = 0; x < size; x++) run((y) => mod[y][x], size);
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (mod[y][x]) dark += 1;
      if (x + 1 < size && y + 1 < size) {
        const n = mod[y][x] + mod[y][x + 1] + mod[y + 1][x] + mod[y + 1][x + 1];
        if (n === 0 || n === 4) s += 3;
      }
    }
  }
  const pct = Math.abs((dark * 100) / (size * size) - 50) / 5;
  s += Math.floor(pct) * 10;
  return s;
}

function encode(text) {
  const bytes = new TextEncoder().encode(text);
  const [version, size, groups] = chooseVersion(bytes.length);
  const cap = dataCapacity(groups);
  const data = bytesToCodewords(text, cap, version);
  const code = interleave(groups, data);
  const res = reserved(size, version);
  const base = Array.from({ length: size }, () => new Uint8Array(size));
  finder(base, 0, 0);
  finder(base, size - 7, 0);
  finder(base, 0, size - 7);
  for (let i = 8; i < size - 8; i++) {
    base[6][i] = i % 2 === 0 ? 1 : 0;
    base[i][6] = i % 2 === 0 ? 1 : 0;
  }
  for (const y of ALIGN[version] || []) {
    for (const x of ALIGN[version] || []) {
      if ((x < 9 && y < 9) || (x > size - 10 && y < 9) || (x < 9 && y > size - 10)) continue;
      alignment(base, x, y);
    }
  }
  placeData(base, res, code);
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = applyMask(base, res, mask);
    finder(m, 0, 0);
    finder(m, size - 7, 0);
    finder(m, 0, size - 7);
    for (let i = 8; i < size - 8; i++) {
      m[6][i] = i % 2 === 0 ? 1 : 0;
      m[i][6] = i % 2 === 0 ? 1 : 0;
    }
    for (const y of ALIGN[version] || []) {
      for (const x of ALIGN[version] || []) {
        if ((x < 9 && y < 9) || (x > size - 10 && y < 9) || (x < 9 && y > size - 10)) continue;
        alignment(m, x, y);
      }
    }
    drawFormat(m, mask);
    drawVersion(m, version);
    const sc = score(m);
    if (sc < bestScore) {
      bestScore = sc;
      best = m;
    }
  }
  return best;
}

export { encode as encodeQr };

export function qrCanvas(text, size = 240) {
  const mod = encode(String(text || ""));
  const n = mod.length;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size, size);
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  ctx.fillStyle = "#111";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!mod[y][x]) continue;
      ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell + 0.4, cell + 0.4);
    }
  }
  return canvas;
}

export function qrImg(text, { size = 240, alt = "Carré à scanner", class: cls = "pair-qr" } = {}) {
  const canvas = qrCanvas(text, size);
  canvas.className = cls;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", alt);
  return canvas;
}
