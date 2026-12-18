"""Contrôle du lot 1 sur réseau intercepté."""
from banc_suivi import run

MATRIX = [
    (0,'tasks','Transcription','fonctionne','Consulter','0'),
    (1,'tasks','Polar','Polar','manuelle','1'),
    (3,'tasks','Transcription','Panne','diagnostic','0'),
    (2,'tasks','Clés','Clés','Contrôler','Indisponible'),
]

if __name__ == '__main__':
    run('swp', MATRIX, '#number')
