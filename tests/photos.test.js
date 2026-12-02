// Meal photos: meals "à estimer", estimates merged from gym-tracker-estimations.json, Drive clean-up rules,
// accuracy judge on weighed meals (hand-computed), Drive photo calls with a fake fetch. Fictional data only.

import * as model from '../src/model.js';
import * as mp from '../src/meal-photos.js';
import { estimateTdee } from '../src/metrics.js';
import { weekFacts, RULES } from '../src/review.js';
import { check, loadSchema } from '../src/store.js';
import { drivePhotos } from '../src/gdrive.js';

const getJson = async (p) => (await fetch(p, { cache: 'no-store' })).json();

function base(sample) {
  const f = structuredClone(sample);
  f.meals = [
    { id: 'm-a1', date: '2027-01-10', time: '12:30', label: 'Pâtes thon', kcal: 700, protein_g: 40 },
    { id: 'm-a2', date: '2027-01-10', time: '19:45', label: mp.DEFAULT_LABEL, photo: true, portion: 'grande' },
    { id: 'm-a3', date: '2027-01-11', time: '08:05', label: 'collation', photo: true },
    { id: 'm-a4', date: '2027-01-11', time: '13:00', label: 'Riz poulet', kcal: 500, photo: true, weighed: true },
    { id: 'm-a5', date: '2027-01-12', label: 'Skyr', kcal: 200 },
  ];
  f.changelog = [];
  return f;
}
const est = (rows) => ({ format: mp.ESTIMATES_FORMAT, version: 'calorie/1', estimates: rows });

