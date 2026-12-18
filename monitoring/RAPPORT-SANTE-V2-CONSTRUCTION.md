# Santé-1 · v2-1.1.0 · 18/12/2026

[Vue Santé](v2.html#st) · [Planche maquette à gauche, rendu à droite](sante-v2-planche.png) · [Banc](test_sante_v2.py)

## Preuves

Depuis la copie de travail, `python -X utf8 -u App/monitoring/test_sante_v2.py`, exit 0. Chromium 147.0.7727.15, Playwright et Pillow. Le banc lit la maquette voisine dans dictokey/conception/tdb/sante-v2. La page reçoit uniquement le réseau simulé, l’horloge et les accès éphémères du relais simulé.

- TENUE — 5 états × 3 largeurs, 60 verdicts conformes. 0 débordement horizontal, volets repliés puis dépliés, 0 erreur JS, 0 requête externe hors des 4 adresses simulées. Les 4 GET partent avant la 1re réponse. Bas maximal des lignes à 680,1 / 847 px, 656 / 932 px et 656 / 900 px pour 412, 884 et 1 400 px.
- TENUE — 7 mutations Pro par largeur. Dans l’ordre du contrôle de référence, cassé, fonctionne, inconnu, cassé, à surveiller, à surveiller, inconnu. En b, égalité du JSON Android avec le fichier réel et démarrage à 16 h 30 Paris. En e, PC inconnu sans chiffre à la 1re panne, puis dernière lecture valide à 14 h 30 UTC, 2 h avant l’échec, sans compteur dans la ligne ni la fiche.
- TENUE — Âges de réception 2, 4, 1 et 3 min en a. Réception à 16 h 30 UTC, fonctionne à 14 min, inconnu dès 15 min selon la précision du pilote, « lu il y a 16 min » à 16 h 46. 0 requête ajoutée.
- TENUE — Annulation sans POST, confirmation, corps et adresse contrôlés. Reprise avec 2 identifiants successifs issus du GET, message exact sur 409, puis succès. Bascules Pro vers Groq en c et vers MAI depuis la fiche en a, 1 destination supplémentaire déclarée par la principale. Après chaque succès, 1 seul GET ciblé.
- TENUE — 2 copies en mémoire sabotées à 412 px, « ROUGE verdict c » et « ROUGE zéro réseau ». Mêmes assertions réussies sur la page intacte.
- TENUE — Accueil, `python -B -X utf8 accueil.py` dans cette copie, exit 0. Ce lanceur local exécute `App/monitoring/test_v2_accueil.py` avec les captures redirigées hors git et les processus cachés. 28 cas, 3 sabotages M1–M3 détectés, les 2 erreurs HTTP 503 attendues. Seules les assertions de navigation ont été adaptées au 2e dialogue et à Santé interne. Les 8 autres destinations historiques restent contrôlées.

## Relecture R04

Comparaison des bandes #states alignées, même commande Santé. Le banc tolère 10 pixels de différence par bande pour le lissage des pastilles.

|État et recadrage local|412 px|1 400 px|
|---|---|---|
|TENUE a · [4 verdicts verts](sante-v2-planche.png#xywh=0,0,830,770) · recadrage local a.png|0 pixel différent|0|
|TENUE c · [Pro cassé, 4 échecs, 503 et Basculer sur Groq](sante-v2-planche.png#xywh=0,950,830,770) · c.png|0|0|
|TENUE d · [Android coupé, 20,4 h sur 20 h et Reprendre](sante-v2-planche.png#xywh=0,1900,830,770) · d.png|4 pixels dans 9 × 1 px|5 pixels dans 9 × 3 px|

Les écarts en d touchent le bord de pastilles vertes après translation verticale de 57 px liée au retrait du sélecteur. La version et les mentions « ancien écran » des autres entrées suivent la page réelle. Le lien « coûts (ancien écran) » en bas maintient l’accès demandé jusqu’à Santé-2. Actualiser relit directement. Les confirmations portent sur les écritures. Azure, monitoring et OEM restent à brancher.

## Contrôle du pilote avant publication

Production NON VÉRIFIÉE. Vérifier depuis le relais les accès et autorisations interorigines des 4 GET, les réponses Santé et garde, puis les POST et la relecture sur une configuration autorisée. Vérifier en particulier les listes `moteurs` sur Android et PC. Elles sont absentes des 2 exemples DictoKey, donc aucune destination de bascule n’y est inventée. La principale utilise le sélecteur Jarvis, Pro le sélecteur swp. Aucun déploiement.

## Durée
`Get-Date -Format o` le 18/12/2026, Paris, de 17:49:53,853 à 17:57:16,191, soit 7 min 22,338 s avant contrôle et commit du rapport.
