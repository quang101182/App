"""Banc Chromium isolé. python monitoring/test_v2_accueil.py"""
import asyncio
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright
from test_l0_p0_simule import donnees

ROOT = Path(__file__).parent
PREUVES = ROOT / "preuves-v2"
HTML = (ROOT / "v2.html").read_text(encoding="utf8")
URL = "https://simulation.invalid/v2.html"
CAS = ("complet", "echec", "moteur", "appareil", "play", "activation", "jetons", "invalide")
MUTATIONS = [
    ("echec", "if(!result.length && etat.sources.every", "if(true || etat.sources.every", "M1"),
    ("complet", "utilisateurs : journée UTC", "utilisateurs : journée de Paris", "M2"),
    ("invalide", "strong.textContent=n??'inconnu'", "strong.textContent=n??0", "M3"),
]


def jeu(cas):
    d = donnees()
    j = date(2026, 12, 18)
    jour = lambda n: (j - timedelta(days=n)).isoformat()
    mon = d["monitoring"]
    mon["dau"]["daily"] = [dict(date=jour(i), by_platform=dict(mobile=n)) for i, n in enumerate((19, 20))]
    mon["subscriptions_google"].update(as_of=jour(2), active=7)
    if cas == "minuit":
        mon["dau"]["daily"].reverse()
    if cas == "jourvide":   # v2-1.9.0 : juste après minuit UTC, jour sans utilisateur = {date, count:0} SANS by_platform
        mon["dau"]["daily"][0] = dict(date=jour(0), count=0)
    if cas == "invalide":
        del mon["daily"]
    d["stt-cout"].update(aujourdhui=jour(0), apps=dict(dk=dict(jours={
        jour(0): {"a": dict(n=250, u=1, s=80), "b": dict(n=2, u=.5, s=2)},
        jour(1): {"a": dict(n=241, u=1, s=90)}, "2026-11-30": {"b": dict(n=1, u=10, s=5)}})))
    d["playstore-stats"]["aggregated"]["last_data_date"] = jour(
        {"play": 5, "seuils": 3}.get(cas, 1))
    steps = d["funnel"]["funnels"]["premiere_dictee"]["rows"]
    base, first = {"activation": (94, 33), "seuils": (10, 4)}.get(cas, (200, 83))
    for row in steps:
        if row["breakdown"] == "RESERVED_TOTAL":
            row["users"] = base if row["step"].startswith("1.") else first
    ids = [f"simulation-{i}" for i in range(3)]
    d["devices"]["devices"] = [dict(deviceId=k, deviceModel="Galaxy S24", createdAt=jour(i)+"T09:00:00Z")
                                for i, k in enumerate(ids)]
    counts = {}
    if cas in ("appareil", "seuils"):
        counts = {ids[0]: dict(mis_de_cote_clavier=2, sans_champ=2 if cas == "appareil" else 0),
                  ids[1]: dict(mis_de_cote_clavier=2), ids[2]: dict(insere_declare=9)}
    d["insertions"] = dict(total=sum(sum(c.values()) for c in counts.values()), depuis=jour(29),
                           pages=1, par_appareil=counts, par_issue={}, par_version={}, par_android={},
                           par_signal={}, par_modele={})
    if cas == "moteur":
        d["stt-engine"]["garde"]["coupe"] = True
    if cas in ("quota", "panne"):
        mon["errors"]["recent"] = [dict(endpoint="transcribe", ts=jour(0)+"T11:58:00Z",
                                       status=429, code="daily_limit", provider=cas == "panne")]
    d["overview"].update(customers_list=[dict(plan=p, revoked=False, lsStatus=s, lsStatusAssumed=False, usageMonth=dict(transcriptions=1))
                                         for p, s in (("pro", "active"), ("try", "on_trial"))])
    d["licences"]["licences"] = [dict(payant=True)]
    # v2-1.9.0 : Vertical Launcher (rapports Google Play lus par la passerelle DictoKey) ; « en attente » = aucun rapport encore publié.
    d["play-app-stats"] = dict(ok=True, app="vl", etat="en_attente", installations=None, fiche=None, notes=None, pays_actifs=None,
                                stabilite=dict(seuils=dict(plantages_pct=1.09, blocages_pct=0.47), plantages=None, blocages=None))
    return d


