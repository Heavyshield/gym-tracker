// Published examples (Epley, Riegel), the hand-checked 6-week ACWR fixture, and agreement with the
// independent Python implementation (tests/expected.json, produced by tests/compute_expected.py).

import * as m from '../src/metrics.js';

const getJson = async (p) => (await fetch(p, { cache: 'no-store' })).json();
const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol;
const mmss = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

export async function metricsTests({ test, assert, eq }) {
  const expected = await getJson('./expected.json');
  const acwrFx = await getJson('./fixtures/acwr-6-weeks.json');
  const tdeeFx = await getJson('./fixtures/tdee-3-weeks.json');

  await test('Epley : 100 kg × 5 = 116,7 kg (exemple publié)', () => {
    eq(Math.round(m.epley1RM(100, 5) * 10) / 10, 116.7, '1RM estimé');
  });
  await test('Epley : 1 rep = la charge ; > 10 reps = null (test de reps à la place)', () => {
    eq(m.epley1RM(80, 1), 80, '1 rep'); eq(m.epley1RM(20, 15), null, '15 reps'); eq(m.epley1RM(0, 5), null, 'charge 0');
    eq(m.epley1RM(20, 2.5), null, 'reps non entières');
  });
  await test('Epley : meilleur 1RM d’une série de séries', () => {
    const b = m.bestE1RM([{ reps: 8, load: 60 }, { reps: 5, load: 65 }, { reps: 12, load: 50 }]);
    // 60 x 8 = 76.0 beats 65 x 5 = 75.83; 50 x 12 is out of Epley's range and ignored.
    assert(near(b, 76), `reçu ${b}`);
  });
  await test('Riegel : 5 km en 25:00 → 10 km ≈ 52:07 (exemple publié)', () => {
    eq(mmss(m.riegel(1500, 5, 10)), '52:07', '10 km');
  });
  await test('Accord avec Python : Epley et Riegel', () => {
    for (const e of expected.epley) assert(near(m.epley1RM(e.load, e.reps), e.e1rm), JSON.stringify(e));
    for (const e of expected.riegel) assert(near(m.riegel(e.t1, e.d1, e.d2), e.t2, 1e-3), JSON.stringify(e));
  });

  await test('ACWR : fixture 6 semaines vérifiée à la main (couplé et découplé)', () => {
    for (const c of acwrFx.hand_checked) {
      const r = m.acwr(acwrFx.sessions, c.end, { coupled: c.coupled ?? true });
      if (c.ratio === null) { eq(r, null, `${c.end} historique insuffisant`); continue; }
      eq(r.acute, c.acute, `${c.end} aigu`); eq(r.chronic, c.chronic, `${c.end} chronique`);
      assert(near(r.ratio, c.ratio, 1e-12), `${c.end} ratio ${r.ratio} ≠ ${c.ratio}`); eq(r.zone, c.zone, `${c.end} zone`);
    }
  });
  await test('ACWR : avertissement au-dessus de 1,3 dès le mardi de la semaine de pic', () => {
    // Mon 02-08: acute 300+200+300+400 = 1200, chronic (800 + 3000 + 400) / 4 = 1050 -> 1.14
    eq(m.acwr(acwrFx.sessions, '2027-02-08').zone, 'ok', 'lundi (1200/1050 = 1,14)');
    // Tue 02-09: acute 300+200+300+400+300 = 1500, chronic (800 + 3000 + 700) / 4 = 1125 -> 1.33
    eq(m.acwr(acwrFx.sessions, '2027-02-09').zone, 'high', 'mardi (1500/1125 = 1,33)');
  });
  await test('Accord avec Python : ACWR', () => {
    for (const e of expected.acwr) {
      const r = m.acwr(acwrFx.sessions, e.end, { coupled: e.coupled });
      if (e.ratio === null) { eq(r, null, e.end); continue; }
      assert(near(r.ratio, e.ratio, 1e-9) && r.acute === e.acute && r.chronic === e.chronic, `${e.end} ${JSON.stringify(r)}`);
    }
  });

  await test('Charge de séance = durée × RPE ; semaine ISO commence le lundi', () => {
    eq(m.sessionLoad(45, 7), 315, 'charge'); eq(m.weekStart('2027-02-14'), '2027-02-08', 'dimanche'); eq(m.weekStart('2027-02-08'), '2027-02-08', 'lundi');
  });
  await test('80/20 : part facile calculée en temps, pas en séances', () => {
    const runs = [
      { date: '2027-02-08', km: 8, minutes: 50, rpe: 3 }, { date: '2027-02-10', km: 6, minutes: 30, rpe: 7 },
      { date: '2027-02-13', km: 14, minutes: 90, rpe: 4 }, { date: '2027-02-15', km: 5, minutes: 30, rpe: 3 },
    ];
    const w = m.weeklyRunSplit(runs, '2027-02-08');
    eq(w.km, 28, 'km'); eq(w.minutes, 170, 'minutes'); eq(w.easyMin, 140, 'facile'); assert(near(w.easyShare, 140 / 170), 'part');
    eq(m.weeklyRunSplit([], '2027-02-08').easyShare, null, 'semaine vide');
  });

  await test('Ligne de rythme : 100 → 88 kg en 29 semaines, verdict dans les temps / en retard', () => {
    const start = { date: '2026-11-30', value: 100 }, target = { date: '2027-06-21', value: 88 };
    eq(m.paceValue(start, target, '2026-11-28'), 100, 'avant le départ = valeur de départ');
    eq(m.paceValue(start, target, '2027-07-01'), 88, 'après l’échéance = cible');
    const mid = m.paceValue(start, target, '2027-03-15');
    assert(near(mid, 100 - 12 * 105 / 203), `mi-parcours ${mid}`);
    eq(m.paceVerdict(start, target, { date: '2027-03-15', value: 93.5 }).status, 'on', '93,5 kg mi-mars');
    eq(m.paceVerdict(start, target, { date: '2027-03-15', value: 95.0 }).status, 'behind', '95 kg mi-mars');
    eq(m.paceVerdict(start, target, { date: '2027-03-15', value: 94.0 }, { tolerance: 0.5 }).status, 'on', 'dans la marge de bruit');
    const run = m.paceVerdict({ date: '2026-11-30', value: 1800 }, { date: '2027-06-21', value: 1440 }, { date: '2027-01-25', value: 1680 });
    eq(run.status, 'on', '5 km : 28:00 fin janvier sur une ligne 30:00 → 24:00');
    assert(near(m.requiredWeeklyRate({ date: '2027-03-15', value: 95 }, target), -7 * 7 / 98), 'rythme restant');
  });

  await test('Maintenance adaptative : cas exact (2000 kcal, -0,5 kg/sem) = 2550 kcal', () => {
    const intakes = [], weights = [];
    for (let i = 0; i < 14; i++) { const d = m.addDays('2027-01-04', i); intakes.push({ date: d, kcal: 2000 }); weights.push({ date: d, kg: 100 - 0.5 * i / 7 }); }
    const r = m.estimateTdee(intakes, weights, '2027-01-04', '2027-01-17');
    assert(near(r.tdee, 2550, 1e-6), `TDEE ${r.tdee}`); eq(r.coverage, 1, 'couverture');
  });
  await test('Accord avec Python : maintenance sur 3 semaines bruitées, 3 jours non saisis', () => {
    const r = m.estimateTdee(tdeeFx.intakes, tdeeFx.weights, tdeeFx.from, tdeeFx.to);
    for (const k of ['tdee', 'meanIntake', 'slopeKgPerWeek', 'loggedDays']) assert(near(r[k], expected.tdee[k], 1e-3), `${k} ${r[k]} ≠ ${expected.tdee[k]}`);
    assert(near(r.coverage, 18 / 21), 'couverture 18/21');
  });
}
