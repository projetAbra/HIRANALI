"""Captures de l'interface (démo) pour le film : contenu pleine page sans barres fixes, barres à part, boîtes des éléments."""
import json, pathlib, re, sys, time
from datetime import datetime, timedelta, timezone

ICI = pathlib.Path(__file__).parent
ECR = ICI / "ecrans"
RACINE = ICI.parents[1]
sys.argv = ["captures", str(RACINE / "index.html"), "/tmp/captures"]
src = (RACINE / "tests" / "interface_demo.py").read_text(encoding="utf-8")
ns = {}
exec(compile(src[:src.index("def parcours_apporteur(page, suffixe):")] + src[src.index("def cle_luhn(base):"):src.index("def parcours_recherche(page, suffixe):")], "demo", "exec"), ns)
from playwright.sync_api import sync_playwright, expect

LENT = {"actif": False}
CACHE_CSS = "header.barre, nav.onglets, .pied-collant, #toasts, .toast, .xp-vol { visibility: hidden !important; }"
INIT = """
(() => { const s = document.createElement('style'); s.textContent = '.bandeau-demo{display:none!important} .z-video,.carte-video{display:none!important}';
  document.documentElement.appendChild(s); })();
"""

def role(page, libelle):
    page.goto(ns["URL"])
    page.get_by_role("button", name=libelle).click()
    # La carte « Hiranali en vidéo » n'existait pas au tournage : on la retire, avec la rangée qu'elle ajoute à la grille de l'accueil.
    page.add_style_tag(content='.bandeau-demo{display:none!important} .z-video,.carte-video{display:none!important} '
                       '.accueil.avec-video{grid-template-areas:"salut" "heros" "racc" "defis" "rappels" "gains" "succes" "missions" "guide"!important}')
    page.wait_for_timeout(500)

def boite(page, loc):
    bb = loc.bounding_box()
    sy = page.evaluate("window.scrollY")
    return [round(bb["x"], 1), round(bb["y"] + sy, 1), round(bb["width"], 1), round(bb["height"], 1)]

