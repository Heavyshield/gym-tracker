// UI. Three tabs: Aujourd'hui (log), Progrès, Données. Every log form is a bottom sheet that times itself
// (log_ms = sheet opened -> saved) so the "< 30 s per entry" goal is measured, not guessed.
// All data changes go through model.js (pure) and commit() (working copy, marked dirty).

import * as store from './store.js';
import * as model from './model.js';
import { allTargets, runWeek, targetHistory, weeklyRunning, weeklyLoad, acwrSeries, liftHistories } from './progress.js';
import { timeChart, barChart, sparkline } from './charts.js';
import { buildClaudeExport } from './claude-export.js';
import { dayNumber, addDays, bestE1RM } from './metrics.js';
import { parseNumber, parseDuration, fmtDuration, fmtPace, fmtNum, fmtKg, fmtDay, esc } from './format.js';
import { shrink, putPhoto, getPhoto, deletePhoto, photoIds } from './photos.js';
import { DRIVE_CLIENT_ID } from './config.js';
import { signIn, driveFiles, drivePhotos } from './gdrive.js';
import * as mp from './meal-photos.js';
import { benchmarkResults } from './progress.js';
import { weeklyReview } from './review.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const DRAFT = 'gt.draft';
const RPE_HELP = { 1: 'repos', 2: 'très facile', 3: 'facile, on parle', 4: 'modéré', 5: 'un peu dur', 6: 'dur', 7: 'très dur', 8: 'très très dur', 9: 'quasi max', 10: 'maximum' };
const state = { w: null, day: model.localDay(), tab: 'today', shownAt: performance.now() };
const F = () => state.w.data;
const today = () => model.localDay();

// ---------- commit, toast ----------
function commit(file) {
  state.w = { ...state.w, data: file, dirty: true };
  store.writeWorking(state.w);
  render();
}
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Annuler</button>' : ''}`;
  t.hidden = false; clearTimeout(toastTimer);
  if (undo) t.querySelector('button').onclick = () => { t.hidden = true; undo(); };
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 6000 : 3000);
}

// ---------- header ----------
function renderHeader() {
  const left = dayNumber(F().profile.goal_date) - dayNumber(today());
  $('#countdown').textContent = left >= 0 ? `· J-${left}` : '';
  const b = $('#badge'); b.hidden = false;
  b.classList.toggle('dirty', !!state.w.dirty);
  const hm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  b.classList.toggle('dirty', !!state.w.dirty || drive.newer);
  b.textContent = drive.newer ? '⚠ Plus récent sur Drive' : state.w.dirty ? '● À enregistrer'
    : state.w.saved_at ? `${state.w.saved_where === 'drive' ? 'Sur Drive' : 'Enregistré'} ✓ ${hm(state.w.saved_at)}`
    : state.w.drive_id ? 'Ouvert depuis Drive' : F().sample_data ? 'Exemple' : 'Ouvert';
  $$('.tabs button').forEach((x) => x.setAttribute('aria-current', x.dataset.tab === state.tab ? 'page' : 'false'));
}

// ---------- Aujourd'hui ----------
const entryLine = {
  run: (s) => `🏃 <b>${fmtNum(s.run.km, 2)} km</b> · ${fmtDuration(s.run.seconds)} · ${fmtPace(s.run.seconds, s.run.km)}<small>RPE ${s.rpe}${s.benchmark ? ' · jour de test' : ''}</small>`,
  strength: (s) => {
    const by = {}; for (const x of s.sets || []) (by[x.exercise] ||= []).push(x);
    const parts = Object.entries(by).map(([id, xs]) => `${esc(exName(id))} ${xs.length}×`).join(', ');
    return `🏋️ <b>Muscu ${Math.round(s.minutes)} min</b> · ${(s.sets || []).length} séries<small>${parts} · RPE ${s.rpe}</small>`;
  },
  mobility: (s) => `🧘 <b>Mobilité ${Math.round(s.minutes)} min</b><small>RPE ${s.rpe}${s.notes ? ' · ' + esc(s.notes) : ''}</small>`,
};
const exName = (id) => F().exercises.find((e) => e.id === id)?.name ?? id;

/** Photo meals, one tap from the home screen: send the photos, later fetch Claude's estimates (same button). */
function syncBanner(f) {
  if (f.sample_data || !DRIVE_CLIENT_ID) return '';
  const unsent = mp.toUpload(f).length, waiting = f.meals.filter(model.isPending).length;
  if (!unsent && !waiting) return '';
  const text = unsent ? `📷 ${nb(unsent, 'photo')} pour Claude` : `📷 ${nb(waiting, 'repas')} en attente de Claude`;
  return `<div class="banner info"><span>${text}</span><button type="button" data-sync ${drive.busy ? 'disabled' : ''}>${drive.busy ? 'Drive…' : unsent ? '☁ Envoyer' : '☁ Récupérer'}</button></div>`;
}

function renderToday() {
  const f = F(), d = model.daySummary(f, state.day), isToday = state.day === today();
  const c = model.calorieTarget(f, state.day), r = model.loadRatio(f, state.day);
  const w = model.latestBody(f, 'weight_kg', state.day), avg = w && model.weightAvg7(f, w.date);
  const draft = readDraft(), bench = model.nextBenchmark(f, state.day), fixes = pending();
  const pct = Math.min(100, Math.round((d.kcal / c.kcal) * 100));
  const favs = model.templatesByUse(f, state.day).slice(0, 8);
  return `
  ${f.sample_data ? `<div class="banner info"><span>Données d’exemple (fictives).</span><button type="button" data-go="data">Mon fichier</button></div>` : ''}
  ${draft ? `<div class="banner"><span>Séance muscu en cours · ${draft.sets.length} série(s)</span><button type="button" data-act="strength">Reprendre</button></div>` : ''}
  ${bench === state.day ? `<div class="banner"><span>Jour de test : 5 km chrono, reps max, poids, tour de taille.</span><button type="button" data-bench>Saisir</button></div>`
    : bench && dayNumber(bench) - dayNumber(state.day) <= 3 ? `<div class="banner info"><span>Jour de test ${fmtDay(bench)} : séance facile ou repos la veille.</span><button type="button" data-bench>Saisir un test</button></div>` : ''}
  ${syncBanner(f)}
  ${fixes.length ? `<div class="banner info"><span>${fixes.length} objectif(s) à fixer avec vos résultats.</span><button type="button" data-go="progress">Voir</button></div>` : ''}
  <div class="daybar">
    <button class="iconbtn" type="button" data-day="-1" aria-label="Jour précédent">◀</button>
    <input type="date" id="day" value="${state.day}" max="${today()}" aria-label="Jour">
    <button class="iconbtn" type="button" data-day="1" aria-label="Jour suivant" ${isToday ? 'disabled' : ''}>▶</button>
  </div>
  <section class="card">
    <div class="kpis">
      <div class="kpi"><small>Calories</small><b>${Math.round(d.kcal)} <small>/ ${c.kcal}</small></b>${d.pending ? `<small>+ ${d.pending} en attente</small>` : ''}
        <div class="meter"><i class="${d.kcal > c.kcal ? 'over' : ''}" style="width:${pct}%"></i></div></div>
      <div class="kpi"><small>Protéines</small><b>${Math.round(d.protein)} <small>/ ${c.protein_g} g</small></b>
        <div class="meter"><i style="width:${Math.min(100, Math.round((d.protein / c.protein_g) * 100))}%"></i></div></div>
      <div class="kpi"><small>Poids (moy. 7 j)</small><b>${avg ? fmtKg(avg) : '—'}</b><small>${w ? 'pesée ' + fmtDay(w.date, { weekday: false }) : 'pas de pesée'}</small></div>
      <div class="kpi"><small>Charge 7 j / 28 j</small><b class="${r?.zone === 'high' ? 'status behind' : ''}">${r ? fmtNum(r.ratio, 2) : '—'}</b>
        <small>${r ? (r.zone === 'high' ? `⚠ au-dessus de ${fmtNum(f.settings.acwr_high, 1)} : allégez` : r.zone === 'low' ? 'charge en baisse' : 'zone normale') : 'après 28 jours'}</small></div>
    </div>
  </section>
  <div class="actions">
    <button type="button" data-act="run"><span>🏃</span>Course</button>
    <button type="button" data-act="strength"><span>🏋️</span>Muscu</button>
    <button type="button" data-act="meal"><span>🍽️</span>Repas</button>
    <button type="button" data-act="body"><span>⚖️</span>Pesée</button>
    <button type="button" data-act="mobility"><span>🧘</span>Mobilité</button>
    <button type="button" data-act="meal-photo"><span>📷</span>Photo repas</button>
  </div>
  ${favs.length ? `<section class="card"><h2>Repas favoris · un appui = ajouté</h2><div class="chips">${favs.map((t) =>
    `<button class="chip" type="button" data-fav="${t.id}">${esc(t.label)} <small>${t.kcal} kcal${t.protein_g ? ` · ${t.protein_g} g` : ''}</small></button>`).join('')}</div></section>` : ''}
  <section class="card"><h2>${isToday ? 'Aujourd’hui' : fmtDay(state.day)}</h2>
    ${d.sessions.length + d.body.length + d.meals.length === 0 ? '<p class="muted">Rien de saisi.</p>' : ''}
    <ul class="entries">
      ${d.sessions.map((s) => `<li><div class="what">${entryLine[s.kind](s)}</div><button class="del" type="button" data-del="sessions:${s.id}" aria-label="Supprimer">✕</button></li>`).join('')}
      ${d.body.map((b) => `<li><div class="what">⚖️ <b>${b.weight_kg ? fmtKg(b.weight_kg) : ''}${b.weight_kg && b.waist_cm ? ' · ' : ''}${b.waist_cm ? fmtNum(b.waist_cm, 1) + ' cm' : ''}</b>${b.benchmark ? '<small>jour de test</small>' : ''}</div><button class="del" type="button" data-del="body:${b.id}" aria-label="Supprimer">✕</button></li>`).join('')}
      ${[...d.meals].sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99')).map((m) => `<li>${m.photo ? `<img data-photo="${m.id}" alt="">` : ''}<div class="what">🍽️ <b>${esc(m.label)}</b><small>${mealLine(m)}</small></div><button class="del" type="button" data-del="meals:${m.id}" aria-label="Supprimer">✕</button></li>`).join('')}
    </ul>
  </section>`;
}

