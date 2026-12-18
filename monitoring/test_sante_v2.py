"""Banc local. Placer les sources de la maquette à côté d'App dans dictokey/."""
from datetime import datetime, timedelta
from copy import deepcopy
from io import BytesIO
from pathlib import Path
import json
import subprocess
import sys
import re
from PIL import Image, ImageDraw, ImageChops
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent
REF = ROOT.parents[1] / 'dictokey/conception/tdb/sante-v2'
HTML = (ROOT / 'v2.html').read_text('utf8')
URL = 'https://simulation.invalid/v2.html'
APIS = ['https://api-gateway'+suffix+'.quang101182.workers.dev/admin/stt-engine'+query
        for suffix, query in [('-dictokey',''), ('-dictokey-pc',''), ('-pro','?app=swp'), ('','?app=jarvis')]]
COUTS = [url.split('stt-engine')[0]+'stt-cout' for url in APIS]
NOMS = ['Android','PC','Pro','Principale']
MAQUETTE = REF.parent/'sante2/sante2-couts.html'
DK = APIS[0].removesuffix('stt-engine')
AZ, MON, OEM = EXTRA = [DK+path for path in ('azure-etat','monitoring?period=7d&advanced=1','firebase-stats?period=7d')]
NOM = 'dictokey-stt-bench'
POST = DK+'azure-rouvrir?res='+NOM
EMPTY = [dict(ressources=[]),dict(errors=dict(recent=[]),summary=dict(transcribe=dict(top_langs={}))),
         dict(aggregated=dict(attribution_v2617=dict(oem_kill_brand=[])))]
CORS = {'Access-Control-Allow-Origin': '*'}
NOW = '2026-12-18T16:30:00Z'

if sys.platform == 'win32':
    popen = subprocess.Popen

    def hidden(*args, **kwargs):
        info = subprocess.STARTUPINFO()
        info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        info.wShowWindow = 0
        kwargs.update(creationflags=subprocess.CREATE_NO_WINDOW, startupinfo=info)
        return popen(*args, **kwargs)

    subprocess.Popen = hidden


def geometry(p):
    bad = p.evaluate("""[...document.querySelectorAll('#st, #st *, #confirm, #confirm *')].filter(e=>
          e.clientWidth && e.scrollWidth>e.clientWidth+1).map(e=>e.outerHTML.slice(0,100))""")
    assert not bad and p.evaluate('document.documentElement.scrollWidth===innerWidth'), bad


def mutations(data):
    fail = dict(tentatives=4, succes=0, echecs_techniques=4, dernier_succes_at=None,
                derniere_erreur=dict(at='2026-12-18T16:27:00Z', origine='groq', cause='http', statut_initial=503))
    for k, wanted in enumerate(['cassé','fonctionne','inconnu','cassé','à surveiller','à surveiller','inconnu']):
        d = deepcopy(data)
        x = d['sante']['groupes'][0]
        if k in (0,2):
            x['30min'].update(fail)
        if k in (1,3,4):
            x['aujourdhui'].update(fail)
        if k == 1:
            x['aujourdhui'].update(tentatives=5, succes=4, echecs_techniques=1)
        if k == 4:
            x['aujourdhui'].update(succes=27, dernier_succes_at='2026-12-18T16:28:00Z', echecs_techniques=3)
        if k == 5:
            d['garde']['retenu_s'] = 57600
        if k == 6:
            d['garde']['coupe'] = {}
            d['sante']['couverture']['etat'] = 'inconnue'
        yield d, wanted, k == 2


