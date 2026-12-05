"""Fabrique les éléments de marque Hiranali (identité « le Registre ») à partir des polices embarquées dans index.html.

- Logos SVG vectorisés : le mot-signe en Instrument Serif est converti en contours (aucune police requise).
  Les positions des lettres (approche et crénage) sont mesurées dans Chrome, les contours viennent de la police.
- Icônes d'application, aperçu de lien, logo PNG et planche de marque rendus par Chrome à la taille exacte.

Usage : python3 outils/marque/fabriquer.py [dossier_sortie]
"""
import base64, io, math, os, re, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from playwright.sync_api import sync_playwright

RACINE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SORTIE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(RACINE, "marque")
os.makedirs(SORTIE, exist_ok=True)
SRC = open(os.path.join(RACINE, "index.html"), encoding="utf-8").read()

# --- Couleurs de l'identité
NUIT, NUIT_2, ARDOISE, IVOIRE, GRIS_NUIT = "#0B111D", "#111A2A", "#17223A", "#EFE7D6", "#AEB5C2"
LAITON, LAITON_VIF, LAITON_CLAIR, LAITON_PROFOND = "#D9B86E", "#E8C982", "#F3E2AE", "#A7843A"
PAPIER, ENCRE, GRIS_JOUR, LAITON_JOUR = "#F3F1EB", "#101827", "#4A5261", "#7A5B1A"

# --- Polices embarquées
def polices():
    res = {}
    for m in re.finditer(r'@font-face \{ font-family: "([^"]+)"; font-style: (\w+);[^}]*?base64,([A-Za-z0-9+/=]+)\)', SRC):
        res[(m.group(1), m.group(2))] = m.group(3)
    return res
B64 = polices()
SERIF, SERIF_I, SANS = B64[("Instrument Serif", "normal")], B64[("Instrument Serif", "italic")], B64[("Instrument Sans", "normal")]
TT = {"serif": TTFont(io.BytesIO(base64.b64decode(SERIF))), "serif-i": TTFont(io.BytesIO(base64.b64decode(SERIF_I)))}
FACES = ('@font-face{font-family:"IS";font-style:normal;src:url(data:font/woff2;base64,' + SERIF + ') format("woff2")}'
         '@font-face{font-family:"IS";font-style:italic;src:url(data:font/woff2;base64,' + SERIF_I + ') format("woff2")}'
         '@font-face{font-family:"ISans";font-weight:400 700;font-stretch:75% 100%;src:url(data:font/woff2;base64,' + SANS + ') format("woff2")}')

def nombre(v):
    t = ("%.2f" % v).rstrip("0").rstrip(".")
    return "0" if t in ("-0", "") else t

# --- Le signe : un H et un i liés, la barre monte, le point est en laiton (grille de 64)
def signe(tige, point, tx=0, ty=0, k=1):
    return ('<g transform="translate(%s %s) scale(%s)">' % (nombre(tx), nombre(ty), nombre(k)) +
            '<rect x="13" y="10" width="9" height="44" rx="4.5" fill="%s"/>' % tige +
            '<rect x="42" y="27" width="9" height="27" rx="4.5" fill="%s"/>' % tige +
            '<path d="M17.5 41 46.5 31.5" fill="none" stroke="%s" stroke-width="8.6" stroke-linecap="round"/>' % tige +
            '<circle cx="46.5" cy="14.5" r="5.6" fill="%s"/></g>' % point)
def degrade_point(id_, clair=False):
    a, b, c = (LAITON_VIF, "#B8913F", LAITON_JOUR) if clair else (LAITON_CLAIR, LAITON, LAITON_PROFOND)
    return ('<linearGradient id="%s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="%s"/>'
            '<stop offset=".55" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient>') % (id_, a, b, c)

