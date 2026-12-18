# B3 · PRINCIPALE 1.80 · 18/12/2026

Départ `1ddd8a7`. Exécution locale, Node v24.11.1 (`node -v`). Aucun déploiement.

## GET /admin/stt-cout

**TENUE** — Réponse admin HTTP 200, exemple anonymisé produit par `$env:EXEMPLE=1; node test/test_b3.mjs` depuis cette passerelle.

```json
{"ok":true,"version":1,"fuseau":"Europe/Paris","aujourdhui":"2026-12-18","tarifs":{"mai2":{"nom":"MAI-Transcribe-2","usdHeure":0.1},"mai2-openrouter":{"nom":"MAI-Transcribe-2 (OpenRouter)","usdHeure":0.1},"groq-turbo":{"nom":"Groq Whisper turbo","usdHeure":0.04,"minSec":10},"groq-v3":{"nom":"Groq Whisper large-v3","usdHeure":0.111,"minSec":10},"gemini":{"nom":"Gemini 3.5 Transcribe","usdMEntree":2,"usdMSortie":12,"jetonsParSec":25},"openai":{"nom":"OpenAI Whisper","usdHeure":0.36},"openai-mini":{"nom":"OpenAI 4o-mini-transcribe","usdHeure":0.18},"openrouter":{"nom":"OpenRouter (autre modèle)"}},"apps":{"soustitrage":{"depuis":null,"jours":{},"producteur":"principale","details":{}},"jarvis":{"depuis":null,"jours":{"2026-12-18":{"mai2":{"s":5,"u":0.00013889,"n":1}}},"producteur":"principale","details":{"2026-12-18":{"producteur":"principale","couverture":{"depuis":"2026-12-18","facturables":1,"chiffres":1,"sans_prix":0,"etat":"complete"},"u":0.00013889,"source_prix":{"bareme":{"s":5,"u":0.00013889,"n":1}},"duree":{"mesuree":{"s":5,"u":0.00013889,"n":1}},"modele_inconnu":0,"sans_texte":0}}},"autre":{"depuis":null,"jours":{},"producteur":"principale","details":{}}},"hors_couverture":["gemini"]}
```

- `apps[app].depuis` reste la date historique ou null. `jours[date][moteur]` conserve s (secondes), u (USD), n (appels), nm optionnel (sans durée), est optionnel (reconstitution). Les dates sont civiles à Paris.
- `details[date]` donne le producteur principale, u et couverture. Si rapprochable, source_prix (fournisseur, bareme, aucun) et duree (mesuree, wav, absente) ventilent séparément s, u, n. Ne pas les additionner. Catégorie historique si provenance ancienne inconnue. modele_inconnu et sans_texte sont des nombres.
- couverture.depuis indique le 1er jour santé observé et mémorisé par producteur et app. facturables compte les succès et indéterminés avec moteur et statut initial 200 dans le périmètre. chiffres compte les coûts hors source aucun, sans_prix les autres. complete exige égalité stricte et 0 sans prix (refus seuls à 0 USD). partielle donne le montant connu ou null. sans_donnees indique un jour vide, u null. Sans début connu ni coût, details reste vide.
- non_couverte conserve les montants positifs, 3 effectifs null, sans ventilation. Cas antérieurs au début, excès de chiffrés, historique figé sans détail, reconstitution, fenêtre santé dépassée ou journal inaccessible. Dans ce dernier cas sante_indisponible vaut true et aucune clôture nouvelle. Les cj définitifs restent consultables.
- `ce:<app>:<jour>:principale:<UUID>` vit 40 jours, santé 35 jours, cj 800 jours. Clôture définitive après 2 h de marge. Le rapprochement par nombres ne détecte ni pertes simultanées ni erreurs qui se compensent. Une clôture tardive peut perdre la couverture. Charge réelle et rendu de l’écran **NON VÉRIFIÉ**.

Producteur principale. Les 3 apps sont soustitrage, jarvis et autre. L’en-tête X-Stt-App reconnu prime. MAI utilise soustitrage par défaut. Les routes génériques utilisent ensuite l’origine reconnue, sinon autre. Une valeur par défaut ne prouve pas l’identité de l’app. Routes de src/index.js:968 et suivantes, MAI direct, Groq/OpenAI/OpenRouter avec X-Api-Path audio/transcriptions ou audio/translations, Gemini sur /interactions.

