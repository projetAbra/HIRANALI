"""Bande-son du film Hiranali en 3D isométrique, fabriquée ici de bout en bout (aucune banque de sons, aucun droit à payer).
Ré majeur, 120 temps par minute : un temps = 0,5 s, une mesure = 2 s, et chaque coupe du film tombe sur un temps.
Les instruments de base (piano feutré, cloches, nappe, basse, bruitages du sceau et des pièces) reprennent ceux du premier
film de Hiranali ; la rythmique est plus franche, à la manière des films produits."""
import json, pathlib, sys
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve, resample_poly

ICI = pathlib.Path(__file__).parent
SR = 48000
M = json.loads((ICI / "sons.json").read_text(encoding="utf-8"))
DUREE = M["duree"]
N = int((DUREE + 1.5) * SR)
TEMPS = 0.5
rng = np.random.default_rng(1207)

def t_(d): return np.arange(int(d * SR)) / SR
def filtre(x, f, type_="low", ordre=2):
    if isinstance(f, (list, tuple)): sos = butter(ordre, [f[0] / (SR / 2), f[1] / (SR / 2)], btype="band", output="sos")
    else: sos = butter(ordre, f / (SR / 2), btype=type_, output="sos")
    return sosfilt(sos, x, axis=0)
def bruit(d): return rng.standard_normal(int(d * SR))
def note(n): return 440.0 * 2 ** ((n - 69) / 12)
def stereo(x, pan=0.0):
    g = np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * np.sqrt(2)
    return np.stack([x * g[0], x * g[1]], axis=1)
def poser(piste, x, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * SR))
    if i >= piste.shape[0]: return
    if x.ndim == 1: x = stereo(x, pan)
    if i < 0: x = x[-i:]; i = 0
    j = min(piste.shape[0], i + x.shape[0])
    piste[i:j] += x[: j - i] * gain
def reverb(x, duree=2.4, humide=.3, clair=5000):
    ir_l = filtre(bruit(duree) * np.exp(-t_(duree) * 3.0), clair); ir_r = filtre(bruit(duree) * np.exp(-t_(duree) * 3.0), clair)
    ir_l /= np.sqrt((ir_l ** 2).sum()); ir_r /= np.sqrt((ir_r ** 2).sum())
    mono = x if x.ndim == 1 else x.mean(axis=1)
    wl, wr = fftconvolve(mono, ir_l)[: len(mono)], fftconvolve(mono, ir_r)[: len(mono)]
    sec = stereo(mono) if x.ndim == 1 else x
    return sec * (1 - humide) + np.stack([wl, wr], axis=1) * humide * 2.0
def somme(*xs):
    out = np.zeros(max(len(x) for x in xs))
    for x in xs: out[: len(x)] += x
    return out
def norm(x): return x / (np.abs(x).max() + 1e-9)

# ---------------------------------------------------------------- instruments
def piano(f, d=2.4, vel=.7):
    t = t_(d); x = np.zeros_like(t); B = .00025
    for k in range(1, 10):
        fk = k * f * np.sqrt(1 + B * k * k)
        if fk > 9000: break
        x += (1 / k ** 1.35) * np.sin(2 * np.pi * fk * t + .3 * k) * np.exp(-t * (1.1 + .75 * k) * (1 + f / 1200))
    x *= np.minimum(1, t / .005)
    x = filtre(x, 1600 + 2600 * vel)
    marteau = filtre(bruit(.05), 900) * np.exp(-t_(.05) * 120) * .15
    x[: len(marteau)] += marteau
    return x * np.minimum(1, (d - t) / .25) * vel / 2.2
def cloche(f, d=3.0, amort=2.4):
    t = t_(d); x = np.zeros_like(t)
    for r, a in ((1, 1), (2.0, .42), (3.01, .18), (4.22, .09), (5.43, .04)):
        x += a * np.sin(2 * np.pi * f * r * t) * np.exp(-t * amort * (1 + (r - 1) * .55))
    return x * np.minimum(1, t / .002) * .5
