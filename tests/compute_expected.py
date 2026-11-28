"""Independent reference implementation of src/metrics.js -> tests/expected.json.

Written separately from the JS (plain loops, datetime dates, Decimal where rounding matters) so the
browser tests compare two implementations, not one with itself. Run:  python tests/compute_expected.py
"""
import json
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

HERE = Path(__file__).parent
D = date.fromisoformat


def epley(load, reps):
    return load if reps == 1 else load * (1 + reps / 30)


def riegel(t1, d1, d2, k=1.06):
    return t1 * (d2 / d1) ** k


def acwr(sessions, end, coupled=True):
    end = D(end)
    loads = {}
    for s in sessions:
        loads[D(s["date"])] = loads.get(D(s["date"]), 0) + s["minutes"] * s["rpe"]
    if min(loads) > end - timedelta(days=27):
        return None
    window = lambda a, b: sum(v for d, v in loads.items() if end - timedelta(days=a) <= d <= end - timedelta(days=b))
    acute = window(6, 0)
    chronic = window(27, 0) / 4 if coupled else window(27, 7) / 3
    return {"acute": acute, "chronic": chronic, "ratio": acute / chronic}


def tdee(intakes, weights, start, end):
    a, b = D(start), D(end)
    kcal = {}
    for i in intakes:
        d = D(i["date"])
        if a <= d <= b:
            kcal[d] = kcal.get(d, 0) + i["kcal"]
    pts = [((D(w["date"]) - a).days, w["kg"]) for w in weights if a <= D(w["date"]) <= b]
    n = len(pts)
    mx = sum(x for x, _ in pts) / n
    my = sum(y for _, y in pts) / n
    slope = sum((x - mx) * (y - my) for x, y in pts) / sum((x - mx) ** 2 for x, _ in pts)
    mean = sum(kcal.values()) / len(kcal)
    return {"tdee": mean - slope * 7700, "meanIntake": mean, "slopeKgPerWeek": slope * 7, "loggedDays": len(kcal)}


def tdee_fixture():
    """21 days from 2027-01-04: intake 2100 kcal except 3 unlogged days; weight drifts -0.07 kg/day
    with a fixed +-0.4 kg day-to-day noise pattern (water, salt), as a real scale would show."""
    start = D("2027-01-04")
    noise = [0.3, -0.2, 0.4, -0.4, 0.1, 0.0, -0.3]
    intakes, weights = [], []
    for i in range(21):
        day = (start + timedelta(days=i)).isoformat()
        if i not in (5, 12, 19):
            intakes.append({"date": day, "kcal": 2100 + (150 if i % 7 == 6 else 0)})
        weights.append({"date": day, "kg": round(100.0 - 0.07 * i + noise[i % 7], 1)})
    return {"from": "2027-01-04", "to": "2027-01-24", "intakes": intakes, "weights": weights}


def r(x, places="0.0001"):
    return float(Decimal(str(x)).quantize(Decimal(places), rounding=ROUND_HALF_UP))


def main():
    fx = json.loads((HERE / "fixtures" / "acwr-6-weeks.json").read_text(encoding="utf-8"))
    acwr_out = []
    for c in fx["hand_checked"]:
        res = acwr(fx["sessions"], c["end"], c.get("coupled", True))
        if res is None:
            assert c["ratio"] is None, c
        else:
            # The Python result must agree with the hand check before it becomes a reference.
            assert res["acute"] == c["acute"] and res["chronic"] == c["chronic"] and abs(res["ratio"] - c["ratio"]) < 1e-12, (c, res)
        acwr_out.append({"end": c["end"], "coupled": c.get("coupled", True), **({k: res[k] for k in res} if res else {"ratio": None})})

    tf = tdee_fixture()
    (HERE / "fixtures" / "tdee-3-weeks.json").write_text(json.dumps(tf, indent=2) + "\n", encoding="utf-8")
    t = tdee(tf["intakes"], tf["weights"], tf["from"], tf["to"])

    expected = {
        "generated_by": "tests/compute_expected.py",
        "epley": [{"load": l, "reps": n, "e1rm": r(epley(l, n))} for l, n in [(100, 5), (60, 8), (20, 10), (80, 1)]],
        "riegel": [{"t1": 1500, "d1": 5, "d2": 10, "t2": r(riegel(1500, 5, 10))},
                   {"t1": 3127.4, "d1": 10, "d2": 21.0975, "t2": r(riegel(3127.4, 10, 21.0975))}],
        "acwr": acwr_out,
        "tdee": {k: r(v) for k, v in t.items()},
    }
    (HERE / "expected.json").write_text(json.dumps(expected, indent=2) + "\n", encoding="utf-8")
    print("Epley 100x5 =", r(epley(100, 5), "0.1"), "kg")
    s = round(riegel(1500, 5, 10))
    print(f"Riegel 25:00 5 km -> 10 km = {s // 60}:{s % 60:02d}")
    print("ACWR end of week 6 =", r(acwr_out[4]["ratio"]), "| TDEE fixture =", r(t["tdee"], "1"), "kcal")
    print("OK -> tests/expected.json")


if __name__ == "__main__":
    main()
