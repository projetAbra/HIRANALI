import re
import json
"""Parcours complet de l'interface en mode démonstration, sur mobile et sur ordinateur.

Lancer : python3 tests/interface_demo.py [chemin/vers/index.html] [dossier_captures]
Échoue si la page lève une erreur JavaScript ou si une étape du parcours ne s'affiche pas.
"""
import sys
import pathlib
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright, expect

PAGE = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "index.html").resolve()
CAPTURES = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/captures")
CAPTURES.mkdir(parents=True, exist_ok=True)
URL = PAGE.as_uri()

erreurs = []


def surveiller(page):
    page.on("pageerror", lambda e: erreurs.append(f"pageerror: {e}"))
    page.on("console", lambda m: erreurs.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)


def capture(page, nom):
    page.wait_for_timeout(350)
    page.screenshot(path=str(CAPTURES / f"{nom}.png"), full_page=True)


def choisir_role(page, libelle):
    page.goto(URL)
    page.get_by_role("button", name=libelle).click()
    expect(page.locator(".bandeau-demo")).to_be_visible()


def parcours_apporteur(page, suffixe):
    choisir_role(page, "Apporteur d'affaires")
    expect(page.get_by_role("heading", name="À rappeler aujourd'hui")).to_be_visible()
    capture(page, f"01-accueil-{suffixe}")

    page.locator(".onglets").get_by_text("Carnet").click()
    expect(page.get_by_role("heading", name="Carnet", level=1)).to_be_visible()
    capture(page, f"02-carnet-{suffixe}")

    page.get_by_role("link", name="Boulangerie Martin").click()
    expect(page.get_by_role("heading", name="Boulangerie Martin", level=1)).to_be_visible()
    capture(page, f"03-fiche-{suffixe}")

    page.get_by_role("link", name="Guide d'appel").click()
    expect(page.get_by_role("heading", name="Se présenter")).to_be_visible()
    capture(page, f"04-appel-trame-{suffixe}")
    page.get_by_text("Selon sa réponse").first.wait_for()
    page.get_by_text("Pas le temps", exact=True).click()
    expect(page.get_by_text("Je vous rappelle plutôt en fin de journée")).to_be_visible()
    for _ in range(5):
        page.get_by_role("button", name="Suivant").click()
    page.get_by_role("button", name="Aux questions").click()
    page.get_by_role("button", name="Forfaits personnels").click()
    page.locator("textarea").first.fill("La gérante, Sophie Martin")
    capture(page, f"05-appel-questions-{suffixe}")
    page.get_by_role("tab", name="Objections").click()
    page.get_by_text("Je n'ai pas le temps.").click()
    capture(page, f"06-appel-objections-{suffixe}")

    page.get_by_role("button", name="Noter l'issue de l'appel").click()
    expect(page.get_by_role("heading", name="Comment s'est passé l'appel ?")).to_be_visible()
    capture(page, f"07-appel-issue-{suffixe}")
    page.get_by_role("button", name="Intéressé : je transmets").click()
    expect(page.get_by_role("heading", name="Transmettre un lead", level=1)).to_be_visible()

    rdv = (datetime.now() + timedelta(days=3)).replace(hour=10, minute=30, second=0, microsecond=0)
    page.locator('input[type="datetime-local"]').fill(rdv.strftime("%Y-%m-%dT%H:%M"))
    page.get_by_label("Le besoin").fill("Deux lignes fixes et une box qui coupe souvent le samedi.")
    page.locator('label.case input[type="checkbox"]').check()
    capture(page, f"08-transmettre-{suffixe}")
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_role("heading", name="Lead déjà transmis")).to_be_visible()
    capture(page, f"09-transmis-doublon-{suffixe}")
    page.get_by_role("button", name="Voir mes leads").click()
    expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()
    capture(page, f"10-mes-leads-{suffixe}")

    page.get_by_role("link", name="Menuiserie Vasseur").click()
    expect(page.get_by_role("heading", name="Historique")).to_be_visible()
    capture(page, f"11-lead-detail-{suffixe}")

    page.locator(".onglets").get_by_text("Missions").click()
    page.get_by_role("link", name="Jeunes entreprises : télécoms Orange Business").first.click()
    expect(page.get_by_role("heading", name="La trame d'appel")).to_be_visible()
    capture(page, f"12-mission-{suffixe}")

    page.get_by_role("link", name="Prospecter pour cette mission").click()
    expect(page.get_by_role("heading", name="Nouvelle fiche", level=1)).to_be_visible()
    page.get_by_label("Entreprise", exact=True).fill("Cave du Marché")
    page.get_by_label("Contact", exact=True).fill("Paul Durand")
    page.get_by_label("Téléphone", exact=True).fill("06 39 98 77 66")
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_role("heading", name="Cave du Marché", level=1)).to_be_visible()

    page.get_by_role("link", name="Mon compte").click()
    expect(page.get_by_role("heading", name="Mon compte")).to_be_visible()
    capture(page, f"13-compte-{suffixe}")
    page.get_by_role("tab", name="Sombre").click()
    page.locator(".onglets").get_by_text("Accueil").click()
    expect(page.get_by_role("heading", name="À rappeler aujourd'hui")).to_be_visible()
    capture(page, f"14-accueil-sombre-{suffixe}")
    page.get_by_role("link", name="Mon compte").click()
    page.get_by_role("tab", name="Automatique").click()


