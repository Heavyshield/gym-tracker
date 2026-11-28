// Stage (c): test days, targets fixed from the first results, verdicts after two test days (checked by hand),
// and the Google Drive helpers (fake fetch: no network in tests).

import * as model from '../src/model.js';
import { targetHistory, benchmarkResults, targetStatus } from '../src/progress.js';
import { remoteChanged, check, loadSchema } from '../src/store.js';
import { driveFiles } from '../src/gdrive.js';

const getJson = async (p) => (await fetch(p, { cache: 'no-store' })).json();
const hist = (f) => (metric) => targetHistory(f, metric).points;

/** A fictional person with the same kind of targets (made-up measures only: the repo is public). */
function seedLike(sample) {
  const f = structuredClone(sample);
  Object.assign(f, { sample_data: false, sessions: [], body: [], meals: [], changelog: [] });
  f.profile = { sex: 'm', height_cm: 175, start_date: '2026-11-30', goal_date: '2027-06-21' };
  f.settings.benchmark = { anchor: '2026-12-05', every_days: 28 };
  f.targets = [
    { id: 'poids', label: 'Poids', metric: 'weight_kg', unit: 'kg', direction: 'down', start: { date: '2026-11-30', value: 100 }, target: { date: '2027-06-21', value: 88 }, tolerance: 0.5 },
    { id: 'taille', label: 'Tour de taille', metric: 'waist_cm', unit: 'cm', direction: 'down', start: { date: '2026-12-05', value: null }, target: { date: '2027-06-21', value: null }, tolerance: 1 },
    { id: '5km', label: '5 km', metric: 'run_5k_s', unit: 's', direction: 'down', start: { date: '2026-12-05', value: null }, target: { date: '2027-06-21', value: null }, tolerance: 15 },
    { id: 'pompes', label: 'Pompes max', metric: 'reps:pompes', unit: 'reps', direction: 'up', start: { date: '2026-12-05', value: null }, target: { date: '2027-06-21', value: null } },
    { id: 'squat', label: 'Squat 1RM estimé', metric: 'e1rm:squat-barre', unit: 'kg', direction: 'up', start: { date: '2026-12-05', value: null }, target: { date: '2027-06-21', value: null }, tolerance: 2 },
  ];
  return f;
}

