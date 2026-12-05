"""Les textes de l'interface portent l'apostrophe typographique (’). Ce script l'applique aux chaînes entre
guillemets doubles des scripts de test Playwright, pour qu'ils cherchent exactement ce qui est affiché."""
import io, re, sys, tokenize
LETTRE = "A-Za-zÀ-ÖØ-öø-ÿœŒ"
RE = re.compile("(?<=[" + LETTRE + "])'(?=[" + LETTRE + "0-9])")
def convertir(chemin):
    src = open(chemin, encoding="utf-8").read()
    lignes = src.split("\n")
    debuts = [0]
    for l in lignes: debuts.append(debuts[-1] + len(l) + 1)
    def pos(r, c): return debuts[r - 1] + c
    morceaux = []
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        texte = tok.string
        if tok.type == tokenize.STRING:
            m = re.match(r"([A-Za-z]*)(\"\"\"|\"|'''|')", texte)
            if m and m.group(2).startswith('"'):
                morceaux.append((pos(*tok.start), pos(*tok.end), texte))
        elif getattr(tokenize, "FSTRING_MIDDLE", None) == tok.type:
            morceaux.append((pos(*tok.start), pos(*tok.end), texte))
    n = 0; sortie = []; dernier = 0
    for a, b, t in morceaux:
        nouv = RE.sub("’", src[a:b])
        if nouv != src[a:b]: n += src[a:b].count("'") - nouv.count("'")
        sortie.append(src[dernier:a]); sortie.append(nouv); dernier = b
    sortie.append(src[dernier:])
    res = "".join(sortie)
    if res != src: open(chemin, "w", encoding="utf-8").write(res)
    return n
if __name__ == "__main__":
    for c in sys.argv[1:]: print(c, convertir(c))
