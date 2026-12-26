"""Carte « Notes et questions » (v2-1.10.0). Sans argument : contrat cassé ⇒ « Indisponible », jamais un chiffre faux. Avec --reel : vraies données.
avec_secret.py "jeton admin DictoKey (dk-a)" ADMIN -- python -X utf8 test_demandes_v2.py --reel   (planche dans C:/dev-build/)"""
import os, sys, json
from pathlib import Path
from playwright.sync_api import sync_playwright
from test_sante_v2 import DK, URL, CORS
HTML = (Path(__file__).parent / "v2.html").read_text("utf8"); REEL = "--reel" in sys.argv
v = lambda **k: dict(personnes_sollicitees=1, personnes_avec_choix=1, evenements={"shown": 1}, reponses={}, choix_par_surface={}, **k)
bon = dict(depuis="2026-12-01", total=2, demandes={q: v() for q in ("rate", "leave", "source", "limit")}, evenements=[])
casse = json.loads(json.dumps(bon)); casse["demandes"]["rate"]["personnes_avec_choix"] = "x"
sans = json.loads(json.dumps(bon)); del sans["demandes"]["limit"]
with sync_playwright() as p:
    b = p.chromium.launch(channel="msedge", headless=True, args=["--mute-audio"])
    for nom, rep, attendu in ([("reel", None, "accusés")] if REEL else [("bon", bon, "Personnes sollicitées"), ("cassé", casse, "Indisponible"), ("sans limite", sans, "Indisponible")]):
        for w in ((1280, 390) if REEL else (390,)):
            g = b.new_page(viewport=dict(width=w, height=900)); err = []
            g.on("pageerror", lambda e: err.append(str(e)))
            g.add_init_script("localStorage.setItem('monitoring_admin_token',%s)" % json.dumps(os.environ["ADMIN"] if REEL else "banc"))
            g.route(URL, lambda r: r.fulfill(content_type="text/html; charset=utf-8", body=HTML))
            if not REEL: g.route(DK + "**", (lambda rep: lambda r: r.fulfill(json=rep, headers=CORS) if "demandes" in r.request.url else r.abort())(rep))
            g.goto(URL + "#dk"); g.wait_for_timeout(9000 if REEL else 1500); g.evaluate("document.querySelector('#demandes').open=true")
            g.wait_for_function("t=>document.querySelector('#demandes div').textContent.includes(t)", arg=attendu, timeout=12000)
            t = g.locator("#demandes").inner_text(); assert not err, err
            assert g.evaluate("document.documentElement.scrollWidth<=innerWidth"), "débordement"
            if REEL: g.locator("#demandes").screenshot(path=f"C:/dev-build/demandes_{w}.png"); print(t[:900] if w == 1280 else "")
            print("OK", nom, w); g.close()
    b.close()
