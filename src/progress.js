// Pure: history and current value of each target's metric, verdict against the pace line, and the weekly
// series behind the Progrès charts. The pace line runs from the target's start point to its end point;
// "still needed" is recomputed from the latest measurement (requiredWeeklyRate), so each benchmark result
// redraws the line from today to the target.

import { paceVerdict, paceValue, requiredWeeklyRate, riegel, bestE1RM, weeklyRunSplit, weekStart, addDays, acwr, sessionLoad, dayNumber } from './metrics.js';
import { weightAvg7 } from './model.js';

/** Full history of a target metric, oldest first: { points: [{date, value}], raw?: [{date, value}], how }.
 *  weight_kg: points = 7-day average on each weigh-in day, raw = the weigh-ins themselves.
 *  waist_cm: each measure. run_5k_s: BENCHMARK runs of 4.5-6 km scaled to 5 km (Riegel).
 *  e1rm:<ex>: best Epley set per session (any session). reps:<ex>: max reps on BENCHMARK sessions only. */
export function targetHistory(file, metric) {
  const [kind, ex] = metric.split(':');
  if (kind === 'weight_kg') {
    const raw = file.body.filter((b) => b.weight_kg != null).map((b) => ({ date: b.date, value: b.weight_kg }));
    const days = [...new Set(raw.map((r) => r.date))];
    return { points: days.map((d) => ({ date: d, value: weightAvg7(file, d) })), raw, how: 'moyenne 7 jours' };
  }
  if (kind === 'waist_cm') return { points: file.body.filter((b) => b.waist_cm != null).map((b) => ({ date: b.date, value: b.waist_cm })), how: 'dernière mesure' };
  if (kind === 'run_5k_s') {
    const tt = file.sessions.filter((s) => s.kind === 'run' && s.benchmark && s.run.km >= 4.5 && s.run.km <= 6);
    return { points: tt.map((s) => ({ date: s.date, value: riegel(s.run.seconds, s.run.km, 5), km: s.run.km })), how: 'test chronométré' };
  }
  const points = [];
  for (const s of file.sessions) {
    if (kind === 'reps' && !s.benchmark) continue; // a max test, not ordinary sets
    const sets = (s.sets || []).filter((x) => x.exercise === ex);
    if (!sets.length) continue;
    const value = kind === 'e1rm' ? bestE1RM(sets) : Math.max(...sets.map((x) => x.reps));
    if (value != null) points.push({ date: s.date, value });
  }
  return { points, how: kind === 'e1rm' ? 'meilleure série (Epley)' : 'max de reps (jour de test)' };
}

/** Latest measured value for a metric on or before a day: { date, value, how } or null. */
export function latestValue(file, metric, onOrBefore = '9999-12-31') {
  const h = targetHistory(file, metric), p = h.points.filter((x) => x.date <= onOrBefore).at(-1);
  if (!p) return null;
  const how = metric === 'run_5k_s' ? `test ${p.km} km` : h.how;
  return { date: p.date, value: p.value, how };
}

/** Status of one target: { target, latest, ready, verdict, expected_today, still_per_week } */
export function targetStatus(file, t, today) {
  const latest = latestValue(file, t.metric, today);
  if (t.start.value == null || t.target.value == null) return { target: t, latest, ready: false };
  const verdict = latest ? paceVerdict(t.start, t.target, latest, { direction: t.direction, tolerance: t.tolerance ?? 0 }) : null;
  return {
    target: t, latest, ready: true, verdict,
    expected_today: paceValue(t.start, t.target, today),
    still_per_week: requiredWeeklyRate(latest ?? t.start, t.target),
  };
}

export const allTargets = (file, today) => file.targets.map((t) => targetStatus(file, t, today));

const runsOf = (file) => file.sessions.filter((s) => s.kind === 'run').map((s) => ({ date: s.date, km: s.run.km, minutes: s.minutes, rpe: s.rpe }));

/** This week's running (Mon-Sun containing today). */
export const runWeek = (file, today) => weeklyRunSplit(runsOf(file), weekStart(today), { easyMaxRpe: file.settings.easy_max_rpe });

/** Mondays of the n weeks ending with the week of `today`, oldest first. */
export const lastWeeks = (today, n) => Array.from({ length: n }, (_, i) => addDays(weekStart(today), -7 * (n - 1 - i)));

/** Weekly running for the last n weeks: [{week, km, minutes, easyMin, hardMin, easyShare}]. */
export function weeklyRunning(file, today, n = 12) {
  const runs = runsOf(file);
  return lastWeeks(today, n).map((w) => weeklyRunSplit(runs, w, { easyMaxRpe: file.settings.easy_max_rpe }));
}

/** Weekly session load (min x RPE) for the last n weeks, split by kind: [{week, total, run, strength, mobility}]. */
export function weeklyLoad(file, today, n = 12) {
  return lastWeeks(today, n).map((w) => {
    const a = dayNumber(w), out = { week: w, total: 0, run: 0, strength: 0, mobility: 0 };
    for (const s of file.sessions) {
      const d = dayNumber(s.date); if (d < a || d > a + 6) continue;
      const l = sessionLoad(s.minutes, s.rpe); out[s.kind] += l; out.total += l;
    }
    return out;
  });
}

/** Daily ACWR over the last `days` days ending today: [{date, ratio, zone}] (days without 28-day history skipped). */
export function acwrSeries(file, today, days = 84) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(today, -i), r = acwr(file.sessions, d, { high: file.settings.acwr_high });
    if (r) out.push({ date: d, ratio: r.ratio, zone: r.zone });
  }
  return out;
}

/** One row per benchmark day actually done: for each target, the value measured THAT day and the verdict
 *  against the pace line on that day. This is the table the user checks against his own results.
 *  Returns [{ date, cells: [{ target, value, verdict: 'on'|'behind'|null }] }], oldest first. */
export function benchmarkResults(file, days) {
  return days.map((date) => ({
    date,
    cells: file.targets.map((t) => {
      const h = targetHistory({ ...file, sessions: file.sessions.filter((s) => s.date !== date || s.benchmark) }, t.metric);
      const p = h.points.find((x) => x.date === date);
      if (!p) return { target: t, value: null, verdict: null };
      const ready = t.start.value != null && t.target.value != null;
      return { target: t, value: p.value, verdict: ready ? paceVerdict(t.start, t.target, p, { direction: t.direction, tolerance: t.tolerance ?? 0 }).status : null };
    }),
  }));
}

/** Weighted lifts that have at least one estimated 1RM: [{exercise, points:[{date,value}]}], most recent first. */
export function liftHistories(file) {
  return file.exercises.filter((e) => e.kind === 'weighted')
    .map((e) => ({ exercise: e, points: targetHistory(file, `e1rm:${e.id}`).points }))
    .filter((x) => x.points.length)
    .sort((a, b) => b.points.at(-1).date.localeCompare(a.points.at(-1).date));
}