**TENUE** — `node test/test_b3.mjs` vérifie les 3 apps, OpenAI dans autre, MAI par défaut dans soustitrage, OpenRouter et Gemini dans jarvis. OpenRouter sans prix transmis applique le barème MAI si le modèle est reconnu et la durée disponible, sinon aucun. Groq et OpenAI acceptent aussi la durée du WAV.

|Cas Jarvis|Coût ajouté|Couverture|
|---|---|---|
|OpenRouter sans durée|0,02 USD fournisseur, absente|1/1|
|Gemini texte seul puis 200 sans usage|0 ce supplémentaire|1/1 après chaque appel|
|Gemini audio 100 jetons, 4 s|1 ce bareme mesuree, 0,0002 USD, cumul 0,0202|1/1|
|Gemini audio seul|0,0002 USD|0 facturable|
|Cron simulé puis J+41 sans ce ni santé|r et detail conservés à la clôture, detail identique à J+41|1/1|

`hors_couverture:["gemini"]` est à la racine. B1 ne distingue pas texte et audio. Le module compte tous les ce présentés. L’adaptateur bilanCouts (src/index.js:902) isole donc les ce Gemini pendant la pagination et remet leurs secondes, montants et nombres dans jours et cj, montant compris dans detail.u. Les ventilations et compteurs de rapprochement excluent Gemini. Une perte de son coût ne se détecte pas par B1. Les jours avec Gemini attendent la marge de 2 h avant écriture du cj. Le cron existant de 2 min consolide à 08 h UTC comme la référence (src/index.js:149), en plus des lectures.

## Bancs hors réseau

**TENUE** — `node test/test_b3.mjs`, sortie 0. Worker réel, fetch simulé, pagination KV de 1 clé.

|Cas|Résultat|
|---|---|
|MAI puis Groq, 5 s chacun sur bancs distincts|bareme, mesuree, 1/1, 0,00013889 puis 0,00011111 USD|
|200 sans texte, 5 s, chaque moteur|1 sans_texte et 1/1|
|MAI 200 illisible|aucun, absente, 1 sans prix, partielle|
|Groq WAV 2 s|wav, 0,00011111 USD|
|Refus de configuration, 400, 429, 503|0 ce par cas|
|Échec put ce, chaque moteur|statut, en-têtes et corps identiques, 0/1 partielle, u null|
|23 h 59 min 59,900 s puis +200 ms à chaque écriture de journal|même 18/12 Paris, chaque moteur|
|19/12 vide|sans_donnees et u null|

**TENUE** — 0 lecture KV ajoutée, waitUntil inclus. MAI puis Groq, 6 → 6 et 2 → 2. Réponses identiques et 9 et 3 opérations KV identiques hors put ce et sante. Comparaison avec les sources copiées avant modification. Reproduction depuis cette passerelle dans un dossier avant neuf.

```powershell
git archive -o avant.zip 1ddd8a7 src
python -c "import zipfile;zipfile.ZipFile('avant.zip').extractall('avant')"
node test/test_b3.mjs ../avant/src/index.js
```

**TENUE** — Mutations temporaires séparées, `node test/test_b3.mjs` sort 1 puis 0 après restauration. Lignes en échec dans le banc entre parenthèses. OpenRouter fournisseur classé bareme (168), Gemini inclus au dénominateur (176), coûts Gemini inclus au numérateur (186).

**TENUE** — Même bilan des bancs Node existants avant et après, 4/4. Commande depuis la passerelle, avec fetch bloqué par défaut, puis remplacé par les simulations des bancs.

```powershell
$env:TEMP=$env:TMP=$PWD.Path
Get-ChildItem test -Filter test_*.mjs | Where-Object Name -ne 'test_b3.mjs' | ForEach-Object { node --import "data:text/javascript,globalThis.fetch=async()=>{throw%20Error('offline')}" $_.FullName; "$($_.Name) $LASTEXITCODE" }
```



**TENUE** — À la racine de la copie de travail, `node moteur-transcription-MAI/test_stt_cout.mjs` passe de 24/25 à 25/25. `Get-FileHash src/stt_cout.js` dans les 4 passerelles donne 7D06AD510D7778DBC42E6002D2DD6CB8086C846D9A5F65068F07D8650E1B6890.

Temps commun aux 3 passerelles jusqu’à la génération des rapports, `Get-Date -Format o` puis `datetime.now()` le 18/12/2026 de 18:12:22 à 18:21:51 Paris, soit 9 min 29 s.
