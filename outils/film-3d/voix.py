"""Voix off de la version verticale : chaque réplique est synthétisée hors ligne (Kokoro, voix française ff_siwis),
calée sur son plan, puis découpée en sous-titres courts dont l'horaire suit la longueur phonétique des mots."""
import json, os, pathlib, hashlib
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro

ICI = pathlib.Path(__file__).parent
DOSSIER = ICI / "voix"; DOSSIER.mkdir(exist_ok=True)
# kokoro-v1.0.onnx et voices-v1.0.bin (publiés sur GitHub par thewh1teagle/kokoro-onnx)
MODELES = pathlib.Path(os.environ.get("MODELES_VOIX", "/tmp/modeles-voix"))
NNB, NB = " ", " "
# id, début (s), texte affiché, texte prononcé, vitesse
REPLIQUES = [
    ("v1", 0.35, f"Vous êtes apporteur d’affaires, ou vous voulez le devenir{NNB}? Voici Hiranali.",
     "Vous êtes apporteur d'affaires, ou vous voulez le devenir ? Voici Hiranali.", 1.08),
    ("v2a", 5.02, "Trouvez.", "Trouvez.", 1.0),
    ("v2b", 6.02, "Appelez.", "Appelez.", 1.0),
    ("v2c", 7.02, "Transmettez.", "Transmettez.", 1.0),
    ("v2d", 8.02, "Encaissez.", "Encaissez.", 1.0),
    ("v3", 9.45, f"Choisissez une ville et un rayon{NB}: le radar lit l’annuaire officiel et allume les jeunes entreprises à appeler.",
     "Choisissez une ville et un rayon : le radar lit l'annuaire officiel, et allume les jeunes entreprises à appeler.", 1.1),
    ("v4", 15.3, "Un geste, et la fiche entre dans votre carnet, déjà remplie.",
     "Un geste, et la fiche entre dans votre carnet, déjà remplie.", 1.08),
    ("v5", 19.35, "Pendant l’appel, le guide vous souffle chaque étape, et une réponse à chaque objection.",
     "Pendant l'appel, le guide vous souffle chaque étape, et une réponse à chaque objection.", 1.1),
    ("v6a", 25.15, f"Le prospect est intéressé{NNB}? Transmettez.", "Le prospect est intéressé ? Transmettez.", 1.08),
    ("v6b", 27.75, f"Votre lead est scellé à la seconde{NB}: l’antériorité vous revient.",
     "Votre lide est scellé à la seconde : l'antériorité vous revient.", 1.08),
    ("v7", 33.3, "Suivez chaque lead jusqu’au paiement de votre commission. Votre téléphone vous prévient à chaque étape.",
     "Suivez chaque lide jusqu'au paiement de votre commission. Votre téléphone vous prévient à chaque étape.", 1.1),
    ("v8", 41.5, f"Pas d’objectif imposé, pas de classement{NB}: vous avancez à votre rythme.",
     "Pas d'objectif imposé, pas de classement : vous avancez à votre rythme.", 1.06),
    ("v9", 46.6, "Hiranali. Juste des adultes qui parlent d’affaires.", "Hiranali. Juste des adultes qui parlent d'affaires.", 1.0),
    ("v10", 49.7, "Devenez apporteur.", "Devenez apporteur.", 1.0),
]
MAX_CAR = 40  # un sous-titre tient sur une ligne de 1080 px en 44 px

def rogner(x, fe, seuil=0.004):
    a = np.abs(x); idx = np.where(a > seuil)[0]
    if not len(idx): return x
    m = int(0.03 * fe)
    return x[max(0, idx[0] - m): min(len(x), idx[-1] + m)]

# Mots après lesquels un sous-titre ne s'arrête pas : la phrase resterait en suspens.
OUTILS = {"de", "d’", "à", "au", "aux", "et", "ou", "la", "le", "les", "l’", "un", "une", "des", "du", "chaque",
          "votre", "vos", "qui", "que", "en", "pour", "par", "sur", "dans", "avec", "vous", "jusqu’au"}

# Mots qui ouvrent naturellement un sous-titre.
DEBUTS = {"et", "ou", "mais", "puis", "qui", "pour", "dans", "de", "à"}

