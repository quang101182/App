"""Chromium hors ligne. Ajouter --mutations pour retirer chaque garde dans le HTML servi."""
import re
import sys
from datetime import datetime, timezone
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from test_dk_refonte_simule import PAGE, URL, fixtures, funnel


def donnees():
    d = fixtures()
    d["devices"] = dict(devices=[])
    d["playstore-stats"]["aggregated"]["last_data_date"] = datetime.now(timezone.utc).date().isoformat()
    d["firebase-stats"]["errors"] = {}
    d["monitoring"]["errors"] = dict(total=0, recent=[])
    d["stt-engine"].update(errors_today=0, errors_yesterday=0, moteurs=[dict(id="groq", label="Groq")])
    for app in ("dkpc", "swp", "soustitrage", "jarvis"):
        d["stt-cout"]["apps"][app] = dict(jours={})
    d.update({
        "funnel": funnel(28),
        "overview": dict(customers_list=[], site_visits=d["visit"],
                         usage_this_month=dict(transcriptions=2, translations=1),
                         credits=dict(used=1, granted=4, remaining=3)),
        "licences": dict(licences=[]),
        "usage": dict(jours=30, total=dict(appareilsUniques=3, appels=7, mots=90, audioSec=30),
                      cout=dict(total=1, stt=1, llm=0), serie=[]),
        "leads_stats": dict(ok=True, total=3, by_type=dict(early=1, custom=1, support=1), acks_sent=3, awaiting=0),
        "releases": [dict(tag_name="v1", published_at="2026-09-10", draft=False, prerelease=False,
                          assets=[dict(name="exemple.zip", download_count=42)])],
        "ondine-downloads.json": dict(snapshots=[]),
        "azure-etat": dict(inconnu=False, ressources=[dict(niveau="ok", nom="test", app="Démo",
                                                            groupe="production", at="2026-10-12T10:15:00Z")]),
    })
    d["visit"]["by_src"] = dict(direct=10)
    d["click"]["by_btn_all"] = {"out:test": 7, "f:download": 9}
    return d


# Chaque mutation doit atteindre l'assertion désignée.
MUTATIONS = {
    1: ("if (manque.length) alerts.unshift", "if (false) alerts.unshift"),
    2: ("!!v?.inconnu || !res.length ||", ""),
    3: ("const partiel = manque.length ||", "const partiel = lignes.some(([,v])=>!v.at) ||"),
    4: ("!valide(v)", "false"),
    5: ("const dlVal = dlRealOk ? dlReal.publicTotal : 'inconnu'", "const dlVal = dlRealOk ? dlReal.publicTotal : dl"),
    6: ("incidents.filter(e => !quotaJour(e))", "incidents"),
}


