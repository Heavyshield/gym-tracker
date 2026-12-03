# Gym Tracker -- instructions for Claude

Personal sport tracker: get in shape by **21 June 2027** (running + home gym + gym). Static site (GitHub Pages),
vanilla JS ES modules, no build step. UI in French (the user uses French sport words: série, charge, séance...);
code, comments, docs, JSON keys in English. Phone first: the user logs between sets.
Footer must always read: "Outil de suivi, pas un avis médical." Wording stays descriptive (gaps, ratios, pace),
never a medical or diet prescription.

Same setup as ../wealth-board (patterns copied, not data): one JSON file on Google Drive, opened / saved by the
user, working copy in the browser, pure-function modules with tests, schema validation, "Copier pour Claude".

## Status (stages)
- [x] core maths (src/metrics.js): Epley, Riegel, session load, ACWR (coupled + uncoupled), 80/20 split,
  pace lines + verdict, adaptive maintenance (TDEE from intake + weight slope). Outside judge: published examples,
  hand-checked 6-week ACWR fixture, independent Python (tests/compute_expected.py).
- [x] (a) log: run (km, time, RPE), strength séance (sets x reps x load, draft kept on the phone), mobility,
  weigh-in / waist, meals (favourites one-tap, or photo only = "à estimer"), every entry timed (`log_ms`).
- [x] (b) Progrès tab: one card per target (actual / line today / pace to hold, chart: measured + plan line +
  dashed line from the latest measure to the target), e1RM tiles + sparklines, weekly running minutes stacked
  easy/intense, ACWR line with the 0.8-1.3 band and threshold, weekly load bars. Every chart: tap readout,
  legend, "Voir les données" table.
