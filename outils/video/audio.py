"""Bande-son du film du Registre, tout fabriquée ici : un piano feutré en arpèges, une nappe, une basse ronde,
des percussions discrètes, des cloches pour les moments clés, les bruitages tirés du montage et la voix off.
Ré majeur, 120 temps par minute joués en demi-mesure : la mesure dure deux secondes, et chaque coupe du film tombe sur une mesure.
Rien n'est tiré d'une banque de sons : aucun droit à payer, aucune licence à vérifier."""
import json, pathlib
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve, resample_poly

ICI = pathlib.Path(__file__).parent
SR = 48000
M = json.loads((ICI / "montage.json").read_text(encoding="utf-8"))
DUREE = M["duree"]
N = int((DUREE + 1.0) * SR)
MESURE = 2.0
rng = np.random.default_rng(1204)

def t_(d): return np.arange(int(d * SR)) / SR
def filtre(x, f, type_="low", ordre=2):
    if isinstance(f, (list, tuple)): sos = butter(ordre, [f[0] / (SR / 2), f[1] / (SR / 2)], btype="band", output="sos")
    else: sos = butter(ordre, f / (SR / 2), btype=type_, output="sos")
    return sosfilt(sos, x)
def bruit(d): return rng.standard_normal(int(d * SR))
def note(n): return 440.0 * 2 ** ((n - 69) / 12)
def poser(piste, x, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * SR))
    if i >= piste.shape[0]: return
    if x.ndim == 1:
        g = np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * np.sqrt(2)
        x = np.stack([x * g[0], x * g[1]], axis=1)
    j = min(piste.shape[0], i + x.shape[0])
    if i < 0: x = x[-i:]; i = 0
    piste[i:j] += x[: j - i] * gain
def reverb(x, duree=2.4, humide=.3, clair=5000):
    ir_l = bruit(duree) * np.exp(-t_(duree) * 3.0); ir_r = bruit(duree) * np.exp(-t_(duree) * 3.0)
    ir_l, ir_r = filtre(ir_l, clair), filtre(ir_r, clair)
    ir_l /= np.sqrt((ir_l ** 2).sum()); ir_r /= np.sqrt((ir_r ** 2).sum())
    mono = x if x.ndim == 1 else x.mean(axis=1)
    wl, wr = fftconvolve(mono, ir_l)[: len(mono)], fftconvolve(mono, ir_r)[: len(mono)]
    sec = np.stack([mono, mono], axis=1) if x.ndim == 1 else x
    return sec * (1 - humide) + np.stack([wl, wr], axis=1) * humide * 2.0

# ---------------------------------------------------------------- instruments
def piano(f, d=2.4, vel=.7):
    """Piano feutré : partiels légèrement inharmoniques qui s'éteignent d'autant plus vite qu'ils sont aigus, et le bruit du marteau."""
    t = t_(d); x = np.zeros_like(t); B = .00025
    for k in range(1, 10):
        fk = k * f * np.sqrt(1 + B * k * k)
        if fk > 9000: break
        x += (1 / k ** 1.35) * np.sin(2 * np.pi * fk * t + .3 * k) * np.exp(-t * (1.1 + .75 * k) * (1 + f / 1200))
    x *= np.minimum(1, t / .005)
    x = filtre(x, 1600 + 2600 * vel)
    marteau = filtre(bruit(.05), 900) * np.exp(-t_(.05) * 120) * .15
    x[: len(marteau)] += marteau
    fin = np.minimum(1, (d - t) / .25)
    return x * fin * vel / 2.2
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
    x = filtre(filtre(x, 1100, "low", 2), 140, "high", 1)
    env = np.minimum(1, t / attaque) * np.minimum(1, (d - t) / .6)
    return x * env / (len(fs) * 3)
def basse(f, d):
    t = t_(d); x = np.sin(2 * np.pi * f * t) + .22 * np.sin(4 * np.pi * f * t)
    env = np.minimum(1, t / .02) * (.55 + .45 * np.exp(-t * 2.2)) * np.minimum(1, (d - t) / .08)
    return x * env * .6
def caisse_claire():
    d = .5; t = t_(d)
    bois = (np.sin(2 * np.pi * 1850 * t) + .5 * np.sin(2 * np.pi * 3120 * t)) * np.exp(-t * 55)
    grain = filtre(bruit(d), (1200, 5000)) * np.exp(-t * 30) * .5
    return reverb((bois + grain) * .5, 1.2, .25, 6000)
def grosse_caisse():
    t = t_(.4); f = 52 + 48 * np.exp(-t * 24)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9) * .9
def shaker():
    t = t_(.09); return filtre(bruit(.09), (5500, 11000), "band", 2) * np.minimum(1, t / .012) * np.exp(-t * 45) * .5

# Quatre accords sur quatre mesures : ré majeur 9, si mineur 11, sol majeur 9, la suspendu.
ACCORDS = [[50, 57, 61, 64, 66], [47, 54, 57, 62, 64], [43, 50, 54, 57, 59], [45, 50, 52, 54, 59]]
BASSES = [38, 35, 31, 33]
MOTIF = [0, 2, 3, 4, 1, 3, 4, 2]