# --- Guilloché : n courbes r(θ) = R + A·sin(k(θ + iΔ)), comme dans l'application
def tresse(cx, cy, R, A, k, n, densite=9):
    N = max(160, round(k * densite)); parts = []
    for i in range(n):
        dec = (i / n) * (2 * math.pi / k); pts = []
        for j in range(N + 1):
            t = (j / N) * 2 * math.pi; r = R + A * math.sin(k * (t + dec))
            pts.append("%.1f %.1f" % (cx + r * math.cos(t), cy + r * math.sin(t)))
        parts.append("M" + " ".join(pts) + "Z")
    return "".join(parts)
def rosace(cx, cy, couronnes, couleur, epaisseur):
    return "".join('<path d="%s" fill="none" stroke="%s" stroke-width="%s" opacity="%s"/>' % (tresse(cx, cy, R, A, k, n), couleur, nombre(epaisseur), o)
                   for R, A, k, n, o in couronnes)

# --- Mesures dans Chrome : position de chaque lettre et ligne de base
MESURE = """<!doctype html><meta charset="utf-8"><style>%s body{margin:0}
.m{position:absolute;left:40px;white-space:pre;font-kerning:normal;font-variant-ligatures:none;line-height:1}
.b{display:inline-block;width:0;height:0;vertical-align:baseline}</style><body>
<div id="logo" style="position:absolute;left:40px;top:40px;display:flex;align-items:center;gap:19.2px">
 <div style="width:64px;height:64px;flex:none"></div>
 <span id="nom" style="font-family:IS;font-size:53.333px;line-height:1;letter-spacing:-0.005em;padding-top:4.267px;white-space:pre;font-kerning:normal;font-variant-ligatures:none"></span>
</div>
<span id="t" class="m" style="top:300px"></span></body>"""
def mesurer(page, elt, texte, style=None):
    return page.evaluate("""([sel, texte, style]) => {
      const el = document.querySelector(sel); if (style) el.setAttribute('style', el.getAttribute('style').split(';;')[0] + ';;' + style);
      el.textContent = texte; const b = document.createElement('span'); b.className = 'b'; el.appendChild(b);
      const n = el.firstChild, r = document.createRange(), out = [];
      const ref = (document.querySelector('#logo').contains(el) ? document.querySelector('#logo') : el).getBoundingClientRect();
      for (let i = 0; i < texte.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); out.push([q.left - ref.left, q.right - ref.left]); }
      return { x: out, base: b.getBoundingClientRect().top - ref.top };
    }""", [elt, texte, style])

def contours(police, texte, mes, taille, dx=0, dy=0):
    f = TT[police]; gs = f.getGlyphSet(); cmap = f.getBestCmap(); k = taille / f["head"].unitsPerEm
    d = []
    for ch, (x, _) in zip(texte, mes["x"]):
        if ch == " ": continue
        pen = SVGPathPen(gs, ntos=nombre)
        gs[cmap[ord(ch)]].draw(TransformPen(pen, (k, 0, 0, -k, x + dx, mes["base"] + dy)))
        d.append(pen.getCommands())
    return "".join(d)

