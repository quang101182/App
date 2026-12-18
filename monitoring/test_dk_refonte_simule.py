"""Banc P2.4 sans réseau. python monitoring/test_dk_refonte_simule.py"""
import re
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright, expect

PAGE = Path(__file__).with_name("monitoring-v2.html")
URL = "https://simulation.invalid/monitoring-v2.html"
DAY = "2024-02-13"
NA = "donnée indisponible"
PANELS = ["dk2-activation", "dk2-offres", "dk2-canaux", "dk-devices",
          "dk2-fiabilite", "dk2-usage", "dk2-depart", "dk2-play", "dk2-infra"]


def funnel(days):
    def series(steps, counts, axis=None, group=None):
        rows = [dict(step=f"{i}. {name}", users=n)
                for i, (name, n) in enumerate(zip(steps, counts), 1)]
        if axis:
            rows = [dict(row, breakdown=b) for row in rows for b in ("RESERVED_TOTAL", group)]
        return dict(steps=steps, breakdown=axis, rows=rows)

    path = ["onb_path_bubble", "onb_perm1_ok", "onb_perm2_ok", "onb_rehearsal_ok|first_dictation"]
    return dict(days=days, fetched_at=DAY, funnels=dict(
        premiere_dictee=series(["first_open", "first_dictation"], [days*2, days],
                               "firstUserDefaultChannelGroup", "Direct"),
        accueil_bulle=series(["first_open"] + path, [56, 23, 16, 14, 11]),
        accueil_clavier=series(["first_open", "onb_path_keyboard"] + path[1:], [56, 17, 15, 13, 9]),
        accueil_essai=series(["first_open", "onb_try_started", "onb_try_succeeded",
                              "onboarding_completed", "first_dictation"], [56, 31, 24, 21, 17]),
        accueil_bulle_version=series(path, [23, 16, 14, 11], "appVersion", "2.82.0"),
        tuto_p1=series(["onb_p1_open", "onb_perm1_ok"], [20, 13], "mobileDeviceBranding", "Marque test"),
        tuto_p2=series(["onb_p2_guide_view", "onb_p2_open", "onb_perm2_ok"],
                       [14, 11, 6], "mobileDeviceBranding", "Marque test")))


def fixtures():
    devices = [dict(deviceId=f"simulation-{i:03d}", tier="free" if i else "premium",
                    createdAt="2024-02-01T10:00:00Z", lastSeen=DAY+"T08:00:00Z",
                    deviceModel="Modèle simulé", country="FR", appVersion="2.82.0")
               for i in range(31)]
    devices.extend([dict(devices[1], deviceId="pc_test"), dict(devices[1], deviceId="fantome",
                    lastSeen=devices[1]["createdAt"])])
    daily = [dict(date=DAY, by_platform=dict(mobile=19, pc=55), transcribe=dict(count=71))]
    events = dict(acquisition_ask_shown=dict(count=21, users=20), app_remove=dict(count=4, users=4))
    ga = dict(events=events, questions_depart=[dict(question="depart", reponse="setup_hard", count=2, users=2)], d28=dict(active_users=83, new_users=56), top_countries=[dict(country="France", active_users=19)],
              attribution_v2617=dict(install_source=[dict(source="Test vidéo", count=9, users=8)],
                                     install_content=[dict(content="guide", count=8, users=8)],
                                     oem_kill_brand=[dict(brand="Marque test", count=5, users=2)]),
              decouverte=[dict(source="Proche", count=12, users=12)],
              acquisition_channels=[dict(channel="Direct", sessions=79, new_users=56)],
              essais_rates_raisons=[dict(cause="silence", pays="France", count=3, users=2)],
              raisons_par_evenement=[dict(evenement="onb_try_"+e, cause=c, count=2, users=2)
                                     for e, c in [("skipped", "sans_essai"), ("left", "enregistrement")]])
    split = dict(utilisateurs=dict(bulle_seule=3, clavier_seul=2, les_deux=1, autres=0),
                 dictees=dict(bubble=7, ime=6))
    return {
        "monitoring": dict(ok=True, period="7d", daily=daily, dau=dict(daily=[dict(date=DAY, count=9, by_platform=dict(mobile=6, pc=3))]),
                           errors=dict(total=8, recent=[]), latency=dict(summary=dict(transcribe=dict(avg=511, p50=511, p95=901, max=1100))),
                           subscriptions_google=dict(ok=True, active=13, as_of=DAY, period="202402",
                                                     new_in_period=5, cancelled_in_period=2, by_country={"FR": 13})),
        "devices": dict(ok=True, count=len(devices), devices=devices),
        "stats": dict(ok=True, stats=dict(today=dict(transcriptions=15, rewrites=4, corrections=1, translations=2), estimated_cost_month=dict(groq_llm="$0.21", azure_translate="$0.32",
                                                                     groq_whisper="$0.08", total="$0.61"))),
        "stt-cout": dict(aujourdhui=DAY, apps=dict(dk=dict(jours={DAY: {"groq": dict(n=17, s=90, u=0.07, nm=0)}}))),
        "source-split": dict(j7=split, j30=split),
        "firebase-stats": dict(ok=True, aggregated=ga, errors=dict(usage_fonctions="Erreur GA4 simulée")),
        "bienvenue": dict(config=dict(mode="on", test=[]), refus=[], ombre=[]),
        "playstore-stats": dict(ok=True, aggregated=dict(rating_avg=4.25, rating_count=None, installs_28d=47,
                                 installs_cumulative=151, active_devices_net=111, lost_total=40, last_data_date=DAY,
                                 store_visitors_28d=102, store_acquisitions_28d=34, conversion_rate_28d=33.33)),
        "stt-engine": dict(engine="groq", errors_today=8, last_error=None, garde=dict(coupe=None)),
        "rtdn-log": dict(ok=True, configured=True, days=14, total_events=1, daily=[dict(date=DAY, count=1,
                         events=[dict(ts=DAY+"T11:00:00Z", notificationType=2, action="no-op")])]),
        "recettes": dict(ok=True, ecritures=[], totaux={}),
        "visit": dict(total=120, today=6), "click": dict(total=30, today=1, by_btn_all=dict(hero=30))
    }


