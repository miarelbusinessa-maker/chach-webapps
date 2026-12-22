"""Local discovery UI smoke. Run with Playwright Chromium; only fictional demo data."""
import os, pathlib, threading, http.server, functools
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(ROOT)))
threading.Thread(target=srv.serve_forever,daemon=True).start()
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None,
            args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"])
        page=browser.new_page(viewport={"width":390,"height":740},device_scale_factor=1,is_mobile=True,has_touch=True)
        page.route("https://telegram.org/**",lambda route:route.abort())
        errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        base=f"http://127.0.0.1:{srv.server_port}/profile_v2.html?demo=1&finds=1&map=svg&stage=3&role="
        page.goto(base+"master",wait_until="domcontentloaded")
        page.locator("[data-find-task]").first.wait_for()
        assert page.locator("[data-find-task]").count()==4
        assert page.locator(".hidden-cache[data-find-task]").count()==0
        assert "Схема прохождения без масштаба" not in page.locator("body").inner_text()
        assert page.locator("#goBtn").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth")<=390
        page.locator("[data-find-task=coin]").click()
        page.locator(".map-find-option").nth(0).click()
        assert "Не совсем" in page.locator(".map-find-message").inner_text()
        page.locator(".map-find-option").nth(1).click()
        assert page.locator(".map-find-reward").is_visible()
        page.locator(".map-find-close").click()
        assert page.locator("[data-find-task=coin]").inner_text()=="✓"
        page.locator("[data-find-task=tile-star]").click()
        assert page.locator("input[type=file]").is_visible()
        # Photo is deliberately local; no upload endpoint and no body field.
        assert not page.locator("form[action]").count()
        page.locator(".map-find-close").click()
        page.goto(base+"wanderer",wait_until="domcontentloaded")
        page.locator("[data-find-task=bell]").wait_for()
        assert page.locator(".hidden-cache[data-find-task]").count()==1
        page.locator("[data-find-task=bell]").click()
        assert "Тайник Странника" in page.locator(".map-find-heading").inner_text()
        page.locator(".map-find-close").click()
        page.goto(base+"wanderer&hide_map=1",wait_until="domcontentloaded")
        assert page.locator(".parch-closed").is_visible()
        assert page.locator("[data-find-task]").count()==0
        assert page.locator("#goBtn").count()==0
        assert not errors,errors
        print("PASS: compact layout, role marker visibility, wrong/right answer, reward, local photo, memory restriction")
        browser.close()
finally:
    srv.shutdown()
