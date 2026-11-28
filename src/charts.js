// Hand-written SVG charts (no library, no CDN). PURE: each function returns an SVG string.
// Rules (dataviz skill, checked 2026-11-28): one y-axis per chart; 2px lines; markers >= 8px hit area;
// bars <= 18px with a 4px rounded data end, square at the baseline; 2px surface gap between stacked segments;
// hairline solid gridlines; text in text colors (never the series color). Colors come from CSS classes
// (.s1 / .s2 / .ref / .band...) so light/dark are switched in styles.css, not here.
// Palette validated with the skill's validator: series-1 blue + series-2 orange pass CVD, normal-vision and
// 3:1 contrast on #ffffff (light) and #1b1f26 (dark).
// Every mark carries data-tip="label" (tap readout on phones, <title> on desktop hover).

import { dayNumber, isoFromDay } from './metrics.js';
import { esc } from './format.js';

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const r1 = (x) => Math.round(x * 10) / 10;

/** "Nice" ticks covering [min, max]: about `count` round steps (1, 2, 2.5, 5 x 10^k). */
export function niceTicks(min, max, count = 4) {
  if (!(max > min)) { const pad = Math.abs(min) * 0.05 || 1; min -= pad; max += pad; }
  const raw = (max - min) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) out.push(Math.round(v / step) * step);
  return out;
}

const tip = (label) => `data-tip="${esc(label)}"><title>${esc(label)}</title`;

/** Time chart. opts: { from, to (iso), layers[], yFmt(v), tipFmt(v), height, yMin?, yMax?, today? }
 *  layers: {type:'line', points, cls, markers?} | {type:'dots', points, cls} | {type:'ref', a, b, cls, dash?}
 *          | {type:'band', y0, y1, cls} | {type:'hline', y, cls, label}  (points = [{date, value}]) */
export function timeChart({ from, to, layers, yFmt = (v) => String(v), tipFmt = yFmt, height = 170, width = 340, yMin, yMax, today, label = 'Graphique' }) {
  const M = { l: 38, r: 10, t: 10, b: 22 }, W = width - M.l - M.r, H = height - M.t - M.b;
  const x0 = dayNumber(from), x1 = Math.max(dayNumber(to), x0 + 1);
  const vals = [];
  for (const L of layers) {
    if (L.points) L.points.forEach((p) => p.value != null && vals.push(p.value));
    if (L.type === 'ref') vals.push(L.a.value, L.b.value);
    if (L.type === 'band') vals.push(L.y0, L.y1);
    if (L.type === 'hline') vals.push(L.y);
  }
  const ticks = niceTicks(yMin ?? Math.min(...vals), yMax ?? Math.max(...vals), 4);
  const y0 = ticks[0], y1 = ticks.at(-1);
  const X = (iso) => r1(M.l + ((dayNumber(iso) - x0) / (x1 - x0)) * W);
  const Y = (v) => r1(M.t + H - ((v - y0) / (y1 - y0)) * H);
  const out = [`<svg class="viz" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">`];
  for (const t of ticks) out.push(`<line class="grid" x1="${M.l}" x2="${M.l + W}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${M.l - 5}" y="${Y(t) + 4}" text-anchor="end">${esc(yFmt(t))}</text>`);
  // x ticks: <= 62 days -> one date per week (counted back from the end); longer -> first of each month
  // (every 2nd month past 7 months). Labels never closer than ~45px.
  if (x1 - x0 <= 62) {
    const step = Math.max(7, Math.ceil((x1 - x0) / 5 / 7) * 7);
    for (let d = x1; d >= x0; d -= step) {
      const iso = isoFromDay(d);
      out.push(`<text class="ax" x="${X(iso)}" y="${height - 6}" text-anchor="${d === x1 ? 'end' : 'middle'}">${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}</text>`);
    }
  } else {
    const months = [];
    for (let d = new Date(from + 'T00:00:00Z'); dayNumber(d.toISOString().slice(0, 10)) <= x1; d.setUTCMonth(d.getUTCMonth() + 1, 1)) {
      const iso = isoFromDay(Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 864e5));
      if (dayNumber(iso) >= x0) months.push(iso);
    }
    const every = months.length > 7 ? 2 : 1;
    months.forEach((m, i) => { if (i % every === 0) out.push(`<text class="ax" x="${X(m)}" y="${height - 6}" text-anchor="middle">${MONTHS[Number(m.slice(5, 7)) - 1]}</text>`); });
  }
  for (const L of layers.filter((l) => l.type === 'band')) out.push(`<rect class="${L.cls}" x="${M.l}" width="${W}" y="${Y(L.y1)}" height="${r1(Y(L.y0) - Y(L.y1))}"/>`);
  if (today && dayNumber(today) >= x0 && dayNumber(today) <= x1) out.push(`<line class="today" x1="${X(today)}" x2="${X(today)}" y1="${M.t}" y2="${M.t + H}"/>`);
  for (const L of layers) {
    if (L.type === 'hline') out.push(`<line class="${L.cls}" x1="${M.l}" x2="${M.l + W}" y1="${Y(L.y)}" y2="${Y(L.y)}"/>${L.label ? `<text class="ax" x="${M.l + W}" y="${Y(L.y) - 4}" text-anchor="end">${esc(L.label)}</text>` : ''}`);
    if (L.type === 'ref') out.push(`<line class="${L.cls}" x1="${X(L.a.date)}" y1="${Y(L.a.value)}" x2="${X(L.b.date)}" y2="${Y(L.b.value)}"/>`);
    if (L.type === 'dots') for (const p of L.points) out.push(`<circle class="${L.cls}" cx="${X(p.date)}" cy="${Y(p.value)}" r="2"/>`);
    if (L.type === 'line' && L.points.length) {
      const pts = L.points.filter((p) => p.value != null);
      out.push(`<polyline class="${L.cls} line" points="${pts.map((p) => `${X(p.date)},${Y(p.value)}`).join(' ')}"/>`);
      if (L.markers) for (const p of pts) out.push(`<circle class="${L.cls} mk" cx="${X(p.date)}" cy="${Y(p.value)}" r="4"/>`);
    }
  }
  // Hit targets last (on top): one per measured point of the main layer, r = 12 (bigger than the mark)
  const main = layers.find((l) => l.tips);
  if (main) for (const p of main.points.filter((q) => q.value != null)) out.push(`<circle class="hit" cx="${X(p.date)}" cy="${Y(p.value)}" r="12" ${tip(`${p.date.split('-').reverse().slice(0, 2).join('/')} · ${tipFmt(p.value)}`)}></circle>`);
  out.push('</svg>');
  return out.join('');
}

