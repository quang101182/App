"""Répertoire simulé. --planche inclut le banc Santé-3."""
import json
import re
from sys import argv
from PIL import Image, ImageDraw
from test_sante_v2 import ROOT, HTML, URL, sync_playwright, expect
from test_sante3_v2 import SIZES, capture, run as sante

LIST = URL.replace('v2.html', 'data/liens.json')
DATA = dict(version='2026-12-17', groupes=[
    dict(id='apps', titre='Applications', telegram=True, liens=[
        dict(nom='Carnet de voyage', url='https://carnet.invalid', note='Version web'),
        dict(nom='Atlas', url='https://atlas.invalid', note='Télécharger')]),
    dict(id='sites', titre='Sites', liens=[dict(nom='Le jardin', url='https://jardin.invalid')]),
    dict(id='archives', titre='Archives', liens=[dict(nom='Boussole', url='https://ancien.invalid')])])
EMPTY = dict(__LIENS_PRIVE=[], __YT_PRIVE=[], __COMPTES_PRIVE=dict(comptes=[]))
PRIVATE = dict(__LIENS_PRIVE=[dict(nom='Atelier <bleu>', url='https://bleu.invalid')],
               __YT_PRIVE=[dict(app='Carnets vidéo', id='fictif', handle='Démo', opened='2026-12-12',
                                decision='Revoir les prochaines publications')],
               __COMPTES_PRIVE=dict(maj='2026-12-16', comptes=[
                   dict(p='Atelier', c='Essai', projet='Atlas', cx='Manuelle', etat='à vérifier', v='mémoire'),
                   dict(p='Atelier', c='Exemple', projet='Carnet', cx='Directe', etat='actif',
                        note='Démonstration', v='en ligne')]))


def run(browser, w, h, html, shots):
    for case in ('vide', 'rempli', 'aucune', 'illisible', 'vide-json', 'url'):
        p = browser.new_page(viewport=dict(width=w, height=h), service_workers='block', has_touch=True)
        errors, calls = [], []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        p.add_init_script('Object.assign(window,'+json.dumps(PRIVATE if case == 'rempli' else EMPTY)+')')
        page = html
        if case == 'rempli' and shots is not None:
            demo = [dict(app=name, id='demo', handle='Démonstration', opened='2026-12-10',
                         decision='Préparer le prochain épisode') for name in ('Atlas', 'Le jardin', 'Boussole')]
            page = re.sub(r'const YT_CHANNELS = .*?\];', 'const YT_CHANNELS = '+json.dumps(demo, ensure_ascii=False)+';', html, flags=re.S)
        if case == 'aucune':
            page = re.sub(r'const YT_CHANNELS = .*?\];', 'const YT_CHANNELS = [];', html, flags=re.S)
        def route(r):
            calls.append(r.request.url)
            if r.request.url == URL:
                return r.fulfill(body=page, content_type='text/html; charset=utf-8')
            if r.request.url != LIST:
                return r.abort()
            if case == 'illisible':
                return r.fulfill(body='{')
            if case == 'vide-json':
                return r.fulfill(json=dict(DATA, groupes=[]))
            if case == 'url':
                return r.fulfill(json=dict(DATA, groupes=[dict(titre='Test', liens=[dict(nom='X', url='javascript:void(0)')])]))
            r.fulfill(json=DATA)

        p.route('**/*', route)
        p.goto(URL+'#liens')
        loc = p.locator
        expect(loc('#liens [role=status]')).not_to_contain_text('Lecture de la liste')
        assert 'v2-1.5.1' in loc('#liens').inner_text()
        assert 'Mes apps et liens (ancien écran)' in loc('dialog a[href="monitoring-v2.html#liens"]').text_content()
        if case in ('illisible', 'vide-json', 'url'):
            assert 'illisible' in loc('#liens').inner_text() and not loc('#liens section').count()
        else:
            titles = loc('#liens h2').all_inner_texts()
            assert titles[:3] == ['Applications', 'Sites', 'Archives']
            assert '17/12/2026 · même liste que /apps du bot' in loc('#liens').inner_text()
            assert loc('#liens a').evaluate_all("""aa=>aa.every(a=>a.target==='_blank' &&
                a.relList.contains('noopener') && a.getBoundingClientRect().height>=44)""")
            assert loc('#liens .chaine').count() == {'vide':3, 'rempli':4, 'aucune':0}[case]
            assert not loc('#liens table').count()
            if case == 'rempli':
                assert titles[3:] == ['Projets hors Se7en AI', 'Chaînes YouTube', 'Mes comptes']
                assert 'Atelier <bleu>' in loc('#liens').inner_text()
                assert 'Directe' in loc('#liens li').first.inner_text() and loc('#liens li').count() == 2
                assert '1 actif · 0 à supprimer · 1 à vérifier' in loc('#liens').inner_text()
                if shots is not None and w != 884:
                    shots[w].append(capture(p, '#liens'))
            else:
                assert titles[3:] == (['Chaînes YouTube'] if case == 'vide' else []), 'injection'
        assert p.evaluate("""document.documentElement.scrollWidth===innerWidth &&
          [...document.querySelectorAll('#liens,#liens *')].every(e=>!e.clientWidth||e.scrollWidth<=e.clientWidth+1)""")
        assert not errors and calls == [URL, LIST], errors
        p.close()
    print(w, '6 cas, 0 destination, 0 débordement, 0 erreur JS')


def planche(shots):
    columns = []
    for w, parts in shots.items():
        health, links = parts[:2], parts[2]
        col = Image.new('RGB', (w, 80+sum(i.height for i in parts)), '#151412')
        draw = ImageDraw.Draw(col)
        y = 0
        for label, images in [('SANTE 3', health), ('LIENS - exemples fictifs, 3 chaînes publiques simulées', [links])]:
            draw.text((10, y+10), f'{w} px    {label}', fill='#f4cf89')
            y += 40
            for im in images:
                col.paste(im, (0, y))
                y += im.height
        columns.append(col)
    out = Image.new('RGB', (1832, max(c.height for c in columns)), '#211f1d')
    for col, x in zip(columns, (0, 432)):
        out.paste(col, (x, 0))
    out.save(ROOT/'sante3-liens-planche.png')


if __name__ == '__main__':
    shots = {} if '--planche' in argv else None
    html = HTML.replace('prive.length?groupeLiens', 'true?groupeLiens') if '--injection' in argv else HTML
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=['--disable-background-networking'])
        for size in SIZES:
            if shots is not None:
                sante(browser, *size, shots=shots)
            run(browser, *size, html, shots)
        browser.close()
    if shots is not None:
        planche(shots)