def nappe(fs, d, attaque=.9):
    t = t_(d); x = np.zeros_like(t)
    for f in fs:
        for det in (-.08, 0, .09):
            ff = f * 2 ** (det / 12); x += 2 * ((ff * t + rng.random()) % 1) - 1
    x = filtre(filtre(x, 1300, "low", 2), 140, "high", 1)
    return x * np.minimum(1, t / attaque) * np.minimum(1, (d - t) / .6) / (len(fs) * 3)
def basse(f, d):
    t = t_(d); x = np.sin(2 * np.pi * f * t) + .25 * np.sin(4 * np.pi * f * t) + .08 * np.sin(6 * np.pi * f * t)
    return x * np.minimum(1, t / .008) * np.exp(-t * 3.2) * np.minimum(1, (d - t) / .03) * .7
def grosse_caisse():
    t = t_(.45); f = 46 + 110 * np.exp(-t * 32)
    corps = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7.5)
    clic = filtre(bruit(.01), 3000, "high") * np.exp(-t_(.01) * 500) * .4
    corps[: len(clic)] += clic
    return np.tanh(1.4 * corps) * .95
def clap():
    d = .4; out = np.zeros(int(d * SR))
    for k, dt in enumerate((0, .011, .022)):
        b = filtre(bruit(.12), (900, 3200)) * np.exp(-t_(.12) * (60 if k < 2 else 22))
        i = int(dt * SR); out[i:i + len(b)] += b
    return reverb(out * .6, .9, .22, 6000)
def charleston(ouvert=False):
    d = .22 if ouvert else .06; t = t_(d)
    return filtre(bruit(d), 7500, "high", 2) * np.exp(-t * (16 if ouvert else 70)) * .45
def eclaboussure():
    d = 2.2; t = t_(d)
    x = filtre(bruit(d), 4500, "high", 2) * np.exp(-t * 2.4) * .5 + filtre(bruit(d), (2000, 7000)) * np.exp(-t * 4) * .2
    return reverb(x, 2.0, .35, 9000)

ACCORDS = [[50, 57, 61, 64, 66], [47, 54, 57, 62, 64], [43, 50, 54, 57, 59], [45, 50, 52, 54, 59]]  # ré9, si m11, sol9, la sus
BASSES = [38, 35, 31, 33]
MOTIF = [0, 2, 3, 4, 1, 3, 4, 2]

def section(t):
    if t < 5: return "intro"
    if t < 25: return "groove"
    if t < 28: return "tension"
    if t < 41: return "groove2"
    if t < 46: return "pause"
    return "fin"

