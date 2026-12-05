"""Rendu du film : chaque scène est dessinée image par image dans Chrome et encodée directement par ffmpeg,
puis les scènes sont mises bout à bout sans réencodage et la bande-son est ajoutée."""
import os, subprocess, sys, time, pathlib
from playwright.sync_api import sync_playwright

ICI = pathlib.Path("/home/claude/video"); SC = ICI / "scenes"
FPS = 30
COUPES = [0, 8, 18, 26, 36, 46, 54, 62, 70, 78]
seules = [int(x) for x in sys.argv[1].split(",")] if len(sys.argv) > 1 and sys.argv[1] else range(len(COUPES) - 1)
ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-r", str(FPS)]

srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "--bind", "127.0.0.1"], cwd=str(ICI), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
try:
    with sync_playwright() as p:
        nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--force-device-scale-factor=1"])
        page = nav.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
        page.goto("http://127.0.0.1:8765/film.html")
        page.evaluate("window.pret")
        for k in seules:
            a, b = COUPES[k], COUPES[k + 1]
            tmp, fin = SC / f"s{k:02d}.en-cours.mp4", SC / f"s{k:02d}.mp4"
            ff = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-", *ENC, str(tmp)], stdin=subprocess.PIPE)
            t0 = time.time()
            for i in range(int(round(a * FPS)), int(round(b * FPS))):
                page.evaluate(f"window.rendre({i / FPS})")
                ff.stdin.write(page.screenshot(type="jpeg", quality=92))
            ff.stdin.close()
            if ff.wait() == 0:
                tmp.rename(fin); print(f"scène {k} ({a}-{b} s) : {time.time() - t0:.0f} s", flush=True)
            else:
                print(f"scène {k} : échec de ffmpeg", flush=True); sys.exit(1)
        nav.close()
finally:
    srv.terminate()
