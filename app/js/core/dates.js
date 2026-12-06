/** Dates — tout le calendrier passe par ici. */

export const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
export const JOURS_COURT = ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"];
export const JOURS_PLURIEL = ["dimanches", "lundis", "mardis", "mercredis", "jeudis", "vendredis", "samedis"];
export const MOIS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

export function parseISODate(iso) {
  const [y, m, d] = (iso || "").split("-").map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

export function toISODate(date) {
  const d = date instanceof Date ? date : parseISODate(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDays(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
  return d;
}

export function startOfWeek(date, weekStartsOn = 1) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = (day - weekStartsOn + 7) % 7;
  return addDays(d, -diff);
}

export function endOfWeek(date, weekStartsOn = 1) {
  return addDays(startOfWeek(date, weekStartsOn), 6);
}

export function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function endOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

export function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function monthMatrix(date, weekStartsOn = 1) {
  const first = startOfMonth(date);
  const start = startOfWeek(first, weekStartsOn);
  const weeks = [];
  let cursor = start;
  for (let w = 0; w < 6; w++) {
    const days = [];
    for (let i = 0; i < 7; i++) {
      days.push(new Date(cursor));
      cursor = addDays(cursor, 1);
    }
    weeks.push(days);
  }
  return weeks;
}

export function minutesOf(hhmm) {
  const [h, m] = String(hhmm || "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function formatDayLong(date) {
  return `${JOURS[date.getDay()]} ${date.getDate()} ${MOIS[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatDayNumeric(date) {
  const d = String(date.getDate()).padStart(2, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${d}/${m}/${date.getFullYear()}`;
}

export function dateFormatValue(fmt) {
  if (fmt === "full" || fmt === "weekday") return fmt;
  return "short";
}

export function formatDayShort(date) {
  return `${JOURS_COURT[date.getDay()]} ${date.getDate()}`;
}

export function formatMonthTitle(date) {
  const name = MOIS[date.getMonth()];
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${date.getFullYear()}`;
}

export function inDayRange(iso, fromISO, toISO) {
  return iso >= fromISO && iso <= toISO;
}

export function eventIsNow(ev, now = new Date()) {
  if (!ev?.date) return false;
  const today = toISODate(now);
  if (ev.date !== today) return false;
  if (ev.allDay) return true;
  const cur = now.getHours() * 60 + now.getMinutes();
  const a = minutesOf(ev.start || "00:00");
  const b = ev.end ? minutesOf(ev.end) : 24 * 60 - 1;
  return cur >= a && cur <= b;
}

export function eventIsLive(ev, now = new Date()) {
  if (!ev) return false;
  if (ev.isCurrent) return true;
  return eventIsNow(ev, now);
}

export function formatEventWhen(ev) {
  if (!ev) return "";
  if (ev.allDay) return "Journée";
  const start = ev.start || "";
  if (!ev.end) return start;
  return `${start} – ${ev.end}`;
}

export function tousLesLabel(date) {
  const d = date instanceof Date ? date : parseISODate(date);
  return `Tous les ${JOURS_PLURIEL[d.getDay()]}`;
}

export function weekdayDatesInMonth(date, { fromThisDay = true } = {}) {
  const d0 = date instanceof Date ? date : parseISODate(date);
  const year = d0.getFullYear();
  const month = d0.getMonth();
  const weekday = d0.getDay();
  const startDay = fromThisDay ? d0.getDate() : 1;
  const out = [];
  const d = new Date(year, month, startDay);
  while (d.getMonth() === month) {
    if (d.getDay() === weekday) out.push(new Date(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function compareEvents(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.allDay && !b.allDay) return -1;
  if (!a.allDay && b.allDay) return 1;
  return minutesOf(a.start) - minutesOf(b.start);
}

export function weekdayIndex(date, weekStartsOn = 1) {
  return (date.getDay() - weekStartsOn + 7) % 7;
}
