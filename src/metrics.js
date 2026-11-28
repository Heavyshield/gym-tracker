// Pure training and nutrition maths. No DOM, no storage, no clock: every input is passed in.
// Checked by tests/metrics.test.js against published examples and against tests/expected.json,
// which an independent Python implementation (tests/compute_expected.py) produces.
// Dates are local calendar days as 'YYYY-MM-DD' strings; arithmetic is done on UTC day numbers.

const DAY_MS = 86400000;
export const dayNumber = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY_MS);
export const isoFromDay = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (iso, d) => isoFromDay(dayNumber(iso) + d);
/** Monday of the ISO week containing iso. */
export const weekStart = (iso) => { const n = dayNumber(iso); return isoFromDay(n - ((n + 3) % 7)); };

// ---------- Strength ----------

/** Epley (1985): 1RM = load x (1 + reps / 30). 1 rep -> the load itself. Above maxReps the
 *  estimate is unreliable: returns null (use a reps test instead). */
export function epley1RM(load, reps, { maxReps = 10 } = {}) {
  if (!(load > 0) || !(Number.isInteger(reps) && reps >= 1)) return null;
  if (reps === 1) return load;
  if (reps > maxReps) return null;
  return load * (1 + reps / 30);
}

/** Best estimated 1RM over a list of sets [{reps, load}] (null if none qualifies). */
export function bestE1RM(sets, opts) {
  let best = null;
  for (const s of sets) { const e = epley1RM(s.load, s.reps, opts); if (e != null && (best == null || e > best)) best = e; }
  return best;
}

// ---------- Running ----------

/** Riegel (1977): t2 = t1 x (d2 / d1)^1.06. Times in seconds, distances in any same unit. */
export const riegel = (t1, d1, d2, exponent = 1.06) => t1 * Math.pow(d2 / d1, exponent);

/** Weekly running volume and the easy/hard split by TIME (Seiler's 80/20 is about time in zones).
 *  A run is easy when its RPE (CR-10) <= easyMaxRpe. runs = [{date, km, minutes, rpe}]. */
export function weeklyRunSplit(runs, weekStartIso, { easyMaxRpe = 4 } = {}) {
  const a = dayNumber(weekStartIso), b = a + 6;
  let km = 0, minutes = 0, easyMin = 0;
  for (const r of runs) {
    const d = dayNumber(r.date); if (d < a || d > b) continue;
    km += r.km; minutes += r.minutes; if (r.rpe <= easyMaxRpe) easyMin += r.minutes;
  }
  return { week: weekStartIso, km, minutes, easyMin, hardMin: minutes - easyMin, easyShare: minutes ? easyMin / minutes : null };
}

// ---------- Load ----------

/** Session RPE load (Foster 2001): duration (min) x RPE (CR-10), arbitrary units. */
export const sessionLoad = (minutes, rpe) => minutes * rpe;

/** Sum of session loads per day: Map(dayNumber -> load). sessions = [{date, minutes, rpe}]. */
export function dailyLoads(sessions) {
  const m = new Map();
  for (const s of sessions) { const d = dayNumber(s.date); m.set(d, (m.get(d) || 0) + sessionLoad(s.minutes, s.rpe)); }
  return m;
}

/** Acute:chronic workload ratio on rolling sums ending on endIso (inclusive).
 *  acute = last 7 days. chronic (weekly average): coupled = last 28 days / 4 (Gabbett's original, where the
 *  0.8-1.3 band comes from); uncoupled = the 21 days before the acute week / 3.
 *  Needs 28 days of history (first session on or before endIso - 27), else null.
 *  zone: 'high' > high (1.3), 'low' < low (0.8), else 'ok'. */
export function acwr(sessions, endIso, { coupled = true, high = 1.3, low = 0.8 } = {}) {
  if (!sessions.length) return null;
  const loads = dailyLoads(sessions), end = dayNumber(endIso);
  const first = Math.min(...loads.keys());
  if (first > end - 27) return null;
  const sum = (from, to) => { let t = 0; for (let d = from; d <= to; d++) t += loads.get(d) || 0; return t; };
  const acute = sum(end - 6, end);
  const chronic = coupled ? sum(end - 27, end) / 4 : sum(end - 27, end - 7) / 3;
  if (!(chronic > 0)) return null;
  const ratio = acute / chronic;
  return { acute, chronic, ratio, zone: ratio > high ? 'high' : ratio < low ? 'low' : 'ok' };
}

// ---------- Targets and pace lines ----------

/** Value of the straight line from start {date, value} to target {date, value} on iso. */
export function paceValue(start, target, iso) {
  const a = dayNumber(start.date), b = dayNumber(target.date), t = Math.min(Math.max(dayNumber(iso), a), b); // flat outside its dates
  if (b === a) return target.value;
  return start.value + (target.value - start.value) * (t - a) / (b - a);
}

/** Verdict for a measurement {date, value} against the line. direction 'down' = lower is better
 *  (weight, waist, 5 km time), 'up' = higher is better. tolerance = noise band in the target's unit
 *  (counted as on pace). Returns { expected, gap (positive = better than the line), status: 'on'|'behind' }. */
export function paceVerdict(start, target, measurement, { direction = 'down', tolerance = 0 } = {}) {
  const expected = paceValue(start, target, measurement.date);
  const gap = direction === 'down' ? expected - measurement.value : measurement.value - expected;
  return { expected, gap, status: gap >= -tolerance ? 'on' : 'behind' };
}

/** Rate still needed per week from the latest measurement to the target (target unit / week). */
export function requiredWeeklyRate(latest, target) {
  const days = dayNumber(target.date) - dayNumber(latest.date);
  return days > 0 ? (target.value - latest.value) * 7 / days : null;
}

// ---------- Energy balance ----------

export const KCAL_PER_KG = 7700; // Wishnofsky's rule; the adaptive estimate below absorbs its error over weeks.

/** Least-squares slope of points [{date, value}] in value per day (null if < 2 distinct days). */
export function slopePerDay(points) {
  const n = points.length; if (n < 2) return null;
  const xs = points.map((p) => dayNumber(p.date)), ys = points.map((p) => p.value);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  return sxx ? sxy / sxx : null;
}

/** Adaptive maintenance estimate (what a dietitian does with a scale and a food log):
 *  TDEE = mean logged intake - weight slope (kg/day) x 7700, over [fromIso, toIso].
 *  intakes = [{date, kcal}] (one per logged day, summed), weights = [{date, kg}].
 *  Only days with a complete food log count for the mean; coverage is reported so the UI can say
 *  "estimation fragile" below ~80 %. */
export function estimateTdee(intakes, weights, fromIso, toIso) {
  const a = dayNumber(fromIso), b = dayNumber(toIso), days = b - a + 1;
  const byDay = new Map();
  for (const i of intakes) { const d = dayNumber(i.date); if (d >= a && d <= b) byDay.set(d, (byDay.get(d) || 0) + i.kcal); }
  const w = weights.filter((x) => { const d = dayNumber(x.date); return d >= a && d <= b; }).map((x) => ({ date: x.date, value: x.kg }));
  const slope = slopePerDay(w);
  if (!byDay.size || slope == null) return null;
  const meanIntake = [...byDay.values()].reduce((s, v) => s + v, 0) / byDay.size;
  return { tdee: meanIntake - slope * KCAL_PER_KG, meanIntake, slopeKgPerWeek: slope * 7, loggedDays: byDay.size, days, coverage: byDay.size / days };
}
