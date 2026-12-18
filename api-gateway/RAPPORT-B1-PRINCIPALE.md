# Passerelle principale 1.79 · Santé des transcriptions

Branche locale `tdb-b1-principale`, départ `83b6476`, code et bancs `292e07c` et `65440a8`. Aucun déploiement. Node v24.11.1 (`node -v`), Worker réel, KV et fournisseurs simulés. Commandes dans `App/api-gateway`.

## Reproduction

```powershell
$env:TEMP=$PWD.Path
$env:TMP=$PWD.Path
Get-ChildItem test/*.mjs | ForEach-Object { node $_.FullName; "$($_.Name) $LASTEXITCODE" }
git archive -o ../../avant.zip 83b6476 -- src
python -c "import zipfile;zipfile.ZipFile('../../avant.zip').extractall('../../avant')"
$env:EXEMPLE=1
node test/test_b1.mjs ../../../avant/src/index.js
```

**TENUE** — Suite 0/3 avant, 4/4 après. Avant modification, les mutations des 3 bancs cache_cles, solde_watch et stt_moteur échouaient sur l’import de stt_cout.js. Seules leurs listes de copies changent. `git diff 83b6476 -- test/test_cache_cles.mjs test/test_solde_watch.mjs test/test_stt_moteur.mjs`.

## États observés

`node test/test_b1.mjs ../../../avant/src/index.js` sort à 0. Le banc compare statut, corps et en-têtes au départ. Chaque refus a un moteur nul, 0 tentative et 0 attribution comptée dans le GET. Chaque appel amont compte 1 tentative.

|Situation|Résultat|Preuve|
|---|---|---|
|Secret absent ou faux, 5 routes|401 authentification|TENUE|
|Débit atteint|429 limite_minute, catégories mai et mgs à 60, api à 20|TENUE|
|Clé absente, Azure comprise|503 configuration sur les 5 routes|TENUE|
|MAI 429, 503, 408, réseau|429 quotas_fournisseur, 503 et 408 echecs_techniques, réseau 502 technique|TENUE|
|MAI 200 avec Jarvis, 5 s|succes jarvis entete|TENUE|
|MAI 200 sans en-tête, 5 s|succes soustitrage defaut|TENUE|
|Groq audio avec origine reconnue|200 succes soustitrage origine pour transcriptions et translations|TENUE|
|OpenAI audio sans indication|200 succes autre defaut|TENUE|
|OpenRouter audio 429 et 503|quotas_fournisseur et echecs_techniques|TENUE|
|Gemini interactions 200|succes si outputs contient un élément de type text avec text non blanc, sinon indetermines|TENUE|
|200 sans texte exploitable ou JSON illisible|indetermines sur les 5 routes|TENUE|
|Groq chat, DeepL, fal, AssemblyAI, Claude, Deepgram, Gemini hors interactions, OpenAI et OpenRouter sans audio, Azure, GET MAI|0 événement, opérations KV identiques|TENUE|
|Refus hors périmètre|401 et 429 sur les POST, 0 événement|TENUE|
|Panne du put sante|1 témoin perte, réponse 200 identique sur MAI et Groq|TENUE|

**TENUE** — Sur MAI et Groq, le banc lit le corps avec le put suspendu et le premier bloc avant fermeture du flux, avant vidage des tâches. Une panne de liste du journal laisse la transcription identique. Le GET admin reste à 200 avec couverture inconnue, également après une perte suivie d’un succès. Les lectures historiques de débit, clés et configuration restent nécessaires.

**TENUE** — 2 succès MAI simultanés de 5 s donnent 2 événements dans 1 groupe, dont 1 entete et 1 defaut. 2 inscriptions du même événement en KV vide donnent 1 clé, TTL 3 024 000 s. Pagination à 1 clé. Le 29/03/2026 à Paris dure 23 h, du 28 à 23 h UTC au 29 à 22 h UTC. 2 succès hier, 1 aujourd’hui et 2 sur 30 min. Avec témoin d’activité, couverture observée à 7 200 s et inconnue 1 ms après. La perte cesse de compter à minuit UTC.

## Coût et compatibilité

**TENUE** — Même commande, 1 succès à froid par moteur, tâches waitUntil incluses, horloge et suffixe de coût fixés. Comparaison ordonnée du type, clé, valeur et options, métadonnées et TTL compris. Après retrait du seul put sante pour MAI et Groq audio, opérations strictement identiques. Secondes MAI jour et mois à 5.0, coûts sur 5 s pour les 2 moteurs. 0 lecture ajoutée sur la transcription.

|Cas|Lectures avant / après|Écritures avant / après|
|---|---:|---:|
|MAI|6 / 6|4 / 5|
|Groq audio|2 / 2|2 / 3|
|Groq chat|2 / 2|1 / 1|
|DeepL|2 / 2|1 / 1|
|AssemblyAI|2 / 2|1 / 1|
|POST bascule vers mai2, par sélecteur|9 / 9|3 / 3|

**TENUE** — Pour soustitrage et jarvis, GET historique identique une fois garde et sante retirés, garde identique à l’exemple. POST de bascule 200 identique au départ. Aucune reprise ajoutée.

**TENUE** — 7 mutations séparées, chaque fois `node test/test_b1.mjs` après sabotage puis restauration. Pilote local `python ../../mutations.py`.

|Mutation|Ligne du banc en échec|Sorties|
|---|---:|---|
|UUID neuf à chaque put|208|1 puis 0|
|Refus compté en tentative|163|1 puis 0|
|Retrait du try/catch de inscrire|266|1 puis 0|
|Paris remplacé par UTC|229|1 puis 0|
|Attendre le journal avant retour|279|1 puis 0|
|Journaliser le chat Groq|117|1 puis 0|
|Forcer entete|152|1 puis 0|