def exercise(browser, width, output, html, empty=False):
    context = browser.new_context(viewport=dict(width=width, height=920), service_workers="block")
    page = context.new_page()
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(e.stack or str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    data = {"stt-cout": dict(aujourdhui=DAY, apps={})} if empty else fixtures()

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        requests.append(url.path + "?" + url.query)
        if req.resource_type == "document":
            return route.fulfill(content_type="text/html; charset=utf-8", body=html)
        if req.resource_type == "script":
            # Substitut du CDN. Vérifier les séries transmises sans charger Chart.js.
            return route.fulfill(content_type="application/javascript", body="""
              window.Chart = class { constructor(el, cfg) { this.data=cfg.data }
                destroy() {} resize() {} };
            """)
        if req.resource_type not in ("xhr", "fetch"):
            return route.fulfill(status=204)
        key = url.path.split("/")[-1]
        args = parse_qs(url.query)
        result = data.get(key, {})
        if not empty and key == "funnel":
            result = funnel(int(args["days"][0]))
        if not empty and key == "monitoring" and "device" in args:
            result = dict(ok=True, device=args["device"][0], period="30d", daily=[dict(date=DAY, transcribe=dict(count=7))])
        route.fulfill(json=result, headers={"Access-Control-Allow-Origin": "*"})

    context.route(re.compile(".*"), intercept)
    for key in re.findall(r"tokenKey:\s*'(\w+)'", html):
        page.add_init_script(f"localStorage.setItem('{key}', 'simulation')")
    page.set_default_timeout(20000)
    expect.set_options(timeout=15000)
    try:
        page.goto(URL + ("?ancien=1#home" if empty else "#dk"))
        page.wait_for_load_state("networkidle")
        assert not errors, errors
        if empty:
            for endpoint in ("visit", "click"):
                assert requests.count(f"/api/{endpoint}?page=dk") == 1, requests
            apps = page.evaluate("APPS.filter(a=>a.key!=='dk').map(a=>a.key)")
            for app in apps:
                page.goto(URL + "?ancien=1&" + app + "#" + app)
                page.wait_for_function("k=>state.activeKey===k && !state.controller", arg=app)
                page.wait_for_load_state("networkidle")
                assert not errors, (app, errors)
                assert page.locator("#view-root h1").count() == 1
                assert not page.locator("[data-token-save]").count(), app
            print("Onglets vides", apps, "0 erreur, accueil 1 visite + 1 clic")
            return

        panels = page.locator("#view-root .panel")
        assert panels.evaluate_all("ps=>ps.map(p=>p.id)") == PANELS
        assert panels.evaluate_all("ps=>ps.map(p=>p.dataset.open==='true')") == [True]*4+[False]*5, "ouvertures Appareils"
        assert not page.locator(".dk-fold[open]").count()
        jump = page.locator("[data-dk-jump]")
        assert jump.is_visible(), "lien direct absent"
        alert = page.locator("#dk-incident")
        expect(alert).to_be_hidden()
        assert "/admin/stt-engine?" in requests
        expect(page.locator(".dk-essential")).to_contain_text("50%")
        expect(page.locator(".dk-essential")).to_contain_text("Avis · "+NA)
        expect(page.locator(".dk-essential .kpi-value").nth(0)).to_have_text("6")
        expect(page.locator(".dk-essential .kpi-value").nth(1)).to_have_text("17")
        expect(page.locator(".dk-essential .kpi-note").nth(1)).to_contain_text("+4 réécr.")
        expect(page.locator(".dk-essential .kpi-value").nth(3)).to_have_text("5")
        expect(page.locator("#dk2-offres")).to_contain_text(NA)
        expect(page.locator("#dk2-canaux")).to_contain_text("Test vidéo")
        expect(page.locator("#dk2-activation")).to_contain_text("silence")
        expect(page.locator("#dk2-canaux")).to_contain_text("25%")
        assert page.evaluate("dkCharts.activity.data.datasets[0].data") == [19]
        page.screenshot(path=output/f"haut-{width}.png")
        jump.click()
        top = page.locator("#dk-devices .panel-toggle")
        expect(top).to_be_in_viewport(ratio=1)
        assert page.evaluate("scrollY") > 0
        print(width, "Appareils y =", top.bounding_box()["y"], flush=True)
        page.screenshot(path=output/f"lien-{width}.png")
        assert page.locator(".dev-row").count() == 30
        page.locator('[data-dev-page="next"]').click()
        assert page.locator(".dev-row").count() == 1
        page.locator("#dk-dev-search").fill("simulation-000")
        expect(page.locator(".dev-row")).to_have_count(1)
        page.locator(".dev-row").click()
        expect(page.locator(".dev-panel")).to_contain_text("simulation-000")
        assert page.locator("#dk-devices details").count() == 1
        for n in (7, 14, 28):
            page.locator(f'[data-dk-days="{n}"]').click()
            expect(page.locator("#dk-first")).to_contain_text(f"{n} / {2*n}")
        page.locator('[data-dk-axis="marque"]').click()
        expect(page.locator("#dk-tutorial")).to_contain_text("Marque test")
        page.locator('[data-dk-axis="version"]').click()
        expect(page.locator("#dk-tutorial")).to_contain_text("2.82.0")
        for key in PANELS[4:]:
            page.locator(f"#{key} .panel-toggle").click()
        page.evaluate("document.querySelectorAll('#view-root details').forEach(d=>d.open=true)")
        expect(page.locator("#dk-rtdn")).to_contain_text("no-op")
        expect(page.locator("#dk-receipts")).to_contain_text(NA)
        expect(page.locator("#dk2-usage")).to_contain_text("Erreur GA4 simulée")
        assert page.locator('.panel[data-open="true"]').count() == 9
        size = page.evaluate("[document.documentElement.scrollWidth,innerWidth]")
        assert size == [width, width], size
        page.evaluate("window.scrollTo(0,0)")
        page.screenshot(path=output/f"deplie-{width}.png", full_page=True)
        engine = data["stt-engine"]
        engine["garde"]["coupe"] = dict(at=DAY, heures=9, seuilHeures=8)
        del data["monitoring"]["subscriptions_google"]["new_in_period"]
        page.evaluate("refresh('dk')")
        expect(alert).to_contain_text("Coupe-circuit")
        expect(alert).to_be_visible()
        expect(page.locator(".dk-essential .kpi-value").nth(3)).to_have_text(NA)
        page.screenshot(path=output/f"incident-{width}.png")
        engine["garde"]["coupe"] = None
        engine["last_error"] = dict(ts=(datetime.now(timezone.utc)-timedelta(minutes=29)).isoformat(), status=503)
        page.clock.install()
        page.evaluate("refresh('dk')")
        expect(alert).to_contain_text("Erreur de transcription")
        page.clock.fast_forward(61000)
        expect(alert).to_be_hidden()
        assert not errors, errors
        print("Largeurs", size, "0 erreur", flush=True)
    finally:
        if errors:
            print(errors)
        context.close()


def main():
    html = PAGE.read_text(encoding="utf-8")
    output = Path(tempfile.mkdtemp(prefix="dk-refonte-"))
    print(output, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            for width in (412, 884, 1400):
                exercise(browser, width, output, html)
            exercise(browser, 1400, output, html, empty=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
