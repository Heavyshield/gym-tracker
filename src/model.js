// Pure operations on gym-tracker.json: add / remove entries, day summary, last set, calorie target,
// benchmark calendar. Every mutation returns a NEW file (structuredClone); revision is bumped on save
// (store.js), not per edit. No DOM, no storage; ids and "now" can be passed in for tests.

import { dayNumber, addDays, estimateTdee, requiredWeeklyRate, KCAL_PER_KG, sessionLoad, acwr } from './metrics.js';

export const FORMAT = 'gym-tracker/1';
export const COLLECTIONS = ['sessions', 'body', 'meals', 'meal_templates'];

/** Local calendar day of a Date as 'YYYY-MM-DD'. */
export const localDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
export const isoNow = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
export const newId = (prefix, now = Date.now()) => `${prefix}-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const PREFIX = { sessions: 's', body: 'b', meals: 'm', meal_templates: 't' };

/** Add an entry to a collection. entry.id is generated when missing. Entries stay sorted by date. */
export function addEntry(file, collection, entry, { now = Date.now() } = {}) {
  if (!COLLECTIONS.includes(collection)) throw new Error(`collection inconnue ${collection}`);
  const next = structuredClone(file);
  const e = { id: entry.id || newId(PREFIX[collection], now), ...entry };
  next[collection].push(e);
  if (collection !== 'meal_templates') next[collection].sort((a, b) => a.date.localeCompare(b.date));
  return { file: next, entry: e };
}

/** Remove an entry by id; the full entry is kept in the changelog. */
export function removeEntry(file, collection, id, { now = new Date(), author = 'user' } = {}) {
  const next = structuredClone(file);
  const i = next[collection].findIndex((e) => e.id === id);
  if (i < 0) return { file, removed: null };
  const [removed] = next[collection].splice(i, 1);
  next.changelog.push({ date: isoNow(now), action: 'remove', target: `${collection}/${id}`, old: removed, author });
  return { file: next, removed };
}

/** Put back an entry removed a moment ago (undo): drops the matching changelog line. */
export function undoRemove(file, collection, entry) {
  const next = structuredClone(file);
  next[collection].push(entry);
  if (collection !== 'meal_templates') next[collection].sort((a, b) => a.date.localeCompare(b.date));
  const k = next.changelog.findLastIndex((c) => c.action === 'remove' && c.target === `${collection}/${entry.id}`);
  if (k >= 0) next.changelog.splice(k, 1);
  return next;
}

/** Last logged set for an exercise (latest session date, last set in it), with its date. */
export function lastSet(file, exerciseId) {
  for (let i = file.sessions.length - 1; i >= 0; i--) {
    const s = file.sessions[i];
    const sets = (s.sets || []).filter((x) => x.exercise === exerciseId);
    if (sets.length) return { ...sets[sets.length - 1], date: s.date, count: sets.length };
  }
  return null;
}

/** Exercise ids by most recent use first, then the never-used ones in file order. */
export function exercisesByRecency(file) {
  const seen = [];
  for (let i = file.sessions.length - 1; i >= 0; i--) {
    for (const x of [...(file.sessions[i].sets || [])].reverse()) if (!seen.includes(x.exercise)) seen.push(x.exercise);
  }
  return [...seen.filter((id) => file.exercises.some((e) => e.id === id)), ...file.exercises.map((e) => e.id).filter((id) => !seen.includes(id))];
}

/** Templates by how often they were used in the last 60 days, then file order. */
export function templatesByUse(file, today) {
  const from = dayNumber(today) - 60, n = new Map();
  for (const m of file.meals) if (m.template && dayNumber(m.date) >= from) n.set(m.template, (n.get(m.template) || 0) + 1);
  return [...file.meal_templates].sort((a, b) => (n.get(b.id) || 0) - (n.get(a.id) || 0));
}

/** Latest value of a body field on or before a date: { date, value } or null. */
export function latestBody(file, field, onOrBefore = '9999-12-31') {
  for (let i = file.body.length - 1; i >= 0; i--) {
    const b = file.body[i];
    if (b.date <= onOrBefore && b[field] != null) return { date: b.date, value: b[field] };
  }
  return null;
}

/** Average weight over the 7 days ending on `day` (smooths water swings), or null. */
export function weightAvg7(file, day) {
  const a = dayNumber(day) - 6, b = dayNumber(day);
  const v = file.body.filter((x) => x.weight_kg != null && dayNumber(x.date) >= a && dayNumber(x.date) <= b).map((x) => x.weight_kg);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

/** Meal "à estimer": photo taken, calories not known yet (Claude estimates it on the PC, see meal-photos.js). */
export const isPending = (m) => m.kcal == null;
/** Days with at least one meal "à estimer": their total is incomplete. */
export const pendingDays = (file) => new Set(file.meals.filter(isPending).map((m) => m.date));
/** One intake per meal, days with a meal "à estimer" left out (a partial day would bias the maintenance). */
export function completeIntakes(file) {
  const skip = pendingDays(file);
  return file.meals.filter((m) => !skip.has(m.date)).map((m) => ({ date: m.date, kcal: m.kcal }));
}

/** Everything logged on one day + totals (pending = meals "à estimer", not in kcal / protein). */
export function daySummary(file, day) {
  const meals = file.meals.filter((m) => m.date === day);
  const sessions = file.sessions.filter((s) => s.date === day);
  const body = file.body.filter((b) => b.date === day);
  return {
    day, meals, sessions, body,
    kcal: meals.reduce((s, m) => s + (m.kcal || 0), 0),
    protein: meals.reduce((s, m) => s + (m.protein_g || 0), 0),
    pending: meals.filter(isPending).length,
    load: sessions.reduce((s, x) => s + sessionLoad(x.minutes, x.rpe), 0),
  };
}

export const ageOn = (birth, day) => {
  if (!birth) return null;
  const [by, bm, bd] = birth.split('-').map(Number), [y, m, d] = day.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
};

/** Mifflin-St Jeor (1990) resting energy, kcal/day. */
export const mifflin = (sex, kg, cm, age) => 10 * kg + 6.25 * cm - 5 * age + (sex === 'm' ? 5 : -161);

/** Today's calorie target.
 *  - adaptive: once the last 28 days hold >= 21 days of food log AND >= 8 weigh-ins: measured maintenance
 *    (estimateTdee) minus the deficit the weight target still needs (requiredWeeklyRate x 7700 / 7),
 *    capped at settings.nutrition.max_deficit_kcal (default 750), rounded to 50 kcal.
 *  - otherwise the starting figure (settings.nutrition.kcal_start).
 *  Returns { kcal, protein_g, source: 'start' | 'adaptive', tdee?, deficit?, coverage? }. */
export function calorieTarget(file, today) {
  const n = file.settings.nutrition, protein_g = n.protein_g;
  const from = addDays(today, -28), to = addDays(today, -1);
  const intakes = completeIntakes(file);
  const weights = file.body.filter((b) => b.weight_kg != null).map((b) => ({ date: b.date, kg: b.weight_kg }));
  const weighIns = weights.filter((w) => w.date >= from && w.date <= to).length;
  const est = estimateTdee(intakes, weights, from, to);
  const wt = file.targets.find((t) => t.metric === 'weight_kg' && t.target.value != null);
  if (!est || est.loggedDays < 21 || weighIns < 8 || !wt) return { kcal: n.kcal_start, protein_g, source: 'start', coverage: est?.coverage ?? 0 };
  const avg = weightAvg7(file, to) ?? weights.at(-1).kg;
  const rate = requiredWeeklyRate({ date: today, value: avg }, wt.target) ?? 0; // kg / week, negative = loss
  const deficit = Math.min(Math.max(-rate * KCAL_PER_KG / 7, 0), n.max_deficit_kcal ?? 750);
  return { kcal: Math.round((est.tdee - deficit) / 50) * 50, protein_g, source: 'adaptive', tdee: est.tdee, deficit, coverage: est.coverage };
}

// ---------- Stage (c): benchmark days and targets fixed from the first result ----------

/** How a target "à fixer" gets its value from the first measurement (user decisions 2026-11-28):
 *  waist -10 cm, 5 km = 85 % of the trial time, max reps x2, estimated 1RM x1.25.
 *  settings.auto_targets (by metric kind) and target.auto override these. */
export const DEFAULT_AUTO = { waist_cm: { delta: -10 }, run_5k_s: { ratio: 0.85 }, reps: { ratio: 2 }, e1rm: { ratio: 1.25 }, weight_kg: { delta: -10 } };
const ROUND = { kg: 0.5, cm: 0.5, s: 5, reps: 1 };
const roundTo = (v, step) => Math.round(v / step) * step;

export function autoRule(file, t) {
  const kind = t.metric.split(':')[0];
  return t.auto ?? file.settings.auto_targets?.[kind] ?? DEFAULT_AUTO[kind] ?? null;
}
export function applyRule(rule, value, unit) {
  if (!rule || value == null) return null;
  const v = rule.ratio != null ? value * rule.ratio : value + (rule.delta ?? 0);
  return unit === 'reps' ? Math.ceil(v) : roundTo(v, ROUND[unit] ?? 0.1);
}

/** Targets still "à fixer" that now have a first measurement on/after their start date.
 *  history(metric) -> [{date, value}] is passed in (progress.targetHistory) to keep this module independent.
 *  Returns [{ target, measured: {date, value}, rule, proposed }]. */
export function pendingFixes(file, history) {
  const out = [];
  for (const t of file.targets) {
    if (t.start.value != null && t.target.value != null) continue;
    const from = addDays(t.start.date, -7); // a test done a few days early still counts
    const first = history(t.metric).find((p) => p.date >= from && p.value != null);
    if (!first) continue;
    const rule = autoRule(file, t);
    out.push({ target: t, measured: { date: first.date, value: first.value }, rule, proposed: applyRule(rule, first.value, t.unit) });
  }
  return out;
}

/** Fix a target: start = measured point, end value = chosen value. One changelog line per field. */
export function fixTarget(file, id, start, targetValue, { now = new Date(), author = 'user' } = {}) {
  const next = structuredClone(file), t = next.targets.find((x) => x.id === id);
  if (!t) throw new Error(`objectif inconnu ${id}`);
  const date = isoNow(now);
  next.changelog.push({ date, action: 'edit', target: `targets/${id}`, field: 'start', old: t.start, new: start, author });
  next.changelog.push({ date, action: 'edit', target: `targets/${id}`, field: 'target.value', old: t.target.value, new: targetValue, author });
  t.start = { date: start.date, value: start.value };
  t.target = { ...t.target, value: targetValue };
  delete t.note;
  return next;
}

/** Entries for one test day from the test sheet. input: { date, run? {km, seconds}, reps? {exerciseId: n},
 *  weight_kg?, waist_cm?, log_ms }. Returns the new file (all entries benchmark: true). */
export function addBenchmark(file, input, { now = Date.now() } = {}) {
  let f = file;
  const { date, log_ms } = input;
  if (input.run) f = addEntry(f, 'sessions', { date, kind: 'run', minutes: Math.round(input.run.seconds / 6) / 10, rpe: 9, benchmark: true, run: input.run, log_ms }, { now }).file;
  const reps = Object.entries(input.reps || {}).filter(([, n]) => n >= 1);
  if (reps.length) f = addEntry(f, 'sessions', { date, kind: 'strength', minutes: Math.max(5, reps.length * 4), rpe: 8, benchmark: true, sets: reps.map(([exercise, n]) => ({ exercise, reps: n, load: 0 })), log_ms }, { now: now + 1 }).file;
  if (input.weight_kg != null || input.waist_cm != null) {
    const b = { date, benchmark: true, log_ms };
    if (input.weight_kg != null) b.weight_kg = input.weight_kg;
    if (input.waist_cm != null) b.waist_cm = input.waist_cm;
    f = addEntry(f, 'body', b, { now: now + 2 }).file;
  }
  return f;
}

/** Days with benchmark entries, oldest first (what was actually measured, whatever the calendar said). */
export function benchmarkDaysDone(file) {
  const s = new Set([...file.sessions, ...file.body].filter((e) => e.benchmark).map((e) => e.date));
  return [...s].sort();
}

/** Benchmark days: anchor, anchor + every_days, ... up to goal_date. */
export function benchmarkDays(file) {
  const { anchor, every_days } = file.settings.benchmark, out = [];
  for (let d = anchor; d <= file.profile.goal_date; d = addDays(d, every_days)) out.push(d);
  return out;
}
export const nextBenchmark = (file, today) => benchmarkDays(file).find((d) => d >= today) ?? null;

/** ACWR today from all sessions (null until 28 days of history). */
export const loadRatio = (file, today) => acwr(file.sessions, today, { high: file.settings.acwr_high });

/** Cross-checks the schema cannot express. Returns French messages (empty = OK). */
export function crossCheck(file) {
  const errs = [], ex = new Set(file.exercises.map((e) => e.id)), tpl = new Set(file.meal_templates.map((t) => t.id));
  const dup = (list, what) => { const s = new Set(); for (const x of list) { if (s.has(x.id)) errs.push(`${what} : id en double « ${x.id} »`); s.add(x.id); } };
  dup(file.targets, 'objectifs'); dup(file.exercises, 'exercices'); dup(file.sessions, 'séances'); dup(file.body, 'mesures'); dup(file.meals, 'repas'); dup(file.meal_templates, 'favoris');
  file.sessions.forEach((s) => (s.sets || []).forEach((x, i) => { if (!ex.has(x.exercise)) errs.push(`séance ${s.id} série ${i + 1} : exercice inconnu « ${x.exercise} »`); }));
  file.sessions.forEach((s) => { if (s.kind === 'run' && !s.run) errs.push(`séance ${s.id} : course sans distance/temps`); });
  file.meals.forEach((m) => { if (m.kcal == null && !m.photo) errs.push(`repas ${m.id} : ni calories ni photo`); });
  file.meals.forEach((m) => { if (m.template && !tpl.has(m.template)) errs.push(`repas ${m.id} : favori inconnu « ${m.template} » (gardé, sans lien)`); });
  file.targets.forEach((t) => { const [k, id] = t.metric.split(':'); if (id && !ex.has(id)) errs.push(`objectif ${t.id} : exercice inconnu « ${id} »`); });
  return errs;
}

/** Median of log_ms per kind of entry, for the "< 30 s" check: { run, strength_set, strength_end, mobility, meal, body }. */
export function loggingSpeed(file, fromDay = '0000-01-01') {
  const buckets = { run: [], strength_set: [], strength_end: [], mobility: [], meal: [], meal_photo: [], body: [] };
  for (const s of file.sessions) {
    if (s.date < fromDay) continue;
    if (s.kind === 'strength') { (s.sets || []).forEach((x) => x.log_ms != null && buckets.strength_set.push(x.log_ms)); if (s.log_ms != null) buckets.strength_end.push(s.log_ms); }
    else if (s.log_ms != null) buckets[s.kind].push(s.log_ms);
  }
  // meal_photo = photo without typed calories (estimated later by Claude): the < 5 s path.
  for (const m of file.meals) if (m.date >= fromDay && m.log_ms != null) buckets[m.photo && (m.kcal == null || (m.estimate && !m.weighed)) ? 'meal_photo' : 'meal'].push(m.log_ms);
  for (const b of file.body) if (b.date >= fromDay && b.log_ms != null) buckets.body.push(b.log_ms);
  const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  return Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, { n: v.length, median_ms: med(v), max_ms: v.length ? Math.max(...v) : null, over_30s: v.filter((x) => x > 30000).length }]));
}

/** A new person's own file: profile + settings, targets "à fixer" (weight, waist, 5 km: proposed after the first
 *  test day), the generic exercise list passed in, no entries. First test day one week after `today`.
 *  Starting calories / protein: Mifflin x 1.55 and 1.6 g/kg when weight and birth date are known, else a plain
 *  default; the adaptive target replaces them after 3 weeks of logging. */
export function blankFile({ name, sex, height_cm, birth_date, weight_kg, goal_date, today, exercises = [], now = new Date() }) {
  const round = (x, step) => Math.round(x / step) * step;
  const kcal = weight_kg && birth_date ? round(mifflin(sex, weight_kg, height_cm, ageOn(birth_date, today)) * 1.55, 50) : sex === 'f' ? 2000 : 2500;
  const goal = goal_date || addDays(today, 182);
  const target = (id, label, metric, unit, tolerance) =>
    ({ id, label, metric, unit, direction: 'down', start: { date: today, value: null }, target: { date: goal, value: null }, tolerance });
  const file = {
    format: FORMAT, schema_version: 1, revision: 0, updated_at: isoNow(now), sample_data: false,
    profile: { ...(name ? { name } : {}), sex, height_cm, ...(birth_date ? { birth_date } : {}), start_date: today, goal_date: goal },
    settings: { easy_max_rpe: 4, acwr_high: 1.3, benchmark: { anchor: addDays(today, 7), every_days: 28 },
      nutrition: { kcal_start: kcal, protein_g: weight_kg ? round(weight_kg * 1.6, 5) : sex === 'f' ? 100 : 140, activity_factor: 1.55, max_deficit_kcal: 750 } },
    targets: [target('poids', 'Poids', 'weight_kg', 'kg', 0.5), target('taille', 'Tour de taille', 'waist_cm', 'cm', 1), target('5km', '5 km', 'run_5k_s', 's', 15)],
    exercises: structuredClone(exercises), sessions: [], body: [], meals: [], meal_templates: [], changelog: [],
  };
  return weight_kg ? addEntry(file, 'body', { date: today, weight_kg }, { now: now.getTime() }).file : file;
}
