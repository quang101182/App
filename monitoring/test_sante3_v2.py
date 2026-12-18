"""Santé-3 sur les 11 lectures interceptées du banc Santé."""
from io import BytesIO
from sys import argv
from PIL import Image
from test_sante_v2 import Banc, HTML, NOMS, NOW, geometry, sync_playwright

SIZES = [(412, 915), (884, 1000), (1400, 900)]
DAYS = [f'2026-12-{i}' for i in range(12, 19)]
BOUNDS = [100, 200, 300, 500, 800, 1200, 2000, 5000, 10000]


def group(n, ms, op='transcribe', issue='succes', platform='mobile'):
    i = sum(ms >= b for b in BOUNDS)
    return dict(plateforme=platform, operation=op, issue=issue, somme_ms=n*ms,
                n=n, max_ms=ms, histogramme=[n if k == i else 0 for k in range(10)],
                p95_ms=[([0]+BOUNDS)[i], (BOUNDS+[None])[i]] if n else None)


def source():
    def family(n, rate):
        return dict(disponible=True, succes=n, echecs=0, usd=round(n*rate, 8), usd_par_appel=rate)

    month = dict(au=DAYS[-1], etat='complete',
                 mobile=dict(llm=family(3, .000191), traduction=family(2, .001)),
                 pc=dict(llm=family(0, .000191), traduction=family(0, .001)),
                 total_android=dict(complet=True, usd=.182573, raison=None))
    since = '2026-10-01'
    b4 = dict(depuis=since, hypothese='coût moyen par appel, constante datée',
              date_constantes=DAYS[-1], mois={'2026-12': month})
    b5 = dict(depuis=since, debut=DAYS[0], fin=DAYS[-1], disponible=True, bornes_ms=BOUNDS,
              jours={DAYS[0]: [group(1, 9000)], DAYS[1]: [group(9, 1000)],
                     DAYS[3]: [group(1, 12000, 'rewrite', 'echec', 'pc')],
                     DAYS[4]: [group(2, 400, 'correct')],
                     DAYS[6]: [group(2, 650, 'translate'), group(1, 150, issue='indetermine')]})
    details = {f'2026-12-{i:02}': dict(producteur='dk', u=.01,
               couverture=dict(depuis=since, facturables=1, chiffres=1, sans_prix=0, etat='complete'))
               for i in range(1, 19)}
    return dict(ok=True, version=1, fuseau='Europe/Paris', aujourdhui=DAYS[-1],
                apps=dict(dk=dict(producteur='dk', details=details, jours={
                    d: dict(mai2=dict(u=.01, n=1, s=360)) for d in details})),
                estimations=b4, latences=b5)


def capture(p, sel):
    box = p.locator(sel).bounding_box()
    box.update(x=0, width=p.viewport_size['width'])
    return Image.open(BytesIO(p.screenshot(full_page=True, clip=box,
        style='#dock,aside{visibility:hidden!important}'))).convert('RGB')


