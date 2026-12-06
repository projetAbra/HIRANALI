"""Captures de l'interface (démo) pour le film du Registre.

Trois sortes de plans :
  - page : le contenu pleine page sans barres fixes, et les barres à part (comme avant) ;
  - vue : l'écran tel quel ;
  - suite : une suite d'images de l'écran, pour ce qui bouge vraiment dans la plateforme.
    Le radar est filmé horloge en main (l'horloge du navigateur avance de 1/30 s entre deux images) ;
    les animations CSS (sceau, jetons du chemin, bilan) sont arrêtées puis avancées image par image.
"""
import json, os, pathlib, re, sys
from datetime import datetime, timezone

ICI = pathlib.Path(__file__).parent
ECR = ICI / "ecrans"
ECR.mkdir(exist_ok=True)
# La page filmée : la version du film, monogramme compris (outils/video/app_du_film.py), et ses aides de démo.
APP = pathlib.Path(os.environ.get("FILM_APP", "/tmp/film-app"))
sys.argv = ["captures", str(APP / "index.html"), "/tmp/captures"]
src = (APP / "tests" / "interface_demo.py").read_text(encoding="utf-8")
ns = {}
exec(compile(src[:src.index("def parcours_apporteur(page, suffixe):")] + src[src.index("def cle_luhn(base):"):src.index("def parcours_recherche(page, suffixe):")], "demo", "exec"), ns)
from playwright.sync_api import sync_playwright, expect

CACHE_CSS = "header.barre, nav.onglets, .pied-collant, #toasts, .toast, .xp-vol { visibility: hidden !important; }"
# Au tournage : pas de bandeau de démo, pas de carte vidéo, et les défilements demandés par la page sont immédiats
# (un défilement doux filmé image par image irait à une autre vitesse que dans la vraie vie).
INIT = """
(() => {
  const s = document.createElement('style');
  s.textContent = '.bandeau-demo{display:none!important} .z-video,.carte-video{display:none!important} .recherche-radar,.recherche-zone{scroll-margin-top:72px!important}';
  document.documentElement.appendChild(s);
  const o = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (a) { if (a && typeof a === 'object') a = Object.assign({}, a, { behavior: 'auto' }); return o.call(this, a); };
  try { localStorage.setItem('hiranali-video-vue', '1'); localStorage.setItem('hiranali-ouverture', '1'); } catch (e) {}
})();
"""
FPS = 30


def role(page, libelle):
    page.goto(ns["URL"])   # recharge la page : retour au choix du rôle
    page.get_by_role("button", name=libelle).click()
    page.add_style_tag(content='.bandeau-demo{display:none!important} .z-video,.carte-video{display:none!important} '
                       '.accueil.avec-video{grid-template-areas:"salut" "heros" "racc" "defis" "rappels" "gains" "succes" "missions" "guide"!important}')
    page.wait_for_timeout(500)


def boite(page, loc):
    bb = loc.bounding_box()
    sy = page.evaluate("window.scrollY")
    return [round(bb["x"], 1), round(bb["y"] + sy, 1), round(bb["width"], 1), round(bb["height"], 1)]


def barres(page, infos):
    hb = page.locator("header.barre").bounding_box()
    nb = page.locator("nav.onglets").bounding_box()
    infos["barre"] = [0, round(hb["y"], 1), 390, round(hb["height"], 1)]
    infos["onglets"] = [0, round(nb["y"], 1), 390, round(nb["height"], 1)] if nb else None
    pc = page.locator(".pied-collant")
    infos["collant"] = None
    if pc.count():
        bc = pc.first.bounding_box()
        if bc: infos["collant"] = [0, round(bc["y"] - 4, 1), 390, round(bc["height"] + 8, 1)]


def boites(page, cibles, nom):
    out = {}
    for k, loc in (cibles or {}).items():
        try:
            out[k] = boite(page, loc)
        except Exception as e:
            print("  boîte manquante", nom, k, str(e)[:120])
    return out


def capturer(page, nom, cibles=None, attendre=900, haut=True):
    page.wait_for_timeout(attendre)
    if haut:
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(150)
    infos = {"mode": "page", "boites": boites(page, cibles, nom), "defile": page.evaluate("window.scrollY")}
    barres(page, infos)
    page.screenshot(path=str(ECR / f"{nom}-vue.jpg"), type="jpeg", quality=92)
    style = page.add_style_tag(content=CACHE_CSS)
    page.wait_for_timeout(120)
    infos["hauteur"] = page.evaluate("document.documentElement.scrollHeight")
    page.screenshot(path=str(ECR / f"{nom}-contenu.jpg"), type="jpeg", quality=92, full_page=True)
    style.evaluate("s => s.remove()")
    (ECR / f"{nom}.json").write_text(json.dumps(infos, ensure_ascii=False), encoding="utf-8")
    print("capturé", nom, "hauteur", infos["hauteur"], list(infos["boites"]))


