# SubWhisper Pro 1.34.0 · Santé MAI et Groq et reprise du coupe-circuit

Branche locale `tdb-b1b2-pro`, départ `12277a4`. Code et bancs dans `8e3b4e0`, `d62622a`, `21ed998` et `2fde9d6`. Aucun déploiement. Mesures sous Node v24.11.1 (`node -v`), Worker réel, stockage et fournisseurs simulés. Commandes depuis `App/api-gateway-pro`.

## Résultats

**TENUE** — `node test/test_b1b2.mjs ../../../avant/src/index.js` sort à 0. Le tableau s’applique aux 2 moteurs sauf mention contraire. Les colonnes en secondes donnent le cumul journalisé puis le compteur de déclenchement. Les refus ont un moteur nul.

|Situation|Statut client et résultat|Tentatives|Journal / compteur (s)|Preuve|
|---|---|---:|---|---|
|Clé absente ou invalide|401 ou 403 authentification|0|0 / 0|TENUE|
|Clé StoryVoice reconnue sur une route STT interdite|404 authentification|0|0 / 0|TENUE|
|10 appels dans la minute|429 limite_minute|0|0 / 0|TENUE|
|Plan Pro à 54 000 s|402 plafond_mois|0|0 / 0|TENUE|
|Essai gratuit à 600 s|402 essai|0|0 / 0|TENUE|
|Usage mensuel à 50 transcriptions|429 plafond_mois|0|0 / 0|TENUE|
|Content-Length absent ou 40 000 000 octets|411 ou 413 taille|0|0 / 0|TENUE|
|Coupure active|503 coupe_circuit|0|0 / 0|TENUE|
|Clé fournisseur absente|503 configuration|0|0 / 0|TENUE|
|Quota amont|429 quotas_fournisseur|1|0 / 0|TENUE|
|HTTP amont 503 ou 408|503 ou 408 echecs_techniques|1|0 / 0|TENUE|
|Exception réseau|MAI 502, Groq rejet de promesse, echecs_techniques|1|0 / 0|TENUE|
|Texte exploitable et 5 s|200 succes|1|5 / 5|TENUE|
|Durée 0 ou absente sans WAV|200 succes, durees_nulles ou durees_absentes +1|1|0 / 0|TENUE|
|Groq avec WAV de 1 s, durée 0 ou absente|200 succes, écart −1 s|1|0 / 1|TENUE|
|Texte absent, blanc ou numérique avec 5 s|200 indetermines|1|0 / 5|TENUE|
|JSON illisible sans WAV|200 indetermines|1|0 / 0|TENUE|
|Échec du put sante|200 identique, 1 témoin perte, qualité dégradée|1 appel|0 / 5|TENUE|
|Lecture cc:coupe en panne|200 identique, lecture_degradee, qualité dégradée|1 appel|5 / 5|TENUE|
|AssemblyAI création et suivi, Gemini, traduction, Azure, DeepSeek, OpenAI, GCP TTS, GET MAI|0 événement|—|—|TENUE|

**TENUE** — Même commande. Les 2 moteurs rendent le statut et le corps du témoin en panne de put, de lecture de coupure et de liste admin. Pour chacun, le banc lit la réponse avec le put suspendu et reçoit le premier bloc avant fermeture du flux, avant vidage des tâches. La panne de liste ne concerne que le GET admin. Les statuts et corps des scénarios de `verifier` sont comparés au départ, y compris le rejet Groq.

**TENUE** — 2 succès simultanés, 2 événements, 10 s contre 5 s en forçant 2 lectures de la même base. Rejeu par `inscrire` sans clé supplémentaire. Pagination à 1 clé, TTL 3 024 000 s. Le 29/03/2026 Paris dure 23 h, du 28 à 23 h UTC au 29 à 22 h UTC. 2 succès hier, 1 aujourd’hui, 2 sur 30 min. Cumul UTC 2,5 s puis 0. Couverture observée à 7 200 s de silence et inconnue à 7 800 s avec activité.

**TENUE** — POST `/admin/stt-engine?reprendre=1` avec `{"coupure_id":"identifiant lu dans garde"}` obligatoire. Succès 200 `{"ok":true,"repris":true}`, base vérifiée à 72 001 s. Sans coupure, sans corps, JSON vide ou illisible, répétition, ancien identifiant ou remplacement entre GET et POST, 409 et 0 put ou suppression. Coupure historique stable sur 2 GET puis reprise 200 même avec app inconnue. Bascule sans reprendre de groq vers mai2 identique au départ, statut 200 et JSON complet.

## Mesure et reproduction

**TENUE** — 1 succès à froid de 5 s par moteur, plan try pour exercer aussi le plafond à vie, tâches waitUntil incluses. Comparaison ordonnée des lectures et des puts historiques, clés, valeurs, métadonnées et TTL, horloge et suffixe de coût fixés. Usage, coût, volume, heures et essai identiques, ainsi que les secondes MAI jour et mois. Aucun compteur stt:sec pour Groq. 0 lecture ajoutée sur le chemin de réponse et +1 écriture de journal.

|Moteur|Lectures avant / après|Écritures avant / après|
|---|---:|---:|
|Groq|21 / 21|7 / 8|
|MAI|24 / 24|9 / 10|

```powershell
git archive -o ../../avant.zip 12277a4 -- src
python -c "import zipfile;zipfile.ZipFile('../../avant.zip').extractall('../../avant')"
$env:EXEMPLE=1
node test/test_b1b2.mjs ../../../avant/src/index.js
```

**TENUE** — 12/12 bancs existants avant, 13/13 après. Le préchargement local de contrôle bloque fetch externe et masque les sous-processus git. Mise à jour de la version attendue dans test_pack_try et des copies de modules dans test_quota_reussite et test_stt_moteur, cible de mutation MAI ajustée dans ce dernier.

