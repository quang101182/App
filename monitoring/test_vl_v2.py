"""Écran Vertical Launcher (#vl) et sa carte de la Vue d'ensemble · v2-1.9.0 (21/12/2026). Réseau entièrement simulé.
python -X utf8 test_vl_v2.py   → exit 0 attendu ; captures dans preuves-v2/vl-*.png
"""
import json
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright
from test_sante_v2 import URL, HTML, CORS

ROOT = Path(__file__).parent.resolve()
NOW = datetime(2026, 12, 21, 16, 0, tzinfo=timezone.utc)
VL = 'https://api-gateway-dictokey.quang101182.workers.dev/admin/play-app-stats?app=vl'
LEVELS = ['Aucun incident', 'Surveiller', 'Données insuffisantes', 'Intervenir']


def jours(n, fin='2026-12-18'):
    f = datetime.fromisoformat(fin)
    return [(f - timedelta(days=n - 1 - i)).date().isoformat() for i in range(n)]


def donnees():
    serie = [dict(date=d, installations=3, desinstallations=1, actifs=40 + i) for i, d in enumerate(jours(60))]
    return dict(ok=True, app='vl', etat='donnees', genere_le='2026-12-21T15:00:00Z', fichiers=dict(trouves=5, absents=0), erreurs={},
                installations=dict(premiere_date=serie[0]['date'], derniere_date='2026-12-18', appareils_actifs=99, installations_cumul=180,
                                   perte_nette=81, installations_28j=84, desinstallations_28j=28, utilisateurs_acquis_28j=80, serie=serie),
                pays_actifs=dict(date='2026-12-18', total=99, pays=[dict(pays='FR', actifs=50), dict(pays='VN', actifs=30), dict(pays='autres', actifs=19)]),
                fiche=dict(derniere_date='2026-12-17', visiteurs_28j=300, acquisitions_28j=84, conversion_28j=28.0,
                           sources=[dict(nom='Other', visiteurs=300, acquisitions=84)], pays=[dict(nom='Other', visiteurs=300, acquisitions=84)],
                           regroupe_par_google=True),
                notes=dict(derniere_date='2026-12-18', moyenne=4.6, jours_avec_nouvel_avis=3),
                stabilite=dict(seuils=dict(plantages_pct=1.09, blocages_pct=0.47, fenetre_jours=28),
                               fenetre=dict(debut='2026-11-21', fin='2026-12-18'), plantages=None, blocages=None))


def etats():
    a = donnees()
    b = dict(ok=True, app='vl', etat='en_attente', genere_le='2026-12-21T15:00:00Z', fichiers=dict(trouves=0, absents=5), erreurs={},
             installations=None, pays_actifs=None, fiche=None, notes=None,
             stabilite=dict(seuils=a['stabilite']['seuils'], fenetre=a['stabilite']['fenetre'], plantages=None, blocages=None))
    c = deepcopy(a)
    c['stabilite']['plantages'] = dict(pct=1.5, utilisateurs=420, jours=28, derniere_date='2026-12-18')
    c['fiche'].update(regroupe_par_google=False, sources=[dict(nom='Google Play search', visiteurs=200, acquisitions=60), dict(nom='Other', visiteurs=100, acquisitions=24)])
    e = deepcopy(a)
    e['installations']['derniere_date'] = '2026-12-09'
    return {
        'a': (a, 0, 'installs', 'Rapports Google', 'aucun seuil dépassé', 'Voir les installations', '99'),
        'b': (b, 2, 'installs', 'Rapports Google', 'Google n’a encore publié aucun rapport', 'Voir ce qui sera suivi', 'En attente'),
        'c': (c, 3, 'installs', 'Stabilité', 'Plantages au-dessus du seuil Google', 'Voir la stabilité', '99'),
        'd': (dict(ok=False, error='GCS HTTP 403'), 2, 'installs', 'Rapports Google Play', 'Rapports Google Play indisponible', 'Contrôler la lecture', 'Indisponible'),
        'e': (e, 1, 'installs', 'Rapports Google', 'Rapport Google vieux de 12 jours', 'Voir les installations', '99'),
    }


def main():
    preuves = ROOT / 'preuves-v2'
    preuves.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        b = pw.chromium.launch(headless=True, args=['--disable-background-networking'])
        for w, h in [(412, 915), (884, 1000), (1400, 900)]:
            ecran(b, w, h, preuves)
        accueil(b, preuves)
        b.close()
    print('VERT : écran Vertical Launcher (5 états × 3 largeurs) et carte de l’accueil')


def page(b, w, h, reponses):
    p = b.new_page(viewport=dict(width=w, height=h), timezone_id='Europe/Paris', service_workers='block')
    p.set_default_timeout(5000)
    p.clock.set_fixed_time(NOW)
    p.add_init_script("if(location.protocol==='https:')localStorage.setItem('monitoring_admin_token','jeton-de-banc')")
    erreurs, hors = [], []
    p.on('pageerror', lambda e: erreurs.append(str(e)))
    p.on('console', lambda m: erreurs.append(m.text) if m.type == 'error' else None)

    def servir(r):
        q = r.request
        if q.url == URL and q.is_navigation_request():
            return r.fulfill(body=HTML, content_type='text/html')
        if q.url == VL and 'authorization' not in q.headers:
            hors.append('sans jeton ' + q.url)
        if q.url in reponses:
            return r.fulfill(json=reponses[q.url], headers=CORS)
        if reponses.get('*') is not None:   # accueil : toute autre source répond « indisponible »
            return r.fulfill(json=dict(ok=False), headers=CORS)
        hors.append(q.url)
        return r.abort()
    p.route('**/*', servir)
    return p, erreurs, hors