def debut_suite(page, nom, cibles=None):
    d = ECR / nom
    d.mkdir(exist_ok=True)
    for f in d.glob("*.jpg"): f.unlink()
    infos = {"mode": "suite", "fps": FPS, "boites": boites(page, cibles, nom), "defile": page.evaluate("window.scrollY")}
    barres(page, infos)
    return d, infos


def fin_suite(nom, infos, n, extra=None):
    infos["images"] = n
    if extra: infos.update(extra)
    (ECR / f"{nom}.json").write_text(json.dumps(infos, ensure_ascii=False), encoding="utf-8")
    print("suite", nom, n, "images", list(infos["boites"]))


DORE = """() => { const c = document.querySelector('.radar-points'); if (!c || !c.width) return 0;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let k = 0; k < d.length; k += 16) if (d[k] > 225 && d[k + 1] > 185 && d[k + 2] < 175 && d[k + 3] > 200) n++;
  return n; }"""


def suite_horloge(page, nom, n, cibles=None, avant=None):
    """Filme n images en avançant l'horloge du navigateur de 1/30 s entre chacune."""
    d, infos = debut_suite(page, nom, cibles)
    pings, dore = [], 0
    for i in range(n):
        if i == 0 and avant: avant()
        page.clock.run_for(round(1000 / FPS))
        page.wait_for_timeout(12)
        if nom.startswith("radar"):
            x = page.evaluate(DORE)
            if x > dore + 12: pings.append(i)
            dore = max(dore, x)
        page.screenshot(path=str(d / f"{i:03d}.jpg"), type="jpeg", quality=90)
    fin_suite(nom, infos, n, {"pings": pings})


ARRET = """() => { const l = document.getAnimations(); l.forEach(a => { a.pause(); a._t0 = Number(a.currentTime) || 0; }); window.__anims = l; return l.length; }"""
AVANCE = """(ms) => { (window.__anims || []).forEach(a => { try { a.currentTime = a._t0 + ms; } catch (e) {} }); }"""


def suite_animations(page, nom, n, cibles=None):
    """Arrête toutes les animations en cours, puis les avance de 1/30 s par image."""
    k = page.evaluate(ARRET)
    d, infos = debut_suite(page, nom, cibles)
    for i in range(n):
        page.evaluate(AVANCE, i * 1000 / FPS)
        page.wait_for_timeout(16)
        page.screenshot(path=str(d / f"{i:03d}.jpg"), type="jpeg", quality=90)
    page.evaluate("() => (window.__anims || []).forEach(a => { try { a.play(); } catch (e) {} })")
    fin_suite(nom, infos, n, {"animations": k})