/** Rounded-top bar path (4px data end, square baseline). */
export function barPath(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  r = Math.min(r, h, w / 2);
  return `M${r1(x)},${r1(y + h)}V${r1(y + r)}Q${r1(x)},${r1(y)} ${r1(x + r)},${r1(y)}H${r1(x + w - r)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + r)}V${r1(y + h)}Z`;
}

/** Weekly bars, optionally stacked. opts: { labels[] (x), stacks: [{cls, values[], name}], yFmt, tips[] (one per bar), height } */
export function barChart({ labels, stacks, yFmt = (v) => String(v), tips = [], height = 150, width = 340, label = 'Graphique' }) {
  const M = { l: 38, r: 6, t: 10, b: 22 }, W = width - M.l - M.r, H = height - M.t - M.b, n = labels.length;
  const totals = labels.map((_, i) => stacks.reduce((s, k) => s + (k.values[i] || 0), 0));
  const ticks = niceTicks(0, Math.max(1, ...totals), 3), top = ticks.at(-1);
  const Y = (v) => M.t + H - (v / top) * H, slot = W / n, bw = Math.min(18, slot * 0.62), GAP = 2;
  const out = [`<svg class="viz" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">`];
  for (const t of ticks) out.push(`<line class="grid" x1="${M.l}" x2="${M.l + W}" y1="${r1(Y(t))}" y2="${r1(Y(t))}"/><text class="ax" x="${M.l - 5}" y="${r1(Y(t)) + 4}" text-anchor="end">${esc(yFmt(t))}</text>`);
  labels.forEach((lab, i) => {
    const x = M.l + slot * i + (slot - bw) / 2;
    let base = M.t + H;
    const segs = stacks.map((k) => ({ cls: k.cls, v: k.values[i] || 0 })).filter((s) => s.v > 0);
    segs.forEach((s, j) => {
      const h = (s.v / top) * H, isTop = j === segs.length - 1;
      const gap = j > 0 ? GAP : 0; // surface gap between stacked segments
      const y = base - h;
      out.push(isTop ? `<path class="${s.cls}" d="${barPath(x, y, bw, Math.max(0, h - gap))}"/>`
        : `<rect class="${s.cls}" x="${r1(x)}" y="${r1(y)}" width="${r1(bw)}" height="${r1(Math.max(0, h - gap))}"/>`);
      base = y;
    });
    if ((n - 1 - i) % Math.ceil(n / 5) === 0) out.push(`<text class="ax" x="${r1(x + bw / 2)}" y="${height - 6}" text-anchor="middle">${esc(lab)}</text>`);
    out.push(`<rect class="hit" x="${r1(M.l + slot * i)}" y="${M.t}" width="${r1(slot)}" height="${H}" ${tip(tips[i] ?? `${lab} · ${yFmt(totals[i])}`)}></rect>`);
  });
  out.push(`<line class="axis" x1="${M.l}" x2="${M.l + W}" y1="${M.t + H}" y2="${M.t + H}"/></svg>`);
  return out.join('');
}

/** Tiny line for a stat tile (no axes). points = [{date, value}] */
export function sparkline(points, { width = 120, height = 32, cls = 's1' } = {}) {
  if (points.length < 2) return '';
  const xs = points.map((p) => dayNumber(p.date)), vs = points.map((p) => p.value);
  const xa = Math.min(...xs), xb = Math.max(...xs), va = Math.min(...vs), vb = Math.max(...vs);
  const X = (x) => r1(2 + ((x - xa) / (xb - xa || 1)) * (width - 6)), Y = (v) => r1(height - 3 - ((v - va) / (vb - va || 1)) * (height - 6));
  const last = points.at(-1);
  return `<svg class="viz spark" viewBox="0 0 ${width} ${height}" aria-hidden="true"><polyline class="${cls} line" points="${points.map((p) => `${X(dayNumber(p.date))},${Y(p.value)}`).join(' ')}"/><circle class="${cls} mk" cx="${X(dayNumber(last.date))}" cy="${Y(last.value)}" r="3"/></svg>`;
}