def parcours_admin(page, suffixe):
    choisir_role(page, "La société")
    expect(page.get_by_role("heading", name="Leads", level=1)).to_be_visible()
    page.get_by_role("button", name="Tous").click()
    capture(page, f"20-admin-leads-{suffixe}")
    page.get_by_role("link", name="Coiffure Élégance").click()
    expect(page.get_by_role("heading", name="Suivi")).to_be_visible()
    page.get_by_label("Statut de la commission").select_option("payee")
    page.get_by_label("Payée le").fill(datetime.now().strftime("%Y-%m-%d"))
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_text("Lead mis à jour.")).to_be_visible()
    capture(page, f"21-admin-lead-{suffixe}")

    page.locator(".onglets").get_by_text("Missions").click()
    page.get_by_role("link", name="Nouvelle mission").first.click()
    expect(page.get_by_role("heading", name="Trame d'appel")).to_be_visible()
    page.get_by_label("Titre").fill("Mission d'essai")
    capture(page, f"22-admin-mission-{suffixe}")
    page.get_by_role("button", name="Enregistrer la mission").click()
    expect(page.get_by_text("Mission enregistrée.")).to_be_visible()

    page.locator(".onglets").get_by_text("Réseau").click()
    expect(page.get_by_role("heading", name="Réseau", level=1)).to_be_visible()
    capture(page, f"23-admin-reseau-{suffixe}")
    page.get_by_role("button", name="Inviter un apporteur").click()
    page.get_by_label("Adresse mail").fill("nouvel.apporteur@example.com")
    page.get_by_label("Nom", exact=True).fill("Léa Fontaine")
    page.get_by_role("button", name="Créer l'accès").click()
    expect(page.get_by_role("heading", name="Accès prêt")).to_be_visible()
    capture(page, f"24-admin-acces-{suffixe}")
    page.get_by_role("button", name="Fermer", exact=True).last.click()

    page.get_by_role("tab", name="Clients").click()
    page.get_by_role("link", name="OOB").click()
    expect(page.get_by_role("heading", name="Accès client")).to_be_visible()
    capture(page, f"25-admin-client-{suffixe}")

    page.locator(".onglets").get_by_text("Finances").click()
    expect(page.get_by_role("heading", name="Commissions à payer")).to_be_visible()
    page.get_by_role("tab", name="Depuis le début").click()
    capture(page, f"26-admin-finances-{suffixe}")

    page.locator(".onglets").get_by_text("Réglages").click()
    expect(page.get_by_role("heading", name="La charte des apporteurs")).to_be_visible()
    capture(page, f"27-admin-reglages-{suffixe}")


def parcours_client(page, suffixe):
    choisir_role(page, "Un client")
    expect(page.get_by_role("heading", name="Leads reçus", level=1)).to_be_visible()
    page.get_by_role("button", name="Tous").click()
    capture(page, f"30-client-leads-{suffixe}")
    page.get_by_role("link", name="Pharmacie du Port").click()
    expect(page.get_by_role("heading", name="Où en est ce lead ?")).to_be_visible()
    corps = page.locator("main").inner_text()
    assert "Camille" not in corps, "le client ne doit pas voir le nom de l'apporteur"
    assert "€" not in corps, "le client ne doit voir aucun montant"
    page.get_by_role("button", name="RDV tenu").click()
    expect(page.get_by_text("Statut enregistré : RDV tenu.")).to_be_visible()
    capture(page, f"31-client-lead-{suffixe}")



# --- Annuaire simulé : mêmes formes de réponse que recherche-entreprises.api.gouv.fr et geo.api.gouv.fr ---
def cle_luhn(base):
    for c in range(10):
        n = base + str(c); t = 0
        for i, ch in enumerate(reversed(n)):
            v = int(ch)
            if i % 2: v = v * 2 - 9 if v * 2 > 9 else v * 2
            t += v
        if t % 10 == 0: return n
SIREN_JEUNE = cle_luhn("91234567")
SIRET_JEUNE = cle_luhn(SIREN_JEUNE + "0001")
def entreprise(siren, nom, creation, oppose=False, siret=None):
    etab = {"siret": siret or siren + "00010", "adresse": "12 RUE DES ESSAIS 14000 CAEN", "code_postal": "14000", "libelle_commune": "CAEN",
            "activite_principale": "43.32A", "latitude": "49.19", "longitude": "-0.36", "etat_administratif": "A"}
    return {"siren": siren, "nom_complet": nom, "date_creation": creation, "etat_administratif": "A", "tranche_effectif_salarie": None,
            "section_activite_principale": "F", "statut_diffusion": "O", "opposition_diffusion_commerciale": oppose, "siege": etab,
            "matching_etablissements": [etab], "dirigeants": [{"nom": "MARTIN", "prenoms": "CHLOE ANNE", "qualite": "Gérant", "type_dirigeant": "personne physique"}]}
