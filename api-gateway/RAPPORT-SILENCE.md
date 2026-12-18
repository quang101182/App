# Couverture santé après 2 h de silence

Branche locale `sante-silence`. Node v24.11.1 (`node -v`). Aucun déploiement.

| Passerelle | /health | Bancs Node avant | Après | Commande ciblée depuis la passerelle |
|---|---|---:|---:|---|
| DictoKey | 1.24.0 | 24/24 | 24/24 | `node test_b1b2.mjs` |
| PC | 0.20.0 | 8/9 | 8/9 | `node test_b1b2.mjs` |
| Pro | 1.36.0 | 14/14 | 14/14 | `node test/test_b1b2.mjs` |
| Principale | 1.81 | 5/5 | 6/6 | `node test/test_silence.mjs` et `node test/test_b1.mjs` |

- **TENUE** — Les commandes ciblées sortent à 0 et vérifient les 4 versions. DictoKey et PC passent 9 cas chacun, Pro 7. Avec 5 s enregistrées et 180 min de calme, les compteurs de 5, 6 et 4 s donnent respectivement couverture et qualité `observee/observee`, `inconnue/degradee` et `observee/degradee`. À 30 et 120 min, 6 s donnent `observee/degradee`. À 30 et 180 min, un compteur de secondes null donne `inconnue/degradee`. Sur DictoKey et PC, 2 appels pour 1 événement donnent `inconnue/degradee` à 180 min et `observee/degradee` à 30 min.
- **TENUE** — Principale, 9 cas et 0 lecture de valeur KV. Après 180 min, coût à −1 ou +5 min accepté, +6 min détecté, y compris en page 2. À 30 ou 120 min, 0 liste de coûts. Une clé sans `at` rend la couverture inconnue pour le jour de Paris concerné, sans effet le lendemain. Les 2 formats sont écrits par `compterCout` (UUID et temps base 36 avec suffixe). `node test/test_b3.mjs` sort à 0 avec le champ supplémentaire `at` en ms.
- **TENUE** — Sabotage sur les 4 passerelles. Remplacement temporaire du seul `src/stt_sante.js` par `git show HEAD:./src/stt_sante.js` avant commit, puis commandes ciblées (principale, banc silence). 4 sorties 1 à 180 min, résultat `inconnue` au lieu de `observee` avec 5 s expliquées ou un coût à −1 min. Restauration des fichiers sauvegardés, 4 sorties 0.
- **NON TENUE** — Toutes les suites vertes. 51/52 avant, 52/53 après. Seul `node test_securite.mjs` sur PC sort à 1 avant et après. Le banc appelle l’ancien webhook LemonSqueezy aux lignes 76–78. Rejeu avec `console.log(r.status)` avant le rejet, HTTP 404. Le routeur traite Polar (`src/index.js:702`). Banc hors périmètre laissé intact.
- **TENUE** — DictoKey, `bash -o igncr test_rtdn_e2e.sh`, 24/24 avant et après sur le Worker local servi par un adaptateur HTTP Node sur le port 8789 avec KV en mémoire.
- **NON TENUE** — 2 bancs PC de production exclus du rejeu local. `test_e2e.py` accède au KV distant et `test_proxy_e2e.py` appelle la passerelle déployée. Ils ne testeraient pas cette copie.

Rejeu Node depuis chaque passerelle, avec les 3 dépôts voisins et les historiques Git disponibles.

```powershell
$env:TMP=$env:TEMP=$PWD.Path
$dossier = if (Test-Path test) { 'test' } else { '.' }
Get-ChildItem $dossier -Filter test_*.mjs | ForEach-Object {
  node --import "data:text/javascript,globalThis.fetch=async()=>{throw%20Error('offline')}" $_.FullName
  "$($_.Name) $LASTEXITCODE"
}
```

Temps mesuré par `Get-Date -Format o` le 18/12/2026 de 23 h 54 min 59 s à 23 h 58 min 47 s (Paris), soit 3 min 48 s avant contrôle final du rapport.
