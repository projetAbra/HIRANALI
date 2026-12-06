"""Fabrique les éléments de marque Hiranali (le monogramme) à partir des polices embarquées dans index.html.

- Le signe : le l et le i de l'Instrument Serif, liés par un délié qui monte ; le point du i est en laiton.
  Grille de 64 : ligne de base à 54, le l monte de 10 à 54 ; le signe est centré dans son carré.
- Le mot-signe : « Hiranali » en Instrument Serif vectorisé, approche +0,012 em, points des i en laiton.
  Sa hauteur de capitale égale la hauteur du l du signe. Les positions des lettres (approche et crénage)
  sont mesurées dans Chrome, les contours viennent de la police : aucun fichier ne dépend d'une police installée.
- Icônes : le signe dans une bague pour les grandes tailles ; sans bague et épaissi pour l'onglet et le badge,
  où la bague écraserait les lettres.
- Rendus PNG par Chrome à la taille exacte, et pour-index.json : ce que index.html reprend (signe, mot, favicon).

Usage : python3 outils/marque/fabriquer.py [dossier_sortie]
"""
import base64, io, json, math, os, re, sys, urllib.parse
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.boundsPen import BoundsPen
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

def degrade_point(id_, clair=False):
    a, b, c = (LAITON_VIF, "#B8913F", LAITON_JOUR) if clair else (LAITON_CLAIR, LAITON, LAITON_PROFOND)
    return ('<linearGradient id="%s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="%s"/>'
            '<stop offset=".55" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient>') % (id_, a, b, c)

# --- Contours de lettres, en unités de la police (corps 1000), le point des i à part
def lettre(ch, police="serif", sans_point=True):
    f = TT[police]; gs = f.getGlyphSet(); g = gs[f.getBestCmap()[ord(ch)]]
    rp = DecomposingRecordingPen(gs); g.draw(rp)
    contours, cur = [], []
    for op, args in rp.value:
        cur.append((op, args))
        if op in ("closePath", "endPath"): contours.append(cur); cur = []
    point = None
    if sans_point and ch == "i":
        xh = f["OS/2"].sxHeight; garde = []
        for c in contours:
            pts = [pt for op, args in c for pt in args]
            if pts and min(p[1] for p in pts) > xh + 20:
                xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
                point = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (max(ys) - min(ys)) / 2)
            else:
                garde.append(c)
        contours = garde
    return contours, point

def tracer(contours, matrice):
    pen = SVGPathPen(None, ntos=nombre); tp = TransformPen(pen, matrice)
    for c in contours:
        for op, args in c: getattr(tp, op)(*args)
    return pen.getCommands()

def bornes(contours, matrice):
    bp = BoundsPen(None); tp = TransformPen(bp, matrice)
    for c in contours:
        for op, args in c: getattr(tp, op)(*args)
    return bp.bounds

# --- Le signe, sur la grille de 64
BASE, HAUT = 54.0, 44.0
K = HAUT / 740.0                         # le l de l'Instrument Serif monte à 740 unités
CAP = TT["serif"]["OS/2"].sCapHeight     # 720
ECHELLE_MOT = HAUT / CAP                 # le mot : capitale de la hauteur du l du signe
L_CONTOURS, _ = lettre("l")
I_CONTOURS, I_POINT = lettre("i")
XL0, XI0 = 15.0, 33.2                    # placement d'origine (piste B de la planche)

def _signe_brut(dx):
    xl, xi = XL0 + dx, XI0 + dx
    ml, mi = (K, 0, 0, -K, xl, BASE), (K, 0, 0, -K, xi, BASE)
    cx, cy, r = I_POINT
    return {"ml": ml, "mi": mi, "barre": (xl + 138 * K - 0.6, 37.8, xi + 82 * K + 0.2, 31.2),
            "point": (xi + cx * K, BASE - cy * K - 0.6, r * K * 1.2)}

def _encre(geo):
    a, b = bornes(L_CONTOURS, geo["ml"]), bornes(I_CONTOURS, geo["mi"])
    px, py, pr = geo["point"]
    return min(a[0], b[0], px - pr), min(a[1], b[1], py - pr), max(a[2], b[2], px + pr), max(a[3], b[3], py + pr)

