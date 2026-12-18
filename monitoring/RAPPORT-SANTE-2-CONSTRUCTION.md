# Santé-2 · v2-1.2.0 · 18/12/2026

[Page Santé](v2.html#st) · [Planche des blocs Coûts](sante2-planche.png) · [Banc](test_sante_v2.py)

## Résultats locaux

Depuis `App/monitoring`, `python -B -X utf8 -u test_sante_v2.py --couts` sort avec le code 0 sous Chromium 147.0.7727.15. Horloge figée, réseau simulé, 11 GET contrôlés avant la 1re réponse.

- TENUE — 5 situations × 3 largeurs (412, 884, 1 400 px). Le banc compare les repères, les 6 apps et les 2 groupes dépliés avec la maquette. 0 débordement, 0 erreur JS, 0 requête hors simulation. Les corrections d’accord sont appliquées aux textes attendus.
- TENUE — Mois complet 4,88 USD et rythme 7,43 sur 2 289/2 289. Démarrage 2,32 non couverts, 0/7. Perte Android 55/57, rythme 7,28 sur 2 241/2 243. Pro indisponible sans montant pour Pro, production et repères. Historique court 4/7.
- TENUE — Ajouter 7 USD à `apps.dk.details['2027-01-20'].u` change la veille 0,04 → 7,04, Android 0,83 → 7,83, production 2,88 → 9,88, mois 4,88 → 11,88 et rythme 7,43 → 38,43. Une contribution PC supplémentaire de 2 USD via Android donne 3,00 pour PC et 13,88 au cumul.
- TENUE — 4 heures de réception de 12 h 00 à 12 h 03. Si Android échoue, le tarif MAI simulé de 1,23 USD/h vient de PC. Avec 4 échecs, barèmes indisponibles et aucun montant. Priorité retenue selon l’ordre Android, PC, Pro, Principale.
- TENUE — 1 passerelle lue et 4 passerelles lues, version v2-1.2.0, lien retiré du pied de Santé et présent dans les 2 menus.
- TENUE — 6 sabotages DOM détectés et restaurés sur 3 largeurs. « 0 $ » sans données et « complet » au lieu de 55/57.

## Comparaison graphique

TENUE — [Planche examinée](sante2-planche.png), maquette à gauche et rendu à droite pour chaque largeur. Ligne 1 du 21/01/2027, ligne 2 du 18/12/2026. Même taille par paire. La commande Coûts compte respectivement 21 et 943 pixels différents à 412 et 1 400 px sur la ligne 1, 13 813 et 37 386 sur la ligne 2. Les captures ne sont donc pas identiques au pixel près. La page conserve son heure globale, omet le sélecteur et date les tarifs à réception.

## Régressions

- TENUE — Accueil, 28 cas, 3 sabotages détectés, 2 erreurs HTTP 503 attendues, sortie 0. Captures locales hors dépôt.
- NON TENUE — Suite Santé historique complète. `python -B -X utf8 -u test_sante_v2.py` sort avec le code 1 après les 15 cas Coûts. Chromium renvoie `ERR_FILE_NOT_FOUND` à la ligne 492. Les 2 fichiers `../../dictokey/conception/tdb/sante-v2/sante-v2.html` et `donnees/dictokey-stt-engine-reel.json` sous ce même dossier manquent. Relancer avec la copie Santé-1. Les assertions historiques restent actives par défaut.
- TENUE — Sous-banc historique `sources()` isolé sur 3 largeurs avec moteurs simulés, 2 sabotages détectés, sortie 0. Commandes PowerShell pour Accueil puis les sources isolées.

```powershell
python -B -X utf8 -u -c "import test_sante_v2, test_v2_accueil as a; a.PREUVES=a.ROOT.resolve().parents[1]/'accueil'; a.asyncio.run(a.main())"
python -B -X utf8 -u -c "from test_sante_v2 import *
w=dict(tentatives=1,succes=1,echecs_techniques=0,quotas_fournisseur=0,indetermines=0,refus_internes={})
g=dict(moteur='mai2',plateforme='mobile',aujourdhui=w,hier=w,**{'30min':w})
d=dict(ok=True,engine='mai2',garde=dict(seuil_s=72000,retenu_s=0),sante=dict(couverture=dict(etat='observee',depuis=NOW),groupes=[g]))
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True)
 for width in [412,884,1400]:
  sources(b,dict(width=width,height=915),[dict(data=d,lu='2026-12-18T16:28:00Z') for _ in NOMS])
 b.close()"
```

## Avant publication

Production NON VÉRIFIÉE. Depuis le relais, vérifier les autorisations interorigines des 4 lectures, les dates de Paris, les producteurs et la présence des détails B3 et des tarifs. Rapprocher les 2 flux PC de leurs journaux pour confirmer que leurs appels sont distincts. La page additionne chaque flux 1 fois, les agrégats ne permettent pas de reconnaître un même appel enregistré par les 2 passerelles. Confirmer que Gemini figure déjà dans le montant de la principale et reste hors des effectifs. Vérifier la latence et le passage de minuit après actualisation. Aucun déploiement.

Temps mesuré à Paris de 18:44:50,877 (`Get-Date -Format o`) à 18:52:14,921964 (`datetime.now().astimezone()`), soit 7 min 24 s avant contrôle du rapport et commit.
