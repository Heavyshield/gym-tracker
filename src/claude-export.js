// "Copier pour Claude": Markdown to read + one compact JSON block with exact numbers. Pure.

import { allTargets, runWeek } from './progress.js';
import { calorieTarget, loadRatio, nextBenchmark, loggingSpeed, daySummary } from './model.js';
import { addDays } from './metrics.js';
import { fmtDuration, fmtNum } from './format.js';
import { weeklyReview } from './review.js';

const val = (t, v) => (v == null ? '—' : t.unit === 's' ? fmtDuration(v) : `${fmtNum(v, 1)} ${t.unit}`);

/** Markdown of the weekly review (also used in the app's text). */
export function reviewMarkdown(file, r) {
  const x = r.facts, L = [];
  L.push(`## Bilan de la semaine du ${r.week.start} au ${r.week.end}`, '');
  L.push(`**Le changement pour la semaine prochaine : ${r.change.title}**`, `Pourquoi : ${r.change.why}`, '');
  for (const s of r.targets) {
    const t = s.target;
    L.push(`- ${t.label} : ${!s.ready ? 'à fixer' : !s.verdict ? 'pas encore mesuré' : `${s.verdict.status === 'on' ? 'dans les temps' : 'EN RETARD'} (${val(t, s.latest.value)} pour une ligne à ${val(t, s.expected_today)})`}`);
  }
  L.push(`- Charge : ${Math.round(x.load)} (semaine précédente ${Math.round(x.prevLoad)}), ratio 7 j / 28 j ${x.acwr ? fmtNum(x.acwr.ratio, 2) + (x.acwr.zone === 'high' ? ' ⚠ risque' : '') : '— (moins de 28 jours)'}`);
  L.push(`- Course : ${fmtNum(x.runs.km, 1)} km, ${x.runs.easyShare == null ? '—' : Math.round(x.runs.easyShare * 100) + ' % facile'} ; muscu : ${x.strengthSessions} séance(s)`);
  L.push(`- Nutrition : ${x.foodDays}/7 jours saisis, ${x.kcal == null ? '—' : Math.round(x.kcal) + ' kcal'} / ${x.target.kcal}, protéines ${x.protein == null ? '—' : Math.round(x.protein) + ' g'} / ${x.target.protein_g} g`);
  L.push(`- Poids : ${x.weighIns} pesée(s), moyenne 7 j ${x.weightEnd == null ? '—' : fmtNum(x.weightEnd, 1) + ' kg'}${x.weightChange == null ? '' : ` (${x.weightChange > 0 ? '+' : ''}${fmtNum(x.weightChange, 1)} kg sur la semaine)`}`);
  if (r.others.length) L.push(`- Autres signaux : ${r.others.map((o) => o.title).join(' / ')}`);
  if (r.nextBenchmark) L.push(`- Prochain jour de test : ${r.nextBenchmark}`);
  return L.join('\n');
}

export function buildClaudeExport(file, today) {
  const L = [];
  L.push(`# Gym Tracker — export du ${today}`, '', `Objectif : ${file.profile.goal_date}. Fichier révision ${file.revision}${file.sample_data ? ' (DONNÉES D’EXEMPLE)' : ''}.`, '');
  L.push(reviewMarkdown(file, weeklyReview(file, today)), '');
  L.push('## Objectifs aujourd’hui (ligne de rythme)', '');
  for (const s of allTargets(file, today)) {
    const t = s.target;
    if (!s.ready) { L.push(`- ${t.label} : à fixer${t.note ? ` (${t.note})` : ''}; dernière valeur ${val(t, s.latest?.value)}`); continue; }
    const v = s.verdict ? (s.verdict.status === 'on' ? 'dans les temps' : 'EN RETARD') : 'pas encore mesuré';
    L.push(`- ${t.label} : ${val(t, s.latest?.value)} (${s.latest?.date ?? '—'}, ${s.latest?.how ?? ''}) · ligne aujourd’hui ${val(t, s.expected_today)} · ${v} · encore ${val(t, s.still_per_week)}/semaine`);
  }
  const r = loadRatio(file, today), w = runWeek(file, today), c = calorieTarget(file, today);
  L.push('', '## Charge et course', '');
  L.push(`- ACWR (7 j / 28 j) : ${r ? `${fmtNum(r.ratio, 2)} (${r.zone === 'high' ? 'au-dessus du seuil ' + file.settings.acwr_high : r.zone})` : 'moins de 28 jours d’historique'}`);
  L.push(`- Course cette semaine : ${fmtNum(w.km, 1)} km, ${Math.round(w.minutes)} min, facile ${w.easyShare == null ? '—' : Math.round(w.easyShare * 100) + ' %'} (cible 80 %)`);
  L.push(`- Prochain jour de test : ${nextBenchmark(file, today) ?? '—'}`);
  const days = Array.from({ length: 7 }, (_, i) => daySummary(file, addDays(today, -i - 1)));
  const logged = days.filter((d) => d.meals.length && !d.pending), waiting = days.reduce((n, d) => n + d.pending, 0);
  L.push('', '## Nutrition (7 derniers jours)', '');
  L.push(`- Cible : ${c.kcal} kcal (${c.source === 'adaptive' ? `adaptative, maintenance mesurée ${Math.round(c.tdee)} kcal` : 'valeur de départ'}), protéines ${c.protein_g} g`);
  if (waiting) L.push(`- ${waiting} repas en photo à estimer (/calorie sur le PC) : leurs jours sont exclus des moyennes`);
  L.push(`- Jours saisis : ${logged.length}/7; moyenne ${logged.length ? Math.round(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : '—'} kcal, ${logged.length ? Math.round(logged.reduce((s, d) => s + d.protein, 0) / logged.length) : '—'} g protéines`);
  const sp = loggingSpeed(file, addDays(today, -7));
  L.push('', '## Vitesse de saisie (7 jours, médiane)', '');
  for (const [k, v] of Object.entries(sp)) if (v.n) L.push(`- ${k} : ${fmtNum(v.median_ms / 1000, 1)} s (n=${v.n}, max ${fmtNum(v.max_ms / 1000, 1)} s, > 30 s : ${v.over_30s})`);
  const since = addDays(today, -28);
  const json = {
    today, profile: file.profile, settings: file.settings, targets: file.targets,
    sessions: file.sessions.filter((s) => s.date >= since), body: file.body.filter((b) => b.date >= since),
    meals: file.meals.filter((m) => m.date >= addDays(today, -7)).map(({ id, date, time, label, kcal, protein_g, portion, estimate }) => ({ id, date, time, label, kcal, protein_g, portion, estimated: estimate ? true : undefined })),
  };
  L.push('', '## Données (28 jours)', '', '```json', JSON.stringify(json), '```', '', '_Outil de suivi, pas un avis médical._');
  return L.join('\n');
}