DROITE_ORIGINE = _encre(_signe_brut(0))[2]
_e = _encre(_signe_brut(0)); DX = 32 - (_e[0] + _e[2]) / 2
GEO = _signe_brut(DX)
ENCRE_SIGNE = _encre(GEO)

def signe(tige, point, epaissir=0.0, classes=False, tx=0, ty=0, k=1):
    """Le signe : le l, le i sans point, le délié qui monte (coupé droit), le point. Épaissir : trait autour, en unités de 64."""
    c = (lambda n: ' class="%s"' % n) if classes else (lambda n: "")
    trait = ' stroke="%s" stroke-width="%s" stroke-linejoin="round"' % (tige, nombre(epaissir)) if epaissir else ""
    x1, y1, x2, y2 = GEO["barre"]; px, py, pr = GEO["point"]
    s = ('<path%s d="%s" fill="%s"%s/>' % (c("s-g"), tracer(L_CONTOURS, GEO["ml"]), tige, trait) +
         '<path%s d="%s" fill="%s"%s/>' % (c("s-d"), tracer(I_CONTOURS, GEO["mi"]), tige, trait) +
         '<path%s d="M%s %s %s %s" fill="none" stroke="%s" stroke-width="%s"/>' % (c("s-b"), nombre(x1), nombre(y1), nombre(x2), nombre(y2), tige, nombre(2.4 + epaissir)) +
         '<circle%s cx="%s" cy="%s" r="%s" fill="%s"/>' % (c("s-p"), nombre(px), nombre(py), nombre(pr + epaissir / 2), point))
    if (tx, ty, k) != (0, 0, 1):
        s = '<g transform="translate(%s %s) scale(%s)">%s</g>' % (nombre(tx), nombre(ty), nombre(k), s)
    return s

def bague(couleur):
    return ('<circle cx="32" cy="32" r="29.2" fill="none" stroke="%s" stroke-width=".9"/>' % couleur +
            '<circle cx="32" cy="32" r="26.6" fill="none" stroke="%s" stroke-width=".5" opacity=".7"/>' % couleur)

def signe_bague(tige, point, epaissir=1.0):
    """Le signe dans sa bague, pour les icônes : la bague occupe 80 % du carré, le signe 64 %."""
    k = 0.64
    return ('<g transform="translate(6.4 6.4) scale(.8)">%s</g>' % bague(LAITON) +
            signe(tige, point, epaissir, tx=32 - 32 * k, ty=32 - 32 * k + 0.6, k=k))

# --- Mesures dans Chrome : position de chaque lettre et ligne de base
MESURE = """<!doctype html><meta charset="utf-8"><style>%s body{margin:0}
.b{display:inline-block;width:0;height:0;vertical-align:baseline}</style><body>
<span id="t" style="position:absolute;left:0;top:100px;white-space:pre"></span></body>"""
def mesurer(page, texte, style):
    return page.evaluate("""([texte, style]) => {
      const el = document.querySelector('#t');
      el.setAttribute('style', 'position:absolute;left:0;top:100px;white-space:pre;font-kerning:normal;font-variant-ligatures:none;line-height:1;' + style);
      el.textContent = texte; const b = document.createElement('span'); b.className = 'b'; el.appendChild(b);
      const n = el.firstChild, r = document.createRange(), out = [], ref = el.getBoundingClientRect();
      for (let i = 0; i < texte.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); out.push([q.left - ref.left, q.right - ref.left]); }
      return { x: out, base: b.getBoundingClientRect().top - ref.top };
    }""", [texte, style])

def mot_geo(page, texte, police="serif", approche=0.0, points_or=True):
    """Le mot en unités de police, ligne de base à 0 (y vers le bas) : tracé, points des i, bornes de l'encre."""
    style = "font-family:IS;font-size:1000px;letter-spacing:%sem;%s" % (approche, "font-style:italic;" if police == "serif-i" else "")
    m = mesurer(page, texte, style)
    d, points, bx = [], [], [1e9, 1e9, -1e9, -1e9]
    for ch, (x, _) in zip(texte, m["x"]):
        if ch == " ": continue
        x = round(x)
        cont, pt = lettre(ch, police, sans_point=points_or)
        mat = (1, 0, 0, -1, x, 0)
        d.append(tracer(cont, mat))
        b = bornes(cont, mat)
        if b: bx = [min(bx[0], b[0]), min(bx[1], b[1]), max(bx[2], b[2]), max(bx[3], b[3])]
        if pt:
            cx, cy, r = x + pt[0], -pt[1], pt[2] * 1.12
            points.append((cx, cy, r))
            bx = [min(bx[0], cx - r), min(bx[1], cy - r), max(bx[2], cx + r), max(bx[3], cy + r)]
    return {"d": "".join(d), "points": points, "bornes": bx}