def musique():
    out = {k: np.zeros((N, 2)) for k in ("piano", "nappe", "basse", "perc", "cloches")}
    gc, cl, ch, cho = grosse_caisse(), clap(), charleston(), charleston(True)
    coups_gc = []
    nb = int(np.ceil(DUREE / 2.0))
    for b in range(nb):
        t0 = b * 2.0; acc = ACCORDS[b % 4]; rac = BASSES[b % 4]
        # nappe : tout le film, sauf la fin qui a son accord propre
        if t0 < 46: poser(out["nappe"], nappe([note(n) for n in acc[:4]], 2.0 + .7), t0, .55 if t0 < 5 or t0 >= 41 else .4)
        for s in range(8):
            tb = t0 + s * TEMPS / 2
            if tb >= 46: break
            sec = section(tb)
            # arpège du piano en croches (doubles en intro : une note sur deux)
            if sec == "intro" and (tb < 1.0 or s % 2): continue
            v = {"intro": .45, "groove": .62, "tension": .5, "groove2": .66, "pause": .5}.get(sec, .5)
            v *= (1.0 if s in (0, 4) else .82) * (1 + .08 * (rng.random() - .5))
            poser(out["piano"], piano(note(acc[MOTIF[s]] + 12), 2.0, v), tb + .003 * rng.standard_normal(), 1, pan=-.25 + .5 * (s % 2))
        # rythmique : quatre temps francs dans les parties « groove », rien dans l'intro, la pause et la fin
        for k in range(4):
            tb = t0 + k * TEMPS
            sec = section(tb)
            if sec in ("groove", "groove2") and tb >= 5.0:
                if 26.75 <= tb < 28.0: continue
                poser(out["perc"], gc, tb, .95); coups_gc.append(tb)
                if k in (1, 3): poser(out["perc"], cl, tb, .42, pan=.05)
                poser(out["perc"], cho if k == 3 else ch, tb + .25, .32 if k == 3 else .26, pan=.3)
                for d16 in (.125, .375):
                    poser(out["perc"], ch, tb + d16, .12, pan=.35)
                # basse en croches, collée à la grosse caisse
                for d8 in (0, .25):
                    poser(out["basse"], basse(note(rac + (12 if d8 and k % 2 else 0)), .24), tb + d8, .9 if d8 == 0 else .55)
            elif sec == "tension":
                poser(out["perc"], ch, tb, .18, pan=.35); poser(out["perc"], ch, tb + .25, .1, pan=-.3)
                if tb < 26.75: poser(out["basse"], basse(note(rac), .45), tb, .5)
        if section(t0) == "groove2" and t0 >= 34:
            # petites cloches sur le chemin de l'argent
            for dt, n in ((0.0, 81), (.75, 78), (1.5, 76)):
                poser(out["cloches"], cloche(note(n), 1.8, 3.0), t0 + dt, .18, pan=.2)
    # éclats aux grandes entrées
    for tc in (5.0, 9.0, 19.0, 33.0):
        poser(out["perc"], eclaboussure(), tc, .32)
    # « Encaisser » : la phrase de cloches
    PHRASE = [(0, 74, .5), (.25, 78, .5), (.5, 81, .75), (1.0, 86, 1.0)]
    for dt, n, d in PHRASE: poser(out["cloches"], cloche(note(n), 2.6), 8.0 + dt, .5, pan=.15)
    # la fin : accord long et cloches
    final = [38, 50, 57, 61, 64, 66, 69]
    poser(out["nappe"], nappe([note(n) for n in final[1:5]], 6.2, 1.0), 46.0, .8)
    for k, n in enumerate(final): poser(out["piano"], piano(note(n), 5.0, .55), 46.0 + k * .045, 1, pan=-.3 + .1 * k)
    for dt, n, d in PHRASE: poser(out["cloches"], cloche(note(n), 3.0, 1.8), 48.0 + dt * 1.5, .42, pan=-.1)
    poser(out["cloches"], cloche(note(90), 4.0, 1.4), 49.6, .3)
    # pompe : la musique s'écarte un instant à chaque grosse caisse
    pompe = np.ones(N)
    forme = 1 - .38 * np.exp(-t_(.22) * 16)
    for tb in coups_gc:
        i = int(tb * SR); j = min(N, i + len(forme)); pompe[i:j] = np.minimum(pompe[i:j], forme[: j - i])
    for k in ("piano", "nappe", "basse"): out[k] *= pompe[:, None]
    out["piano"] = reverb(out["piano"], 2.4, .3)
    out["cloches"] = reverb(out["cloches"], 3.0, .4)
    out["nappe"] = reverb(out["nappe"], 2.8, .3)
    return out

# ---------------------------------------------------------------- bruitages
def tape():
    t = t_(.06); return (np.sin(2 * np.pi * 1500 * t) * np.exp(-t * 170) + filtre(bruit(.06), 2500, "high") * np.exp(-t * 320) * .35) * .55
def tic():
    t = t_(.12); x = (np.sin(2 * np.pi * 2350 * t) + .4 * np.sin(2 * np.pi * 3900 * t)) * np.exp(-t * 70)
    return reverb(x * .5, .8, .15)
