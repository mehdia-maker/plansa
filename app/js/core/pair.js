/** Transfert direct PC → téléphone : QR / lien, WebRTC natif, barre de chargement.
 *  Signalisation = petit JSON SDP sur BrewPage (CORS ouvert). Les médias restent en P2P. */
import { store } from "./store.js";
import { api } from "./api.js";
import { h, toast, openModal, ico } from "./dom.js";
import { qrImg } from "./qr.js";
import { mediaIdsOf, okMediaMime } from "./vault.js";
import { navigate } from "./nav.js";

const CHUNK = 16 * 1024;
const STATE_ID = "__state__";
const BOX = "https://brewpage.app/api/json";
const ICE = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turn:openrelay.metered.ca:443?transport=tcp",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
  iceCandidatePoolSize: 4,
};

function isLoopback() {
  const host = location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

function pairUrl(ns, id, token) {
  const u = new URL(location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("pair", `${ns}.${id}.${token}`);
  return u.toString();
}

function parsePair(raw) {
  const parts = String(raw || "").trim().split(".");
  if (parts.length < 3) return null;
  const ns = parts[0];
  const id = parts[1];
  const token = parts.slice(2).join(".");
  if (!ns || !id || !token) return null;
  return { ns, id, token };
}

function step(icon, n, text) {
  return h("li", { class: "share-step" },
    h("span", { class: `picto sm picto-${icon}`, "aria-hidden": "true" }),
    h("span", { class: "share-step-n" }, n),
    h("span", {}, text),
  );
}

async function shareLink(url) {
  if (!url || !/^https?:/i.test(url)) return;
  try {
    if (navigator.share) {
      await navigator.share({ title: "Ouvrir Agendact", url });
      return;
    }
  } catch (err) {
    if (err?.name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Lien copié");
  } catch {
    toast("Touchez la ligne, puis Copier");
  }
}

export function urlField(initial = "") {
  let current = /^https?:/i.test(initial) ? initial : "";
  const live = h("a", {
    class: "pair-link pair-link-live",
    target: "_blank",
    rel: "noopener noreferrer",
  }, current || "Préparation du lien…");
  const copyBtn = h("button", {
    type: "button",
    class: "btn talk primary",
    onClick: async () => {
      if (!current) return;
      try {
        await navigator.clipboard.writeText(current);
        toast("Lien copié");
      } catch {
        toast("Touchez le lien, puis Copier");
      }
    },
  }, ico("copy"), "Copier le lien");
  const sendBtn = h("button", {
    type: "button",
    class: "btn talk ghost",
    onClick: () => shareLink(current),
  }, ico("send"), "Envoyer");
  function set(url) {
    current = /^https?:/i.test(url) ? url : "";
    live.textContent = current || "Préparation du lien…";
    if (current) {
      live.href = current;
      live.title = current;
    } else {
      live.removeAttribute("href");
      live.removeAttribute("title");
    }
    copyBtn.disabled = !current;
    sendBtn.disabled = !current;
  }
  set(initial);
  const box = h("div", { class: "share-link-box" },
    h("p", { class: "label" }, "Lien"),
    live,
    h("div", { class: "row wrap" }, copyBtn, sendBtn),
  );
  return { box, input: live, set };
}

/**
 * Bloc QR de partage.
 * onDemand : rien n'est affiché tant qu'on n'a pas cliqué « Générer un QR code ».
 * makeUrl  : fabrique (et publie) le lien à encoder quand on clique.
 * toUrl    : transforme le lien de partage en lien encodé dans le QR (page de synchronisation).
 */
export function shareVisual(url, {
  loop = false, online = false, onDemand = false, shown = false,
  makeUrl = null, toUrl = null, onShown = null,
} = {}) {
  const titleEl = h("strong", {}, "");
  const noteEl = h("p", { class: "share-note" }, "");
  const step3El = h("span", {}, "");
  const qrSlot = h("a", {
    class: "share-qr is-lg",
    target: "_blank",
    rel: "noopener noreferrer",
  });
  const links = urlField("");
  const genBtn = h("button", {
    type: "button",
    class: "btn talk primary qr-generate",
    onClick: () => generate(),
  }, ico("send"), "Générer un QR code");
  const regenBtn = h("button", {
    type: "button",
    class: "btn talk ghost qr-regen",
    tip: "Refait le QR code avec le planning actuel.",
    onClick: () => generate(true),
  }, "Régénérer");
  const statusEl = h("p", { class: "muted qr-status", role: "status" }, "");
  let revealed = !onDemand || !!shown;
  let lastUrl = url || "";
  let busy = false;

  function isLive(next) {
    return !loop && /^https:///i.test(next || "");
  }

  function encoded(next) {
    if (!isLive(next)) return "";
    if (typeof toUrl !== "function") return next;
    try { return toUrl(next) || next; } catch { return next; }
  }

  function placeholder(text) {
    qrSlot.removeAttribute("href");
    qrSlot.removeAttribute("title");
    qrSlot.classList.add("is-off");
    qrSlot.replaceChildren(
      h("div", { class: "share-scene", "aria-hidden": "true" },
        h("i", { class: "share-scene-pc" }),
        h("i", { class: "share-scene-phone" }),
      ),
      text ? h("span", { class: "qr-wait" }, text) : null,
    );
  }

  function updateUrl(next) {
    if (next != null) lastUrl = next;
    const live = isLive(lastUrl);
    const target = encoded(lastUrl);
    titleEl.textContent = online || live ? "Même agenda partout" : "Ouvrir sur le téléphone";
    noteEl.textContent = online || live
      ? "Le PC peut être éteint. C'est le même planning en 4G."
      : "Les photos restent sur le PC. WhatsApp n'a pas à les porter.";
    qrSlot.replaceChildren();
    if (!revealed) {
      step3El.textContent = "Cliquez sur « Générer un QR code »";
      placeholder("QR code");
      links.set("");
      links.box.hidden = true;
      genBtn.hidden = false;
      regenBtn.hidden = true;
      return;
    }
    genBtn.hidden = true;
    links.box.hidden = false;
    regenBtn.hidden = !onDemand;
    step3El.textContent = live
      ? "Visez le carré, ou copiez le lien"
      : (online ? "Le lien arrive tout seul" : "Le carré arrive quand le PC est allumé");
    if (live && target) {
      qrSlot.classList.remove("is-off");
      qrSlot.href = target;
      qrSlot.title = target;
      try {
        qrSlot.append(qrImg(target, {
          size: 320,
          alt: "Synchroniser le planning — visez avec l'appareil photo",
          class: "pair-qr",
        }));
      } catch {
        qrSlot.append(h("p", { class: "muted" }, "Copiez le lien ci-dessous."));
      }
    } else {
      placeholder("");
    }
    links.set(live ? target : "");
  }

  async function generate(again = false) {
    if (busy) return;
    busy = true;
    genBtn.disabled = true;
    regenBtn.disabled = true;
    statusEl.textContent = "Génération du QR code…";
    try {
      let next = lastUrl;
      if (typeof makeUrl === "function") next = await makeUrl();
      if (!isLive(next)) throw new Error("Lien de synchronisation indisponible. Vérifiez la connexion internet.");
      revealed = true;
      updateUrl(next);
      onShown?.(next);
      statusEl.textContent = "";
      toast(again ? "QR code régénéré" : "QR code généré");
    } catch (err) {
      statusEl.textContent = err?.message || "QR code impossible";
      toast(err?.message || "QR code impossible", "err");
    } finally {
      busy = false;
      genBtn.disabled = false;
      regenBtn.disabled = false;
    }
  }

  const board = h("div", { class: "share-board" },
    h("div", { class: "share-hero" },
      qrSlot,
      h("div", { class: "share-copy" },
        titleEl,
        noteEl,
        h("ol", { class: "share-steps" },
          step("phone", "1", "Prenez le téléphone"),
          step("camera", "2", "Ouvrez l'appareil photo"),
          step("check", "3", step3El),
        ),
        h("div", { class: "row wrap qr-actions" }, genBtn, regenBtn),
        statusEl,
      ),
    ),
    links.box,
  );
  board.updateUrl = updateUrl;
  board.generate = generate;
  board.isRevealed = () => revealed;
  updateUrl(url);
  return board;
}

function fmtBytes(n) {
  const x = Number(n) || 0;
  if (x < 1024) return `${x} o`;
  if (x < 1024 * 1024) return `${Math.round(x / 1024)} Ko`;
  return `${(x / (1024 * 1024)).toFixed(1)} Mo`;
}

function sleep(ms, stopped) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    if (!stopped) return;
    const tick = setInterval(() => {
      if (stopped()) {
        clearTimeout(t);
        clearInterval(tick);
        reject(new Error("annulé"));
      }
    }, 200);
  });
}