export async function photosTests({ test, assert, eq }) {
  await loadSchema('..');
  const sample = await getJson('../data/gym-tracker.json');

  await test('Repas « à estimer » : valide avec photo, refusé sans photo ni calories', () => {
    const f = base(sample);
    eq(check(f).length, 0, `valide : ${check(f).join(' | ')}`);
    f.meals.push({ id: 'm-zz', date: '2027-01-12', label: 'rien' });
    assert(check(f).some((e) => e.includes('ni calories ni photo')), check(f).join(' | '));
  });

  await test('Total du jour : les repas à estimer sont comptés à part, jamais comme 0 kcal', () => {
    const d = model.daySummary(base(sample), '2027-01-10');
    eq(d.kcal, 700, 'kcal connus'); eq(d.pending, 1, 'à estimer');
  });

  await test('Maintenance : un jour avec un repas à estimer est exclu de la moyenne', () => {
    const intakes = model.completeIntakes(base(sample));
    eq(intakes.map((i) => i.date).join(), '2027-01-12', 'seul le 12 est complet');
    const e = estimateTdee(intakes, [{ date: '2027-01-10', kg: 90 }, { date: '2027-01-12', kg: 90 }], '2027-01-10', '2027-01-12');
    eq(e.loggedDays, 1, 'jours'); eq(e.meanIntake, 200, 'moyenne');
  });

  await test('Fusion des estimations : remplit les repas à estimer, garde le nom saisi, journal « claude »', () => {
    const r = mp.applyEstimates(base(sample), est([
      { meal_id: 'm-a2', dish: 'Lasagnes + salade', kcal: 852, kcal_low: 700, kcal_high: 1000, protein_g: 41.4 },
      { meal_id: 'm-a3', dish: 'Banane + café au lait', kcal: 180, protein_g: 6 },
      { meal_id: 'm-a1', kcal: 999 },            // typed by hand: untouched
      { meal_id: 'm-a4', dish: 'Riz poulet', kcal: 560 }, // weighed: blind estimate stored, kcal kept
      { meal_id: 'm-nope', kcal: 100 },          // unknown meal: ignored
      { meal_id: 'm-a5', kcal: -3 },             // invalid: skipped
    ]), { now: new Date('2027-01-14T20:00:00Z') });
    const m = Object.fromEntries(r.file.meals.map((x) => [x.id, x]));
    eq(r.applied.join(), 'm-a2,m-a3,m-a4', 'appliqués');
    eq(m['m-a2'].kcal, 850, 'arrondi à 5'); eq(m['m-a2'].label, 'Lasagnes + salade', 'nom du plat');
    eq(m['m-a2'].protein_g, 41, 'protéines'); eq(m['m-a2'].estimate.kcal_high, 1000, 'fourchette');
    eq(m['m-a3'].label, 'collation', 'nom saisi gardé');
    const old = base(sample); old.meals[1].label = 'À estimer';
    eq(mp.applyEstimates(old, est([{ meal_id: 'm-a2', dish: 'Lasagnes', kcal: 800 }])).file.meals[1].label, 'Lasagnes', 'ancien nom par défaut remplacé');
    eq(m['m-a1'].kcal, 700, 'saisi à la main intact');
    eq(m['m-a4'].kcal, 500, 'pesé gardé'); eq(m['m-a4'].estimate.kcal, 560, 'estimation à l’aveugle gardée');
    eq(r.skipped.length, 1, 'estimation invalide signalée');
    eq(r.file.changelog.filter((c) => c.author === 'claude').length, 2, 'journal');
    eq(check(r.file).length, 0, `valide : ${check(r.file).join(' | ')}`);
    eq(mp.applyEstimates(r.file, est([{ meal_id: 'm-a2', kcal: 10 }])).applied.length, 0, 'une seule fois');
    eq(mp.applyEstimates(base(sample), { format: 'autre' }).applied.length, 0, 'format inconnu');
  });

  await test('Noms Drive : AAAA-MM/date_heure_id.jpg, relus sans ambiguïté', () => {
    const m = base(sample).meals[1];
    eq(mp.photoName(m), '2027-01-10_19h45_m-a2.jpg', 'nom'); eq(mp.photoMonth(m), '2027-01', 'dossier');
    eq(JSON.stringify(mp.parsePhotoName('2027-01-10_19h45_m-a2.jpg')), '{"date":"2027-01-10","meal_id":"m-a2"}', 'relu');
    eq(mp.parsePhotoName('IMG_2041.jpg'), null, 'fichier étranger');
    eq(mp.toUpload(base(sample)).map((x) => x.id).join(), 'm-a2,m-a3,m-a4', 'à envoyer');
    eq(mp.toUpload(mp.markUploaded(base(sample), 'm-a2', 'D1')).length, 2, 'envoyé');
  });

  await test('Nettoyage Drive : jamais un repas à estimer, estimés après 31 jours, orphelins après 7 jours', () => {
    let f = base(sample);
    f = mp.applyEstimates(f, est([{ meal_id: 'm-a3', kcal: 180 }])).file; // a3 estimated, a2 still pending, a4 weighed not estimated
    const list = [
      { id: '1', name: '2027-01-10_19h45_m-a2.jpg' }, { id: '2', name: '2027-01-11_08h05_m-a3.jpg' },
      { id: '3', name: '2027-01-11_13h00_m-a4.jpg' }, { id: '4', name: '2027-01-02_12h00_m-gone.jpg' },
      { id: '5', name: 'IMG_2041.jpg' },
    ];
    eq(mp.photosToTrash(f, list, '2027-02-11').map((x) => x.id).join(), '4', '31 jours pas encore atteints');
    eq(mp.photosToTrash(f, list, '2027-02-12').map((x) => x.id).join(), '2,4', 'estimé + orphelin');
    eq(mp.photosToTrash(f, list, '2027-01-08').length, 0, 'orphelin récent gardé');
    eq(mp.localPhotosToDrop(mp.markUploaded(f, 'm-a3', 'D'), ['m-a2', 'm-a3', 'm-x'], '2027-02-12').join(), 'm-a3', 'copie locale');
  });

  await test('Juge précision (à la main) : 500→550 (+10 %), 800→680 (−15 %), 400→400 → médiane 10 %, biais −1,7 %', () => {
    const f = base(sample);
    f.meals = [
      { id: 'm-r1', date: '2027-01-10', label: 'a', kcal: 500, photo: true, weighed: true, estimate: { kcal: 550, by: 'claude', version: 'calorie/1' } },
      { id: 'm-r2', date: '2027-01-11', label: 'b', kcal: 800, photo: true, weighed: true, estimate: { kcal: 680, by: 'claude', version: 'calorie/1' } },
      { id: 'm-r3', date: '2027-01-12', label: 'c', kcal: 400, photo: true, weighed: true, estimate: { kcal: 400, by: 'claude', version: 'calorie/1' } },
      { id: 'm-r4', date: '2027-01-12', label: 'd', kcal: 300, photo: true, estimate: { kcal: 300, by: 'claude', version: 'calorie/1' } },
    ];
    const a = mp.estimateAccuracy(f);
    eq(a.n, 3, 'seulement les pesés');
    assert(Math.abs(a.medianAbsPct - 0.10) < 1e-12, `médiane ${a.medianAbsPct}`);
    assert(Math.abs(a.biasPct - (-0.05 / 3)) < 1e-12, `biais ${a.biasPct}`);
  });

  await test('Vitesse de saisie : repas en photo mesurés à part (objectif 5 s)', () => {
    const f = base(sample);
    f.meals[1].log_ms = 4200; f.meals[0].log_ms = 15000;
    const sp = model.loggingSpeed(f, '2027-01-01');
    eq(sp.meal_photo.median_ms, 4200, 'photo'); eq(sp.meal.median_ms, 15000, 'saisie');
  });

  await test('Bilan : jours à estimer exclus des moyennes, le changement proposé dit « /calorie »', () => {
    const f = base(sample);
    f.body = ['2027-01-11', '2027-01-12', '2027-01-13'].map((d, i) => ({ id: `b-x${i}`, date: d, weight_kg: 90 }));
    for (const d of ['2027-01-13', '2027-01-14', '2027-01-15']) f.meals.push({ id: `m-p${d.slice(-2)}`, date: d, label: 'x', photo: true });
    const x = weekFacts(f, { start: '2027-01-11', end: '2027-01-17' });
    eq(x.foodDays, 1, 'jour complet (12)'); eq(x.pendingDays, 4, 'jours à estimer'); eq(x.kcal, 200, 'moyenne sur jours complets');
    const rule = RULES.map((r) => r(f, x, {}, [], null)).find(Boolean);
    assert(rule.id === 'data_gaps' && rule.title.includes('/calorie'), JSON.stringify(rule));
  });

  await test('Drive photos : envoi multipart dans le dossier du mois, liste par dossier (faux fetch)', async () => {
    const calls = [];
    const fake = async (url, init = {}) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ files: [], id: 'P1', name: 'x' }) }; };
    const api = drivePhotos('TOKEN', fake);
    await api.upload('FOLDER', '2027-01-10_19h45_m-a2.jpg', new Blob(['jpegbytes'], { type: 'image/jpeg' }));
    assert(calls[0].url.includes('/upload/drive/v3/files?uploadType=multipart') && calls[0].init.method === 'POST', calls[0].url);
    const body = await calls[0].init.body.text();
    assert(body.includes('"parents":["FOLDER"]') && body.includes('Content-Type: image/jpeg') && body.includes('jpegbytes'), body);
    await api.list('FOLDER');
    assert(decodeURIComponent(calls[1].url).includes("'FOLDER' in parents and trashed=false"), calls[1].url);
    eq(await api.ensureFolder('2027-01', 'ROOT'), 'P1', 'dossier créé');
  });
}
