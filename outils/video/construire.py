"""Rassemble les données du film du Registre : positions des éléments capturés, nombre d'images des suites,
durées de la voix, et réduit les images des suites à la taille où le film les montre (780 px de large suffisent pour 600)."""
import json, pathlib, sys
from PIL import Image
ICI = pathlib.Path(__file__).parent
ECR = ICI / "ecrans"
ecrans = {f.stem: json.loads(f.read_text(encoding="utf-8")) for f in sorted(ECR.glob("*.json"))}
for nom, d in ecrans.items():
    if d.get("mode") != "suite": continue
    for f in sorted((ECR / nom).glob("*.jpg")):
        im = Image.open(f)
        if im.width > 800:
            im.resize((780, round(im.height * 780 / im.width)), Image.LANCZOS).save(f, quality=90)
voix = json.loads((ICI / "voix.json").read_text(encoding="utf-8"))
bilan = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
(ICI / "donnees.js").write_text("window.ECRANS = " + json.dumps(ecrans, ensure_ascii=False) + ";\nwindow.VOIXDATA = " + json.dumps(voix, ensure_ascii=False)
                                 + ";\nwindow.BILAN = " + json.dumps(bilan, ensure_ascii=False) + ";\n", encoding="utf-8")
print("donnees.js :", len(ecrans), "écrans,", len(voix), "répliques, bilan", bilan)
