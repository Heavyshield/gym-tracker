"""Writes data/gym-tracker.json: FAKE sample data (fictional person "Alex", sample_data: true), the only data
in the public repo. The user's real file lives on Google Drive / in the git-ignored private/ folder and is never
generated here. Run:  python tools/make_data.py
"""
import json
import random
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

EXERCISES = [
    # gym (barbell, heavy) -- Epley 1RM targets make sense here
    {"id": "squat-barre", "name": "Squat (barre)", "kind": "weighted", "place": "gym", "increment_kg": 2.5},
    {"id": "developpe-couche", "name": "Développé couché", "kind": "weighted", "place": "gym", "increment_kg": 2.5},
    {"id": "souleve-de-terre", "name": "Soulevé de terre", "kind": "weighted", "place": "gym", "increment_kg": 5},
    {"id": "developpe-militaire", "name": "Développé militaire", "kind": "weighted", "place": "both", "increment_kg": 2},
    {"id": "rowing-barre", "name": "Rowing barre", "kind": "weighted", "place": "both", "increment_kg": 2},
    {"id": "tractions", "name": "Tractions", "kind": "bodyweight", "place": "gym"},
    # home (max ~26 kg: progress with reps first, then load)
    {"id": "squat-gobelet", "name": "Squat gobelet (haltère)", "kind": "weighted", "place": "home", "increment_kg": 1},
    {"id": "fentes-bulgares", "name": "Fentes bulgares (haltères)", "kind": "weighted", "place": "home", "increment_kg": 1},
    {"id": "developpe-halteres", "name": "Développé couché haltères", "kind": "weighted", "place": "home", "increment_kg": 1},
    {"id": "rowing-haltere", "name": "Rowing haltère", "kind": "weighted", "place": "home", "increment_kg": 1},
    {"id": "souleve-roumain", "name": "Soulevé de terre roumain", "kind": "weighted", "place": "both", "increment_kg": 2},
    {"id": "hip-thrust", "name": "Hip thrust", "kind": "weighted", "place": "both", "increment_kg": 2},
    {"id": "pompes", "name": "Pompes", "kind": "bodyweight", "place": "both"},
    {"id": "dips-banc", "name": "Dips sur banc", "kind": "bodyweight", "place": "home"},
    {"id": "gainage", "name": "Gainage (secondes)", "kind": "timed", "place": "both"},
]

SETTINGS = {
    "easy_max_rpe": 4,
    "acwr_high": 1.3,
    "home_max_kg": 26,
    "benchmark": {"anchor": "2026-12-05", "every_days": 28},
    "nutrition": {"kcal_start": 2500, "protein_g": 160, "activity_factor": 1.55, "max_deficit_kcal": 750},
}


def base(sample, profile, targets):
    return {
        "format": "gym-tracker/1", "schema_version": 1, "revision": 1, "updated_at": "2026-11-28T17:00:00Z",
        "sample_data": sample, "profile": profile, "settings": json.loads(json.dumps(SETTINGS)), "targets": targets,
        "exercises": EXERCISES, "sessions": [], "body": [], "meals": [], "meal_templates": [], "changelog": [],
    }