with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--lang=fr-FR"],
                            env={"LANG": "fr_FR.UTF-8", "LANGUAGE": "fr_FR:fr", "LC_ALL": "fr_FR.UTF-8", "HOME": "/root", "PATH": "/usr/bin:/bin"})
    ctx = nav.new_context(locale="fr-FR", timezone_id="Europe/Paris", viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    ctx.add_init_script(INIT)
    # Vendredi 4 décembre 2026, 16 h 31 à Paris : une fin d'après-midi de prospection.
    ctx.clock.install(time=datetime(2026, 12, 4, 15, 31, tzinfo=timezone.utc))
    ctx.set_default_timeout(15000)
    ns["brancher_annuaire"](ctx)
    page = ctx.new_page()

    role(page, "Apporteur d’affaires")
    expect(page.get_by_role("heading", name="À rappeler aujourd’hui")).to_be_visible()
    capturer(page, "accueil", {"heros": page.locator(".heros").first, "jauge": page.locator(".heros .jauge").first,
                               "appeler": page.get_by_role("link", name=re.compile("Session d’appels")), "gains": page.locator(".z-gains")}, 1800)

    # Trouver : le formulaire, puis le radar filmé horloge en main.
    page.locator(".onglets").get_by_text("Recherche").click()
    page.get_by_role("textbox", name="Ville").fill("Cae")
    page.get_by_role("button", name=re.compile("^Caen")).click()
    page.get_by_text("Inclure les enseignes et les entreprises à plusieurs établissements").click()
    capturer(page, "recherche-form", {"ville": page.get_by_role("textbox", name="Ville"), "km10": page.get_by_role("button", name="10 km"),
                                      "case": page.locator("label.case").first, "lancer": page.get_by_role("button", name="Lancer la recherche")})
    page.get_by_role("button", name="Lancer la recherche").scroll_into_view_if_needed()
    t0 = page.evaluate("Date.now()")
    page.clock.pause_at(datetime.fromtimestamp((t0 + 200) / 1000, tz=timezone.utc))
    page.get_by_role("button", name="Lancer la recherche").click()
    page.wait_for_timeout(200)
    suite_horloge(page, "radar", 210, {"radar": page.locator(".radar"), "tete": page.locator(".radar-tete"), "compte": page.locator(".radar-compte")})
    page.clock.resume()
    expect(page.locator("#bilan-recherche")).to_contain_text("Tout le rayon a été lu.", timeout=30000)
    page.wait_for_timeout(3500)
    capturer(page, "recherche-resultats", {"bilan": page.locator("#bilan-recherche"), "tout": page.get_by_role("button", name=re.compile("^Ajouter les")),
        "l3": page.locator("li", has_text="JEUNE POUSSE TEST"), "radar": page.locator(".radar"),
        "ajouter3": page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("button", name="Ajouter", exact=True)}, 400)
    page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("button", name="Ajouter", exact=True).click()
    page.wait_for_timeout(2600)
    capturer(page, "recherche-ajoutee", {"l3": page.locator("li", has_text="JEUNE POUSSE TEST"),
        "carnet3": page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("link", name="Dans le carnet"),
        "google3": page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("link", name=re.compile("Google"))}, 900)

    # Appeler : la file, puis la session.
    page.goto(ns["URL"] + "#/session")
    expect(page.get_by_role("button", name="Commencer la session")).to_be_visible()
    capturer(page, "session-file", {"file": page.locator(".file-carte"), "nombre": page.locator(".file-nombre"),
                                    "commencer": page.get_by_role("button", name="Commencer la session")}, 1000)
    page.get_by_role("button", name="Commencer la session").click()
    expect(page.locator(".session-barre")).to_be_visible()
    page.wait_for_timeout(1200)
    # Le chronomètre de session : une image par seconde, puis l'appel lancé.
    t1 = page.evaluate("Date.now()")
    page.clock.pause_at(datetime.fromtimestamp((t1 + 100) / 1000, tz=timezone.utc))
    page.evaluate("() => window.addEventListener('click', e => { if (e.target.closest && e.target.closest('a[href^=\"tel:\"]')) e.preventDefault(); }, true)")
    d, infos = debut_suite(page, "session-appel", {"barre": page.locator(".session-barre"), "chrono": page.locator(".session-chrono"),
        "etat": page.locator(".session-etat"), "tel": page.locator("a.btn-accent[href^='tel:']"),
        "pasrep": page.get_by_role("button", name="Pas de réponse"), "issue": page.get_by_role("button", name="Noter l’issue", exact=True)})
    infos["fps"] = 2
    for i in range(12):
        if i == 4: page.locator("a.btn-accent[href^='tel:']").click()
        page.clock.run_for(500)
        page.wait_for_timeout(30)
        page.screenshot(path=str(d / f"{i:03d}.jpg"), type="jpeg", quality=90)
    fin_suite("session-appel", infos, 12)
    page.clock.resume()
    page.clock.fast_forward("01:48")
    page.get_by_role("button", name="Pas de réponse").click()
    expect(page.get_by_role("heading", name="Boulangerie Martin", level=1)).to_be_visible()
    page.wait_for_timeout(2400)
    capturer(page, "session-appel-2", {"barre": page.locator(".session-barre"), "titre": page.get_by_role("heading", name="Boulangerie Martin", level=1)}, 300)

    # Quelques issues de plus, pour un bilan qui ressemble à une vraie session.
    def issue(nom_btn, *suite):
        page.clock.fast_forward("04:50")
        page.get_by_role("button", name="Noter l’issue", exact=True).click()
        page.get_by_role("button", name=re.compile("^" + nom_btn)).click()
        for s in suite: s()
        page.wait_for_timeout(1300)
    issue("À rappeler", lambda: page.get_by_role("button", name="Demain 9 h").click(), lambda: page.get_by_role("button", name="Enregistrer").click())
    page.clock.fast_forward("03:10"); page.get_by_role("button", name="Pas de réponse").click(); page.wait_for_timeout(1300)
    issue("Pas intéressé")
    page.clock.fast_forward("02:40"); page.get_by_role("button", name="Pas de réponse").click(); page.wait_for_timeout(1300)
    page.clock.fast_forward("06:20")
    expect(page.get_by_role("heading", name="La Marée", level=1)).to_be_visible()
    page.get_by_role("button", name="Noter l’issue", exact=True).click()
    page.get_by_role("button", name=re.compile("^Intéressé")).click()

    # Transmettre : le formulaire prérempli depuis la fiche, puis le sceau filmé image par image.
    expect(page.get_by_role("heading", name="Transmettre un lead", level=1)).to_be_visible()
    page.get_by_role("button", name="Demain matin", exact=True).click()
    if page.get_by_role("tab", name="Non", exact=True).count(): page.get_by_role("tab", name="Non", exact=True).click()
    page.get_by_label("Le besoin").fill("Contrat d’électricité qui se termine en mars, veut comparer avant de renouveler.")
    page.locator('label.case input[type="checkbox"]').check()
    capturer(page, "transmettre", {"titre": page.get_by_role("heading", name="Transmettre un lead", level=1), "societe": page.get_by_label("Entreprise", exact=True),
        "creneaux": page.get_by_role("button", name="Demain matin", exact=True), "accord": page.locator("label.case").last,
        "bouton": page.get_by_role("button", name="Transmettre le lead")}, 700)
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_role("heading", name="Lead transmis")).to_be_visible()
    page.wait_for_timeout(60)
    suite_animations(page, "transmis", 66, {"sceau": page.locator("dialog .sceau"), "titre": page.get_by_role("heading", name="Lead transmis"),
                                            "reprendre": page.get_by_role("button", name="Reprendre la session")})
    page.wait_for_timeout(600)
    page.get_by_role("button", name="Reprendre la session").click()
    expect(page.locator(".session-barre")).to_be_visible()
    page.wait_for_timeout(1200)
    page.locator(".session-barre").get_by_role("link", name="Terminer").click()
    expect(page.get_by_role("heading", name=re.compile("scellée$"))).to_be_visible()
    page.wait_for_timeout(40)
    suite_animations(page, "session-bilan", 60, {"sceau": page.locator(".bilan-sceau .sceau"), "titre": page.get_by_role("heading", name=re.compile("scellée$")),
                                                 "chiffres": page.locator(".bilan-chiffres")})
    page.wait_for_timeout(500)
    capturer(page, "session-bilan-page", {"chiffres": page.locator(".bilan-chiffres"), "fil": page.get_by_role("heading", name="Le fil de la session")}, 300)

    # Encaisser : le chemin de l'argent, ses jetons filmés image par image.
    page.locator(".onglets").get_by_text("Mes leads").click()
    expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()
    page.wait_for_timeout(90)
    suite_animations(page, "chemin", 60, {"chemin": page.locator(".chemin"), "projection": page.locator(".chemin-projection"),
                                          "paye": page.locator(".etape-paye"), "transmis": page.locator(".etape-recu")})
    page.wait_for_timeout(500)
    capturer(page, "mes-leads", {"chemin": page.locator(".chemin"), "projection": page.locator(".chemin-projection"),
        "arecevoir": page.get_by_text("Commissions à recevoir").first, "ligne1": page.locator("a.ligne-lead").first}, 400)

    # Progresser : l'accueil après la session, et la montée de niveau.
    page.locator(".onglets").get_by_text("Accueil").click()
    page.wait_for_timeout(1500)
    sacre = page.locator("dialog.sacre")
    if sacre.count():
        capturer(page, "niveau", {"carte": sacre.locator(".sacre-carte")}, 1700, haut=False)
        sacre.get_by_role("button", name="Continuer").click()
        page.wait_for_timeout(600)
    capturer(page, "accueil-2", {"heros": page.locator(".heros").first, "defis": page.get_by_role("heading", name="Défis du jour"),
                                 "defi1": page.locator(".defi").first, "gains": page.locator(".z-gains"), "route": page.locator(".gains-route")}, 1200)

    # Piloter : la société, puis le client.
    role(page, "La société")
    page.wait_for_timeout(800)
    page.locator(".onglets").get_by_text("Accès").click()
    expect(page.get_by_role("heading", name="Accès et droits", level=1)).to_be_visible()
    capturer(page, "admin-acces", {"matrice": page.get_by_role("heading", name="Qui peut faire quoi")}, 1500)
    role(page, "Un client")
    expect(page.get_by_role("heading", name="Leads reçus", level=1)).to_be_visible()
    page.get_by_role("button", name="Tous").click()
    page.get_by_role("link", name="Pharmacie du Port").click()
    expect(page.get_by_role("heading", name="Où en est ce lead ?")).to_be_visible()
    capturer(page, "client-lead", {"statut": page.get_by_role("heading", name="Où en est ce lead ?"), "rdv": page.get_by_role("button", name="RDV tenu")}, 900)
    nav.close()
print("fini")
