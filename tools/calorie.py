"""Helper for the /calorie command (Claude Code on the PC): meal photos -> calorie estimates.

The phone logs a meal as a photo (kcal empty = "à estimer") and uploads it on "Enregistrer sur Drive" to
<folder of gym-tracker.json>/gym-tracker-photos/AAAA-MM/<date>_<HHhMM>_<meal id>.jpg. Google Drive for desktop
mirrors that folder on this PC. This tool NEVER edits gym-tracker.json (the phone may hold unsaved changes):
it writes gym-tracker-estimations.json next to it, and the app merges that file into the meals still
"à estimer" on its next "Enregistrer / Ouvrir depuis Drive".

  python tools/calorie.py where              # which Drive folder(s) are used, and whose file each holds
  python tools/calorie.py pending            # JSON: photos Claude must look at (weighed meals: kcal hidden)
  python tools/calorie.py add FILE.json      # store Claude's estimates (list of objects, see ESTIMATE_KEYS)
  python tools/calorie.py report             # accuracy on weighed meals, what is waiting, frequent dishes
  python tools/calorie.py selftest           # runs on temporary folders with fictional data

Several people, one PC: every gym-tracker.json found is handled (each Google account added to Google Drive for
desktop gets its own drive letter). Each estimate goes next to the file that holds its meal (meal ids are unique).
Folders: --dir PATH, or env GT_DRIVE_DIR (several separated by ";"), else every gym-tracker.json under
"Mon Drive" / "My Drive" on any drive letter, 3 levels deep. Sample files (sample_data: true) are skipped, and
the same file seen twice (shared folder + shortcut) is kept once.
"""
import argparse
import json
import os
import re
import statistics
import string
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

DATA_FILE = 'gym-tracker.json'
ESTIMATES_FILE = 'gym-tracker-estimations.json'
ESTIMATES_FORMAT = 'gym-tracker-estimations/1'
PHOTO_FOLDER = 'gym-tracker-photos'
VERSION = 'calorie/1'  # bump when the estimation method in .claude/skills/calorie/SKILL.md changes
DEFAULT_LABEL = 'Photo'
PLACEHOLDER_LABELS = (DEFAULT_LABEL, 'À estimer')  # no name given
ESTIMATE_KEYS = {'meal_id', 'dish', 'kcal', 'kcal_low', 'kcal_high', 'protein_g', 'items', 'confidence', 'note'}
NAME_RE = re.compile(r'^(\d{4}-\d{2}-\d{2})_\d{2}h\d{2}_(m-[a-z0-9]+)\.jpg$')

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')


