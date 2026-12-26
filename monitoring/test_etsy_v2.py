"""Boutique fictive, horloge fixe et réseau intercepté. python test_etsy_v2.py"""
import json
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from test_v2_accueil import HTML, URL, jeu

SHOP = {
    "boutique": "Boutique fictive",
    "releve": "2026-12-10",
    "periode": "30 jours",
    "visites": 120,
    "commandes": 4,
    "commandesPub": 2,
    "favoris": 9,
    "paniers": 3,
    "sources": "recherche Etsy 60 %, réseaux 25 %",
    "pub": {
        "coutParVente": 6.5,
        "marge": 9.2,
        "plafond": "1 €/jour",
        "affichages": 99,
        "clics": 8,
        "seuilArret": 11
    },
    "points": [
        {
            "date": "2026-12-24",
            "quoi": "relancer la pub"
        }
    ],
    "liens": [
        {
            "nom": "Boutique",
            "url": "https://example.com/shop"
        }
    ],
    "bilan": {
        "lignes": [
            {
                "d": "2026-11-20",
                "type": "depart",
                "quoi": "exemplaires photo",
                "fab": 18.4
            },
            {
                "d": "2026-12-01",
                "type": "etsy",
                "quoi": "T-shirt A",
                "ca": 25,
                "frais": 3.1,
                "fab": 11.2,
                "prel": 3.2
            },
            {
                "d": "2026-12-03",
                "type": "pub",
                "quoi": "publicité",
                "pub": 6.5
            },
            {
                "d": "2026-12-04",
                "type": "fiches",
                "quoi": "fiches",
                "frais": 0.8
            },
            {
                "d": "2026-12-06",
                "type": "hors",
                "quoi": "T-shirt B, en main propre",
                "ca": 20,
                "fab": 10.5
            }
        ]
    },
    "ventes": {
        "produits": [
            {
                "nom": "T-shirt A",
                "pieces": 1,
                "reste": "7,50 €"
            }
        ],
        "couleurs": "Bleu"
    }
}
DATA = jeu("public")


def geometry(page, selector):
    bad = page.evaluate("""sel => [...document.querySelectorAll(sel)].filter(e=>{
        const b=e.getBoundingClientRect()
        return b.width && (b.left<-.1 || b.right>innerWidth+.1 ||
          e.clientWidth && e.scrollWidth>e.clientWidth)
    }).map(e=>[e.className,e.textContent.slice(0,40)])""", selector)
    assert not bad and page.evaluate("document.documentElement.scrollWidth===innerWidth"), bad