function progressBox() {
  const bar = h("i", { style: { width: "0%" } });
  const label = h("p", { class: "pair-status" }, "Préparation…");
  const wrap = h("div", { class: "col pair-progress-wrap" },
    h("div", { class: "pair-progress" }, bar),
    label,
  );
  return {
    wrap,
    set(pct, text) {
      bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      if (text) label.textContent = text;
    },
  };
}

async function boxCreate(doc) {
  const res = await fetch(`${BOX}?ttl=1`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(doc),
  });
  if (res.status === 429) throw new Error("Service occupé. Réessayez dans un instant.");
  if (!res.ok) throw new Error("Impossible de préparer le lien");
  const meta = await res.json();
  if (!meta?.id || !meta?.ownerToken) throw new Error("Impossible de préparer le lien");
  return { ns: meta.namespace || "my", id: meta.id, token: meta.ownerToken };
}

async function boxRead(ns, id) {
  const res = await fetch(`${BOX}/${encodeURIComponent(ns)}/${encodeURIComponent(id)}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (res.status === 404 || res.status === 410) {
    throw new Error("Lien expiré. Régénérez le QR sur le PC.");
  }
  if (!res.ok) throw new Error("Liaison indisponible");
  return res.json();
}

async function boxWrite(ns, id, token, doc) {
  const res = await fetch(`${BOX}/${encodeURIComponent(ns)}/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Owner-Token": token,
    },
    body: JSON.stringify(doc),
  });
  if (!res.ok) throw new Error("Impossible de répondre au PC");
}