class Banc:
    def __init__(self, browser, size, html):
        self.p = p = browser.new_page(viewport=size, reduced_motion='reduce')
        p.set_default_timeout(3000)
        self.pending, self.calls, self.errors = [], [], []
        p.on('pageerror', lambda e: self.errors.append(str(e)))
        p.on('console', lambda m: self.errors.append(m.text) if m.type == 'error'
             and not m.text.startswith('Failed to load resource:') else None)
        # Reproduire le relais avec des valeurs éphémères, sans accéder au code de la vue.
        p.add_init_script("""for(const t of ['admin','dkpc','swp','st'])
          localStorage.setItem('monitoring_'+t+'_token',crypto.randomUUID())""")

        def route(r):
            req = r.request
            if req.url == URL and req.is_navigation_request():
                return r.fulfill(body=html, content_type='text/html; charset=utf-8')
            self.calls.append((req.method, req.url))
            if req.url.split('&reprendre')[0].split('?reprendre')[0] not in APIS+EXTRA+COUTS+[POST] or not req.headers.get('authorization'):
                self.errors.append('requête inattendue ou sans autorisation')
                return r.abort()
            self.pending.append(r)

        p.route('**/*', route)
        p.clock.install(time='2026-12-18T13:00:00Z')
        p.clock.pause_at('2026-12-18T14:00:00Z')
        p.goto(URL+'#st')
        self.loc = p.locator

    def wait(self, n):
        for _ in range(100):
            if len(self.pending) >= n or self.errors:
                break
            self.p.wait_for_timeout(10)
        assert not self.errors and len(self.pending) == n, (self.errors, self.calls)
        routes, self.pending = self.pending, []
        return routes

    def batch(self, lot, first=False, extra=EMPTY, couts=None, instant=NOW):
        if not first:
            self.loc('#relire').click()
        routes = self.wait(11)
        assert sorted((r.request.method,r.request.url) for r in routes) == sorted(('GET',u) for u in APIS+EXTRA+COUTS)
        for i in sorted(range(4), key=lambda i: lot[i].get('lu') if 'data' in lot[i] else NOW):
            r = next(r for r in routes if r.request.url == APIS[i])
            self.p.clock.set_system_time(lot[i]['lu'] if 'data' in lot[i] else NOW)
            if 'data' in lot[i]:
                r.fulfill(json=lot[i]['data'], headers=CORS)
            else:
                r.abort()
            expect(self.loc('#etat'+str(i))).not_to_contain_text('Lecture en cours')
        for j,(url,data) in enumerate(zip(EXTRA,extra)):
            r = next(r for r in routes if r.request.url == url)
            staggered = extra is EMPTY and all('data' in x and x['lu']<NOW for x in lot)
            self.p.clock.set_system_time(f'2026-12-18T16:{27+j}:00Z' if staggered else NOW)
            if data is None:
                r.abort()
            elif isinstance(data,int):
                r.fulfill(status=data,json={},headers=CORS)
            else:
                r.fulfill(json=data,headers=CORS)
            expect(self.loc('#info p').nth(j+1)).not_to_contain_text('Lecture en cours')
        if all(r.get('lu',NOW)<NOW and 'data' in r for r in lot):
            self.p.clock.set_system_time('2026-12-18T16:29:00Z')
            self.p.clock.fast_forward(60000)
        else:
            self.p.clock.set_system_time(NOW)
        for i,(nom,url) in enumerate(zip(NOMS,COUTS)):
            r = next(r for r in routes if r.request.url == url)
            at=datetime.fromisoformat(instant)+timedelta(minutes=i if couts else 0)
            self.p.clock.set_system_time(at)
            data = couts and couts[nom]
            if data is None:
                r.abort()
            else:
                r.fulfill(json=data,headers=CORS)
            expect(self.loc('#info p').nth(8+i)).not_to_contain_text('Lecture en cours')
        expect(self.loc('#relire')).to_be_enabled()
        assert not self.errors and not self.pending, self.errors

    def action(self, sel, i, body, data, conflict=False):
        p, loc = self.p, self.loc
        before = len(self.calls)
        loc(sel).click()
        geometry(p)
        loc('#cancel').click()
        assert not loc('#confirm').is_visible() and len(self.calls) == before
        loc(sel).click()
        assert loc('#confirm').is_visible() and len(self.calls) == before
        loc('#send').click()
        r, = self.wait(1)
        req = r.request
        resume = 'coupure_id' in body
        url = APIS[i] + (('&' if '?' in APIS[i] else '?')+'reprendre=1' if resume else '')
        assert req.method == 'POST' and req.url == url and req.post_data_json == body
        assert req.headers['content-type'] == 'application/json'
        if conflict:
            r.fulfill(status=409,json=dict(ok=False),headers=CORS)
            expect(loc('#notice')).to_have_text('la coupure a changé, recharge et vérifie')
            assert len(self.calls) == before+1
            return
        r.fulfill(json=dict(ok=True, repris=resume, engine=body.get('engine')), headers=CORS)
        get, = self.wait(1)
        assert get.request.method == 'GET' and get.request.url == APIS[i]
        get.fulfill(json=data, headers=CORS)
        expect(loc('#relire')).to_be_enabled()
        assert len(self.calls) == before+2

    def check(self, key, expected):
        assert self.loc('.state').all_inner_texts() == expected, 'verdict '+key
        if key == 'e':
            for sel in ['#etat1','#detail > :nth-child(2)']:
                t = self.loc(sel).inner_text()
                assert 'injoignable' in t and not re.search(r'\d',t), 'zéro réseau'

    def close(self):
        assert not self.errors and not self.pending, (self.errors,self.calls)
        self.p.close()