def sceau():
    t = t_(1.2); corps = np.sin(2 * np.pi * np.cumsum(50 + 80 * np.exp(-t * 20)) / SR) * np.exp(-t * 6)
    papier = filtre(bruit(1.2), (350, 2600)) * np.exp(-t * 26) * .7
    return reverb(np.tanh(1.8 * (corps + papier)) * .9, 1.6, .25, 3500)
def jeton():
    return somme(cloche(3600, .4, 16) * .6, cloche(5100, .3, 22) * .25)
def souffle(d=.7, vers_droite=True):
    t = t_(d); x = bruit(d); env = np.sin(np.pi * t / d) ** 2
    m = filtre(x, (300, 2200)) * (1 - t / d) + filtre(x, (2200, 7000)) * (t / d) * .7
    m = norm(m * env)
    pan = (-.6 + 1.2 * t / d) if vers_droite else (.6 - 1.2 * t / d)
    return np.stack([m * np.cos((pan + 1) * np.pi / 4), m * np.sin((pan + 1) * np.pi / 4)], axis=1)
def fouet():
    a = souffle(.42)
    t = t_(.42); sif = np.sin(2 * np.pi * np.cumsum(900 + 2600 * (t / .42) ** 2) / SR) * np.sin(np.pi * t / .42) ** 2 * .08
    a[:, 0] += sif; a[:, 1] += sif
    return a
def carte():
    t = t_(.3); x = filtre(bruit(.3), (900, 4200)) * np.sin(np.pi * np.minimum(1, t / .3)) ** 2
    return norm(x) * .5
def pose():
    t = t_(.25); x = filtre(bruit(.25), 700) * np.exp(-t * 30) + np.sin(2 * np.pi * 120 * t) * np.exp(-t * 40) * .5
    return norm(x) * .6
def mot():
    return norm(piano(note(50), 1.8, .55) + piano(note(57), 1.8, .4) + piano(note(62), 1.8, .3))
def signe():
    out = np.zeros(int(3.8 * SR))
    for k, n in enumerate((62, 66, 69, 73, 76)):
        s = piano(note(n), 2.6, .55); i = int(k * .12 * SR); out[i:i + len(s)] += s
    c = cloche(note(81), 3.0, 1.6) * .6; i = int(.62 * SR); out[i:i + len(c)] += c
    return reverb(out, 2.8, .35)
def ting():
    return reverb(somme(cloche(note(93), 1.2, 4.0), .3 * cloche(note(100), .8, 6.0)), 1.4, .3)
PINGS = [86, 88, 90, 93, 95, 98]
def ping(k):
    return reverb(somme(cloche(note(PINGS[k % len(PINGS)]), 1.4, 3.6), .3 * cloche(note(PINGS[k % len(PINGS)] + 7), 1.0, 4.4)), 1.6, .35)
def montee():
    d = 2.2; t = t_(d); x = filtre(bruit(d), (400, 3000)) * (t / d) ** 2 * .35
    s = np.sin(2 * np.pi * np.cumsum(220 * 2 ** (t / d * 1.0)) / SR) * (t / d) ** 2 * .15
    return reverb(norm(x + s) * np.minimum(1, (d - t) / .05), 1.4, .3)
def chute():
    d = .72; t = t_(d); f = 2400 * np.exp(-t * 2.4) + 300
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * .12 + filtre(bruit(d), (500, 4000)) * .25
    return norm(x * (t / d) ** 1.5)
def eclat():
    out = np.zeros(int(2.4 * SR))
    for k, n in enumerate((86, 90, 93, 98)):
        c = cloche(note(n), 2.0, 2.6) * (.7 - .1 * k); i = int(k * .07 * SR); out[i:i + len(c)] += c
    return reverb(out, 2.2, .45)
