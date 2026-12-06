/** Bus d'événements interne. Les fonctions communiquent par ici, pas en s'important en chaîne. */
const listeners = new Map();

export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => off(name, fn);
}

export function off(name, fn) {
  listeners.get(name)?.delete(fn);
}

export function emit(name, detail) {
  const set = listeners.get(name);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(detail);
    } catch (err) {
      console.error(`[bus] ${name}`, err);
    }
  }
}
