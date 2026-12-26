"""Banc sans réseau. python -X utf8 test_dk_v2.py [--planche]"""
from collections import Counter
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from urllib.parse import quote
import sys

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from test_sante_v2 import DK, URL, CORS  # lanceur Windows invisible
from test_l0_p0_simule import donnees, funnel

ROOT = Path(__file__).resolve().parent
REF = ROOT.parents[1] / 'dictokey/conception/tdb/dk-v2'
HTML = (ROOT / 'v2.html').read_text('utf8')
PUBLIC = 'https://api-gateway-pro.quang101182.workers.dev/api/'
ISSUES = ['insere_declare', 'mis_de_cote_clavier', 'sans_champ', 'sans_connexion', 'secours_echec']
SIGNALS = ['clavier_revenu_vite', 'connexion_non_demarree']
MON = 'monitoring?period=7d&advanced=1'
FB = 'firebase-stats?period='
INITIAL = [MON, 'stats', 'devices', 'visit?page=dk', 'click?page=dk', 'playstore-stats',
           FB+'7d', FB+'28d', 'source-split', 'funnel?days=28', 'bienvenue?days=14',
           'stt-cout', 'stt-engine', 'insertions']


def insertions(devices, jour, counts):
    # Même forme que compter et lireInsertions, y compris les groupes clairsemés.
    total = dict(total=0, par_issue=Counter(), par_signal=Counter(), depuis=jour(29),
                 pages=2, par_version={}, par_modele={}, par_android={}, par_appareil={})
    out = {'insertions': total}
    for i, d in enumerate(devices):
        ident = d['deviceId']
        v = dict(deviceId=ident, total=0, par_issue=Counter(), par_signal=Counter(), evenements=[])
        out['insertions?device='+quote(ident)] = v
        numbers = [max(1, 54-i*4) if i < 16 else 0, 0, int(i == 3), 0, 0]
        if i == 0:
            numbers[1:] = counts
        for key, n in zip(ISSUES, numbers):
            for _ in range(n):
                signals = SIGNALS[:2 if v['total'] < 2 else 1] if (
                    i == 0 and sum(counts) and v['total'] < 4) else SIGNALS[:int(i == 1 and v['total'] < 2)]
                for obj in [v, total]:
                    obj['total'] += 1
                    obj['par_issue'][key] += 1
                    obj['par_signal'].update(signals)
                v['evenements'].append(dict(j=jour(1), i=key, s=signals, v=d['appVersion']))
                for axis, field in [('modele','deviceModel'), ('version','appVersion'),
                                    ('android','androidVersion'), ('appareil','deviceId')]:
                    total['par_'+axis].setdefault(d[field], Counter())[key] += 1
    return out


