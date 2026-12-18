# L0 P0 · Tableau de bord et passerelle pro

Branche locale `tdb-l0-p0`. Base `480da2d`. H désigne `monitoring/monitoring-v2.html`, Bp désigne `api-gateway-pro/src/index.js`. Aucun push ni déploiement.

## Preuves et mutations

`python monitoring/test_l0_p0_simule.py --mutations --captures` · exit 0. Chromium hors ligne, 23 rendus à 412 px et 23 à 1400 px, 0 débordement horizontal du document, 0 erreur console ou page. Les 6 retraits sont faits séparément en mémoire dans la page servie à 412 px. Chaque assertion doit échouer avec son numéro. Une expiration ou une exception ne vaut pas preuve. Les 7 recadrages locaux à 412 px ont été contrôlés et sont régénérables par cette commande.

|Point|Avant → après|Scénario et résultat|Mutation|
|---|---|---|---|
|1 TENUE|H1193–1201, 2316, 3778 → H1268–1283, 1403–1441, 2423–2433, 3921–3927|4 produits attendus, puis 3 en erreur avec PC seul. Le vert devient « État incomplet » avec les 3 noms. `preuves-l0/nominal.png`, `preuves-l0/incomplet.png`|Sans ajout de l’alerte de couverture, P1 rouge|
|2 TENUE|H2960–2980 → H3076–3107|Liste vide, niveau inconnu, ok sans date, alerte à 10 h 15 UTC, ok daté. `preuves-l0/azure.png`|Sans contrôle du vide et du booléen, P2 rouge|
|3 TENUE|H4184, 4254 → H1426–1441, 2791–2819, 2938–2945, 4333–4338, 4406–4414|Azure suspendu donne 9/10, puis 10 réponses valides donnent « Frais ». 1 coût absent donne 9/10 sans total global, 4 dates invalides donnent 6/10 sans tuiles de coûts. `preuves-l0/partiel.png`|Sans prise en compte des échecs terminés, P3 rouge|
|4 TENUE|H1086, 1196, 2870, 4254 → H1073–1156, 1715–1752, 2938–2945|Stats vides après succès, même horodatage et 6 mobiles conservés, y compris après rechargement. Play invalide isolé, recettes mal formées signalées. `preuves-l0/cache.png`|Sans validation de forme, P4 rouge|
|5 TENUE|H1103–1104, 1505–1516 → H1164–1197, 1596–1608, 1635–1655, 2378–2386|42 téléchargements et 9 clics installeur, puis HTTP 202 GitHub et objets vides pour les 3 autres compteurs. `preuves-l0/inconnus.png`. Détail en panne avec 30 clics et 120 visites préservés, aucune alerte « aucun clic ». Détail vide valide testé en contre-épreuve.|Avec substitution par les clics, P5 rouge|
|6 TENUE|H3216, 3267 → H3332–3354, 3397–3401|429 local codé à part, 429 fournisseur et 503 déclenchent l’incident. `preuves-l0/quota.png`. H2423–2433 ne somme ni quotas ni erreurs.|Sans filtre de quota sur les dates, P6 rouge|
|7 TENUE|Bp1307, 1373 → Bp1299–1310, 1351–1397|9 cas de `node api-gateway-pro/test/test_couverture.mjs`, exit 0. Comparaison profonde des anciens champs dont total 13 et jour 2. Liste, valeur, clé disparue et bouton fixe simulés.|Remplacement temporaire de `erreurs.push('by_btn_all')` par `erreurs.push('autre')`, AssertionError exit 1, restauration puis 9/9|

- TENUE · `python monitoring/test_dk_refonte_simule.py` exit 0. Largeurs 412/412, 884/884 et 1400/1400, 9 onglets vides, 0 erreur.
- TENUE · Depuis `api-gateway-pro`, `Get-ChildItem test/*.mjs | ForEach-Object { node $_.FullName; $LASTEXITCODE }` donne 10 sorties à 0, dont 9 bancs préexistants.
- TENUE · `rg -n "const VERSION =" monitoring/monitoring-v2.html` H817 donne `v2.77.0-l0-fiabilite`. Relecture par `git diff 480da2d` et `git diff --check 480da2d`.

## Contrats minimaux

HTTP 200, JSON, sans `ok:false` ni erreur déclarée. Les lectures obligatoires d’un produit conditionnent son remplacement en cache. Les anciennes entrées sans métadonnées de lecture sont écartées. Le bandeau prend la date la plus ancienne si la couverture est complète. Les dates individuelles sont sous « Lectures par source » ou dans les blocs directs. Les coûts directs ne sont pas persistés.

|Source|Champs contrôlés|
|---|---|
|DictoKey obligatoire|monitoring avec daily, dau.daily[].by_platform.mobile, errors.total et recent, ts des transcriptions. stats.today avec transcriptions, rewrites, corrections, translations et objet estimated_cost_month. devices avec deviceId et tier texte si fourni|
|Compléments monitoring|subscriptions_google avec ok, active, new_in_period, cancelled_in_period et as_of. latency.summary et daily si fourni, advanced.new_users.daily si fourni, churn avec upgrades, downgrades, details|
|Play et Firebase 7/28 j|aggregated avec installs_28d, last_data_date et valeurs numériques de note et conversion si fournies. Firebase avec aggregated non vide, collections de lignes si fournies et signalement des errors|
|Source, activation, bienvenue|j7 et j30 avec compteurs utilisateurs et dictees. funnels.premiere_dictee et rows des parcours. config.mode, refus, ombre|
|À la demande|Détail appareil avec device concordant et daily. Journal avec ok et daily[].events sauf si désactivé. Recettes avec ok et ecritures|
|SWP et StoryVoice|customers_list, site_visits.total et today. SWP avec plan, revoked et usage_this_month.transcriptions et translations. StoryVoice avec creditsUsed, creditsGranted, creditsRemaining par client|
|PC|licences[].payant, usage avec jours, serie, total.appareilsUniques, appels, mots, audioSec et cout.total, stt, llm|
|Acquisition|total, today, by_btn_all et by_src pour les origines, erreurs facultatif. Leads avec ok, total, by_type.early/custom/support, acks_sent et awaiting|
|GitHub et historique|Liste des versions avec tag_name, publication hors brouillons/préversions, assets[].name et download_count. snapshots avec date et public_total|
|Moteurs et Azure|engine, errors_today, last_error.ts si présent et moteurs pour les sélecteurs par app. ressources non vide, niveau ok, alerte ou coupe avec at valide, prise en compte de inconnu|
|Coûts|aujourdhui, apps attendues, jours par date, u, n, s et nm si fourni par moteur|
|Autres vues du bandeau|Liens avec groupes[].liens, Studio avec posts, Factory avec total et today par compteur et accounts si jeton|

## Limites

- NON VÉRIFIÉ en production. La copie contient seulement `dictokey/privacy.html` sous `dictokey` (`Get-ChildItem dictokey -Name`). H3333–3334 suppose les codes daily_limit, daily_limit_exceeded ou daily_limit_reached sur statut 429, hors fournisseur identifié. Le banc simule daily_limit. Un code absent ou différent reste une erreur. Contrat réel à confronter à la passerelle DictoKey parallèle.
- Le calcul de fraîcheur date la lecture locale. Le tri serveur des erreurs récentes signalé par l’audit reste hors lot. L’ancienne passerelle pro sans champ erreurs ne permet pas de reconnaître un détail vide renvoyé après panne.

Mesure par Get-Date -Format o le 18/12/2026, heure de Paris, de 14:23:28.3718351 à 14:36:17.6744801, durée 00:12:49.3026450.
