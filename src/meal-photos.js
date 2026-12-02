// PURE rules for meal photos: Drive names, which photos to upload, how Claude's estimates are merged into the
// file, which photos can go to Drive's trash, and how accurate the estimates are on weighed meals.
// The phone never estimates anything: a photo-only meal has kcal = null ("à estimer") until the PC runs
// /calorie (tools/calorie.py + Claude Code), which writes gym-tracker-estimations.json next to gym-tracker.json.
// The app merges that file on "Enregistrer / Ouvrir depuis Drive" (never the other way: no edit conflicts).

import { addDays } from './metrics.js';
import { isoNow, isPending } from './model.js';

export const PHOTO_FOLDER = 'gym-tracker-photos';
export const ESTIMATES_FILE = 'gym-tracker-estimations.json';
export const ESTIMATES_FORMAT = 'gym-tracker-estimations/1';
export const DEFAULT_LABEL = 'Photo';
/** Names that only mean "no name given": replaced by Claude's dish name ('À estimer' = before 2026-12-02). */
export const PLACEHOLDER_LABELS = [DEFAULT_LABEL, 'À estimer'];
/** Photos stay on Drive this many days after the meal once they are no longer needed. */
export const KEEP_DAYS = 31;

export { isPending };
/** Weighed meal (kcal typed from a kitchen scale) with a photo: Claude estimates it blind = the accuracy judge. */
export const isReference = (m) => !!m.weighed && m.kcal != null && !!m.photo;
/** Does Claude still need to look at this meal's photo? */
export const needsEstimate = (m) => !!m.photo && (isPending(m) || (isReference(m) && !m.estimate));

/** '2026-12-02_12h30_m-abc.jpg' (time optional). */
export const photoName = (m) => `${m.date}_${(m.time ?? '00:00').replace(':', 'h')}_${m.id}.jpg`;
export const photoMonth = (m) => m.date.slice(0, 7);
/** Meal id + date back from a Drive file name (null when it is not one of ours). */
export function parsePhotoName(name) {
  const r = /^(\d{4}-\d{2}-\d{2})_\d{2}h\d{2}_(m-[a-z0-9]+)\.jpg$/.exec(name);
  return r ? { date: r[1], meal_id: r[2] } : null;
}

/** Meals whose photo is on this device but not on Drive yet. */
export const toUpload = (file) => file.meals.filter((m) => m.photo && !m.photo_drive);

/** Record the Drive id of an uploaded photo. */
export function markUploaded(file, mealId, driveId) {
  const next = structuredClone(file);
  const m = next.meals.find((x) => x.id === mealId);
  if (m) m.photo_drive = driveId;
  return next;
}

const round = (x, step) => Math.round(x / step) * step;

/** Check one estimate line written by tools/calorie.py. Returns French problems (empty = OK). */
export function checkEstimate(e) {
  const errs = [];
  if (!/^m-[a-z0-9]+$/.test(e?.meal_id ?? '')) errs.push('meal_id manquant');
  if (!(e?.kcal >= 0)) errs.push('kcal manquant');
  if (e?.kcal_low != null && e?.kcal_high != null && !(e.kcal_low <= e.kcal && e.kcal <= e.kcal_high)) errs.push('fourchette incohérente');
  if (e?.protein_g != null && !(e.protein_g >= 0)) errs.push('protéines invalides');
  return errs;
}

/**
 * Merge Claude's estimates into the file. Only touches meals still "à estimer" (sets kcal, protein, dish name)
 * and weighed reference meals (stores the blind estimate, keeps the weighed kcal). Idempotent.
 * Returns { file, applied: [meal ids], skipped: [{ meal_id, why }] }.
 */
export function applyEstimates(file, est, { now = new Date() } = {}) {
  const next = structuredClone(file), applied = [], skipped = [];
  if (est?.format !== ESTIMATES_FORMAT) return { file, applied, skipped: [{ meal_id: null, why: 'format inconnu' }] };
  for (const e of est.estimates ?? []) {
    const m = next.meals.find((x) => x.id === e.meal_id);
    const errs = checkEstimate(e);
    if (errs.length) { skipped.push({ meal_id: e.meal_id ?? null, why: errs.join(', ') }); continue; }
    if (!m || !(isPending(m) || (isReference(m) && !m.estimate))) continue; // gone, typed by hand or already merged
    const estimate = { kcal: round(e.kcal, 5), by: 'claude', version: est.version ?? e.version ?? 'calorie/?' };
    if (e.kcal_low != null) estimate.kcal_low = round(e.kcal_low, 5);
    if (e.kcal_high != null) estimate.kcal_high = round(e.kcal_high, 5);
    if (e.protein_g != null) estimate.protein_g = Math.round(e.protein_g);
    if (e.dish) estimate.dish = String(e.dish).slice(0, 80);
    if (isPending(m)) {
      m.kcal = estimate.kcal;
      if (m.protein_g == null && estimate.protein_g != null) m.protein_g = estimate.protein_g;
      if (PLACEHOLDER_LABELS.includes(m.label) && estimate.dish) m.label = estimate.dish;
      next.changelog.push({ date: isoNow(now), action: 'edit', target: `meals/${m.id}`, field: 'kcal', old: null, new: m.kcal, author: 'claude', note: `estimation photo ${estimate.version}` });
    }
    m.estimate = estimate;
    applied.push(m.id);
  }
  return { file: next, applied, skipped };
}

/**
 * Drive photos that can go to the trash: [{ id, name }] in -> the ones to trash.
 * Kept: photos of meals still "à estimer", weighed meals not estimated yet, and anything younger than KEEP_DAYS.
 * A photo whose meal was deleted goes after 7 days. Files that are not ours are never touched.
 */
export function photosToTrash(file, driveList, today) {
  const byId = new Map(file.meals.map((m) => [m.id, m]));
  return driveList.filter((f) => {
    const p = parsePhotoName(f.name);
    if (!p) return false;
    const m = byId.get(p.meal_id);
    if (!m) return p.date < addDays(today, -7);
    return !needsEstimate(m) && p.date < addDays(today, -KEEP_DAYS);
  });
}

/** Local copies (IndexedDB) that can go: already on Drive and older than KEEP_DAYS (Drive keeps the copy). */
export function localPhotosToDrop(file, ids, today) {
  const byId = new Map(file.meals.map((m) => [m.id, m]));
  return ids.filter((id) => { const m = byId.get(id); return !!m?.photo_drive && m.date < addDays(today, -KEEP_DAYS); });
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

/** Judge: blind estimates vs kitchen-scale kcal on weighed meals.
 *  { n, medianAbsPct, biasPct (mean signed, + = Claude too high), rows: [{ meal, weighed, estimated, pct }] }. */
export function estimateAccuracy(file) {
  const rows = file.meals.filter((m) => isReference(m) && m.estimate && m.kcal > 0)
    .map((m) => ({ meal: m, weighed: m.kcal, estimated: m.estimate.kcal, pct: (m.estimate.kcal - m.kcal) / m.kcal }));
  return {
    n: rows.length, rows,
    medianAbsPct: median(rows.map((r) => Math.abs(r.pct))),
    biasPct: rows.length ? rows.reduce((s, r) => s + r.pct, 0) / rows.length : null,
  };
}
