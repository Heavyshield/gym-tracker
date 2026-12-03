# Gym Tracker

Suivi sportif personnel jusqu’au 21 juin 2027 : course, muscu (maison et salle), mobilité, poids et repas.
Site statique (HTML + JS), sans build, pensé pour le téléphone : une saisie = moins de 30 s.

> Outil de suivi, pas un avis médical.

Le dépôt ne contient que des **données d’exemple fictives**. Vos vraies données vivent dans **un seul fichier,
`gym-tracker.json`, sur votre Google Drive**.

## Utiliser en local
```
python -m http.server 8771
```
puis http://localhost:8771/ (l’app) et http://localhost:8771/tests/ (les tests).

## Publier sur GitHub Pages
Dépôt : https://github.com/Heavyshield/gym-tracker (public : il ne contient que des données fictives).
1. Pousser sur `main`. 2. Settings → Pages → « Deploy from a branch », `main`, `/ (root)`.
3. Adresse : https://heavyshield.github.io/gym-tracker/ — l’ajouter à l’écran d’accueil du téléphone.

## Premier démarrage
1. Mettre `private/gym-tracker.json` (votre point de départ, jamais publié) dans un dossier Drive « Gym Tracker ».
2. Téléphone : site → **Données** → **Ouvrir** → Drive → `gym-tracker.json`.
3. Après des saisies : **Données → Enregistrer** → « Enregistrer dans Drive » → remplacer l’ancien fichier.
   Le téléphone garde une copie de travail : rien n’est perdu si vous fermez la page sans enregistrer.

## Google Drive (bouton « Données »)
- **Enregistrer sur Drive** : remplace `gym-tracker.json` sur place (Drive garde les anciennes versions).
  Google demande la connexion la première fois, puis environ une fois par heure.
- **Ouvrir depuis Drive** : prend la copie la plus récente et propose de mettre les autres à la corbeille.
- Si le fichier a été modifié ailleurs (autre appareil) depuis l’ouverture, le site demande avant d’écraser.
- La fenêtre Google affiche le nom du projet Google Cloud (créé pour Wealth Board) : c’est normal.
- Sans connexion : « Sans connexion Google » → partager / télécharger, ou ouvrir un fichier.

## Jours de test (toutes les 4 semaines)
Rappel 3 jours avant. **Saisir le test** : 5 km chrono, pompes max, poids, tour de taille. Le test de force
(squat…) se fait dans une séance Muscu : cochez « Jour de test » à la fin. Au premier test, le site propose
chaque objectif « à fixer » (taille −10 cm, 5 km à 85 % du temps, pompes ×2, squat ×1,25) : vous validez ou
corrigez. Le tableau « Jours de test » (Progrès) montre ✓ / ✗ par rapport à la ligne de rythme ce jour-là.

## Saisir
- **Course** : distance et durée lues dans Strava (`10215` = 1:02:15, pas besoin des deux-points), effort 1-10.
- **Muscu** : une séance = des séries. La charge et les reps reprennent la dernière série de l’exercice ;
  `+ Série` pour répéter, `−`/`+` pour ajuster. La séance en cours reste sur le téléphone jusqu’à « Terminer ».
- **Repas** : favoris en un appui (écran d’accueil), nouveau repas (nom, kcal, protéines), ou **📷 Photo repas** :
  photo → Enregistrer, c’est tout (un mot et la portion si vous voulez). Sans calories, le repas est « à estimer ».
  Repas, collation, boisson : même chose.
- **Repas pesé** : photo + calories calculées avec la balance + « Pesé ». Claude l’estime sans voir vos calories :
  c’est ce qui mesure sa précision (Données → Repas en photo, objectif ≤ 20 % d’écart sur 5 repas).
- **Pesée** : le matin, à jeun. Tour de taille au nombril.
- **Jours de test** (toutes les 4 semaines, date de départ dans le fichier) : 5 km chrono, reps max, poids, tour de taille.

## Calories
Départ : la valeur réglée dans le fichier (calories et protéines). Après 3 semaines de saisie et de pesées, la cible devient **adaptative** :
votre maintenance réelle est mesurée à partir de ce que vous mangez et de l’évolution de votre poids.

## Photos de repas → calories (sur le PC)
1. Accueil : **☁ Envoyer** (bandeau « 📷 N photos pour Claude ») : les photos partent dans `gym-tracker-photos/AAAA-MM/`,
   à côté de `gym-tracker.json` sur Drive.
2. PC (Google Drive pour ordinateur) : `/calorie` dans Claude Code, dans ce dossier. Claude chiffre chaque photo
   (plat, kcal, fourchette, protéines) dans `gym-tracker-estimations.json`.
3. Accueil : **☁ Récupérer** (bandeau « N repas en attente de Claude ») : les repas reçoivent leurs valeurs (≈).

Un jour qui a encore un repas à estimer n’entre pas dans les moyennes (maintenance, bilan). Les photos estimées
partent à la corbeille de Drive après 31 jours (récupérables 30 jours) ; une photo pas encore estimée n’est jamais
supprimée.

## Une deuxième personne (même PC)
1. Sur son appareil : Données → **Commencer mon propre fichier** (prénom, sexe, taille ; objectifs « à fixer » au
   premier jour de test), puis **Enregistrer sur Drive** avec SON compte Google.
2. Sur le PC : Google Drive pour ordinateur → Paramètres → **Ajouter un compte** (son Drive a sa propre lettre).
3. Un seul `/calorie` chiffre les photos des deux fichiers ; chaque estimation va à côté du bon fichier.

Si l’écran de consentement OAuth du client Google est en mode « Test », ajoutez son adresse Gmail aux utilisateurs
test. Les données d’exemple ne sont jamais enregistrées.

## Vérifier les calculs
`python tests/compute_expected.py` (implémentation indépendante en Python) puis `/tests/` dans le navigateur.
Exemples publiés reproduits : Epley 100 kg × 5 = 116,7 kg ; Riegel 5 km en 25:00 → 10 km en 52:07.

## Protection des données
`.gitignore` exclut `.claude/` (sauf la méthode `/calorie`), `private/`, les exports (Strava, Garmin, CSV) et les photos. Un hook refuse tout
commit de données réelles : `git config core.hooksPath .githooks` (une fois par clone).
