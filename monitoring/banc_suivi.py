"""Banc commun PC, Pro et Acquisition. Aucun accès au réseau réel."""
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from test_sante_v2 import URL, HTML, APIS, CORS, COUTS, EXTRA

ROOT = Path(__file__).parent.resolve()
NOW = datetime(2026, 12, 18, 17, 42, tzinfo=timezone.utc)
PC = APIS[1].split('stt-engine')[0]
PRO = APIS[2].split('stt-engine')[0]
L, U, S = PC+'licences', PC+'usage?jours=30', PRO+'swp/overview'
W = 'https://se7enai-chat.quang101182.workers.dev/api/leads_stats'
GH = 'https://api.github.com/repos/quang101182/ondine-releases/releases'
PAST = URL.replace('v2.html', 'data/ondine-downloads.json?t='+str(int(NOW.timestamp()*1000)))
LEVELS = ['Aucun incident', 'Surveiller', 'Données insuffisantes', 'Intervenir']


def engine(failure):
    w = dict(tentatives=3, succes=0 if failure else 3, echecs_techniques=3 if failure else 0,
             dernier_succes_at='2026-12-18T17:05Z', quotas_fournisseur=0, indetermines=0,
             refus_internes={}, derniere_erreur=dict(at='2026-12-18T17:40Z', origine='groq',
                                                    cause='http', statut_initial=503) if failure else None)
    group = dict(moteur='groq', aujourdhui=w, hier=w, **{'30min': w})
    return dict(ok=True, engine='groq', moteurs=[dict(id='groq')], errors_today=w['echecs_techniques'],
                garde=dict(prise_en_charge=True, seuil_s=100, retenu_s=5),
                sante=dict(groupes=[group], couverture=dict(etat='observee')))


def counter(t, slug):
    return PRO.replace('/admin/', '/api/')+t+'?page='+slug


def fixture(view, k):
    if view == 'pc':
        licences = [dict(creeLe='2026-'+day, actif=i<2, payant=False, raison='annulee_et_terminee' if i==2 else 'essai',
                         jusquA='2026-11-11' if i==2 else None) for i,day in enumerate(['12-14','11-03','08-11'])]
        serie = [dict(jour=(NOW-timedelta(days=i)).date().isoformat(), appels=1, mots=2, audioSec=1, appareils=1)
                 for i in reversed(range(30))]
        return {APIS[1]:engine(k=='b'), L:None if k=='c' else dict(ok=True, version='1.8.2', licences=licences, total=3),
                U:None if k=='d' else dict(ok=True, jours=30, serie=serie, total=dict(appels=30,mots=60,audioSec=30,appareilsUniques=1),
                                          cout=dict(total=1,stt=1,llm=0))}
    if view == 'swp':
        keys = [dict(plan='trial' if i==2 else 'pro', revoked=i==3, created='2026-'+day,
                     email='Démo' if i!=4 else chr(64)+'example.', lsStatusAssumed=False,
                     lsStatus='on_trial' if i==2 else 'active', lastUsed=last, lsStatusCheckedAt=None if i==0 and k=='b' else checked,
                     endsAt='2026-11-05' if i==3 else None, expiresAt='2026-12-22' if i==4 else None)
                for i,(day,last,checked) in enumerate([
                    ('12-08','2026-12-18T15:34Z','2026-12-18T14:10Z'),('10-09','2026-12-17T09:17Z','2026-12-17T18:42Z'),
                    ('12-16','2026-12-17T18:07Z','2026-12-16T07:30Z'),('09-03',None,None),('12-15',None,None)])]
        return {APIS[2]:engine(k=='c'), S:None if k=='d' else dict(customers_list=keys,generatedAt='2026-12-18T17:39Z',
                limits_per_plan=dict(trial=dict(transcriptions=10,translations=5),pro=dict(transcriptions=300,translations=150)),
                site_visits=dict(total=12,today=3),usage_this_month=dict(transcriptions=5,translations=2))}
    out = {counter(t,s):dict(page=s, total=23,today=1,by_src={},by_btn_all={},
                              erreurs=['by_btn_all'] if (k,t,s)==('c','click','swp') else [])
           for s in ('se7','dk','swp','sv','lnk') for t in ('visit','click')}
    out[W] = dict(ok=True,total=0 if k=='d' else 12,awaiting=int(k=='b'),acks_sent=0 if k=='d' else 11,
                  by_type={} if k=='d' else dict(early=5,custom=2,support=2,formation=2,other=1))
    out[GH] = [dict(tag_name='v1.'+str(2-i),draft=False,prerelease=False,published_at='2026-'+day+'T12:00Z',
                    assets=[dict(id=2*i+j,name='demo.'+['exe','zip'][j],download_count=n) for j,n in enumerate(counts)])
               for i,(day,counts) in enumerate([('12-10',[30,7]),('10-25',[45,12]),('08-02',[43])])]
    out[PAST] = dict(snapshots=[dict(date='2026-12-17',taken_at='2026-12-17T23:59Z',public_total=137 if k=='d' else 132)])
    return out