def run(browser, w, h, html=HTML, shots=None):
    b = Banc(browser, dict(width=w, height=h), html)
    loc = b.loc
    data = source()
    costs = {name: data if name == 'Android' else dict(data, estimations={}, latences={}) for name in NOMS}
    engine = dict(data=dict(ok=True, engine='mai2', sante=dict(groupes=[])), lu=NOW)
    def read(first=False):
        b.batch([engine]*4, first, couts=costs)
        geometry(b.p)
        return loc('#estimations').inner_text(), loc('#latences').inner_text()

    est, _ = read(True)
    assert not loc('#latences').evaluate('e=>e.open')
    loc('#latences summary').click()
    geometry(b.p)
    assert all(x in est for x in ('0,182573 $', '0,000573 $', '0,002 $', '0,001 $ par appel', '18/12/2026'))
    series = loc('.serie').first
    assert '1,8 s · n = 10' in series.inner_text() and 'Max 9 s · P95 · [5 s – 10 s[' in series.inner_text()
    assert series.locator('.mesure').nth(2).inner_text() == '14/12 · mesure absente', 'absence'
    assert '18/12 en cours' in series.inner_text()
    assert all(x in loc('#latences').inner_text() for x in (
        'Réécriture · PC · échec', 'P95 · ≥ 10 s', 'Correction', 'Traduction', 'indéterminé'))
    month = data['estimations']['mois']['2026-12']
    lat = data['latences']
    days = lat['jours']
    days[DAYS[4]].insert(0, group(2, 3000))
    days[DAYS[6]].insert(0, group(3, 500))
    days[DAYS[0]][0] = group(1, 8000)
    read()
    assert '8 s · n = 1' in series.inner_text() and 'Max 9 s' not in series.inner_text()
    assert series.locator('circle').count() == 4 and series.locator('line').count() == 1
    assert series.locator('svg').bounding_box()['width'] >= 280
    month.update(etat='partielle', total_android=dict(complet=False, usd=None, raison='b4_incomplet'))
    month['mobile']['llm'].update(disponible=False, succes=None, echecs=None, usd=None)
    days[DAYS[0]][0].update(histogramme=[0]*10, p95_ms=None)
    est, _ = read()
    assert 'Total : inconnu' in est and 'b4_incomplet' in est and 'Indisponible' in est and '0,000573' not in est
    assert series.inner_text().count('tranche indisponible') == 2, 'histogramme'
    days[DAYS[1]] = dict(etat='indisponible', groupes=days[DAYS[1]])
    days[DAYS[4]] = dict(etat='partielle', groupes=days[DAYS[4]])
    days[DAYS[5]] = [group(0, 0)]
    read()
    assert '13/12 · indisponible' in series.inner_text() and '16/12 · chiffres partiels' in series.inner_text()
    assert 'trafic nul' in series.inner_text() and not series.locator('line').count()
    lat.update(disponible=False, jours={})
    month['total_android']['raison'] = None
    est, text = read()
    assert 'raison non fournie' in est and 'Latences indisponibles · raison non fournie' in text
    lat.update(disponible=True, fin=DAYS[0])
    assert 'Réponse de latences invalide' in read()[1]
    # 7 histogrammes complets, avec 1 valeur haute sur 20 (rang 19).
    full = source()
    full['latences']['jours'] = {d: [group(3, 500)] for d in DAYS[:-1]}
    full['latences']['jours'][DAYS[-1]] = [group(1, 15000)]
    full['latences']['jours'][DAYS[0]] = [group(4, 500)]
    full['estimations']['mois']['2026-12']['total_android']['usd'] = .432173
    costs['Android'] = full
    est, _ = read()
    assert '0,432173 $' in est and '7/7 mesurés' in series.inner_text()
    assert '1,225 s · n = 20' in series.inner_text() and 'Max 15 s · P95 · [0,5 s – 0,8 s[' in series.inner_text()
    assert series.locator('line').count() == 6
    assert len(b.calls) == 77
    if shots is not None and w != 884:
        # Lot distinct de la planche, 2 séries et 1 trou.
        demo = source()
        demo['latences']['jours'] = {
            day: [group(3, ms), group(2, 1200+i*70, 'rewrite', 'succes', 'pc')]
            for i, (day, ms) in enumerate(zip(DAYS, [810, 920, None, 1750, 900, 630, 780])) if ms}
        costs['Android'] = demo
        read()
        shots[w] = [capture(b.p, s) for s in ('#estimations', '#latences')]
        assert len(b.calls) == 88
    b.close()
    print(w, len(b.calls), 'GET simulés, 0 débordement, 0 erreur JS, 0 requête imprévue')


if __name__ == '__main__':
    html = HTML
    if '--absence' in argv:
        html = html.replace("!g?'mesure absente'", "!g?'0 s'")
    if '--histogramme' in argv:
        html = html.replace("if(!lot.every(histogramme))return 'tranche indisponible'",
                            "if(!lot.every(histogramme))return 'P95 · 0 s'")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=['--disable-background-networking'])
        for size in SIZES:
            run(browser, *size, html)
        browser.close()