def ecrire(nom, contenu):
    with open(os.path.join(SORTIE, nom), "w", encoding="utf-8") as f: f.write(contenu)
    print("  " + nom)

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--font-render-hinting=none"])
    page = nav.new_page(viewport={"width": 1600, "height": 900})
    page.set_content(MESURE % FACES)
    CHARGER = "Promise.all([document.fonts.load('400 53px IS'), document.fonts.load('italic 400 27px IS'), document.fonts.load('400 20px ISans'), document.fonts.load('600 20px ISans')]).then(r => r.map(x => x.length))"
    assert page.evaluate(CHARGER) == [1, 1, 1, 1], "polices non chargées"
    NOM = "Hiranali"; SLOGAN = "Juste des adultes qui parlent d’affaires."
    m_nom = mesurer(page, "#nom", NOM)
    taille_slogan = 26.67
    m_slogan = mesurer(page, "#t", SLOGAN, "font-family:IS;font-style:italic;font-size:%spx" % taille_slogan)
    largeur_nom = m_nom["x"][-1][1]
    largeur_slogan = m_slogan["x"][-1][1]
    print("Mesures : mot-signe %.1f, slogan %.1f, ligne de base %.1f" % (largeur_nom, largeur_slogan, m_nom["base"]))

    # --- SVG
    print("SVG :")
    for theme, tige, mot, sous, clair in [("sombre", IVOIRE, IVOIRE, GRIS_NUIT, False), ("clair", ENCRE, ENCRE, GRIS_JOUR, True)]:
        defs = "<defs>" + degrade_point("pt", clair) + "</defs>"
        ecrire("hiranali-signe-%s.svg" % theme,
               '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Hiranali">' + defs + signe(tige, "url(#pt)") + "</svg>\n")
        W = math.ceil(largeur_nom + 2)
        ecrire("hiranali-logo-%s.svg" % theme,
               '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d 64" role="img" aria-label="Hiranali">' % W + defs + signe(tige, "url(#pt)") +
               '<path fill="%s" d="%s"/></svg>\n' % (mot, contours("serif", NOM, m_nom, 53.333)))
        x0 = m_nom["x"][0][0]
        Ws = math.ceil(max(largeur_nom, x0 + largeur_slogan) + 2)
        ecrire("hiranali-logo-slogan-%s.svg" % theme,
               '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d 104" role="img" aria-label="Hiranali. Juste des adultes qui parlent d’affaires.">' % Ws + defs +
               signe(tige, "url(#pt)") + '<path fill="%s" d="%s"/>' % (mot, contours("serif", NOM, m_nom, 53.333)) +
               '<path fill="%s" d="%s"/></svg>\n' % (sous, contours("serif-i", SLOGAN, m_slogan, taille_slogan, dx=x0, dy=94 - m_slogan["base"])))
    icone = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Hiranali"><defs>' + degrade_point("pt") +
             '<linearGradient id="fd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient></defs>' % (ARDOISE, NUIT) +
             '<rect width="64" height="64" rx="15" fill="url(#fd)"/><rect x=".5" y=".5" width="63" height="63" rx="14.5" fill="none" stroke="%s" stroke-opacity=".28"/>' % LAITON +
             signe(IVOIRE, "url(#pt)", 6.4, 6.4, .8) + "</svg>\n")
    ecrire("hiranali-icone.svg", icone)

    # --- Rendus PNG
    def rendre_png(nom, largeur, hauteur, corps, transparent=False, echelle=1):
        pg = nav.new_page(viewport={"width": largeur, "height": hauteur}, device_scale_factor=echelle)
        pg.set_content('<!doctype html><meta charset="utf-8"><style>%s html,body{margin:0;width:%dpx;height:%dpx;overflow:hidden;%s}</style>%s'
                       % (FACES, largeur, hauteur, "background:transparent" if transparent else "", corps))
        pg.evaluate(CHARGER); pg.evaluate("document.fonts.ready"); pg.wait_for_timeout(250)
        pg.screenshot(path=os.path.join(SORTIE, nom), omit_background=transparent)
        pg.close(); print("  " + nom)

    def icone_png(S):
        c = S / 2
        couronnes = [(0.47 * S, 0.020 * S, 40, 5, .20), (0.405 * S, 0.026 * S, 32, 5, .30), (0.345 * S, 0.018 * S, 26, 6, .40)]
        k = 0.5 * S / 64
        svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d"><defs>' % (S, S, S, S) + degrade_point("pt") +
               '<radialGradient id="fd" cx=".36" cy=".26" r=".9"><stop offset="0" stop-color="#1C2A45"/><stop offset=".62" stop-color="%s"/><stop offset="1" stop-color="#070B13"/></radialGradient>' % NUIT +
               '<radialGradient id="lu" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="%s" stop-opacity=".16"/><stop offset="1" stop-color="%s" stop-opacity="0"/></radialGradient></defs>' % (LAITON, LAITON) +
               '<rect width="%d" height="%d" fill="url(#fd)"/>' % (S, S) +
               '<circle cx="%s" cy="%s" r="%s" fill="url(#lu)"/>' % (nombre(c), nombre(c), nombre(0.34 * S)) +
               rosace(c, c, couronnes, LAITON, max(0.6, S / 420)) +
               signe(IVOIRE, "url(#pt)", c - 32 * k, c - 31.5 * k, k) + "</svg>")
        return svg
    print("PNG :")
    for S in (512, 192, 180):
        rendre_png("icone-%d.png" % S, S, S, icone_png(S))

    # Aperçu de lien : le registre, la rosace, le signe au centre ; le slogan en grand
    cx, cy = 968, 318
    couronnes = [(300, 13, 52, 5, .32), (252, 17, 40, 5, .38), (207, 11, 32, 6, .46), (168, 15, 26, 5, .54), (130, 9, 20, 6, .62)]
    apercu = ('<div style="position:relative;width:1200px;height:630px;overflow:hidden;background:'
              'radial-gradient(60%% 70%% at 80%% 48%%, rgba(217,184,110,.13), transparent 70%%),'
              'radial-gradient(55%% 60%% at -6%% 10%%, rgba(147,177,236,.10), transparent 70%%),'
              'linear-gradient(160deg, #121C2F, %s 62%%, #070B13)">' % NUIT +
              '<svg style="position:absolute;left:0;top:0" width="1200" height="630" viewBox="0 0 1200 630"><defs>' + degrade_point("pt") + '</defs>' +
              rosace(cx, cy, couronnes, LAITON, 1.05) +
              '<circle cx="%d" cy="%d" r="92" fill="%s" fill-opacity=".72"/><circle cx="%d" cy="%d" r="92" fill="none" stroke="%s" stroke-opacity=".5"/>' % (cx, cy, NUIT, cx, cy, LAITON) +
              signe(IVOIRE, "url(#pt)", cx - 32 * 1.9, cy - 31.5 * 1.9, 1.9) + '</svg>' +
              '<div style="position:absolute;left:86px;top:84px;font:400 40px/1 IS;color:%s;letter-spacing:-.005em">Hiranali</div>' % IVOIRE +
              '<div style="position:absolute;left:82px;top:210px;font:400 82px/1.03 IS;color:%s;letter-spacing:-.012em;white-space:nowrap">Juste des adultes<br>qui parlent d’affaires.</div>' % IVOIRE +
              '<div style="position:absolute;left:86px;top:430px;font:450 26px/1.45 ISans;color:%s;white-space:nowrap">L’espace des apporteurs d’affaires indépendants.<br>Trouver, appeler, transmettre, encaisser.</div>' % GRIS_NUIT +
              '</div>')
    rendre_png("apercu.png", 1200, 630, apercu)

    # Logo avec signature, encre sur fond transparent (documents, courriels)
    with open(os.path.join(SORTIE, "hiranali-logo-slogan-clair.svg"), encoding="utf-8") as f: logo_clair = f.read()
    vb = re.search(r'viewBox="0 0 (\d+) 104"', logo_clair).group(1)
    rendre_png("Hiranali-logo-slogan.png", 1300, 380, '<div style="width:1300px;height:380px;display:grid;place-items:center">' +
               logo_clair.replace('<svg ', '<svg width="%d" height="%d" ' % (round(int(vb) * 2.9), round(104 * 2.9)), 1) + '</div>', transparent=True)

    # Planche de marque
    with open(os.path.join(SORTIE, "hiranali-logo-sombre.svg"), encoding="utf-8") as f: logo_sombre = f.read()
    with open(os.path.join(SORTIE, "hiranali-logo-clair.svg"), encoding="utf-8") as f: logo_clair_seul = f.read()
    with open(os.path.join(SORTIE, "hiranali-logo-slogan-sombre.svg"), encoding="utf-8") as f: slogan_sombre = f.read()
    def taille(svg, h):
        w, hh = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', svg).groups()
        return svg.replace("<svg ", '<svg width="%d" height="%d" ' % (round(float(w) * h / float(hh)), h), 1)
    tuile = 'position:relative;overflow:hidden;display:grid;place-items:center;height:500px'
    nuit_fond = 'background:radial-gradient(70% 70% at 70% 30%, rgba(217,184,110,.12), transparent 70%),linear-gradient(160deg,#131E32,' + NUIT + ' 70%)'
    grand_signe = ('<svg width="420" height="420" viewBox="0 0 420 420"><defs>' + degrade_point("pg") + '</defs>' +
                   rosace(210, 210, [(200, 9, 40, 5, .26), (166, 11, 32, 5, .36), (134, 8, 26, 6, .46)], LAITON, 1) +
                   signe(IVOIRE, "url(#pg)", 210 - 32 * 3.1, 210 - 31.5 * 3.1, 3.1) + '</svg>')
    signe_laiton = ('<svg width="300" height="300" viewBox="0 0 64 64">' + signe(NUIT, NUIT) + '</svg>')
    def petite(t):
        return icone.replace('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"', '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 64 64"' % (t, t), 1)
    icones = "".join('<div style="display:grid;justify-items:center;gap:12px"><div style="width:%dpx;height:%dpx;border-radius:%dpx;overflow:hidden;box-shadow:0 10px 24px -12px rgba(16,24,39,.45)">%s</div>'
                     '<span style="font:500 13px ISans;color:%s">%d px</span></div>' % (t, t, round(t * .225), icone_png(t) if t >= 64 else petite(t), GRIS_JOUR, t)
                     for t in (152, 96, 64, 40, 24))
    couleurs = [("Nuit", NUIT, IVOIRE), ("Ardoise", ARDOISE, IVOIRE), ("Ivoire", IVOIRE, ENCRE), ("Laiton", LAITON, ENCRE), ("Laiton clair", LAITON_CLAIR, ENCRE), ("Laiton jour", LAITON_JOUR, IVOIRE), ("Papier", PAPIER, ENCRE)]
    nuancier = "".join('<div style="background:%s;padding:18px 18px 16px;display:flex;flex-direction:column;justify-content:flex-end;font:600 15px/1.35 ISans;color:%s">%s<span style="font-weight:450;opacity:.8">%s</span></div>' % (c, t, n, c) for n, c, t in couleurs)
    planche = ('<div style="width:1500px;height:1340px;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:500px 500px 190px 150px;background:%s">' % PAPIER +
               '<div style="%s;background:%s">%s</div>' % (tuile, PAPIER, taille(logo_clair_seul, 112)) +
               '<div style="%s;%s">%s</div>' % (tuile, nuit_fond, grand_signe) +
               '<div style="%s;%s">%s</div>' % (tuile, nuit_fond, taille(slogan_sombre, 150)) +
               '<div style="%s;background:linear-gradient(170deg,#F4E3B2,#DDBC72 48%%,#BB9447)">%s</div>' % (tuile, signe_laiton) +
               '<div style="grid-column:1/-1;display:flex;align-items:flex-end;gap:44px;padding:0 64px 22px;background:#FBFAF6">%s' % icones +
               '<div style="margin-left:auto;align-self:center;text-align:right;font:400 34px/1.1 IS;color:%s">Instrument Serif<div style="font:500 17px/1.6 ISans;color:%s">et Instrument Sans, SIL Open Font License</div></div></div>' % (ENCRE, GRIS_JOUR) +
               '<div style="grid-column:1/-1;display:grid;grid-template-columns:repeat(7,1fr)">%s</div></div>' % nuancier)
    rendre_png("Hiranali-planche.png", 1500, 1340, planche)
    nav.close()

# Favicon à reporter dans index.html (sans police, quelques centaines d'octets)
print("Favicon :", len(icone), "octets")