def sample_file():
    """Fictional person 'Alex', 88 -> 80 kg, five weeks of logs ending 2026-11-28. Fixed seed: reproducible."""
    rnd = random.Random(42)
    f = base(True, {"sex": "m", "height_cm": 178, "start_date": "2026-10-26", "goal_date": "2027-06-21"}, [
        {"id": "poids", "label": "Poids", "metric": "weight_kg", "unit": "kg", "direction": "down",
         "start": {"date": "2026-10-26", "value": 88}, "target": {"date": "2027-06-21", "value": 80}, "tolerance": 0.5},
        {"id": "taille", "label": "Tour de taille", "metric": "waist_cm", "unit": "cm", "direction": "down",
         "start": {"date": "2026-10-26", "value": 98}, "target": {"date": "2027-06-21", "value": 90}, "tolerance": 1},
        {"id": "5km", "label": "5 km", "metric": "run_5k_s", "unit": "s", "direction": "down",
         "start": {"date": "2026-10-26", "value": 1860}, "target": {"date": "2027-06-21", "value": 1560}, "tolerance": 15},
        {"id": "squat", "label": "Squat 1RM estimé", "metric": "e1rm:squat-barre", "unit": "kg", "direction": "up",
         "start": {"date": "2026-10-26", "value": 80}, "target": {"date": "2027-06-21", "value": 110}, "tolerance": 2},
        {"id": "pompes", "label": "Pompes max", "metric": "reps:pompes", "unit": "reps", "direction": "up",
         "start": {"date": "2026-10-26", "value": 18}, "target": {"date": "2027-06-21", "value": 40}},
    ])
    f["settings"]["benchmark"]["anchor"] = "2026-10-31"
    f["meal_templates"] = [
        {"id": "t-porridge", "label": "Porridge whey banane", "kcal": 520, "protein_g": 38},
        {"id": "t-poulet-riz", "label": "Poulet riz légumes", "kcal": 650, "protein_g": 48},
        {"id": "t-skyr", "label": "Skyr + fruits rouges", "kcal": 210, "protein_g": 22},
        {"id": "t-omelette", "label": "Omelette 3 œufs + pain", "kcal": 480, "protein_g": 30},
        {"id": "t-pates-thon", "label": "Pâtes thon tomate", "kcal": 700, "protein_g": 42},
    ]
    start = date(2026, 10, 26)
    counter = {"s": 0, "b": 0, "m": 0}

    def new_id(p):
        counter[p] += 1
        return f"{p}-sample-{counter[p]:03d}"

    for i in range(34):
        d = start + timedelta(days=i)
        iso, wd = d.isoformat(), d.weekday()
        kg = round(88 - 0.04 * i + rnd.uniform(-0.4, 0.4), 1)
        if rnd.random() < 0.85:
            b = {"id": new_id("b"), "date": iso, "weight_kg": kg, "log_ms": rnd.randint(6000, 14000)}
            if wd == 5 and i in (5, 33):
                b["waist_cm"], b["benchmark"] = (98.0 if i == 5 else 96.5), True
            f["body"].append(b)
        if wd in (0, 3):  # easy runs
            km = round(rnd.uniform(5.5, 7.5), 2)
            sec = round(km * rnd.uniform(400, 420))
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "run", "minutes": round(sec / 60, 1), "rpe": 3,
                                  "run": {"km": km, "seconds": sec}, "log_ms": rnd.randint(12000, 22000)})
        if wd == 5 and i in (5, 33):  # benchmark 5 km
            sec = 1860 if i == 5 else 1795
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "run", "minutes": round(sec / 60, 1), "rpe": 9,
                                  "benchmark": True, "run": {"km": 5.0, "seconds": sec}, "log_ms": 15000})
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "strength", "minutes": 15, "rpe": 8, "benchmark": True,
                                  "sets": [{"exercise": "pompes", "reps": 18 if i == 5 else 23, "load": 0, "log_ms": 5000}], "log_ms": 9000})
        elif wd == 5:  # tempo
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "run", "minutes": 35, "rpe": 6,
                                  "run": {"km": 5.6, "seconds": 2100}, "log_ms": 14000})
        if wd in (1, 4):  # gym: squat / bench / row
            w = i // 7
            sets = [{"exercise": "squat-barre", "reps": 5, "load": 70 + 2.5 * w, "log_ms": rnd.randint(3000, 9000)} for _ in range(3)]
            sets += [{"exercise": "developpe-couche", "reps": 6, "load": 55 + 1.25 * w, "log_ms": rnd.randint(3000, 9000)} for _ in range(3)]
            sets += [{"exercise": "pompes", "reps": 15 + w, "load": 0, "log_ms": 4000}]
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "strength", "minutes": 55, "rpe": 7, "sets": sets,
                                  "log_ms": rnd.randint(8000, 15000)})
        if wd == 2:  # home
            sets = [{"exercise": "squat-gobelet", "reps": 12, "load": 20, "log_ms": 5000} for _ in range(3)]
            sets += [{"exercise": "rowing-haltere", "reps": 10, "load": 20, "log_ms": 5000} for _ in range(3)]
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "strength", "minutes": 35, "rpe": 6, "sets": sets, "log_ms": 9000})
        if wd == 6:
            f["sessions"].append({"id": new_id("s"), "date": iso, "kind": "mobility", "minutes": 20, "rpe": 2, "log_ms": 6000})
        if rnd.random() < 0.9:  # food log
            for t in rnd.sample(f["meal_templates"], 3) + [f["meal_templates"][2]]:
                f["meals"].append({"id": new_id("m"), "date": iso, "label": t["label"], "kcal": t["kcal"],
                                   "protein_g": t["protein_g"], "template": t["id"], "log_ms": rnd.randint(1500, 6000)})
    return f


def main():
    out = ROOT / "data" / "gym-tracker.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(sample_file(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("wrote", out.relative_to(ROOT))


if __name__ == "__main__":
    main()
