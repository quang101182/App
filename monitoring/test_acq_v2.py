"""Contrôle du lot 1 sur réseau intercepté."""
from banc_suivi import run

MATRIX = [
    (0,'pages','Demandes et compteurs','file vide','destinations','0'),
    (3,'queue','Demandes','sans réponse','Répondre','1'),
    (2,'pages','Compteur de clics · page swp','page swp indisponible','Contrôler','0'),
    (2,'pages','Demandes et GitHub','Aucun dossier','Examiner','0'),
]

if __name__ == '__main__':
    run('acq', MATRIX, '#pages .box:last-child .line:last-child span:last-child')
