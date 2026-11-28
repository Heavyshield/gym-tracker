// fr-FR formatting and tolerant parsing of what people type on a phone. Pure.

/** "10,5" / "10.5" / " 9 " -> number; empty or invalid -> null. */
export function parseNumber(s) {
  if (s === null || s === undefined) return null;
  const t = String(s).trim().replace(/\s/g, '').replace(',', '.');
  if (!t || !/^-?\d*\.?\d+$/.test(t)) return null;
  return Number(t);
}

/** Duration typed by a runner -> seconds.
 *  "1:02:15" | "62:15" | "10215" (digits only, read from the right: h mm ss) | "3412" -> 34:12 | "45" -> 45 min.
 *  Digits-only with 1-2 digits = minutes (a phone numeric keypad has no ':'). Invalid -> null. */
export function parseDuration(s) {
  const raw = String(s ?? '').trim();
  const hm = raw.match(/^(\d+)\s*h\s*(\d{1,2})?(?:\s*[:'’m]\s*(\d{1,2}))?\s*s?$/i); // "1h14", "1h14:28", "1h"
  if (hm) {
    const [h, m, sec] = [Number(hm[1]), Number(hm[2] || 0), Number(hm[3] || 0)];
    return m < 60 && sec < 60 && h * 3600 + m * 60 + sec > 0 ? h * 3600 + m * 60 + sec : null;
  }
  const t = raw.replace(/['’]/g, ':').replace(/[^\d:]/g, '');
  if (!t) return null;
  let h = 0, m = 0, sec = 0;
  if (t.includes(':')) {
    const p = t.split(':').filter((x) => x !== '').map(Number);
    if (p.length === 3) [h, m, sec] = p; else if (p.length === 2) [m, sec] = p; else return null;
  } else if (t.length <= 2) {
    m = Number(t);
  } else {
    sec = Number(t.slice(-2)); m = Number(t.slice(-4, -2)); h = t.length > 4 ? Number(t.slice(0, -4)) : 0;
  }
  if (sec >= 60 || (h > 0 && m >= 60)) return null;
  const total = h * 3600 + m * 60 + sec;
  return total > 0 ? total : null;
}

/** seconds -> "1:02:15" or "34:12". */
export function fmtDuration(seconds) {
  if (seconds == null || Number.isNaN(seconds)) return '—';
  if (seconds < 0) return '-' + fmtDuration(-seconds);
  if (Math.round(seconds) < 60) return `${Math.round(seconds)} s`;
  const s = Math.round(seconds), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(r).padStart(2, '0')}`;
}

/** Pace in min/km: "7:44 /km". */
export const fmtPace = (seconds, km) => (seconds && km ? `${fmtDuration(seconds / km)} /km` : '—');

export const fmtNum = (x, digits = 1) =>
  x == null || Number.isNaN(x) ? '—' : x.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: digits });

export const fmtKg = (x) => (x == null ? '—' : `${fmtNum(x, 1)} kg`);

const DAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
/** "2027-01-04" -> "lun. 4 janv." */
export function fmtDay(iso, { weekday = true } = {}) {
  const d = new Date(iso + 'T12:00:00Z');
  return `${weekday ? DAYS[d.getUTCDay()] + ' ' : ''}${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
