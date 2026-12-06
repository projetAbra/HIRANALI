"""La plateforme telle que le film la montre : la version du 5 décembre 2026 (commit 201df55), en démo, avec le monogramme.

Le film a été tourné sur cette version ; ses gestes, ses cercles et sa voix tombent sur ses écrans. Pour changer
de logo sans retourner le film, on reprend cette version et on n'y change que le signe et le mot de l'en-tête,
avec les tracés de outils/marque/pour-index.json. captures.py tourne ensuite sur la page obtenue.

Usage : python3 outils/video/app_du_film.py [dossier]   (par défaut /tmp/film-app)
Écrit dossier/index.html et dossier/tests/interface_demo.py (les aides de démo de la même version).
"""
import json, pathlib, re, subprocess, sys

REF = "201df55"
RACINE = pathlib.Path(__file__).resolve().parents[2]
DOSSIER = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/film-app")
(DOSSIER / "tests").mkdir(parents=True, exist_ok=True)

def git(chemin):
    return subprocess.run(["git", "-C", str(RACINE), "show", REF + ":" + chemin], check=True, capture_output=True, text=True).stdout

s = git("index.html")
d = json.loads((RACINE / "outils" / "marque" / "pour-index.json").read_text(encoding="utf-8"))

def rep(a, b, n=1):
    global s
    c = s.count(a)
    assert c == n, (a[:80], c)
    s = s.replace(a, b)

# La démo : la configuration vide.
s, n = re.subn(r'supabaseUrl: "[^"]*",\n  clePublique: "[^"]*",', 'supabaseUrl: "",\n  clePublique: "",', s)
assert n == 1

# Le signe
i = s.index("s.innerHTML = '<rect class=\"s-g\" x=\"13\" y=\"10\"")
j = s.index("';", i) + 2
s = s[:i] + "s.innerHTML = '" + d["signe"] + "';" + s[j:]

# Le mot dessiné, à la hauteur du signe, avec l'écart du logo
rep("\n  var fmtDate = new Intl.DateTimeFormat(", """
  var MOT_HIRANALI = '%s';
  function motMarque(nom) {
    if (nom !== "Hiranali") return nom;
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 %s 64"); s.setAttribute("class", "marque-mot");
    s.setAttribute("role", "img"); s.setAttribute("aria-label", "Hiranali");
    s.innerHTML = MOT_HIRANALI;
    return s;
  }
  var fmtDate = new Intl.DateTimeFormat(""" % (d["mot"], d["mot_largeur"]))
rep('h("span", { class: "marque-nom" }, nomPlateforme())', 'h("span", { class: "marque-nom" }, motMarque(nomPlateforme()))')
ecart = float(d["ecart_apres_carre"]) * 30 / 64
rep(".marque-nom { font-family: var(--serif); font-size: 25px;",
    ".marque-mot { display: block; height: 1.047em; width: auto; } .marque-mot .mot-point { fill: var(--laiton); }\n"
    ".marque-nom:has(> .marque-mot) { padding-top: 0; flex: none; } .barre .marque-mot { height: 30px; }\n"
    ".marque-nom { font-family: var(--serif); font-size: 25px;")
rep(".marque { display: flex; align-items: center; gap: 9px;", ".marque { display: flex; align-items: center; gap: %.1fpx;" % ecart)

(DOSSIER / "index.html").write_text(s, encoding="utf-8")
(DOSSIER / "tests" / "interface_demo.py").write_text(git("tests/interface_demo.py"), encoding="utf-8")
print("page du film :", DOSSIER / "index.html")