def check(browser, width, shop, html=HTML, capture=False):
    page = browser.new_page(viewport=dict(width=width, height=915), service_workers="block")
    page.set_default_timeout(4000)
    page.clock.set_fixed_time("2026-12-18T00:00:00Z")
    errors, calls, unexpected = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    # Conserver aussi l'ordre de départ, indépendant des interceptions Chromium.
    page.add_init_script("""{
        const send = window.fetch
        window.departs = []
        window.fetch = (...args) => {
            window.departs.push(new Request(...args).url)
            return send(...args)
        }
    }""")
    if shop is not None:
        page.add_init_script("window.__ETSY_PRIVE="+json.dumps(shop))

    def serve(route):
        req = route.request
        if req.url == URL and req.is_navigation_request():
            return route.fulfill(body=html, content_type="text/html; charset=utf-8")
        key = urlsplit(req.url).path.split("/")[-1]
        if key not in DATA or req.method != "GET" or "etsy" in req.url.lower():
            unexpected.append(req.url)
            return route.abort()
        calls.append((req.method, req.url))
        route.fulfill(json=DATA[key], headers={"Access-Control-Allow-Origin": "*"})

    page.route("**/*", serve)
    loc = page.locator
    try:
        page.goto(URL+"#etsy")
        loc("#etsy").wait_for()
        assert loc(".etsy-kpis").count() == int(isinstance(shop,dict) and bool(shop.get("boutique"))), "garde onglet"
        assert not calls and not unexpected and not errors
        page.goto("about:blank")
        page.goto(URL)
        page.wait_for_function("!document.querySelector('#refresh').disabled")
        assert len(calls) == 12, calls
        present = isinstance(shop, dict) and bool(shop.get("boutique"))
        resume = loc("#etsy-resume")
        assert resume.count() == int(present), "garde accueil"
        if present:
            geometry(page, "#etsy-resume, #etsy-resume *")
            assert resume.get_attribute("href") == "#etsy"
            summary = resume.inner_text()
            if capture:
                resume.screenshot(path="etsy-resume.png")
            resume.click()
        else:
            page.evaluate("location.hash='etsy'")
        loc("#etsy").wait_for()
        assert loc(".etsy-kpis").count() == int(present), "garde onglet"
        if present:
            text = loc("#etsy").inner_text()
            assert shop["boutique"] in text and "v2-1.10.4" in text
            for key, value in zip(("visites","commandes","favoris","paniers"), loc(".etsy-kpis b").all_inner_texts(), strict=True):
                assert value == str(shop.get(key, "indisponible")), (key, value)
            geometry(page, "#etsy, #etsy *")
            if "bilan" in shop:
                stale = shop["releve"] < "2026-12-04"
                for body in (summary, text):
                    assert "Solde global" in body and "−8,70 €" in body, body
                    assert "/".join(reversed(shop["releve"].split("-"))) in body
                assert ("Relevé à refaire" in text) == stale
                assert resume.locator('[aria-label="Relevé à refaire"]').count() == int(stale)
                assert resume.evaluate("e=>e.offsetHeight<=60"), summary
                assert loc(".etsy-res .v").all_inner_texts() == ["+0,20 €","+9,50 €","−18,40 €"]
                assert all(t in text for t in ("additionne du déclaré et du non déclaré · avant impôt sur le revenu",
                    "recherche Etsy", "relancer la pub", "99 affichages", "8 clics", "Bleu", "3,25 €", "à revoir"))
                assert loc("#etsy a").get_attribute("href") == "https://example.com/shop"
                assert not loc(".etsy-fil").is_visible()
                loc(".ventes>summary").click()
                cells = loc(".etsy-row > span")
                assert cells.count() == 40 and all(cells.evaluate_all("els=>els.map(e=>e.getBoundingClientRect().width>0)"))
                assert loc(".etsy-row > span:first-child").all_inner_texts()[1:6] == ["20/11","01/12","03/12","04/12","06/12"]
                assert loc(".etsy-row").first.locator("span").all_inner_texts() == ["Date","Vente","CA","Reste"]
                loc(".etsy-fil summary").first.click()
                assert "fabrication et envoi −11,20 €" in loc(".etsy-fil").inner_text()
                geometry(page, "#etsy, #etsy *")
                if capture:
                    loc(".etsy-fil").screenshot(path="etsy-fil.png")
            else:
                assert "indisponible" in text and not loc(".etsy-solde").count()
        page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
        assert not errors and not unexpected and len(calls) == 12, (errors,unexpected,calls)
        starts = page.evaluate("window.departs")
        assert sorted(starts) == sorted(url for _,url in calls)
        return starts
    finally:
        page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--disable-background-networking"])
        broken = HTML.replace("const e = window.__ETSY_PRIVE;", "const e = window.__ETSY_PRIVE || {boutique:'Fictive'};")
        try:
            check(browser, 412, None, broken)
        except AssertionError as exc:
            assert str(exc) == "garde onglet", exc
            print("ROUGE injection absente", exc)
        else:
            raise AssertionError("Sabotage ignoré")
        for width in (412,884,1400):
            expected = check(browser,width,None)
            for shop in ("illisible", {}, dict(boutique="Fictive", visites=0), SHOP,
                         dict(SHOP,releve="2026-12-04"), dict(SHOP,releve="2026-12-03",visites=321)):
                assert check(browser,width,shop) == expected
            print(width, "VERT · 7 cas · 12 requêtes identiques · 0 hors simulation · 0 erreur JS · 0 débordement · visites 120 → 321")
        browser.close()