/** "12:30 · 650 kcal · 40 g protéines", "◌ en attente de Claude", "≈ 650 kcal (550-750)" (≈ = estimated by Claude). */
function mealLine(m) {
  const bits = [];
  if (m.time) bits.push(m.time);
  if (m.kcal == null) bits.push(m.photo_drive ? '◌ en attente de Claude' : '◌ photo à envoyer');
  else if (m.estimate && !m.weighed) bits.push(`≈ ${Math.round(m.kcal)} kcal${m.estimate.kcal_low != null ? ` (${m.estimate.kcal_low}-${m.estimate.kcal_high})` : ''}`);
  else bits.push(`${Math.round(m.kcal)} kcal${m.weighed ? ' pesé' : ''}${m.weighed && m.estimate ? ` · Claude ${m.estimate.kcal}` : ''}`);
  if (m.protein_g != null) bits.push(`${Math.round(m.protein_g)} g protéines`);
  if (m.portion && m.portion !== 'normale') bits.push(`portion ${m.portion}`);
  return bits.join(' · ');
}
/** '1 photo' / '2 photos' ('repas' stays the same). */
const nb = (n, one, many = one.endsWith('s') ? one : `${one}s`) => `${n} ${n > 1 ? many : one}`;
const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// ---------- sheets ----------
let sheetOpenedAt = 0;
function openSheet(html, onReady, { full = false } = {}) {
  const s = $('#sheet');
  s.classList.toggle('full', full); // full = fixed height: the top of the sheet never moves while its list grows
  s.innerHTML = html;
  sheetOpenedAt = performance.now();
  if (!s.open) s.showModal();
  $$('[data-close]', s).forEach((b) => (b.onclick = () => s.close()));
  onReady?.(s);
}
const elapsedMs = () => Math.round(performance.now() - sheetOpenedAt);
const head = (title) => `<h2>${title}<button class="close" type="button" data-close aria-label="Fermer">✕</button></h2>`;
const rpeBlock = (sel) => `<fieldset><legend>Effort ressenti (RPE 1-10)</legend><div class="rpe">${Array.from({ length: 10 }, (_, i) =>
  `<button type="button" data-rpe="${i + 1}" aria-pressed="${sel === i + 1}">${i + 1}</button>`).join('')}</div><div class="rpe-label">${sel ? RPE_HELP[sel] : ''}</div></fieldset>`;