def exercice(browser, largeur, mutation=0):
    html = PAGE.read_text(encoding="utf-8")
    if mutation:
        a, b = MUTATIONS[mutation]
        assert html.count(a) == 1, a
        html = html.replace(a, b)
    ctx = browser.new_context(viewport=dict(width=largeur, height=920), service_workers="block", timezone_id="UTC")
    page = ctx.new_page()
    page.set_default_timeout(5000)
    erreurs = []
    page.on("pageerror", lambda e: erreurs.append(str(e)))
    page.on("console", lambda m: erreurs.append(m.text) if m.type == "error" else None)
    data = donnees()
    statuts = {}
    suspendre = False
    en_attente = []
    for cle in re.findall(r"tokenKey:\s*'(\w+)'", html):
        ctx.add_init_script(f"localStorage.setItem('{cle}', crypto.randomUUID())")

    def route(r):
        req = r.request
        if req.resource_type == "document":
            return r.fulfill(body=html, content_type="text/html; charset=utf-8")
        if req.resource_type == "script":
            return r.fulfill(body="window.Chart=class{destroy(){} resize(){}}", content_type="application/javascript")
        if req.resource_type not in ("fetch", "xhr"):
            return r.fulfill(status=204)
        key = urlsplit(req.url).path.split("/")[-1]
        if suspendre and key == "azure-etat":
            en_attente.append(r)
            return
        r.fulfill(json=data.get(key, {}), status=statuts.get(key, 200), headers={"Access-Control-Allow-Origin": "*"})

    ctx.route("**/*", route)
    texte = lambda sel: page.locator(sel).inner_text()
    barre = lambda: texte(".freshbar")
    essais = 0

    def capture(nom, sel):
        if not mutation and largeur == 412 and "--captures" in sys.argv:
            page.locator(sel).screenshot(path=f"preuves-l0/{nom}.png")

    def voir(cle):
        nonlocal essais
        essais += 1
        if essais == 1:
            page.goto(URL + "?ancien=1#" + cle)
        else:
            page.evaluate("""async k => {
              if(location.hash !== '#'+k) history.replaceState(null,'','#'+k);
              state.activeKey=k; await refresh(k);
            }""", cle)
        if suspendre:
            page.wait_for_function("Object.values(direct).filter(v=>v.at).length===9")
            assert "Partiel · 9/10" in barre() and "Frais" not in barre(), barre()
            en_attente.pop().fulfill(json=data["azure-etat"], headers={"Access-Control-Allow-Origin": "*"})
        page.wait_for_function("""k => !state.controller && document.querySelector('.freshbar') &&
          (!['st','dk'].includes(k) || Object.values(direct).every(v=>v.at))""", arg=cle)
        assert not erreurs, (cle, erreurs)
        taille = page.evaluate("document.documentElement.scrollWidth-innerWidth")
        assert taille == 0, (cle, taille, barre())
        return texte("#view-root")

    try:
        if mutation in (0, 1):
            t = voir("home")
            assert "Rien à signaler" in t and "Frais" in barre(), t[:1300]
            capture("nominal", ".alert-list")
            if not mutation:
                for cle in ("dk","swp","sv"):
                    page.evaluate("k => {state.cache.delete(k); state.loadedAt.delete(k)}", cle)
            data.update(monitoring={"ok": False}, overview={"ok": False})
            t = voir("home")
            assert "Rien à signaler" not in t and "État incomplet" in t, "P1"
            capture("incomplet", ".alert-list")
            assert all(k in barre() for k in ("DictoKey", "SubWhisper Pro", "StoryVoice"))
            data = donnees()
            data["click"].update(erreurs=["by_btn_all"], by_btn_all={})
            t = voir("home")
            assert "aucun clic" not in t and "Rien à signaler" not in t
            voir("acq")
            assert "Total clics · 30" in texte(".acq-hub")
            assert page.locator(".acq-out").all_inner_texts() == ["inconnu", "30", "inconnu", "inconnu"]
            data = donnees()
            data["click"]["by_btn_all"] = {}
            assert "aucun clic" in voir("home")
            data = donnees()
            data["visit"].update(erreurs=["by_src"], by_src={})
            voir("acq")
            assert "Origine des visites inconnue" in texte(".acq-hub")
            assert page.locator(".acq-recap .kpi-value").nth(2).inner_text() == "120"
        if mutation in (0, 2, 3):
            data = donnees()
            suspendre = not mutation
            voir("st")
            suspendre = False
            assert "Frais" in barre() and "Armée" in texte("#az-banner"), barre()
            if mutation != 3:
                data["azure-etat"] = dict(ressources=[])
                voir("st")
                assert "État inconnu" in texte("#az-banner") and "Armée" not in texte("#az-banner"), "P2"
                capture("azure", "#az-banner")
                for niveau in ("inconnu", "ok"):
                    data["azure-etat"] = dict(inconnu=niveau == "inconnu", ressources=[dict(app="Démo", niveau=niveau)])
                    voir("st")
                    assert "Protégé" not in texte("#az-banner") and "État inconnu" in texte("#az-banner")
                data = donnees()
                data["azure-etat"]["ressources"][0]["niveau"] = "alerte"
                voir("st")
                assert "Alerte" in texte("#az-banner") and "10:15" in texte("#az-banner")
            data = donnees()
            if not mutation:
                del data["stt-cout"]["apps"]["swp"]
                voir("st")
                assert "Partiel · 9/10" in barre() and "Coûts passerelle Pro" in barre()
                assert not page.locator(".cout-total").count() and "DictoKey Android" in texte("#cout-bloc")
            data["stt-cout"] = dict(aujourdhui="invalide", apps={})
            voir("st")
            assert "Partiel · 6/10" in barre() and "Frais" not in barre(), "P3"
            capture("partiel", ".freshbar")
            assert "tentative" in texte("#cout-bloc") and not page.locator(".cout-tuiles").count()
        if mutation in (0, 4):
            data = donnees()
            voir("dk")
            assert "Frais" in barre(), barre()
            ts = page.evaluate("state.loadedAt.get('dk').getTime()")
            data["stats"] = {}
            voir("dk")
            assert page.evaluate("state.loadedAt.get('dk').getTime()") == ts and "dernier relevé du" in texte("#view-root"), "P4"
            capture("cache", "details.acq-when")
            assert page.locator(".dk-essential .kpi-value").first.inner_text() == "6"
            page.reload()
            page.wait_for_function("direct['Moteur Android']?.at")
            assert "dernier relevé du" in texte("#view-root") and "Frais" not in barre()
            assert page.evaluate("state.loadedAt.get('dk').getTime()") == ts
            data = donnees()
            data["playstore-stats"] = {"aggregated": []}
            voir("dk")
            assert "play" in barre() and "Frais" not in barre()
            assert "6" == page.locator(".dk-essential .kpi-value").first.inner_text()
            data = donnees()
            data["recettes"] = dict(ok=True, ecritures={})
            voir("dk")
            page.evaluate("document.getElementById('dk-receipts').open = true")
            page.wait_for_function("direct.recettes?.at")
            assert "recettes" in barre() and "Frais" not in barre()
        if mutation in (0, 5):
            data = donnees()
            voir("acq")
            valeurs = lambda: page.locator(".acq-recap .kpi-value").all_inner_texts()
            assert valeurs() == ["42", "7", "120", "3"], valeurs()
            statuts["releases"] = 202
            voir("acq")
            assert valeurs()[0] == "inconnu", "P5"
            data.update(visit={}, click={}, leads_stats={})
            voir("acq")
            assert valeurs() == ["inconnu"] * 4, valeurs()
            capture("inconnus", ".acq-recap")
            assert "NaN" not in texte("#view-root")
            statuts.clear()
        if mutation in (0, 6):
            data = donnees()
            e = dict(endpoint="transcribe", ts=datetime.now(timezone.utc).isoformat(), status=429, code="daily_limit")
            data["monitoring"]["errors"] = dict(total=1, recent=[e])
            data["stt-engine"]["last_error"] = e
            t = voir("dk")
            assert page.locator("#dk-incident").is_hidden() and "Quota · limite du jour" in t, "P6"
            capture("quota", "#dk-incident + p")
            for status in (429, 503):
                e.update(status=status, code="daily_limit" if status == 429 else "provider", source="provider")
                voir("dk")
                assert "Erreur de transcription" in texte("#dk-incident")
        print(largeur, essais, "rendus, 0 débordement, 0 erreur console ou page")
    finally:
        ctx.close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            for largeur in (412, 1400):
                exercice(browser, largeur)
            if "--mutations" in sys.argv:
                for n in MUTATIONS:
                    try:
                        exercice(browser, 412, n)
                    except AssertionError as e:
                        if str(e) != f"P{n}":
                            raise
                        print(e, "ROUGE attendu")
                    else:
                        raise AssertionError(f"Mutation {n} non détectée")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
