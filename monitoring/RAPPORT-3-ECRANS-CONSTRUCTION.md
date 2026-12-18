# Construction PC, Pro et Acquisition · v2-1.4.0

Branche locale `tdb-3-build`, base `f94e2fd`. Vues `#dkpc`, `#swp`, `#acq`, anciennes entrées dans Tout. Aucun déploiement. Production et appareil physique NON VÉRIFIÉS.

## Bancs et parité R04

Depuis `App/monitoring`, Chromium 147.0.7727.15, réseau intercepté et horloge figée. Les 3 commandes ci-dessous produisent aussi les planches. Comparaison avec les matrices des 3 fichiers `controle_*.py` ligne 30, corrigées par les tours 1 et 2.

- TENUE · `python -B -X utf8 test_pc_v2.py`, sortie 0. A et B, 3/3 et Licences, fonctionnement puis panne de transcription B1. C, échec Licences, 2/3, Usage et support conserve le 19/11–18/12. D, échec Usage, 2/3, Licences. Mutation A → C. Aucun bloc Ventes. `pc-v2-planche.png`.
- TENUE · `python -B -X utf8 test_swp_v2.py`, sortie 0. À traiter dans les 4 cas. A, 0 vérification en attente, 2/3 soit 66,67 %. B, suppression de 1 date Polar, Surveiller, 1/3 à confirmer. C, panne B1 Pro, Intervenir. D, Clés indisponibles. SW31 exclut tests et révocations. `swp-v2-planche.png`.
- TENUE · `python -B -X utf8 test_acq_v2.py`, sortie 0. A, 13/13, file vide, Pages et canaux. B, mutation de awaiting de 0 à 1, Intervenir, Répondre, File demandes et incidents. C, erreurs du compteur de clics swp, données insuffisantes, 7 autres cumuls affichables conservés. D, 0 dossier et delta 0. C et D gardent Pages et canaux. 137 récupérations, 5 fichiers, 3 versions. Historique absent ou du jour seul, variation indisponible. `acq-v2-planche.png`.
- TENUE · 36 arrivées, 4 états × 3 vues × 3 largeurs de 412, 884 et 1 400 px. 1 bloc déplié, contrôle de la cause, du verdict, du niveau, du chiffre et de l’action. 0 débordement avant et après dépliage, 0 erreur JS, 0 requête hors simulation. 18 sabotages DOM rouges puis 18 restaurations vertes, 2e volet et remplacement d’une absence par 0 sur chaque largeur.
- TENUE · À 412 × 915, défilement 0 et limite 847 px. En-tête et 1re fiche entiers. Bas A/B/C/D en px pour PC 664,3 / 626,5 / 640,1 / 626,5, pour Pro 605,7 / 677 / 567,9 / 567,5 et pour Acquisition 738,3 / 649 / 738,3 / 738,3. `3-ecrans-recadre.png` regroupe les 3 rendus B.
- TENUE · 3 planches maquette | rendu A et B, 412 et 1 400 px, examinées avec `3-ecrans-recadre.png`. En B, PC renvoie au diagnostic, Pro indique « Jamais » et Acquisition affiche « Répondre ». Le sélecteur disparaît, le menu commun garde les archives et Acquisition ajoute les compteurs repliés.
- TENUE · 3 relances avec réponse antérieure retenue puis livrée après la suivante. État en attente distinct et résultat récent conservé. Pour PC et Pro, 11 lectures Santé puis retour à +2 min, réception B1 conservée à 18 h 42, autres sources à 18 h 44, 0 nouvelle requête B1 au retour. Le contrôle a détecté puis validé la correction des dates numériques de réception.

## Régressions

- TENUE · `python -X utf8 test_dk_v2.py` et `python -X utf8 -c "import test_sante_v2,runpy;runpy.run_path('test_v2_accueil.py',run_name='__main__')"` donnent 2 sorties 0 dans une copie isolée pour les PNG, avec lanceur invisible. `Get-FileHash banc/v2.html,App/monitoring/v2.html` donne 2 SHA256 identiques. `git diff f94e2fd -- monitoring/test_dk_v2.py monitoring/test_sante_v2.py monitoring/test_v2_accueil.py` depuis App limite les adaptations à 3 littéraux de version et 1 liste de navigation.
- NON TENUE · `python -B -X utf8 test_sante_v2.py` sort à 1, ERR_FILE_NOT_FOUND ligne 367. Le dossier `dictokey/conception/tdb` manque dans cette copie, dont `sante2/sante2-couts.html` puis les références des lignes 492 et 499. Aucun remplacement de référence.
- TENUE · Contrôle indépendant de la fonction sources du banc Santé, 3 largeurs, sortie 0, dont 404, 503, confirmation, écriture interceptée et relecture. Reproduction depuis App/monitoring avec `python -B -X utf8` et le code suivant.

```python
import test_sante_v2 as s
from banc_suivi import engine
with s.sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for w,h in [(412,915),(884,1000),(1400,900)]:
        s.sources(b,dict(width=w,height=h),[dict(data=engine(False),lu='2026-12-18T16:27:00Z') for i in range(4)])
    b.close()
```

## Limites de parité

Les 2 signaux fictifs « vitrine » et « caisse » ne sont fournis par aucune lecture autorisée. En A, les verdicts portent sur la transcription Pro et les compteurs avec la file. En C, les remplacements sont ceux des tours 1 et 2. Répondre mène à la file agrégée, sans destinataire fourni. La synchronisation Polar reste une consigne manuelle. Aucune nouvelle écriture.

Les 13 lectures Acquisition incluent les 2 compteurs du projet suspendu dans le détail des sources uniquement. GitHub reste limité à 1 requête. Si Link annonce une page suivante, le total est indisponible. L’exhaustivité des fichiers côté serveur est NON VÉRIFIÉE. Le delta utilise le dernier public_total daté avant le jour UTC, sans déduire d’installation.

Temps mesuré par `Get-Date -Format o` le 18/12/2026 à Paris de 20 h 27 min 14 s à 20 h 38 min 09 s, soit 10 min 55 s jusqu’au dernier banc, hors rédaction finale et commit.