def sources(browser,size,lot):
    absent = 'non fournie par cette version de la passerelle'
    failure = 'indisponible (lecture en échec à 17:30)'
    tr = dict(endpoint='transcribe',ts='2026-12-18T16:27:00Z')
    local = dict(tr,status=429,code='daily_limit_exceeded')
    tech = dict(tr,status=500,cause='http')
    data = deepcopy(EMPTY)
    az, mon, fb = data
    cut = dict(nom=NOM,groupe='production',app='DictoKey (Android et PC)',niveau='coupe',at=tr['ts'])
    az['ressources'] = [cut,dict(nom='test-coupe-stt',niveau='inconnu')]
    fb['aggregated']['attribution_v2617']['oem_kill_brand'] = [dict(brand='Marque <A>', count=3)]
    langs = dict(French=8,English=2,Spanish=1,German=1,Italian=1,Portuguese=1,Dutch=1,Russian=1)
    mon['summary']['transcribe']['top_langs'] = langs
    recent = mon['errors']['recent'] = [local,dict(tr,status=429,cause='limite_minute'),
        dict(tr,status=429,cause='quota'),dict(tr,status=429),dict(tech,ts='2026-02-30T16:27:00Z'),
        dict(tech,endpoint='autre'),dict(tech,ts='2026-12-18T16:00:00Z')]
    selectors = ['#azure','#recent','#oem','#langues']

    def check_failure(b):
        for sel in selectors:
            assert failure in b.loc(sel).inner_text(), 'erreur affichée comme vide'

    def open_cut(b,answer):
        b.loc('[data-az=ouvrir]').click()
        r, = b.wait(1)
        if r.request.method=='POST':
            r.fulfill(status=503,json={},headers=CORS)
            expect(b.loc('#relire')).to_be_enabled()
            raise AssertionError('Rouvrir sans confirmation')
        assert r.request.method=='GET' and r.request.url==AZ
        r.fulfill(json=answer, headers=CORS)
        expect(b.loc('#relire')).to_be_enabled()

    def check_confirmation(b):
        open_cut(b,az)
        assert b.loc('[data-az=confirmer]').is_visible() and not b.pending, 'Rouvrir sans confirmation'
        t=b.loc('#alertes').inner_text()
        assert all(x in t for x in (NOM,'Production','Android et PC','dépense','17:27'))
        geometry(b.p)

    if size['width']==412:
        for old,new,reason in [
            ('raison||echec(at)',"raison||'aucune'",'erreur affichée comme vide'),
            ("if(mode==='ouvrir'){","if(false){",'Rouvrir sans confirmation')]:
            assert HTML.count(old)==1
            bad=Banc(browser,size,HTML.replace(old,new))
            bad.batch(lot,True,data if old.startswith('if(') else [503]*3)
            bad.loc('#diagnostic summary').click()
            bad.loc('#azure summary').click()
            try:
                (check_confirmation if old.startswith('if(') else check_failure)(bad)
            except AssertionError as e:
                assert str(e)==reason
                print('ROUGE',reason)
            else:
                raise AssertionError('sabotage ignoré')
            bad.close()

    b=Banc(browser,size,HTML)
    loc,p=b.loc,b.p
    b.batch(lot,True)
    assert 'v2-1.2.0' in loc('#lecture').inner_text()
    assert not loc('#diagnostic[open]').count()
    for sel in ['#info','#azure','#diagnostic']:
        loc(sel+' summary').click()
    for t in ('17:27','17:28','17:29'):
        assert t in loc('#info').inner_text()
    for sel in selectors:
        assert 'aucune' in loc(sel).inner_text()
    for value in (503,None,404,{}):
        b.batch(lot,extra=[value]*3)
        if value in (503,None):
            check_failure(b)
        else:
            for sel in selectors:
                assert absent in loc(sel).inner_text()
        assert not loc('[data-az]').count()
        geometry(p)
    b.batch(lot,extra=[503,mon,{}])
    assert failure in loc('#azure').inner_text() and absent in loc('#oem').inner_text()
    assert 'quota fournisseur' in loc('#recent').inner_text() and 'Français' in loc('#langues').inner_text()
    b.batch(lot,extra=data)
    assert '2 états inconnus' in loc('#infoAzure').inner_text()
    assert 'perso-stt-mai' in loc('#infoAzure').inner_text()
    assert 'Marque <A> · 3' in loc('#oem').inner_text()
    assert 'Français · 8 sur 16 · 50' in loc('#langues').inner_text()
    assert 'Autres' not in loc('#langues .source').inner_text()
    t=loc('#recent').inner_text()
    assert 'date inconnue' in t and '17:27 Paris · autre · HTTP 500' in t
    assert t.count('429')==2 and '429 (cause inconnue)' in t and 'quota fournisseur' in t
    assert not loc('#alerteMon').count()
    assert p.evaluate("document.querySelector('#alertes').getBoundingClientRect().bottom<=document.querySelector('#states').getBoundingClientRect().top")
    assert loc('[data-az=ouvrir]').inner_text()=='Rouvrir'
    check_confirmation(b)
    loc('[data-az=annuler]').click()
    assert not b.pending
    open_cut(b,dict(ressources=[dict(cut,app='autre')]))
    assert 'annulée' in loc('#alertes').inner_text() and not loc('[data-az=confirmer]').count()
    b.batch(lot,extra=data)
    for status in (503,200):
        check_confirmation(b)
        loc('[data-az=confirmer]').click()
        r, = b.wait(1)
        req=r.request
        assert req.method=='POST' and req.url==POST and req.post_data is None
        assert 'content-type' not in req.headers
        r.fulfill(status=status,json=dict(ok=status==200),headers=CORS)
        if status==503:
            expect(loc('#alertes')).to_contain_text('échec de réouverture · HTTP 503')
            continue
        r, = b.wait(1)
        assert r.request.url==AZ and r.request.method=='GET'
        assert 'demande acceptée' in loc('#alertes').inner_text()
        r.fulfill(json=dict(ressources=[dict(cut,niveau='inconnu')]),headers=CORS)
        expect(loc('#alertes')).to_contain_text('demande acceptée, état inconnu')
        assert not loc('[data-az],#states .red').count()
        assert '3 états inconnus · surveillance Azure non prouvée' in loc('#infoAzure').inner_text()
    az['ressources']=[dict(cut,at='invalide')]
    langs['Japanese']=1
    journal=[local]*19+[tech,dict(tech,ts='2026-12-18T16:25:00Z')]
    recent[:]=journal[:20]
    b.batch(lot,extra=data)
    assert 'Autres · 2 sur 17' in loc('#langues').inner_text()
    assert not loc('[data-az],#states .red').count()
    t=loc('#recent').inner_text()
    assert t.count('HTTP 500')==1 and '17:25' not in t and 'la liste peut être incomplète' in t
    assert loc('#alerteMon').count()==1
    geometry(p)
    recent[:]=([local]*20+[tech])[:20]
    langs.clear()
    langs['French']=0
    b.batch(lot,extra=data)
    t=loc('#recent').inner_text()
    assert 'aucune erreur hors quota parmi les 20 dernières' in t and 'la liste peut être incomplète' in t
    assert '%' not in loc('#langues').inner_text()
    recent[:]=[dict(tr,cause='reseau'),dict(tr,cause='reponse_inexploitable')]
    az['ressources']=[dict(cut,niveau='alerte'),dict(cut,nom='perso-stt-mai',groupe='personnel',niveau='ok')]
    del mon['summary']
    b.batch(lot,extra=data)
    assert 'Alerte le' in loc('#alertes').inner_text() and 'Personnel' in loc('#azure').inner_text()
    assert absent in loc('#langues').inner_text() and 'réponse inexploitable' in loc('#recent').inner_text()
    assert loc('#alerteMon').count()==1 and 'réseau' in loc('#alerteMon').inner_text()
    for state in ('cassé','coupé'):
        modified=deepcopy(lot)
        d=modified[0]['data']
        if state=='coupé':
            d['garde']['coupe']=dict(at=tr['ts'],heures=21)
        else:
            d['sante']['groupes'][0]['moteur']=d['engine']
            modified[0]['data']=next(mutations(d))[0]
        b.batch(modified,extra=data)
        assert loc('#etat0 .state').inner_text()==state and not loc('#alerteMon').count()
    geometry(p)
    b.close()
    print(size['width'],'sources OK · vide, 404, champ absent, réseau, 503, données, 20/21, confirmation, POST et relecture')