def geometrie(p, racine):
    bad = p.evaluate("""r=>[...document.querySelectorAll(r+', '+r+' *')].filter(e=>{const b=e.getBoundingClientRect()
        return b.width && (b.x<-.1 || b.right>innerWidth+.1 || e.clientWidth && e.scrollWidth>e.clientWidth)}).map(e=>[e.tagName,e.id,e.className])""", racine)
    assert not bad and p.evaluate('document.documentElement.scrollWidth===innerWidth'), bad


def ecran(b, w, h, preuves):
    for k, (rep, niveau, ouvert, cause, titre, action, nombre) in etats().items():
        p, erreurs, hors = page(b, w, h, {VL: rep})
        p.goto(URL + '#vl')
        p.wait_for_function("document.querySelector('#reads')?.textContent && !document.querySelector('#reads').textContent.includes('En attente')")
        loc = p.locator
        v = [loc('#' + s).inner_text().strip() for s in ('level', 'reason', 'action', 'number')]

        def verdict():
            vv = [loc('#' + s).inner_text().strip() for s in ('level', 'reason', 'action', 'number')]
            assert vv[0] == LEVELS[niveau] and titre in vv[1] and action in vv[2] and vv[3] == nombre, (k, w, vv)
            assert loc('#verdict').get_attribute('data-cause') == cause, (k, loc('#verdict').get_attribute('data-cause'))
        verdict()
        assert 'v2-1.10.0' in loc('#date').inner_text()
        assert loc('#suivi .block[open]').evaluate_all('l=>l.map(e=>e.id)') == [ouvert]
        assert loc('#reads .line').count() == 1
        assert 'aucun accès Internet' in loc('#verdict').inner_text()
        texte = loc('#suivi').text_content().replace('\u202f', ' ').replace('\xa0', ' ')
        if k == 'a':
            for attendu in ['99', '180', '84', '28', '1 000 installations actives', '9,9 %', 'France', 'Viêt Nam', 'Autres pays',
                            '4,6 / 5', 'non publié · seuil 1,09 %', 'non publié · seuil 0,47 %', 'J+14', 'J+30', 'J+90', 'à venir']:
                assert attendu in texte, (w, 'absent : ' + attendu)
            assert 'Google regroupe ces visites sous « Other »' in texte
            assert loc('svg.courbe polyline').count() == 1
            # Sabotage : le chiffre clé remplacé doit rendre le verdict rouge, puis la restauration verte.
            el = loc('#number').element_handle()
            el.evaluate("e=>e.textContent='0'")
            try:
                verdict()
            except AssertionError:
                pass
            else:
                raise AssertionError('sabotage du chiffre clé non détecté')
            el.evaluate("e=>e.textContent='99'")
            verdict()
        if k == 'b':
            assert 'Google n’a encore publié aucun rapport d’installations' in texte and 'appareils de test' in texte
            assert '1 000 installations actives' not in texte   # pas d'objectif chiffré sans donnée
        if k == 'c':
            assert '1,5 %' in texte and 'seuil 1,09 %' in texte
            assert 'Google Play search200 visiteurs · 60 install.' in texte and 'Autres (regroupés par Google)100 visiteurs' in texte
            assert 'Google regroupe ces visites' not in texte
        if k == 'd':
            assert 'Indisponible' in texte and '99' not in loc('#hero').inner_text()
        p.evaluate("document.querySelectorAll('#suivi details').forEach(e=>e.open=true)")
        geometrie(p, '#suivi')
        if w != 884 and k in 'abc':
            p.evaluate('scrollTo(0,0)')
            p.screenshot(path=str(preuves / f'vl-{k}-{w}.png'), full_page=True)
        assert not erreurs and not hors, (k, w, erreurs, hors)
        p.close()
    print(w, '5 états · 0 débordement · 0 erreur JS · 0 requête hors simulation')


def accueil(b, preuves):
    for k, rep, attendu in [('a', donnees(), ['99', 'appareils actifs', '84', '4,6', '—', 'plantages · non publiés', 'Rapport Google du 18/12']),
                            ('b', etats()['b'][0], ['En attente des premiers rapports Google Play'])]:
        for w, h in [(412, 915), (1400, 900)]:
            p, erreurs, hors = page(b, w, h, {VL: rep, '*': True})
            p.goto(URL + '#home')
            p.wait_for_function("!document.querySelector('#refresh').disabled")
            carte = p.locator('#vl').inner_text().replace('\u202f', ' ').replace('\xa0', ' ')
            for a in attendu:
                assert a in carte, (k, w, a, carte)
            assert p.locator('#vl').get_attribute('href') == '#vl'
            assert 'Vertical Launcher' in p.locator('aside nav').inner_text()
            assert p.locator('#readings').text_content().count('Rapports Play · Vertical Launcher') == 1
            if k == 'a' and w == 1400:
                p.locator('#vl').click()
                p.wait_for_function("!document.querySelector('#suivi').hidden")
                assert p.locator('#suivi h1').inner_text() == 'Vertical Launcher'
                p.goto(URL + '#home')
                p.wait_for_function("!document.querySelector('#refresh').disabled")
            geometrie(p, '#home')
            p.locator('#vl').screenshot(path=str(preuves / f'vl-accueil-{k}-{w}.png'))
            assert not erreurs and not hors, (k, w, erreurs, hors)
            p.close()
    print('Accueil : carte remplie, en attente, lien vers l’écran · 0 erreur')


if __name__ == '__main__':
    main()