async def exercice(browser, cas, width, html=HTML, mutation=False):
    height = {412: 915, 884: 1000, 1400: 900}[width]
    ctx = await browser.new_context(viewport=dict(width=width, height=height),
                                    service_workers="block", timezone_id="Europe/Paris")
    try:
        page = await ctx.new_page()
        page.set_default_timeout(4500)
        erreurs, appels = [], []
        page.on("pageerror", lambda e: erreurs.append(str(e)))
        page.on("console", lambda m: erreurs.append(m.text) if m.type == "error" else None)
        tokens = [] if cas == "public" else ["admin"]
        if cas in ("tous", "jarvis"):
            tokens += ["swp", "dkpc", "st"]
        await ctx.add_init_script(f"""for(const t of {tokens})
          localStorage.setItem('monitoring_'+t+'_token',crypto.randomUUID())""")
        await page.clock.set_fixed_time("2026-12-18T12:00:00Z")
        data = jeu(cas)

        async def route(r):
            req = r.request
            if req.url == URL:
                return await r.fulfill(body=html, content_type="text/html; charset=utf-8")
            u = urlsplit(req.url)
            key = u.path.split("/")[-1]
            appels.append((req.url, req.method, "authorization" in req.headers))
            if cas == "tous":
                await asyncio.sleep(.300)
            if cas == "jarvis" and u.query == "app=jarvis":
                payload = dict(data[key], garde=dict(coupe=True))
            else:
                payload = data.get(key, {})
            await r.fulfill(json=payload, status=(503 if cas == "http503" else 202) if cas in ("echec", "http503") and key == "leads_stats" else 200,
                            headers={"Access-Control-Allow-Origin": "*"})

        await ctx.route("**/*", route)
        await page.goto(URL)
        await page.wait_for_function("!document.querySelector('#refresh').disabled")
        visites = await page.locator("#visites a").evaluate_all("aa=>aa.map(a=>a.querySelector('b').textContent)")
        attendu = str(data["visit"]["today"]) if "visit" in data else "indisponible"
        assert visites == [attendu]*4, visites   # v2-1.9.0 : visites du jour lues dans les compteurs, jamais un 0 inventé
        ms = await page.evaluate("""async()=>{await document.fonts.ready
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
          return Math.ceil(performance.now())}""")
        texte = lambda sel: page.locator(sel).inner_text()
        action = await texte("#todo")
        status = await texte("#status")
        duo = await texte(".duo")
        if cas in ("echec", "invalide", "http503"):
            assert "Rien à faire" not in action, "M1"
            nom = "Leads" if cas != "invalide" else "Monitoring"
            assert "Vérifier "+nom in action and nom in status, (status, action)
            assert await page.locator(f'#dots .bad[title="{nom}"]').count() == 1
        elif cas in ("moteur", "jarvis", "panne"):
            assert action.startswith("Voir les moteurs")
            assert ("Panne" if cas == "panne" else "Coupe-circuit") in action
        elif cas == "appareil":
            assert "Galaxy S24" in action and "4 échecs d’insertion sur 30 j" in action
        elif cas == "play":
            assert "13/12" in action and "5 jours" in action
        elif cas == "activation":
            assert "35 %" in action and "28 j" in action
        else:
            assert action == "Rien à faire aujourd’hui", (status, action)
        if cas == "jourvide":
            assert "Monitoring" not in status and duo.split()[0] == "0", (status, duo)
        if tokens:
            assert "utilisateurs : journée UTC · dictées : journée de Paris" in await texte("#periods"), "M2"
            if cas == "invalide":
                assert await texte(".duo div:first-child strong") == "inconnu", "M3"
            elif cas == "jourvide":
                assert await texte(".duo div:first-child strong") == "0", duo
            else:
                assert all(x in duo for x in ["19", "hier 20", "252", "hier 241"]), duo
                assert "16/12" in await texte(".goals") and "3,03 $" in await texte(".goals")
            if cas == "complet":
                assert await texte("#rate") == "41,5 %"
                assert await page.locator("#fill").evaluate("e=>e.style.width") == "41.5%"
        else:
            assert "données publiques seulement" in status
            assert "non suivi ici" in await texte("#android")
        if len(tokens) < 2:
            for sel in ("#pc", "#swp"):
                assert "non suivi ici" in await texte(sel)
        else:
            assert await page.locator("#pc b").all_inner_texts() == ["3", "1"]
            assert await page.locator("#swp b").all_inner_texts() == ["1", "1", "2"]
            assert "ce mois" in await texte("#swp") and "30 j" in await texte("#pc")
        total = {0: 12, 1: 21, 4: 28}[len(tokens)]   # v2-1.9.0 : +1 lecture avec le jeton DictoKey (Vertical Launcher)
        assert len(appels) == len(set(appels)) == total, appels
        assert all(m == "GET" and auth == ("/admin/" in url) for url, m, auth in appels)
        assert all(urlsplit(url).path.split("/")[-1] in data for url, _, _ in appels)
        assert await page.locator("#dots .off").count() == 29-total-bool(tokens)
        assert await page.locator("#dots .pending").count() == 0
        if cas not in ("echec", "invalide", "http503"):
            assert f"{total+bool(tokens)} sources lues sur {total+bool(tokens)}" in status
        geo = await page.evaluate("""()=>{
          const bottom=q=>Math.ceil(document.querySelector(q).getBoundingClientRect().bottom)
          const bar=document.querySelector('#dock').getBoundingClientRect()
          return [document.documentElement.scrollWidth-innerWidth,bottom('summary'),
            bottom('#todo>:first-child'),bottom('#android'),bar.height?bar.top:innerHeight]}""")
        assert geo[0] == 0 and (width != 412 or max(geo[1:4]) <= geo[4]), geo
        if cas == "tous":
            assert await page.locator("#android strong").all_inner_texts() == ["19", "252"]
            assert await page.locator("#status").is_visible() and await page.locator("#todo strong").is_visible()
            assert ms < 2000, ms
        if not mutation and (cas in CAS or cas in ("tous", "public")):
            await page.screenshot(path=PREUVES/f"{cas}-{width}.png")
        if cas == "complet" and width == 412 and not mutation:
            await page.evaluate("window.scrollTo(0,document.body.scrollHeight)")
            await page.screenshot(path=PREUVES/"bas-412.png")
        if cas == "tous":
            await page.locator("summary").click()
            assert await page.locator("#readings time").count() == 29
            if width == 412:
                await page.screenshot(path=PREUVES/"sources-412.png")
            await page.locator("summary").click()
            nav = "aside" if width == 1400 else "dialog[aria-label]"
            if nav == "dialog[aria-label]":
                await page.click("#all")
            assert await page.locator(nav).is_visible()
            links = await page.locator(nav+" a").evaluate_all("aa=>aa.map(a=>[a.getAttribute('href'),a.innerText])")
            assert ["".join(name.split()) for _,name in links][4:9] == ["05SubWhisperPro","06VerticalLauncher","07Acquisition","08BoutiqueEtsy","09Santé"]   # v2-1.9.0
            assert [url for url,_ in links][4:9] == ["#swp","#vl","#acq","#etsy","#st"]
            assert [name[:2] for _,name in links[9:]] == ["10","11","12"]
            assert [url for url, name in links[1:] if "ancien écran" in name] == [
                "monitoring-v2.html#"+k for k in "sv factory studio".split()]   # v2-1.7.2 : bascule, seules les archives
            if width == 412:
                await page.screenshot(path=PREUVES/"tout-412.png")
        if cas == "http503":
            assert len(erreurs) == 1 and "status of 503" in erreurs[0], erreurs
        else:
            assert not erreurs, erreurs
        print(cas, width, "état/action/carte/limite", *geo[1:], "ms", ms, "erreurs", len(erreurs))
    finally:
        await ctx.close()


