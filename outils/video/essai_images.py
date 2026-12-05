import subprocess, sys, time
from playwright.sync_api import sync_playwright
T = [float(x) for x in sys.argv[1].split(",")]
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8767", "--bind", "127.0.0.1"], cwd="/home/claude/video", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
    with sync_playwright() as p:
        nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--force-device-scale-factor=1"])
        page = nav.new_page(viewport={"width": 1080, "height": 1920})
        err = []; page.on("pageerror", lambda e: err.append(str(e)))
        page.goto("http://127.0.0.1:8767/film.html")
        page.evaluate("window.pret")
        for t in T:
            page.evaluate(f"window.rendre({t})")
            page.screenshot(path=f"/tmp/film-{t:05.2f}.jpg", type="jpeg", quality=85)
        print("erreurs", err)
        nav.close()
finally:
    srv.terminate()