def run(view, matrix, loss):
    shots = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True,args=['--disable-background-networking'])
        print(browser.version)
        for width,height in [(412,915),(884,1000),(1400,900)]:
            check(browser,view,matrix,loss,width,height,shots)
        browser.close()
    board = Image.new('RGB',(3648,1880),'#151412')
    draw = ImageDraw.Draw(board)
    for i,k in enumerate('ab'):
        for w,x in [(412,0),(1400,836)]:
            ref = ROOT.parents[1]/'dictokey'/'conception'/'tdb'/(view+'-v2')/f'{w}-{k}.png'
            for j,img in enumerate([Image.open(ref),shots[w,k]]):
                pos = x+j*(w+5), i*940
                draw.text(pos,f'{k.upper()}    {w} px    '+['MAQUETTE','RENDU'][j],fill='white')
                board.paste(img,(pos[0],pos[1]+20))
    board.save(ROOT/(view+'-v2-planche.png'))


def check(browser,view,matrix,loss,w,h,shots):
    p = browser.new_page(viewport=dict(width=w,height=h), timezone_id='Europe/Paris',service_workers='block')
    p.set_default_timeout(4000)
    p.clock.set_fixed_time(NOW)
    p.add_init_script("if(location.protocol==='https:')for(const k of ['dkpc','swp','admin','st'])localStorage.setItem('monitoring_'+k+'_token',crypto.randomUUID())")
    errors, unexpected, calls, held = [], [], [], []
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.on('console',lambda m: errors.append(m.text) if m.type=='error' else None)
    loc,js = p.locator,p.evaluate
    target = URL+'#'+('dkpc' if view=='pc' else view)
    delay = None

    def send(r,value):
        r.fulfill(json=value if value is not None else dict(ok=False),headers=CORS)

    def serve(r):
        req = r.request
        if req.url==URL and req.is_navigation_request():
            return r.fulfill(body=HTML,content_type='text/html')
        if req.url not in responses or req.method!='GET' or ('/admin/' in req.url)!=('authorization' in req.headers):
            unexpected.append(req.url)
            return r.abort()
        calls.append(req.url)
        if req.url==delay:
            held.append(r)
        else:
            send(r,responses[req.url])

    p.route('**/*',serve)

    def ready():
        p.wait_for_function("document.querySelector('#reads')?.children.length && !document.querySelector('#reads').textContent.includes('En attente')")
        assert sorted(calls)==sorted(responses), (calls,unexpected)
        assert not errors and not unexpected,(errors,unexpected)

    def geometry():
        bad = js("""[...document.querySelectorAll('#suivi, #suivi *')].filter(e=>{
            const b=e.getBoundingClientRect()
            return b.width && (b.x<-.1 || b.right>innerWidth+.1 || e.clientWidth && e.scrollWidth>e.clientWidth)
        }).map(e=>[e.tagName,e.id,e.scrollWidth,e.clientWidth])""")
        assert not bad and js('document.documentElement.scrollWidth===innerWidth'),bad

    def arrival(expected):
        opened = loc('#suivi .block[open]').evaluate_all('els=>els.map(e=>e.id)')
        assert opened==[expected],opened

    def verify(expected):
        level,opened,cause,title,action,n = expected
        arrival(opened)
        values = [loc('#'+s).inner_text().strip() for s in ('level','reason','action','number')]
        assert values[0]==LEVELS[level] and title in values[1] and action in values[2] and n==values[3],values
        assert loc('#verdict').get_attribute('data-cause')==cause
        assert 'v2-1.10.4' in loc('#date').inner_text()
        assert 'simulé' not in loc('#suivi').text_content()
        assert loc('#reads .line').count()==len(responses)
        assert all('18:4' in s for s in loc('#reads .line').all_text_contents())
        assert loc('#suivi details[open]').count()==1
        if view!='pc':
            nbad = sum(v is None or bool(isinstance(v,dict) and v.get('erreurs')) for v in responses.values())
            assert f'{len(responses)-nbad} / {len(responses)}' in loc('#access').inner_text()

    def sabotage(selector,attr,value,test):
        test()
        el=loc(selector).element_handle()
        old=el.evaluate('(e,k)=>e[k]',attr)
        el.evaluate('(e,[k,v])=>e[k]=v',[attr,value])
        try:
            test()
        except AssertionError:
            print(w,'ROUGE',selector)
        else:
            raise AssertionError('sabotage ignoré')
        el.evaluate('(e,[k,v])=>e[k]=v',[attr,old])
        test()
        print(w,'VERT restauré')

    for k,expected in zip('abcd',matrix):
        calls.clear()
        responses=fixture(view,k)
        p.goto('about:blank')
        p.goto(target)
        ready()
        verify(expected)
        geometry()
        body=loc('#suivi').text_content()
        if view=='pc':
            if k!='c':
                assert all(s in body for s in ['14/12/2026','03/11/2026','11/08/2026','11/11/2026','20 appareils','1.8.2'])
            if k!='d':
                assert '19/11/2026 – 18/12/2026' in body
            assert 'Ventes' not in body
        if view=='swp' and k!='d':
            assert ('1 / 3 · à confirmer' if k=='b' else '2 / 3 · 66,67 %') in body
            assert 'part payante du parc actuel, pas un taux de conversion' in body
            assert '18/12/26 16:34' in body and '18:39' in body
            assert 'Vitrine en panne' not in body
        if view=='acq':
            assert loc('#hero .measure small').inner_text() == 'Demandes sans réponse enregistrée'
            assert 'Une réponse ne compte que si la demande a été marquée comme répondue ; les réponses envoyées par e-mail ne sont pas détectées.' in loc('#verdict').inner_text()
            assert 'caisse' not in body.lower() and 'Résultats' not in body
            assert '23:59 UTC' in body
            assert '137' in body and '3 versions · 5 fichiers' in body
            assert ('UTC0' if k=='d' else 'UTC+5') in body
            assert loc('#pages .line span:last-child').all_text_contents()==['23']*7+['Indisponible' if k=='c' else '23']
        if w==412:
            limit=loc('#dock').bounding_box()['y']
            for sel in ['#suivi header','#hero','#access','#health','#suivi .block[open]>summary','#suivi .block[open] .box']:
                b=loc(sel).first.bounding_box()
                end=b['y']+b['height']
                assert js('scrollY')==0 and 0<=b['y']<end<=limit,(k,sel,b,limit)
            print(k,round(end,1),limit)
        if k in 'ab' and w!=884:
            shots[w,k]=Image.open(BytesIO(p.screenshot())).convert('RGB')
        if k=='a':
            sabotage('#suivi .block:not([open]) >> nth=0','open',True,lambda:arrival(expected[1]))
            ix={'pc':2,'swp':1,'acq':1}[view]
            changed=fixture(view,'abcd'[ix])
            assert sum(changed[key]!=value for key,value in responses.items())==1
            responses=changed
            calls.clear()
            loc('#reload').click()
            ready()
            verify(matrix[ix])
            print(w,'mutation',matrix[ix])
        if k==('d' if view=='swp' else 'c'):
            def unavailable():
                assert 'Indisponible' in loc(loss).text_content()
            sabotage(loss,'textContent','0',unavailable)
        js("document.querySelectorAll('#suivi details').forEach(e=>e.open=true)")
        geometry()
        js("document.querySelectorAll('#suivi details').forEach(e=>e.open=false)")
    assert not errors and not unexpected,(errors,unexpected)
    print(w,'4 états, 0 débordement, 0 erreur JS, 0 requête hors simulation')
    if w==412:
        # Relance pendant une lecture lente, puis livraison de l'ancienne réponse.
        delay={'pc':L,'swp':S,'acq':W}[view]
        responses=fixture(view,'a')
        calls.clear()
        loc('#reload').click()
        p.wait_for_function("document.querySelectorAll('#reads .line').length && [...document.querySelectorAll('#reads .line')].filter(e=>e.textContent.includes('En attente')).length===1")
        assert 'en attente' in loc('#reason').inner_text() and sorted(calls)==sorted(responses)
        slow,=held
        old=fixture(view,'b' if view!='pc' else 'c')[delay]
        delay=None
        calls.clear()
        loc('#reload').click()
        ready()
        send(slow,old)
        js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))")
        verify(matrix[0])
        if view=='acq':
            responses=fixture(view,'c')
            responses[W]['awaiting']=7
            calls.clear()
            loc('#reload').click()
            ready()
            verify((2,'queue',matrix[2][2],matrix[2][3],matrix[2][4],'7'))
            responses=fixture(view,'a')
            for past in [None,dict(snapshots=[dict(date='2026-12-18',public_total=137)])]:
                responses[PAST]=past
                calls.clear()
                loc('#reload').click()
                ready()
                assert 'Variation · historiqueIndisponible' in loc('#ondine').text_content()
                assert '137' in loc('#ondine').text_content()
                assert loc('#verdict').get_attribute('data-cause')=='Historique Ondine'
            loc('#ondine>summary').click()
            loc('#ondine details summary').click()
            loc('#versions button').last.click()
            assert 'v1.0' in loc('#versions').inner_text()
            print('Historique absent et jour même, pagination OK')
        else:
            calls.clear()
            responses={u:None for u in APIS+EXTRA+COUTS}
            shared=APIS[1 if view=='pc' else 2]
            responses[shared]=engine(False)
            loc('#health a').click()
            p.wait_for_function("!document.querySelector('#st').hidden && !document.querySelector('#relire').disabled")
            assert sorted(calls)==sorted(responses),(calls,unexpected)
            responses=fixture(view,'a')
            cached=responses.pop(shared)
            calls.clear()
            p.clock.set_fixed_time(NOW+timedelta(minutes=2))
            js("location.hash='"+target.split('#')[1]+"'")
            ready()
            responses[shared]=cached
            assert '18:42' in loc('#reads').text_content() and '18:44' in loc('#reads').text_content()
            verify(matrix[0])
            print('Santé, 11 lectures puis réutilisation à +2 min')
        print('Attente et réponse tardive OK')
    assert not errors and not unexpected,(errors,unexpected)
    p.close()
