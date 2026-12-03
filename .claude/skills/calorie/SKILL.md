---
name: calorie
description: Estimate calories and protein from the meal, snack and drink photos taken in Gym Tracker (stored on Google Drive), and write gym-tracker-estimations.json for the app to merge. Use when the user types /calorie, or asks to estimate / process / "bake" meal photos, calories of photos, or "repas à estimer".
---

# /calorie: photos -> calories (method calorie/1)

The phone logs meals, snacks and drinks as photos (kcal empty = "à estimer") and uploads them on "Enregistrer sur
Drive". Your job: look at each photo, estimate it like a dietitian would, store the result with the tool. You never
edit gym-tracker.json (the phone may hold unsaved changes) and never copy a photo, a dish or a number into the repo
(public). Wording stays descriptive: estimates, not diet advice.

## Steps

1. `python tools/calorie.py pending` (from the project folder). It finds every Drive folder holding a real
   gym-tracker.json (Google Drive for desktop; one per person when several Google accounts are added, `dirs`)
   and prints `todo` (photos to estimate) and `waiting_upload` (photos still only on the phone: tell the user to
   tap "Enregistrer sur Drive" on that device). Empty `todo` -> say so and stop.
2. For each `todo` item, Read the `photo` path and estimate it (method below). `hint` is the word the user typed
   (e.g. "collation", "café"), `portion` their own size call (petite / normale / grande): use both.
   `kind: "reference"` = a meal the user weighed: its true kcal is hidden from you on purpose. Estimate it blind
   with exactly the same method. Do not open gym-tracker.json or the app data to look it up: that would void the
   accuracy check.
3. Write all estimates as a JSON list to a file in your scratchpad, then
   `python tools/calorie.py add <that file>` (one file for everybody: each estimate is routed to the file that holds
   its meal). One object per meal:
   `{"meal_id", "dish", "kcal", "kcal_low", "kcal_high", "protein_g", "items": [{"name", "grams", "kcal"}], "confidence": "haute|moyenne|basse", "note"}`
   (`dish` short French name, <= 40 chars, e.g. "Pâtes bolognaise + parmesan"). The tool refuses the whole batch
   on any error: fix and rerun.
4. `python tools/calorie.py report`, then answer in French, nothing else (no method talk, no plan recap):
   - a table: heure · plat · ≈ kcal (fourchette) · protéines, one row per photo; with several `dirs`, a first column
     "qui" (`who`: the profile name, else the folder) and rows grouped per person
   - one line of doubt only when a range is ±40 % or a photo was skipped (what would make it sharper, e.g.
     "une fourchette dans le cadre")
   - precision line only when there are weighed meals (n, median error, bias, "✓/✗ ≤ 20 %" once n >= 5)
   - `frequent_dishes` (>= 3 times): one line proposing it as a favourite with that kcal (the user decides)
   - last line, always: "Sur le téléphone : ☁ Récupérer (accueil)."
   Waiting uploads only: "N photo(s) encore sur le téléphone : ☁ Envoyer (accueil), puis relancez /calorie."

## Method calorie/1 (keep it identical every time: consistency matters more than perfection)

The adaptive calorie target compares logged intake with the scale: a constant bias is absorbed, a drifting one is
not. So apply the same steps every time; change the method only by bumping VERSION in tools/calorie.py.

1. **List every item** on the photo: main, sides, sauce, bread, drink, dessert, visible oil / butter / cheese.
2. **Grams per item** from size references in the photo: dinner plate ≈ 26-27 cm, dessert plate ≈ 20 cm, fork
   ≈ 19 cm, tablespoon ≈ 15 ml, glass ≈ 20-25 cl, mug ≈ 25-30 cl, can 33 cl, hand / fist when visible. Typical
   French portions when nothing helps: cooked pasta / rice 200-250 g a plate, a chicken breast 120-150 g, a
   steak 120-150 g, a baguette slice 30 g, an egg 50 g. `portion: grande` = about ×1.3 of what you see as
   standard, `petite` ≈ ×0.7, but trust the photo first.
3. **kcal and protein per 100 g** from standard French food composition values (ANSES CIQUAL table): cooked
   values for cooked food. Drinks per 100 ml (soda ~42, juice ~45, beer ~40, wine ~85, whole milk ~65,
   coffee / tea without sugar ~0-2, sugar cube +20).
4. **Hidden fat**: glossy / sautéed / fried / creamy sauce -> add oil or butter (1 tablespoon oil ≈ 90 kcal,
   10 g butter ≈ 75 kcal). Salad dressing visible -> 1-2 tablespoons.
5. **Sum** items -> `kcal` (round to 10), `protein_g` (round to 1).
   **Range** (`kcal_low`, `kcal_high`): ±15 % when every item and its size are clear, ±25 % for mixed dishes or
   hidden ingredients, ±40 % when the photo is unclear; say why in `note`. `confidence` follows the range.
6. Photo unusable (blurry, empty plate, not food): skip it and tell the user; never invent a value.