def brancher_annuaire(contexte):
    recent = (datetime.now() - timedelta(days=240)).strftime("%Y-%m-%d")
    jeune = entreprise(SIREN_JEUNE, "JEUNE POUSSE TEST", recent, siret=SIRET_JEUNE)
    def annuaire(route):
        url = route.request.url
        if "/near_point" in url:
            assert "lat=49.18" in url and "radius=10" in url, url
            corps = {"results": [jeune, entreprise("111111118", "VIEILLE MAISON TEST", "2012-03-01"), entreprise("222222226", "OPPOSEE TEST", recent, oppose=True)], "total_results": 3, "page": 1, "per_page": 25, "total_pages": 1}
        elif SIREN_JEUNE in url:
            corps = {"results": [jeune], "total_results": 1, "page": 1, "per_page": 1, "total_pages": 1}
        else:
            corps = {"results": [], "total_results": 0, "page": 1, "per_page": 1, "total_pages": 0}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(corps))
    contexte.route("https://recherche-entreprises.api.gouv.fr/**", annuaire)
    contexte.route("https://geo.api.gouv.fr/**", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(
        [{"nom": "Caen", "codeDepartement": "14", "codesPostaux": ["14000"], "centre": {"type": "Point", "coordinates": [-0.3707, 49.1829]}}])))


def parcours_recherche(page, suffixe):
    choisir_role(page, "Apporteur d'affaires")
    page.locator(".onglets").get_by_text("Recherche").click()
    expect(page.get_by_role("heading", name="Trouver des entreprises", level=1)).to_be_visible()
    page.get_by_role("textbox", name="Ville").fill("Cae")
    page.get_by_role("button", name=re.compile("^Caen")).click()
    page.get_by_role("button", name="Lancer la recherche").click()
    expect(page.get_by_text("JEUNE POUSSE TEST")).to_be_visible()
    expect(page.locator("#bilan-recherche")).to_contain_text("3 entreprises lues sur 3 dans ce rayon, 1 retenue. 1 écartée")
    expect(page.get_by_text("VIEILLE MAISON TEST")).to_have_count(0)
    expect(page.get_by_text("OPPOSEE TEST")).to_have_count(0)
    expect(page.get_by_text("Chloe Martin")).to_be_visible()
    capture(page, f"40-recherche-{suffixe}")
    page.get_by_role("button", name="Ajouter").click()
    expect(page.get_by_text("Ajoutée au carnet.")).to_be_visible()
    expect(page.get_by_role("link", name="Dans le carnet")).to_be_visible()

    page.goto(URL + "#/fiche/nouvelle")
    page.get_by_label("SIREN ou SIRET").fill("123456789")
    expect(page.get_by_text("Ce numéro ne passe pas le contrôle")).to_be_visible()
    page.get_by_label("SIREN ou SIRET").fill(SIRET_JEUNE)
    expect(page.get_by_text("Vérifié : JEUNE POUSSE TEST, active")).to_be_visible()
    expect(page.get_by_label("Entreprise", exact=True)).to_have_value("JEUNE POUSSE TEST")
    expect(page.get_by_label("Ville")).to_have_value("Caen")
    expect(page.get_by_label("Activité")).to_have_value("Travaux de menuiserie bois et PVC")
    capture(page, f"41-siret-{suffixe}")
    page.keyboard.press("Control+k")
    page.get_by_label("Chercher").fill("jeune")
    expect(page.locator(".palette-item").first).to_contain_text("JEUNE POUSSE TEST")
    capture(page, f"42-palette-{suffixe}")
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name="JEUNE POUSSE TEST", level=1)).to_be_visible()


with sync_playwright() as p:
    navigateur = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    formats = {
        "mobile": dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True),
        "bureau": dict(viewport={"width": 1366, "height": 860}),
    }
    for suffixe, options in formats.items():
        contexte = navigateur.new_context(locale="fr-FR", timezone_id="Europe/Paris", **options)
        contexte.set_default_timeout(8000)
        brancher_annuaire(contexte)
        for parcours in (parcours_apporteur, parcours_recherche, parcours_admin, parcours_client):
            page = contexte.new_page()
            surveiller(page)
            try:
                parcours(page, suffixe)
            except Exception as e:
                page.screenshot(path=str(CAPTURES / f"ECHEC-{parcours.__name__}-{suffixe}.png"), full_page=True)
                erreurs.append(f"{parcours.__name__} ({suffixe}) : {e}")
            page.close()
        contexte.close()
    navigateur.close()

if erreurs:
    print("\n".join(erreurs))
    sys.exit(1)
print("Parcours apporteur, société et client : OK sur mobile et sur ordinateur.")