- [x] (c) test days every 28 days from settings.benchmark.anchor: reminder 3 days before, "Jour de test" sheet
  (5 km time, max reps per reps target, weight, waist -> entries with benchmark: true; strength test = Muscu
  séance with "Jour de test" ticked). Targets "à fixer" get a proposal from the first measurement (from start
  date - 7 days) by rule (model.DEFAULT_AUTO: waist -10 cm, 5 km x0.85, reps x2, e1RM x1.25; overridable in
  settings.auto_targets or target.auto) -> "Fixer l'objectif" sheet (editable) -> fixTarget (changelog).
  Results table per test day with the verdict vs the pace line THAT day (the user's judge after 2 test days).
- [x] Google Drive login (src/gdrive.js copied from wealth-board): "Enregistrer sur Drive" overwrites
  gym-tracker.json in place (conflict = content md5 changed since opened/saved -> confirm), "Ouvrir depuis
  Drive" opens the newest copy and offers to trash older ones. File picker / share sheet kept under
  "Sans connexion Google". Still no background sync (Drive read only on Données / Ouvrir / Enregistrer).
- [x] (d) weekly review (src/review.js, pure): week = current one on Sunday, else last complete Mon-Sun.
  Verdict per target at week end, load (ACWR, vs previous week), running 80/20, food days / kcal / protein vs
  target, weigh-ins. ONE change = first rule that fires, in priority order: load_high (> acwr_high: lighten
  by 1 - chronic x 1.2 / acute) > data_gaps (< 4 food days or < 3 weigh-ins) > kcal_over (weight behind and
  > target + 150) > weight_behind > too_hard (< 70 % easy) > protein_low (< 80 %) > run_behind > strength
  (e1RM stalled 3 sessions / strength target behind) > load_low > keep. Next 2 rules = "autres signaux".
  Shown at the top of Progrès and at the top of "Copier pour Claude".
- [ ] later, if the user agrees: next-load suggestion (double progression), Strava bulk CSV import (Strava API
  needs OAuth: the user said no OAuth).
- [x] (e) meal photos -> Claude estimates (agreed 2026-12-02, replaces "keep as is"). Phone: 📷 -> Enregistrer
  (< 5 s, optional word + portion); no kcal = meal "à estimer" (kcal absent), counted apart, its DAY is left out
  of maintenance / review averages (model.completeIntakes, review pendingDays). "Enregistrer sur Drive" uploads
  photos to <folder of gym-tracker.json>/gym-tracker-photos/AAAA-MM/<date>_<HHhMM>_<id>.jpg (photo_drive = id),
  merges gym-tracker-estimations.json (src/meal-photos.js applyEstimates: pending meals only, changelog claude),
  then trashes past-month photos no longer needed (estimated and > 31 days, orphans > 7 days; never a pending
  one). PC: `/calorie` (.claude/skills/calorie, tracked) + tools/calorie.py (pending / add / report / selftest)
  through Google Drive for desktop (G:\Mon Drive\...): Claude never edits gym-tracker.json, only writes the
  estimates file. Method calorie/1 (VERSION in the tool): same steps every time, a constant bias is absorbed by
  the adaptive target. Judges: "Repas en photo" median log < 5 s; 5 weighed meals (photo + scale kcal +
  "Pesé": estimated blind, kcal hidden by the tool) median error <= 20 % (Données card); after 4 weeks logged
  vs scale-implied intake within ±10 %.
  Loop from the home screen (2026-12-02 smoothing): banner "📷 N photos pour Claude → ☁ Envoyer", then
  "N repas en attente de Claude → ☁ Récupérer" (both = saveDrive; nothing new -> no write). Default name "Photo"
  (old "À estimer" still replaced). Google re-login with prompt '' (no account picker). Strings fit one line at 375 px.
  Still a candidate ("wake the Claude app" from the phone): share the photo to the Claude app, paste the answer.
- [x] Second person on the same PC (2026-12-03): Données "Commencer mon propre fichier" (model.blankFile: profile
  incl. optional `name`, targets weight / waist / 5 km "à fixer", first test day +7 days, generic exercises from
  the sample, no entries) saved to THEIR Google Drive. /calorie handles every real gym-tracker.json found (each
  Google account in Drive for desktop = its own drive letter; sample files skipped, duplicates kept once) and routes
  each estimate by meal id. The sample is NEVER saved (alert, no "OK anyway": it replaced a real file twice).

## The user's profile and targets (PRIVATE)
Read `private/profile.md` first if it exists (git-ignored): agreed targets, equipment, schedule, body data.
Never copy anything from it (or from private/gym-tracker.json) into a tracked file: the repo is public.
Tests and the sample use FICTIONAL people and numbers only.
Targets with `value: null` are "à fixer": the app proposes them from the first test result (stage c).

## Layout
```
index.html            page shell (French UI), bottom tabs: Aujourd'hui / Progrès / Données
styles.css            phone first, light/dark, thumb targets >= 48px, .sheet.full = fixed-height sheet
src/app.js            UI: today view, bottom sheets (run, séance, mobility, meal, weigh-in), progress, data tab
src/metrics.js        PURE maths (see Status). Dates = 'YYYY-MM-DD', day arithmetic on UTC day numbers
src/model.js          PURE file operations: addEntry / removeEntry / undoRemove, lastSet, daySummary,
                      calorieTarget, benchmarkDays, crossCheck, loggingSpeed
src/progress.js       PURE: targetHistory / latestValue per metric, verdict vs pace line, weekly running, weekly
                      load, daily ACWR series, lift histories
src/charts.js         PURE SVG strings (timeChart, barChart, sparkline), no library. Colors = CSS classes
src/claude-export.js  PURE: "Copier pour Claude" Markdown + JSON (28 days)
src/store.js          working copy (localStorage gt.working {data, dirty, drive_id, drive_md5, saved_where...}),
                      open file, prepareSave (revision+1), share / download, remoteChanged (Drive conflict check)
src/gdrive.js         Google Identity token (memory only) + Drive v3 calls for files named gym-tracker.json
src/config.js         DRIVE_CLIENT_ID: the wealth-board OAuth client (same origin heavyshield.github.io, so it
                      works here; localhost is NOT an authorised origin: Drive login only works on GitHub Pages)
src/photos.js         meal photos in IndexedDB (1024 px JPEG), never in the JSON; uploaded to Drive on save
src/meal-photos.js    PURE: photo names, uploads to do, applyEstimates, photosToTrash, estimateAccuracy
tools/calorie.py      PC side of /calorie: photos to estimate (weighed kcal hidden), writes the estimates file
src/schema.js         minimal JSON Schema validator (copied from wealth-board), French messages
src/format.js         fr-FR formatting; tolerant parsing ("10,5", "10215" = 1:02:15, "1h14")
schema/gym-tracker.schema.json   the contract
data/gym-tracker.json FAKE sample (fictional "Alex"), generated by tools/make_data.py
private/              git-ignored: private/gym-tracker.json = the user's real seed (2026-11-28)
tests/                browser tests (open /tests/), expected.json from tests/compute_expected.py
```

## Data file (gym-tracker.json, the contract)
`{ format: "gym-tracker/1", schema_version: 1, revision, updated_at, sample_data, profile {name?, sex, height_cm,
birth_date?, start_date, goal_date}, settings, targets[],
exercises[], sessions[], body[], meals[], meal_templates[], changelog[] }`
- `revision` +1 on every write (the app does it on Enregistrer; Claude does it when editing). Opening an older
  revision or over unsaved changes asks first.
- sessions: `{id, date, kind: run|strength|mobility, minutes, rpe (CR-10), benchmark?, run? {km, seconds},
  sets? [{exercise, reps, load, log_ms?}], notes?, log_ms?}`. Load = minutes x RPE.
- body: `{id, date, weight_kg?, waist_cm?, benchmark?}`; meals: `{id, date, time?, label, kcal? (absent = à estimer),
  protein_g?, portion?, weighed?, template?, photo?, photo_drive?, estimate? {kcal, kcal_low?, kcal_high?, protein_g?,
  dish?, by: claude, version}}`. gym-tracker-estimations.json (Drive, next to the file, written by tools/calorie.py):
  `{format: "gym-tracker-estimations/1", version, updated_at, estimates: [{meal_id, dish, kcal, kcal_low, kcal_high,
  protein_g, items, confidence, note, version, estimated_at}]}`.
- targets: `{id, label, metric: weight_kg|waist_cm|run_5k_s|e1rm:<exercise>|reps:<exercise>, unit, direction,
  start {date, value|null}, target {date, value|null}, tolerance?, note?}`.
  Metric sources: weight = 7-day average; waist = last measure; run_5k_s = last BENCHMARK run of 4.5-6 km scaled to
  5 km (Riegel); e1rm = best Epley set (<= 10 reps) of the last session with that lift; reps = max reps on a
  BENCHMARK session only (normal sets are not max tests).
- changelog: removals (full entry in `old`) and Claude edits (`author: "claude"`). Adding an entry is not logged.

## Rules behind the numbers
- Epley 1RM = load x (1 + reps/30), only 2..10 reps (1 rep = load). Riegel t2 = t1 x (d2/d1)^1.06.
- ACWR = 7-day load / (28-day load / 4) (coupled, where the 0.8-1.3 band comes from); needs 28 days of history;
  warning above settings.acwr_high (1.3). Uncoupled variant available in metrics.acwr({coupled:false}).
- 80/20 is by TIME: a run is easy when RPE <= settings.easy_max_rpe (4).
- Maintenance = mean logged intake - weight slope (least squares, kg/day) x 7700. Calorie target becomes adaptive
  after >= 21 logged days and >= 8 weigh-ins in the last 28: maintenance - deficit still needed for the weight
  target, deficit capped at max_deficit_kcal (750), rounded to 50.
- Logging speed is measured, not guessed: log_ms = sheet opened -> saved (sets: first touch after the previous
  set -> "+ Série"; favourites on the today screen: screen shown -> tap). Goal: every entry < 30 s.

## Charts (src/charts.js, styles.css) -- rules followed (dataviz skill)
- Series: --series-1 blue #2a78d6 / dark #3987e5, --series-2 orange #eb6834 / dark #d95926. Validated 2026-11-28
  with the skill's validator against this app's surfaces (#ffffff, #1b1f26): CVD, normal-vision, 3:1 all pass.
- One y-axis per chart (load and ACWR are two charts, never a dual axis). Lines 2px, bars <= 18px with 4px rounded
  end, 2px gap between stacked segments, hairline solid grid. Text never in a series color.
- Status = icon + word (✓ dans les temps, ✗ en retard, ◌ à fixer, ⚠ seuil), never color alone.
- Every chart: tap readout (data-tip on hit targets bigger than the marks), legend for >= 2 marks, data table.
- Pace line is flat outside its dates (paceValue clamps). Projection (dashed) = latest measure -> target.
- GitHub Pages caches files 10 min: right after a deploy a phone can mix old/new modules; index.html then says
  "rechargez". Local dev: fetch(..., {cache:'reload'}) or hard reload if the browser serves a stale module.

## How Claude integrates new facts
The user pastes "Copier pour Claude" or gives the file. Claude answers with a FRAGMENT, never a rewritten file,
or edits the file: bump `revision`, `updated_at`, add changelog entries `author: "claude"`, validate
(`python -c` jsonschema on schema/gym-tracker.schema.json, then /tests/). Never invent measurements.
Fixing targets after test day 1: set `start.value` (measured) and `target.value` (rule in the target's `note`).

## Conventions
- No framework, no bundler, no analytics, no third-party scripts.
- Local dev: `python -m http.server 8771` (launch config "gym-tracker"), open http://localhost:8771/ and /tests/.
- Repo is PUBLIC (github.com/Heavyshield/gym-tracker, GitHub Pages). data/ stays FAKE: `.githooks/pre-commit`
  blocks data files without `sample_data: true`, anything in private/, exports (fit/gpx/csv) and photos.
  Enable once per clone: `git config core.hooksPath .githooks`. `.claude/` is git-ignored.
- Regenerate the sample: `python tools/make_data.py` (never overwrites private/gym-tracker.json).
