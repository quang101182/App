"""Contrôle du lot 1 sur réseau intercepté."""
from banc_suivi import run

MATRIX = [
    (0,'licenses','Transcription','fonctionne','Consulter','3 / 3'),
    (3,'licenses','Transcription','Panne','diagnostic','3 / 3'),
    (2,'usage','Licences','Licences','Contrôler','2 / 3'),
    (2,'licenses','Usage','Usage','Contrôler','2 / 3'),
]

if __name__ == '__main__':
    run('pc', MATRIX, '#licenses h3')