def navigation(loc):
    assert not loc('#scenario, #st a[href="monitoring-v2.html#st"]').count()
    for menu in ('aside','dialog'):
        link = loc(menu+' nav a[href="monitoring-v2.html#st"]')
        assert link.count()==1 and 'coûts (ancien écran)' in link.text_content()
        assert not link.get_attribute('aria-current')


def capture(page):
    page.evaluate('document.fonts.ready')
    page.evaluate('window.scrollTo(0,0)')
    box = page.locator('#couts').bounding_box()
    return Image.open(BytesIO(page.screenshot(clip=box,full_page=True,
        style='#dock{visibility:hidden!important}'))).convert('RGB')


def couts(browser,w,h,shots):
    size=dict(width=w,height=h)
    ref=browser.new_page(viewport=size,offline=True)
    ref.goto(MAQUETTE.as_uri())
    b=Banc(browser,size,HTML)
    loc,p=b.loc,b.p
    lot=[{} for _ in NOMS]
    engine=dict(data=dict(ok=True,engine='mai2',sante=dict(groupes=[])),lu=NOW)
    lot[0]=engine

    def compare():
        # Tous les montants, fractions, bases et projections, volets compris.
        def cells(page):
            return page.locator('#couts .reperes, #couts .app, #couts .groupe').all_inner_texts()
        actual, expected=cells(p),cells(ref)
        assert len(actual)==len(expected)==9
        for a,e in zip(actual,expected):
            # Accords corrigés par rapport à la maquette.
            e=re.sub(r'\b1/(\d+) j rapprochables',r'1/\1 j rapprochable',e)
            e=re.sub(r'\b1 sur (\d+) chiffrées',r'1 sur \1 chiffrée',e)
            assert a==e,(a,e)

    def opened(page,value=True):
        page.eval_on_selector_all('#couts details','(ds,v)=>ds.forEach(d=>d.open=v)',value)

    for k in 'abcde':
        ref.locator('#scenario').select_option(k)
        data,instant=ref.evaluate('[sources,MAINTENANT]')
        b.batch(lot,k=='a',couts=data,instant=instant)
        navigation(loc)
        assert '1 passerelle lue sur 4' in loc('#info summary').inner_text()
        assert 'v2-1.2.0' in loc('#lecture').inner_text()
        geometry(p)
        if w!=884 and k in 'ab':
            shots[w,k]=[capture(x) for x in (ref,p)]
        for page in (ref,p):
            opened(page)
        geometry(p)
        compare()
        if k=='a':
            for i,nom in enumerate(NOMS):
                assert f'Coûts {nom} · réponse du 21/01 à 12:0{i} Paris' in loc('#info').text_content()
            assert 'Barèmes lus le 21/01 à 12:00 sur Android' in loc('#baremes').inner_text()
            selectors=['#cout-dk .duoc > div:last-child','#cout-dk .mensuel','#cout-prod .mensuel','#cumul','#projection']
            def values():
                return [loc(sel+' b').inner_text() for sel in selectors]
            old=values()
            data['Android']['apps']['dk']['details']['2027-01-20']['u']+=7
            b.batch([engine]*4,couts=data,instant=instant)
            assert '4 passerelles lues sur 4' in loc('#info summary').inner_text()
            new=values()
            print(w,'mutation',old,new)
            assert new==['7,04 $','7,83 $','9,88 $','11,88 $','≈ 38,43 $'] and all(a!=e for a,e in zip(old,new))
            # Une seconde contribution PC, distincte du flux servi par la passerelle PC.
            pc=data['Android']['apps']['dkpc']
            date='2027-01-21'
            pc['jours'][date]=dict(mai2=dict(u=2,n=1,s=10))
            pc['details'][date]=dict(producteur='dkpc',u=2,couverture=dict(
                depuis=date,etat='complete',chiffres=1,facturables=1,sans_prix=0))
            b.batch(lot,couts=data,instant=instant)
            assert loc('#cout-dkpc .mensuel b').inner_text()=='3,00 $'
            assert loc('#cumul b').inner_text()=='13,88 $'
            assert 'passerelle Android : non couvert' in loc('#cout-dkpc .mensuel').inner_text()
            geometry(p)
            data['Android']=None
            data['PC']['tarifs']['mai2']['usdHeure']=1.23
            b.batch(lot,couts=data,instant=instant)
            assert '21/01 à 12:01 sur PC en USD. MAI · 1,23/h' in loc('#baremes').inner_text()
            assert '$' not in loc('#cout-dk').inner_text()
            b.batch(lot)
            assert 'Barèmes indisponibles' in loc('#baremes').inner_text()
            assert '$' not in loc('#couts').inner_text()
        if k=='b':
            assert not re.search(r'\bcomplet\b',loc('#couts').inner_text())
        if k=='c':
            assert '2 écritures manquantes' in loc('#couts').inner_text()
        if k=='d':
            for sel in ['#cout-swp','#cout-prod','#couts .reperes']:
                assert 'indisponible' in loc(sel).inner_text() and '$' not in loc(sel).inner_text()
            assert '$' in loc('#cout-dk summary').inner_text()
        if k in 'bc':
            selector,wrong=('#cout-soustitrage .duoc > div:first-child .montant','0 $') if k=='b' else (
                '#cout-dk .duoc > div:last-child .montant span','complet')
            node=loc(selector)
            old=node.inner_html()
            node.evaluate('(e,t)=>e.textContent=t',wrong)
            try:
                compare()
            except AssertionError:
                print(w,'ROUGE',k,wrong)
            else:
                raise AssertionError('sabotage ignoré')
            finally:
                node.evaluate('(e,t)=>e.innerHTML=t',old)
            compare()
            print(w,'restauré',k)
        for page in (ref,p):
            opened(page,False)
        print(w,'coûts',k,'OK')
    b.close()
    ref.close()
    print(w,'coûts · débordements 0, erreurs JS 0, hors passerelles 0')


