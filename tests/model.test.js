// Data model, parsing of what is typed on a phone, calorie target, benchmark calendar, save/open guards.

import * as model from '../src/model.js';
import { latestValue, targetStatus } from '../src/progress.js';
import { parseNumber, parseDuration, fmtDuration } from '../src/format.js';
import { validate } from '../src/schema.js';
import { readOpened, prepareSave, loadSchema, check } from '../src/store.js';
import { buildClaudeExport } from '../src/claude-export.js';
import { addDays } from '../src/metrics.js';

const getJson = async (p) => (await fetch(p, { cache: 'no-store' })).json();
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

export async function modelTests({ test, assert, eq }) {
  const schema = await getJson('../schema/gym-tracker.schema.json');
  await loadSchema('..');
  const sample = await getJson('../data/gym-tracker.json');

  await test('Schéma : le fichier d’exemple est valide et marqué sample_data', () => {
    const errs = validate(schema, sample); assert(!errs.length, JSON.stringify(errs.slice(0, 3)));
    eq(sample.sample_data, true, 'sample_data'); eq(model.crossCheck(sample).length, 0, 'contrôles croisés');
  });
  await test('Schéma : faute de frappe, RPE 11, date invalide, exercice inconnu détectés', () => {
    const bad = structuredClone(sample);
    bad.sessions[0].rpee = 3; bad.sessions[1].rpe = 11; bad.body[0].date = '2026-13-01';
    const errs = JSON.stringify(validate(schema, bad));
    assert(errs.includes('sessions[0].rpee') && errs.includes('sessions[1].rpe') && errs.includes('body[0].date'), errs);
    const bad2 = structuredClone(sample); bad2.sessions.find((s) => s.sets).sets[0].exercise = 'squat-sauté';
    assert(model.crossCheck(bad2).some((e) => e.includes('squat-sauté')), 'exercice inconnu');
  });

  await test('Saisie : durées tapées sur un clavier numérique', () => {
    eq(parseDuration('1:02:15'), 3735, 'h:mm:ss'); eq(parseDuration('10215'), 3735, 'chiffres seuls');
    eq(parseDuration('3412'), 2052, '34:12'); eq(parseDuration('45'), 2700, '45 = minutes'); eq(parseDuration('62:15'), 3735, 'mm:ss > 60 min');
    eq(parseDuration('1h14'), 4440, '1h14 = 1:14:00'); eq(parseDuration('1h14:28'), 4468, '1h14:28');
    eq(parseDuration('3471'), null, 'secondes ≥ 60 refusées'); eq(parseDuration(''), null, 'vide');
    eq(fmtDuration(3735), '1:02:15', 'format'); eq(fmtDuration(2052), '34:12', 'format court');
    eq(fmtDuration(-8.4), '-8 s', 'rythme négatif < 1 min'); eq(fmtDuration(-75), '-1:15', 'négatif'); eq(fmtDuration(60), '1:00', '1 min');
    eq(parseNumber('10,5'), 10.5, 'virgule'); eq(parseNumber('abc'), null, 'texte');
  });

  await test('Ajout / suppression / annulation : journal et ordre par date', () => {
    let f = structuredClone(sample);
    const n = f.meals.length;
    const r = model.addEntry(f, 'meals', { date: '2026-11-01', label: 'Test', kcal: 100 });
    eq(r.file.meals.length, n + 1, 'ajout'); assert(r.file.meals.every((m, i, a) => !i || a[i - 1].date <= m.date), 'trié');
    eq(f.meals.length, n, 'original intact (pur)');
    const d = model.removeEntry(r.file, 'meals', r.entry.id);
    eq(d.file.meals.length, n, 'supprimé'); eq(d.file.changelog.at(-1).old.label, 'Test', 'gardé au journal');
    const u = model.undoRemove(d.file, 'meals', d.removed);
    eq(u.meals.length, n + 1, 'annulé'); eq(u.changelog.length, f.changelog.length, 'ligne de journal retirée');
  });

  await test('Muscu : dernière série d’un exercice et ordre par usage récent', () => {
    const ls = model.lastSet(sample, 'squat-barre');
    assert(ls && ls.reps === 5 && ls.load > 70, JSON.stringify(ls));
    const order = model.exercisesByRecency(sample);
    eq(order.length, sample.exercises.length, 'tous les exercices'); assert(['squat-barre', 'pompes', 'rowing-haltere', 'developpe-couche'].includes(order[0]), order[0]);
  });

  await test('Calories : Mifflin-St Jeor homme 100 kg, 175 cm, 40 ans = 1899 kcal', () => {
    assert(near(model.mifflin('m', 100, 175, 40), 1898.75), 'Mifflin'); eq(model.mifflin('f', 60, 165, 30), 1320.25, 'femme');
    eq(model.ageOn('1986-06-20', '2026-11-28'), 40, 'âge'); eq(model.ageOn('1986-06-20', '2027-06-20'), 41, 'anniversaire');
  });
  await test('Calories : cible de départ tant que < 21 jours saisis, puis adaptative', () => {
    const f = structuredClone(sample); f.meals = []; f.body = [];
    eq(model.calorieTarget(f, '2026-11-28').source, 'start', 'sans données');
    for (let i = 0; i < 28; i++) {
      const d = addDays('2026-10-31', i);
      f.meals.push({ id: `m-x${i}`, date: d, label: 'x', kcal: 2200 });
      f.body.push({ id: `b-x${i}`, date: d, weight_kg: 88 - (0.5 / 7) * i });
    }
    const c = model.calorieTarget(f, '2026-11-28');
    eq(c.source, 'adaptive', 'adaptative');
    assert(near(c.tdee, 2200 + 550, 1e-6), `maintenance ${c.tdee}`); // -0.5 kg/week = 550 kcal/day
    assert(c.deficit > 0 && c.deficit <= 750 && c.kcal % 50 === 0, JSON.stringify(c));
  });

  await test('Jours de test : toutes les 4 semaines du 5 déc. au 21 juin = 8 dates', () => {
    const f = structuredClone(sample); f.settings.benchmark = { anchor: '2026-12-05', every_days: 28 };
    const d = model.benchmarkDays(f);
    eq(d.length, 8, 'nombre'); eq(d[1], '2027-01-02', '2e'); eq(d.at(-1), '2027-06-19', 'dernier');
    eq(model.nextBenchmark(f, '2026-12-06'), '2027-01-02', 'prochain');
  });

  await test('Objectifs : 5 km = test chronométré ramené à 5,00 km (Riegel), verdict calculé', () => {
    const v = latestValue(sample, 'run_5k_s', '2026-11-28');
    eq(v.value, 1795, '5,00 km exact'); eq(v.date, '2026-11-28', 'dernier test');
    const s = targetStatus(sample, sample.targets.find((t) => t.id === '5km'), '2026-11-28');
    eq(s.verdict.status, 'on', '29:55 au 28 nov. sur la ligne 31:00 → 26:00');
    const tbd = targetStatus(sample, { ...sample.targets[0], target: { date: '2027-06-21', value: null } }, '2026-11-28');
    eq(tbd.ready, false, 'objectif à fixer');
  });

  await test('Objectifs : reps max = jours de test seulement (une série normale ne compte pas)', () => {
    eq(latestValue(sample, 'reps:pompes', '2026-11-28').value, 23, 'test du 28 nov.');
    const f = structuredClone(sample);
    f.sessions.push({ id: 's-normal', date: '2026-11-29', kind: 'strength', minutes: 30, rpe: 6, sets: [{ exercise: 'pompes', reps: 12, load: 0 }] });
    eq(latestValue(f, 'reps:pompes', '2026-11-29').value, 23, 'séance normale ignorée');
    eq(latestValue(f, 'e1rm:squat-barre', '2026-11-29').date, '2026-11-27', '1RM : séances normales OK');
  });

  await test('Ouvrir / enregistrer : révision +1, fichier plus ancien ou non enregistré = avertissement', () => {
    const w = { data: sample, dirty: false };
    const s = prepareSave(w, new Date('2026-11-28T10:00:00Z'));
    eq(s.data.revision, sample.revision + 1, 'révision'); eq(s.data.updated_at, '2026-11-28T10:00:00Z', 'date');
    eq(check(s.data).length, 0, 'fichier enregistré valide');
    const real = { ...structuredClone(sample), sample_data: false, revision: 9 };
    const older = readOpened(JSON.stringify({ ...real, revision: 4 }), { data: real, dirty: true });
    eq(older.warnings.length, 2, 'plus ancien + non enregistré');
    eq(readOpened('{nope', null).errors.length, 1, 'JSON illisible');
    eq(readOpened('{"format":"autre"}', null).errors.length, 1, 'mauvais format');
  });

  await test('Vitesse de saisie : médiane et nombre > 30 s par type', () => {
    const f = structuredClone(sample);
    f.meals.push({ id: 'm-slow', date: '2026-11-28', label: 'lent', kcal: 1, log_ms: 45000 });
    const sp = model.loggingSpeed(f, '2026-11-22');
    assert(sp.meal.n > 0 && sp.meal.over_30s === 1, JSON.stringify(sp.meal));
    assert(sp.strength_set.n > 0 && sp.strength_set.median_ms < 30000, 'séries');
  });

  await test('Export Claude : objectifs, charge, nutrition, avis non médical, JSON lisible', () => {
    const t = buildClaudeExport(sample, '2026-11-28');
    assert(t.includes('## Objectifs') && t.includes('ACWR') && t.includes('pas un avis médical'), 'sections');
    const json = JSON.parse(t.split('```json\n')[1].split('\n```')[0]);
    eq(json.today, '2026-11-28', 'JSON'); assert(json.sessions.every((s) => s.date >= '2026-10-31'), '28 jours');
  });
  await test('Fichier vierge (autre personne) : valide, objectifs à fixer, test dans 7 jours, calories à la main', () => {
    // Fictional: woman, 165 cm, 65 kg, born 1995-03-10, on 2027-01-10 -> 31 years.
    // Mifflin = 10x65 + 6.25x165 - 5x31 - 161 = 1365.25 ; x1.55 = 2116.1 -> 2100 ; protein 65 x 1.6 = 104 -> 105.
    const f = model.blankFile({ name: 'Sam', sex: 'f', height_cm: 165, birth_date: '1995-03-10', weight_kg: 65, goal_date: '2027-07-01',
      today: '2027-01-10', exercises: sample.exercises, now: new Date('2027-01-10T08:00:00Z') });
    eq(check(f).length, 0, 'schéma + contrôles');
    eq(f.sample_data, false, 'pas un exemple'); eq(f.profile.name, 'Sam', 'prénom');
    eq(f.settings.nutrition.kcal_start, 2100, 'kcal'); eq(f.settings.nutrition.protein_g, 105, 'protéines');
    eq(f.settings.benchmark.anchor, '2027-01-17', 'jour de test');
    assert(f.targets.every((t) => t.start.value === null && t.target.value === null && t.target.date === '2027-07-01'), 'à fixer');
    eq(f.body.length, 1, 'pesée du jour'); eq(f.sessions.length + f.meals.length + f.meal_templates.length, 0, 'vide');
    eq(f.exercises.length, sample.exercises.length, 'exercices');
    const bare = model.blankFile({ sex: 'm', height_cm: 180, today: '2027-01-10' });
    eq(check(bare).length, 0, 'sans facultatifs'); eq(bare.settings.nutrition.kcal_start, 2500, 'kcal par défaut');
    eq(bare.profile.goal_date, addDays('2027-01-10', 182), 'objectif à 6 mois'); assert(!('name' in bare.profile), 'pas de prénom vide');
  });
}