```powershell
$env:TEMP=$PWD.Path
$env:TMP=$PWD.Path
Get-ChildItem test/*.mjs | ForEach-Object { node --import ../../offline.mjs $_.FullName; "$($_.Name) $LASTEXITCODE" }
node ../../dictokey/gateway/test_stt_garde.mjs
Get-FileHash src/stt_garde.js,../../dictokey*/gateway/src/stt_garde.js
```

**TENUE** — Garde commune de 27 OK et 1 échec à 28 OK et 0 échec. SHA-256 des 3 copies sur disque `B23E55BEEACC2A7F28AA36CB79C722D749138C8961F94FD1768ABAE542699358`.

**TENUE** — 7 mutations isolées, `node test/test_b1b2.mjs` après chaque modification et chaque restauration. Pilote local `python ../../mutations.py`.

|Mutation|Échec dans test_b1b2.mjs|Sorties|
|---|---|---|
|UUID neuf à chaque put|152 rejeu|1 puis 0|
|Refus compté comme tentative|194 authentification|1 puis 0|
|Suppression du try/catch de inscrire|272 témoin absent|1 puis 0|
|Présence de coupure seule suffisante|307 conflit ancien|1 puis 0|
|UTC au lieu de Paris|284 borne de mars|1 puis 0|
|Attendre journaliser avant de rendre la réponse|363 attente du put|1 puis 0|
|Inclusion de la route AssemblyAI|216 événement interdit|1 puis 0|

## Contrat GET /admin/stt-engine

Exemple anonymisé de la commande avec EXEMPLE=1. App absente ou vide donne swp, app inconnue donne 400.

```json
{
  "ok": true,
  "app": "swp",
  "nom": "SubWhisper Pro",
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
    "portee": [
      "swp"
    ],
    "jour_utc": "2026-12-18",
    "coupe": null,
    "heuresDuJour": 0,
    "seuilHeures": 20,
    "compteur_s": 5,
    "base_s": 0,
    "retenu_s": 5,
    "seuil_s": 72000,
    "coupure_id": null,
    "reprise_possible": false,
    "cumul_s": 5,
    "ecart_s": 0,
    "durees_absentes": 0,
    "durees_nulles": 0,
    "qualite_collecte": "observee"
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
        "plateforme": "swp",
        "moteur": "groq",
        "30min": {
          "tentatives": 1,
          "succes": 1,
          "echecs_techniques": 0,
          "quotas_fournisseur": 0,
          "indetermines": 0,
          "refus_internes": {},
          "dernier_succes_at": "2026-12-18T12:00:00.000Z",
          "derniere_erreur": null
        },
        "aujourdhui": {
          "tentatives": 1,
          "succes": 1,
          "echecs_techniques": 0,
          "quotas_fournisseur": 0,
          "indetermines": 0,
          "refus_internes": {},
          "dernier_succes_at": "2026-12-18T12:00:00.000Z",
          "derniere_erreur": null
        },
        "hier": {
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
      "assemblyai"
    ]
  }
}
```

Bornes ISO UTC, début inclus, fin exclue. Groupes observés sur hier et aujourd’hui à Paris. Origine interne ou moteur exécuté. Dernière erreur nulle ou par exemple `{"at":"2026-12-18T12:00:00.000Z","origine":"mai2","statut_initial":429,"cause":"quota"}`. Statut initial nul sans réponse amont. Causes quota, http, reseau, reponse_inexploitable, passerelle ou motif du tableau. Les autres erreurs HTTP comme 400 sont indéterminées. Les compteurs historiques de panne MAI restent distincts.

## Écarts et risques

- Pro suit POST /api/mai et /api/groq hors prévol. AssemblyAI accepte des créations asynchrones hors garde de volume. Le journal partage la promesse JSON de chaque copie des compteurs. Seul Groq utilise le WAV en secours ici. Le cumul UTC additionne les durées numériques des succès avant repli et arrondi. `ecart_s = cumul_s - compteur_s`. Le compteur historique déclenche seul à `compteur_s - base_s >= seuil_s`.
- Au GET, `cc:jour:<jour UTC>` fournit les secondes déjà lues par la garde. La comparaison PC entre événements et nombre d’appels est retirée. Couverture inconnue si compteur indisponible, perte du jour, liste en panne ou silence supérieur à 7 200 s avec compteur positif. Qualité également dégradée si lecture de coupure ratée, durée absente ou écart. Depuis indique le premier événement conservé ou null.
- Chaque refus coûte aussi 1 put. Clé `sante:<ISO>:<UUID>` pendant 35 jours, valeur 1 et métadonnées sans texte ni audio. Si ce put échoue, tentative de `perte:<ISO>:<UUID>`. Une panne totale peut perdre les 2. Les lectures préexistantes d’authentification, débit et configuration restent nécessaires. Latence de production NON VÉRIFIÉE.
- Coupure avec at, heures, seuilHeures et UUID coupure_id pour les nouvelles. Identifiant historique `ancienne-<jour>-<ms>`. Le tableau doit transmettre cet identifiant. Trace `reprise:<jour UTC de coupure>:<id>` pendant 35 jours. KV ne sérialise pas vérification et suppression. Une coupure créée après vérification, 2 reprises simultanées ou une interruption pendant les écritures peuvent produire une levée incorrecte ou partielle.

Temps mesuré à Paris le 18/12/2026 de 17:04:56 (`Get-Date -Format o`) à 17:10:47 (`datetime.datetime.now()`), soit 5 min 51 s avant contrôle du rapport.