def musique():
    out = {k: np.zeros((N, 2)) for k in ("piano", "nappe", "basse", "perc", "cloches")}
    sn, gc, sk = caisse_claire(), grosse_caisse(), shaker()
    nb = int(np.ceil(DUREE / MESURE))
    for b in range(nb):
        t0 = b * MESURE; acc = ACCORDS[b % 4]; rac = BASSES[b % 4]
        ouverture, signature, fin = t0 < 4, 4 <= t0 < 8, t0 >= 70
        dernier = t0 >= 74
        # La nappe tient tout le film, plus présente à l'ouverture et à la fin
        if not dernier: poser(out["nappe"], nappe([note(n) for n in acc[:4]], MESURE + .7), t0, .55 if (ouverture or fin) else .42)
        if ouverture: continue
        # Arpège du piano en croches, avec une main humaine : vitesse et intensité qui varient un peu
        if not dernier:
            vel_base = .42 if signature else .62 if not fin else .5
            if 36 <= t0 < 54: vel_base = .7
            for s in range(8):
                n = acc[MOTIF[s]] + 12
                v = vel_base * (1.0 if s in (0, 4) else .82) * (1 + .08 * (rng.random() - .5))
                poser(out["piano"], piano(note(n), 2.2, v), t0 + s * .25 + .004 * rng.standard_normal(), 1, pan=-.25 + .5 * (s % 2))
            # Une basse du piano au premier temps
            poser(out["piano"], piano(note(acc[0]), 2.8, .5 if not signature else .35), t0, 1, pan=-.1)
        if signature or fin: continue
        # Basse et percussions, de 8 à 70 secondes ; un souffle de silence au passage de niveau (57,6)
        poser(out["basse"], basse(note(rac), MESURE * .98), t0, 1)
        if 56 <= t0 < 58: continue
        poser(out["perc"], gc, t0, .9); poser(out["perc"], gc, t0 + 1.0, .4)
        poser(out["perc"], sn, t0 + 1.0, .42)
        for s in range(8):
            poser(out["perc"], sk, t0 + s * .25 + .01 * rng.standard_normal(), .45 if s % 2 else .25, pan=.35)
    # Les cloches : la signature à 4 s, une phrase sous « Encaisser », la fin
    PHRASE = [(0, 74, .5), (.5, 78, .5), (1.0, 81, .75), (1.75, 79, .25), (2.0, 78, .5), (2.5, 76, .5), (3.0, 73, 1.0)]
    for depart in (46.0, 50.0):
        for dt, n, d in PHRASE: poser(out["cloches"], cloche(note(n), 2.4), depart + dt, .5, pan=.15)
    for dt, n, d in PHRASE[:5]: poser(out["cloches"], cloche(note(n), 3.0, 1.9), 70.4 + dt * 1.5, .5, pan=-.1)
    # L'accord final, long, sur 74 s
    final = [38, 50, 57, 61, 64, 66, 69]
    poser(out["nappe"], nappe([note(n) for n in final[1:5]], 4.6, 1.2), 74.0, .8)
    for k, n in enumerate(final): poser(out["piano"], piano(note(n), 4.2, .55), 74.0 + k * .045, 1, pan=-.3 + .1 * k)
    poser(out["cloches"], cloche(note(86), 4.0, 1.4), 74.25, .35)
    out["piano"] = reverb(out["piano"], 2.6, .32)
    out["cloches"] = reverb(out["cloches"], 3.0, .4)
    out["nappe"] = reverb(out["nappe"], 2.8, .3)
    return out

# ---------------------------------------------------------------- bruitages
def somme(*xs):
    """Additionne des sons de longueurs différentes."""
    out = np.zeros(max(len(x) for x in xs))
    for x in xs: out[: len(x)] += x
    return out
def tape():
    t = t_(.06); return (np.sin(2 * np.pi * 1500 * t) * np.exp(-t * 170) + filtre(bruit(.06), 2500, "high") * np.exp(-t * 320) * .35) * .55
def ping():
    return reverb(somme(cloche(note(91), 1.8, 3.2), .35 * cloche(note(98), 1.2, 4.0)), 1.8, .35)
def tic():
    t = t_(.12); x = (np.sin(2 * np.pi * 2350 * t) + .4 * np.sin(2 * np.pi * 3900 * t)) * np.exp(-t * 70)
    return reverb(x * .5, .8, .15)
def sceau():
    t = t_(.9); corps = np.sin(2 * np.pi * np.cumsum(55 + 70 * np.exp(-t * 22)) / SR) * np.exp(-t * 8)
    papier = filtre(bruit(.9), (350, 2600)) * np.exp(-t * 26) * .7
    return reverb(np.tanh(1.6 * (corps + papier)) * .85, 1.2, .2, 3500)
def jeton():
    return somme(cloche(3600, .4, 16) * .6, cloche(5100, .3, 22) * .25)