def jeu(k):
    now = datetime(2026, 12, 1 if k == 'd' else 18, 17, 42, tzinfo=timezone.utc)
    jour = lambda n: (now-timedelta(days=n)).date().isoformat()
    iso = lambda m: (now-timedelta(minutes=m)).isoformat()
    d = donnees()
    devices = []
    for i in range(38):
        ghost = i >= 36
        tier = 'pro' if i in (1, 12) else 'premium' if i % 9 == 0 else 'free'
        age = [2, 9, 24, 46, 87, 135][i] if i < 6 else i*i*18
        ident = f"TEST·{4 if i == 5 else i:03d}"+('B' if i == 5 else 'A')+'·fiction'
        devices.append(dict(deviceId=ident, deviceModel=['Pixel 9','Galaxy S24','Redmi Note 13','Pixel 8a','Galaxy A54'][i%5],
                            country=['FR','BE','CA','CH','DE'][i%5], androidVersion=str(16-i%3),
                            appVersion='2.83.1' if i%3 == 2 else '2.83.0', tier='free' if not i or ghost else tier,
                            effectiveTier=None if ghost or i == 35 else tier, effectiveTierAt=iso(age),
                            lastSeen=None if i == 35 else iso(age), createdAt=iso(age if ghost else age+1440*(i%11+2))))
        d['monitoring?device='+quote(ident)+'&period=30d'] = dict(device=ident, daily=[
            dict(date=jour(0), transcribe=dict(count=[54,43,83,27,25,11,6,4][i] if i < 8 else 0))])
    d['devices'] = dict(ok=True, count=39, devices=devices+[dict(deviceId='PC_fiction')])
    d.update(insertions(devices, jour, [1,3,2,1] if k == 'b' else [0]*4))
    mon = d[MON] = d.pop('monitoring')
    mon.update(dau=dict(daily=[dict(date=jour(0), by_platform=dict(mobile=20,pc=42))]),
               daily=[dict(date=jour(6-i), by_platform=dict(mobile=v)) for i,v in enumerate([219,256,207,301,315,282,296])],
               churn=dict(upgrades=0,downgrades=1,details=[{'deviceId':devices[7]['deviceId'],'ts':iso(2400),'from':'premium','to':'free'}]))
    mon['subscriptions_google'].update(as_of=jour(1),new_in_period=3)
    d['stt-cout'].update(aujourdhui=jour(0))
    d['playstore-stats']['aggregated'].update(last_data_date=jour(2))
    for name in ['visit','click']:
        d[name+'?page=dk'] = d.pop(name)
    d['bienvenue?days=14'] = d.pop('bienvenue')
    # v2-1.10.0 : même forme que bilanDemandes (dictokey/gateway/src/ask_events.js)
    vide = lambda: dict(personnes_sollicitees=0, personnes_avec_choix=0, evenements={}, reponses={}, choix_par_surface={})
    d['demandes?days=30'] = dict(depuis=jour(29), total=11, demandes=dict(leave=vide(), limit=vide(),
        rate=dict(personnes_sollicitees=4, personnes_avec_choix=3, evenements=dict(shown=4,answer=1,later=1,never=1), reponses=dict(oui=1), choix_par_surface=dict(bubble=2,keyboard=1)),
        source=dict(personnes_sollicitees=2, personnes_avec_choix=1, evenements=dict(shown=2,closed=1,answer=1), reponses=dict(youtube=1), choix_par_surface=dict(panel=1))),
        evenements=[dict(appareil='a:1', demande='source', evenement='answer', valeur='youtube', surface='panel', n=1, jour=jour(0), version='2.84.2', modele='<b>Fold</b>', android='17')])
    d['rtdn-log?days=14'] = dict(ok=True, configured=True, days=14,total_events=2,daily=[
        dict(date=jour(i), count=1, events=[dict(ts=iso(m),notificationType=t, action=a)])
        for i,m,t,a in [(0,115,2,'prolongé'),(2,3400,3,'demande utilisateur')]])
    d['recettes']['ecritures'] = [dict(date=jour(3),source='Google',montant=4.99,estime=True),
                                  dict(date=jour(5),source='Google',montant=9.99,estime=False)]

    def window(n, age):
        return dict(tentatives=n, succes=n, echecs_techniques=0, quotas_fournisseur=0,
                    indetermines=0, refus_internes={}, dernier_succes_at=iso(age) if n else None, derniere_erreur=None)

    d['stt-engine'].update(ok=True,garde=dict(coupe=None,qualite_collecte='observee'),sante=dict(
        fuseau='Europe/Paris', couverture=dict(depuis=iso(3000),etat='observee'),
        fenetres={'aujourdhui':dict(debut=jour(1)+'T23:00:00Z',fin=jour(0)+'T23:00:00Z'),
                  '30min':dict(debut=iso(30),fin=iso(0))},
        groupes=[{'plateforme':p,'moteur':name,'aujourdhui':window(n,m),'30min':window(r,m),'hier':window(0,0)}
                 for p,name,n,r,m in [('mobile','groq',239,13,2),('mobile','openai',47,4,6),('pc','groq',100,9,4)]]))
    for n, values in [(7,[(29,13),(17,8),(9,4),(3,1)]),(14,[(61,27),(36,17),(17,8),(8,2)]),
                      (28,[(122,54),(76,36),(38,16),(8,2)])]:
        f = funnel(n)
        f['fetched_at'] = iso(7)
        paths = f['funnels']
        def set_rows(key, names, series):
            item = paths[key]
            item['rows'] = [dict(step=f'{i}. {label}',users=count,**({'breakdown':name} if name else {}))
                            for name,nums in zip(names,series)
                            for i,(label,count) in enumerate(zip(item['steps'],nums),1)]
        set_rows('premiere_dictee',['RESERVED_TOTAL','Recherche','Accès direct','Réseaux sociaux'],values)
        set_rows('accueil_essai',[None],[[122,79,61,56,41]])
        set_rows('accueil_bulle',[None],[[122,34,29,24,19]])
        set_rows('accueil_clavier',[None],[[122,45,42,37,29]])
        set_rows('accueil_bulle_version',['2.83.0','2.82.0'],[[26,22,18,14],[8,7,6,5]])
        set_rows('tuto_p1',['Google','Samsung'],[[15,13],[16,14]])
        set_rows('tuto_p2',['Google','Samsung'],[[13,12,10],[14,13,12]])
        d['funnel?days='+str(n)] = f
    for n in [7,28]:
        fb = donnees()['firebase-stats']
        a = fb['aggregated']
        a.update(top_countries=[dict(country=c,active_users=v) for c,v in [('France',67),('Belgique',12),('Canada',8)]],
                 usage_fonctions=[dict(feature=f,source=s,count=v,users=1) for f,s,v in [
                     ('Réécriture','Bulle',46),('Réécriture','Clavier',28),('Réécriture','Inconnue',2),
                     ('Traduction','Clavier',26),('Traduction','Bulle',6)]],
                 d28=dict(active_users=174,new_users=122), questions_depart=[],questions_depart_detail=[],
                 acquisition_channels=[dict(channel='Recherche',sessions=291),dict(channel='Direct',sessions=182)],
                 attribution_v2617=dict(install_source=[dict(source='recherche',users=48),dict(source='site',users=17)],
                                        install_content=[dict(content='guide',users=11),dict(content='vidéo',users=6)]),
                 decouverte=[dict(source='Recherche',count=26),dict(source='Proche',count=13)])
        a['events'].update(premium_purchase=dict(users=2,count=3),premium_restored=dict(users=1,count=1),
                           app_remove=dict(users=9,count=10 if n==7 else 39),acquisition_ask_shown=dict(count=78))
        for key,event,codes,values in [
            ('depart','leave','works_badly setup_hard just_testing other_tool no_occasion other skip ailleurs',
             [24,2,1,3,1,0,1,1,0] if n==7 else [89,7,5,12,4,3,4,2,1]),
            ('limite','limit','too_expensive enough unclear_value not_tried_enough ailleurs',
             [12,2,4,1,0,0] if n==7 else [42,8,11,3,4,1])]:
            a['events'][event+'_ask_shown'] = dict(count=values[0])
            a['questions_depart'].extend(dict(question=key,reponse=c,count=v) for c,v in zip(codes.split(),values[1:]) if v)
        d[FB+str(n)+'d'] = fb
    if k=='c':
        for key in [FB+'7d',FB+'28d','funnel?days=28']:
            d[key] = dict(ok=False)
    return now, d, jour

