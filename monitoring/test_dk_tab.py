# Onglet DictoKey du tableau de bord : cartes « Activation : 1re dictee », « Semaine de bienvenue » (v2.51.0) et
# « Pourquoi ils partent » (v2.66.0), testees dans un vrai Edge contre la VRAIE passerelle. Jeton admin lu dans
# l'environnement (DKA, pose par avec_secret.py), jamais ecrit sur disque ni affiche :
#   python .claude/scripts/avec_secret.py "jeton admin DictoKey (dk-a)" DKA -- python App/monitoring/test_dk_tab.py
# file:// est representatif ICI : la passerelle DictoKey repond Access-Control-Allow-Origin: * (gateway index.js:109).
# « Pourquoi ils partent » : cas reel (carte presente, etat vide ou chiffres = passerelle) + cas SIMULE (fausses donnees
# rendues dans la page de test par renderDkDepart, rien n'est ecrit dans la passerelle). Captures : DK_CAPTURES=<dossier>.
import base64, json, os, pathlib, subprocess, sys, time, urllib.request
import websocket

ATTENDU_VERSION = "v2.74.0-comptes"
PAGE = pathlib.Path("D:/Download/02-Apps-Web/Repo-github/App/monitoring/monitoring-v2.html")
PORT = 9243
PROFIL = pathlib.Path(os.environ["TEMP"]) / "EdgeAuto-dktab"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
GW = "https://api-gateway-dictokey.quang101182.workers.dev"
CAPTURES = os.environ.get("DK_CAPTURES", "").strip()
admin = os.environ.get("DKA", "").strip()
if not admin:
    sys.exit("DKA absent : lancer via avec_secret.py")

proc = subprocess.Popen([EDGE, f"--remote-debugging-port={PORT}", f"--user-data-dir={PROFIL}", "--no-first-run",
                         "--no-default-browser-check", "--headless=new", "--remote-allow-origins=*", "--mute-audio",
                         "--window-size=1280,900", f"file:///{PAGE.as_posix()}"])
time.sleep(6)

def page():
    for _ in range(15):
        try:
            d = json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list"))
            p = [t for t in d if t.get("type") == "page" and "monitoring" in (t.get("url") or "")]
            if p: return p[0]["webSocketDebuggerUrl"]
        except Exception: pass
        time.sleep(2)
    sys.exit("Edge injoignable")

ws = websocket.create_connection(page(), timeout=90); n = 0
def cmd(method, params=None):
    global n
    n += 1
    ws.send(json.dumps({"id": n, "method": method, "params": params or {}}))
    while True:
        m = json.loads(ws.recv())
        if m.get("id") == n: return m.get("result", {})
def ev(expr, attendre=True):
    r = cmd("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": attendre})
    if "exceptionDetails" in r: return {"__exception": str(r["exceptionDetails"])[:300]}
    return r.get("result", {}).get("value")

def gw(path):
    return json.load(urllib.request.urlopen(urllib.request.Request(
        GW + path, headers={"Authorization": f"Bearer {admin}", "User-Agent": "Mozilla/5.0"}), timeout=90))

def capture(nom, largeur):
    """Capture du panneau « Pourquoi ils partent » (et de son voisin « Abonnements & offres » pour comparer)."""
    if not CAPTURES: return
    cmd("Emulation.setDeviceMetricsOverride", {"width": largeur, "height": 900, "deviceScaleFactor": 1, "mobile": largeur < 600})
    time.sleep(1)
    r = ev("""(() => { const a = document.getElementById('dk2-offres'), b = document.getElementById('dk2-depart');
      a.dataset.open = 'false'; b.scrollIntoView(); const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return { x: 0, y: ra.top + scrollY, w: innerWidth, h: rb.bottom - ra.top }; })()""")
    shot = cmd("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True,
                                          "clip": {"x": 0, "y": r["y"], "width": r["w"], "height": min(r["h"], 2400), "scale": 1}})
    p = pathlib.Path(CAPTURES) / f"{nom}.png"
    p.write_bytes(base64.b64decode(shot["data"])); print(f"  (capture) {p}")