def planche_couts(shots):
    largeur=sum(2*(shots[w,'a'][0].width+10) for w in (412,1400))
    hauteurs=[max(img.height for w in (412,1400) for img in shots[w,k])+40 for k in 'ab']
    out=Image.new('RGB',(largeur,sum(hauteurs)),'#34312b')
    draw=ImageDraw.Draw(out)
    y=0
    for k,height,label in zip('ab',hauteurs,['Mois complet','Aujourd’hui']):
        x=0
        for w in (412,1400):
            left,right=shots[w,k]
            assert left.size==right.size
            diff=ImageChops.difference(left,right)
            print(w,k,'pixels différents',sum(n for n,rgb in diff.getcolors(diff.width*diff.height) if rgb!=(0,0,0)))
            for img,side in zip(shots[w,k],['MAQUETTE','RENDU']):
                draw.text((x+8,y+8),f'{label}   {w} px   {side}',fill='white')
                out.paste(img,(x,y+28))
                x+=img.width+10
        y+=height
    out.save(ROOT/'sante2-planche.png')


def run(browser, w, h, shots):
    size = dict(width=w,height=h)
    ref = browser.new_page(viewport=size, offline=True)
    ref.goto((REF/'sante-v2.html').as_uri())
    ref.evaluate('document.fonts.ready')
    for key in 'abcde':
        ref.locator('#scenario').select_option(key)
        expected = ref.locator('.state').all_inner_texts()
        lot = ref.evaluate('lectures')
        if key == 'b':
            assert lot[0]['data'] == json.loads((REF/'donnees/dictokey-stt-engine-reel.json').read_text('utf8'))
        if w == 412 and key in 'ce':
            old,new,reason = (("return connu(data)", "return 'fonctionne'", 'verdict c') if key=='c' else
                              ('aucune lecture valide','0 panne','zéro réseau'))
            assert HTML.count(old) == 1
            bad = Banc(browser,size,HTML.replace(old,new))
            bad.batch(lot, True)
            try:
                bad.check(key,expected)
            except AssertionError as e:
                assert str(e) == reason
                print('ROUGE',reason)
            else:
                raise AssertionError('sabotage ignoré')
            bad.close()
        b = Banc(browser,size,HTML)
        loc,p = b.loc,b.p
        b.batch(lot,True)
        b.check(key,expected)
        p.evaluate('document.fonts.ready')
        geometry(p)
        navigation(loc)
        assert loc('nav a[aria-current]:visible').inner_text().endswith('Santé')
        limit = h if w>1050 else loc('#dock').bounding_box()['y']
        bottom = p.evaluate("document.querySelector('#states').getBoundingClientRect().bottom")
        assert bottom <= limit and p.evaluate('scrollY')==0
        print(w,key,round(bottom,1),expected)
        if w != 884 and key in 'acd':
            shots[w,key] = [Image.open(BytesIO(page.screenshot())).convert('RGB') for page in [ref,p]]
            # Comparer la bande des 4 lignes après alignement sur son bord haut.
            bands = []
            for page,img in zip([ref,p],shots[w,key]):
                box = page.locator('#states').bounding_box()
                x,y = round(box['x']),round(box['y'])
                bands.append(img.crop((x,y,x+round(box['width']),y+round(box['height']))))
            assert bands[0].size == bands[1].size
            diff = ImageChops.difference(*bands)
            changed = sum(n for n, rgb in diff.getcolors(diff.width*diff.height) if rgb != (0,0,0))
            print('pixels différents dans les 4 lignes',changed,'zone',diff.getbbox())
            assert changed <= 10, 'écart avec la maquette'
        if key == 'e':
            history = ref.evaluate("exemple('a')")
            history[1]['lu'] = '2026-12-18T14:30:00Z'
            b.batch(history)
            b.batch(lot)
            for sel in ['#etat1','#detail > :nth-child(2)']:
                text = loc(sel).inner_text()
                assert 'depuis 16:30 — dernière lecture valide il y a 2 h (14:30)' in text
                assert not re.search(r'\d',text.replace('16:30','').replace('14:30','').replace('2 h',''))
        if key == 'b':
            assert 'collecte démarrée le 18/12 à 16:30' in loc('#etat0').inner_text()
        if key == 'c':
            assert '503 à 16:27 UTC' in loc('#etat2').inner_text()
            b.action('#etat2 button',2,dict(engine='groq',source='dashboard'),ref.evaluate("exemple('a')[2].data"))
            expect(loc('#etat2 .state')).to_have_text('fonctionne')
        if key == 'd':
            body = dict(coupure_id=lot[0]['data']['garde']['coupure_id'])
            b.action('#etat0 button',0,body,None,True)
            lot[0]['data']['garde']['coupure_id'] += '-bis'
            b.batch(lot)
            body['coupure_id'] += '-bis'
            b.action('#etat0 button',0,body,ref.evaluate("exemple('a')[0].data"))
            expect(loc('#etat0 .state')).to_have_text('fonctionne')
        for summary in loc('#view summary').all():
            summary.click()
        geometry(p)
        detail = loc('#detail').inner_text()
        assert '2 réponses sans texte' in detail and 'Refus interne · authentification × 1' in detail
        assert '1 sur 2 prouve l’app' in detail and loc('.source').count() >= 4
        if key == 'a':
            assert loc('.age').all_inner_texts() == [f'Lu il y a {n} min' for n in (2,4,1,3)]
            assert not loc('#fiche0 button,#fiche1 button').count()
            b.action('#fiche2 button',2,dict(engine='mai2',source='dashboard'),ref.evaluate("exemple('c')[2].data"))
            lot[3]['data']['moteurs'].append(dict(id='autre',label='Autre'))
            b.batch(lot)
            loc('#fiche3 summary').click()
            b.action('#fiche3 button:last-of-type',3,dict(engine='autre',source='dashboard'),lot[3]['data'])
            for d, wanted, stale in mutations(lot[2]['data']):
                jeux = deepcopy(lot)
                jeux[2] = dict(data=d,lu='2026-12-18T14:30:00Z' if stale else NOW)
                b.batch(jeux)
                assert loc('#etat2 .state').inner_text() == wanted, wanted
            for r in lot:
                r['lu'] = NOW
            b.batch(lot)
            before = len(b.calls)
            expect(loc('#etat2 .state')).to_have_text('fonctionne')
            p.clock.fast_forward(14*60000)
            expect(loc('#etat2 .state')).to_have_text('fonctionne')
            expect(loc('#etat2')).to_contain_text('Lu il y a 14 min')
            p.clock.fast_forward(60000)
            expect(loc('#etat2 .state')).to_have_text('inconnu')
            p.clock.fast_forward(60000)
            expect(loc('#etat2 .state')).to_have_text('inconnu')
            expect(loc('#etat2')).to_contain_text('lu il y a 16 min')
            assert len(b.calls) == before
        b.close()
    sources(browser,size,ref.evaluate("exemple('a')"))
    ref.close()
    print(w,'OK 7 mutations, âge 16 min, débordements 0, erreurs JS 0, hors passerelles 0')


def planche(shots):
    out = Image.new('RGB',(3660,3*950),'#34312b')
    draw = ImageDraw.Draw(out)
    for row,key in enumerate('acd'):
        for w,x in [(412,0),(1400,850)]:
            for i,img in enumerate(shots[w,key]):
                pos = x+i*(w+4),row*950
                draw.text(pos, f'{key}   {w} px   '+['MAQUETTE','RENDU'][i], fill='white')
                out.paste(img,(pos[0],pos[1]+20))
    out.save(ROOT/'sante-v2-planche.png')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True,args=['--disable-background-networking'])
        print(browser.version)
        shots = {}
        for w,h in [(412,915),(884,1000),(1400,900)]:
            couts(browser,w,h,shots)
        planche_couts(shots)
        if '--couts' not in sys.argv:
            for w,h in [(412,915),(884,1000),(1400,900)]:
                run(browser,w,h,shots)
            planche(shots)
        browser.close()
