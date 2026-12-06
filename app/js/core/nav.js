/** Navigation entre écrans. Les fonctions appellent navigate(id, payload). */
let go = () => {};
let now = { id: "agenda", payload: null };

export function setNavigator(fn) {
  go = fn;
}

export function navigate(id, payload = null) {
  now = { id, payload };
  go(id, payload);
}

export function currentNav() {
  return now;
}