def mot_svg(mot, couleur, point, x, base, echelle, classes=False):
    """Le mot posé en (x, base) à l'échelle donnée (unités de police vers unités du dessin)."""
    cp = ' class="mot-point"' if classes else ""
    s = '<path d="%s" fill="%s"/>' % (mot["d"], couleur)
    s += "".join('<circle%s cx="%s" cy="%s" r="%s" fill="%s"/>' % (cp, nombre(cx), nombre(cy), nombre(r), point) for cx, cy, r in mot["points"])
    e = ("%.6f" % echelle).rstrip("0").rstrip(".")
    return '<g transform="matrix(%s 0 0 %s %s %s)">%s</g>' % (e, e, nombre(x), nombre(base), s)

def ecrire(nom, contenu):
    with open(os.path.join(SORTIE, nom), "w", encoding="utf-8") as f: f.write(contenu)
    print("  " + nom)

def svg(w, h, corps, defs="", label="Hiranali"):
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %s %s" role="img" aria-label="%s">' % (nombre(w), nombre(h), label) +
            ("<defs>%s</defs>" % defs if defs else "") + corps + "</svg>\n")

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--font-render-hinting=none"])
    page = nav.new_page(viewport={"width": 1600, "height": 900})
    page.set_content(MESURE % FACES)
    CHARGER = "Promise.all([document.fonts.load('400 53px IS'), document.fonts.load('italic 400 27px IS'), document.fonts.load('400 20px ISans'), document.fonts.load('600 20px ISans')]).then(r => r.map(x => x.length))"
    assert page.evaluate(CHARGER) == [1, 1, 1, 1], "polices non chargées"
    NOM = "Hiranali"; SLOGAN = "Juste des adultes qui parlent d’affaires."
    MOT = mot_geo(page, NOM, approche=0.012)
    SLO = mot_geo(page, SLOGAN, police="serif-i", points_or=False)
    s = ECHELLE_MOT
    # L'écart entre l'encre du signe et celle du mot : celui de la planche validée (17 après le carré, plus l'approche du H).
    lsb_h = MOT["bornes"][0]
    ECART = (64 - DROITE_ORIGINE) + 17 + lsb_h * s
    x_mot = ENCRE_SIGNE[2] + ECART - lsb_h * s           # origine du mot dans le logo
    L_MOT = (MOT["bornes"][2] - MOT["bornes"][0]) * s
    W_LOGO = math.ceil(ENCRE_SIGNE[2] + ECART + L_MOT + 2)
    print("Signe centré de %+.2f ; écart signe-mot %.2f (soit %.2f après le carré) ; mot %.1f de long" % (DX, ECART, ECART - (64 - ENCRE_SIGNE[2]), L_MOT))

    # --- SVG
    print("SVG :")
    s_slo = HAUT / CAP * 0.5                              # le slogan : corps égal à la moitié de celui du mot
    for theme, tige, mot_c, sous, clair in [("sombre", IVOIRE, IVOIRE, GRIS_NUIT, False), ("clair", ENCRE, ENCRE, GRIS_JOUR, True)]:
        defs = degrade_point("pt", clair)
        ecrire("hiranali-signe-%s.svg" % theme, svg(64, 64, signe(tige, "url(#pt)"), defs))
        logo = signe(tige, "url(#pt)") + mot_svg(MOT, mot_c, "url(#pt)", x_mot, BASE, s)
        ecrire("hiranali-logo-%s.svg" % theme, svg(W_LOGO, 64, logo, defs))
        x_slo = ENCRE_SIGNE[2] + ECART - SLO["bornes"][0] * s_slo
        W_SLO = math.ceil(max(W_LOGO, x_slo + SLO["bornes"][2] * s_slo + 2))
        base_slo = BASE + 0.78 * 1000 * ECHELLE_MOT     # même rythme que l'ancien logo : 0,78 corps entre les deux lignes de base
        H_SLO = math.ceil(base_slo + SLO["bornes"][3] * s_slo + 3)
        ecrire("hiranali-logo-slogan-%s.svg" % theme,
               svg(W_SLO, H_SLO, logo + mot_svg(SLO, sous, sous, x_slo, base_slo, s_slo), defs, "Hiranali. Juste des adultes qui parlent d’affaires."))

    # L'icône d'onglet : sans bague, le signe épaissi et agrandi sur la tuile de nuit.
    def tuile(rx=15):
        return ('<linearGradient id="fd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient>' % (ARDOISE, NUIT),
                '<rect width="64" height="64" rx="%s" fill="url(#fd)"/><rect x=".5" y=".5" width="63" height="63" rx="%s" fill="none" stroke="%s" stroke-opacity=".28"/>' % (rx, rx - .5, LAITON))
    k_ong = 1.08
    d_t, c_t = tuile()
    icone = svg(64, 64, c_t + signe(IVOIRE, "url(#pt)", 2.2, tx=32 - 32 * k_ong, ty=32 - 32 * k_ong + 0.4, k=k_ong), degrade_point("pt") + d_t)
    ecrire("hiranali-icone.svg", icone)

    # --- Rendus PNG
    def rendre_png(nom, largeur, hauteur, corps, transparent=False, echelle=1, jpeg=False):
        pg = nav.new_page(viewport={"width": largeur, "height": hauteur}, device_scale_factor=echelle)
        pg.set_content('<!doctype html><meta charset="utf-8"><style>%s html,body{margin:0;width:%dpx;height:%dpx;overflow:hidden;%s}</style>%s'
                       % (FACES, largeur, hauteur, "background:transparent" if transparent else "", corps))
        pg.evaluate(CHARGER); pg.evaluate("document.fonts.ready"); pg.wait_for_timeout(250)
        if jpeg: pg.screenshot(path=os.path.join(SORTIE, nom), type="jpeg", quality=88)
        else: pg.screenshot(path=os.path.join(SORTIE, nom), omit_background=transparent)
        pg.close(); print("  " + nom)

    def icone_png(S):
        k = S / 64
        return ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 64 64"><defs>' % (S, S) + degrade_point("pt") +
                '<radialGradient id="fd" cx=".36" cy=".24" r=".95"><stop offset="0" stop-color="#1C2A45"/><stop offset=".6" stop-color="%s"/><stop offset="1" stop-color="#070B13"/></radialGradient>' % NUIT +
                '<radialGradient id="lu" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="%s" stop-opacity=".14"/><stop offset="1" stop-color="%s" stop-opacity="0"/></radialGradient></defs>' % (LAITON, LAITON) +
                '<rect width="64" height="64" fill="url(#fd)"/><circle cx="32" cy="32" r="22" fill="url(#lu)"/>' +
                signe_bague(IVOIRE, "url(#pt)") + "</svg>")
    print("PNG :")
    for S in (512, 192, 180):
        rendre_png("icone-%d.png" % S, S, S, icone_png(S))
    # Le badge des notifications : silhouette blanche sur fond transparent (Android n'en garde que la forme).
    k_b = 1.36
    badge = ('<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 64 64">' +
             signe("#FFFFFF", "#FFFFFF", 2.6, tx=32 - 32 * k_b, ty=32 - 32 * k_b + 0.3, k=k_b) + "</svg>")
    rendre_png("badge-72.png", 72, 72, badge, transparent=True)

    # Aperçu de lien : le registre, la rosace, le signe au centre ; le slogan en grand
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
    def mot_html(hauteur_cap, couleur, clair=False):
        """Le mot-signe en SVG, dimensionné par sa hauteur de capitale (px)."""
        e = hauteur_cap / CAP; b = MOT["bornes"]
        w, h = (b[2] - b[0]) * e, (b[3] - b[1]) * e
        return ('<svg width="%s" height="%s" viewBox="0 0 %s %s" style="display:block;overflow:visible"><defs>%s</defs>%s</svg>'
                % (nombre(w), nombre(h), nombre(w), nombre(h), degrade_point("pm", clair), mot_svg(MOT, couleur, "url(#pm)", -b[0] * e, -b[1] * e, e)))
    cx, cy = 968, 318
    couronnes = [(300, 13, 52, 5, .32), (252, 17, 40, 5, .38), (207, 11, 32, 6, .46), (168, 15, 26, 5, .54), (130, 9, 20, 6, .62)]
    apercu = ('<div style="position:relative;width:1200px;height:630px;overflow:hidden;background:'
              'radial-gradient(60%% 70%% at 80%% 48%%, rgba(217,184,110,.13), transparent 70%%),'
              'radial-gradient(55%% 60%% at -6%% 10%%, rgba(147,177,236,.10), transparent 70%%),'
              'linear-gradient(160deg, #121C2F, %s 62%%, #070B13)">' % NUIT +
              '<svg style="position:absolute;left:0;top:0" width="1200" height="630" viewBox="0 0 1200 630"><defs>' + degrade_point("pt") + '</defs>' +
              rosace(cx, cy, couronnes, LAITON, 1.05) +
              '<circle cx="%d" cy="%d" r="92" fill="%s" fill-opacity=".72"/><circle cx="%d" cy="%d" r="92" fill="none" stroke="%s" stroke-opacity=".5"/>' % (cx, cy, NUIT, cx, cy, LAITON) +
              signe(IVOIRE, "url(#pt)", tx=cx - 32 * 2.0, ty=cy - 32 * 2.0, k=2.0) + '</svg>' +
              '<div style="position:absolute;left:86px;top:86px">%s</div>' % mot_html(29, IVOIRE) +
              '<div style="position:absolute;left:82px;top:210px;font:400 82px/1.03 IS;color:%s;letter-spacing:-.012em;white-space:nowrap">Juste des adultes<br>qui parlent d’affaires.</div>' % IVOIRE +
              '<div style="position:absolute;left:86px;top:430px;font:450 26px/1.45 ISans;color:%s;white-space:nowrap">L’espace des apporteurs d’affaires indépendants.<br>Trouver, appeler, transmettre, encaisser.</div>' % GRIS_NUIT +
              '</div>')
    rendre_png("apercu.png", 1200, 630, apercu)
    rendre_png("apercu.jpg", 1200, 630, apercu, jpeg=True)

    # Logo avec signature, encre sur fond transparent (documents, courriels)
    with open(os.path.join(SORTIE, "hiranali-logo-slogan-clair.svg"), encoding="utf-8") as f: logo_clair = f.read()
    vbw, vbh = [float(v) for v in re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', logo_clair).groups()]
    lp, hp = round(vbw * 2.6) + 100, round(vbh * 2.6) + 70     # la toile suit le logo, avec une marge
    rendre_png("Hiranali-logo-slogan.png", lp, hp, '<div style="width:%dpx;height:%dpx;display:grid;place-items:center">' % (lp, hp) +
               logo_clair.replace('<svg ', '<svg width="%d" height="%d" ' % (round(vbw * 2.6), round(vbh * 2.6)), 1) + '</div>', transparent=True)

    # Planche de marque
    with open(os.path.join(SORTIE, "hiranali-logo-clair.svg"), encoding="utf-8") as f: logo_clair_seul = f.read()
    with open(os.path.join(SORTIE, "hiranali-logo-slogan-sombre.svg"), encoding="utf-8") as f: slogan_sombre = f.read()
    def taille(svg_txt, h):
        w, hh = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', svg_txt).groups()
        return svg_txt.replace("<svg ", '<svg width="%d" height="%d" ' % (round(float(w) * h / float(hh)), h), 1)
    tuile_css = 'position:relative;overflow:hidden;display:grid;place-items:center;height:500px'
    nuit_fond = 'background:radial-gradient(70% 70% at 70% 30%, rgba(217,184,110,.12), transparent 70%),linear-gradient(160deg,#131E32,' + NUIT + ' 70%)'
    grand_signe = ('<svg width="420" height="420" viewBox="0 0 420 420"><defs>' + degrade_point("pg") + '</defs>' +
                   rosace(210, 210, [(200, 9, 40, 5, .26), (166, 11, 32, 5, .36), (134, 8, 26, 6, .46)], LAITON, 1) +
                   signe(IVOIRE, "url(#pg)", tx=210 - 32 * 3.3, ty=210 - 32 * 3.3, k=3.3) + '</svg>')
    signe_laiton = '<svg width="300" height="300" viewBox="0 0 64 64">' + signe(NUIT, NUIT) + '</svg>'
    def petite(t):
        return icone.replace('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"', '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 64 64"' % (t, t), 1)
    icones = "".join('<div style="display:grid;justify-items:center;gap:12px"><div style="width:%dpx;height:%dpx;border-radius:%dpx;overflow:hidden;box-shadow:0 10px 24px -12px rgba(16,24,39,.45)">%s</div>'
                     '<span style="font:500 13px ISans;color:%s">%d px</span></div>' % (t, t, round(t * .225), icone_png(t) if t >= 64 else petite(t), GRIS_JOUR, t)
                     for t in (152, 96, 64, 32, 16))
    couleurs = [("Nuit", NUIT, IVOIRE), ("Ardoise", ARDOISE, IVOIRE), ("Ivoire", IVOIRE, ENCRE), ("Laiton", LAITON, ENCRE), ("Laiton clair", LAITON_CLAIR, ENCRE), ("Laiton jour", LAITON_JOUR, IVOIRE), ("Papier", PAPIER, ENCRE)]
    nuancier = "".join('<div style="background:%s;padding:18px 18px 16px;display:flex;flex-direction:column;justify-content:flex-end;font:600 15px/1.35 ISans;color:%s">%s<span style="font-weight:450;opacity:.8">%s</span></div>' % (c, t, n, c) for n, c, t in couleurs)
    planche = ('<div style="width:1500px;height:1366px;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:500px 500px 216px 150px;background:%s">' % PAPIER +
               '<div style="%s;background:%s">%s</div>' % (tuile_css, PAPIER, taille(logo_clair_seul, 112)) +
               '<div style="%s;%s">%s</div>' % (tuile_css, nuit_fond, grand_signe) +
               '<div style="%s;%s">%s</div>' % (tuile_css, nuit_fond, taille(slogan_sombre, 150)) +
               '<div style="%s;background:linear-gradient(170deg,#F4E3B2,#DDBC72 48%%,#BB9447)">%s</div>' % (tuile_css, signe_laiton) +
               '<div style="grid-column:1/-1;display:flex;align-items:flex-end;gap:44px;padding:0 64px 22px;background:#FBFAF6">%s' % icones +
               '<div style="margin-left:auto;align-self:center;text-align:right;font:400 34px/1.1 IS;color:%s">Instrument Serif<div style="font:500 17px/1.6 ISans;color:%s">et Instrument Sans, SIL Open Font License</div></div></div>' % (ENCRE, GRIS_JOUR) +
               '<div style="grid-column:1/-1;display:grid;grid-template-columns:repeat(7,1fr)">%s</div></div>' % nuancier)
    rendre_png("Hiranali-planche.png", 1500, 1366, planche)
    nav.close()

# --- Ce que index.html reprend : le signe (pièces nommées pour l'animation), le mot (unités de police), le favicon.
b = MOT["bornes"]
W_MOT = (b[2] - b[0]) * ECHELLE_MOT
pour_index = {
    "signe": signe("currentColor", "#E3B341", classes=True),
    "mot_largeur": nombre(W_MOT),
    "mot": mot_svg(MOT, "currentColor", "#E3B341", -b[0] * ECHELLE_MOT, BASE, ECHELLE_MOT, classes=True),
    "ecart_apres_carre": nombre(ECART - (64 - ENCRE_SIGNE[2])),
    "favicon": "data:image/svg+xml," + urllib.parse.quote(icone.strip(), safe=" /:=,;()'"),
}
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "pour-index.json"), "w", encoding="utf-8") as f:
    json.dump(pour_index, f, ensure_ascii=False, indent=1)
print("pour-index.json : signe %d, mot %d, favicon %d caractères" % (len(pour_index["signe"]), len(pour_index["mot"]), len(pour_index["favicon"])))
