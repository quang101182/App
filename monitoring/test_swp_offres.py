"""SubWhisper Pro : offre du 18/12/2026 (essai sans carte « try », pack 30 jours). Aucun accès au réseau réel.
Accueil, écran v2 et ancien écran doivent dire la même chose ; 3 sabotages doivent virer au rouge."""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright

ICI = Path(__file__).parent
BASE = 'https://quang101182.github.io/App/monitoring/'
NOW = datetime.now(timezone.utc)
j = lambda n: (NOW + timedelta(days=n)).isoformat()


def cle(email, plan, statut, exp=None, **k):
    u = dict(transcriptions=k.pop('tr', 0), translations=0)
    return dict(dict(key='x', email=email, plan=plan, lsStatus=statut, revoked=False, created=j(-9), expiresAt=exp, lastUsed=None,
                     subscriptionId=None, lsStatusCheckedAt=None, lsStatusAssumed=False, cancelAtPeriodEnd=False,
                     renewsAt=None, endsAt=None, usageMonth=u, usageTotal=u), **k)


CLES = [
    cle('a@client.fr', 'try', 'on_trial', j(3), tr=2), cle('b@client.fr', 'try', 'on_trial', j(1)),
    cle('c@client.fr', 'try', 'on_trial', j(-1), tr=1),                       # essai expiré, jamais révoqué
    cle('d@client.fr', 'pro', 'pack', j(20)), cle('e@client.fr', 'pro', 'pack', j(-2)),
    cle('f@client.fr', 'pro', 'active', j(-1), lsStatusCheckedAt=j(-1), subscriptionId='s', renewsAt=j(29), tr=1),  # abonné : fin d'essai passée
    cle('g@client.fr', 'pro', 'not_found', lsStatusCheckedAt=j(-90), subscriptionId='s'),
    cle('h@client.fr', 'pro', 'active', revoked=True, subscriptionId='s', lsStatusCheckedAt=j(-1)),
    cle('quang101182+swp@client.fr', 'pro', 'pack', j(20), tr=5), cle('p@example.com', 'try', 'on_trial', j(5), tr=5),
]
VUE = dict(generatedAt=NOW.isoformat(), customers_list=CLES, usage_this_month=dict(transcriptions=14, translations=0),
           site_visits=dict(total=10, today=1), duplicate_suspects={},
           limits_per_plan={k: dict(transcriptions=a, translations=b) for k, a, b in (('pro', 50, 500), ('trial', 10, 100), ('try', 2, 20))})
V2, ANCIEN = (ICI/'v2.html').read_text('utf-8'), (ICI/'monitoring-v2.html').read_text('utf-8')


def controle(b, v2=V2, ancien=ANCIEN):
    ctx = b.new_context(viewport=dict(width=476, height=752), timezone_id='Europe/Paris', service_workers='block')
    ctx.add_init_script("localStorage.setItem('monitoring_swp_token','banc')")

    def serve(r):
        u = r.request.url
        if u.startswith(BASE) and r.request.is_navigation_request():
            return r.fulfill(body=ancien if 'monitoring-v2' in u else v2, content_type='text/html')
        if 'swp/overview' in u:
            return r.fulfill(body=json.dumps(VUE), content_type='application/json',
                             headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*'})
        return r.abort()
    ctx.route('**/*', serve)

    def lire(adresse, attendu):
        p = ctx.new_page()
        p.goto(BASE + adresse)
        p.wait_for_function(attendu, timeout=8000)
        p.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)")
        t = p.locator('body').inner_text()
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'), adresse + ' déborde'
        chiffres = p.locator('#swp .metrics b').all_inner_texts() if adresse == 'v2.html' else None
        p.close()
        return t, chiffres
    try:
        _, n = lire('v2.html', "document.querySelectorAll('#swp .metrics b').length===3 && !document.querySelector('#swp .metrics').innerText.includes('inconnu')")
        assert n == ['2', '2', '4'], ('accueil : payants, essais, transcriptions hors tests', n)
        t, _ = lire('v2.html#swp', "document.querySelector('#sales')")
        plat = ' '.join(t.split())
        for s in ('Clés à vérifier · Polar 0', '2 / 5 · 40 %', 'Abonné 1', 'Pack 30 jours 1', 'Essai gratuit 2',
                  'Clé sans abonnement 1', 'Essai gratuit 7 jours', 'Ancien essai 14 jours'):
            assert s in plat, ('écran v2', s)
        assert plat.count('Expirée ') == 2, ('écran v2 : clés expirées', plat.count('Expirée '))
        t, _ = lire('monitoring-v2.html#swp', "document.body.innerText.includes('Clients en cours')")
        plat = ' '.join(t.split())
        assert 'Clients en cours · 5' in plat and 'fin d’essai' in plat and 'Pack 30 jours' in plat, 'ancien écran'
        assert 'quang101182' not in plat.split('Clients en cours')[1].split('Visites, conversion')[0], 'ancien écran : compte de test'
    finally:
        ctx.close()


with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=['--mute-audio'])
    controle(b)
    print('VERT : accueil, écran v2, ancien écran')
    for nom, v, a in (
        ('essai « try » ignoré', V2.replace("c.plan === 'try' || c.plan === 'trial'", "c.plan === 'trial'"), ANCIEN),
        ('expiration ignorée', V2.replace("if (passe(c.expiresAt)) return 'finie';", ''), ANCIEN),
        ('ancien écran sans normalisation', V2, ANCIEN.replace('map(cu => swpNormal(cu))', 'map(cu => cu)')),
    ):
        assert (v, a) != (V2, ANCIEN), 'sabotage sans effet : ' + nom
        try:
            controle(b, v, a)
        except AssertionError as e:
            print('ROUGE attendu :', nom, '->', str(e)[:110])
        else:
            raise SystemExit('SABOTAGE NON VU : ' + nom)
    b.close()
