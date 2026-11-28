// Stage (b): series behind the charts (checked against the hand-checked ACWR fixture and simple hand sums)
// and the SVG builders (geometry sanity: no NaN, one hit target per point, bars capped and rounded).

import { targetHistory, weeklyRunning, weeklyLoad, acwrSeries, liftHistories, lastWeeks } from '../src/progress.js';
import { timeChart, barChart, sparkline, niceTicks, barPath } from '../src/charts.js';

const getJson = async (p) => (await fetch(p, { cache: 'no-store' })).json();
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

export async function progressTests({ test, assert, eq }) {
  const sample = await getJson('../data/gym-tracker.json');
  const fx = await getJson('./fixtures/acwr-6-weeks.json');
  const fixtureFile = { ...structuredClone(sample), sessions: fx.sessions.map((s, i) => ({ id: `s-${i}`, ...s, kind: s.kind === 'run' ? 'mobility' : s.kind })) };

  await test('Semaines : 12 lundis consécutifs se terminant par la semaine en cours', () => {
    const w = lastWeeks('2027-02-14', 12);
    eq(w.length, 12, 'nombre'); eq(w.at(-1), '2027-02-08', 'semaine en cours'); eq(w[0], '2026-11-23', 'première');
  });
  await test('Charge par semaine = somme durée × RPE (fixture : 1000 × 5 puis 1600)', () => {
    const l = weeklyLoad(fixtureFile, '2027-02-14', 6);
    assert(l.slice(0, 5).every((w) => w.total === 1000), JSON.stringify(l.map((w) => w.total))); eq(l[5].total, 1600, 'pic');
  });
  await test('Série ACWR : mêmes valeurs que la fixture vérifiée à la main', () => {
    const s = acwrSeries(fixtureFile, '2027-02-14', 84);
    eq(s[0].date, '2027-01-31', 'premier jour calculable (28 j d’historique)');
    for (const c of fx.hand_checked.filter((x) => x.ratio != null && x.coupled !== false)) {
      const p = s.find((q) => q.date === c.end); assert(p && near(p.ratio, c.ratio), `${c.end} ${p?.ratio}`);
    }
  });
  await test('Course par semaine : km, minutes, part facile (somme à la main)', () => {
    const f = structuredClone(sample); f.sessions = [
      { id: 'a', date: '2027-02-08', kind: 'run', minutes: 50, rpe: 3, run: { km: 8, seconds: 3000 } },
      { id: 'b', date: '2027-02-10', kind: 'run', minutes: 30, rpe: 7, run: { km: 6, seconds: 1800 } },
      { id: 'c', date: '2027-02-02', kind: 'run', minutes: 40, rpe: 4, run: { km: 6, seconds: 2400 } }];
    const w = weeklyRunning(f, '2027-02-14', 2);
    eq(w[0].km, 6, 'semaine 1'); eq(w[0].easyShare, 1, '100 % facile'); eq(w[1].km, 14, 'semaine 2'); assert(near(w[1].easyShare, 50 / 80), 'part');
  });
  await test('Historique poids : moyenne 7 jours à chaque pesée + pesées brutes', () => {
    const h = targetHistory(sample, 'weight_kg');
    eq(h.points.length, new Set(h.raw.map((r) => r.date)).size, 'un point par jour de pesée');
    const last = h.points.at(-1), win = h.raw.filter((r) => r.date <= last.date && r.date >= '2026-11-22');
    assert(near(last.value, win.reduce((s, r) => s + r.value, 0) / win.length), 'moyenne');
  });
  await test('1RM par exercice : historique trié par séance la plus récente', () => {
    const l = liftHistories(sample);
    assert(l.length >= 3 && l[0].points.at(-1).date >= l.at(-1).points.at(-1).date, l.map((x) => x.exercise.id).join());
    const sq = l.find((x) => x.exercise.id === 'squat-barre');
    assert(sq.points.at(-1).value > sq.points[0].value, 'progression du squat dans l’exemple');
  });

  await test('Graduations : arrondies et couvrant l’intervalle', () => {
    const t = niceTicks(88, 100.4, 4); assert(t[0] <= 88 && t.at(-1) >= 100.4 && t.length <= 6, JSON.stringify(t));
    eq(JSON.stringify(niceTicks(0, 100, 4)), '[0,25,50,75,100]', '0-100');
    assert(niceTicks(5, 5).length >= 2, 'valeur unique');
  });
  await test('SVG temps : aucun NaN, une cible tactile par point, ligne de rythme présente', () => {
    const pts = [{ date: '2026-11-30', value: 100 }, { date: '2026-12-07', value: 99.4 }, { date: '2026-12-14', value: 99.1 }];
    const svg = timeChart({ from: '2026-11-30', to: '2027-06-21', today: '2026-12-14',
      layers: [{ type: 'ref', a: { date: '2026-11-30', value: 100 }, b: { date: '2027-06-21', value: 88 }, cls: 'ref' }, { type: 'line', points: pts, cls: 's1', markers: true, tips: true }] });
    assert(!/NaN|undefined/.test(svg), 'NaN'); eq((svg.match(/class="hit"/g) || []).length, 3, 'cibles');
    assert(svg.includes('class="ref"') && svg.includes('juin'), 'ligne + mois');
  });
  await test('SVG barres : largeur ≤ 18 px, bout arrondi 4 px, écart de 2 px entre segments empilés', () => {
    const svg = barChart({ labels: ['a', 'b'], stacks: [{ cls: 's1', values: [40, 0] }, { cls: 's2', values: [10, 30] }] });
    assert(!/NaN|undefined/.test(svg), 'NaN');
    const widths = [...svg.matchAll(/<rect class="s1"[^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    assert(widths.every((w) => w <= 18), JSON.stringify(widths));
    eq(barPath(0, 0, 10, 20), 'M0,20V4Q0,0 4,0H6Q10,0 10,4V20Z', 'chemin arrondi');
    eq(barPath(0, 0, 10, 0), '', 'barre vide');
    eq(sparkline([{ date: '2026-11-01', value: 1 }]), '', 'sparkline à un point = rien');
  });
}