def now_iso():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def read_json(p):
    try:
        return json.loads(p.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def who(folder):
    """Whose file: profile.name, else the folder path."""
    data = read_json(folder / DATA_FILE) or {}
    return (data.get('profile') or {}).get('name') or str(folder)


def find_dirs(explicit=None):
    """Every folder holding a real gym-tracker.json, newest first."""
    given = explicit or os.environ.get('GT_DRIVE_DIR')
    if given:
        return [Path(x) for x in given.split(';') if x.strip()]
    found = []
    for letter in string.ascii_uppercase[3:] + 'C':
        for top in ('Mon Drive', 'My Drive'):
            root = Path(f'{letter}:/{top}')
            if not root.is_dir():
                continue
            for depth in ('', '*/', '*/*/', '*/*/*/'):
                found += [p for p in root.glob(f'{depth}{DATA_FILE}') if p.is_file()]
    out, seen = [], set()
    for p in sorted(found, key=lambda p: p.stat().st_mtime, reverse=True):
        data = read_json(p)
        if not data or data.get('format') != 'gym-tracker/1' or data.get('sample_data'):
            continue
        key = json.dumps([data.get('profile'), [m.get('id') for m in data.get('meals', [])[:20]]], sort_keys=True)
        if key not in seen:  # same file reached twice (shared folder + shortcut, two accounts)
            seen.add(key)
            out.append(p.parent)
    if not out:
        sys.exit(f'{DATA_FILE} introuvable sur Google Drive pour ordinateur : --dir CHEMIN ou GT_DRIVE_DIR')
    return out


def load(folder):
    data = json.loads((folder / DATA_FILE).read_text(encoding='utf-8'))
    p = folder / ESTIMATES_FILE
    est = json.loads(p.read_text(encoding='utf-8')) if p.exists() else {'format': ESTIMATES_FORMAT, 'estimates': []}
    if est.get('format') != ESTIMATES_FORMAT:
        sys.exit(f'{ESTIMATES_FILE} : format inconnu')
    return data, est


def is_pending(m):
    return m.get('kcal') is None


def is_reference(m):
    return bool(m.get('weighed')) and m.get('kcal') is not None and bool(m.get('photo'))


def needs_estimate(m):
    return bool(m.get('photo')) and (is_pending(m) or (is_reference(m) and not m.get('estimate')))


def photo_index(folder):
    """meal id -> photo path, from every month folder."""
    out = {}
    root = folder / PHOTO_FOLDER
    if root.is_dir():
        for p in root.glob('*/*.jpg'):
            r = NAME_RE.match(p.name)
            if r:
                out[r.group(2)] = p
    return out


def pending(folder, redo=False):
    data, est = load(folder)
    done = {e['meal_id'] for e in est['estimates']}
    photos = photo_index(folder)
    todo, waiting = [], []
    for m in data['meals']:
        if not needs_estimate(m) or (m['id'] in done and not redo):
            continue
        if m['id'] not in photos:
            waiting.append({'meal_id': m['id'], 'date': m['date']})
            continue
        row = {'meal_id': m['id'], 'date': m['date'], 'time': m.get('time'), 'kind': 'reference' if is_reference(m) else 'pending',
               'photo': str(photos[m['id']])}
        if m.get('label') and m['label'] not in PLACEHOLDER_LABELS:
            row['hint'] = m['label']
        if m.get('portion'):
            row['portion'] = m['portion']
        todo.append(row)  # weighed meals: kcal / protein deliberately NOT shown (blind estimate)
    return {'dir': str(folder), 'version': VERSION, 'todo': todo, 'waiting_upload': waiting}


def check_estimate(e, meals):
    errs = []
    unknown = set(e) - ESTIMATE_KEYS
    if unknown:
        errs.append(f'clés inconnues {sorted(unknown)}')
    m = meals.get(e.get('meal_id'))
    if not m:
        errs.append('repas inconnu')
    elif not needs_estimate(m):
        errs.append('repas déjà chiffré')
    k = e.get('kcal')
    if not isinstance(k, (int, float)) or k < 0:
        errs.append('kcal manquant')
    lo, hi = e.get('kcal_low'), e.get('kcal_high')
    if (lo is None) != (hi is None) or (lo is not None and not (lo <= k <= hi)):
        errs.append('fourchette kcal_low <= kcal <= kcal_high')
    p = e.get('protein_g')
    if p is not None and (not isinstance(p, (int, float)) or p < 0):
        errs.append('protein_g invalide')
    return errs


def add(folder, rows):
    data, est = load(folder)
    meals = {m['id']: m for m in data['meals']}
    problems = {r.get('meal_id', '?'): check_estimate(r, meals) for r in rows}
    problems = {k: v for k, v in problems.items() if v}
    if problems:
        sys.exit('Rien écrit. ' + '; '.join(f'{k}: {", ".join(v)}' for k, v in problems.items()))
    by_id = {e['meal_id']: e for e in est['estimates']}
    for r in rows:
        by_id[r['meal_id']] = {**r, 'version': VERSION, 'estimated_at': now_iso()}
    # keep only what the app may still need: meals that exist and are not merged yet
    keep = [e for e in by_id.values() if e['meal_id'] in meals and needs_estimate(meals[e['meal_id']])]
    out = {'format': ESTIMATES_FORMAT, 'version': VERSION, 'updated_at': now_iso(),
           'estimates': sorted(keep, key=lambda e: (meals[e['meal_id']]['date'], e['meal_id']))}
    tmp = folder / (ESTIMATES_FILE + '.tmp')
    tmp.write_text(json.dumps(out, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    os.replace(tmp, folder / ESTIMATES_FILE)
    return len(rows), len(keep)


def pending_all(folders, redo=False):
    todo, waiting, dirs = [], [], []
    for f in folders:
        p, name = pending(f, redo), who(f)
        dirs.append({'dir': str(f), 'who': name})
        todo += [{**x, 'who': name} for x in p['todo']]
        waiting += [{**x, 'who': name} for x in p['waiting_upload']]
    return {'version': VERSION, 'dirs': dirs, 'todo': todo, 'waiting_upload': waiting}


def add_all(folders, rows):
    """Route each estimate to the folder whose file holds its meal; check everything before writing anything."""
    home = {}
    for f in folders:
        data, _ = load(f)
        for m in data['meals']:
            home.setdefault(m['id'], f)
    problems = {}
    for r in rows:
        f = home.get(r.get('meal_id'))
        errs = check_estimate(r, {m['id']: m for m in load(f)[0]['meals']}) if f else ['repas inconnu (aucun fichier)']
        if errs:
            problems[r.get('meal_id', '?')] = errs
    if problems:
        sys.exit('Rien écrit. ' + '; '.join(f'{k}: {", ".join(v)}' for k, v in problems.items()))
    out = []
    for f in folders:
        mine = [r for r in rows if home[r['meal_id']] == f]
        if mine:
            n, kept = add(f, mine)
            out.append((f, n, kept))
    return out


def report(folder):
    data, est = load(folder)
    by_id = {e['meal_id']: e for e in est['estimates']}
    refs = []
    for m in data['meals']:
        if not is_reference(m):
            continue
        e = m.get('estimate') or by_id.get(m['id'])
        if e and m['kcal'] > 0:
            refs.append((m, e['kcal'], (e['kcal'] - m['kcal']) / m['kcal']))
    dishes = {}
    for m in data['meals']:
        name = (m.get('estimate') or {}).get('dish') or by_id.get(m['id'], {}).get('dish')
        if name and not m.get('template'):
            dishes.setdefault(name.lower(), []).append(m.get('kcal') or by_id[m['id']]['kcal'])
    return {
        'dir': str(folder),
        'who': who(folder),
        'pending_in_file': sum(1 for m in data['meals'] if is_pending(m)),
        'estimated_not_merged': sum(1 for e in est['estimates'] if e['meal_id'] in {m['id'] for m in data['meals'] if is_pending(m)}),
        'still_to_estimate': len(pending(folder)['todo']),
        'accuracy': {
            'n': len(refs),
            'median_abs_pct': round(statistics.median(abs(p) for _, _, p in refs) * 100, 1) if refs else None,
            'bias_pct': round(statistics.mean(p for _, _, p in refs) * 100, 1) if refs else None,
            'pass': (statistics.median(abs(p) for _, _, p in refs) <= 0.20) if len(refs) >= 5 else None,
            'rows': [{'date': m['date'], 'weighed': m['kcal'], 'claude': k, 'pct': round(p * 100, 1)} for m, k, p in refs],
        },
        'frequent_dishes': {k: {'n': len(v), 'kcal_mean': round(statistics.mean(v))} for k, v in dishes.items() if len(v) >= 3},
    }


def selftest():
    """Fictional person, temporary folder: pending -> add -> report, plus the guards."""
    with tempfile.TemporaryDirectory() as t:
        d = Path(t)
        meals = [
            {'id': 'm-t1', 'date': '2027-01-10', 'time': '12:30', 'label': DEFAULT_LABEL, 'photo': True, 'portion': 'grande'},
            {'id': 'm-t2', 'date': '2027-01-10', 'time': '16:00', 'label': 'collation', 'photo': True},
            {'id': 'm-t3', 'date': '2027-01-11', 'time': '13:00', 'label': 'Riz poulet', 'kcal': 500, 'protein_g': 45, 'photo': True, 'weighed': True},
            {'id': 'm-t4', 'date': '2027-01-11', 'label': 'Skyr', 'kcal': 200},
            {'id': 'm-t5', 'date': '2027-01-12', 'time': '08:00', 'label': DEFAULT_LABEL, 'photo': True},  # not uploaded yet
        ]
        (d / DATA_FILE).write_text(json.dumps({'format': 'gym-tracker/1', 'meals': meals}), encoding='utf-8')
        month = d / PHOTO_FOLDER / '2027-01'
        month.mkdir(parents=True)
        for name in ('2027-01-10_12h30_m-t1.jpg', '2027-01-10_16h00_m-t2.jpg', '2027-01-11_13h00_m-t3.jpg', 'IMG_0001.jpg'):
            (month / name).write_bytes(b'\xff\xd8fake')
        p = pending(d)
        assert [x['meal_id'] for x in p['todo']] == ['m-t1', 'm-t2', 'm-t3'], p
        assert [x['meal_id'] for x in p['waiting_upload']] == ['m-t5'], p
        ref = next(x for x in p['todo'] if x['meal_id'] == 'm-t3')
        assert ref['kind'] == 'reference' and '500' not in json.dumps(ref) and '45' not in json.dumps(ref), 'pesé : valeurs cachées'
        assert 'hint' not in p['todo'][0] and p['todo'][1]['hint'] == 'collation'
        try:
            add(d, [{'meal_id': 'm-t4', 'kcal': 100}])
            raise AssertionError('repas déjà chiffré accepté')
        except SystemExit as e:
            assert 'déjà chiffré' in str(e)
        try:
            add(d, [{'meal_id': 'm-t1', 'kcal': 700, 'kcal_low': 800, 'kcal_high': 900}])
            raise AssertionError('fourchette incohérente acceptée')
        except SystemExit:
            assert not (d / ESTIMATES_FILE).exists(), 'rien écrit en cas d’erreur'
        n, kept = add(d, [{'meal_id': 'm-t1', 'dish': 'Lasagnes', 'kcal': 850, 'kcal_low': 700, 'kcal_high': 1000, 'protein_g': 40},
                          {'meal_id': 'm-t3', 'dish': 'Riz poulet', 'kcal': 560}])
        assert (n, kept) == (2, 2)
        assert [x['meal_id'] for x in pending(d)['todo']] == ['m-t2'], 'déjà estimés sautés'
        est = json.loads((d / ESTIMATES_FILE).read_text(encoding='utf-8'))
        assert est['format'] == ESTIMATES_FORMAT and all(e['version'] == VERSION for e in est['estimates'])
        r = report(d)
        assert r['accuracy']['n'] == 1 and r['accuracy']['median_abs_pct'] == 12.0 and r['accuracy']['pass'] is None, r
        # a second person on the same PC: estimates are routed by meal id, a bad row blocks both files
        e = Path(t) / 'other'
        (e / PHOTO_FOLDER / '2027-01').mkdir(parents=True)
        (e / DATA_FILE).write_text(json.dumps({'format': 'gym-tracker/1', 'profile': {'name': 'Sam'},
            'meals': [{'id': 'm-u1', 'date': '2027-01-10', 'time': '19:00', 'label': DEFAULT_LABEL, 'photo': True}]}), encoding='utf-8')
        (e / PHOTO_FOLDER / '2027-01' / '2027-01-10_19h00_m-u1.jpg').write_bytes(b'\xff\xd8fake')
        p = pending_all([d, e])
        assert [(x['meal_id'], x['who']) for x in p['todo']] == [('m-t2', str(d)), ('m-u1', 'Sam')], p
        try:
            add_all([d, e], [{'meal_id': 'm-u1', 'kcal': 400}, {'meal_id': 'm-zz', 'kcal': 1}])
            raise AssertionError('repas inconnu accepté')
        except SystemExit:
            assert not (e / ESTIMATES_FILE).exists(), 'rien écrit si une ligne est fausse'
        res = add_all([d, e], [{'meal_id': 'm-u1', 'kcal': 400}, {'meal_id': 'm-t2', 'kcal': 150}])
        assert [(f, n) for f, n, _ in res] == [(d, 1), (e, 1)], res
        assert pending_all([d, e])['todo'] == [], 'les deux fichiers sont à jour'
    print('selftest OK')


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('cmd', choices=['where', 'pending', 'add', 'report', 'selftest'])
    ap.add_argument('file', nargs='?')
    ap.add_argument('--dir')
    ap.add_argument('--redo', action='store_true', help='pending: list meals already estimated too')
    a = ap.parse_args()
    if a.cmd == 'selftest':
        return selftest()
    folders = find_dirs(a.dir)
    if a.cmd == 'where':
        for f in folders:
            print(f'{f}  ({who(f)})')
    elif a.cmd == 'pending':
        print(json.dumps(pending_all(folders, a.redo), indent=2, ensure_ascii=False))
    elif a.cmd == 'add':
        if not a.file:
            sys.exit('add FICHIER.json')
        rows = json.loads(Path(a.file).read_text(encoding='utf-8'))
        for f, n, kept in add_all(folders, rows if isinstance(rows, list) else rows['estimates']):
            print(f'{n} estimation(s) écrite(s) dans {f / ESTIMATES_FILE} ({kept} en attente de fusion par l’app)')
    elif a.cmd == 'report':
        print(json.dumps([report(f) for f in folders], indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
