/** Contact auteur : texte + image/PDF. L'adresse de destination n'est pas dans la page. */
import { h, toast, openModal, ico } from "./dom.js";

const MAX_FILE = 5 * 1024 * 1024;
const OK_FILE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/i;

function waitBp() {
  if (window.bp?.state) return Promise.resolve(window.bp);
  return new Promise((resolve, reject) => {
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      if (window.bp?.state) {
        clearInterval(t);
        resolve(window.bp);
      } else if (n > 40) {
        clearInterval(t);
        reject(new Error("Contact indisponible. Ouvrez l'adresse publique en ligne."));
      }
    }, 100);
  });
}

async function sendContact({ text, file, from, reply, trap }) {
  if (trap) return;
  const msg = String(text || "").trim();
  if (msg.length < 4) throw new Error("Écrivez un message.");
  if (file) {
    if (file.size > MAX_FILE) throw new Error("Fichier trop lourd (5 Mo max).");
    if (file.type && !OK_FILE.test(file.type)) throw new Error("Image (jpg, png, webp, gif) ou PDF uniquement.");
  }
  const bp = await waitBp();
  const s = await bp.state();
  if (!s) throw new Error("Contact indisponible ici. Ouvrez Agendact en ligne.");
  const col = s.col("contact");
  let attachment = null;
  if (file) {
    const up = await col.upload(file);
    attachment = { url: up.url, name: file.name, type: file.type, size: file.size };
  }
  await col.add({
    text: msg.slice(0, 8000),
    from: String(from || "").slice(0, 120),
    reply: String(reply || "").slice(0, 180),
    file: attachment,
    at: new Date().toISOString(),
  });
}

export function openContactModal() {
  const textEl = h("textarea", {
    rows: "6",
    maxlength: "8000",
    placeholder: "Votre message…",
    required: true,
  });
  const fromEl = h("input", { type: "text", maxlength: "120", placeholder: "Alex", autocomplete: "name" });
  const replyEl = h("input", { type: "email", maxlength: "180", placeholder: "pour la réponse (optionnel)", autocomplete: "email" });
  const trapEl = h("input", { type: "text", name: "website", tabindex: "-1", autocomplete: "off", class: "hp-field" });
  const fileEl = h("input", {
    type: "file",
    accept: "image/jpeg,image/png,image/webp,image/gif,application/pdf",
  });
  const fileName = h("span", { class: "muted" }, "Aucun fichier");
  fileEl.addEventListener("change", () => {
    const f = fileEl.files?.[0];
    fileName.textContent = f ? f.name : "Aucun fichier";
  });
  const body = h("div", { class: "col contact-form" },
    h("p", { class: "lede" }, "Un message, et si besoin une image ou un PDF. Pas d'adresse à copier : Envoyer suffit."),
    h("label", { class: "field" }, h("span", {}, "Message"), textEl),
    h("label", { class: "field" }, h("span", {}, "Votre nom"), fromEl),
    h("label", { class: "field" }, h("span", {}, "Votre email"), replyEl),
    trapEl,
    h("div", { class: "field" },
      h("span", {}, "Image ou PDF"),
      h("div", { class: "row wrap contact-file" },
        h("button", {
          type: "button",
          class: "btn talk ghost",
          onClick: () => fileEl.click(),
        }, ico("clip"), "Joindre un fichier"),
        fileName,
      ),
    ),
  );
  openModal({
    title: "Contact",
    body,
    width: "440px",
    actions: [
      { label: "Annuler", kind: "ghost", icon: "close" },
      {
        label: "Envoyer",
        kind: "primary",
        icon: "send",
        close: false,
        onClick: async (close) => {
          try {
            await sendContact({
              text: textEl.value,
              file: fileEl.files?.[0] || null,
              from: fromEl.value,
              reply: replyEl.value,
              trap: trapEl.value,
            });
            toast("Message envoyé");
            close();
          } catch (err) {
            toast(err.message || "envoi impossible", "err");
            return false;
          }
        },
      },
    ],
  });
  setTimeout(() => textEl.focus(), 50);
}