async function boxDrop(ns, id, token) {
  if (!ns || !id || !token) return;
  try {
    await fetch(`${BOX}/${encodeURIComponent(ns)}/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "X-Owner-Token": token },
    });
  } catch { /* signalisation jetable */ }
}

function sdpOf(desc) {
  if (!desc || !desc.sdp) return null;
  return { type: desc.type, sdp: desc.sdp };
}

function waitIce(pc, ms = 10000) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let ended = false;
    const done = () => {
      if (ended) return;
      ended = true;
      clearTimeout(t);
      pc.removeEventListener("icegatheringstatechange", on);
      pc.removeEventListener("icecandidate", onCand);
      resolve();
    };
    const t = setTimeout(done, ms);
    const on = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const onCand = (ev) => {
      if (!ev.candidate) done();
    };
    pc.addEventListener("icegatheringstatechange", on);
    pc.addEventListener("icecandidate", onCand);
    on();
  });
}

function waitReady(pc, ch, ms, msg) {
  if (ch.readyState === "open") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const fail = () => {
      cleanup();
      reject(new Error(msg));
    };
    const ok = () => {
      cleanup();
      resolve();
    };
    const onPc = () => {
      if (pc.connectionState === "failed" || pc.iceConnectionState === "failed") fail();
    };
    const t = setTimeout(fail, ms);
    const cleanup = () => {
      clearTimeout(t);
      ch.removeEventListener("open", ok);
      ch.removeEventListener("error", fail);
      pc.removeEventListener("connectionstatechange", onPc);
      pc.removeEventListener("iceconnectionstatechange", onPc);
    };
    ch.addEventListener("open", ok);
    ch.addEventListener("error", fail);
    pc.addEventListener("connectionstatechange", onPc);
    pc.addEventListener("iceconnectionstatechange", onPc);
  });
}

function makePc() {
  return new RTCPeerConnection(ICE);
}

function closePc(pc) {
  try {
    pc.getSenders().forEach((s) => s.track?.stop());
  } catch { /* */ }
  try { pc.close(); } catch { /* */ }
}

async function collectPack() {
  const state = store.get();
  const files = [];
  const stateBytes = new TextEncoder().encode(JSON.stringify(state));
  files.push({
    id: STATE_ID,
    mime: "application/json",
    name: "state.json",
    size: stateBytes.byteLength,
    blob: new Blob([stateBytes], { type: "application/json" }),
  });
  for (const id of mediaIdsOf(state)) {
    const blob = await api.readBlob(id);
    if (!blob) continue;
    const mime = blob.type || "application/octet-stream";
    if (!okMediaMime(mime)) continue;
    files.push({ id, mime, name: id, size: blob.size, blob });
  }
  const total = files.reduce((n, f) => n + (f.size || 0), 0);
  return { files, total };
}

function asBytes(data) {
  if (!data) return null;
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof Blob) return null;
  if (Array.isArray(data)) return Uint8Array.from(data);
  if (data.type === "Buffer" && Array.isArray(data.data)) return Uint8Array.from(data.data);
  return null;
}

function toArrayBuffer(slice) {
  return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
}

function waitDrain(ch) {
  return new Promise((resolve) => {
    const tick = () => {
      if ((ch.bufferedAmount || 0) < 256 * 1024) resolve();
      else setTimeout(tick, 40);
    };
    tick();
  });
}

function attachChannel(ch, onData) {
  ch.binaryType = "arraybuffer";
  let pending = null;
  ch.onmessage = async (ev) => {
    const raw = ev.data;
    if (pending) {
      if (raw instanceof Blob) pending.data = new Uint8Array(await raw.arrayBuffer());
      else pending.data = raw;
      const msg = pending;
      pending = null;
      onData(msg);
      return;
    }
    if (typeof raw !== "string") return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg?.t === "chunk") {
      pending = msg;
      return;
    }
    onData(msg);
  };
}

async function sendPack(ch, pack, onProgress) {
  const metas = pack.files.map(({ id, mime, name, size }) => ({ id, mime, name, size }));
  ch.send(JSON.stringify({ t: "start", files: metas, total: pack.total }));
  let sent = 0;
  let fi = 0;
  for (const file of pack.files) {
    fi += 1;
    const buf = new Uint8Array(await file.blob.arrayBuffer());
    const n = Math.max(1, Math.ceil(buf.length / CHUNK) || 1);
    for (let i = 0; i < n; i++) {
      const slice = buf.subarray(i * CHUNK, (i + 1) * CHUNK);
      ch.send(JSON.stringify({ t: "chunk", id: file.id, i, n, mime: file.mime, name: file.name }));
      ch.send(toArrayBuffer(slice));
      sent += slice.byteLength;
      const pct = pack.total ? (sent / pack.total) * 100 : 100;
      onProgress(pct, `Envoi ${fi}/${pack.files.length} · ${fmtBytes(sent)} / ${fmtBytes(pack.total)}`);
      await waitDrain(ch);
    }
  }
  ch.send(JSON.stringify({ t: "end" }));
  onProgress(100, "Envoyé");
}

function receiveAssembler(onProgress, onDone, onError) {
  let list = [];
  let total = 0;
  let got = 0;
  const parts = new Map();
  return async function onData(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "start") {
      list = msg.files || [];
      total = Number(msg.total) || list.reduce((n, f) => n + (f.size || 0), 0);
      onProgress(0, list.length ? "Réception…" : "Réception de l'agenda…");
      return;
    }
    if (msg.t === "chunk") {
      let arr = asBytes(msg.data);
      if (!arr && msg.data instanceof Blob) arr = new Uint8Array(await msg.data.arrayBuffer());
      if (!arr) return;
      if (!parts.has(msg.id)) parts.set(msg.id, { mime: msg.mime, name: msg.name, chunks: [], n: msg.n, got: 0 });
      const rec = parts.get(msg.id);
      rec.chunks[msg.i] = arr;
      rec.got += 1;
      got += arr.byteLength;
      const doneFiles = [...parts.values()].filter((p) => p.got >= p.n).length;
      const pct = total ? (got / total) * 100 : 0;
      onProgress(pct, `Téléchargement ${doneFiles}/${list.length || parts.size} · ${fmtBytes(got)} / ${fmtBytes(total)}`);
      return;
    }
    if (msg.t === "end") {
      try {
        let state = null;
        for (const [id, rec] of parts) {
          const size = rec.chunks.reduce((n, c) => n + (c?.byteLength || 0), 0);
          const out = new Uint8Array(size);
          let off = 0;
          for (const c of rec.chunks) {
            if (!c) continue;
            out.set(c, off);
            off += c.byteLength;
          }
          if (id === STATE_ID) {
            state = JSON.parse(new TextDecoder().decode(out));
            continue;
          }
          const blob = new Blob([out], { type: rec.mime || "application/octet-stream" });
          if (okMediaMime(blob.type)) await api.putBlob(id, blob, blob.type, rec.name || id);
        }
        if (state && typeof state === "object") store.set(state);
        await api.hydrate(store.get());
        store.patch({}, { persist: false });
        onDone();
      } catch (err) {
        onError(err);
      }
    }
  };
}

export function pairIdFromUrl() {
  return (new URLSearchParams(location.search).get("pair") || "").trim();
}

export function openSendModal() {
  const prog = progressBox();
  const qrWrap = h("div", { class: "pair-qr-wrap share-qr is-lg" });
  const links = urlField("");
  const hint = h("ol", { class: "share-steps" },
    step("phone", "1", "Prenez l'autre téléphone"),
    step("camera", "2", "Ouvrez l'appareil photo"),
    step("check", "3", "Visez le carré, ou copiez le lien"),
  );
  const body = h("div", { class: "col pair-send" },
    hint,
    qrWrap,
    links.box,
    prog.wrap,
  );
  let stopped = false;
  let pc = null;
  let box = null;
  const modal = openModal({
    title: "Envoyer les photos",
    body,
    width: "480px",
    actions: [{ label: "Fermer", kind: "ghost" }],
    onClose: () => {
      stopped = true;
      closePc(pc);
      if (box) boxDrop(box.ns, box.id, box.token);
    },
  });
  (async () => {
    try {
      prog.set(0, "Préparation du QR…");
      pc = makePc();
      const ch = pc.createDataChannel("agendact", { ordered: true });
      ch.binaryType = "arraybuffer";
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIce(pc);
      if (stopped) return;
      const local = sdpOf(pc.localDescription);
      if (!local) throw new Error("Impossible de préparer le lien");
      box = await boxCreate({ v: 1, app: "agendact", offer: local });
      if (stopped) {
        boxDrop(box.ns, box.id, box.token);
        return;
      }
      const url = pairUrl(box.ns, box.id, box.token);
      links.set(url);
      qrWrap.replaceChildren(h("a", {
        href: url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: url,
      }, qrImg(url, { size: 320, alt: "Ouvrir le planning", class: "pair-qr" })));
      prog.set(0, "Le téléphone vise le carré…");
      const deadline = Date.now() + 90000;
      let answer = null;
      while (!stopped && Date.now() < deadline) {
        await sleep(900);
        if (stopped) return;
        try {
          const doc = await boxRead(box.ns, box.id);
          if (doc?.answer?.sdp) {
            answer = doc.answer;
            break;
          }
        } catch (err) {
          if (String(err.message || "").includes("expiré")) throw err;
        }
      }
      if (stopped) return;
      if (!answer) throw new Error("Le téléphone n'a pas ouvert le QR. Laissez cette fenêtre ouverte et rescanez.");
      prog.set(2, "Téléphone trouvé — liaison…");
      await pc.setRemoteDescription(answer);
      await waitReady(pc, ch, 20000, "Le PC n'a pas répondu. Restez sur le QR, même Wi-Fi de préférence.");
      if (stopped) return;
      prog.set(4, "Lecture des médias…");
      const pack = await collectPack();
      await sendPack(ch, pack, (pct, text) => prog.set(pct, text));
      toast("Planning envoyé");
      boxDrop(box.ns, box.id, box.token);
      box = null;
      setTimeout(() => modal.close(), 800);
    } catch (err) {
      if (stopped && err.message === "annulé") return;
      toast(err.message || "transfert impossible", "err");
      prog.set(0, err.message || "transfert impossible");
    }
  })();
}

export async function runReceive(rawId) {
  const overlay = h("div", { class: "pair-overlay" });
  const prog = progressBox();
  overlay.append(
    h("div", { class: "pair-card" },
      h("span", { class: "picto picto-download", "aria-hidden": "true" }),
      h("p", { class: "kicker" }, "Agendact"),
      h("h1", {}, "Réception du planning"),
      h("p", { class: "lede" }, "Les photos arrivent ici. Laissez l'écran ouvert."),
      prog.wrap,
    ),
  );
  document.body.append(overlay);
  prog.set(0, "Connexion…");
  let pc = null;
  let box = parsePair(rawId);
  const finishOk = () => {
    overlay.remove();
    closePc(pc);
    if (box) boxDrop(box.ns, box.id, box.token);
    history.replaceState({}, "", location.pathname);
    toast("Planning reçu");
    navigate("agenda");
  };
  const fail = (err) => {
    prog.set(0, err.message || "échec");
    toast(err.message || "réception impossible", "err");
  };
  try {
    if (!box) {
      throw new Error("QR trop ancien. Rouvrez Envoyer vers un téléphone sur le PC, puis rescanez.");
    }
    const doc = await boxRead(box.ns, box.id);
    if (!doc?.offer?.sdp) throw new Error("Le PC n'est plus en attente. Rouvrez le QR.");
    pc = makePc();
    const chPromise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Le PC n'a pas répondu. Restez sur le QR, même Wi-Fi de préférence.")), 25000);
      pc.ondatachannel = (ev) => {
        clearTimeout(t);
        resolve(ev.channel);
      };
    });
    await pc.setRemoteDescription(doc.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitIce(pc);
    const local = sdpOf(pc.localDescription);
    if (!local) throw new Error("Impossible de répondre au PC");
    await boxWrite(box.ns, box.id, box.token, { v: 1, app: "agendact", offer: doc.offer, answer: local });
    prog.set(1, "Lié au PC — téléchargement…");
    const ch = await chPromise;
    const onData = receiveAssembler(
      (pct, text) => prog.set(pct, text),
      finishOk,
      fail,
    );
    attachChannel(ch, (d) => { onData(d); });
    await waitReady(pc, ch, 15000, "Le PC n'a pas répondu. Restez sur le QR, même Wi-Fi de préférence.");
  } catch (err) {
    fail(err);
  }
}
