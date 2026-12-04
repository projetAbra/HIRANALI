"""Lit dans la page du film la liste des voix et des sons, pour fabriquer la bande-son au même temps près."""
import json, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "--bind", "127.0.0.1"], cwd=str(pathlib.Path(__file__).parent), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
try:
    with sync_playwright() as p:
        nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = nav.new_page(viewport={"width": 1080, "height": 1920})
        page.goto("http://127.0.0.1:8765/film.html")
        page.evaluate("window.pret")
        m = page.evaluate("window.MONTAGE")
        nav.close()
finally:
    srv.terminate()
open(pathlib.Path(__file__).parent / "montage.json", "w", encoding="utf-8").write(json.dumps(m, ensure_ascii=False, indent=1))
print(m["duree"], "s,", len(m["voix"]), "voix,", len(m["sons"]), "sons :", sorted(set(s["type"] for s in m["sons"])))