function wireRpe(s, onPick) {
  $$('[data-rpe]', s).forEach((b) => (b.onclick = () => {
    $$('[data-rpe]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('.rpe-label', s).textContent = RPE_HELP[b.dataset.rpe]; onPick?.(Number(b.dataset.rpe));
  }));
}
const pickedRpe = (s) => Number($('[data-rpe][aria-pressed="true"]', s)?.dataset.rpe) || null;

function sheetRun() {
  openSheet(`${head('Course')}
    <div class="row2">
      <label class="field"><span>Distance (km)</span><input name="km" inputmode="decimal" autocomplete="off" placeholder="10,5"></label>
      <label class="field"><span>Durée (h:mm:ss)</span><input name="dur" inputmode="numeric" autocomplete="off" placeholder="10215 = 1:02:15"></label>
    </div>
    <p class="hint" id="runHint"></p>
    ${rpeBlock(null)}
    <label class="check"><input type="checkbox" name="bench"> Jour de test (5 km chrono)</label>
    <p class="err" id="runErr"></p>
    <button class="primary" type="button" id="save">Enregistrer</button>`, (s) => {
    wireRpe(s);
    const km = $('[name=km]', s), dur = $('[name=dur]', s);
    const hint = () => {
      const k = parseNumber(km.value), sec = parseDuration(dur.value);
      $('#runHint', s).textContent = sec ? `= ${fmtDuration(sec)}${k ? ` · ${fmtPace(sec, k)}` : ''}` : '';
    };
    km.oninput = dur.oninput = hint;
    if (model.nextBenchmark(F(), state.day) === state.day) $('[name=bench]', s).checked = true;
    km.focus();
    $('#save', s).onclick = () => {
      const k = parseNumber(km.value), sec = parseDuration(dur.value), rpe = pickedRpe(s);
      const err = !(k > 0) ? 'Distance ?' : !sec ? 'Durée ? (ex. 3412 = 34:12)' : !rpe ? 'Choisissez l’effort (1-10).' : '';
      if (err) { $('#runErr', s).textContent = err; return; }
      const entry = { date: state.day, kind: 'run', minutes: Math.round(sec / 6) / 10, rpe, run: { km: k, seconds: sec }, log_ms: elapsedMs() };
      if ($('[name=bench]', s).checked) entry.benchmark = true;
      commit(model.addEntry(F(), 'sessions', entry).file); s.close(); toast(`Course enregistrée · ${fmtPace(sec, k)}`);
    };
  });
}

function sheetMobility() {
  openSheet(`${head('Mobilité / étirements')}
    <fieldset><legend>Durée (min)</legend><div class="chips">${[10, 15, 20, 30, 45].map((m) => `<button class="chip" type="button" data-min="${m}" aria-pressed="${m === 15}">${m}</button>`).join('')}</div></fieldset>
    ${rpeBlock(2)}
    <label class="field"><span>Note (facultatif)</span><input name="notes" autocomplete="off" placeholder="hanches, épaules…"></label>
    <button class="primary" type="button" id="save">Enregistrer</button>`, (s) => {
    wireRpe(s);
    $$('[data-min]', s).forEach((b) => (b.onclick = () => $$('[data-min]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)))));
    $('#save', s).onclick = () => {
      const minutes = Number($('[data-min][aria-pressed="true"]', s).dataset.min), notes = $('[name=notes]', s).value.trim();
      const e = { date: state.day, kind: 'mobility', minutes, rpe: pickedRpe(s) || 2, log_ms: elapsedMs() };
      if (notes) e.notes = notes;
      commit(model.addEntry(F(), 'sessions', e).file); s.close(); toast('Mobilité enregistrée');
    };
  });
}

function sheetBody() {
  const w = model.latestBody(F(), 'weight_kg'), t = model.latestBody(F(), 'waist_cm');
  openSheet(`${head('Pesée')}
    <div class="row2">
      <label class="field"><span>Poids (kg)</span><input name="kg" inputmode="decimal" autocomplete="off" placeholder="${w ? fmtNum(w.value, 1) : '80,0'}"></label>
      <label class="field"><span>Tour de taille (cm)</span><input name="waist" inputmode="decimal" autocomplete="off" placeholder="${t ? fmtNum(t.value, 1) : 'au nombril'}"></label>
    </div>
    <p class="hint">Le matin, à jeun, après les toilettes. Tour de taille : au nombril, sans serrer.</p>
    <label class="check"><input type="checkbox" name="bench"> Jour de test</label>
    <p class="err" id="bErr"></p>
    <button class="primary" type="button" id="save">Enregistrer</button>`, (s) => {
    $('[name=kg]', s).focus();
    if (model.nextBenchmark(F(), state.day) === state.day) $('[name=bench]', s).checked = true;
    $('#save', s).onclick = () => {
      const kg = parseNumber($('[name=kg]', s).value), waist = parseNumber($('[name=waist]', s).value);
      if (kg == null && waist == null) { $('#bErr', s).textContent = 'Poids ou tour de taille ?'; return; }
      if ((kg != null && (kg < 30 || kg > 250)) || (waist != null && (waist < 40 || waist > 200))) { $('#bErr', s).textContent = 'Valeur improbable : vérifiez la virgule.'; return; }
      const e = { date: state.day, log_ms: elapsedMs() };
      if (kg != null) e.weight_kg = kg; if (waist != null) e.waist_cm = waist;
      if ($('[name=bench]', s).checked) e.benchmark = true;
      commit(model.addEntry(F(), 'body', e).file); s.close(); toast('Pesée enregistrée');
    };
  });
}

// A new person (other device, own Google account): empty file of their own, targets "à fixer", saved to THEIR Drive.
function sheetNewFile() {
  let sex = null;
  openSheet(`${head('Mon propre fichier')}
    <p class="hint">Fichier vide à votre nom. Les objectifs se fixent après le premier jour de test (dans 7 jours).</p>
    <label class="field"><span>Prénom (facultatif, pour /calorie)</span><input name="name" autocomplete="off" maxlength="40" placeholder="Prénom"></label>
    <fieldset><legend>Sexe</legend><div class="chips">${[['f', 'Femme'], ['m', 'Homme']].map(([v, l]) => `<button class="chip" type="button" data-sex="${v}" aria-pressed="false">${l}</button>`).join('')}</div></fieldset>
    <div class="row2">
      <label class="field"><span>Taille (cm)</span><input name="height" inputmode="numeric" autocomplete="off" placeholder="170"></label>
      <label class="field"><span>Poids (kg, facultatif)</span><input name="kg" inputmode="decimal" autocomplete="off" placeholder="70,0"></label>
    </div>
    <div class="row2">
      <label class="field"><span>Naissance (facultatif)</span><input name="birth" type="date"></label>
      <label class="field"><span>Date objectif</span><input name="goal" type="date" value="${addDays(today(), 182)}"></label>
    </div>
    <p class="err" id="nErr"></p>
    <button class="primary" type="button" id="save">Créer mon fichier</button>`, (s) => {
    $$('[data-sex]', s).forEach((b) => (b.onclick = () => { sex = b.dataset.sex; $$('[data-sex]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }));
    $('#save', s).onclick = async () => {
      const height = parseNumber($('[name=height]', s).value), kg = parseNumber($('[name=kg]', s).value);
      const birth = $('[name=birth]', s).value || undefined, goal = $('[name=goal]', s).value;
      const err = !sex ? 'Femme ou homme ?' : !(height >= 100 && height <= 230) ? 'Taille en cm (ex. 170).'
        : kg != null && (kg < 30 || kg > 250) ? 'Poids improbable : vérifiez la virgule.' : !goal || goal <= today() ? 'Date objectif dans le futur.' : '';
      if (err) { $('#nErr', s).textContent = err; return; }
      if (!F().sample_data && !confirm('Remplacer le fichier affiché sur cet appareil par un fichier vide ?\n\nLe fichier déjà sur Drive n’est pas touché.')) return;
      const sample = await (await fetch(`data/${store.FILE_NAME}`, { cache: 'no-store' })).json();
      const data = model.blankFile({ name: $('[name=name]', s).value.trim() || undefined, sex, height_cm: height, birth_date: birth, weight_kg: kg ?? undefined, goal_date: goal, today: today(), exercises: sample.exercises });
      const errs = store.check(data);
      if (errs.length) { $('#nErr', s).textContent = errs[0]; return; }
      state.w = { data, dirty: true, base_revision: 0, name: null, saved_at: null };
      store.writeWorking(state.w); s.close(); state.tab = 'data'; render();
      toast('Fichier créé · « Enregistrer sur Drive » avec votre compte');
    };
  });
}

// Photo path (goal < 5 s): 📷 -> camera -> Enregistrer. No calories = meal "à estimer": Claude estimates it on the
// PC (/calorie). Typed calories + "Pesé" = reference meal, estimated blind by Claude to measure its accuracy.
function sheetMeal({ photoFirst = false } = {}) {
  const favs = model.templatesByUse(F(), state.day);
  let photoBlob = null, portion = null;
  openSheet(`${head('Repas')}
    <label class="secondary photo-pick">📷 <span id="photoLbl">Prendre une photo</span>
      <input type="file" name="photo" accept="image/*" capture="environment" hidden></label>
    <div id="withPhoto" hidden>
      <img id="photoPrev" class="photo-prev" alt="">
      <fieldset><legend>Portion</legend><div class="chips">${['petite', 'normale', 'grande'].map((p) => `<button class="chip" type="button" data-portion="${p}" aria-pressed="false">${p}</button>`).join('')}</div></fieldset>
    </div>
    ${favs.length && !photoFirst ? `<fieldset><legend>Favoris · un appui = ajouté</legend><div class="chips">${favs.map((t) =>
      `<button class="chip" type="button" data-fav="${t.id}">${esc(t.label)} <small>${t.kcal} kcal</small></button>`).join('')}</div></fieldset>` : ''}
    <label class="field"><span id="labelLbl">Repas</span><input name="label" autocomplete="off" placeholder="Poulet riz légumes"></label>
    <div class="row2">
      <label class="field"><span id="kcalLbl">Calories (kcal)</span><input name="kcal" inputmode="numeric" autocomplete="off" placeholder="650"></label>
      <label class="field"><span>Protéines (g)</span><input name="prot" inputmode="numeric" autocomplete="off" placeholder="40"></label>
    </div>
    <label class="check" id="weighedRow" hidden><input type="checkbox" name="weighed"> Pesé à la balance (test de précision)</label>
    <label class="check"><input type="checkbox" name="fav"> Ajouter aux favoris</label>
    <p class="err" id="mErr"></p>
    <button class="primary" type="button" id="save">Enregistrer</button>`, (s) => {
    $$('[data-fav]', s).forEach((b) => (b.onclick = () => { s.close(); addFav(b.dataset.fav, elapsedMs()); }));
    $$('[data-portion]', s).forEach((b) => (b.onclick = () => {
      portion = b.getAttribute('aria-pressed') === 'true' ? null : b.dataset.portion;
      $$('[data-portion]', s).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.portion === portion)));
    }));
    const photo = $('[name=photo]', s);
    photo.onchange = async () => {
      if (!photo.files[0]) return;
      $('#photoLbl', s).textContent = 'Photo…';
      photoBlob = await shrink(photo.files[0]);
      $('#photoLbl', s).textContent = 'Reprendre la photo';
      $('#photoPrev', s).src = URL.createObjectURL(photoBlob);
      $('#withPhoto', s).hidden = false; $('#weighedRow', s).hidden = false;
      $('#withPhoto', s).append($('#mErr', s), $('#save', s)); // photo path: Enregistrer right under the photo
      $('#labelLbl', s).textContent = 'Quoi ? (facultatif)';
      $('[name=label]', s).placeholder = 'pâtes, collation, café…';
      $('#kcalLbl', s).textContent = 'Calories (sinon Claude)';
    };
    if (photoFirst) photo.click(); else $('[name=label]', s).focus();
    $('#save', s).onclick = async () => {
      const kcal = parseNumber($('[name=kcal]', s).value), prot = parseNumber($('[name=prot]', s).value);
      const label = $('[name=label]', s).value.trim() || (photoBlob ? (kcal == null ? mp.DEFAULT_LABEL : 'Repas (photo)') : '');
      const weighed = !!photoBlob && $('[name=weighed]', s).checked;
      if (!photoBlob && (!label || kcal == null)) { $('#mErr', s).textContent = 'Nom et calories, ou une photo (Claude estimera).'; return; }
      if (weighed && kcal == null) { $('#mErr', s).textContent = 'Pesé : entrez les calories calculées avec la balance.'; return; }
      if (kcal == null && $('[name=fav]', s).checked) { $('#mErr', s).textContent = 'Favori : il faut les calories (ou décochez).'; return; }
      let f = F();
      const e = { date: state.day, label, log_ms: elapsedMs() };
      if (state.day === today()) e.time = hhmm();
      if (kcal != null) e.kcal = kcal;
      if (prot != null) e.protein_g = prot;
      if (portion) e.portion = portion;
      if (weighed) e.weighed = true;
      if ($('[name=fav]', s).checked) {
        const r = model.addEntry(f, 'meal_templates', { label, kcal, ...(prot != null ? { protein_g: prot } : {}) }); f = r.file; e.template = r.entry.id;
      }
      const id = model.newId('m');
      if (photoBlob) {
        try { await putPhoto(id, photoBlob); e.photo = true; }
        catch { if (kcal == null) { $('#mErr', s).textContent = 'Photo non gardée (stockage refusé) : entrez les calories.'; return; } }
      }
      commit(model.addEntry(f, 'meals', { id, ...e }).file); s.close();
      toast(kcal == null ? '📷 Photo enregistrée · Claude la chiffrera' : `${label} · ${kcal} kcal`);
    };
  });
}

function addFav(templateId, log_ms) {
  const t = F().meal_templates.find((x) => x.id === templateId);
  const e = { date: state.day, label: t.label, kcal: t.kcal, template: t.id, log_ms };
  if (t.protein_g != null) e.protein_g = t.protein_g;
  const r = model.addEntry(F(), 'meals', e);
  commit(r.file);
  toast(`${t.label} ajouté`, () => commit(model.removeEntry(F(), 'meals', r.entry.id).file));
}

// ---------- strength session (draft kept on this phone until "Terminer") ----------
const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch { return null; } };
const writeDraft = (d) => (d ? localStorage.setItem(DRAFT, JSON.stringify(d)) : localStorage.removeItem(DRAFT));

function sheetStrength() {
  const d = readDraft() || { date: state.day, started_at: Date.now(), sets: [], current: null };
  // Chip order is frozen for the whole session: nothing moves under the thumb between sets.
  d.order ??= model.exercisesByRecency(F()).slice(0, 8);
  if (!d.current) d.current = d.order[0];
  writeDraft(d);
  let setStart = null;
  const ex = () => F().exercises.find((e) => e.id === d.current);
  const prefill = () => {
    const mine = [...d.sets].reverse().find((x) => x.exercise === d.current);
    const last = mine || model.lastSet(F(), d.current);
    return { load: last?.load ?? 0, reps: last?.reps ?? 10, from: mine ? 'cette séance' : last ? `dernière fois, ${fmtDay(last.date, { weekday: false })}` : 'nouvel exercice' };
  };
  const draw = () => {
    const e = ex(), p = prefill();
    const order = d.order.includes(d.current) ? d.order : [...d.order, d.current];
    const mins = Math.max(1, Math.round((Date.now() - d.started_at) / 60000));
    const inc = e.increment_kg ?? (e.place === 'home' ? 1 : 2.5);
    const repLabel = e.kind === 'timed' ? 'Secondes' : 'Reps';
    // Hot path first and at a fixed height: exercise name, charge, reps, + Série. Everything that grows goes below.
    openSheet(`${head(`Muscu · ${mins} min · ${d.sets.length} série(s)`)}
      <p class="exname"><b>${esc(e.name)}</b> <small class="muted">${p.from}</small></p>
      <div class="row2">
        <div class="field"><span>${e.kind === 'weighted' ? 'Charge (kg)' : 'Lest (kg)'}</span><div class="stepper"><button type="button" data-step="load:-${inc}">−</button><input name="load" inputmode="decimal" value="${fmtNum(p.load, 2)}"><button type="button" data-step="load:${inc}">+</button></div></div>
        <div class="field"><span>${repLabel}</span><div class="stepper"><button type="button" data-step="reps:-1">−</button><input name="reps" inputmode="numeric" value="${p.reps}"><button type="button" data-step="reps:1">+</button></div></div>
      </div>
      <button class="primary big" type="button" id="addset">+ Série</button>
      <div class="chips" style="margin:.75rem 0 .6rem">${order.map((id) => `<button class="chip" type="button" data-ex="${id}" aria-pressed="${id === d.current}">${esc(exName(id))}</button>`).join('')}</div>
      <label class="field"><span>Autre exercice</span><select name="ex">${F().exercises.map((x) => `<option value="${x.id}" ${x.id === d.current ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <ol class="setlist">${d.sets.map((x, i) => `<li><span>${esc(exName(x.exercise))} · ${fmtNum(x.load, 2)} kg × ${x.reps}</span><button class="del" type="button" data-rm="${i}" aria-label="Supprimer la série">✕</button></li>`).reverse().join('')}</ol>
      <button class="secondary" type="button" id="finish" ${d.sets.length ? '' : 'disabled'}>Terminer la séance</button>
      <button class="secondary danger" type="button" id="abandon">Abandonner</button>`, (s) => {
      s.addEventListener('pointerdown', () => { setStart ??= performance.now(); }, { capture: true });
      $$('[data-ex]', s).forEach((b) => (b.onclick = () => { d.current = b.dataset.ex; writeDraft(d); draw(); }));
      $('[name=ex]', s).onchange = (ev) => { d.current = ev.target.value; writeDraft(d); draw(); };
      $$('[data-step]', s).forEach((b) => (b.onclick = () => {
        const [k, v] = b.dataset.step.split(':'), inp = $(`[name=${k}]`, s);
        const n = Math.max(k === 'reps' ? 1 : 0, (parseNumber(inp.value) || 0) + Number(v));
        inp.value = k === 'reps' ? String(Math.round(n)) : fmtNum(n, 2);
      }));
      $('#addset', s).onclick = () => {
        const load = parseNumber($('[name=load]', s).value), reps = parseNumber($('[name=reps]', s).value);
        if (load == null || load < 0 || !(reps >= 1) || !Number.isInteger(reps)) return toast('Charge ou reps invalides');
        d.sets.push({ exercise: d.current, reps, load, log_ms: Math.round(performance.now() - (setStart ?? performance.now())) });
        setStart = null; writeDraft(d); draw();
        const e1 = bestE1RM([{ reps, load }]); toast(`Série ${d.sets.length}${e1 && e.kind === 'weighted' ? ` · 1RM estimé ${fmtNum(e1, 1)} kg` : ''}`);
      };
      $$('[data-rm]', s).forEach((b) => (b.onclick = () => { d.sets.splice(Number(b.dataset.rm), 1); writeDraft(d); draw(); }));
      $('#abandon', s).onclick = () => { if (!d.sets.length || confirm('Abandonner la séance et ses séries ?')) { writeDraft(null); s.close(); render(); } };
      $('#finish', s).onclick = () => finishStrength(d);
      s.onclose = () => render();
    }, { full: true });
  };
  draw();
}

function finishStrength(d) {
  const mins = Math.max(1, Math.round((Date.now() - d.started_at) / 60000));
  openSheet(`${head('Fin de séance')}
    <label class="field"><span>Durée (min)</span><input name="min" inputmode="numeric" value="${mins}"></label>
    ${rpeBlock(null)}
    <label class="check"><input type="checkbox" name="bench" ${model.nextBenchmark(F(), d.date) === d.date ? 'checked' : ''}> Jour de test (séries = tests de reps max)</label>
    <p class="err" id="fErr"></p>
    <button class="primary" type="button" id="save">Enregistrer la séance</button>
    <button class="secondary" type="button" id="back">Retour aux séries</button>`, (s) => {
    wireRpe(s);
    $('#back', s).onclick = () => sheetStrength();
    $('#save', s).onclick = () => {
      const minutes = parseNumber($('[name=min]', s).value), rpe = pickedRpe(s);
      if (!(minutes > 0) || !rpe) { $('#fErr', s).textContent = 'Durée et effort ?'; return; }
      const sets = d.sets.map(({ exercise, reps, load, log_ms }) => ({ exercise, reps, load, log_ms }));
      const entry = { date: d.date, kind: 'strength', minutes, rpe, sets, log_ms: elapsedMs() };
      if ($('[name=bench]', s).checked) entry.benchmark = true;
      commit(model.addEntry(F(), 'sessions', entry).file);
      writeDraft(null); s.onclose = null; s.close(); render(); toast(`Séance enregistrée · ${sets.length} séries`);
    };
  });
}

// ---------- Stage (c): test day + targets fixed from the first results ----------
const pending = () => model.pendingFixes(F(), (metric) => targetHistory(F(), metric).points);
const repTargets = () => F().targets.filter((t) => t.metric.startsWith('reps:'));

function sheetBenchmark() {
  const f = F(), w = model.latestBody(f, 'weight_kg'), wa = model.latestBody(f, 'waist_cm');
  openSheet(`${head('Jour de test')}
    <p class="hint">Remplissez ce que vous avez mesuré (tout est facultatif). Course : échauffement 10 min, puis 5 km à fond.</p>
    <div class="row2">
      <label class="field"><span>Distance (km)</span><input name="km" inputmode="decimal" value="5" autocomplete="off"></label>
      <label class="field"><span>Temps (h:mm:ss)</span><input name="dur" inputmode="numeric" autocomplete="off" placeholder="3412 = 34:12"></label>
    </div>
    <p class="hint" id="bHint"></p>
    ${repTargets().map((t) => { const ex = t.metric.split(':')[1]; return `<label class="field"><span>${esc(exName(ex))} : max de reps</span><input name="reps-${ex}" inputmode="numeric" autocomplete="off"></label>`; }).join('')}
    <div class="row2">
      <label class="field"><span>Poids (kg)</span><input name="kg" inputmode="decimal" autocomplete="off" placeholder="${w ? fmtNum(w.value, 1) : ''}"></label>
      <label class="field"><span>Tour de taille (cm)</span><input name="waist" inputmode="decimal" autocomplete="off" placeholder="${wa ? fmtNum(wa.value, 1) : 'au nombril'}"></label>
    </div>
    <p class="hint">Test de force (squat…) : faites une séance Muscu et cochez « Jour de test » à la fin.</p>
    <p class="err" id="bErr"></p>
    <button class="primary" type="button" id="save">Enregistrer le test</button>`, (s) => {
    const km = $('[name=km]', s), dur = $('[name=dur]', s);
    dur.oninput = km.oninput = () => { const k = parseNumber(km.value), sec = parseDuration(dur.value); $('#bHint', s).textContent = sec ? `= ${fmtDuration(sec)}${k ? ` · ${fmtPace(sec, k)}` : ''}` : ''; };
    dur.focus();
    $('#save', s).onclick = () => {
      const k = parseNumber(km.value), sec = parseDuration(dur.value);
      const reps = Object.fromEntries(repTargets().map((t) => { const ex = t.metric.split(':')[1]; return [ex, parseNumber($(`[name="reps-${ex}"]`, s).value)]; }).filter(([, n]) => Number.isInteger(n) && n >= 1));
      const kg = parseNumber($('[name=kg]', s).value), waist = parseNumber($('[name=waist]', s).value);
      if (dur.value && !(sec && k > 0)) { $('#bErr', s).textContent = 'Distance ou temps de course illisible.'; return; }
      if ((kg != null && (kg < 30 || kg > 250)) || (waist != null && (waist < 40 || waist > 200))) { $('#bErr', s).textContent = 'Poids ou tour de taille improbable : vérifiez la virgule.'; return; }
      if (!sec && !Object.keys(reps).length && kg == null && waist == null) { $('#bErr', s).textContent = 'Rien à enregistrer.'; return; }
      const input = { date: state.day, reps, log_ms: elapsedMs() };
      if (sec) input.run = { km: k, seconds: sec };
      if (kg != null) input.weight_kg = kg; if (waist != null) input.waist_cm = waist;
      commit(model.addBenchmark(F(), input));
      const fx = pending();
      if (fx.length) sheetFix(fx[0].target.id); else { s.close(); toast('Test enregistré · lignes de rythme à jour'); }
    };
  });
}

function sheetFix(id) {
  const fx = pending().find((x) => x.target.id === id);
  if (!fx) { $('#sheet').close(); return; }
  const t = fx.target, fmt = valFmt(t.unit), isTime = t.unit === 's';
  const ruleText = !fx.rule ? '' : fx.rule.ratio != null ? (fx.rule.ratio < 1 ? `${Math.round(fx.rule.ratio * 100)} % du résultat` : `× ${fmtNum(fx.rule.ratio, 2)}`) : `${fx.rule.delta > 0 ? '+' : ''}${fmtNum(fx.rule.delta, 1)} ${t.unit}`;
  const weeks = Math.round((dayNumber(t.target.date) - dayNumber(fx.measured.date)) / 7);
  openSheet(`${head(`Fixer l’objectif : ${esc(t.label)}`)}
    <p>Mesuré le ${fmtDay(fx.measured.date)} : <b>${fmt(fx.measured.value)}</b></p>
    <label class="field"><span>Objectif au ${fmtDay(t.target.date, { weekday: false })}${ruleText ? ` (règle convenue : ${ruleText})` : ''}</span>
      <input name="v" inputmode="${isTime ? 'numeric' : 'decimal'}" value="${isTime ? fmtDuration(fx.proposed) : fmtNum(fx.proposed, 1)}" autocomplete="off"></label>
    <p class="hint" id="fHint"></p>
    <p class="err" id="fErr"></p>
    <button class="primary" type="button" id="save">Fixer cet objectif</button>
    <button class="secondary" type="button" data-close>Plus tard</button>`, (s) => {
    const inp = $('[name=v]', s);
    const read = () => (isTime ? parseDuration(inp.value) : parseNumber(inp.value));
    const hint = () => { const v = read(); $('#fHint', s).textContent = v == null ? '' : `soit ${fmt((v - fx.measured.value) / Math.max(1, weeks))} par semaine pendant ${weeks} semaines`; };
    inp.oninput = hint; hint();
    $('#save', s).onclick = () => {
      const v = read();
      if (v == null || v === fx.measured.value || (t.direction === 'down' ? v > fx.measured.value : v < fx.measured.value)) { $('#fErr', s).textContent = `L’objectif doit être ${t.direction === 'down' ? 'plus bas' : 'plus haut'} que la mesure.`; return; }
      commit(model.fixTarget(F(), t.id, fx.measured, v));
      toast(`${t.label} : ${fmt(fx.measured.value)} → ${fmt(v)}`);
      const next = pending();
      if (next.length) sheetFix(next[0].target.id); else s.close();
    };
  });
}

// ---------- Progrès (stage b) ----------
const valFmt = (unit) => (x) => (x == null ? '—' : unit === 's' ? fmtDuration(x) : `${fmtNum(x, 1)}${unit === 'reps' ? '' : ' ' + unit}`);
const axisFmt = (unit) => (x) => (unit === 's' ? fmtDuration(x) : fmtNum(x, 1));
const statusBadge = (s) => !s.ready ? '<span class="status warn">◌ à fixer</span>' : !s.verdict ? '<span class="muted">○ pas encore mesuré</span>'
  : s.verdict.status === 'on' ? '<span class="status on">✓ dans les temps</span>' : '<span class="status behind">✗ en retard</span>';
const figure = (svg, legend, tableHtml) => `<figure class="chart">${svg}<figcaption class="readout" aria-live="polite">Touchez un point pour sa valeur.</figcaption>
  ${legend ? `<div class="legend">${legend}</div>` : ''}${tableHtml ? `<details><summary>Voir les données</summary>${tableHtml}</details>` : ''}</figure>`;
const key = (cls, text, shape = 'line') => `<span><i class="key ${shape} ${cls}"></i>${esc(text)}</span>`;
const dataTable = (head, rows) => `<table class="plain"><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
const shortDay = (iso) => fmtDay(iso, { weekday: false });

function targetCard(f, s, t) {
  const tg = s.target, fmt = valFmt(tg.unit), h = targetHistory(f, tg.metric);
  const head = `<h2 class="split"><span>${esc(tg.label)}</span>${statusBadge(s)}</h2>`;
  if (!s.ready) {
    const fx = pending().find((x) => x.target.id === tg.id);
    return `<section class="card">${head}<p class="muted">${esc(tg.note || 'Objectif à fixer.')}</p>
      ${fx ? `<p>Mesuré le ${shortDay(fx.measured.date)} : <b>${fmt(fx.measured.value)}</b> → proposé <b>${fmt(fx.proposed)}</b></p>
        <button class="primary" type="button" data-fix="${tg.id}">Fixer l’objectif</button>`
        : s.latest ? `<p>Dernière valeur : <b>${fmt(s.latest.value)}</b> (${shortDay(s.latest.date)})</p>` : ''}</section>`;
  }
  const from = tg.start.date, to = tg.target.date;
  const layers = [
    { type: 'ref', a: tg.start, b: tg.target, cls: 'ref' },
    ...(h.raw ? [{ type: 'dots', points: h.raw, cls: 'raw' }] : []),
    { type: 'line', points: h.points, cls: 's1', markers: h.points.length <= 12, tips: true },
  ];
  if (s.latest && s.latest.date < to) layers.push({ type: 'ref', a: { date: s.latest.date, value: s.latest.value }, b: tg.target, cls: 'proj' });
  const svg = timeChart({ from, to, layers, today: t, yFmt: axisFmt(tg.unit), tipFmt: fmt, label: `${tg.label} : mesures et ligne de rythme` });
  // verdict.gap > 0 = better than the line, whatever the direction
  const g = s.verdict?.gap, small = (tg.unit === 's' ? 5 : 0.05);
  const gapText = g == null ? '' : Math.abs(g) < small ? 'sur la ligne' : g > 0 ? `avance ${fmt(Math.abs(g))}` : `retard ${fmt(Math.abs(g))}`;
  const legend = [key('s1', h.how === 'moyenne 7 jours' ? 'moyenne 7 jours' : 'mesuré'), ...(h.raw ? [key('raw', 'pesées', 'dot')] : []), key('ref', 'ligne de rythme'), ...(s.latest ? [key('proj', 'd’ici au 21 juin', 'dash')] : [])].join('');
  return `<section class="card">${head}
    <div class="kpis kpis3">
      <div class="kpi"><small>Actuel</small><b>${fmt(s.latest?.value)}</b><small>${s.latest ? shortDay(s.latest.date) : '—'}</small></div>
      <div class="kpi"><small>Ligne du jour</small><b>${fmt(s.expected_today)}</b><small>${gapText}</small></div>
      <div class="kpi"><small>À tenir</small><b>${s.still_per_week == null ? '—' : `${s.still_per_week > 0 ? '+' : ''}${fmt(s.still_per_week)}`}</b><small>par semaine</small></div>
    </div>
    ${figure(svg, legend, dataTable(['Date', 'Valeur'], h.points.slice(-20).reverse().map((p) => [shortDay(p.date), fmt(p.value)])))}
  </section>`;
}

function renderProgress() {
  const f = F(), t = today(), r = model.loadRatio(f, t), wk = runWeek(f, t), bench = model.benchmarkDays(f);
  const targets = allTargets(f, t).map((s) => targetCard(f, s, t)).join('');

  const lifts = liftHistories(f).slice(0, 6).map(({ exercise, points }) => {
    const last = points.at(-1), first = points[0];
    const delta = points.length > 1 ? last.value - first.value : null;
    return `<div class="kpi lift"><small>${esc(exercise.name)}</small><b>${fmtNum(last.value, 1)} kg</b>
      <small>${shortDay(last.date)}${delta != null ? ` · ${delta >= 0 ? '+' : ''}${fmtNum(delta, 1)} depuis ${shortDay(first.date)}` : ''}</small>${sparkline(points.slice(-12))}</div>`;
  }).join('');

  const weeks = weeklyRunning(f, t, 12), wl = (w) => fmtDay(w, { weekday: false }).replace(/\.$/, '');
  const runSvg = barChart({
    labels: weeks.map((w) => wl(w.week)),
    stacks: [{ cls: 's1', values: weeks.map((w) => w.easyMin) }, { cls: 's2', values: weeks.map((w) => w.hardMin) }],
    yFmt: (v) => `${v}`, label: 'Minutes de course par semaine, facile et intense',
    tips: weeks.map((w) => `sem. ${wl(w.week)} · ${fmtNum(w.km, 1)} km · ${Math.round(w.minutes)} min · ${w.easyShare == null ? '—' : Math.round(w.easyShare * 100) + ' % facile'}`),
  });
  const loads = weeklyLoad(f, t, 12);
  const loadSvg = barChart({ labels: loads.map((w) => wl(w.week)), stacks: [{ cls: 's1', values: loads.map((w) => w.total) }], label: 'Charge par semaine',
    tips: loads.map((w) => `sem. ${wl(w.week)} · ${Math.round(w.total)} (course ${Math.round(w.run)}, muscu ${Math.round(w.strength)}, mobilité ${Math.round(w.mobility)})`) });
  const ac = acwrSeries(f, t, 84), high = f.settings.acwr_high;
  const acSvg = ac.length ? timeChart({ from: ac[0].date, to: t, yMin: 0.4, yMax: Math.max(1.6, ...ac.map((p) => p.ratio)), today: t,
    layers: [{ type: 'band', y0: 0.8, y1: high, cls: 'band' }, { type: 'hline', y: high, cls: 'threshold', label: `seuil ${fmtNum(high, 1)}` },
      { type: 'line', points: ac.map((p) => ({ date: p.date, value: p.ratio })), cls: 's1', tips: true }],
    yFmt: (v) => fmtNum(v, 1), tipFmt: (v) => fmtNum(v, 2), label: 'Ratio charge aiguë / chronique' }) : '';
  const easy = wk.easyShare == null ? null : Math.round(wk.easyShare * 100);

  const rv = weeklyReview(f, t), x = rv.facts;
  const onCount = rv.targets.filter((s) => s.verdict?.status === 'on').length, behind = rv.targets.filter((s) => s.verdict?.status === 'behind');
  return `
  <h2 class="section">Bilan · semaine du ${shortDay(rv.week.start)} au ${shortDay(rv.week.end)}</h2>
  <section class="card review">
    <p class="muted">Le changement pour la semaine prochaine</p>
    <p class="change">${esc(rv.change.title)}</p>
    <p class="hint">${esc(rv.change.why)}</p>
    <div class="kpis kpis3">
      <div class="kpi"><small>Objectifs</small><b>${onCount} <span class="status on">✓</span> ${behind.length} <span class="status behind">✗</span></b><small>${behind.map((s) => esc(s.target.label)).join(', ') || 'aucun en retard'}</small></div>
      <div class="kpi"><small>Charge</small><b>${x.acwr ? fmtNum(x.acwr.ratio, 2) : '—'}</b><small>${!x.acwr ? '28 j requis' : x.acwr.zone === 'high' ? '⚠ risque' : x.acwr.zone === 'low' ? '▼ en baisse' : '✓ normale'}</small></div>
      <div class="kpi"><small>Saisie</small><b>${x.foodDays}/7</b><small>jours de repas · ${x.weighIns} pesée(s)</small></div>
    </div>
    ${rv.others.length ? `<details><summary>Autres signaux (${rv.others.length})</summary><ul>${rv.others.map((o) => `<li>${esc(o.title)}</li>`).join('')}</ul></details>` : ''}
  </section>
  <h2 class="section">Objectifs au ${shortDay(f.profile.goal_date)}</h2>
  ${targets}
  <h2 class="section">Force</h2>
  ${lifts ? `<section class="card"><div class="kpis">${lifts}</div><p class="hint">1RM estimé (Epley) : meilleure série de 2 à 10 reps de chaque séance.</p></section>` : '<section class="card"><p class="muted">Pas encore de séance avec charge.</p></section>'}
  <h2 class="section">Course</h2>
  <section class="card"><h2 class="split"><span>Cette semaine : ${fmtNum(wk.km, 1)} km</span>${easy == null ? '' : easy >= 75 ? `<span class="status on">✓ ${easy} % facile</span>` : `<span class="status warn">▲ ${easy} % facile (cible 80 %)</span>`}</h2>
    ${figure(runSvg, key('s1', 'facile (RPE ≤ ' + f.settings.easy_max_rpe + ')', 'box') + key('s2', 'intense', 'box'),
      dataTable(['Semaine', 'km', 'min', '% facile'], weeks.slice().reverse().map((w) => [wl(w.week), fmtNum(w.km, 1), Math.round(w.minutes), w.easyShare == null ? '—' : Math.round(w.easyShare * 100) + ' %'])))}
    <p class="hint">Minutes par semaine. 80/20 = 80 % du temps de course en facile.</p></section>
  <h2 class="section">Charge</h2>
  <section class="card"><h2 class="split"><span>Ratio 7 j / 28 j : ${r ? fmtNum(r.ratio, 2) : '—'}</span>${!r ? '<span class="muted">28 jours requis</span>' : r.zone === 'high' ? `<span class="status behind">⚠ au-dessus de ${fmtNum(high, 1)}</span>` : r.zone === 'low' ? '<span class="status warn">▼ charge en baisse</span>' : '<span class="status on">✓ zone normale</span>'}</h2>
    ${acSvg ? figure(acSvg, key('s1', 'ratio') + key('band', 'zone 0,8 – ' + fmtNum(high, 1), 'box') + key('threshold', 'seuil'), '') : ''}
    ${figure(loadSvg, '', dataTable(['Semaine', 'Charge', 'Course', 'Muscu'], loads.slice().reverse().map((w) => [wl(w.week), Math.round(w.total), Math.round(w.run), Math.round(w.strength)])))}
    <p class="hint">Charge = durée (min) × effort (RPE). Au-dessus de ${fmtNum(high, 1)}, la semaine monte plus vite que l’habitude des 4 dernières.</p></section>
  <h2 class="section">Jours de test</h2>
  ${benchCard(f, t, bench)}`;
}

function benchCard(f, t, bench) {
  const done = model.benchmarkDaysDone(f), rows = benchmarkResults(f, done);
  const cell = (c) => c.value == null ? '<td class="n muted">—</td>'
    : `<td class="n">${valFmt(c.target.unit)(c.value)}${c.verdict === 'on' ? ' <span class="status on">✓</span>' : c.verdict === 'behind' ? ' <span class="status behind">✗</span>' : ''}</td>`;
  const used = f.targets.filter((tg) => rows.some((r) => r.cells.find((c) => c.target.id === tg.id)?.value != null));
  return `<section class="card">
    <div class="chips">${bench.map((d) => `<span class="chip" aria-pressed="${d === model.nextBenchmark(f, t)}">${done.includes(d) ? '✓ ' : ''}${shortDay(d)}</span>`).join('')}</div>
    <p class="hint">Toutes les ${f.settings.benchmark.every_days / 7} semaines : 5 km chrono, reps max, poids, tour de taille.</p>
    ${rows.length ? `<div class="scrollx"><table class="plain"><tr><th>Test</th>${used.map((tg) => `<th class="n">${esc(tg.label)}</th>`).join('')}</tr>
      ${rows.slice().reverse().map((r) => `<tr><td>${shortDay(r.date)}</td>${used.map((tg) => cell(r.cells.find((c) => c.target.id === tg.id))).join('')}</tr>`).join('')}</table></div>
      <p class="hint">✓ / ✗ = au-dessus ou en dessous de la ligne de rythme ce jour-là.</p>` : ''}
    <button class="secondary" type="button" data-bench>Saisir un test</button>
  </section>`;
}

// ---------- Google Drive (optional login: open the newest gym-tracker.json, save it in place) ----------
// Token in memory only (~1 h). No background sync: Drive is read when Données opens (if logged in) and on the
// user's Ouvrir / Enregistrer. See src/gdrive.js for the scope choice.
const drive = { session: null, newer: false, busy: false };
const loggedIn = () => !!drive.session && drive.session.expires > Date.now();
async function ensureLogin() { if (!loggedIn()) drive.session = await signIn(DRIVE_CLIENT_ID); }
const files = () => driveFiles(drive.session.token, store.FILE_NAME);
const when = (iso) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function driveTask(fn) {
  if (drive.busy) return; drive.busy = true; render();
  try { await fn(); } catch (e) { toast(e.message); } finally { drive.busy = false; render(); }
}

/** Logged in: is the Drive copy different from what this phone opened / saved? (badge "Plus récent sur Drive") */
async function checkRemote() {
  if (!loggedIn() || !state.w.drive_id) return;
  const m = await files().meta(state.w.drive_id).catch(() => null);
  const newer = store.remoteChanged(m, state.w);
  if (newer !== drive.newer) { drive.newer = newer; render(); }
}

const openDrive = () => driveTask(async () => {
  await ensureLogin();
  const all = await files().list();
  if (!all.length) return toast('Aucun gym-tracker.json sur Drive : « Enregistrer sur Drive » le crée.');
  const [newest, ...older] = all;
  const res = store.readOpened(await files().read(newest.id), state.w);
  if (res.errors.length) { toast('Fichier Drive invalide (voir Données)'); $('#dErr') && ($('#dErr').innerHTML = res.errors.slice(0, 8).map(esc).join('<br>')); return; }
  if (res.warnings.length && !confirm(res.warnings.join('\n') + '\n\nOuvrir la version Drive quand même ?')) return;
  state.w = { data: res.data, dirty: false, base_revision: res.data.revision, name: newest.name, saved_at: null, ...store.driveMeta(newest) };
  store.writeWorking(state.w); drive.newer = false; state.day = today();
  const merged = await mergeEstimates(newest.parents?.[0]);
  toast(`Ouvert depuis Drive · ${when(newest.modifiedTime)}${merged ? ` · ${nb(merged, 'repas')} chiffré${merged > 1 ? 's' : ''} par Claude` : ''}`);
  if (older.length && confirm(`${all.length} copies de gym-tracker.json sur Drive. La plus récente est ouverte. Mettre les ${older.length} autres à la corbeille de Drive (récupérables 30 jours) ?`)) {
    for (const o of older) await files().trash(o.id);
    toast(`${older.length} ancienne(s) copie(s) à la corbeille`);
  }
});

// Meal photos + Claude's estimates live next to gym-tracker.json (same Drive folder): gym-tracker-photos/AAAA-MM/
// and gym-tracker-estimations.json (written on the PC by /calorie, only ever read here).
const photosApi = () => drivePhotos(drive.session.token);
/** Working copy changed by a Drive step (estimates merged, photo uploaded): keep it, mark it to save. */
function keep(file) { state.w = { ...state.w, data: file, dirty: true }; store.writeWorking(state.w); }

/** Merge gym-tracker-estimations.json (meals "à estimer" only). Returns how many meals got a value. */
async function mergeEstimates(parent) {
  if (!parent) return 0;
  const api = driveFiles(drive.session.token, mp.ESTIMATES_FILE, undefined, parent);
  const est = (await api.list())[0];
  if (!est) return 0;
  let data;
  try { data = JSON.parse(await api.read(est.id)); } catch { toast(`${mp.ESTIMATES_FILE} illisible : ignoré`); return 0; }
  const r = mp.applyEstimates(F(), data);
  if (r.applied.length) keep(r.file);
  return r.applied.length;
}

/** Upload the photos taken on this device that are not on Drive yet. Returns how many were sent. */
async function uploadPhotos(parent) {
  const todo = mp.toUpload(F());
  if (!todo.length) return 0;
  const api = photosApi(), root = await api.ensureFolder(mp.PHOTO_FOLDER, parent), months = {};
  let n = 0;
  for (const m of todo) {
    const blob = await getPhoto(m.id).catch(() => null);
    if (!blob) continue; // taken on another device: that device sends it
    months[mp.photoMonth(m)] ??= await api.ensureFolder(mp.photoMonth(m), root);
    const up = await api.upload(months[mp.photoMonth(m)], mp.photoName(m), blob);
    keep(mp.markUploaded(F(), m.id, up.id)); n++;
  }
  return n;
}

/** Past months only: photos no longer needed (estimated, older than KEEP_DAYS) go to Drive's trash. */
async function cleanPhotos(parent) {
  const api = photosApi(), root = await api.findFolder(mp.PHOTO_FOLDER, parent), month = today().slice(0, 7);
  let n = 0;
  if (root) for (const mo of await api.children(root)) {
    if (!/^\d{4}-\d{2}$/.test(mo.name) || mo.name >= month) continue;
    const list = await api.list(mo.id), bin = mp.photosToTrash(F(), list, today());
    for (const x of bin) await api.trash(x.id);
    n += bin.length;
    if (bin.length === list.length) await api.trash(mo.id); // month folder now empty
  }
  for (const id of mp.localPhotosToDrop(F(), await photoIds().catch(() => []), today())) await deletePhoto(id).catch(() => {});
  return n;
}

/** The sample (fictional person) is never saved: a confirm was not enough (it replaced a real file twice). */
const sampleGuard = () => {
  if (!F().sample_data) return true;
  alert('Ce sont les données d’exemple (personne fictive) : elles ne sont jamais enregistrées.\n\nVotre fichier : « Ouvrir depuis Drive ».\nPremière fois : « Commencer mon propre fichier ».');
  return false;
};

const saveDrive = () => driveTask(async () => {
  if (store.check(F()).length) { toast('Fichier invalide : rien n’est enregistré'); return; }
  if (!sampleGuard()) return toast('Rien n’a été enregistré');
  await ensureLogin();
  let id = state.w.drive_id, meta = null;
  if (id) {
    meta = await files().meta(id).catch(() => null);
    if (!meta) id = null; // deleted on Drive: create a new one below
    else if (store.remoteChanged(meta, state.w) && !confirm(`gym-tracker.json a été modifié sur Drive le ${when(meta.modifiedTime)} (autre appareil ?).\n\nOK = le remplacer par la version de cet appareil (Drive garde l’ancienne dans son historique).\nAnnuler = ne rien enregistrer (puis « Ouvrir depuis Drive » pour récupérer l’autre version).`)) return toast('Rien n’a été enregistré');
  }
  if (!id) {
    const existing = (await files().list())[0];
    if (existing && !confirm(`Un gym-tracker.json existe déjà sur Drive (modifié le ${when(existing.modifiedTime)}). Le remplacer par la version de cet appareil ?`)) return toast('Rien n’a été enregistré');
    id = existing?.id ?? null; meta = existing ?? null;
  }
  const parent = meta?.parents?.[0] ?? 'root';
  const merged = await mergeEstimates(parent);
  let sent = 0;
  try { sent = await uploadPhotos(parent); } catch (e) { toast(`Photos non envoyées (${e.message}) : le fichier est enregistré quand même`); }
  if (store.check(F()).length) { toast('Fichier invalide après fusion : rien n’est enregistré'); return; }
  if (id && !state.w.dirty) {
    const waiting = F().meals.filter(model.isPending).length;
    return toast(waiting ? `Rien de nouveau · lancez /calorie sur le PC (${nb(waiting, 'repas')} en attente)` : 'Déjà à jour sur Drive ✓');
  }
  const { data, text } = store.prepareSave(state.w);
  const saved = id ? await files().update(id, text) : await files().create(text);
  state.w = { ...state.w, data, dirty: false, base_revision: data.revision, saved_at: new Date().toISOString(), saved_where: 'drive', ...store.driveMeta(saved) };
  store.writeWorking(state.w); drive.newer = false;
  const binned = await cleanPhotos(saved.parents?.[0] ?? parent).catch(() => 0);
  toast(['Drive ✓', sent && nb(sent, 'photo envoyée', 'photos envoyées'), merged && `${nb(merged, 'repas')} chiffré${merged > 1 ? 's' : ''} par Claude`,
    binned && `${nb(binned, 'vieille photo', 'vieilles photos')} à la corbeille`].filter(Boolean).join(' · '));
});

// ---------- Données ----------
function renderData() {
  const f = F(), w = state.w, sp = model.loggingSpeed(f, addDays(today(), -7));
  const names = { run: 'Course', strength_set: 'Série muscu', strength_end: 'Fin de séance', mobility: 'Mobilité', meal: 'Repas', meal_photo: 'Repas en photo', body: 'Pesée' };
  const pend = f.meals.filter(model.isPending), unsent = mp.toUpload(f), acc = mp.estimateAccuracy(f);
  if (DRIVE_CLIENT_ID && loggedIn()) setTimeout(checkRemote, 0);
  const status = drive.newer ? '<b class="status behind">⚠ Une version plus récente est sur Drive : ouvrez-la avant de saisir.</b>'
    : w.dirty ? '<b class="status warn">● Modifications pas encore enregistrées.</b>'
    : w.saved_at ? `<span class="status on">✓ ${w.saved_where === 'drive' ? 'À jour sur Drive' : 'Enregistré'} · ${when(w.saved_at)}</span>` : 'Aucune modification.';
  return `
  <button class="secondary back" type="button" data-tab="today">← Retour à aujourd’hui</button>
  <section class="card"><h2>Mon fichier gym-tracker.json</h2>
    <p>${status}<br><small class="muted">Révision ${f.revision}${f.sample_data ? ' · données d’exemple' : ''}${w.drive_id ? ' · lié au fichier Drive' : ''}${loggedIn() ? ' · connecté à Google' : ''}</small></p>
    ${DRIVE_CLIENT_ID ? `
    <button class="primary" type="button" id="saveDrive" ${drive.busy ? 'disabled' : ''}>${drive.busy ? 'Google Drive…' : 'Enregistrer sur Drive'}</button>
    <button class="secondary" type="button" id="openDrive" ${drive.busy ? 'disabled' : ''}>Ouvrir depuis Drive</button>
    <p class="hint">Remplace gym-tracker.json sur place (Drive garde l’historique des versions). Google demande la connexion environ une fois par heure.</p>
    <details><summary>Sans connexion Google</summary>` : ''}
    <button class="secondary" type="button" id="saveFile">Enregistrer${store.isPhone() ? ' (partager → Drive)' : ' (télécharger)'}</button>
    <label class="secondary" style="display:flex;align-items:center;justify-content:center;cursor:pointer">Ouvrir un fichier…
      <input type="file" id="openFile" accept=".json,application/json" hidden></label>
    ${DRIVE_CLIENT_ID ? '</details>' : ''}
    <p class="err" id="dErr"></p>
    ${f.sample_data ? '<p class="hint">Première fois ? Créez votre propre fichier, puis enregistrez-le sur votre Drive.</p>' : ''}
    <button class="${f.sample_data ? 'primary' : 'secondary'}" type="button" id="newFile">Commencer mon propre fichier</button>
  </section>
  <section class="card"><h2>Repas en photo</h2>
    <p>${pend.length ? `◌ ${nb(pend.length, 'repas')} en attente de Claude` : '✓ Tout est chiffré'}${unsent.length ? ` · ${nb(unsent.length, 'photo')} à envoyer` : ''}</p>
    <p class="hint">1. ☁ Envoyer (accueil) · 2. <code>/calorie</code> sur le PC · 3. ☁ Récupérer. Photos chiffrées : corbeille Drive après ${mp.KEEP_DAYS} jours.</p>
    <p>Précision (repas pesés) : ${acc.n ? `écart médian ${Math.round(acc.medianAbsPct * 100)} % sur ${acc.n} repas, Claude ${acc.biasPct >= 0 ? 'au-dessus' : 'en dessous'} de ${Math.abs(Math.round(acc.biasPct * 100))} % en moyenne ${acc.n >= 5 ? (acc.medianAbsPct <= 0.2 ? '<b class="status on">✓ objectif ≤ 20 %</b>' : '<b class="status behind">✗ objectif ≤ 20 %</b>') : `(${5 - acc.n} de plus pour juger)`}` : '<span class="muted">aucun repas pesé pour l’instant (photo + calories de la balance + « Pesé »)</span>'}</p>
  </section>
  <section class="card"><h2>Copier pour Claude</h2>
    <p class="muted">Résumé (objectifs, charge, nutrition, vitesse de saisie) + 28 jours en JSON. Données personnelles : à coller seulement dans Claude.</p>
    <button class="secondary" type="button" id="copyClaude">Copier pour Claude</button></section>
  <section class="card"><h2>Vitesse de saisie (7 jours, médiane)</h2><table class="plain">
    ${Object.entries(sp).map(([k, x]) => `<tr><td>${names[k]}</td><td class="n">${x.n ? fmtNum(x.median_ms / 1000, 1) + ' s' : '—'}</td><td class="${x.over_30s ? 'status behind' : 'muted'}">${x.n ? `${x.n} saisies${x.over_30s ? ` · ${x.over_30s} > 30 s` : ''}` : ''}</td></tr>`).join('')}
  </table></section>`;
}

async function onOpenFile(input) {
  const file = input.files[0]; if (!file) return;
  const res = store.readOpened(await file.text(), state.w);
  if (res.errors.length) { $('#dErr').innerHTML = res.errors.slice(0, 8).map(esc).join('<br>'); return; }
  if (res.warnings.length && !confirm(res.warnings.join('\n') + '\n\nOuvrir quand même ?')) return;
  state.w = { data: res.data, dirty: false, base_revision: res.data.revision, name: file.name, saved_at: null };
  store.writeWorking(state.w); state.tab = 'today'; state.day = today(); render();
  toast(`Ouvert · révision ${res.data.revision}`);
}

async function onSave() {
  const errs = store.check(F());
  if (errs.length) { $('#dErr').innerHTML = 'Fichier invalide, rien n’est enregistré :<br>' + errs.slice(0, 8).map(esc).join('<br>'); return; }
  if (!sampleGuard()) return toast('Rien n’a été enregistré');
  const { data, text } = store.prepareSave(state.w);
  const how = await store.saveOut(text);
  if (how === 'cancelled') return toast('Enregistrement annulé');
  state.w = { ...state.w, data, dirty: false, base_revision: data.revision, saved_at: new Date().toISOString(), saved_where: 'file' };
  store.writeWorking(state.w); render();
  toast(how === 'shared' ? 'Envoyé · remplacez l’ancien fichier sur Drive' : 'Téléchargé · mettez-le dans Drive');
}

async function onCopyClaude() {
  const text = buildClaudeExport(F(), today());
  try { await navigator.clipboard.writeText(text); toast('Copié · collez-le dans Claude'); }
  catch { openSheet(`${head('Copier pour Claude')}<textarea class="export" readonly>${esc(text)}</textarea>`, (s) => $('textarea', s).select()); }
}

// ---------- render + events ----------
function render() {
  renderHeader();
  const v = $('#view');
  v.innerHTML = state.tab === 'progress' ? renderProgress() : state.tab === 'data' ? renderData() : renderToday();
  state.shownAt = performance.now();
  $$('img[data-photo]', v).forEach(async (img) => { const b = await getPhoto(img.dataset.photo).catch(() => null); if (b) img.src = URL.createObjectURL(b); else img.remove(); });
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { state.shownAt = performance.now(); if (state.day !== today() && state.tab === 'today') { state.day = today(); render(); } } });

document.addEventListener('click', (ev) => {
  const hit = ev.target.closest('[data-tip]');
  if (hit) {
    const fig = hit.closest('figure');
    fig.querySelector('.readout').textContent = hit.dataset.tip;
    fig.querySelectorAll('.hit.on').forEach((x) => x.classList.remove('on')); hit.classList.add('on');
    return;
  }
  const t = ev.target.closest('button'); if (!t || t.closest('#sheet')) return;
  if (t.dataset.tab) { state.tab = t.dataset.tab; render(); window.scrollTo(0, 0); }
  else if (t.id === 'badge' || t.dataset.go === 'data') { state.tab = 'data'; render(); }
  else if (t.dataset.go === 'progress') { state.tab = 'progress'; render(); window.scrollTo(0, 0); }
  else if (t.dataset.day) { const n = addDays(state.day, Number(t.dataset.day)); if (n <= today()) { state.day = n; render(); } }
  else if (t.dataset.act) ({ run: sheetRun, strength: sheetStrength, meal: () => sheetMeal(), 'meal-photo': () => sheetMeal({ photoFirst: true }), body: sheetBody, mobility: sheetMobility })[t.dataset.act]();
  else if (t.dataset.fav) addFav(t.dataset.fav, Math.round(performance.now() - state.shownAt));
  else if (t.dataset.del) {
    const [col, id] = t.dataset.del.split(':');
    const r = model.removeEntry(F(), col, id);
    commit(r.file);
    toast('Supprimé', () => commit(model.undoRemove(F(), col, r.removed)));
    if (col === 'meals' && r.removed?.photo) setTimeout(() => { if (!F().meals.some((m) => m.id === id)) deletePhoto(id).catch(() => {}); }, 7000);
  }
  else if (t.id === 'saveDrive' || t.hasAttribute('data-sync')) saveDrive();
  else if (t.id === 'openDrive') openDrive();
  else if (t.dataset.act === undefined && t.dataset.bench !== undefined) sheetBenchmark();
  else if (t.dataset.fix) sheetFix(t.dataset.fix);
  else if (t.id === 'saveFile') onSave();
  else if (t.id === 'newFile') sheetNewFile();
  else if (t.id === 'copyClaude') onCopyClaude();
});
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'day' && ev.target.value) { state.day = ev.target.value > today() ? today() : ev.target.value; render(); }
  if (ev.target.id === 'openFile') onOpenFile(ev.target);
});

try {
  state.w = await store.boot();
  const errs = store.check(F());
  render();
  if (errs.length) toast(`Fichier : ${errs.length} problème(s), voir Données`);
} catch (e) {
  $('#view').innerHTML = `<p class="err">Chargement impossible : ${esc(e.message)}</p>`;
}
