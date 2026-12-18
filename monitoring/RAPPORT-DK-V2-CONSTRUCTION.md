# DictoKey Android · v2-1.3.0

Branche locale `tdb-dk-build`, base `fecad72`. Vue `v2.html#dk`, ancien écran dans Tout. Aucun déploiement. Production NON VÉRIFIÉE. Toutes les mesures ci-dessous utilisent des données fictives.

## Preuves

Depuis App/monitoring, `python -u -X utf8 test_dk_v2.py --planche`, Chromium 147.0.7727.15, sortie 0.

- TENUE · 5 états × 3 largeurs (412, 884 et 1 400 px), 0 débordement détecté, 0 erreur JS, 0 requête hors simulation. A, D et E donnent « Transcription opérationnelle ». B donne « Insertions en échec · Premium ». C donne « Transcription OK · GA4 indisponible » et conserve les 20 actifs de la passerelle. D refuse la comparaison au 1er du mois. E conserve 36 appareils avant recherche.
- TENUE · 14 GET initiaux pour 13 sources, les 2 périodes Firebase comptées ensemble. 42 URL distinctes après 12 fiches × 2 lectures, 2 périodes supplémentaires du parcours, journal et recettes. Échec isolé à 7 j, 1 source partielle, 54/122 à 28 j conservé. Une erreur interne sur les pays laisse les achats disponibles.
- TENUE · mutation du seul bilan des insertions, 1 → 7 échecs au total, 6 sur la fiche et action « Intervenir ». Contrôles supplémentaires sur la coupure, la panne moteur, la couverture incomplète, le registre absent, les sommes incohérentes et le retrait de l’accès.
- TENUE · 6 sabotages rouges et 6 restaurations vertes. Sur chaque largeur, fermeture d’Appareils et remplacement de l’activation indisponible par 0 dans le DOM.
- TENUE · 412 × 915, défilement 0, duo y 91–209, verdict 220–332, titre 425–477. Fiche entière 670–785 en A, C et D, 670–796 en B, message E 677–720. Barre à 847. Appareils déplié à l’arrivée, repli conservé pendant Actualiser. Voir `dk-v2-recadre.png` pour B.
- TENUE · `dk-v2-planche.png` juxtapose maquette et rendu A et B à 412 et 1 400 px. En A, voyant ocre au-dessus du parc et 3 colonnes de fiches sur PC. En B, `dk-v2-recadre.png` montre le voyant rouge, 7 échecs sur la fiche et 8 au total. Le retrait du sélecteur remonte la fiche de 37 px sur mobile. Les heures de réception figées sont 18 h 42, les heures illustratives de la maquette 18 h 35 et 18 h 41. Le menu garde le style commun. Le jour de bienvenue suit la règle UTC de monitoring-v2.html lignes 1844–1856.
- TENUE · bancs existants dans une copie locale de monitoring pour isoler leurs PNG. `Get-FileHash` identique sur les 2 v2.html. `python -X utf8 test_sante_v2.py` donne 7 mutations par largeur, sortie 0. `python -X utf8 -c "import test_sante_v2,runpy; runpy.run_path('test_v2_accueil.py',run_name='__main__')"` donne 28 cas, sortie 0. L’import applique le lanceur invisible. `git diff fecad72 -- monitoring/test_sante_v2.py monitoring/test_v2_accueil.py` depuis App limite les adaptations à 2 versions et 1 liste de navigation.

## Limites de parité

- NON TENUE · identité de tous les chiffres secondaires. S7 calcule 3/30 en A dans le banc, contre 3/42 en maquette. Les 36 enregistrements hors fantômes ne peuvent fournir 42 créations sur le mois. Calcul dans `v2.html` ligne 1839 et suivantes, arrêté à la date Google. Les dates civiles GA4 ne sont pas déduites du fuseau de Paris.
- NON TENUE · U24 et U26 à l’échelle du parc. `monitoring-v2.html` lignes 2236–2245 fournit un maximum sans ID et des classes à 5 et 20. Le détail par appareil est conditionnel, ligne 3704. `v2.html` ligne 1765 compare les fiches consultées avec dictées mesurées et indique le périmètre. Le banc valide le maximum de 83 après dépliage. Aucun balayage automatique du parc.
- NON TENUE · D69 dépend des listes D51–53 du lot 2, comme dans la maquette. L’ancien écran reste accessible. L’ID complet est sélectionnable comme dans `monitoring-v2.html` lignes 506 et 3627. Aucune action admin ajoutée.

Temps mesuré par `Get-Date -Format o` le 18/12/2026 à Paris de 19 h 59 min 02 s à 20 h 12 min 03 s, soit 13 min 01 s jusqu’à la fin des bancs, hors rédaction finale et commit.
