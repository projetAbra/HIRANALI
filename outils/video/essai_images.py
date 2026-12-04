"""Dessine quelques images du film à des instants choisis, pour les regarder avant le rendu complet."""
import sys, json, pathlib, subprocess, time
from playwright.sync_api import sync_playwright
temps = [float(x) for x in sys.argv[1].split(",")]
sortie = sys.argv[2] if len(sys.argv) > 2 else "/tmp/film-tests"
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "--bind", "127.0.0.1"], cwd=str(pathlib.Path(__file__).parent), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
erreurs = []
try:
    with sync_playwright() as p:
        nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--force-device-scale-factor=1"])
        page = nav.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
        page.on("pageerror", lambda e: erreurs.append(str(e)))
        page.on("console", lambda m: erreurs.append(m.text) if m.type == "error" else None)
        page.on("response", lambda r: erreurs.append("404 " + r.url) if r.status >= 400 else None)
        page.goto("http://127.0.0.1:8765/film.html")
        page.evaluate("window.pret")
        for t in temps:
            page.evaluate(f"window.rendre({t})")
            page.screenshot(path=f"{sortie}/t_{t:06.2f}.jpg", type="jpeg", quality=88)
        nav.close()
finally:
    srv.terminate()
print("erreurs :", erreurs[:5])
