# Santé-1B · v2-1.1.1 · 18/12/2026

[Page Santé](v2.html#st) · [Banc](test_sante_v2.py) · branche locale `tdb-sante-1b`

## Correspondance avec le ménage

Les chemins partent de la passerelle DictoKey, sous `/admin/`. Accès du relais comme dans `monitoring-v2.html` lignes 1712–1729, 3083 et 3118.

|Lignes|Élément|Route et champs|
|---|---|---|
|Z1–Z3|Bilan, compte, groupe, application, état daté à Paris ou inconnu. Surveillance Azure non prouvée. Les 3 permanentes sont contrôlées indépendamment des tests.|GET `azure-etat` → `ressources[].nom, groupe, app, niveau, at`. Inventaire de `azure_protection.js` lignes 11–16.|
|Z4, Z10–Z11|Coupure en tête, routes dépendantes, contrôle du volume et de la clé. Rouvrir relit la cible, puis demande confirmation sur place avec risque de dépense.|Même GET. Comparaison de nom, groupe, app, niveau et date.|
|Z5–Z9|Garantie et 4 seuils fixes retirés.|Aucun champ utilisé.|
|Z12|Échec HTTP ou demande acceptée puis relecture. Délai dépassé NON VÉRIFIÉ. État effacé ⇒ inconnu (recadrage local `z12.png`).|POST `azure-rouvrir?res=<nom encodé>` sans corps → `ok`, puis GET `azure-etat`.|
|I1–I3|Diagnostic replié, sans lien circulaire. 1 alerte DictoKey au plus pour transcription technique de moins de 30 min hors verdict cassé ou coupé. Limite signalée avant filtrage des refus locaux.|GET `monitoring?period=7d&advanced=1` → `errors.recent`, verdict issu de `stt-engine`.|
|I4–I6|Paris, opération, statut et cause. 429 fournisseur et 429 inconnu séparés.|Même liste → `ts/timestamp/date/at, endpoint, statut_initial/status, cause/code/error, origine, provider, fournisseur, source`. Le détail par moteur reste celui de B1.|
|I22–I23|Bannières OEM signalées, 7 jours clos, 1 par appareil et jour, 15 marques maximum.|GET `firebase-stats?period=7d` → `aggregated.attribution_v2617.oem_kill_brand[].brand, count`.|
|I24–I27|Langues renseignées toutes plateformes sur 7 jours UTC. Liste textuelle, effectif sur somme des valeurs et part si somme positive. Au-delà de 8 entrées, 7 premières et Autres.|GET monitoring ci-dessus → `summary.transcribe.top_langs`, contrôlé séparément des erreurs.|

## Preuves

Depuis la copie, `python -B -X utf8 -u banc.py sante` et `python -B -X utf8 -u banc.py accueil`, sorties 0. Ce lanceur local exécute les 2 bancs de monitoring avec processus cachés et captures hors git. Chromium 147.0.7727.15. Journaux locaux `sante.log` et `accueil.log`.

- TENUE — 7 GET avant la 1re réponse. Réceptions complémentaires à 17:27, 17:28 et 17:29 Paris. Pour les 4 rubriques, données, vide « aucune », réseau et 503 « indisponible (lecture en échec à 17:30) », 404 et champ absent « non fournie par cette version de la passerelle ». Cas mixte Azure 503 et OEM absent avec monitoring lisible.
- TENUE — 1 coupure et 2 inconnus, annulation, changement de portée, POST exact, échec 503, succès puis GET et 3 inconnus avec 0 passerelle rouge. Recadrage local de confirmation à 412 px `az.png` par `python -B -X utf8 capture.py`.
- TENUE — 19 refus puis HTTP 500 en position 20 et 1 autre 500 hors liste. Avertissement de troncature aussi avec 20 refus. Aucune remontée à 30 min, sur autre opération ou en doublon. Langues 8 sur 16, Autres 2 sur 17 et 0 sur 0 sans taux. Recadrage local du cas tronqué `diag.png` par la même commande.
- TENUE — 412, 884 et 1 400 px, 0 débordement, 0 erreur JS, 0 requête hors simulation. 5 états × 4 verdicts × 3 largeurs, 7 mutations Pro par largeur, âge, reprise et bascules. Bandes des 4 lignes comparées à 412 et 1 400 px, 0 pixel différent en a et c, 4 et 5 en d. Planche locale `sante-v2-planche.png`, aperçu `controle.png`, recadrage d `d.png`.
- TENUE — 4 sabotages en mémoire ROUGE à 412 px puis contrôles restaurés réussis. Erreur affichée comme vide, POST sans confirmation, verdict c et zéro réseau.
- TENUE — Accueil, 28 cas (`(Get-Content accueil.log | Select-String 'état/action').Count`), M1–M3 ROUGE. Les 2 cas HTTP 503 produisent chacun 1 erreur attendue.

## Contrôle du pilote

Production NON VÉRIFIÉE. Contrôler depuis le relais les accès interorigines, les dates et causes réellement fournies dans l’historique, les compteurs OEM et langues, les 3 rattachements Azure et la séquence de réouverture sur ressource de test autorisée. Une acceptation ne prouve ni le retour du service ni la surveillance. Aucun changement de producteur ni déploiement.

## Durée

Horloge locale Paris, `Get-Date -Format o` et `datetime.now()` à la seconde, de 18:09:40 à 18:17:04, soit 7 min 24 s avant contrôle et commit du rapport.
