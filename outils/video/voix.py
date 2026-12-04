"""Voix off : chaque réplique synthétisée hors ligne (Kokoro, voix française ff_siwis), mise en cache par texte."""
import hashlib, json, pathlib
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro

ICI = pathlib.Path(__file__).parent
REPLIQUES = [
    # id, texte affiché (sous-titres), texte prononcé
    ("v1a", "Trouvez.", "Trouvez."),
    ("v1b", "Appelez.", "Appelez."),
    ("v1c", "Encaissez.", "Encaissez !"),
    ("v2", "Bienvenue sur Hiranali, l'espace des apporteurs d'affaires.", "Bienvenue sur Hiranali, l'espace des apporteurs d'affaires."),
    ("v3", "Choisissez une ville et un rayon. Hiranali parcourt l'annuaire officiel des entreprises jusqu'au bout, et vous sort les jeunes sociétés autour de vous.",
           "Choisissez une ville et un rayon. Hiranali parcourt l'annuaire officiel des entreprises jusqu'au bout, et vous sort les jeunes sociétés autour de vous."),
    ("v4", "Un geste, et elle entre dans votre carnet, jamais en double. Le bouton Google part ensuite à la recherche de son numéro.",
           "Un geste, et elle entre dans votre carnet, jamais en double. Le bouton Gougueule part ensuite à la recherche de son numéro."),
    ("v5", "Le guide d'appel vous souffle l'accroche, les bonnes questions et des réponses aux objections. Vous notez l'issue, et la fiche suivante s'ouvre toute seule.",
           "Le guide d'appel vous souffle l'accroche, les bonnes questions, et des réponses aux objections. Vous notez l'issue, et la fiche suivante s'ouvre toute seule."),
    ("v6", "Le prospect est intéressé ? Transmettez le lead en trente secondes. Le SIREN se vérifie tout seul, et l'antériorité protège celui qui l'a envoyé en premier.",
           "Le prospect est intéressé ? Transmettez le lide en trente secondes. Le siren se vérifie tout seul, et l'antériorité protège celui qui l'a envoyé en premier."),
    ("v7", "Suivez chaque lead en direct, du rendez-vous à la signature, jusqu'au paiement de votre commission.",
           "Suivez chaque lide en direct, du rendez-vous à la signature, jusqu'au paiement de votre commission !"),
    ("v8", "Défis du jour, séries, niveaux, médailles. Ici, la régularité et la qualité rapportent plus que le volume.",
           "Défis du jour, séries, niveaux, médailles. Ici, la régularité et la qualité rapportent plus que le volume."),
    ("v9", "Côté pilotage, missions, droits d'accès et validation des leads se règlent en quelques gestes. Tout est tracé.",
           "Côté pilotage, missions, droits d'accès et validation des lides se règlent en quelques gestes. Tout est tracé."),
    ("v10", "Hiranali. Juste des adultes qui parlent d'affaires. À vous de jouer.", "Hiranali. Juste des adultes qui parlent d'affaires. À vous de jouer !"),
]
VITESSE = {"v1a": 1.0, "v1b": 1.0, "v1c": 1.0, "v10": 1.0}

def rogner(x, fe, seuil=0.004):
    """Retire le silence en tête et en fin (garde 30 ms)."""
    a = np.abs(x); idx = np.where(a > seuil)[0]
    if not len(idx): return x
    m = int(0.03 * fe)
    return x[max(0, idx[0] - m): min(len(x), idx[-1] + m)]

def main():
    import os
    mod = pathlib.Path(os.environ.get("MODELES_VOIX", "/tmp/modeles-voix"))
    k = Kokoro(str(mod / "kokoro-v1.0.onnx"), str(mod / "voices-v1.0.bin"))
    sortie = {}
    for rid, affiche, dit in REPLIQUES:
        v = VITESSE.get(rid, 1.1)
        cle = hashlib.sha1(f"{dit}|{v}".encode()).hexdigest()[:10]
        f = ICI / "voix" / f"{rid}-{cle}.wav"
        if not f.exists():
            son, fe = k.create(dit, voice="ff_siwis", speed=v, lang="fr-fr")
            son = rogner(np.asarray(son, dtype=np.float32), fe)
            sf.write(f, son, fe)
        info = sf.info(f)
        # Poids des mots pour caler les sous-titres : longueur phonétique de chaque mot affiché.
        mots = affiche.split()
        poids = [max(1, len(k.tokenizer.phonemize(m.replace("lead", "lide").replace("Google", "Gougueule"), "fr-fr"))) for m in mots]
        sortie[rid] = {"fichier": f.name, "duree": round(info.frames / info.samplerate, 3), "texte": affiche, "mots": mots, "poids": poids}
        print(f"{rid:4} {sortie[rid]['duree']:6.2f} s  {affiche[:70]}")
    (ICI / "voix.json").write_text(json.dumps(sortie, ensure_ascii=False, indent=1), encoding="utf-8")
    print("total", round(sum(x["duree"] for x in sortie.values()), 1), "s")

if __name__ == "__main__":
    main()
