# Santé-3 et Mes apps et liens · v2-1.5.0

Branche locale `tdb-l-build`. Réalisation `51f90ca`, `f032e9b`, `4c29c51`. Aucun déploiement. Commandes depuis `App/monitoring`, données simulées.

- **TENUE** — `python -B test_sante3_v2.py` sort à 0. À 412, 884 et 1 400 px, 7 lots × 11 GET interceptés par largeur, 0 débordement, 0 erreur JS, 0 requête imprévue. B4 complet, partiel et raison absente. Total transmis muté de 0,182573 à 0,432173 USD. B5 indisponible, date invalide, trou, trafic nul, jour en cours, 4 opérations et 3 issues. 1 × 9 s et 9 × 1 s donnent 1,8 s, maximum 9 s puis 8 s après mutation. Sur 7 jours complets, rang 19/20 dans [0,5 s – 0,8 s[, maximum 15 s. Histogramme incomplet sur 1 jour, tranche indisponible pour ce jour et la fenêtre.
- **TENUE** — `python -B test_liens_v2.py` sort à 0. 6 cas × 3 largeurs, 0 requête vers les destinations, 0 erreur JS, 0 débordement. Liens de 44 px minimum, nouvel onglet, 3 chaînes publiques puis 4 avec injection, 0 si les 2 sources sont vides. Comptes en liste. JSON illisible, vide ou URL invalide signalés.
- **TENUE** — `python -B test_sante3_v2.py --absence`, même commande avec `--histogramme`, puis `python -B test_liens_v2.py --injection` sortent chacun à 1 sur leur assertion dédiée. Mutations en mémoire. Les 2 commandes sans option repassent à 0.
- **TENUE** — `python -B test_liens_v2.py --planche` sort à 0. Recadrages assemblés dans `sante3-liens-planche.png` (1 832 × 3 498). À 412 px, les 2 courbes se suivent verticalement, à 1 400 px elles sont côte à côte. Les 2 courbes s’interrompent le 14/12. Archives précède les projets privés, puis 4 chaînes fictives et 2 comptes. La 1re planche comprimait les courbes dans la grille des passerelles. Le banc contrôle désormais une largeur de courbe ≥ 280 px.
- **TENUE** — 6 sorties à 0 dans `../../verification/App/monitoring` avec la même page (égalité par `Get-FileHash`). Pour chaque fichier, `python -B -c "import test_sante_v2,runpy; runpy.run_path('test_pc_v2.py',run_name='__main__')"` puis idem pour `test_swp_v2.py`, `test_acq_v2.py`, `test_dk_v2.py`, `test_v2_accueil.py` et `test_sante_v2.py`. Les PNG PC, Pro et Acquisition manquaient dans les références fournies. Dans cette copie isolée uniquement, les 12 moitiés « Maquette » des planches versionnées ont servi à l’assemblage final de ces 3 bancs. Aucune assertion modifiée hors version et navigation.

## Limites du contrat

`_ref/mesures.js:93–106,119,169–173` fournit des tableaux par date sans état quotidien explicite. Le banc couvre ces tableaux et simule aussi les états dans des objets par jour avec `etat` et `groupes`. Forme en production NON VÉRIFIÉE. Les dates absentes restent sans point. D7 exclu, D8 et D10 omis faute d’essai contrôlé et de seuil métier assorti d’une action (ménage, lignes 262–264).

`git diff 58d2086 --check` sans anomalie. Temps par `Get-Date -Format o` le 18/12/2026 de 20 h 51 min 29 s à 21 h 00 min 24 s, soit 8 min 55 s avant rédaction du rapport.