## Contrat GET /admin/stt-engine?app=jarvis

Exemple anonymisé de la commande avec EXEMPLE=1. Le sélecteur détermine les champs historiques. La santé englobe toutes les apps, même autre.

```json
{
  "ok": true,
  "app": "jarvis",
  "nom": "Jarvis (assistant vocal, PC + smartphone)",
  "engine": "groq",
  "label": "Groq Whisper",
  "configured": null,
  "par_defaut": true,
  "changed": null,
  "last_error": null,
  "errors_today": 0,
  "errors_yesterday": 0,
  "mai_secondes_jour": 0,
  "mai_secondes_mois": 0,
  "mai_prix_heure": 0.1,
  "moteurs": [
    {
      "id": "mai2",
      "label": "MAI-Transcribe-2"
    },
    {
      "id": "groq",
      "label": "Groq Whisper"
    }
  ],
  "garde": {
    "prise_en_charge": false,
    "reprise_possible": false,
    "portee": [],
    "raison": "aucun coupe-circuit de volume sur cette passerelle"
  },
  "sante": {
    "fuseau": "Europe/Paris",
    "fenetres": {
      "30min": {
        "debut": "2026-12-18T11:30:01.000Z",
        "fin": "2026-12-18T12:00:01.000Z"
      },
      "aujourdhui": {
        "debut": "2026-12-17T23:00:00.000Z",
        "fin": "2026-12-18T23:00:00.000Z"
      },
      "hier": {
        "debut": "2026-12-16T23:00:00.000Z",
        "fin": "2026-12-17T23:00:00.000Z"
      }
    },
    "couverture": {
      "depuis": "2026-12-18T12:00:00.000Z",
      "etat": "observee"
    },
    "groupes": [
      {
        "plateforme": "soustitrage",
        "moteur": "mai2",
        "30min": {
          "attribution": {
            "entete": 1,
            "origine": 0,
            "defaut": 1
          },
          "tentatives": 2,
          "succes": 2,
          "echecs_techniques": 0,
          "quotas_fournisseur": 0,
          "indetermines": 0,
          "refus_internes": {},
          "dernier_succes_at": "2026-12-18T12:00:00.000Z",
          "derniere_erreur": null
        },
        "aujourdhui": {
          "attribution": {
            "entete": 1,
            "origine": 0,
            "defaut": 1
          },
          "tentatives": 2,
          "succes": 2,
          "echecs_techniques": 0,
          "quotas_fournisseur": 0,
          "indetermines": 0,
          "refus_internes": {},
          "dernier_succes_at": "2026-12-18T12:00:00.000Z",
          "derniere_erreur": null
        },
        "hier": {
          "attribution": {
            "entete": 0,
            "origine": 0,
            "defaut": 0
          },
          "tentatives": 0,
          "succes": 0,
          "echecs_techniques": 0,
          "quotas_fournisseur": 0,
          "indetermines": 0,
          "refus_internes": {},
          "dernier_succes_at": null,
          "derniere_erreur": null
        }
      }
    ],
    "hors_perimetre": [
      "assemblyai",
      "deepgram",
      "audio_non_reconnu"
    ]
  }
}
```

Chaque intervalle vérifie `debut <= at < fin` (src/stt_sante.js, lireSante). Les dates sont en UTC, les jours civils à Paris. Groupes par plateforme et moteur sur hier et aujourd’hui. Dernière erreur nulle ou par exemple `{"at":"2026-12-18T12:00:00.000Z","origine":"mai2","statut_initial":429,"cause":"quota"}`. Origine interne ou moteur. Statut initial nul si exception réseau. Causes quota, http, reseau, reponse_inexploitable, passerelle ou motif de refus. Un 400 amont reste indéterminé. Réseau générique donne 500, réseau MAI 502.

## Écarts avec Pro et risques

- Aucun coupe-circuit de volume ici. Les 5 moteurs partagent le journal, selon le périmètre de routeStt et POST MAI. La lecture réutilise la promesse JSON de la copie des compteurs. MAI lit combinedPhrases[0].text, les 3 autres routes hors Gemini lisent text. Un format texte brut reste indéterminé. Les pannes et alertes MAI historiques gardent leurs propres critères.
- 1 clé `sante:<ISO>:<UUID>` par issue, valeur 1 et métadonnées sans texte ni audio pendant 35 jours. Chaque refus coûte aussi 1 put. Une panne totale peut perdre aussi le témoin `perte:`. La cohérence différée de KV peut masquer des événements récents.
- `depuis` indique le premier événement conservé ou null. Une perte du jour UTC ou une erreur de lecture rend la couverture inconnue. En l’absence de compteur de garde, le GET cherche après plus de 2 h de silence au moins 1 clé `ce:<app>:<jour Paris>:` pour les 3 apps (src/stt_cout.js, compterCout). Cet indice commun aux moteurs peut manquer en cas de refus, de panne ou de changement de jour. Sa présence suffit à rendre la couverture inconnue, même si le coût date du matin. Sans indice, observee ne certifie jamais 0 appel.
- Latence et exhaustivité en production NON VÉRIFIÉES. La lecture paginée du GET dépend du volume d’événements.

Temps mesuré le 18/12/2026 à Paris de 17:18:19 (`Get-Date -Format o`) à 17:23:35 (`datetime.now()`), soit 5 min 16 s avant contrôle du rapport.
