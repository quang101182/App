# Vue d’ensemble v2-1.0.0 · 18/12/2026

Branche locale `tdb-l1-v2`, base `a514fdd`. Page `monitoring/v2.html` et banc aux commits 88888d6, 5ce2f20 et a619f6a. Aucun push ni déploiement. Production NON VÉRIFIÉE.

## Banc et relecture R04

`python -X utf8 monitoring/test_v2_accueil.py` donne exit 0. Chromium hors réseau, 18/12 à 13 h Paris. Chaque ligne a 2 captures `monitoring/preuves-v2/<cas>-{412,1400}.png`. Les 3 coordonnées sont les bas de l’état, de l’action 1 et de la carte Android entière à 412 × 915, arrondis au px supérieur. Barre à 847. À 1 400 × 900, maxima de 142, 253 et 608. Débordement horizontal du document de 0 px sur les 16 rendus.

|Cas|Résultat à 412 et 1 400|Bas à 412|
|---|---|---|
|complet|TENUE · 21/21, f seule, 41,5 %|124 / 220 / 452|
|echec|TENUE · HTTP 202 rejeté, 20/21, point Leads vermillon, a sans f|124 / 231 / 462|
|moteur|TENUE · coupe-circuit, b en position 1|124 / 231 / 462|
|appareil|TENUE · 4 sur 30 j, Galaxy S24, 2 autres échecs du même modèle exclus|124 / 231 / 462|
|play|TENUE · d au 13/12, 5 j|124 / 231 / 462|
|activation|TENUE · e à 35 % pour 33/94|124 / 252 / 484|
|jetons|TENUE · 7 points gris, PC et Pro non suivis, 21/21|124 / 220 / 452|
|invalide|TENUE · daily absent, 19/21, Monitoring et Google indisponibles, utilisateurs inconnus, 252 dictées indépendantes|144 / 251 / 542|

- TENUE · 0 erreur console ou page sur les 16 rendus ci-dessus. HTTP 202 est une réponse hors contrat 200.
- NON TENUE · 0 erreur console pour une véritable erreur HTTP 503. Le cas supplémentaire `http503` produit à chaque largeur 1 message réseau natif Chromium « Failed to load resource … status of 503 », 0 exception JS. Le banc exige ce diagnostic précisément. Même alerte Leads, aucun f. Aucun filtrage de la console.
- TENUE · R04, comparaison ouverte à 412, maquette état 1 à gauche et rendu complet à droite, même duo 19/252 et hier 20/241. Actualiser remplace Simuler, ajout UTC/Paris sous le duo. [Recadrage](monitoring/preuves-v2/comparaison.png). [8 actions dans l’ordre du tableau](monitoring/preuves-v2/actions.png). [Duo dégradé](monitoring/preuves-v2/invalide-412.png).
- TENUE · [Objectifs et version](monitoring/preuves-v2/bas-412.png) avec 7 abonnés au 16/12, 3 appareils sur 168 h hors PC, 28 j clos et 3,03 $. Le coût cumule les dictées Paris et les estimations UTC de LLM et traduction. Total inconnu si mois différents.
- TENUE · 28 horaires dans le DOM [détail](monitoring/preuves-v2/sources-412.png), 9 anciennes ancres contrôlées dans [Tout](monitoring/preuves-v2/tout-412.png) à 412 et 884 et dans [l’index](monitoring/preuves-v2/tous-1400.png). [À 884](monitoring/preuves-v2/tous-884.png) PC 3 actifs sur 30 j et 1 payant, Pro 2 clients non révoqués hors tests dont 1 essai et 2 transcriptions du mois.
- TENUE · 3 mutations unitaires en mémoire à 412, M1 f forcée malgré échec, M2 utilisateurs présentés en Paris, M3 inconnu remplacé par 0. 3 ROUGE sur les assertions ciblées puis succès sur HTML intact. Cas complémentaires sans jeton, quota local, 429 fournisseur, J−3 et 40 %, Jarvis, ordre inversé des jours.
- TENUE · 27 GET parallèles à 300 ms chacun, 465 ms à 412, 449 ms à 884 et 482 ms à 1 400. Mesure `performance.now()` depuis navigation après fin des lectures, polices et 2 trames. État, action et valeurs 19/252 contrôlés. Lecture humaine en 2 s NON VÉRIFIÉE.

## Routes GET et couverture

Références dans `monitoring/monitoring-v2.html` lignes 819–852, 1073–1103, 1164–1218, 1712–1747, 1807–1817, 2754–2757, 2889–2899, 3131–3132, 3333–3354, 3424–3431, 3850–3877. Les routes protégées ci-dessous sont relatives à `/admin/`.

|Source|Routes et usage|
|---|---|
|Publiques, 12|Pro `/api/visit?page=` et `/api/click?page=` pour se7, dk, swp, sv, lnk. Se7enai-chat `/api/leads_stats`. GitHub `/repos/quang101182/ondine-releases/releases`. Couverture et alertes de lecture.|
|DictoKey, 8| `monitoring?period=7d&advanced=1` pour mobiles, incidents et sous-source Google, `stats` pour estimations, `devices` pour nouveaux et modèle, `insertions` pour le maximum par appareil sur 30 j, `playstore-stats`, `funnel?days=28`, `stt-cout`, `stt-engine`. Le rapport complet funnel est nécessaire au total RESERVED_TOTAL des 2 étapes. Aucun firebase-stats.|
|PC, 3|`usage?jours=30`, `licences`, `stt-engine`|
|Pro, 2|`swp/overview`, `stt-engine?app=swp`|
|Principale, 2|`stt-engine?app=soustitrage`, `stt-engine?app=jarvis`|

## Contrôles

- TENUE · `python -X utf8 monitoring/test_l0_p0_simule.py` donne 23 rendus par largeur, 412 et 1 400, 0 erreur et 0 débordement. `python -X utf8 monitoring/test_dk_refonte_simule.py` donne exit 0, 3 largeurs, 9 onglets vides, 0 erreur.
- TENUE · `git diff --exit-code a514fdd -- monitoring/monitoring-v2.html` donne 0. `git diff --check a514fdd` sans anomalie. 27 PNG, côté maximal 1 400 px par `python -c "from pathlib import Path; import struct; a=[struct.unpack('>II',p.read_bytes()[16:24]) for p in Path('monitoring/preuves-v2').glob('*.png')];print(len(a),max(map(max,a)))"`.

Horloge `Get-Date -Format o` du 18/12/2026, de 15:29:47.5350715 à 15:36:09.5259714, soit 6 min 21,9908999 s avant contrôle et commit du rapport.