def capturer(page, nom, cibles=None, attendre=900):
    page.wait_for_timeout(attendre)
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(150)
    infos = {"boites": {}}
    for k, loc in (cibles or {}).items():
        try:
            infos["boites"][k] = boite(page, loc)
        except Exception as e:
            print("  boîte manquante", nom, k, e)
    page.evaluate("window.scrollTo(0, 0)")
    hb = page.locator("header.barre").bounding_box()
    nb = page.locator("nav.onglets").bounding_box()
    infos["barre"] = [0, round(hb["y"], 1), 390, round(hb["height"], 1)]
    infos["onglets"] = [0, round(nb["y"], 1), 390, round(nb["height"], 1)] if nb else None
    pc = page.locator(".pied-collant")
    infos["collant"] = None
    if pc.count():
        bc = pc.first.bounding_box()
        if bc: infos["collant"] = [0, round(bc["y"] - 4, 1), 390, round(bc["height"] + 8, 1)]
    page.screenshot(path=str(ECR / f"{nom}-vue.jpg"), type="jpeg", quality=92)
    style = page.add_style_tag(content=CACHE_CSS)
    page.wait_for_timeout(120)
    infos["hauteur"] = page.evaluate("document.documentElement.scrollHeight")
    page.screenshot(path=str(ECR / f"{nom}-contenu.jpg"), type="jpeg", quality=92, full_page=True)
    style.evaluate("s => s.remove()")
    (ECR / f"{nom}.json").write_text(json.dumps(infos, ensure_ascii=False), encoding="utf-8")
    print("capturé", nom, "hauteur", infos["hauteur"], list(infos["boites"]))

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = nav.new_context(locale="fr-FR", timezone_id="Europe/Paris", viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    ctx.add_init_script(INIT)
    # Horloge du navigateur fixée au moment du tournage d'origine (vendredi 4 décembre 2026, 16 h 31) :
    # les dates relatives de la démo, les défis et la série restent ceux du film.
    ctx.clock.install(time=datetime(2026, 12, 4, 15, 31, tzinfo=timezone.utc))
    ctx.set_default_timeout(10000)
    ns["brancher_annuaire"](ctx)
    # Annuaire ralenti à la demande, pour saisir la lecture en cours.
    EN_ATTENTE = []
    def lent(route):
        # Pendant la capture de la lecture en cours, les pages au-delà de la 9e restent en attente.
        if LENT["actif"] and "page=" in route.request.url and int(route.request.url.split("page=")[1].split("&")[0]) >= 9:
            EN_ATTENTE.append(route); return
        route.fallback()
    ctx.route("https://recherche-entreprises.api.gouv.fr/near_point**", lent)
    page = ctx.new_page()

    role(page, "Apporteur d'affaires")
    expect(page.get_by_role("heading", name="À rappeler aujourd'hui")).to_be_visible()
    capturer(page, "accueil", {"heros": page.locator(".heros").first, "jauge": page.locator(".heros .jauge").first, "defis": page.get_by_role("heading", name="Défis du jour"), "defi1": page.locator(".defi").first}, 1600)

    page.locator(".onglets").get_by_text("Recherche").click()
    page.get_by_role("textbox", name="Ville").fill("Cae")
    page.get_by_role("button", name=re.compile("^Caen")).click()
    page.get_by_text("Inclure les enseignes et les entreprises à plusieurs établissements").click()
    capturer(page, "recherche-form", {"ville": page.get_by_role("textbox", name="Ville"), "km10": page.get_by_role("button", name="10 km"), "age": page.get_by_label("Entreprise créée depuis"),
                                       "case": page.locator("label.case"), "lancer": page.get_by_role("button", name="Lancer la recherche")})
    LENT["actif"] = True
    page.get_by_role("button", name="Lancer la recherche").click()
    page.wait_for_timeout(2600)
    capturer(page, "recherche-lecture", {"bilan": page.locator("#bilan-recherche"), "jauge": page.locator(".jauge[role=progressbar]"), "arreter": page.get_by_role("button", name="Arrêter la recherche")}, 10)
    LENT["actif"] = False
    for r in EN_ATTENTE: r.fallback()
    expect(page.locator("#bilan-recherche")).to_contain_text("Tout le rayon a été lu.", timeout=30000)
    capturer(page, "recherche-resultats", {"bilan": page.locator("#bilan-recherche"), "tout": page.get_by_role("button", name=re.compile("^Ajouter les")),
        "l1": page.locator("li", has_text="SECONDE POUSSE TEST"), "l2": page.locator("li", has_text="RESEAU RECENT TEST"), "l3": page.locator("li", has_text="JEUNE POUSSE TEST"),
        "ajouter3": page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("button", name="Ajouter", exact=True)}, 1200)
    page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("button", name="Ajouter", exact=True).click()
    page.wait_for_timeout(2600)
    capturer(page, "recherche-ajoutee", {"l3": page.locator("li", has_text="JEUNE POUSSE TEST"),
        "carnet3": page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("link", name="Dans le carnet"),
        "google3": page.locator("li", has_text="JEUNE POUSSE TEST").get_by_role("link", name=re.compile("Google"))}, 900)

    page.locator(".onglets").get_by_text("Carnet").click()
    expect(page.get_by_role("heading", name="Carnet", level=1)).to_be_visible()
    capturer(page, "carnet", {"jeune": page.get_by_text("JEUNE POUSSE TEST", exact=True).first}, 1000)
    page.get_by_role("link", name="Boulangerie Martin").click()
    page.get_by_role("link", name="Guide d'appel").click()
    expect(page.get_by_role("heading", name="Se présenter")).to_be_visible()
    capturer(page, "guide", {"titre": page.get_by_role("heading", name="Se présenter"), "onglets": page.get_by_role("tablist").first,
                             "issue": page.get_by_role("button", name="Noter l'issue de l'appel")}, 900)
    page.get_by_role("tab", name="Objections").click()
    page.get_by_text("Je n'ai pas le temps.").click()
    capturer(page, "guide-objections", {"objection": page.get_by_text("Je n'ai pas le temps.").first}, 700)
    page.get_by_role("button", name="Noter l'issue de l'appel").click()
    expect(page.get_by_role("heading", name="Comment s'est passé l'appel ?")).to_be_visible()
    capturer(page, "guide-issue", {"pasrep": page.get_by_role("button", name=re.compile("Pas de réponse")), "interesse": page.get_by_role("button", name="Intéressé : je transmets")}, 700)
    page.get_by_role("button", name="Fermer", exact=True).click()
    page.wait_for_timeout(300)
    page.locator(".onglets").get_by_text("Carnet").click()
    page.get_by_role("link", name="Cabinet Lefèvre").click()
    page.get_by_role("link", name="Guide d'appel").click()
    expect(page.get_by_role("heading", name="Se présenter")).to_be_visible()
    capturer(page, "guide-2", {"titre": page.get_by_role("heading", name="Se présenter")}, 900)
    page.get_by_role("button", name="Noter l'issue de l'appel").click()
    expect(page.get_by_role("heading", name="Comment s'est passé l'appel ?")).to_be_visible()

    page.get_by_role("button", name="Fermer", exact=True).click()
    page.wait_for_timeout(300)
    page.goto(ns["URL"] + "#/transmettre")
    expect(page.get_by_role("heading", name="Transmettre un lead", level=1)).to_be_visible()
    page.get_by_label("SIREN ou SIRET").fill(ns["SIRET_JEUNE"])
    expect(page.get_by_text("Vérifié : JEUNE POUSSE TEST, active")).to_be_visible()
    page.get_by_label("Contact", exact=True).fill("Chloé Martin")
    page.get_by_label("Téléphone", exact=True).fill("02 31 45 67 89")
    # Plus de date de rendez-vous : le moment du rappel, et la réponse sur l'engagement
    page.get_by_role("button", name="Demain matin", exact=True).click()
    page.get_by_role("tab", name="Non", exact=True).click()
    page.get_by_label("Le besoin").fill("Deux lignes fixes et la fibre pour l'ouverture de l'atelier.")
    page.locator('label.case input[type="checkbox"]').check()
    capturer(page, "transmettre", {"siren": page.get_by_label("SIREN ou SIRET"), "verifie": page.get_by_text("Vérifié : JEUNE POUSSE TEST, active"),
        "bouton": page.get_by_role("button", name="Transmettre le lead")}, 700)
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_role("heading", name="Lead transmis")).to_be_visible()
    capturer(page, "transmis", {"titre": page.get_by_role("heading", name="Lead transmis"), "xp": page.locator(".xp-gain")}, 1400)
    page.get_by_role("button", name="Voir mes leads").click()
    expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()
    capturer(page, "mes-leads", {"titre": page.get_by_role("heading", name="Mes leads", level=1), "arecevoir": page.get_by_text("Commissions à recevoir").first,
        "payees": page.get_by_text("Commissions payées").first, "statut1": page.get_by_text("Reçu, en vérification").first,
        "ligne1": page.locator("a", has_text="JEUNE POUSSE").first}, 1500)
    page.goto(ns["URL"] + "#/progression")
    expect(page.get_by_role("heading", name="Progression", level=1)).to_be_visible()
    sacre = page.locator("dialog.sacre")
    expect(sacre.get_by_text("Niveau 6 atteint")).to_be_visible()
    capturer(page, "niveau", {"carte": sacre.locator(".sacre-carte")}, 1700)
    sacre.get_by_role("button", name="Continuer").click()
    capturer(page, "progression", {"niveaux": page.locator(".niveaux"), "medailles": page.locator(".medailles-grille")}, 1600)

    role(page, "La société")
    page.wait_for_timeout(800)
    capturer(page, "admin-accueil", {}, 1500)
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