def souffle(d=.7):
    t = t_(d); x = bruit(d); env = np.sin(np.pi * t / d) ** 2
    m = filtre(x, (300, 2200)) * (1 - t / d) + filtre(x, (2200, 6000)) * (t / d) * .6
    m = m * env; m /= np.abs(m).max()
    pan = -.5 + t / d
    return np.stack([m * np.cos((pan + 1) * np.pi / 4), m * np.sin((pan + 1) * np.pi / 4)], axis=1)
def carte():
    t = t_(.3); x = filtre(bruit(.3), (900, 4200)) * np.sin(np.pi * np.minimum(1, t / .3)) ** 2
    return x / np.abs(x).max() * .5
def niveau():
    out = np.zeros(int(3.2 * SR))
    for k, n in enumerate((74, 78, 81, 86)):
        s = cloche(note(n), 2.6, 2.0); i = int(k * .09 * SR); out[i:i + len(s)] += s * (.8 if k < 3 else 1)
    pad = nappe([note(n) for n in (62, 66, 69, 74)], 2.4, .4) * 1.4; out[: len(pad)] += pad
    return reverb(out, 2.4, .35)
def mot():
    return piano(note(50), 1.8, .5) + piano(note(57), 1.8, .38)
def signe():
    out = np.zeros(int(3.8 * SR))
    for k, n in enumerate((62, 66, 69, 73, 76)):
        s = piano(note(n), 2.6, .55); i = int(k * .12 * SR); out[i:i + len(s)] += s
    c = cloche(note(81), 3.0, 1.6) * .6; i = int(.62 * SR); out[i:i + len(c)] += c
    return reverb(out, 2.8, .35)

SONS = {"tap": tape, "ping": ping, "tic": tic, "sceau": sceau, "jeton": jeton, "souffle": souffle, "carte": carte, "niveau": niveau, "mot": mot, "signe": signe}
NIVEAUX = {"tap": .14, "ping": .2, "tic": .1, "sceau": .42, "jeton": .07, "souffle": .09, "carte": .06, "niveau": .34, "mot": .3, "signe": .34}

def main():
    pistes = musique()
    mus = sum(pistes[k] * g for k, g in (("piano", .9), ("nappe", .55), ("basse", .8), ("perc", .5), ("cloches", .55)))
    mus = filtre(mus.T, 30, "high").T
    mus /= np.sqrt((mus[int(8 * SR):int(70 * SR)] ** 2).mean()) / .085
    fx = np.zeros((N, 2)); cache = {}
    for s in M["sons"]:
        if s["type"] not in cache:
            x0 = SONS[s["type"]](); cache[s["type"]] = x0 / (np.abs(x0).max() + 1e-9)
        x = cache[s["type"]]
        pan = .25 if s["type"] in ("tap", "jeton") else (rng.random() - .5) * .6 if s["type"] == "ping" else 0
        poser(fx, x, s["t"], NIVEAUX[s["type"]] * s.get("gain", 1), pan=pan)
    vx = np.zeros((N, 2)); env = np.zeros(N)
    for v in M["voix"]:
        x, fe = sf.read(ICI / "voix" / v["fichier"], dtype="float64")
        if x.ndim > 1: x = x.mean(axis=1)
        x = resample_poly(x, SR // 8000, fe // 8000) if fe != SR else x
        x = filtre(x, 90, "high")
        x = x + filtre(x, (2500, 6000)) * .22
        x = np.tanh(2.0 * x / (np.abs(x).max() + 1e-9)) / np.tanh(2.0)
        x *= .2 / np.sqrt((x ** 2).mean())
        poser(vx, x, v["t"], 1.0)
        i = int(v["t"] * SR); env[i:i + len(x)] = np.maximum(env[i:i + len(x)], 1.0)
    lis = np.zeros(N); a, r = np.exp(-1 / (.08 * SR)), np.exp(-1 / (.45 * SR)); y = 0.0
    for i in range(N):
        y = (a * y + (1 - a) * env[i]) if env[i] > y else (r * y + (1 - r) * env[i]); lis[i] = y
    mus *= (1 - .5 * lis)[:, None]
    mix = mus + fx + vx
    fin = np.ones(N); i0 = int(76.2 * SR); fin[i0:] = np.clip(1 - (np.arange(N - i0) / (1.8 * SR)), 0, 1)
    mix *= fin[:, None]
    crete = np.abs(mix).max()
    mix = np.where(np.abs(mix) > .8, np.sign(mix) * (.8 + .2 * np.tanh((np.abs(mix) - .8) / .2)), mix)
    parle = lis > .5
    for nom, x in (("musique", mus), ("voix", vx)):
        print(f"{nom:8} pendant la parole : {20 * np.log10(np.sqrt((x[parle] ** 2).mean()) + 1e-12):6.1f} dB efficaces")
    print(f"musique hors parole : {20 * np.log10(np.sqrt((mus[~parle] ** 2).mean()) + 1e-12):6.1f} dB ; crête avant limiteur {20 * np.log10(crete):5.1f} dB")
    sf.write(ICI / "bande.wav", mix[: int(DUREE * SR)].astype(np.float32), SR, subtype="FLOAT")
    print("bande.wav écrite,", round(DUREE, 1), "s,", len(M["sons"]), "bruitages")

if __name__ == "__main__":
    main()