def paye():
    out = np.zeros(int(3.2 * SR))
    for k, n in enumerate((74, 78, 81, 86)):
        s = cloche(note(n), 2.6, 2.0); i = int(k * .09 * SR); out[i:i + len(s)] += s * (.8 if k < 3 else 1)
    j = jeton(); out[: len(j)] += j * .8
    return reverb(out, 2.4, .35)
def notif():
    return reverb(somme(cloche(note(88), 1.0, 5.0), np.concatenate([np.zeros(int(.12 * SR)), cloche(note(93), 1.0, 5.0)])), 1.2, .25)
def fermoir():
    t = t_(.3); x = (np.sin(2 * np.pi * 3200 * t) + .6 * np.sin(2 * np.pi * 5100 * t)) * np.exp(-t * 45) + filtre(bruit(.3), 2000, "high") * np.exp(-t * 90) * .6
    return reverb(norm(x) * .8, .9, .2)
def plongee():
    a = souffle(.9, False)
    t = t_(.9); sub = np.sin(2 * np.pi * np.cumsum(120 * np.exp(-t * 1.6) + 40) / SR) * np.sin(np.pi * t / .9) * .5
    a[:, 0] += sub; a[:, 1] += sub
    return a
def encaisser():
    return reverb(somme(cloche(note(86), 1.6, 3.0), .5 * cloche(note(93), 1.2, 3.6)), 1.6, .3)

FABRIQUES = {"tap": tape, "tic": tic, "sceau": sceau, "jeton": jeton, "souffle": lambda: souffle(.9), "fouet": fouet, "carte": carte,
             "pose": pose, "mot": mot, "signe": signe, "ting": ting, "montee": montee, "chute": chute, "eclat": eclat, "paye": paye,
             "notif": notif, "fermoir": fermoir, "plongee": plongee, "encaisser": encaisser}
NIVEAUX = {"tap": .16, "tic": .12, "sceau": .5, "jeton": .09, "souffle": .1, "fouet": .16, "carte": .08, "pose": .12, "mot": .26,
           "signe": .34, "ting": .16, "montee": .14, "chute": .12, "eclat": .2, "paye": .3, "notif": .22, "fermoir": .22,
           "plongee": .2, "encaisser": .24, "ping": .1}

def mastering(x, cible_db=-16.0):
    x = filtre(x, 28, "high")
    rms = np.sqrt((x ** 2).mean())
    x *= 10 ** (cible_db / 20) / (rms + 1e-12)
    seuil = .7
    x = np.where(np.abs(x) > seuil, np.sign(x) * (seuil + (1 - seuil) * np.tanh((np.abs(x) - seuil) / (1 - seuil))), x)
    return x * (.95 / max(1.0, np.abs(x).max() / .95))

def main():
    pistes = musique()
    mus = sum(pistes[k] * g for k, g in (("piano", .85), ("nappe", .5), ("basse", .9), ("perc", .75), ("cloches", .55)))
    fx = np.zeros((N, 2)); cache = {}; k_ping = 0
    for s in M["sons"]:
        if s["type"] == "ping":
            x = norm(ping(k_ping)); k_ping += 1
            poser(fx, x, s["t"], NIVEAUX["ping"] * s["gain"], pan=(rng.random() - .5) * .7)
            continue
        if s["type"] not in cache: cache[s["type"]] = FABRIQUES[s["type"]]()
        x = cache[s["type"]]
        x = x / (np.abs(x).max() + 1e-9)
        poser(fx, x, s["t"], NIVEAUX[s["type"]] * s["gain"], pan=.2 if s["type"] in ("tap", "jeton") else 0)
    fin = np.ones(N); i0 = int((DUREE - 1.4) * SR); fin[i0:] = np.clip(1 - np.arange(N - i0) / (1.4 * SR), 0, 1)
    avec = mastering((mus * .9 + fx * 1.0) * fin[:, None])[: int(DUREE * SR)]
    sans = mastering(fx * fin[:, None], -20.0)[: int(DUREE * SR)]
    sf.write(ICI / "bande-avec-musique.wav", avec.astype(np.float32), SR, subtype="FLOAT")
    sf.write(ICI / "bande-sans-musique.wav", sans.astype(np.float32), SR, subtype="FLOAT")
    db = lambda y: 20 * np.log10(np.sqrt((y ** 2).mean()) + 1e-12)
    print(f"avec musique : {db(avec):.1f} dB eff., crête {20*np.log10(np.abs(avec).max()):.1f} dB | sans musique : {db(sans):.1f} dB eff.")