def decouper(mots):
    """Sous-titres d'une ligne (MAX_CAR au plus) : le moins de blocs possible, de longueurs voisines, coupés de
    préférence après une ponctuation, jamais sur un mot outil, sans mot orphelin."""
    n = len(mots)
    long_ = lambda i, j: len(" ".join(mots[i:j]))
    total = long_(0, n)
    kmin = max(1, -(-total // MAX_CAR))
    meilleur = None
    for k in range(kmin, kmin + 3):
        cible = total / k
        INF = float("inf")
        cout = [[INF] * (k + 1) for _ in range(n + 1)]
        avant = [[None] * (k + 1) for _ in range(n + 1)]
        cout[0][0] = 0.0
        for j in range(1, n + 1):
            for c in range(1, k + 1):
                for i in range(j):
                    if cout[i][c - 1] == INF:
                        continue
                    lg = long_(i, j)
                    if lg > MAX_CAR and j - i > 1:
                        continue
                    v = (lg - cible) ** 2
                    if j < n:
                        dernier = mots[j - 1]
                        if dernier.lower() in OUTILS:
                            v += 400
                        if dernier[-1:] in ".?!":
                            v -= 400
                        elif dernier[-1:] in ",:;":
                            v -= 150
                        if mots[j].lower() in DEBUTS:
                            v -= 60
                    # une fin de phrase au milieu d'un sous-titre en mélange deux
                    v += 300 * sum(1 for m in mots[i:j - 1] if m[-1:] in ".?!")
                    # un bout de phrase trop court, détaché de son début, fait orphelin
                    if lg < 12 and i > 0 and mots[i - 1][-1:] not in ".?!":
                        v += 300
                    if cout[i][c - 1] + v < cout[j][c]:
                        cout[j][c] = cout[i][c - 1] + v
                        avant[j][c] = i
        if cout[n][k] < INF:
            score = cout[n][k] + 250 * (k - kmin)
            if meilleur is None or score < meilleur[0]:
                meilleur = (score, k, avant)
    _, k, avant = meilleur
    blocs, j = [], n
    for c in range(k, 0, -1):
        i = avant[j][c]
        blocs.append(mots[i:j])
        j = i
    return blocs[::-1]

def main():
    k = Kokoro(str(MODELES / "kokoro-v1.0.onnx"), str(MODELES / "voices-v1.0.bin"))
    sortie = []
    for rid, t0, affiche, dit, v in REPLIQUES:
        cle = hashlib.sha1(f"{dit}|{v}".encode()).hexdigest()[:10]
        f = DOSSIER / f"{rid}-{cle}.wav"
        if not f.exists():
            son, fe = k.create(dit, voice="ff_siwis", speed=v, lang="fr-fr")
            sf.write(f, rogner(np.asarray(son, dtype=np.float32), fe), fe)
        info = sf.info(f); duree = info.frames / info.samplerate
        mots = affiche.split(" ")  # les espaces insécables restent dans les mots
        poids = [max(1, len(k.tokenizer.phonemize(m.replace("lead", "lide").replace("’", "'").replace(NB, " ").replace(NNB, " "), "fr-fr"))) for m in mots]
        total = sum(poids); t = t0; i = 0; sous = []
        for bloc in decouper(mots):
            n = len(bloc); p = sum(poids[i:i + n]); d = duree * p / total
            sous.append({"texte": " ".join(bloc), "debut": round(t, 3), "fin": round(t + d, 3)}); t += d; i += n
        sortie.append({"id": rid, "debut": t0, "fichier": f.name, "duree": round(duree, 3), "fin": round(t0 + duree, 3), "texte": affiche, "sous_titres": sous})
        print(f"{rid:4} {t0:6.2f} -> {t0 + duree:6.2f} s ({duree:4.2f} s)  {affiche[:60]}")
    # chevauchements
    for a, b in zip(sortie, sortie[1:]):
        if a["fin"] > b["debut"] - 0.12: print(f"  ATTENTION : {a['id']} finit à {a['fin']} s, {b['id']} commence à {b['debut']} s")
    # le dernier sous-titre de chaque réplique reste un peu après la voix, le temps de finir la lecture
    for a, b in zip(sortie, sortie[1:] + [None]):
        st = a["sous_titres"][-1]
        st["fin"] = round(min(st["fin"] + 0.4, b["debut"] - 0.1) if b else st["fin"] + 0.4, 3)
    (ICI / "voix.json").write_text(json.dumps(sortie, ensure_ascii=False, indent=1), encoding="utf-8")

if __name__ == "__main__":
    main()
