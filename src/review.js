// Stage (d), PURE: the weekly review. One week (Mon-Sun), the verdict per target, the load risk, and ONE change
// for next week, picked by fixed rules in priority order (first that fires wins; the others are listed as
// "autres signaux" for Claude). Deterministic and tested: same file + same day = same advice.
// Wording proposes training/logging adjustments only; it is a tracking tool, not medical advice (footer).

import { dayNumber, addDays, weekStart, acwr, sessionLoad, weeklyRunSplit, bestE1RM } from './metrics.js';
import { allTargets } from './progress.js';
import { calorieTarget, weightAvg7, nextBenchmark, loggingSpeed, pendingDays } from './model.js';

/** Week to review: the current one on Sunday, else the last complete week. */
export function reviewWeek(today) {
  const isSunday = (dayNumber(today) + 3) % 7 === 6;
  const start = isSunday ? weekStart(today) : addDays(weekStart(today), -7);
  return { start, end: addDays(start, 6) };
}

const inWeek = (d, w) => d >= w.start && d <= w.end;
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

/** Facts about one week. */
export function weekFacts(file, w) {
  const sessions = file.sessions.filter((s) => inWeek(s.date, w));
  const prev = { start: addDays(w.start, -7), end: addDays(w.end, -7) };
  const load = sessions.reduce((s, x) => s + sessionLoad(x.minutes, x.rpe), 0);
  const prevLoad = file.sessions.filter((s) => inWeek(s.date, prev)).reduce((s, x) => s + sessionLoad(x.minutes, x.rpe), 0);
  const runs = file.sessions.filter((s) => s.kind === 'run').map((s) => ({ date: s.date, km: s.run.km, minutes: s.minutes, rpe: s.rpe }));
  const run = weeklyRunSplit(runs, w.start, { easyMaxRpe: file.settings.easy_max_rpe });
  const days = Array.from({ length: 7 }, (_, i) => addDays(w.start, i));
  const skip = pendingDays(file);
  const mealDays = days.filter((d) => !skip.has(d)).map((d) => file.meals.filter((m) => m.date === d)).filter((m) => m.length);
  const weighIns = file.body.filter((b) => b.weight_kg != null && inWeek(b.date, w)).length;
  const weightEnd = weightAvg7(file, w.end), weightPrev = weightAvg7(file, prev.end);
  return {
    week: w, sessions: sessions.length, runs: run, load, prevLoad,
    acwr: acwr(file.sessions, w.end, { high: file.settings.acwr_high }),
    strengthSessions: sessions.filter((s) => s.kind === 'strength').length,
    foodDays: mealDays.length,
    pendingDays: days.filter((d) => skip.has(d)).length,
    kcal: avg(mealDays.map((ms) => ms.reduce((s, m) => s + m.kcal, 0))),
    protein: avg(mealDays.map((ms) => ms.reduce((s, m) => s + (m.protein_g || 0), 0))),
    target: calorieTarget(file, addDays(w.end, 1)),
    weighIns, weightEnd, weightChange: weightEnd != null && weightPrev != null ? weightEnd - weightPrev : null,
    speed: loggingSpeed(file, w.start),
  };
}

/** Lifts whose best e1RM has not gone up across >= 3 sessions in the last 4 weeks. */
export function stalledLifts(file, endIso) {
  const from = addDays(endIso, -27), out = [];
  for (const e of file.exercises.filter((x) => x.kind === 'weighted')) {
    const pts = file.sessions.filter((s) => s.date >= from && s.date <= endIso)
      .map((s) => bestE1RM((s.sets || []).filter((x) => x.exercise === e.id))).filter((v) => v != null);
    if (pts.length >= 3 && Math.max(...pts.slice(1)) <= pts[0]) out.push({ exercise: e, sessions: pts.length, best: Math.max(...pts) });
  }
  return out;
}

const n0 = (x) => Math.round(x);
const pct = (x) => `${Math.round(x * 100)} %`;
const fr = (x, d = 1) => x.toLocaleString('fr-FR', { maximumFractionDigits: d });