def voix_off():
    """Piste de voix de la version verticale (voix.json, fichiers dans voix/), et l'enveloppe qui sert à baisser le reste dessous."""
    V = json.loads((ICI / "voix.json").read_text(encoding="utf-8"))
    vx = np.zeros((N, 2)); env = np.zeros(N)
    for r in V:
        x, fe = sf.read(ICI / "voix" / r["fichier"], dtype="float64")
        if x.ndim > 1: x = x.mean(axis=1)
        if fe != SR: x = resample_poly(x, SR // 1000, fe // 1000)
        x = filtre(x, 90, "high")
        x = x + filtre(x, (2500, 6000)) * .22          # un peu de présence
        x = np.tanh(2.0 * x / (np.abs(x).max() + 1e-9)) / np.tanh(2.0)
        x *= .2 / np.sqrt((x ** 2).mean())
        poser(vx, x, r["debut"], 1.0)
        i = int(r["debut"] * SR); env[i:i + len(x)] = np.maximum(env[i:i + len(x)], 1.0)
    lis = np.zeros(N); a, rr = np.exp(-1 / (.08 * SR)), np.exp(-1 / (.45 * SR)); y = 0.0
    for i in range(N):
        y = (a * y + (1 - a) * env[i]) if env[i] > y else (rr * y + (1 - rr) * env[i]); lis[i] = y
    return vx, lis

def vertical():
    pistes = musique()
    mus = sum(pistes[k] * g for k, g in (("piano", .85), ("nappe", .5), ("basse", .9), ("perc", .75), ("cloches", .55)))
    fx = np.zeros((N, 2)); cache = {}; k_ping = 0
    for s_ in M["sons"]:
        if s_["type"] == "ping":
            x = norm(ping(k_ping)); k_ping += 1
            poser(fx, x, s_["t"], NIVEAUX["ping"] * s_["gain"], pan=(rng.random() - .5) * .7); continue
        if s_["type"] not in cache: cache[s_["type"]] = FABRIQUES[s_["type"]]()
        x = cache[s_["type"]]; x = x / (np.abs(x).max() + 1e-9)
        poser(fx, x, s_["t"], NIVEAUX[s_["type"]] * s_["gain"], pan=.2 if s_["type"] in ("tap", "jeton") else 0)
    vx, lis = voix_off()
    # la musique se range sous la voix, les bruitages un peu moins
    mus *= (1 - .65 * lis)[:, None]; fx *= (1 - .3 * lis)[:, None]
    fin = np.ones(N); i0 = int((DUREE - 1.4) * SR); fin[i0:] = np.clip(1 - np.arange(N - i0) / (1.4 * SR), 0, 1)
    mix = mastering((mus * .55 + fx * .8 + vx * 1.0) * fin[:, None], -15.0)[: int(DUREE * SR)]
    sf.write(ICI / "bande-verticale.wav", mix.astype(np.float32), SR, subtype="FLOAT")
    parle = lis[: int(DUREE * SR)] > .5
    db = lambda y: 20 * np.log10(np.sqrt((y ** 2).mean()) + 1e-12)
    m = mix.mean(axis=1)
    print(f"vertical : {db(mix):.1f} dB eff. ; pendant la voix {db(m[parle]):.1f} dB ; hors voix {db(m[~parle]):.1f} dB ; crête {20*np.log10(np.abs(mix).max()):.1f} dB")

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "vertical":
        vertical()
    else:
        main()