export async function benchTests({ test, assert, eq }) {
  await loadSchema('..');
  const sample = await getJson('../data/gym-tracker.json');

  await test('Règles convenues : taille -10 cm, 5 km × 0,85, reps × 2, 1RM × 1,25 (arrondis)', () => {
    const f = seedLike(sample);
    eq(model.applyRule(model.autoRule(f, f.targets[1]), 104.2, 'cm'), 94, 'taille 104,2 → 94');
    eq(model.applyRule(model.autoRule(f, f.targets[2]), 2040, 's'), 1735, '34:00 → 28:55 (5 s près)');
    eq(model.applyRule(model.autoRule(f, f.targets[3]), 15, 'reps'), 30, 'pompes ×2');
    eq(model.applyRule(model.autoRule(f, f.targets[4]), 93.3, 'kg'), 116.5, '1RM ×1,25 au 0,5 kg');
    f.targets[3].auto = { ratio: 1.5 }; eq(model.applyRule(model.autoRule(f, f.targets[3]), 15, 'reps'), 23, 'règle propre à l’objectif');
  });

  await test('Jour de test : 3 saisies marquées « test », fichier valide, objectifs proposés', () => {
    let f = model.addBenchmark(seedLike(sample), { date: '2026-12-05', run: { km: 5, seconds: 2040 }, reps: { pompes: 15 }, weight_kg: 94.6, waist_cm: 104, log_ms: 25000 });
    eq(f.sessions.filter((s) => s.benchmark).length, 2, 'course + reps'); eq(f.body[0].benchmark, true, 'mesures');
    eq(check(f).length, 0, 'valide');
    const p = model.pendingFixes(f, hist(f));
    eq(p.map((x) => x.target.id).join(), 'taille,5km,pompes', 'squat attend la séance en salle');
    eq(p.find((x) => x.target.id === '5km').proposed, 1735, '5 km proposé');
  });

  await test('Test en avance de quelques jours : compte encore ; séance normale : ne fixe pas les reps', () => {
    let f = model.addBenchmark(seedLike(sample), { date: '2026-12-01', reps: { pompes: 12 }, log_ms: 1 });
    eq(model.pendingFixes(f, hist(f)).length, 1, '4 jours avant');
    f = seedLike(sample); f.sessions.push({ id: 's-n', date: '2026-12-06', kind: 'strength', minutes: 30, rpe: 6, sets: [{ exercise: 'pompes', reps: 12, load: 0 }] });
    eq(model.pendingFixes(f, hist(f)).length, 0, 'séance normale');
  });

  await test('Fixer un objectif : départ = mesure, journal, plus « à fixer »', () => {
    let f = model.addBenchmark(seedLike(sample), { date: '2026-12-05', waist_cm: 104, log_ms: 1 });
    f = model.fixTarget(f, 'taille', { date: '2026-12-05', value: 104 }, 94, { now: new Date('2026-12-05T10:00:00Z') });
    const t = f.targets.find((x) => x.id === 'taille');
    eq(t.start.value, 104, 'départ'); eq(t.target.value, 94, 'cible'); eq(f.changelog.length, 2, 'journal');
    eq(model.pendingFixes(f, hist(f)).length, 0, 'plus rien à fixer'); eq(check(f).length, 0, 'valide');
  });

  await test('Juge : deux jours de test → verdict conforme au calcul à la main', () => {
    // Test 1 (5 déc.) : 5 km 34:00, 15 pompes, taille 104 → objectifs 28:55, 30, 94.
    let f = model.addBenchmark(seedLike(sample), { date: '2026-12-05', run: { km: 5, seconds: 2040 }, reps: { pompes: 15 }, waist_cm: 104, log_ms: 1 });
    for (const x of model.pendingFixes(f, hist(f))) f = model.fixTarget(f, x.target.id, x.measured, x.proposed);
    // Test 2 (2 janv., 28 j après, ligne sur 198 j) :
    //   5 km 32:30 = 1950 s ; ligne 2040 - 305 × 28/198 = 1996,9 s → mieux → ✓
    //   pompes 19 ; ligne 15 + 15 × 28/198 = 17,1 → mieux → ✓
    //   taille 104,0 ; ligne 104 - 10 × 28/198 = 102,59 ; écart -1,41 < marge 1 → ✗
    f = model.addBenchmark(f, { date: '2027-01-02', run: { km: 5, seconds: 1950 }, reps: { pompes: 19 }, waist_cm: 104, log_ms: 1 });
    const rows = benchmarkResults(f, model.benchmarkDaysDone(f));
    eq(rows.map((r) => r.date).join(), '2026-12-05,2027-01-02', 'deux jours');
    const v = Object.fromEntries(rows[1].cells.map((c) => [c.target.id, c.verdict]));
    eq(v['5km'], 'on', '5 km'); eq(v.pompes, 'on', 'pompes'); eq(v.taille, 'behind', 'taille');
    eq(rows[0].cells.find((c) => c.target.id === '5km').verdict, 'on', 'jour 1 = sur la ligne (départ)');
    const s = targetStatus(f, f.targets.find((x) => x.id === 'taille'), '2027-01-02');
    eq(s.verdict.status, 'behind', 'même verdict sur la carte Progrès');
  });

  await test('Drive : changement détecté par le contenu (md5), pas par la version', () => {
    const w = { drive_id: 'A', drive_md5: 'x1', drive_modified: '2026-12-01T10:00:00Z' };
    eq(remoteChanged({ id: 'A', md5Checksum: 'x1', version: '99', modifiedTime: '2026-12-02T10:00:00Z' }, w), false, 'même contenu');
    eq(remoteChanged({ id: 'A', md5Checksum: 'x2' }, w), true, 'contenu changé');
    eq(remoteChanged({ id: 'B', md5Checksum: 'x1' }, w), true, 'autre fichier');
    eq(remoteChanged(null, w), false, 'introuvable'); eq(remoteChanged({ id: 'A' }, {}), false, 'jamais lié');
  });

  await test('Drive : requêtes (liste par nom, mise à jour sur place) avec un faux fetch', async () => {
    const calls = [];
    const fake = async (url, init = {}) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ files: [{ id: 'A' }], id: 'A' }), text: async () => '{}' }; };
    const api = driveFiles('TOKEN', 'gym-tracker.json', fake);
    eq((await api.list())[0].id, 'A', 'liste');
    assert(decodeURIComponent(calls[0].url).includes("name='gym-tracker.json' and trashed=false"), calls[0].url);
    eq(calls[0].init.headers.Authorization, 'Bearer TOKEN', 'jeton');
    await api.update('A', '{"x":1}');
    assert(calls[1].url.includes('/upload/drive/v3/files/A?uploadType=media') && calls[1].init.method === 'PATCH', calls[1].url);
  });
}
