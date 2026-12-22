"""Local smoke test. Install playwright, then run: python qa/menu_smoke.py
Optional CHROME_PATH points to an installed Chromium binary. Synthetic profiles only.
"""
import base64,json,os,pathlib,threading,http.server,functools
from playwright.sync_api import sync_playwright
from urllib.parse import urlencode
ROOT=pathlib.Path(__file__).resolve().parent.parent
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(ROOT)))
threading.Thread(target=srv.serve_forever,daemon=True).start()
def url(stage,role,lang,hide=False,finale="",mode="live"):
 p={"v":2,"stage":stage,"name":"Айша" if lang=="ru" else "Aisha","role":role,"lang":lang,"mode":mode,"voice":"normal","charges":2,"charges_earned":2,"route_done":[0,1,1,2,3,3,4][stage],"keys":["Правило формы"] if stage>0 else [],"secrets":[],"finds":{"coin":2,"weight":1} if stage>0 else {},"abilities":[],"flags":["hide_map"] if hide else [],"finales_seen":[],"inventory":[],"finale":finale or ("keeper" if stage==6 else ""),"log":{},"live":False}
 return f"http://127.0.0.1:{srv.server_port}/"+"profile_v2.html"+"?"+urlencode({"d":base64.urlsafe_b64encode(json.dumps(p,ensure_ascii=False).encode()).decode(),"map":"svg"})
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None,args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"])
 page=b.new_page(viewport={"width":390,"height":844},device_scale_factor=2,is_mobile=True,has_touch=True)
 page.route("https://telegram.org/**",lambda route:route.abort())
 errors=[]
 page.on("pageerror",lambda e:errors.append(str(e)))
 def load(*args,**kwargs):
  page.goto(url(*args,**kwargs),wait_until="load"); page.evaluate("document.fonts.ready"); page.wait_for_timeout(70)
  assert not errors, errors
 load(1,"master","ru")
 page.locator('[data-overview="finds"]').click();assert page.locator("#tab-awards").is_visible()
 assert page.locator("#tab-awards h1").inner_text()=="Находки"
 page.locator('[data-find="coin"]').click();assert page.locator("#fsheet").is_visible()
 page.locator("#fClose").click();assert not page.locator("#fsheet").is_visible()
 page.locator('nav button[data-t=map]').click(); page.locator('[data-overview="hero"]').click()
 assert page.locator("#tab-hero").is_visible()
 page.locator('nav button[data-t=map]').click();page.locator('[data-overview="quests"]').click();assert page.locator("#tab-quests").is_visible()
 page.locator('nav button[data-t=map]').click()
 page.evaluate("window.open = (url) => {window.__walkURL = url}")
 page.locator('#goBtn').click();assert 'travelmode=walking' in page.evaluate("window.__walkURL")
 results=[]
 for width,role,lang,stage,hide,mode in [(320,"master","ru",0,False,"live"),(320,"merchant","en",2,False,"live"),(390,"wanderer","ru",4,True,"live"),(390,"wanderer","en",5,False,"live"),(430,"merchant","en",6,False,"card"),(390,"","ru",0,False,"live")]:
  page.set_viewport_size({"width":width,"height":844});load(stage,role,lang,hide,mode=mode)
  assert page.evaluate("document.documentElement.scrollWidth")<=width, (width,role,lang,stage,page.evaluate("document.documentElement.scrollWidth"))
  if mode=="card":
   assert page.locator("#tab-awards").is_visible() and page.locator("#shareBtn").is_visible()
  else:
   assert page.locator(".journey-next").is_visible()
   assert page.locator(".journey-overview").is_visible()
   if hide:
    assert page.locator("#goBtn").count()==0 and page.locator(".parch-closed").is_visible()
    assert page.locator('[data-map="walk"]').count()==0
   else:
    assert page.locator("#goBtn").is_visible()
    box=page.locator("#goBtn").bounding_box()
    assert box and box["y"]+box["height"]<650,box
   assert page.locator('[data-overview="finds"] .j-metric').inner_text()==("2" if stage>0 else "0")
   if lang=="en":
    assert page.locator('nav button[data-t=map]').inner_text()=="Path"
    assert page.locator('nav button[data-t=awards]').inner_text()=="Awards"
    assert page.locator('[data-overview="finds"] .j-label').inner_text()=="Finds"
  results.append((width,role,lang,stage,hide,mode))
 print("PASS: navigation, inventory links, walking callback, memory restrictions, 6 viewport/state checks:",results)
 b.close()
srv.shutdown()
