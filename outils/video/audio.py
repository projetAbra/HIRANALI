"""Bande-son du film, tout fabriqué ici : musique à 120 temps par minute (la mineur), bruitages, voix off, mixage.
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
TEMPS = .5                      # un temps à 120 bpm
rng = np.random.default_rng(2026)

def t_(d): return np.arange(int(d * SR)) / SR
def filtre(x, f, type_="low", ordre=2):
    if isinstance(f, (list, tuple)): sos = butter(ordre, [f[0] / (SR / 2), f[1] / (SR / 2)], btype="band", output="sos")
    else: sos = butter(ordre, f / (SR / 2), btype=type_, output="sos")
    return sosfilt(sos, x)
def bruit(d): return rng.standard_normal(int(d * SR))
def note(n): return 440.0 * 2 ** ((n - 69) / 12)          # numéro MIDI vers Hz
def poser(piste, x, t0, gain=1.0, pan=0.0):
    """Ajoute un son mono ou stéréo dans une piste stéréo, à t0 secondes, avec un panoramique de -1 à 1."""
    i = int(round(t0 * SR))
    if i >= piste.shape[0]: return
    if x.ndim == 1:
        g = np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * np.sqrt(2)
        x = np.stack([x * g[0], x * g[1]], axis=1)
    j = min(piste.shape[0], i + x.shape[0])
    if i < 0: x = x[-i:]; i = 0
    piste[i:j] += x[: j - i] * gain

# Réverbération : une réponse impulsionnelle synthétique, bruit qui décroît
def reverb(x, duree=1.6, humide=.25, clair=6000):
    ir_l = bruit(duree) * np.exp(-t_(duree) * 4.2); ir_r = bruit(duree) * np.exp(-t_(duree) * 4.2)
    ir_l, ir_r = filtre(ir_l, clair), filtre(ir_r, clair)
    ir_l /= np.sqrt((ir_l ** 2).sum()); ir_r /= np.sqrt((ir_r ** 2).sum())
    mono = x if x.ndim == 1 else x.mean(axis=1)
    wl, wr = fftconvolve(mono, ir_l)[: len(mono)], fftconvolve(mono, ir_r)[: len(mono)]
    sec = np.stack([mono, mono], axis=1) if x.ndim == 1 else x
    return sec * (1 - humide) + np.stack([wl, wr], axis=1) * humide * 2.2

# ---------------------------------------------------------------- instruments
def kick():
    t = t_(.55); f = 46 + 120 * np.exp(-t * 30)
    corps = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7.5)
    clic = filtre(bruit(.55), 3000, "high") * np.exp(-t * 400) * .5
    return np.tanh(1.6 * (corps + clic)) * .95
def clap():
    d = .35; t = t_(d); env = np.zeros_like(t)
    for k, dt in enumerate([0, .009, .018]): env += (t >= dt) * np.exp(-np.clip(t - dt, 0, None) * (180 if k < 2 else 22))
    x = filtre(bruit(d), (900, 3200)) * env
    return x / np.abs(x).max() * .8
def hat(ouvert=False):
    d = .35 if ouvert else .07; t = t_(d)
    x = filtre(bruit(d), 7500, "high", 4) * np.exp(-t * (11 if ouvert else 70))
    return x / np.abs(x).max() * (.32 if ouvert else .28)
def crash(d=2.6):
    t = t_(d); x = filtre(bruit(d), 3500, "high", 2) * np.exp(-t * 1.7)
    metal = sum(np.sign(np.sin(2 * np.pi * f * t)) for f in (3120, 4580, 5830, 7210)) * .06 * np.exp(-t * 2.4)
    x = x + filtre(metal, 3000, "high")
    return x / np.abs(x).max() * .55
def pluck(f, d=.42, brillance=1.0):
    t = t_(d); x = np.zeros_like(t)
    for k in range(1, 14): x += (1 / k) * np.sin(2 * np.pi * f * k * t + k) * np.exp(-t * (7 + k * 3.2 / brillance))
    x *= np.minimum(1, t * 400)
    return x / np.abs(x).max()
def nappe(fs, d):
    t = t_(d); x = np.zeros_like(t)
    for f in fs:
        for det in (-.11, 0, .13):
            ff = f * 2 ** (det / 12); x += 2 * ((ff * t + rng.random()) % 1) - 1
    x = filtre(x, 1700, "low", 2)
    env = np.minimum(1, t / .25) * np.minimum(1, (d - t) / .3)
    return x * env / (len(fs) * 3)
def basse(f, d):
    t = t_(d); sub = np.sin(2 * np.pi * f * t); saw = 2 * ((f * t) % 1) - 1
    x = sub * .8 + filtre(saw, 420) * .5
    env = np.minimum(1, t / .006) * np.exp(-t * 4.5) * np.minimum(1, (d - t) / .02)
    return np.tanh(1.3 * x) * env
def lead(f, d, vibrato=True):
    t = t_(d); vib = 1 + (.006 * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, t / .2) if vibrato else 0)
    ph = np.cumsum(f * vib) / SR
    x = (np.sign(np.sin(2 * np.pi * ph)) * .5 + (2 * (ph % 1) - 1) * .5)
    x = filtre(x, 3200, "low", 2)
    env = np.minimum(1, t / .01) * (.7 + .3 * np.exp(-t * 6)) * np.minimum(1, (d - t) / .04)
    return x * env * .5

ACCORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]    # la m, fa, do, sol (MIDI)
RACINES = [33, 29, 36, 31]                                           # la1, fa1, do2, sol1

# ---------------------------------------------------------------- musique
def musique():
    out = {k: np.zeros((N, 2)) for k in ("kick", "perc", "basse", "nappe", "arpege", "lead", "fx")}
    K, C, HC, HO, CR = kick(), clap(), hat(), hat(True), crash()
    nb_mesures = int(np.ceil(DUREE / 2))
    SCENES = [8, 18, 26, 36, 46, 54, 62, 70]
    for b in range(nb_mesures):
        t0 = b * 2.0; acc = ACCORDS[b % 4]; rac = RACINES[b % 4]
        intro, pause_fin, apres = t0 < 4, 70 <= t0 < 74, t0 >= 74
        # Nappe : partout, plus douce dans l'intro et la fin
        g_nappe = .32 if intro else .5 if not (pause_fin or apres) else .55
        poser(out["nappe"], nappe([note(n) for n in acc] + [note(acc[0] + 12)], 2.05), t0, g_nappe)
        if intro or apres: continue
        for k in range(4):
            tb = t0 + k * TEMPS
            # Silence de tension juste avant le niveau supérieur (58,0) et la fin (74,0)
            coupe = (57.0 <= tb < 58.0) or (pause_fin)
            if not coupe:
                poser(out["kick"], K, tb, .9)
                poser(out["basse"], basse(note(rac + 12), TEMPS * .5), tb + TEMPS / 2, .5)
                poser(out["perc"], HC, tb + TEMPS / 2, .7 + .1 * (k % 2), pan=.25)
                poser(out["perc"], HC, tb, .35, pan=-.2)
                if k in (1, 3): poser(out["perc"], C, tb, .55)
                if k == 3 and b % 2: poser(out["perc"], HO, tb + TEMPS / 2, .45, pan=.35)
            # Arpège en doubles-croches sur les notes de l'accord
            if not (57.0 <= tb < 58.0):
                motif = [acc[0] + 12, acc[1] + 12, acc[2] + 12, acc[0] + 24]
                for s in range(4):
                    n = motif[(k * 4 + s) % 4] + (12 if (b % 8) >= 4 and s == 3 else 0)
                    poser(out["arpege"], pluck(note(n), .38, 1.2 if pause_fin else 1.0), tb + s * TEMPS / 4, .16 if not pause_fin else .2, pan=(-.4 if s % 2 else .4))
        # Une cymbale à chaque début de scène, un roulement à la fin de chaque scène
        if t0 in SCENES or t0 == 4.0: poser(out["perc"], CR, t0, .8 if t0 == 4.0 else .55)
        if (t0 + 2.0) in SCENES and t0 + 2.0 != 70:
            for s in range(8): poser(out["perc"], C, t0 + 1.0 + s * TEMPS / 4, .12 + .05 * s, pan=(-.3 if s % 2 else .3))
    # Mélodie de la scène « Encaisser » (46 à 54 s) et de la fin : un motif simple qui monte
    MOTIF = [(0, 76, .5), (.5, 79, .5), (1.0, 81, .75), (1.75, 84, .25), (2.0, 83, .5), (2.5, 81, .5), (3.0, 79, 1.0)]
    for depart in (46.0, 50.0):
        for dt, n, d in MOTIF: poser(out["lead"], lead(note(n), d * .95), depart + dt, .2, pan=.1)
    for dt, n, d in MOTIF[:5]: poser(out["lead"], lead(note(n + 0), d * .95), 70.0 + dt * 2, .22)
    # Accord final, long, sur 74,0
    poser(out["nappe"], nappe([note(n) for n in (45, 57, 61, 64, 69)], 4.2), 74.0, .9)
    poser(out["perc"], CR, 74.0, 1.0)
    # Pompage : tout ce qui tient la note se baisse sous chaque grosse caisse
    pompe = np.ones(N)
    for b in range(nb_mesures):
        for k in range(4):
            tb = b * 2.0 + k * TEMPS
            if tb < 4 or 70 <= tb < 74 or tb >= 74 or 57.0 <= tb < 58.0: continue
            i = int(tb * SR); L = int(.3 * SR); j = min(N, i + L)
            pompe[i:j] = np.minimum(pompe[i:j], .35 + .65 * (np.arange(j - i) / L) ** .6)
    for k in ("nappe", "basse", "arpege"):
        out[k] *= pompe[:, None] if k != "arpege" else (.6 + .4 * pompe)[:, None]
    # Échos de l'arpège : un tiers de temps, alternés à gauche et à droite
    ech = np.zeros_like(out["arpege"]); d = int(TEMPS * .75 * SR)
    ech[d:, 0] += out["arpege"][:-d, 1] * .35; ech[2 * d:, 1] += out["arpege"][:-2 * d, 0] * .25
    out["arpege"] += ech
    return out

# ---------------------------------------------------------------- bruitages
def montee(d):
    t = t_(d); f = 180 * (12 ** (t / d))
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) * .25
    n = filtre(bruit(d), 1500, "high") * (t / d) ** 2
    return (s + n * .6) * (t / d) ** 1.6
def impact(gros=1.0):
    d = 1.8; t = t_(d); f = 32 + 60 * np.exp(-t * 9)
    sub = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 2.6)
    chair = filtre(bruit(d), 900) * np.exp(-t * 14) * .8
    x = np.tanh(2.2 * (sub + chair)) * .9 * gros
    return reverb(x, 2.2, .3, 4000)
def souffle(d=.5, pan_de=-.8, pan_a=.8):
    t = t_(d); x = bruit(d); env = np.sin(np.pi * t / d) ** 2
    # balayage : trois bandes qui s'allument tour à tour
    b1 = filtre(x, (350, 900)) * np.clip(1 - 2 * t / d, 0, 1); b2 = filtre(x, (900, 2600)) * np.sin(np.pi * t / d); b3 = filtre(x, (2600, 6500)) * np.clip(2 * t / d - 1, 0, 1)
    m = (b1 + b2 + b3 * .7) * env; m /= np.abs(m).max()
    pan = pan_de + (pan_a - pan_de) * t / d
    return np.stack([m * np.cos((pan + 1) * np.pi / 4), m * np.sin((pan + 1) * np.pi / 4)], axis=1) * 1.2
def coup():
    t = t_(.4); f = 60 + 80 * np.exp(-t * 35)
    return np.tanh(1.8 * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)) * .8
def tape():
    t = t_(.05); return (np.sin(2 * np.pi * 2100 * t) * np.exp(-t * 160) + filtre(bruit(.05), 2500, "high") * np.exp(-t * 300) * .4) * .6
def pop():
    t = t_(.12); f = 520 + 900 * t / .12
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 32) * .55
def cloche(fs, d=1.0, dec=3.5):
    t = t_(d); x = np.zeros_like(t)
    for i, (f, a) in enumerate(fs): x += a * np.sin(2 * np.pi * f * t) * np.exp(-t * dec * (1 + i * .6))
    return x * np.minimum(1, t * 800)
def ding(fort=False):
    x = cloche([(1760, 1), (3520, .35), (5280, .15), (880, .3 if fort else 0)], 1.2 if fort else .8, 3.0 if fort else 4.5) * (.55 if fort else .42)
    return reverb(x, 1.4, .22)
def xp():
    out = np.zeros(int(.6 * SR))
    for k, n in enumerate((84, 88, 91, 96)):
        t = t_(.18); s = (2 * np.abs(2 * ((note(n) * t) % 1) - 1) - 1) * np.exp(-t * 18)
        i = int(k * .045 * SR); out[i:i + len(s)] += s * .35
    return reverb(out, 1.0, .25)
def pieces(d=.9, n=9, graine=1):
    r = np.random.default_rng(graine); out = np.zeros(int((d + .4) * SR))
    for _ in range(n):
        t0 = r.random() * d; f = 3800 + r.random() * 3200
        s = cloche([(f, 1), (f * 1.48, .5), (f * 2.13, .3)], .35, 14) * (.12 + .1 * r.random())
        i = int(t0 * SR); out[i:i + len(s)] += s
    return out
def caisse():
    cha = filtre(bruit(.09), (2000, 6500)) * np.exp(-t_(.09) * 40) * .5
    ching = cloche([(2637, 1), (3520, .7), (5274, .4), (7040, .2)], 1.3, 2.6) * .5
    out = np.zeros(int(1.5 * SR)); out[:len(cha)] += cha; i = int(.07 * SR); out[i:i + len(ching)] += ching
    pc = pieces(.8, 7, 3); out[: len(pc)] += pc
    return reverb(out, 1.3, .2)
def tampon():
    t = t_(.6); x = np.sin(2 * np.pi * np.cumsum(70 + 60 * np.exp(-t * 25)) / SR) * np.exp(-t * 10)
    x += filtre(bruit(.6), 1200) * np.exp(-t * 30) * .9
    return reverb(np.tanh(2 * x) * .9, 1.0, .18, 3000)
def niveau():
    out = np.zeros(int(2.4 * SR))
    for k, n in enumerate((72, 76, 79, 84)):
        s = lead(note(n), .5 if k < 3 else 1.6, vibrato=k == 3) * 1.6; i = int(k * .11 * SR); out[i:i + len(s)] += s
    acc = nappe([note(n) for n in (60, 64, 67, 72)], 2.0) * 1.2; i = int(.33 * SR); out[i:i + len(acc)] += acc
    pc = pieces(1.0, 12, 5); out[: len(pc)] += pc
    return reverb(out, 1.8, .28)
def compteur(d=2.5):
    out = np.zeros(int((d + .1) * SR)); tt = 0.0
    while tt < d:
        s = cloche([(2900, 1)], .03, 60) * .25; i = int(tt * SR); out[i:i + len(s)] += s
        tt += .035 + .09 * (tt / d) ** 2
    return out
def frappe(d=1.0):
    r = np.random.default_rng(4); out = np.zeros(int((d + .1) * SR)); tt = 0.0
    while tt < d:
        s = (filtre(bruit(.03), (1800, 5000)) * np.exp(-t_(.03) * 220)) * (.25 + .1 * r.random()); i = int(tt * SR); out[i:i + len(s)] += s
        tt += .06 + .03 * r.random()
    return out

SONS = {
    "riser": lambda: montee(1.0), "impact": lambda: impact(.85), "drop": lambda: impact(1.2), "final": lambda: impact(1.25),
    "whoosh": lambda: souffle(.5), "hit": lambda: coup(), "tap": lambda: tape(), "pop": lambda: pop(),
    "ding": lambda: ding(), "ding_fort": lambda: ding(True), "xp": lambda: xp(), "coins": lambda: pieces(1.0, 14, 7),
    "chaching": lambda: caisse(), "stamp": lambda: tampon(), "levelup": lambda: niveau(),
    "compteur": lambda: compteur(2.5), "frappe": lambda: frappe(1.0),
}
NIVEAUX = {"riser": .38, "impact": .5, "drop": .62, "final": .62, "whoosh": .26, "hit": .32, "tap": .26, "pop": .2, "ding": .28, "ding_fort": .36,
           "xp": .36, "coins": .3, "chaching": .45, "stamp": .5, "levelup": .45, "compteur": .2, "frappe": .26}

def main():
    pistes = musique()
    mus = sum(pistes[k] * g for k, g in (("kick", .9), ("perc", .55), ("basse", .75), ("nappe", .55), ("arpege", .55), ("lead", .5)))
    mus = filtre(mus.T, 28, "high").T
    mus /= np.sqrt((mus[int(8 * SR):int(70 * SR)] ** 2).mean()) / .1      # musique : -20 dB efficaces hors baisse
    # Bruitages
    fx = np.zeros((N, 2)); cache = {}
    for s in M["sons"]:
        if s["type"] not in cache: x0 = SONS[s["type"]](); cache[s["type"]] = x0 / (np.abs(x0).max() + 1e-9)
        x = cache[s["type"]]; pan = .3 if s["type"] in ("tap", "pop") else 0
        poser(fx, x, s["t"], NIVEAUX[s["type"]] * s.get("gain", 1), pan=pan)
    # Voix : 24 kHz vers 48 kHz, nettoyée sous 90 Hz, légère compression, présence
    vx = np.zeros((N, 2)); env = np.zeros(N)
    for v in M["voix"]:
        x, fe = sf.read(ICI / "voix" / v["fichier"], dtype="float64")
        if x.ndim > 1: x = x.mean(axis=1)
        x = resample_poly(x, SR // 8000, fe // 8000) if fe != SR else x
        x = filtre(x, 90, "high")
        x = x + filtre(x, (2500, 6000)) * .25
        x = np.tanh(2.0 * x / (np.abs(x).max() + 1e-9)) / np.tanh(2.0)
        x *= .2 / np.sqrt((x ** 2).mean())                                     # voix : -14 dB efficaces pendant la parole
        poser(vx, x, v["t"], 1.0)
        i = int(v["t"] * SR); env[i:i + len(x)] = np.maximum(env[i:i + len(x)], 1.0)
    # Ducking : la musique se retire sous la voix (attaque 60 ms, relâche 350 ms)
    lis = np.zeros(N); a, r = np.exp(-1 / (.06 * SR)), np.exp(-1 / (.35 * SR)); y = 0.0
    for i in range(N):
        y = (a * y + (1 - a) * env[i]) if env[i] > y else (r * y + (1 - r) * env[i]); lis[i] = y
    mus *= (1 - .55 * lis)[:, None]                                           # sous la voix : environ 7 dB de moins
    mix = mus + fx + vx
    # Fondu de fin, limiteur doux
    fin = np.ones(N); i0 = int(76.4 * SR); fin[i0:] = np.clip(1 - (np.arange(N - i0) / (1.6 * SR)), 0, 1)
    mix *= fin[:, None]
    crete = np.abs(mix).max()
    mix = np.where(np.abs(mix) > .8, np.sign(mix) * (.8 + .2 * np.tanh((np.abs(mix) - .8) / .2)), mix)   # limiteur doux au-dessus de -2 dB
    parle = lis > .5
    for nom, x in (("musique", mus), ("voix", vx)):
        print(f"{nom:8} pendant la parole : {20 * np.log10(np.sqrt((x[parle] ** 2).mean()) + 1e-12):6.1f} dB efficaces")
    print(f"musique hors parole : {20 * np.log10(np.sqrt(((mus)[~parle] ** 2).mean()) + 1e-12):6.1f} dB ; crête avant limiteur {20 * np.log10(crete):5.1f} dB")
    sf.write(ICI / "bande.wav", mix[: int(DUREE * SR)].astype(np.float32), SR, subtype="FLOAT")
    for nom, x in (("musique", mus), ("bruitages", fx), ("voix", vx)):
        print(f"{nom:10} crête {20 * np.log10(np.abs(x).max() + 1e-12):6.1f} dB  efficace {20 * np.log10(np.sqrt((x ** 2).mean()) + 1e-12):6.1f} dB")
    print("bande.wav écrite,", round(DUREE, 1), "s")

if __name__ == "__main__":
    main()
