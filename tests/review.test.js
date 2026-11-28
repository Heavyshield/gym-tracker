// Stage (d): weekly review. Each scenario is built so exactly the expected rule fires first (fictional data).

import { reviewWeek, weeklyReview, stalledLifts } from '../src/review.js';
import { buildClaudeExport } from '../src/claude-export.js';
import { addDays, dayNumber } from '../src/metrics.js';

const getJson = async (p) => (await fetch(p, { cache: 'no-store' })).json();

/** 5 calm weeks (7 Dec - 10 Jan): runs easy, one gym session, meals at target, weight on the line. */
function calmFile(sample, { runRpe = 3, kcal = 2500, protein = 160, weightOffset = -0.2, meals = true, mealsFrom = 0 } = {}) {
  const f = structuredClone(sample);
  Object.assign(f, { sample_data: false, sessions: [], body: [], meals: [], changelog: [] });
  f.settings.nutrition = { kcal_start: 2500, protein_g: 160, max_deficit_kcal: 750 };
  f.settings.benchmark = { anchor: '2027-01-30', every_days: 28 };
  const start = { date: '2026-11-30', value: 100 }, target = { date: '2027-06-21', value: 88 };
  f.targets = [{ id: 'poids', label: 'Poids', metric: 'weight_kg', unit: 'kg', direction: 'down', start, target, tolerance: 0.5 }];
  const line = (d) => 100 - 12 * (dayNumber(d) - dayNumber(start.date)) / (dayNumber(target.date) - dayNumber(start.date));
  let n = 0;
  for (let i = 0; i < 35; i++) {
    const d = addDays('2026-12-07', i), wd = i % 7;
    if (wd === 0 || wd === 4) f.sessions.push({ id: `s-${n++}`, date: d, kind: 'run', minutes: 40, rpe: runRpe, run: { km: 6, seconds: 2400 } });
    if (wd === 2) f.sessions.push({ id: `s-${n++}`, date: d, kind: 'strength', minutes: 50, rpe: 6, sets: [{ exercise: 'squat-barre', reps: 5, load: 60 + i }] });
    f.body.push({ id: `b-${i}`, date: d, weight_kg: Math.round((line(d) + weightOffset) * 10) / 10 });
    if (meals && i >= mealsFrom) f.meals.push({ id: `m-${i}`, date: d, label: 'jour', kcal, protein_g: protein });
  }
  return f;
}

export async function reviewTests({ test, assert, eq }) {
  const sample = await getJson('../data/gym-tracker.json');
  const fx = await getJson('./fixtures/acwr-6-weeks.json');

  await test('Bilan : semaine en cours le dimanche, sinon la dernière semaine complète', () => {
    eq(JSON.stringify(reviewWeek('2027-01-10')), '{"start":"2027-01-04","end":"2027-01-10"}', 'dimanche');
    eq(JSON.stringify(reviewWeek('2027-01-11')), '{"start":"2027-01-04","end":"2027-01-10"}', 'lundi suivant');
    eq(reviewWeek('2027-01-13').start, '2027-01-04', 'mercredi');
  });
  await test('Bilan : tout dans les temps → « garder la même semaine »', () => {
    const r = weeklyReview(calmFile(sample), '2027-01-11');
    eq(r.change.id, 'keep', JSON.stringify(r.change)); eq(r.facts.foodDays, 7, 'repas'); eq(r.facts.acwr.zone, 'ok', 'charge');
    eq(r.targets[0].verdict.status, 'on', 'poids');
  });
  await test('Bilan : pic de charge (fixture ACWR 1,39) → alléger de ~14 % en priorité', () => {
    const f = calmFile(sample);
    f.sessions = fx.sessions.map((s, i) => ({ id: `x-${i}`, ...s, kind: 'mobility' }));
    const r = weeklyReview(f, '2027-02-15');
    eq(r.change.id, 'load_high', r.change.id);
    assert(r.change.title.includes('14 %'), r.change.title); // 1 - 1150 × 1,2 / 1600 = 13,75 %
  });
  await test('Bilan : saisie trop rare → saisir avant de juger', () => {
    const f = calmFile(sample, { meals: false });
    eq(weeklyReview(f, '2027-01-11').change.id, 'data_gaps', 'pas de repas');
  });
  await test('Bilan : poids en retard et calories au-dessus → revenir à la cible', () => {
    // Only the reviewed week is logged (< 21 days) -> the target is still the start value 2500, not adaptive.
    const r = weeklyReview(calmFile(sample, { weightOffset: 1.5, kcal: 2900, mealsFrom: 28 }), '2027-01-11');
    eq(r.change.id, 'kcal_over', r.change.id); assert(r.change.title.includes('2500'), r.change.title);
    const r2 = weeklyReview(calmFile(sample, { weightOffset: 1.5 }), '2027-01-11');
    eq(r2.change.id, 'weight_behind', 'cible tenue mais retard');
  });
  await test('Bilan : courses trop dures (0 % facile) → ralentir ; protéines basses → en signal', () => {
    eq(weeklyReview(calmFile(sample, { runRpe: 7 }), '2027-01-11').change.id, 'too_hard', 'RPE 7');
    const r = weeklyReview(calmFile(sample, { runRpe: 7, protein: 90 }), '2027-01-11');
    eq(r.others[0]?.id, 'protein_low', 'deuxième signal');
  });
  await test('Bilan : 1RM qui stagne sur 3 séances → +1 rep par série', () => {
    const f = calmFile(sample);
    f.sessions.filter((s) => s.kind === 'strength').forEach((s) => { s.sets = [{ exercise: 'squat-barre', reps: 5, load: 80 }]; });
    eq(stalledLifts(f, '2027-01-10')[0]?.exercise.id, 'squat-barre', 'stagne');
    eq(weeklyReview(f, '2027-01-11').change.id, 'strength', 'règle force');
    eq(stalledLifts(calmFile(sample), '2027-01-10').length, 0, 'progresse');
  });
  await test('Export Claude : le bilan et « le changement » en tête', () => {
    const t = buildClaudeExport(calmFile(sample), '2027-01-11');
    const i = t.indexOf('## Bilan de la semaine'), j = t.indexOf('## Objectifs aujourd');
    assert(i > 0 && i < j && t.includes('Le changement pour la semaine prochaine'), t.slice(0, 400));
    assert(t.trim().endsWith('_Outil de suivi, pas un avis médical._'), 'pied de page');
  });
}