/** Rules in priority order. Each returns null or { id, title, why }. */
export const RULES = [
  (f, x) => x.acwr?.zone === 'high' && {
    id: 'load_high',
    title: `Alléger la semaine prochaine d’environ ${pct(Math.max(0.1, 1 - (x.acwr.chronic * 1.2) / x.acwr.acute))} de charge (mêmes séances, plus courtes ou plus faciles).`,
    why: `Ratio charge 7 j / 28 j à ${fr(x.acwr.ratio, 2)}, au-dessus de ${fr(f.settings.acwr_high, 1)} : la semaine a monté plus vite que l’habitude.`,
  },
  (f, x) => (x.foodDays < 4 || x.weighIns < 3) && {
    id: 'data_gaps',
    title: x.pendingDays && x.foodDays + x.pendingDays >= 4 && x.weighIns >= 3
      ? `Lancer /calorie sur le PC : ${x.pendingDays} jour(s) ont des repas en photo à estimer.`
      : 'Saisir repas et pesée chaque jour (favoris ou photo en un appui, pesée le matin).',
    why: `${x.foodDays}/7 jours de repas complets${x.pendingDays ? ` (+${x.pendingDays} à estimer)` : ''} et ${x.weighIns} pesée(s) : trop peu pour un verdict fiable et pour la cible calorique adaptative.`,
  },
  (f, x, t) => t.weight?.verdict?.status === 'behind' && x.kcal != null && x.kcal > x.target.kcal + 150 && {
    id: 'kcal_over',
    title: `Revenir à la cible de ${x.target.kcal} kcal par jour.`,
    why: `Poids en retard sur la ligne et moyenne de ${n0(x.kcal)} kcal (+${n0(x.kcal - x.target.kcal)}) sur les jours saisis.`,
  },
  (f, x, t) => t.weight?.verdict?.status === 'behind' && {
    id: 'weight_behind',
    title: `Cible tenue mais poids en retard : viser ${x.target.kcal - 150} kcal par jour (−150) ou ajouter une sortie facile de 30 min.`,
    why: `Moyenne 7 j ${fr(t.weight.latest.value)} kg pour une ligne à ${fr(t.weight.expected_today)} kg.`,
  },
  (f, x) => x.runs.minutes > 0 && x.runs.easyShare < 0.7 && {
    id: 'too_hard',
    title: 'Courir plus lentement : transformer la séance la plus dure en footing facile (RPE ≤ 4).',
    why: `${pct(x.runs.easyShare)} du temps de course en facile, pour 80 % visés.`,
  },
  (f, x) => x.foodDays >= 4 && x.protein != null && x.protein < 0.8 * x.target.protein_g && {
    id: 'protein_low',
    title: 'Ajouter une source de protéines à chaque repas (skyr, œufs, poulet, whey).',
    why: `Moyenne ${n0(x.protein)} g pour ${x.target.protein_g} g visés : les protéines aident à garder le muscle en déficit.`,
  },
  (f, x, t) => t.run?.verdict?.status === 'behind' && {
    id: 'run_behind',
    title: 'Ajouter une sortie facile de 30 à 40 min (le volume facile fait progresser le 5 km).',
    why: `5 km en retard sur la ligne ; ${fr(x.runs.km)} km courus cette semaine.`,
  },
  (f, x, t, stalled, behindStrength) => (stalled.length || behindStrength) && {
    id: 'strength',
    title: stalled.length
      ? `${stalled[0].exercise.name} : ajouter 1 rep par série avant d’ajouter du poids (ou 1 série de plus).`
      : `${behindStrength.target.label} : ajouter 1 série à chaque séance sur cet exercice.`,
    why: stalled.length ? `1RM estimé sans progrès sur ${stalled[0].sessions} séances en 4 semaines.` : `${behindStrength.target.label} en retard sur la ligne.`,
  },
  (f, x) => x.acwr?.zone === 'low' && {
    id: 'load_low',
    title: 'Remonter la charge progressivement : +10 % maximum la semaine prochaine.',
    why: `Ratio charge 7 j / 28 j à ${fr(x.acwr.ratio, 2)} : la semaine a été nettement plus légère que l’habitude.`,
  },
];
const KEEP = { id: 'keep', title: 'Garder la même semaine : la régularité fait le progrès.', why: 'Tous les objectifs mesurés sont dans les temps et la charge est en zone normale.' };

/** The weekly review. Returns { week, targets[], facts, change, others[], nextBenchmark }. */
export function weeklyReview(file, today) {
  const w = reviewWeek(today), facts = weekFacts(file, w), targets = allTargets(file, w.end);
  const by = (kind) => targets.find((s) => s.target.metric === kind && s.ready);
  const t = { weight: by('weight_kg'), run: by('run_5k_s') };
  const behindStrength = targets.find((s) => /^(e1rm|reps):/.test(s.target.metric) && s.verdict?.status === 'behind');
  const stalled = stalledLifts(file, w.end);
  const fired = RULES.map((r) => r(file, facts, t, stalled, behindStrength)).filter(Boolean);
  return { week: w, targets, facts, change: fired[0] ?? KEEP, others: fired.slice(1, 3), nextBenchmark: nextBenchmark(file, addDays(w.end, 1)) };
}