async def planches(browser):
    ref = ROOT.parent / "_ref" / "accueil-v2.html"
    if not ref.exists():
        return
    page = await browser.new_page(viewport=dict(width=412, height=915))
    await page.goto(ref.resolve().as_uri())
    await page.evaluate("document.fonts.ready")
    await page.screenshot(path=PREUVES/"maquette-412.png")
    await page.set_viewport_size(dict(width=824, height=552))
    for nom, cases, height in [("comparaison", ["maquette", "complet"], 552),
                               ("actions", list(CAS), 260)]:
        await page.set_viewport_size(dict(width=824, height=height*len(cases)//2))
        await page.set_content('<body style="margin:0;display:grid;grid-template-columns:repeat(2,412px)">'+
            ''.join(f'<div style="height:{height}px;overflow:hidden"><img src="{(PREUVES / (c+"-412.png")).resolve().as_uri()}"></div>'
                    for c in cases))
        assert await page.evaluate("Array.from(document.images).every(i=>i.naturalWidth===412)")
        await page.screenshot(path=PREUVES/f"{nom}.png")
    await page.close()


async def main():
    PREUVES.mkdir(exist_ok=True)
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        for cas, avant, apres, preuve in MUTATIONS:
            assert HTML.count(avant) == 1
            try:
                await exercice(browser, cas, 412, HTML.replace(avant, apres), True)
            except AssertionError as e:
                if str(e) != preuve:
                    raise
                print(preuve, "ROUGE")
            else:
                raise AssertionError("Mutation sans effet "+preuve)
        for width in (412, 1400, 884):
            for cas in ((*CAS, "tous", "public", "http503") if width != 884 else ("tous",)):
                await exercice(browser, cas, width)
        for cas in ("quota", "panne", "seuils", "jarvis", "minuit", "jourvide"):
            await exercice(browser, cas, 412)
        await planches(browser)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
