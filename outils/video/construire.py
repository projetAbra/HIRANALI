"""Rassemble les données du film : positions des éléments capturés et durées de la voix."""
import json, pathlib
ICI = pathlib.Path(__file__).parent
ecrans = {f.stem: json.loads(f.read_text(encoding="utf-8")) for f in sorted((ICI / "ecrans").glob("*.json"))}
voix = json.loads((ICI / "voix.json").read_text(encoding="utf-8"))
(ICI / "donnees.js").write_text("window.ECRANS = " + json.dumps(ecrans, ensure_ascii=False) + ";\nwindow.VOIXDATA = " + json.dumps(voix, ensure_ascii=False) + ";\n", encoding="utf-8")
print("donnees.js :", len(ecrans), "écrans,", len(voix), "répliques")