PNG=__import__('base64').b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+A8AAAEBAQBeLvajAAAAAElFTkSuQmCC')

def run(browser, w, h, k, shots):
    now, data, jour = jeu(k)
    p = browser.new_page(viewport=dict(width=w,height=h), timezone_id='Europe/Paris', service_workers='block')
    p.set_default_timeout(5000)
    p.clock.set_fixed_time(now)
    p.add_init_script("localStorage.setItem('monitoring_admin_token',crypto.randomUUID())")
    errors, requests, outside, flags = [], [], [], []
    p.on('pageerror',lambda e: errors.append(e.stack))
    p.on('console',lambda m: errors.append(m.text) if m.type=='error' else None)

    def serve(route):
        req = route.request
        if req.url==URL:
            return route.fulfill(content_type='text/html; charset=utf-8',body=HTML)
        if req.url.startswith('https://flagcdn.com/20x15/'):   # v2-1.7.2 : drapeaux en image (comme l'ancienne page), servis localement
            flags.append(req.url.rsplit('/',1)[-1])
            return route.fulfill(content_type='image/png',body=PNG)
        base = DK if req.url.startswith(DK) else PUBLIC
        key = req.url.removeprefix(base)
        if (req.method!='GET' or key not in data or (base==PUBLIC)!=(key in INITIAL[3:5])
                or ('authorization' in req.headers)!=(base==DK)):
            outside.append(key.split('?')[0])
            return route.abort()
        requests.append(key)
        route.fulfill(json=data[key],headers=CORS)

    p.route('**/*',serve)
    loc, js = p.locator, p.evaluate
    p.goto(URL+'#dk')
    def ready():
        try:
            p.wait_for_function("document.querySelector('#dkRefresh')?.disabled===false")
        except Exception:
            print(errors,outside,requests)
            raise
        js('document.fonts.ready')
        assert not errors and not outside,(errors,outside)

    def refresh():
        js("document.querySelector('#dkRefresh').click()")
        ready()

    def geometry():
        bad = js("""[...document.querySelectorAll('*')].filter(e=>e.clientWidth &&
            (e.scrollWidth>e.clientWidth+1 || e.getBoundingClientRect().right>innerWidth+1 ||
            e.getBoundingClientRect().left < -1)).map(e=>[e.tagName,e.id,e.className,e.scrollWidth,e.clientWidth])""")
        assert not bad,bad

    def arrival():
        assert loc('#devices').evaluate('e=>e.open'),'Appareils fermé'

    def missing():
        assert '1ʳᵉ dictée · indisponible' in loc('#verdict').inner_text(),'GA4 remplacé par 0'
        assert loc('#active').inner_text()=='20'

    def sabotage(selector,field,value,test):
        test()
        node=loc(selector)
        old=node.evaluate('(e,k)=>e[k]',field)
        node.evaluate('(e,[k,v])=>e[k]=v',[field,value])
        try:
            test()
        except AssertionError as e:
            print(w,'ROUGE',e)
        else:
            raise AssertionError('Sabotage ignoré')
        node.evaluate('(e,[k,v])=>e[k]=v',[field,old])
        test()
        print(w,'VERT restauré')

    ready()
    assert Counter(requests)==Counter(INITIAL),requests
    arrival()
    assert loc('#active').inner_text()=='20' and loc('#success').inner_text()=='286'
    assert loc('#count').inner_text()=='36 Android hors fantômes'
    assert loc('#filters label').all_inner_texts()==['Pro 2','Premium 4','Free 30','Fantômes 2']
    assert loc('#dkStatus').inner_text().startswith(('11' if k=='c' else '13')+' / 13')
    for s in ['Mobile · passerelle · jour UTC','Mobile · jour de Paris','01:00 Paris','00:00 Paris']:
        assert s in loc('#hero').inner_text(),s
    expected = {'b':('Insertions en échec · Premium','Intervenir · ouvrir Pixel 9','7 sur cet appareil · 8 échecs'),
                'c':('Transcription OK · GA4 indisponible','Données insuffisantes · vérifier GA4','1 échec')}
    for s in (*expected.get(k,('Transcription opérationnelle','Surveiller · parcours d’activation','1 échec')),
              'au total · bulle · 30 j UTC','indisponible · 28 j clos' if k=='c' else '54 / 122 · 44,26 % · 28 j clos'):
        assert s in loc('#verdict').inner_text(),loc('#verdict').inner_text()
    assert 'v2-1.10.3' in loc('#date').inner_text()
    assert 'accès privé' in loc('#reads').text_content()
    assert not loc('dialog a[href="monitoring-v2.html#dk"]').count()   # v2-1.7.2 : bascule, plus d'accès à l'ancien écran
    assert not loc('#scenario').count()
    assert loc('#rest > details > summary').all_text_contents()==['Activation et usage','Notes et questions · choix reçus','Abonnements et départs','Canaux et Play']
    if k=='e':
        loc('#q').fill('introuvable')
        assert 'Aucun résultat' in loc('#list').inner_text()
    if k=='d':
        assert '1er jour · comparaison mensuelle impossible' in loc('#subs').text_content()
    if k=='c':
        assert 'Fichier reçu' in loc('#play').text_content()
    if k=='b':
        assert '7 échecs déclarés' in loc('#dev0 .badge').inner_text()
    geometry()
    bounds=loc('#hero .duo,#verdict,#devices>summary,'+('#list p' if k=='e' else '#dev0')).evaluate_all("""
      els=>els.map(e=>{const b=e.getBoundingClientRect()
        return [Math.floor(b.y),Math.ceil(b.bottom),e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))]})""")
    limit=h if w==1400 else loc('#dock').bounding_box()['y']
    print(w,k,bounds,limit)
    assert js('scrollY')==0 and len(bounds)==4 and all(0<=a<b<=limit and hit for a,b,hit in bounds)
    if w!=884 and k in 'ab':
        shots[w,k]=Image.open(BytesIO(p.screenshot())).convert('RGB')
    if k=='c':
        sabotage('#verdict small:last-child','textContent','1ʳᵉ dictée · 0 · 28 j clos',missing)
    if k=='a':
        # v2-1.7.2 : nuit calme (0 tentative en 30 min, données lues) ⇒ « Transcription calme », jamais « inconnue »
        avant=[dict(x['30min']) for x in data['stt-engine']['sante']['groupes']]
        for x in data['stt-engine']['sante']['groupes']:
            x['30min'].update(tentatives=0,succes=0,echecs_techniques=0)
        refresh()
        assert 'Transcription calme' in loc('#verdict').inner_text() and 'inconnue' not in loc('#verdict').inner_text(),loc('#verdict').inner_text()
        for x,v in zip(data['stt-engine']['sante']['groupes'],avant): x['30min']=v
        refresh()
        assert 'Transcription opérationnelle' in loc('#verdict').inner_text(),loc('#verdict').inner_text()
        ecarts=p.evaluate("[...document.querySelectorAll('.device')].filter(d=>d.offsetParent).map(d=>{const c=d.getBoundingClientRect(),b=d.querySelector('.pill').getBoundingClientRect(),t=d.querySelector('summary small').getBoundingClientRect();return [Math.round(c.right-b.right),Math.round(c.right-t.right),Math.round(b.width)]})")
        assert ecarts and all(abs(e[0]-ecarts[0][0])<=1 and abs(e[1]-ecarts[0][1])<=1 and abs(e[2]-ecarts[0][2])<=1 for e in ecarts),ecarts   # v2-1.9.0 : offre et durée en colonnes
        # v2-1.9.0 : juste après minuit UTC, jour sans utilisateur = {date, count:0} SANS by_platform ⇒ 0, et la source reste lue
        garde_dau=data[MON]['dau']['daily'][0]
        data[MON]['dau']['daily'][0]=dict(date=garde_dau['date'],count=0)
        refresh()
        assert loc('#active').inner_text()=='0',loc('#active').inner_text()
        assert 'Monitoring' not in loc('#status').inner_text(),loc('#status').inner_text()
        data[MON]['dau']['daily'][0]=garde_dau
        refresh()
        assert 'Réécriture76' in loc('#usage').text_content()
        count=sum(d['createdAt'][:7]==jour(0)[:7] and d['createdAt'][:10]<=jour(1)
                  for d in data['devices']['devices'][:36])
        assert f'3 / {count}' in loc('#subs').text_content()
        print(w,'estimation mensuelle',3,count)
        assert '1 / 1' in loc('#subs').text_content()
        assert '24 / 89' in loc('#subs').text_content()
        assert '291' in loc('#play').text_content()
        assert loc('#dev0').inner_text().endswith('54 déclarations · 30 j UTC')
        sabotage('#devices','open',False,arrival)
        loc('#devices>summary').click()
        refresh()
        assert not loc('#devices').evaluate('e=>e.open')
        loc('#devices>summary').click()
        data['insertions']=insertions(data['devices']['devices'][:-1],jour,[0,6,0,0])['insertions']
        refresh()
        assert '7 échecs' in loc('#metric').inner_text() and '6 échecs' in loc('#dev0').inner_text()
        assert 'Intervenir' in loc('#verdict').inner_text()
        data.update(insertions(data['devices']['devices'][:-1],jour,[0,6,0,0]))
        data[FB+'7d']=dict(ok=False)
        refresh()
        assert '1 partielle' in loc('#dkStatus').inner_text()
        assert '54 / 122' in loc('#verdict').inner_text() and 'Intervenir' in loc('#verdict').inner_text()
        assert '7 j indisponibles' in loc('#subs').text_content() and '174' in loc('#play').text_content()
        data['stt-engine']['sante']['couverture']['depuis']=now.isoformat()
        refresh()
        assert loc('#success').inner_text()=='Indisponible'
        loc('#verdict button').click()
        loc('#dev0 .identity').wait_for()
        assert loc('#dev0 .identity').inner_text()=='TEST·000A·fiction'
        assert 'Sans champ6 / 60' in loc('#dev0').text_content()
        loc('#q').fill('test·004')
        assert loc('.device').count()==2
        loc('#reset').click()
        assert loc('.device').count()==2
        loc('#q').fill('')
        loc('#expand').click()
        p.wait_for_function("document.querySelector('#progress').textContent.includes('12 / 12')")
        assert loc('.device[open]').count()==12
        geometry()
        p.keyboard.press('Escape')
        assert not loc('.device[open]').count()
        loc('#pages button').last.click()
        assert '2 / 3' in loc('#pages').inner_text()
        loc('#usage>summary').click()
        loc('#period').select_option('7')
        p.wait_for_function("document.querySelector('#funnel').textContent.includes('13 / 29')")
        loc('#period').select_option('14')
        p.wait_for_function("document.querySelector('#funnel').textContent.includes('27 / 61')")
        js("document.querySelectorAll('#rest details').forEach(e=>e.open=true)")
        loc('#axisChoice').select_option('Marque')
        p.wait_for_function("document.querySelector('#receipts').textContent.includes('4,99') && document.querySelector('#rtdn').textContent.includes('prolongé')")
        assert 'Samsung' in loc('#axis').inner_text()
        geometry()
        assert len(set(requests))==43,len(set(requests))
        # v2-1.10.2 : rien d'illisible à l'écran (dates perdues, codes bruts), et l'étape trompeuse retirée
        x = js("document.querySelector('#rest').textContent")
        for interdit in ['lecture le Date inconnue', 'Lecture le Date inconnue', 'degradee', '(not set)', 'Vraie dictée', '1 utilisateurs']:
            assert interdit not in x, interdit
        assert 'Renouvelé' in x and 'Résilié' in x
        # v2-1.10.0 : choix reçus par la passerelle ; lu à l'ouverture seulement, modèle échappé (contrat cassé : test_demandes_v2.py)
        js("document.querySelector('#demandes').open=true")
        p.wait_for_function("document.querySelector('#demandes').textContent.includes('YouTube')")
        x = js("document.querySelector('#demandes').innerText.replace(/\\s+/g,' ')")
        for attendu in ['Personnes ayant choisi 3 / 4 · 75 %', '« Noter » touché 1', 'Fermée sans choix 1', 'YouTube 1 · 100 %', 'Pop-up de la bulle 2', 'Personne n’a encore été sollicité.']:
            assert attendu in x, (attendu, x)
        assert js("document.querySelector('#demandes').scrollWidth<=document.querySelector('#demandes').clientWidth+1") and not js("!!document.querySelector('#demandes b')")
        print(w,'mutation 1 → 7, fiche 6, Intervenir, GA4 partielle, 43 routes avec paramètres')
        assert '83 dictées' in loc('#activity').text_content()
        assert len(requests)==14*9+29,Counter(requests)
        loc('#pages button').first.click()
        loc('#sort').select_option(index=2)
        assert loc('.device').first.get_attribute('id')=='dev0'
        loc('#filters label').last.click()
        assert '38 résultats' in loc('#matches').inner_text()
        loc('#filters label').nth(1).click()
        assert '34 résultats' in loc('#matches').inner_text()
        p.reload()
        ready()
        arrival()
        assert '32 résultats' in loc('#matches').inner_text()
        loc('#reset').click()
        assert '36 résultats' in loc('#matches').inner_text()
        devices=data['devices']
        data['devices']=dict(ok=False)
        refresh()
        assert loc('#count').inner_text()=='Indisponible'
        assert 'Intervenir' in loc('#verdict').inner_text()
        loc('#verdict button').click()
        loc('#dev0 .identity').wait_for()
        assert 'Sans champ6 / 60' in loc('#dev0').text_content()
        data['devices']=devices
        data['insertions']['par_modele']={}
        refresh()
        assert '7 échecs' in loc('#metric').inner_text()
        assert 'ModèleIndisponible' in loc('#diagnosis').text_content()
        data[FB+'7d']=donnees()['firebase-stats']
        data[FB+'7d']['errors']={'top_countries':'indisponible'}
        refresh()
        assert 'France19' not in loc('#usage').text_content()
        assert 'app_remove4 utilisateurs' in loc('#subs').text_content()
        data['insertions']['total']+=1
        data['stt-engine']['garde']['coupe']=dict(at=now.isoformat(),heures=20,seuilHeures=20)
        refresh()
        assert loc('#metric').inner_text().startswith('Indisponible')
        assert 'Transcription coupée' in loc('#verdict').inner_text()
        assert 'Bulle · indisponible' in loc('#dev0').inner_text()
        del data[MON]['dau']
        data['stt-engine']['garde']['coupe']=None
        g=data['stt-engine']['sante']['groupes'][0]
        g['30min'].update(tentatives=2,succes=0,echecs_techniques=2,dernier_succes_at=None,
                          derniere_erreur=dict(at=now.isoformat(),origine='groq',cause='reseau',statut_initial=503))
        refresh()
        assert loc('#active').inner_text()=='Indisponible'
        assert 'Panne de transcription' in loc('#verdict').inner_text()
        js("localStorage.removeItem('monitoring_admin_token')")
        requests.clear()
        refresh()
        assert sorted(requests)==sorted(INITIAL[3:5])
        assert not loc('.device').count() and 'TEST·' not in loc('#dk').text_content()
        print(w,'axes isolés, incohérence rejetée, coupure, panne, préférence, accès absent OK')
    assert flags and all(f.endswith('.png') and len(f)==6 for f in flags),flags   # v2-1.7.2 : drapeaux en image
    assert not errors and not outside,(errors,outside)
    p.close()


def planche(shots):
    out=Image.new('RGB',(2820,2830),'#191816')
    draw=ImageDraw.Draw(out)
    for i,k in enumerate('ab'):
        for w,x,y in [(412,560+i*850,0),(1400,0,940+i*945)]:
            for j,im in enumerate([Image.open(REF/f'{w}-{k}.png'),shots[w,k]]):
                left=x+j*(w+10)
                draw.text((left+5,y+4),f"{k.upper()}   {w} px   "+['MAQUETTE','RENDU'][j],fill='white')
                out.paste(im,(left,y+22))
    out.save(ROOT/'dk-v2-planche.png')


if __name__=='__main__':
    shots={}
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,args=['--disable-background-networking'])
        print(browser.version)
        for w,h in [(412,915),(884,1000),(1400,900)]:
            for k in 'abcde':
                run(browser,w,h,k,shots)
            print(w,'5 situations · 0 débordement · 0 erreur JS · 0 requête hors simulation')
        browser.close()
    if '--planche' in sys.argv:
        planche(shots)
