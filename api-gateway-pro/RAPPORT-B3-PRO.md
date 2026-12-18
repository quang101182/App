# B3 · PRO 1.35.0 · 18/12/2026

Départ `1ddd8a7`. Exécution locale, Node v24.11.1 (`node -v`). Aucun déploiement.

## GET /admin/stt-cout

**TENUE** — Réponse admin HTTP 200, exemple anonymisé produit par `$env:EXEMPLE=1; node test/test_b3.mjs` depuis cette passerelle.

```json
{"ok":true,"version":1,"fuseau":"Europe/Paris","aujourdhui":"2026-12-18","tarifs":{"mai2":{"nom":"MAI-Transcribe-2","usdHeure":0.1},"mai2-openrouter":{"nom":"MAI-Transcribe-2 (OpenRouter)","usdHeure":0.1},"groq-turbo":{"nom":"Groq Whisper turbo","usdHeure":0.04,"minSec":10},"groq-v3":{"nom":"Groq Whisper large-v3","usdHeure":0.111,"minSec":10},"gemini":{"nom":"Gemini 3.5 Transcribe","usdMEntree":2,"usdMSortie":12,"jetonsParSec":25},"openai":{"nom":"OpenAI Whisper","usdHeure":0.36},"openai-mini":{"nom":"OpenAI 4o-mini-transcribe","usdHeure":0.18},"openrouter":{"nom":"OpenRouter (autre modèle)"}},"apps":{"swp":{"depuis":null,"jours":{"2026-12-18":{"mai2":{"s":5,"u":0.00013889,"n":1}}},"producteur":"swp","details":{"2026-12-18":{"producteur":"swp","couverture":{"depuis":"2026-12-18","facturables":1,"chiffres":1,"sans_prix":0,"etat":"complete"},"u":0.00013889,"source_prix":{"bareme":{"s":5,"u":0.00013889,"n":1}},"duree":{"mesuree":{"s":5,"u":0.00013889,"n":1}},"modele_inconnu":0,"sans_texte":0}}}}}
```

- `apps[app].depuis` reste la date historique ou null. `jours[date][moteur]` conserve s (secondes), u (USD), n (appels), nm optionnel (sans durée), est optionnel (reconstitution). Les dates sont civiles à Paris.
- `details[date]` donne le producteur swp, u et couverture. Si rapprochable, source_prix (fournisseur, bareme, aucun) et duree (mesuree, wav, absente) ventilent séparément s, u, n. Ne pas les additionner. Catégorie historique si provenance ancienne inconnue. modele_inconnu et sans_texte sont des nombres.
- couverture.depuis indique le 1er jour santé observé et mémorisé par producteur et app. facturables compte les succès et indéterminés avec moteur et statut initial 200 dans le périmètre. chiffres compte les coûts hors source aucun, sans_prix les autres. complete exige égalité stricte et 0 sans prix (refus seuls à 0 USD). partielle donne le montant connu ou null. sans_donnees indique un jour vide, u null. Sans début connu ni coût, details reste vide.
- non_couverte conserve les montants positifs, 3 effectifs null, sans ventilation. Cas antérieurs au début, excès de chiffrés, historique figé sans détail, reconstitution, fenêtre santé dépassée ou journal inaccessible. Dans ce dernier cas sante_indisponible vaut true et aucune clôture nouvelle. Les cj définitifs restent consultables.
- `ce:<app>:<jour>:swp:<UUID>` vit 40 jours, santé 35 jours, cj 800 jours. Clôture définitive après 2 h de marge. Le rapprochement par nombres ne détecte ni pertes simultanées ni erreurs qui se compensent. Une clôture tardive peut perdre la couverture. Charge réelle et rendu de l’écran **NON VÉRIFIÉ**.

L’app swp couvre MAI (millisecondes du moteur) et Groq (durée déclarée ou WAV). AssemblyAI reste hors comptage, sans ajout de coût (src/index.js:562,2288). Aucun cron, clôture à la lecture.

**TENUE** — Facturation, commande comparative ci-dessous. Sur 1 succès par moteur en plan try, le banc compare la séquence complète hors écritures ce et sante, valeurs et options comprises. Usage 1, compteurs pv et pm à 5 s, secondes MAI du jour à `5.0`. Groq garde essai, coût, volume puis heures (src/index.js:547–560).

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

**TENUE** — 0 lecture KV ajoutée, waitUntil inclus. MAI puis Groq, 24 → 24 et 21 → 21. Réponses identiques et 32 et 27 opérations KV identiques hors put ce et sante. Comparaison avec les sources copiées avant modification. Reproduction depuis cette passerelle dans un dossier avant neuf.

```powershell
git archive -o avant.zip 1ddd8a7 src
python -c "import zipfile;zipfile.ZipFile('avant.zip').extractall('avant')"
node test/test_b3.mjs ../avant/src/index.js
```

**TENUE** — Mutations temporaires séparées, `node test/test_b3.mjs` sort 1 puis 0 après restauration. Lignes en échec dans le banc entre parenthèses. abandon des réponses sans texte dans coutStt (102), suppression de ajouterEssai dans compterGroq (76).

**TENUE** — Même bilan des bancs Node existants avant et après, 13/13. Commande depuis la passerelle, avec fetch bloqué par défaut, puis remplacé par les simulations des bancs.

```powershell
$env:TEMP=$env:TMP=$PWD.Path
Get-ChildItem test -Filter test_*.mjs | Where-Object Name -ne 'test_b3.mjs' | ForEach-Object { node --import "data:text/javascript,globalThis.fetch=async()=>{throw%20Error('offline')}" $_.FullName; "$($_.Name) $LASTEXITCODE" }
```



**TENUE** — À la racine de la copie de travail, `node moteur-transcription-MAI/test_stt_cout.mjs` passe de 24/25 à 25/25. `Get-FileHash src/stt_cout.js` dans les 4 passerelles donne 7D06AD510D7778DBC42E6002D2DD6CB8086C846D9A5F65068F07D8650E1B6890.

Temps commun aux 3 passerelles jusqu’à la génération des rapports, `Get-Date -Format o` puis `datetime.now()` le 18/12/2026 de 18:12:22 à 18:21:51 Paris, soit 9 min 29 s.
