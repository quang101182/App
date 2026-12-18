"""Preuve Azure sur la vraie page avec les 11 lectures interceptées."""
from datetime import datetime, timedelta
from sys import argv
from PIL import Image
from test_sante_v2 import Banc, EMPTY, HTML, NOM, NOW, ROOT, geometry, sync_playwright
from test_sante3_v2 import SIZES, capture

AUDIT = dict(date=NOW, regles_actives=8, regles_total=8, webhook_conforme=True,
             coupure_branchee=True, ressources_ok=True, alertes_30j=0,
             essai=dict(date='2026-11-01', blocage_s=[257, 267], reouverture_s=[14, 24]))
ROW = dict(nom=NOM, groupe='production', app='Android et PC', niveau='inconnu')
CALME = 'calme · aucune alerte reçue'
NON = 'Production · surveillance non prouvée'
OK = 'Production · surveillance vérifiée le '


def ancien(**delta):
    return dict(AUDIT, date=(datetime.fromisoformat(NOW)-timedelta(**delta)).isoformat())


def run(browser, w, h, html):
    b = Banc(browser, dict(width=w, height=h), html)
    engine = dict(data=dict(ok=True, engine='mai2', sante=dict(groupes=[])), lu=NOW)
    shots = []
    count = 0

    def lire(audit, row=ROW, autre=None):
        nonlocal count
        rows = [row, dict(ROW, nom='subwhisper-pro-mai', app='Pro', niveau='ok', at=NOW),
                dict(ROW, nom='perso-stt-mai', groupe='personnel', app='Usage personnel')]
        az = dict(ressources=rows, audits=dict(production=audit, personnel=autre))
        b.batch([engine]*4, count == 0, [az, *EMPTY[1:]])
        count += 1
        if count == 1:
            b.loc('#azure summary').click()
        geometry(b.p)
        assert len(b.calls) == count*11
        texte = b.loc('#infoAzure').inner_text()
        if autre is None:
            assert 'Personnel · surveillance non prouvée' in texte
        return texte

    def photo(sel='#infoAzure'):
        if '--planche' in argv and w == 412:
            b.p.evaluate('window.scrollTo(0,0)')
            shots.append(capture(b.p, sel))

    t = lire(AUDIT)
    assert OK+'18/12/2026 · 8 règles actives · webhook conforme · 0 alerte en 30 j' in t
    assert 'essai de coupure réel le 01/11/2026 (blocage en 4 min 17 à 4 min 27)' in t
    assert t.count(CALME) == 1 and not b.loc('#alertes .incident').count()
    assert b.loc('#infoAzure .gray').filter(has_text=CALME).count() == 1
    photo()
    assert NON+' · webhook non conforme' in lire(dict(AUDIT, webhook_conforme=False))
    photo()
    vieux = ancien(days=40)
    assert 'à revérifier · dernier audit le 08/11/2026' in lire(vieux)
    assert b.loc('#infoAzure .warn').count() == 1
    photo()
    assert OK+'13/11/2026' in lire(ancien(hours=840))
    assert 'à revérifier' in lire(ancien(hours=840, milliseconds=1))
    for audit, motif in [
        (None, ''), ('{', ''), (dict(AUDIT, date='illisible'), ''), (ancien(seconds=-1), ''),
        (dict(vieux, webhook_conforme=False), 'webhook non conforme'),
        (dict(AUDIT, regles_actives=7), '7 règles actives sur 8'),
        (dict(AUDIT, regles_actives=0, regles_total=0), '0 règles actives sur 0'),
        (dict(AUDIT, ressources_ok=False), 'ressources non conformes'),
        (dict(AUDIT, coupure_branchee=False), 'coupure non branchée'),
        (dict(AUDIT, essai=dict(AUDIT['essai'], reouverture_s=[])), ''),
        *(({k: v for k, v in AUDIT.items() if k != champ}, '') for champ in AUDIT),
    ]:
        t = lire(audit)
        assert NON in t and motif in t and OK not in t and CALME not in t and 'à revérifier' not in t, t
    t = lire(None, autre=dict(AUDIT, alertes_30j=2, essai=dict(AUDIT['essai'], date='2026-10-12', blocage_s=[70, 90])))
    assert NON in t and 'Personnel · surveillance vérifiée' in t and '2 alertes en 30 j' in t
    assert '12/10/2026 (blocage en 1 min 10 à 1 min 30)' in t and t.count(CALME) == 1
    t = lire(AUDIT, dict(ROW, niveau='rouvert', depuis=NOW, precedent=dict(niveau='coupe')))
    assert 'rouvert le 18/12 à 17:30 Paris' in t and CALME not in t and not b.loc('[data-az]').count()
    photo()
    for change in (dict(niveau='autre'), dict(app=''), dict(niveau='rouvert', depuis='?'), dict(at='?')):
        assert CALME not in lire(AUDIT, dict(ROW, **change))
    for niveau, at, attendu in [('alerte', NOW, 'Alerte le'), ('coupe', NOW, 'Coupure le'),
                                ('coupe', '?', 'Coupure · date inconnue')]:
        assert CALME not in lire(AUDIT, dict(ROW, niveau=niveau, at=at))
        assert attendu in b.loc('#alertes .incident').inner_text()
        assert b.loc('[data-az]').count() == int(niveau == 'coupe' and at == NOW)
        photo('#alertes')
    b.close()
    if shots:
        out = Image.new('RGB', (w, sum(im.height for im in shots)))
        y = 0
        for im in shots:
            out.paste(im, (0, y))
            y += im.height
        out.save(ROOT/'azure-v2-planche.png')
    print(w, count, 'cas,', len(b.calls), 'GET simulés, 0 débordement, 0 erreur JS, 0 requête imprévue')


if __name__ == '__main__':
    html = HTML
    if '--sabotage' in argv:
        html = html.replace('if(!a.webhook_conforme)', 'if(false)')
        assert html != HTML
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=['--disable-background-networking'])
        for size in SIZES:
            run(browser, *size, html)
        browser.close()