# Lignes de chaque carte de « Pourquoi ils partent » : [{titre, lignes: [[libelle, [colonnes]]], barres: {libelle: largeur}}]
LIRE_DEPART = """(() => [...document.querySelectorAll('#dk2-depart .fb-grid > .fb-card')].map(c => ({
  titre: c.querySelector('.chart-title').textContent,
  lignes: [...c.querySelectorAll('.step-head')].map(h => [h.firstElementChild.textContent, [...h.querySelectorAll('.q-cols span')].map(s => s.textContent)]),
  barres: Object.fromEntries([...c.querySelectorAll('.step')].map(s => [s.querySelector('.step-head span').textContent, s.querySelector('.step-bar i').style.width]))
})))()"""

ok = ko = 0
def t(nom, cond, detail=""):
    global ok, ko
    if cond: ok += 1; print(f"  OK    {nom}")
    else: ko += 1; print(f"  ECHEC {nom}{' — ' + str(detail)[:300] if detail else ''}")

try:
    print("=== JS vivant ===")
    t(f"VERSION = {ATTENDU_VERSION}", str(ev("typeof VERSION !== 'undefined' && VERSION")).startswith(ATTENDU_VERSION), ev("typeof VERSION !== 'undefined' && VERSION"))
    t("les fonctions existent", ev("typeof renderDkPremiereDictee === 'function' && typeof renderDkBienvenue === 'function' && typeof renderDkDepart === 'function'") is True)

    print("\n=== Onglet DictoKey, vraies donnees ===")
    ev(f"localStorage.setItem('monitoring_admin_token', {json.dumps(admin)}); 1", attendre=False)
    ev("Object.keys(localStorage).filter(k=>k.startsWith('monitoring_v2_cache')).forEach(k=>localStorage.removeItem(k)); 1", attendre=False)
    ev("location.hash = '#dk'; location.reload(); true", attendre=False)
    time.sleep(5)
    ws.close(); ws = websocket.create_connection(page(), timeout=90); n = 0
    for _ in range(40):
        if ev("!!document.querySelector('#dk2-depart')"): break
        time.sleep(2)
    txt = ev("document.querySelector('#view-root')?.textContent || ''") or ""
    t("pas d'ecran « jeton requis »", ev("!!document.querySelector('[data-token-save]')") is False)
    act = ev("document.querySelector('#dk2-activation')?.textContent || ''") or ""
    off = ev("document.querySelector('#dk2-offres')?.textContent || ''") or ""
    t("carte 1re dictee rendue", "🎯 Activation" in act and "Installations qui font une 1ʳᵉ vraie dictée" in act, act[:200])
    i = txt.find("Installations qui font"); print("  (info)", txt[i:i + 260].replace("\n", " "))
    t("carte 1re dictee : un total chiffre", "Total" in txt[i:i + 400] and "%" in txt[i:i + 400])
    t("carte bienvenue rendue", "Semaine de bienvenue" in off and "Interrupteur :" in off, off[:200])
    txt = off; j = txt.find("Interrupteur :"); print("  (info)", txt[j:j + 260].replace("\n", " "))
    reel = gw("/admin/bienvenue?days=1")["config"]["mode"]
    attendu = {"off": "Éteinte", "ombre": "Ombre", "test": "Test", "on": "Active"}[reel]
    t(f"interrupteur affiche = etat reel de la passerelle ({reel} -> {attendu})", attendu in txt[j:j + 60], txt[j:j + 80])
    t("aucun BUG signale sur les vraies donnees", "BUG" not in txt[j:j + 2000])
    t("les autres cartes restent rendues (accueil)", "Nouvel accueil (app 2.75+)" in act)

    print("\n=== Pourquoi ils partent, vraies donnees ===")
    dep = ev("document.querySelector('#dk2-depart')?.textContent || ''") or ""
    t("carte « 🚪 Pourquoi ils partent » presente", "🚪 Pourquoi ils partent" in dep, dep[:200])
    # v2.74.0 : le bandeau dit la vérité (2.80 en ligne le 01/12 ; nos événements de test sont exclus par la passerelle)
    t("bandeau : 2.80 en ligne depuis le 01/12/2026, règles mélangées",
      "App 2.80 en ligne depuis le 01/12/2026" in dep and "mélange les deux règles" in dep and "en examen" not in dep, dep[:320])
    t("bandeau : plus d'« événements de test inclus », exclusion dite", "inclus" not in dep and "sont exclus" in dep, dep[:320])
    print("  (info)", dep[:300].replace("\n", " "))
    # refresh=1 : sans lui, le cache KV (1 h) d'une passerelle anterieure rendrait un JSON sans le detail (v1.18.5)
    fb = {p: gw(f"/admin/firebase-stats?period={p}&refresh=1") for p in ("7d", "28d")}
    def total(f):
        a = f.get("aggregated") or {}; e = a.get("events") or {}
        return sum(r.get("count", 0) for r in a.get("questions_depart") or []) + sum((e.get(k) or {}).get("count", 0) for k in ("leave_ask_shown", "limit_ask_shown"))
    t("la passerelle rend questions_depart sur 7 j et 28 j", all(isinstance((f.get("aggregated") or {}).get("questions_depart"), list) for f in fb.values()),
      {p: (f.get("errors") or {}).get("questions_depart") for p, f in fb.items()})
    # v2.73.0 : « Qui a répondu » rendu avec la réponse BRUTE de la passerelle (pas le cache local du tableau de bord)
    det = (fb["28d"].get("aggregated") or {}).get("questions_depart_detail")
    ev("""(() => { const s = document.getElementById('dk2-depart'); s.dataset.open = 'true';
      document.getElementById('dk2-depart-content').innerHTML = renderDkDepart(%s, %s); return 1; })()""" % (json.dumps(fb["7d"]), json.dumps(fb["28d"])))
    n_dom = ev("document.querySelectorAll('#dk2-depart [data-role^=dk-detail] .step-head').length")
    t("vraies donnees : « Qui a répondu » = le detail de la passerelle (28 j), ligne pour ligne",
      isinstance(det, list) and n_dom == len(det), {"passerelle": len(det) if isinstance(det, list) else det, "dom": n_dom})
    if all(total(f) == 0 for f in fb.values()):
        t("passerelle vide -> etat vide explicite", "Aucune réponse encore (app 2.79" in dep and "délai Google ~24 h" in dep, dep[:300])
        t("etat vide = une ligne grisee, pas de carte", ev("document.querySelectorAll('#dk2-depart .fb-card').length === 0 && !!document.querySelector('#dk2-depart .no-data')") is True)
    else:
        cartes = ev(LIRE_DEPART)
        mont = [(fb["7d"]["aggregated"].get("events") or {}).get(k, {}).get("count", 0) for k in ("leave_ask_shown", "limit_ask_shown")]
        t("passerelle non vide -> 2 blocs, « Montrée » = passerelle 7 j",
          len(cartes) == 2 and [dict(c["lignes"])["Montrée (fois)"][0] for c in cartes] == [f"{v:,}".replace(",", "\u202f") for v in mont], cartes)
    capture("depart-reel-1280", 1280)

    print("\n=== Pourquoi ils partent, donnees SIMULEES (dans la page seulement) ===")
    fake = """(() => {
      const fb = (shown, rows) => ({ aggregated: { events: { leave_ask_shown: { count: shown[0] }, limit_ask_shown: { count: shown[1] } },
        questions_depart: rows.map(([question, reponse, count]) => ({ question, reponse, count, users: count })) }, errors: {} });
      const f7 = fb([10, 4], [['depart', 'works_badly', 3], ['depart', 'other', 2], ['depart', 'setup_hard', 1], ['limite', 'too_expensive', 1]]);
      const f28 = fb([40, 8], [['depart', 'works_badly', 8], ['depart', 'other', 5], ['depart', 'setup_hard', 3], ['depart', 'just_testing', 4],
        ['limite', 'too_expensive', 3], ['limite', 'enough', 3], ['limite', 'inconnu_x', 1]]);
      const s = document.getElementById('dk2-depart'); s.dataset.open = 'true';
      document.getElementById('dk2-depart-content').innerHTML = renderDkDepart(f7, f28); return 1; })()"""
    ev(fake)
    cartes = ev(LIRE_DEPART) or []
    print("  (info)", json.dumps(cartes, ensure_ascii=False)[:600])
    t("2 blocs titres", [c["titre"] for c in cartes] == ["Question départ", "Question limite atteinte"], cartes)
    if len(cartes) == 2:
        d, l = dict(cartes[0]["lignes"]), dict(cartes[1]["lignes"])
        t("en-tete des colonnes 7 j / 28 j", d.get("") == ["7 j", "28 j"], d.get(""))
        t("depart : montree 10 / 40, reponses 6 / 20", d.get("Montrée (fois)") == ["10", "40"] and d.get("Réponses") == ["6", "20"], d)
        t("depart : taux 60 % / 50 %", d.get("Taux de réponse") == ["60 %", "50 %"], d.get("Taux de réponse"))
        t("depart : libelles FR et nombres", d.get("Ça marchait mal") == ["3", "8"] and d.get("Autre raison (notification)") == ["2", "5"]
          and d.get("Trop compliqué à installer") == ["1", "3"] and d.get("Je voulais juste tester") == ["0", "4"]
          and d.get("J’utilise déjà autre chose") == ["0", "0"] and d.get("Ne plus demander") == ["0", "0"], d)
        t("depart : barre = part sur 28 j (8/20 = 40 %, 0 -> vide)", cartes[0]["barres"].get("Ça marchait mal") == "40%" and cartes[0]["barres"].get("Ne plus demander") == "0%", cartes[0]["barres"])
        t("limite : montree 4 / 8, reponses 1 / 7, taux 25 % / 88 %", l.get("Montrée (fois)") == ["4", "8"] and l.get("Réponses") == ["1", "7"] and l.get("Taux de réponse") == ["25 %", "88 %"], l)
        t("limite : libelles FR", l.get("Trop cher pour moi") == ["1", "3"] and l.get("La limite du jour me suffit") == ["0", "3"]
          and "Je ne sais pas ce qu’apporte Premium" in l and "Pas encore assez essayé" in l, l)
        t("limite : reponse inconnue affichee telle quelle", l.get("inconnu_x") == ["0", "1"], l)
    note = ev("document.querySelector('#dk2-depart-content .lg-row')?.textContent || ''") or ""
    t("note « Autre raison » = 2 reponses pour 1 personne", "« Autre raison » touché puis réponse sur la carte = 2 réponses pour 1 personne" in note, note)
    t("jeton absent du DOM", admin not in (ev("document.documentElement.outerHTML") or ""))
    capture("depart-simule-1280", 1280)

    print("\n=== Qui a repondu (v2.73.0) : detail par appareil ===")
    LIRE_DETAIL = """(() => { const c = document.querySelector('#dk2-depart [data-role="dk-detail"]'); return c ? {
      titre: c.querySelector('.chart-title').textContent,
      lignes: [...c.querySelectorAll('.step-head')].map(h => [h.firstElementChild.textContent, h.lastElementChild.textContent]),
      profils: [...c.querySelectorAll('div[style]')].map(d => d.textContent).filter(x => x.startsWith('App ')) } : null; })()"""
    SIMULE_DETAIL = """(() => {
      const base = (detail) => ({ aggregated: { events: {}, questions_depart: [], questions_depart_detail: detail }, errors: {} });
      const s = document.getElementById('dk2-depart'); s.dataset.open = 'true';
      document.getElementById('dk2-depart-content').innerHTML = renderDkDepart(base([]), base(%s)); return 1; })()"""
    LIGNES_DETAIL = [
        {"date": "20261203", "evenement": "leave_reason", "question": "depart", "reponse": "works_badly", "version": "2.79.0",
         "pays": "Sudan", "modele": "SM-A165F", "android": "16", "count": 1, "users": 1},
        {"date": "20261203", "evenement": "leave_ask_shown", "question": "depart", "reponse": "(not set)", "version": "2.79.0",
         "pays": "Sudan", "modele": "SM-A165F", "android": "16", "count": 1, "users": 1},
        {"date": "20261129", "evenement": "limit_reason", "question": "limite", "reponse": "inconnu_x", "version": "2.80.0",
         "pays": "Brazil", "modele": "SM-A566E", "android": "17", "count": 2, "users": 1}]
    ev(SIMULE_DETAIL % json.dumps(LIGNES_DETAIL))
    d = ev(LIRE_DETAIL) or {}
    print("  (info)", json.dumps(d, ensure_ascii=False)[:500])
    t("carte « Qui a répondu » rendue", d.get("titre") == "Qui a répondu", d.get("titre"))
    lg = d.get("lignes") or []
    t("3 lignes, date en JJ/MM, nombre a droite", len(lg) == 3 and [l[1] for l in lg] == ["1", "1", "2"] and lg[2][0].startswith("29/11"), lg)
    t("reponse = libelle FR, question montree = « question montree »",
      "Ça marchait mal" in lg[0][0] and "question montrée" in lg[1][0] and "inconnu_x" in lg[2][0] and "Question limite atteinte" in lg[2][0], lg)
    t("profil : app, pays, modele, Android", (d.get("profils") or [""])[0] == "App 2.79.0 · Sudan · SM-A165F · Android 16", d.get("profils"))
    ev(SIMULE_DETAIL % "undefined")
    t("champ absent (cache d une passerelle anterieure) -> message d attente, pas un affichage vide",
      "pas encore disponible" in (ev("document.querySelector('#dk2-depart-content')?.textContent || ''") or ""), "carte")
    ev(SIMULE_DETAIL % "[]")
    t("aucune ligne -> pas de carte", ev("!!document.querySelector('#dk2-depart [data-role^=dk-detail]')") is False)
    ev(SIMULE_DETAIL % json.dumps(LIGNES_DETAIL))
    capture("detail-simule-1280", 1280)
    # erreurs rendues par la passerelle (rapport GA4 en echec) : message explicite, pas un tableau vide
    ev("""(() => { const s = document.getElementById('dk2-depart'); s.dataset.open = 'true';
      document.getElementById('dk2-depart-content').innerHTML = renderDkDepart({ aggregated: { events: {}, questions_depart: [] }, errors: {} },
        { aggregated: { events: {}, questions_depart: [] }, errors: { questions_depart_detail: 'HTTP 400' } }); return 1; })()""")
    t("erreur passerelle -> dit pourquoi", "Détail par appareil indisponible" in (ev("document.querySelector('#dk2-depart-content')?.textContent || ''") or ""))
    ev(SIMULE_DETAIL % json.dumps(LIGNES_DETAIL))

    print("\n=== 360 px : le detail ne deborde pas ===")
    cmd("Emulation.setDeviceMetricsOverride", {"width": 360, "height": 800, "deviceScaleFactor": 1, "mobile": True})
    time.sleep(1)
    dep360 = ev("""(() => { const de = document.documentElement, el = document.getElementById('dk2-depart'), out = [];
      el.querySelectorAll('[data-role^=dk-detail] *').forEach(c => { const r = c.getBoundingClientRect(); if (r.width && r.right > 360.5) out.push((c.className || c.tagName) + ' right=' + Math.round(r.right)); });
      return { page: de.scrollWidth <= de.clientWidth, deborde: out.slice(0, 5) }; })()""")
    t("detail : la page ne deborde pas a 360 px", bool(dep360) and dep360.get("page") is True, dep360)
    t("detail : aucune ligne ne sort du cadre a 360 px", bool(dep360) and not dep360.get("deborde"), dep360)
    capture("detail-simule-360", 360)
    cmd("Emulation.setDeviceMetricsOverride", {"width": 1280, "height": 900, "deviceScaleFactor": 1, "mobile": False})
    ev(fake)

    print("\n=== 360 px : rien ne deborde (avec les donnees simulees) ===")
    cmd("Emulation.setDeviceMetricsOverride", {"width": 360, "height": 800, "deviceScaleFactor": 1, "mobile": True})
    ev("document.querySelectorAll('details').forEach(d => d.open = true); document.querySelectorAll('.panel').forEach(p => p.dataset.open = 'true'); 1", attendre=False)
    time.sleep(2)
    larg = ev("""(() => { const de = document.documentElement; const out = [];
      for (const id of ['dk2-activation', 'dk2-offres', 'dk2-depart']) {
        const el = document.getElementById(id);
        if (!el) { out.push(id + ':absent'); continue; }
        el.querySelectorAll('*').forEach(c => { if (c.scrollWidth > c.clientWidth + 1 && getComputedStyle(c).overflowX !== 'visible') out.push(id + ':' + c.className); });
        el.querySelectorAll('*').forEach(c => { const r = c.getBoundingClientRect(); if (r.width && r.right > 360.5) out.push(id + ':' + (c.className || c.tagName) + ' right=' + Math.round(r.right)); });
      }
      const nums = [...document.querySelectorAll('#dk2-depart .q-cols')].map(q => Math.round(q.getBoundingClientRect().right));
      return { page: de.scrollWidth <= de.clientWidth, details: out.slice(0, 8), numsAlignes: new Set(nums).size <= 2 }; })()""")
    t("la page ne deborde pas a 360 px", bool(larg) and larg.get("page") is True, larg)
    t("aucun element des 3 cartes ne sort ni ne scrolle", bool(larg) and not larg.get("details"), larg)
    t("nombres alignes a droite (meme bord droit par carte)", bool(larg) and larg.get("numsAlignes") is True, larg)
    capture("depart-simule-360", 360)
finally:
    try: ws.close()
    except Exception: pass
    proc.terminate()
print(f"\nVERDICT : {ok} OK, {ko} ECHEC")
sys.exit(0 if ko == 0 else 1)
