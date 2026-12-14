import os
import re
import json
"""Parcours complet de l’interface en mode démonstration, sur mobile et sur ordinateur.

Lancer : python3 tests/interface_demo.py [chemin/vers/index.html] [dossier_captures]
Échoue si la page lève une erreur JavaScript ou si une étape du parcours ne s’affiche pas.
"""
import io
import sys
import pathlib
import openpyxl  # relit l'export Excel du radar comme un tableur
from datetime import datetime, timedelta
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

PAGE = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "index.html").resolve()
CAPTURES = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/captures")
CAPTURES.mkdir(parents=True, exist_ok=True)
# La page a une configuration réelle : la démonstration s'ouvre avec ?demo.
URL = PAGE.as_uri() + "?demo"

erreurs = []


# L'horloge de la page est fixée à un jour ouvré, en pleine journée : l'accueil ne dépend pas du jour où le test tourne
# (le soir et le week-end, il prépare le lendemain au lieu de presser).
MAINTENANT = datetime(2026, 12, 8, 11, 0)
HORLOGE = "2026-12-08T11:00:00+01:00"


def mois_dans(k):
    """Le mois situé k mois après le mois en cours, au format AAAA-MM."""
    n = MAINTENANT; t = n.year * 12 + (n.month - 1) + k
    return f"{t // 12}-{t % 12 + 1:02d}"


def surveiller(page):
    page.on("pageerror", lambda e: erreurs.append(f"pageerror: {e}"))
    page.on("console", lambda m: erreurs.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)


def capture(page, nom):
    page.wait_for_timeout(1500 if "accueil" in nom or "progression" in nom or "leads" in nom or "acces" in nom else 350)
    page.screenshot(path=str(CAPTURES / f"{nom}.png"), full_page=True)


def choisir_role(page, libelle):
    page.goto(URL + "#/connexion")
    expect(page.get_by_role("button", name="Découvrir Hiranali en vidéo")).to_be_visible()
    page.get_by_role("button", name=libelle).click()
    expect(page.locator(".bandeau-demo")).to_be_visible()


def parcours_apporteur(page, suffixe):
    choisir_role(page, "Apporteur d’affaires")
    expect(page.get_by_role("heading", name="À rappeler aujourd’hui")).to_be_visible()
    capture(page, f"01-accueil-{suffixe}")
    # La présentation vidéo : en tête de l'accueil, elle s'ouvre dans une fenêtre et se ferme.
    carte_video = page.get_by_role("button", name=re.compile("Hiranali en vidéo"))
    expect(carte_video).to_be_visible()
    carte_video.click()
    dlg = page.locator("dialog.video-dlg")
    expect(dlg).to_be_visible()
    expect(dlg.locator("video")).to_have_attribute("src", re.compile(r"^media/hiranali-presentation\.mp4(\?v=\w+)?$"))
    dlg.get_by_role("button", name="Fermer la vidéo").click()
    expect(page.locator("dialog.video-dlg")).to_have_count(0)
    # Écartée, elle quitte l'accueil pour de bon ; elle reste dans « Mon compte », avec la prise en main.
    page.get_by_role("button", name="Masquer la présentation vidéo").click()
    expect(page.locator(".video-offerte")).to_have_count(0)
    page.goto(URL + "#/compte")
    expect(page.get_by_role("button", name=re.compile("Revoir la présentation"))).to_be_visible()
    expect(page.get_by_role("link", name=re.compile("Prise en main"))).to_be_visible()
    page.goto(URL + "#/")
    expect(page.get_by_role("heading", name="À rappeler aujourd’hui")).to_be_visible()
    expect(page.locator(".video-offerte")).to_have_count(0)
    # L'accueil reste au travail : pas de puce de jeu dans la barre, ni défis ni succès ; une ligne mène à la progression.
    expect(page.locator(".jeu-puce")).to_have_count(0)
    expect(page.get_by_role("heading", name="Défis du jour")).to_have_count(0)
    expect(page.locator(".ligne-progression")).to_contain_text("Ma progression")

    page.locator(".onglets").get_by_text("Carnet").click()
    expect(page.get_by_role("heading", name="Carnet", level=1)).to_be_visible()
    capture(page, f"02-carnet-{suffixe}")

    page.get_by_role("link", name="Boulangerie Martin").click()
    expect(page.get_by_role("heading", name="Boulangerie Martin", level=1)).to_be_visible()
    capture(page, f"03-fiche-{suffixe}")

    page.get_by_role("link", name="Guide d’appel").click()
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
    page.get_by_text("Je n’ai pas le temps.").click()
    capture(page, f"06-appel-objections-{suffixe}")

    page.get_by_role("button", name="Noter l’issue de l’appel").click()
    expect(page.get_by_role("heading", name="Comment s’est passé l’appel ?")).to_be_visible()
    capture(page, f"07-appel-issue-{suffixe}")
    page.get_by_role("button", name="Intéressé : je transmets").click()
    expect(page.get_by_role("heading", name="Transmettre un lead", level=1)).to_be_visible()

    # Plus de date de rendez-vous : on note le moment du rappel, promis sous 72 heures
    expect(page.locator('input[type="datetime-local"]')).to_have_count(0)
    expect(page.get_by_text("s’engage à rappeler sous 72 heures")).to_be_visible()
    page.get_by_role("button", name="Demain matin", exact=True).click()
    expect(page.get_by_label("Quand le rappeler ?")).to_have_value("Demain matin")
    # Engagé chez un concurrent : huit mois restants, le lead est bloqué et proposé en rappel
    page.get_by_role("tab", name="Oui", exact=True).click()
    page.get_by_label("Fin de son engagement").fill(mois_dans(8))
    expect(page.get_by_text("Il lui reste 8 mois d’engagement")).to_be_visible()
    expect(page.get_by_role("button", name=re.compile("^Le rappeler en "))).to_be_visible()
    page.get_by_label("Le besoin").fill("Deux lignes fixes et une box qui coupe souvent le samedi.")
    page.locator('label.case input[type="checkbox"]').check()
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_text("ce lead serait refusé")).to_be_visible()
    page.get_by_label("Fin de son engagement").fill(mois_dans(3))
    expect(page.get_by_text("Il lui reste 3 mois : vous pouvez transmettre.")).to_be_visible()
    # La question qui peut rendre le lead intraitable : sans réponse rien ne part, « Oui » bloque et propose de clore la fiche.
    verif = page.get_by_role("group", name=re.compile("commercial de l.opérateur le suit-il"))
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_text("Posez la question avant de transmettre")).to_be_visible()
    verif.get_by_role("button", name="Oui", exact=True).click()
    expect(page.get_by_text("Suivie par un commercial de l’opérateur : ce lead serait intraitable.")).to_be_visible()
    expect(page.get_by_role("button", name="Clore la fiche")).to_be_visible()
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.locator(".erreur-form")).to_contain_text("ce lead serait intraitable. Ne le transmettez pas.")
    capture(page, f"08b-transmettre-intraitable-{suffixe}")
    verif.get_by_role("button", name="Non", exact=True).click()
    expect(page.get_by_role("button", name="Clore la fiche")).to_have_count(0)
    capture(page, f"08-transmettre-{suffixe}")
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_role("heading", name="Lead déjà transmis")).to_be_visible()
    capture(page, f"09-transmis-doublon-{suffixe}")
    page.get_by_role("button", name="Voir mes leads").click()
    expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()
    capture(page, f"10-mes-leads-{suffixe}")

    page.get_by_role("link", name="Menuiserie Vasseur").click()
    expect(page.get_by_role("heading", name="Historique")).to_be_visible()
    # La preuve d'antériorité : l'autorité de démonstration a signé, le fichier se télécharge et se dit fictif
    preuve = page.locator(".carte-preuve")
    expect(preuve).to_contain_text("Qualifié eIDAS")
    expect(preuve).to_contain_text("Autorité d’horodatage de démonstration")
    with page.expect_download() as telechargement:
        preuve.get_by_role("button", name="Télécharger la preuve").click()
    fichier = telechargement.value
    assert re.match(r"^Preuve lead \d+\.json$", fichier.suggested_filename), fichier.suggested_filename
    contenu = json.loads(pathlib.Path(fichier.path()).read_text(encoding="utf-8"))
    assert contenu["horodatage"]["qualifie_eidas"] is True and "Menuiserie Vasseur" in contenu["releve"], contenu
    assert "aucune valeur de preuve" in contenu["demonstration"] and len(contenu["empreinte_sha256"]) == 64, contenu
    capture(page, f"11-lead-detail-{suffixe}")

    page.locator(".onglets").get_by_text("Missions").click()
    page.get_by_role("link", name="Jeunes entreprises : télécoms et internet").first.click()
    expect(page.get_by_role("heading", name="La trame d’appel")).to_be_visible()
    capture(page, f"12-mission-{suffixe}")
    # Le délai de rappel remplace bien le jeton {delai}, dans la trame comme dans les règles
    contenu = page.locator("main").text_content()
    assert "{delai}" not in contenu and "sous 72 heures" in contenu, "jeton {delai} non remplacé"

    page.get_by_role("link", name="Prospecter pour cette mission").click()
    expect(page.get_by_role("heading", name="Nouvelle fiche", level=1)).to_be_visible()
    page.get_by_label("Entreprise", exact=True).fill("Cave du Marché")
    page.get_by_label("Contact", exact=True).fill("Paul Durand")
    page.get_by_label("Téléphone", exact=True).fill("06 39 98 77 66")
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_role("heading", name="Cave du Marché", level=1)).to_be_visible()
    # Engagé trop longtemps : la fiche est notée à rappeler six mois avant la fin
    page.get_by_role("link", name="Guide d’appel").click()
    page.get_by_role("button", name="Noter l’issue de l’appel").click()
    page.get_by_role("button", name=re.compile("^Engagé trop longtemps")).click()
    page.get_by_label("Fin de son engagement").fill(mois_dans(10))
    expect(page.get_by_text("Il lui reste 10 mois.")).to_be_visible()
    page.get_by_role("button", name="Le rappeler plus tard", exact=True).click()
    expect(page.get_by_text(re.compile("^Rappel noté pour "))).to_be_visible()

    page.get_by_role("link", name="Mon compte").click()
    expect(page.get_by_role("heading", name="Mon compte")).to_be_visible()
    capture(page, f"13-compte-{suffixe}")
    page.get_by_role("tab", name="Clair").click()
    page.locator(".onglets").get_by_text("Accueil").click()
    expect(page.get_by_role("heading", name="À rappeler aujourd’hui")).to_be_visible()
    # L'appel compté plus haut fait passer le niveau 6 : la célébration s'affiche à l'accueil
    sacre = page.locator("dialog.sacre")
    expect(sacre.get_by_text("Niveau 6 atteint")).to_be_visible()
    sacre.get_by_role("button", name="Continuer").click()
    expect(sacre).to_have_count(0)
    capture(page, f"14-accueil-clair-{suffixe}")
    page.get_by_role("link", name="Mon compte").click()
    page.get_by_role("tab", name="Sombre").click()


TITRE_VITRINE = re.compile(r"^Trouvez qui appeler\.\s+Prouvez que le\s+lead est à vous\.\s+Encaissez\.$")


def parcours_vitrine(page, suffixe):
    """La page publique, de jour comme le film : la ville du radar, chapitres et objets, simulateur, chemin vers la démo."""
    # Avec ?demo, la page s'ouvre sur le choix du rôle ; la vitrine se demande ensuite par l'adresse.
    page.goto(URL + "#/connexion")
    page.evaluate("location.hash = '#/decouvrir'")
    expect(page.get_by_role("heading", name=TITRE_VITRINE, level=1)).to_be_visible()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    expect(page.locator(".vit-heros-objet img.vit-objet-ville")).to_be_visible()
    page.wait_for_function("(() => { const i = document.querySelector('.vit-objet-ville'); return !!i && i.complete && i.naturalWidth > 0; })()")
    expect(page.locator("img.vit-objet")).to_have_count(6)
    capture(page, f"00-vitrine-{suffixe}")

    # Chaque chapitre joue son interface quand il arrive à l'écran.
    page.locator("#vit-trouver").scroll_into_view_if_needed()
    expect(page.locator("#vit-trouver .vit-ajouter.fait")).to_have_count(1, timeout=6000)
    page.locator("#vit-transmettre").scroll_into_view_if_needed()
    # L'objet du film se charge à l'approche : la pièce frappée sur le formulaire.
    page.wait_for_function("(() => { const i = document.querySelector('#vit-transmettre .vit-objet-sceau'); return !!i && i.complete && i.naturalWidth > 0; })()")
    expect(page.locator("#vit-transmettre .vit-sceau-titre")).to_have_text(re.compile(r"Lead n°\s128"))
    expect(page.locator("#vit-transmettre .vit-sceau-detail")).to_have_text(re.compile(r"Atelier Vasseur, transmis le .+ à\s\d\d:\d\d:\d\d\."))
    # La preuve : l'empreinte calculée sur place, l'horodatage qualifié annoncé (démo), l'antériorité
    registre = page.locator("#vit-transmettre .vit-registre")
    expect(registre.locator(".vit-empreinte")).to_have_text(re.compile(r"^SHA-256( [0-9a-f]{4}){6}…$"))
    expect(registre).to_contain_text("Qualifié eIDAS")
    expect(registre).to_contain_text("article 41")
    page.locator("#vit-encaisser").scroll_into_view_if_needed()
    expect(page.locator("#vit-encaisser .chemin-projection")).to_have_text(re.compile(r"jusqu’à 750\s€ de plus"))

    # Le simulateur : le montant suit les réglages, en chiffres et en lettres.
    def regler(nom, v):
        page.evaluate("([i, v]) => { const c = document.getElementById(i); c.value = v; c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new Event('change', { bubbles: true })); }", ["vit-" + nom, str(v)])
    page.locator("#vit-simuler").scroll_into_view_if_needed()
    expect(page.locator(".vit-bon-lettres")).to_have_text("Quatre cent dix euros par mois")
    regler("appels", 200)
    expect(page.locator(".vit-bon-lettres")).to_have_text("Huit cent dix euros par mois")
    expect(page.locator(".vit-bon-n")).to_have_text("810")
    expect(page.locator(".vit-bon-detail")).to_have_text(re.compile(r"Environ 22\sleads par mois, dont 5 signés\. Soit près de 9\s700\s€ sur un an\."))
    regler("appels", 50); regler("commission", 60)
    expect(page.locator(".vit-bon-lettres")).to_have_text("Quatre-vingts euros par mois")
    regler("appels", 400); regler("ratio", 10); regler("taux", 60); regler("commission", 400)
    expect(page.locator(".vit-bon-lettres")).to_have_text("Quarante et un mille six cents euros par mois")
    expect(page.locator("#vit-appels")).to_have_attribute("aria-valuetext", "400\u00a0appels par semaine")
    capture(page, f"00-vitrine-simulateur-{suffixe}")

    # Devenir apporteur : le bouton du premier écran mène au formulaire ; sans accord, rien ne part.
    page.locator(".vit-heros").get_by_role("button", name="Devenir apporteur").click()
    form = page.locator("form.vit-candidature")
    # L'essentiel d'abord : les précisions facultatives restent repliées jusqu'à ce qu'on les ouvre.
    expect(form.get_by_label("Téléphone")).to_be_hidden()
    form.get_by_text("Ajouter quelques précisions").click()
    expect(form.get_by_label("Téléphone")).to_be_visible()
    form.get_by_label("Prénom et nom").fill("Léa Morel")
    form.get_by_label("Adresse mail").fill("lea@example.com")
    form.get_by_role("button", name="Envoyer ma candidature").click()
    expect(form.get_by_role("alert")).to_have_text("Cochez la case qui autorise la société à vous recontacter.")
    form.locator(".case input").check()
    form.get_by_role("button", name="Envoyer ma candidature").click()
    expect(page.get_by_role("heading", name="Merci, c’est noté.")).to_be_visible()
    # Le slogan signe la page, une fois tout dit.
    expect(page.locator(".vit-signature")).to_have_text("Juste des adultes qui parlent d’affaires.")
    expect(form).to_be_hidden()
    page.evaluate("window.scrollTo(0, 0)")

    # De la vitrine à la démo, et retour.
    page.locator(".vit-heros").get_by_role("link", name="Essayer la démo").click()
    expect(page.get_by_role("heading", name="Découvrir la plateforme")).to_be_visible()
    page.get_by_role("link", name="Revenir à la présentation").click()
    expect(page.get_by_role("heading", name=TITRE_VITRINE, level=1)).to_be_visible()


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
    # Intraitable : les raisons prévues par la mission remplissent le motif, qui est obligatoire.
    page.get_by_label("Statut", exact=True).select_option("intraitable")
    motifs = page.get_by_role("group", name="Raisons prévues")
    expect(motifs).to_be_visible()
    page.get_by_label("Motif", exact=True).fill("")
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_text("Dites pourquoi ce lead est intraitable : l’apporteur le lira.")).to_be_visible()
    motifs.get_by_role("button", name="Suivie par un commercial de l’opérateur").click()
    expect(page.get_by_label("Motif", exact=True)).to_have_value("Suivie par un commercial de l'opérateur")
    page.get_by_label("Statut", exact=True).select_option("signe")
    expect(motifs).to_be_hidden()
    # La mesure : les intraitables selon l'âge de l'entreprise, sur les leads tranchés (fictifs).
    page.goto(URL + "#/a/leads")
    mesure = page.get_by_role("table", name="Intraitables selon l’âge de l’entreprise")
    expect(mesure.locator("tr", has_text="Plus de deux ans")).to_contain_text("50 %")
    expect(mesure.locator("tr", has_text="Moins d’un an")).to_contain_text("0 %")
    mesure.scroll_into_view_if_needed()
    capture(page, f"28-admin-mesure-intraitables-{suffixe}")

    page.locator(".onglets").get_by_text("Missions").click()
    page.get_by_role("link", name="Nouvelle mission").first.click()
    expect(page.get_by_role("heading", name="Trame d’appel")).to_be_visible()
    page.get_by_label("Titre").fill("Mission d’essai")
    # L'offre réservée aux jeunes entreprises : un âge maximal en mois, gardé à l'enregistrement.
    page.get_by_label("Offre réservée aux entreprises de moins de (mois)").fill("24")
    capture(page, f"22-admin-mission-{suffixe}")
    page.get_by_role("button", name="Enregistrer la mission").click()
    expect(page.get_by_text("Mission enregistrée.")).to_be_visible()
    expect(page.get_by_label("Offre réservée aux entreprises de moins de (mois)")).to_have_value("24")

    page.locator(".onglets").get_by_text("Réseau").click()
    expect(page.get_by_role("heading", name="Réseau", level=1)).to_be_visible()
    capture(page, f"23-admin-reseau-{suffixe}")
    page.get_by_role("button", name="Inviter un apporteur").click()
    page.get_by_label("Adresse mail").fill("nouvel.apporteur@example.com")
    page.get_by_label("Prénom et nom").fill("Léa Fontaine")
    page.get_by_role("button", name="Créer l’accès").click()
    expect(page.get_by_role("heading", name="Accès prêt")).to_be_visible()
    capture(page, f"24-admin-acces-{suffixe}")
    page.get_by_role("button", name="Fermer", exact=True).last.click()

    page.get_by_role("tab", name="Clients").click()
    page.get_by_role("link", name="Télécoms Exemple").click()
    expect(page.get_by_role("heading", name="Accès client")).to_be_visible()
    capture(page, f"25-admin-client-{suffixe}")

    page.locator(".onglets").get_by_text("Finances").click()
    expect(page.get_by_role("heading", name="Commissions à payer")).to_be_visible()
    page.get_by_role("tab", name="Au total").click()
    capture(page, f"26-admin-finances-{suffixe}")

    page.goto(URL + "#/a/reglages")
    expect(page.get_by_role("heading", name="La charte des apporteurs")).to_be_visible()
    capture(page, f"27-admin-reglages-{suffixe}")
    # Le numéro lu sur Google Maps : l'état et les totaux du mois, rien par apporteur.
    carte = page.locator(".carte", has=page.get_by_role("heading", name="Numéros de téléphone"))
    expect(carte).to_contain_text("Branché sur Google Maps.")
    expect(carte).to_contain_text("Démonstration : chiffres fictifs.")
    expect(carte).to_contain_text("Aucun détail par apporteur n’est gardé.")
    # La clé ne revient jamais en entier ; le bouton n'est ouvert qu'aux comptes cochés (ici, l'apporteur de la démo).
    expect(carte).to_contain_text("Clé posée, elle se termine par DEMO")
    carte.get_by_role("button", name="Tester la clé").click()
    expect(carte).to_contain_text("Google répond : la clé fonctionne.")
    expect(carte.get_by_role("checkbox", name=re.compile("Camille Rousseau"))).to_be_checked()
    expect(carte.get_by_role("checkbox", name=re.compile("Julien Morel"))).not_to_be_checked()
    expect(carte.get_by_role("checkbox", name=re.compile("Tous les apporteurs"))).not_to_be_checked()


def parcours_client(page, suffixe):
    choisir_role(page, "Un client")
    expect(page.get_by_role("heading", name="Leads reçus", level=1)).to_be_visible()
    page.get_by_role("button", name="Tous").click()
    capture(page, f"30-client-leads-{suffixe}")
    expect(page.get_by_text(re.compile(r"À\srappeler avant")).first).to_be_visible()
    page.get_by_role("link", name="Pharmacie du Port").click()
    expect(page.get_by_role("heading", name="Où en est ce lead ?")).to_be_visible()
    expect(page.get_by_text("Rappel promis")).to_be_visible()
    expect(page.get_by_text(re.compile("^Chez un concurrent, jusqu’en "))).to_be_visible()
    corps = page.locator("main").inner_text()
    assert "Camille" not in corps, "le client ne doit pas voir le nom de l’apporteur"
    assert "€" not in corps, "le client ne doit voir aucun montant"
    page.get_by_role("button", name="RDV tenu").click()
    expect(page.get_by_text("Statut enregistré : RDV tenu.")).to_be_visible()
    capture(page, f"31-client-lead-{suffixe}")
    # Un lead suivi par un commercial de l'opérateur : classé intraitable, motif obligatoire, raisons prévues.
    page.goto(URL + "#/c/leads")
    page.get_by_role("button", name="Tous").click()
    page.get_by_role("link", name="Électricité Leroy").click()
    page.get_by_role("button", name="Intraitable", exact=True).click()
    dlg = page.locator("dialog", has_text="Lead intraitable")
    expect(dlg.get_by_label("Motif", exact=True)).to_have_value("Suivie par un commercial de l'opérateur")
    dlg.get_by_label("Motif", exact=True).fill("")
    dlg.get_by_role("button", name="Classer intraitable").click()
    expect(dlg.get_by_text("Dites pourquoi : l’apporteur le lira.")).to_be_visible()
    dlg.get_by_role("button", name="Suivie par un commercial de l’opérateur").click()
    capture(page, f"32-client-intraitable-{suffixe}")
    dlg.get_by_role("button", name="Classer intraitable").click()
    expect(page.get_by_text("Statut enregistré : Intraitable.")).to_be_visible()
    expect(page.locator(".badge", has_text="Intraitable").first).to_be_visible()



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
SIREN_OPPOSE = cle_luhn("88765432")
PAGES_ANNUAIRE = []  # pages near_point demandées, dans l'ordre
def place(siren):
    """Une place stable dans le rayon de 10 km autour de Caen, tirée du SIREN : le radar a des points à montrer."""
    import math
    h = int(siren) * 2654435761 % 4294967296
    r, a = .6 + (h % 89) / 10, (h >> 8) % 3600 / 10 * math.pi / 180
    return "%.5f" % (49.1829 + r * math.cos(a) / 110.574), "%.5f" % (-0.3707 + r * math.sin(a) / (111.32 * math.cos(49.1829 * math.pi / 180)))
def entreprise(siren, nom, creation, siret=None, nb=1, etat="A", etabs=None, diffusion="O", naf="43.32A", nature="5710", enseigne=None, employeur="N"):
    lat, lon = place(siren)
    etab = {"siret": siret or siren + "00010", "adresse": "12 RUE DES ESSAIS 14000 CAEN", "code_postal": "14000", "libelle_commune": "CAEN", "commune": "14118",
            "activite_principale": naf, "latitude": lat, "longitude": lon, "etat_administratif": "A" if etat == "A" else "F",
            "date_creation": creation, "liste_enseignes": [enseigne] if enseigne else None, "nom_commercial": None, "caractere_employeur": employeur}
    return {"siren": siren, "nom_complet": nom, "date_creation": creation, "etat_administratif": etat, "tranche_effectif_salarie": None,
            "nombre_etablissements_ouverts": nb if etat == "A" else 0, "section_activite_principale": "F", "statut_diffusion": diffusion, "siege": etab,
            "activite_principale": naf, "nature_juridique": nature, "complements": {"est_association": nature.startswith("92")},
            "matching_etablissements": etabs or [etab], "dirigeants": [{"nom": "MARTIN", "prenoms": "CHLOE ANNE", "qualite": "Gérant", "type_dirigeant": "personne physique"}]}
def rayon_simule():
    """Même ordre que l’API (code source search-api, es_search_runner.py) : actives d’abord, nombre d’établissements
    ouverts décroissant, fermées en dernier. 300 enseignes et réseaux, 70 entreprises d’un seul site, 30 fermées.
    Parmi les jeunes : une SCI, une holding et un coursier sans salarié, écartés d’office ; un coursier qui emploie, gardé ;
    une entreprise de presque deux ans, et une autre déjà suivie par un apporteur de la démo."""
    jours = lambda n: (datetime.now() - timedelta(days=n)).strftime("%Y-%m-%d")
    tete = []
    for i in range(300):
        nom = "RESEAU RECENT TEST" if i == 289 else f"ENSEIGNE {i:03d} TEST"
        tete.append(entreprise(cle_luhn(f"7{i:07d}"), nom, jours(150) if i == 289 else "2009-05-04", nb=2 + (299 - i) // 10))
    queue = []
    for i in range(70):
        siren = cle_luhn(f"6{i:07d}")
        if i == 0: queue.append(entreprise(cle_luhn("11111111"), "VIEILLE MAISON TEST", "2012-03-01"))
        elif i == 5: queue.append(entreprise(SIREN_JEUNE, "JEUNE POUSSE TEST", jours(240), siret=SIRET_JEUNE, enseigne="LA JEUNE POUSSE", employeur="O"))
        elif i == 10: queue.append(entreprise(siren, "SCI PATRIMOINE TEST", jours(120), naf="68.20B", nature="6540"))
        # Presque deux ans : l'offre de la mission télécoms tombe dans un mois, elle passe en tête.
        elif i == 15: queue.append(entreprise(siren, "PRESQUE DEUX ANS TEST", jours(700)))
        # Le même SIREN que l'« Atelier Exemple » que Julien, autre apporteur de la démo, a appelé il y a trois jours.
        elif i == 25: queue.append(entreprise("900000001", "DEJA SUIVIE TEST", jours(50)))
        elif i == 30: queue.append(entreprise(siren, "HOLDING FAMILLE TEST", jours(90), naf="70.10Z"))
        elif i == 50: queue.append(entreprise(siren, "COURSIER RAPIDE TEST", jours(60), naf="53.20Z", nature="1000"))
        elif i == 55: queue.append(entreprise(siren, "LIVRAISONS EQUIPE TEST", jours(150), naf="53.20Z", nature="5499", employeur="O"))
        elif i == 20:
            ferme = {"siret": siren + "00010", "adresse": "3 RUE QUITTEE 14000 CAEN", "code_postal": "14000", "libelle_commune": "CAEN", "activite_principale": "43.32A", "latitude": "49.18", "longitude": "-0.37", "etat_administratif": "F"}
            queue.append(entreprise(siren, "DEMENAGEE TEST", jours(200), etabs=[ferme]))
        elif i == 40: queue.append(entreprise(siren, "SECONDE POUSSE TEST", jours(100)))
        elif i == 60:
            ferme = {"siret": siren + "00010", "adresse": "8 RUE ANCIENNE 14000 CAEN", "code_postal": "14000", "libelle_commune": "CAEN", "activite_principale": "43.32A", "latitude": "49.18", "longitude": "-0.37", "etat_administratif": "F", "date_creation": jours(300)}
            # Le local d'Hérouville ouvre dix mois après la société : un déménagement, donc des lignes à poser.
            ouvert = {"siret": siren + "00028", "adresse": "5 AVENUE NEUVE 14200 HEROUVILLE-SAINT-CLAIR", "code_postal": "14200", "libelle_commune": "HEROUVILLE-SAINT-CLAIR", "activite_principale": "43.32A", "latitude": "49.204", "longitude": "-0.33", "etat_administratif": "A", "date_creation": jours(45)}
            queue.append(entreprise(siren, "DEUX ADRESSES TEST", jours(300), etabs=[ferme, ouvert]))
        else: queue.append(entreprise(siren, f"ARTISAN {i:02d} TEST", f"{2010 + i % 10}-06-15"))
    fermees = [entreprise(cle_luhn(f"5{i:07d}"), f"FERMEE {i:02d} TEST", "2001-01-01", etat="C") for i in range(30)]
    return tete + queue + fermees
# Un grand rayon autour de Cherbourg : 10 300 enseignes et réseaux (dont 10 100 supermarchés, 47.11F) qui remplissent
# à elles seules les 10 000 entreprises que l'annuaire ouvre, 702 entreprises d'un seul site et 300 fermées. Parmi les jeunes,
# une à 39,5 km (gardée) et une à 42 km (hors rayon, que seuls les cercles de découpe atteignent : écartée).
CHERBOURG = (49.6337, -1.6222)
SECTION_NAF = {"47.11F": "G", "43.21A": "F", "56.10A": "I", "96.02A": "S", "62.01Z": "J"}
AUTRES_NAF = ["43.21A", "56.10A", "96.02A", "62.01Z"]
GRAND_RAYON, GRAND_JEUNES, GRAND_VIOLATIONS = [], [], []
def distance_km(lat1, lon1, lat2, lon2):
    import math
    r = math.pi / 180
    a = math.sin((lat2 - lat1) * r / 2) ** 2 + math.cos(lat1 * r) * math.cos(lat2 * r) * math.sin((lon2 - lon1) * r / 2) ** 2
    return 12742 * math.asin(math.sqrt(a))
def point_a(d, angle):
    import math
    lat0, lon0 = CHERBOURG
    a = math.radians(angle)
    return lat0 + d * math.cos(a) / 110.574, lon0 + d * math.sin(a) / (111.32 * math.cos(math.radians(lat0)))
def entreprise_en(siren, nom, creation, d, angle, naf, nb=1, etat="A"):
    x = entreprise(siren, nom, creation, nb=nb, etat=etat, naf=naf)
    lat, lon = point_a(d, angle)
    for etab in [x["siege"]] + x["matching_etablissements"]:
        etab.update(latitude="%.6f" % lat, longitude="%.6f" % lon, adresse="1 RUE DU PORT 50100 CHERBOURG-EN-COTENTIN", code_postal="50100", libelle_commune="CHERBOURG-EN-COTENTIN", commune="50129")
    x.update(section_activite_principale=SECTION_NAF[naf], _lat=lat, _lon=lon, _naf=naf, _section=SECTION_NAF[naf])
    return x
def grand_rayon():
    import math
    if GRAND_RAYON: return GRAND_RAYON
    jour = lambda n: (MAINTENANT - timedelta(days=n)).strftime("%Y-%m-%d")
    l = []
    for i in range(10300):
        naf = "47.11F" if i < 10100 else AUTRES_NAF[i % 4]
        l.append(entreprise_en(cle_luhn(f"3{i:07d}"), f"RESEAU {i:05d} TEST", "2009-05-04", 39.5 * math.sqrt((i * 0.6180339) % 1), i * 137.508 % 360, naf, nb=2 + (10300 - i) // 200))
    for k in range(60):
        naf = "47.11F" if k < 20 else AUTRES_NAF[k % 4]
        nom = f"JEUNE COTENTIN {k:02d} TEST"
        GRAND_JEUNES.append(nom)
        l.append(entreprise_en(cle_luhn(f"4{k:07d}"), nom, jour(30 + 10 * k), 1 + 37 * ((k * 0.381966) % 1), k * 97.3 % 360, naf))
    GRAND_JEUNES.append("JEUNE LIMITE TEST")
    l.append(entreprise_en(cle_luhn("49999990"), "JEUNE LIMITE TEST", jour(90), 39.5, 200, "47.11F"))
    l.append(entreprise_en(cle_luhn("49999991"), "JEUNE HORS RAYON TEST", jour(90), 42, 20, "47.11F"))
    for k in range(640):
        l.append(entreprise_en(cle_luhn(f"2{k:07d}"), f"ANCIENNE {k:03d} TEST", "2015-06-15", 39 * math.sqrt((k * 0.7548776) % 1), k * 211.1 % 360, "47.11F" if k % 3 == 0 else AUTRES_NAF[k % 4]))
    for k in range(300):
        l.append(entreprise_en(cle_luhn(f"1{k:07d}"), f"FERMEE {k:03d} TEST", "2001-01-01", 39 * math.sqrt((k * 0.5698403) % 1), k * 71.7 % 360, "47.11F" if k % 2 else AUTRES_NAF[k % 4], etat="C"))
    # L'ordre de l'API : actives d'abord, puis nombre d'établissements ouverts décroissant (code source search-api).
    for i, x in enumerate(l): x["_i"] = i
    l.sort(key=lambda x: (x["etat_administratif"] != "A", -x["nombre_etablissements_ouverts"], x["_i"]))
    GRAND_RAYON.extend(l)
    return GRAND_RAYON
def grand_annuaire(q):
    lat, lon, rayon = float(q["lat"][0]), float(q["long"][0]), float(q["radius"][0])
    page_, par_page = int(q["page"][0]), int(q["per_page"][0])
    if page_ * par_page > 10000:
        GRAND_VIOLATIONS.append((page_, par_page))
        return 400, {"erreur": "Le nombre total de résultats est restreint à 10 000."}
    secs = set(q["section_activite_principale"][0].split(",")) if "section_activite_principale" in q else None
    nafs = set(q["activite_principale"][0].split(",")) if "activite_principale" in q else None
    limite = int(q.get("limite_matching_etablissements", ["10"])[0])
    sel = [x for x in grand_rayon() if (secs is None or x["_section"] in secs) and (nafs is None or x["_naf"] in nafs) and distance_km(lat, lon, x["_lat"], x["_lon"]) <= rayon]
    total = min(len(sel), 10000)
    tranche = [{k: (v[:limite] if k == "matching_etablissements" else v) for k, v in x.items() if not k.startswith("_")} for x in sel[(page_ - 1) * par_page: page_ * par_page]]
    return 200, {"results": tranche, "total_results": total, "page": page_, "per_page": par_page, "total_pages": -(-total // par_page)}
REQUETES_IGN = []
def rayon_iso(minutes, angle):
    if minutes == 60: return 70 if 110 <= angle <= 130 else 20
    return {15: 5, 30: 10, 45: 15}[minutes]
def anneau_iso(minutes):
    l = []
    for a in range(0, 360, 5):
        lat, lon = point_a(rayon_iso(minutes, a), a)
        l.append([round(lon, 6), round(lat, 6)])
    return l + [l[0]]
def dans_anneau(anneau, lon, lat):
    dedans = False
    for i in range(len(anneau)):
        x1, y1 = anneau[i - 1]; x2, y2 = anneau[i]
        if (y2 > lat) != (y1 > lat) and lon < (x1 - x2) * (lat - y2) / (y1 - y2) + x2:
            dedans = not dedans
    return dedans
# Les coordonnées gratuites simulées : quelques lieux OpenStreetMap et une ligne de la liste RGE. Requêtes notées.
REQUETES_COORD = []
def lieux_osm():
    jeune = [x for x in rayon_simule() if x["siren"] == SIREN_JEUNE][0]
    livraisons = [x for x in rayon_simule() if x["nom_complet"] == "LIVRAISONS EQUIPE TEST"][0]
    presque = [x for x in rayon_simule() if x["nom_complet"] == "PRESQUE DEUX ANS TEST"][0]
    cot0 = [x for x in grand_rayon() if x["nom_complet"] == "JEUNE COTENTIN 00 TEST"][0]
    pos = lambda x, d=0.0002: (float(x["matching_etablissements"][0]["latitude"]) + d, float(x["matching_etablissements"][0]["longitude"]))
    return [
        {"type": "node", "id": 1, "lat": pos(jeune)[0], "lon": pos(jeune)[1], "tags": {"name": "La Jeune Pousse", "ref:FR:SIRET": SIRET_JEUNE, "email": "bonjour@jeune-pousse.fr", "website": "www.jeune-pousse.fr"}},
        {"type": "node", "id": 2, "lat": pos(livraisons)[0], "lon": pos(livraisons)[1], "tags": {"name": "Livraisons Équipe", "phone": "+33 2 31 00 11 22"}},
        # Un leurre : un seul mot en commun avec « PRESQUE DEUX ANS TEST », il ne doit rien lui donner.
        {"type": "node", "id": 3, "lat": pos(presque)[0], "lon": pos(presque)[1], "tags": {"name": "Presque Rien", "phone": "02 31 99 99 99"}},
        {"type": "way", "id": 4, "center": {"lat": 49.30, "lon": -0.10}, "tags": {"name": "Autre Lieu", "phone": "0231000000"}},
        {"type": "node", "id": 5, "lat": pos(cot0)[0], "lon": pos(cot0)[1], "tags": {"ref:FR:SIRET": cot0["siren"] + "00010", "phone": "02 33 12 34 56"}},
    ]
def lignes_rge():
    deux = [x for x in rayon_simule() if x["nom_complet"] == "DEUX ADRESSES TEST"][0]
    cot1 = [x for x in grand_rayon() if x["nom_complet"] == "JEUNE COTENTIN 01 TEST"][0]
    return [{"siret": deux["siren"] + "00028", "nom_entreprise": "DEUX ADRESSES TEST", "telephone": "0231987654", "email": "devis@deux-adresses.fr", "site_internet": ""},
            {"siret": cot1["siren"] + "00010", "nom_entreprise": "JEUNE COTENTIN 01 TEST", "telephone": "02 33 98 76 54", "email": "", "site_internet": "cotentin01.fr"}]
def brancher_annuaire(contexte):
    rayon = rayon_simule()
    jeune = [x for x in rayon if x["siren"] == SIREN_JEUNE][0]
    discrete = entreprise(SIREN_OPPOSE, "SOCIETE DISCRETE TEST", "2024-02-01", diffusion="P")
    for etab in [discrete["siege"]] + discrete["matching_etablissements"]:
        for champ in ("adresse", "code_postal", "libelle_commune", "latitude", "longitude"):
            etab[champ] = "[NON-DIFFUSIBLE]"
    def annuaire(route):
        url = route.request.url
        q = parse_qs(urlparse(url).query)
        if "/near_point" in url and "lat=49.18" not in url:
            statut, corps = grand_annuaire(q)
            route.fulfill(status=statut, content_type="application/json", body=json.dumps(corps))
            return
        if "/near_point" in url:
            assert "lat=49.18" in url and "radius=10" in url, url
            page_, par_page = int(q["page"][0]), int(q["per_page"][0])
            assert page_ * par_page <= 10000, url
            limite = int(q.get("limite_matching_etablissements", ["10"])[0])
            PAGES_ANNUAIRE.append(page_)
            tranche = [dict(x, matching_etablissements=x["matching_etablissements"][:limite]) for x in rayon[(page_ - 1) * par_page: page_ * par_page]]
            total = min(len(rayon), 10000)
            corps = {"results": tranche, "total_results": total, "page": page_, "per_page": par_page, "total_pages": -(-total // par_page)}
        elif SIREN_JEUNE in url:
            corps = {"results": [jeune], "total_results": 1, "page": 1, "per_page": 1, "total_pages": 1}
        elif SIREN_OPPOSE in url:
            corps = {"results": [discrete], "total_results": 1, "page": 1, "per_page": 1, "total_pages": 1}
        else:
            corps = {"results": [], "total_results": 0, "page": 1, "per_page": 1, "total_pages": 0}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(corps))
    contexte.route("https://recherche-entreprises.api.gouv.fr/**", annuaire)
    def communes(route):
        nom = parse_qs(urlparse(route.request.url).query).get("nom", [""])[0].lower()
        ville = ({"nom": "Cherbourg-en-Cotentin", "codeDepartement": "50", "codesPostaux": ["50100"], "centre": {"type": "Point", "coordinates": [CHERBOURG[1], CHERBOURG[0]]}}
                 if "cherbourg" in nom else {"nom": "Caen", "codeDepartement": "14", "codesPostaux": ["14000"], "centre": {"type": "Point", "coordinates": [-0.3707, 49.1829]}})
        route.fulfill(status=200, content_type="application/json", body=json.dumps([ville]))
    contexte.route("https://geo.api.gouv.fr/**", communes)
    def overpass(route):
        REQUETES_COORD.append(("osm", route.request.method, route.request.post_data or ""))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"elements": lieux_osm()}))
    def ademe(route):
        REQUETES_COORD.append(("rge", route.request.method, route.request.url))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"total": 2, "results": lignes_rge()}))
    contexte.route("https://overpass-api.de/**", overpass)
    contexte.route("https://maps.mail.ru/**", overpass)
    contexte.route("https://data.ademe.fr/**", ademe)
    def ign(route):
        q = parse_qs(urlparse(route.request.url).query)
        REQUETES_IGN.append({k: v[0] for k, v in q.items()})
        minutes = int(float(q["costValue"][0]))
        route.fulfill(status=200, content_type="application/json", body=json.dumps({
            "point": q["point"][0], "resource": q["resource"][0], "costType": "time", "costValue": minutes, "profile": "car",
            "geometry": {"type": "Polygon", "coordinates": [anneau_iso(minutes)]}}))
    contexte.route("https://data.geopf.fr/**", ign)


def parcours_recherche(page, suffixe):
    choisir_role(page, "Apporteur d’affaires")
    page.locator(".onglets").get_by_text("Recherche").click()
    expect(page.get_by_role("heading", name="Trouver des entreprises", level=1)).to_be_visible()
    # La ville tapée en entier suffit, sans cliquer sur la proposition.
    PAGES_ANNUAIRE.clear(); REQUETES_COORD.clear()
    page.get_by_role("textbox", name="Ville").fill("caen")
    page.get_by_role("button", name="Chercher", exact=True).click()
    bilan = page.locator("#bilan-recherche")
    expect(bilan).to_have_text("L’annuaire compte 400 entreprises dans ce rayon, fermées comprises. 300 enseignes et réseaux passés, 70 entreprises examinées, 6 retenues dont 1 déjà prise ailleurs, 3 écartées d’office. Tout le rayon a été lu. 3 retenues ont un téléphone, un mail ou un site trouvé sur OpenStreetMap ou la liste RGE.")
    # Les coordonnées gratuites : par le SIRET noté sur OpenStreetMap, par le nom tout près, par la liste RGE ; le leurre ne donne rien.
    osm = [r for r in REQUETES_COORD if r[0] == "osm"]
    assert len(osm) == 1 and osm[0][1] == "POST" and "ref%3AFR%3ASIRET" in osm[0][2], REQUETES_COORD
    assert any(r[0] == "rge" and "geo_distance=-0.37070%2C49.18290%2C10km" in r[2].replace(",", "%2C") for r in REQUETES_COORD), REQUETES_COORD
    expect(page.locator("li", has_text="JEUNE POUSSE TEST").locator(".ligne-coord")).to_contain_text("bonjour@jeune-pousse.fr")
    expect(page.locator("li", has_text="JEUNE POUSSE TEST").locator(".ligne-coord")).to_contain_text("OpenStreetMap (SIRET)")
    expect(page.locator("li", has_text="LIVRAISONS EQUIPE TEST").locator(".ligne-coord a").first).to_have_attribute("href", "tel:0231001122")
    expect(page.locator("li", has_text="DEUX ADRESSES TEST").locator(".ligne-coord")).to_contain_text("Liste RGE (ADEME)")
    expect(page.locator("li", has_text="PRESQUE DEUX ANS TEST").locator(".ligne-coord")).to_have_count(0)
    for nom in ("JEUNE POUSSE TEST", "SECONDE POUSSE TEST", "DEUX ADRESSES TEST", "LIVRAISONS EQUIPE TEST", "PRESQUE DEUX ANS TEST", "DEJA SUIVIE TEST"):
        expect(page.get_by_text(nom, exact=True)).to_be_visible()
    for nom in ("RESEAU RECENT TEST", "DEMENAGEE TEST", "VIEILLE MAISON TEST", "SCI PATRIMOINE TEST", "HOLDING FAMILLE TEST", "COURSIER RAPIDE TEST"):
        expect(page.get_by_text(nom, exact=True)).to_have_count(0)
    # Les profils sans besoin sont écartés d'office, avec leur détail ; ceux qui emploient restent.
    ecartes = page.locator(".ecartes")
    expect(ecartes).to_contain_text("3 entreprises écartées d’office, des profils qui n’achètent presque jamais d’abonnement : SCI et locations immobilières (1), holdings et fonds (1), coursiers et vente à domicile (1). Celles qui emploient des salariés restent dans la liste.")
    # L'ordre : l'offre qui expire bientôt, puis les signes d'un local ou de personnel, puis la plus récente ; au bout, celle qu'un autre suit.
    lignes = page.locator(".recherche-zone .liste > li")
    expect(lignes).to_have_count(6)
    assert [lignes.nth(k).locator(".ligne-titre").inner_text() for k in range(6)] == ["PRESQUE DEUX ANS TEST", "JEUNE POUSSE TEST", "LIVRAISONS EQUIPE TEST", "DEUX ADRESSES TEST", "SECONDE POUSSE TEST", "DEJA SUIVIE TEST"]
    expect(lignes.nth(0).locator(".signes")).to_have_text(re.compile(r"^Offre jusqu.au \d{1,2}\s[a-zéû]+\.?\s\d{4}$"))
    expect(lignes.nth(1).locator(".signes")).to_have_text(re.compile(r"^Enseigne\s:\sLA JEUNE POUSSE\s*Emploie des salariés$"))
    expect(lignes.nth(2).locator(".signes")).to_have_text("Emploie des salariés")
    expect(lignes.nth(3).locator(".signes")).to_have_text(re.compile(r"^Local ouvert en [a-zéû]+\s\d{4}$"))
    expect(lignes.nth(4).locator(".signes")).to_have_count(0)
    # Un autre apporteur l'a appelée il y a trois jours : elle est marquée, sans bouton d'ajout ni nom de qui la suit.
    expect(lignes.nth(5).locator(".signes")).to_have_text("Déjà suivie par un autre apporteur")
    expect(lignes.nth(5).get_by_role("button", name="Ajouter", exact=True)).to_have_count(0)
    expect(lignes.nth(5)).not_to_contain_text("Julien")
    # Les afficher quand même, sans relire l'annuaire : en fin de liste, marqués ; puis les écarter de nouveau.
    pages_avant = len(PAGES_ANNUAIRE)
    ecartes.get_by_role("button", name="Les afficher quand même").click()
    expect(bilan).to_have_text("L’annuaire compte 400 entreprises dans ce rayon, fermées comprises. 300 enseignes et réseaux passés, 70 entreprises examinées, 9 retenues dont 1 déjà prise ailleurs. Tout le rayon a été lu. 3 retenues ont un téléphone, un mail ou un site trouvé sur OpenStreetMap ou la liste RGE.")
    expect(lignes).to_have_count(9)
    assert [lignes.nth(k).locator(".ligne-titre").inner_text() for k in range(5, 9)] == ["COURSIER RAPIDE TEST", "HOLDING FAMILLE TEST", "SCI PATRIMOINE TEST", "DEJA SUIVIE TEST"]
    expect(lignes.nth(7).locator(".signes")).to_have_text("Écartée d’habitude : SCI ou location immobilière")
    expect(ecartes).to_contain_text("Les 3 entreprises écartées d’habitude sont en fin de liste")
    expect(page.locator(".radar[aria-label]")).to_have_attribute("aria-label", re.compile(r"^Radar\s:\s9\sentreprises retenues"))
    ecartes.get_by_role("button", name="Les écarter").click()
    expect(lignes).to_have_count(6)
    expect(bilan).to_contain_text("6 retenues dont 1 déjà prise ailleurs, 3 écartées d’office.")
    assert len(PAGES_ANNUAIRE) == pages_avant, PAGES_ANNUAIRE
    expect(page.locator("li", has_text="DEUX ADRESSES TEST")).to_contain_text("Herouville-Saint-Clair")
    expect(page.get_by_text("Chloe Martin").first).to_be_visible()
    # Les enseignes sont sautées par dichotomie : les pages 2 à 8 et 10 ne sont jamais demandées.
    assert PAGES_ANNUAIRE[0] == 1 and set(PAGES_ANNUAIRE) <= {1, 9, 11, 12, 13, 14, 15, 16}, PAGES_ANNUAIRE
    assert len(PAGES_ANNUAIRE) == len(set(PAGES_ANNUAIRE)), PAGES_ANNUAIRE
    capture(page, f"40-recherche-{suffixe}")
    ligne = page.locator("li", has_text="JEUNE POUSSE TEST")
    ligne.get_by_role("button", name="Ajouter", exact=True).click()
    expect(page.get_by_text("Ajoutée au carnet. Son numéro s’affiche depuis sa fiche.")).to_be_visible()
    expect(ligne.get_by_role("link", name="Dans le carnet")).to_be_visible()
    google = ligne.get_by_role("link", name=re.compile("Google"))
    expect(google).to_have_attribute("target", "_blank")
    expect(google).to_have_attribute("href", re.compile(r"google\.com/search\?q=JEUNE%20POUSSE%20TEST%20Caen$"))
    expect(bilan).to_contain_text("6 retenues dont 1 déjà dans votre carnet et 1 déjà prise ailleurs, 3 écartées d’office.")
    # L'export Excel : toutes les retenues, numéros en texte, dates en dates, liens cliquables, la recherche dans une seconde feuille.
    with page.expect_download() as telechargement:
        page.get_by_role("button", name="Exporter en Excel").click()
    fichier = telechargement.value
    assert re.match(r"^Hiranali radar Caen 10 km \d{4}-\d{2}-\d{2}\.xlsx$", fichier.suggested_filename), fichier.suggested_filename
    # Le fichier téléchargé n'a pas d'extension : openpyxl le lit depuis la mémoire.
    classeur = openpyxl.load_workbook(io.BytesIO(pathlib.Path(fichier.path()).read_bytes()))
    assert classeur.sheetnames == ["Entreprises", "Recherche"], classeur.sheetnames
    feuille = classeur["Entreprises"]
    assert [c.value for c in feuille[1]][:8] == ["Entreprise", "Téléphone", "Mail", "Site web", "Source des coordonnées", "SIREN", "SIRET", "Créée le"], [c.value for c in feuille[1]]
    lignes = list(feuille.iter_rows(min_row=2, values_only=True))
    # Même ordre qu'à l'écran ; l'enseigne et les signes repérés en fin de tableau.
    assert [l[0] for l in lignes] == ["PRESQUE DEUX ANS TEST", "JEUNE POUSSE TEST", "LIVRAISONS EQUIPE TEST", "DEUX ADRESSES TEST", "SECONDE POUSSE TEST", "DEJA SUIVIE TEST"], lignes
    assert re.match(r"^Offre possible jusqu.au \d{1,2} [a-zéû]+\.? \d{4}$", str(lignes[0][22]).replace("\u00a0", " ")), lignes[0]
    assert lignes[5][22] == "Déjà suivie par un autre apporteur", lignes[5]
    jeune = lignes[1]
    assert jeune[5] == SIREN_JEUNE and isinstance(jeune[5], str), jeune
    assert isinstance(jeune[7], datetime) and isinstance(jeune[16], (int, float)) and jeune[18] == "Oui", jeune
    assert jeune[21] == "LA JEUNE POUSSE" and jeune[22] == "Enseigne, salariés", jeune
    assert re.match(r"^Local ouvert en [a-zéû]+ \d{4}$", str(lignes[3][22]).replace("\u00a0", " ")), lignes[3]
    assert lignes[4][21] in (None, "") and lignes[4][22] in (None, ""), lignes[4]
    assert str(feuille["T2"].value).startswith('=HYPERLINK("https://www.google.com/search?q='), feuille["T2"].value
    assert feuille.auto_filter.ref == "A1:Z7" and feuille.freeze_panes == "A2", (feuille.auto_filter.ref, feuille.freeze_panes)
    # La position de l'établissement et son code commune, en fin de tableau, pour Hiranali Terrain.
    assert [c.value for c in feuille[1]][23:] == ["Latitude", "Longitude", "Code commune"], [c.value for c in feuille[1]]
    assert isinstance(jeune[23], float) and isinstance(jeune[24], float) and 49 < jeune[23] < 50 and -1 < jeune[24] < 0 and jeune[25] == "14118", jeune
    # Les coordonnées : téléphone en texte lisible, mail et site cliquables, la source à côté.
    assert jeune[1] in (None, "") and jeune[2] == '=HYPERLINK("mailto:bonjour@jeune-pousse.fr","bonjour@jeune-pousse.fr")', jeune
    assert jeune[3] == '=HYPERLINK("https://www.jeune-pousse.fr","jeune-pousse.fr")' and jeune[4] == "OpenStreetMap (SIRET)", jeune
    deux = [l for l in lignes if l[0] == "DEUX ADRESSES TEST"][0]
    assert deux[1] == "02 31 98 76 54" and deux[4] == "Liste RGE (ADEME)", deux
    livraisons = [l for l in lignes if l[0] == "LIVRAISONS EQUIPE TEST"][0]
    assert livraisons[1] == "02 31 00 11 22" and livraisons[4] == "OpenStreetMap (nom et lieu)", livraisons
    assert [l for l in lignes if l[0] == "PRESQUE DEUX ANS TEST"][0][1] in (None, ""), lignes
    recherche = {r[0]: str(r[1]).replace("\u00a0", " ").replace("\u202f", " ") for r in classeur["Recherche"].iter_rows(values_only=True)}
    assert recherche["Ville"] == "Caen" and recherche["Rayon"] == "10 km" and recherche["Entreprises retenues"] == "6", recherche
    assert recherche["Profils écartés d’office"].startswith("3 écartés. Ce sont les SCI et locations immobilières"), recherche
    assert recherche["Coordonnées"].startswith("3 sur 6, reprises d’OpenStreetMap (© les contributeurs d’OpenStreetMap, licence ODbL) et de la liste des entreprises RGE"), recherche
    assert "Découpage" not in recherche, recherche
    # Avec la case, les enseignes et réseaux sont lus aussi. La lecture va seule jusqu'au bout ; on peut l'arrêter puis la reprendre.
    PAGES_ANNUAIRE.clear()
    # Les filtres sont rangés dans un panneau, résumés en une ligne.
    page.locator(".filtres-bouton").click()
    page.get_by_text("Inclure les enseignes et les entreprises à plusieurs établissements").click()
    page.get_by_role("button", name="Chercher", exact=True).click()
    # L'arrêt doit tomber pendant la lecture : on n'attend pas la fin du défilement vers le radar, l'annuaire simulé répond trop vite.
    page.get_by_role("button", name="Arrêter la recherche").dispatch_event("click")
    expect(bilan).to_contain_text("Recherche arrêtée à votre demande.")
    assert len(set(PAGES_ANNUAIRE)) < 16, PAGES_ANNUAIRE
    page.get_by_role("button", name="Reprendre la recherche").click()
    expect(bilan).to_have_text("L’annuaire compte 400 entreprises dans ce rayon, fermées comprises. 370 entreprises examinées, 7 retenues dont 1 déjà dans votre carnet et 1 déjà prise ailleurs, 3 écartées d’office. Tout le rayon a été lu. 3 retenues ont un téléphone, un mail ou un site trouvé sur OpenStreetMap ou la liste RGE.")
    # Les coordonnées de ce rayon sont déjà connues : pas de seconde requête aux sources.
    assert len([r for r in REQUETES_COORD if r[0] == "osm"]) == 1, REQUETES_COORD
    expect(page.locator("li", has_text="RESEAU RECENT TEST")).to_contain_text("3 établissements")
    assert sorted(set(PAGES_ANNUAIRE))[:15] == list(range(1, 16)), PAGES_ANNUAIRE
    assert len(PAGES_ANNUAIRE) == len(set(PAGES_ANNUAIRE)), PAGES_ANNUAIRE
    # Pas de doublon : l'ajout en série saute celle qui est déjà au carnet.
    # L'ajout en série laisse de côté celle qu'un autre apporteur suit.
    page.get_by_role("button", name="Ajouter les 5 au carnet").click()
    expect(page.get_by_text("5 fiches ajoutées au carnet.")).to_be_visible()
    expect(page.get_by_role("link", name="Dans le carnet")).to_have_count(6)
    page.get_by_role("link", name="Voir ma liste à appeler").click()
    expect(page.get_by_role("heading", name="Carnet", level=1)).to_be_visible()
    expect(page.get_by_text("JEUNE POUSSE TEST")).to_be_visible()
    expect(page.get_by_text("Fleurs de Saison")).to_have_count(0)
    # Les fiches closes (ici, une entreprise qui ne veut plus être appelée) sont repliées en bas du carnet.
    expect(page.locator(".carnet-repli-closes")).to_contain_text("Auto-École Horizon")
    # La file à appeler : la recommandée, puis les offres qui expirent, la plus proche d'abord.
    a_appeler = page.locator(".carnet-groupe", has_text="À appeler").locator(".ligne-titre")
    expect(a_appeler.nth(0)).to_have_text("Optique Lumière")
    expect(a_appeler.nth(1)).to_have_text("PRESQUE DEUX ANS TEST")
    expect(a_appeler.nth(2)).to_have_text("Cabinet Lefèvre")
    expect(page.locator(".carnet-groupe li", has_text="Optique Lumière")).to_contain_text("Recommandée par Pharmacie du Port")
    expect(page.locator(".carnet-groupe li", has_text="Cabinet Lefèvre")).to_contain_text("Offre jusqu’au")
    # Repliées en bas : l'injoignable du moment (cinq essais sans réponse à des moments différents), celle qu'un autre suit.
    expect(page.locator(".carnet-repli-injoignables")).to_contain_text("Imprimerie Exemple")
    expect(page.locator(".carnet-repli-ailleurs")).to_contain_text("Menuiserie Exemple")
    expect(page.locator(".carnet-groupe", has_text="À appeler")).not_to_contain_text("Imprimerie Exemple")
    capture(page, f"46-carnet-file-{suffixe}")
    # Le numéro de la fiche Google en un geste, montré sans être enregistré (en démonstration : un numéro fictif, dit comme tel).
    page.get_by_role("link", name=re.compile("SECONDE POUSSE TEST")).first.click()
    expect(page.get_by_role("heading", name="SECONDE POUSSE TEST", level=1)).to_be_visible()
    expect(page.locator(".md-detail").get_by_role("link", name="Google", exact=True)).to_be_visible()
    page.get_by_role("button", name="Afficher le numéro").click()
    numero = page.locator(".md-detail .numero-appel")
    expect(numero).to_have_text(re.compile(r"06\s39\s98\s\d\d\s\d\d"))
    expect(numero).to_have_attribute("href", re.compile(r"^tel:063998\d{4}$"))
    expect(page.get_by_text("Démonstration : numéro fictif, aucune recherche Google.")).to_be_visible()
    expect(page.get_by_text("Ce numéro n’est pas enregistré : Google ne le permet pas.", exact=False)).to_be_visible()
    expect(page.get_by_role("button", name="Afficher le numéro")).to_be_hidden()
    expect(page.get_by_label("Téléphone", exact=True)).to_have_value("")
    capture(page, f"44-numero-fiche-{suffixe}")
    # Dans le guide d'appel aussi, à la place de « Ajouter un téléphone ».
    page.get_by_role("link", name="Guide d’appel").click()
    expect(page.get_by_role("link", name="ou saisir un numéro")).to_be_visible()
    expect(page.get_by_role("link", name="Ajouter un téléphone")).to_be_hidden()
    page.get_by_role("button", name="Afficher le numéro").click()
    expect(page.locator(".numero-appel")).to_have_attribute("href", re.compile(r"^tel:063998\d{4}$"))
    expect(page.locator(".guide-sans-numero")).to_be_hidden()
    capture(page, f"45-numero-guide-{suffixe}")
    # Pendant le guide, la barre d'onglets se retire : on revient au carnet par son adresse.
    page.goto(URL + "#/carnet")
    expect(page.get_by_role("heading", name="Carnet", level=1)).to_be_visible()
    page.goto(URL + "#/demarrer")
    expect(page.get_by_role("heading", name="Prise en main", level=1)).to_be_visible()
    page.get_by_text("4. Les questions clés").click()
    expect(page.get_by_text("Un commercial de l’opérateur le suit-il personnellement ?")).to_be_visible()
    capture(page, f"43-prise-en-main-{suffixe}")

    page.goto(URL + "#/fiche/nouvelle")
    page.get_by_label("SIREN ou SIRET").fill("123456789")
    expect(page.get_by_text("Ce numéro ne passe pas le contrôle")).to_be_visible()
    # Diffusion partielle : on prévient, et rien de masqué n'entre dans la fiche.
    page.get_by_label("SIREN ou SIRET").fill(SIREN_OPPOSE)
    expect(page.get_by_text("SOCIETE DISCRETE TEST s’est opposée à la prospection commerciale. Ne l’appelez pas.")).to_be_visible()
    expect(page.get_by_label("Ville")).to_have_value("")
    expect(page.get_by_label("Entreprise", exact=True)).to_have_value("")
    page.get_by_label("SIREN ou SIRET").fill(SIRET_JEUNE)
    expect(page.get_by_text("Vérifié : JEUNE POUSSE TEST, active")).to_be_visible()
    expect(page.get_by_label("Entreprise", exact=True)).to_have_value("JEUNE POUSSE TEST")
    expect(page.get_by_label("Ville")).to_have_value("Caen")
    expect(page.get_by_label("Activité")).to_have_value("Travaux de menuiserie bois et PVC")
    capture(page, f"41-siret-{suffixe}")
    # Déjà au carnet par la recherche : la saisie ouvre la fiche existante au lieu d'en créer une seconde.
    page.get_by_label("Téléphone", exact=True).fill("02 31 45 67 89")
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_text("Cette entreprise était déjà dans votre carnet : voici sa fiche, complétée.")).to_be_visible()
    expect(page.get_by_role("heading", name="JEUNE POUSSE TEST", level=1)).to_be_visible()
    expect(page.get_by_role("link", name="Appeler", exact=True)).to_have_attribute("href", re.compile("0231456789"))
    expect(page.get_by_role("link", name="Google", exact=True)).to_have_attribute("target", "_blank")
    page.locator(".onglets").get_by_text("Carnet").click()
    expect(page.get_by_text("JEUNE POUSSE TEST", exact=True)).to_have_count(1)
    page.keyboard.press("Control+k")
    page.get_by_label("Chercher", exact=True).fill("jeune")
    expect(page.locator(".palette-item").first).to_contain_text("JEUNE POUSSE TEST")
    capture(page, f"42-palette-{suffixe}")
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", name="JEUNE POUSSE TEST", level=1)).to_be_visible()


def parcours_decoupe(page, suffixe):
    choisir_role(page, "Apporteur d’affaires")
    page.locator(".onglets").get_by_text("Recherche").click()
    expect(page.get_by_role("heading", name="Trouver des entreprises", level=1)).to_be_visible()
    GRAND_VIOLATIONS.clear()
    page.locator(".filtres-bouton").click()
    page.get_by_role("group", name="Rayon autour de la ville").get_by_role("button", name="40 km").click()
    page.get_by_role("textbox", name="Ville").fill("Cherbourg-en-Cotentin")
    page.get_by_role("button", name="Chercher", exact=True).click()
    bilan = page.locator("#bilan-recherche")
    # Le cas qui bloquait : les 10 000 premières entreprises du rayon sont toutes des enseignes. Le radar découpe et lit tout.
    expect(bilan).to_contain_text("tout le rayon a été lu", timeout=240000)
    # Puis les coordonnées gratuites, une fois la lecture finie.
    expect(bilan).to_contain_text("un téléphone, un mail ou un site", timeout=30000)
    texte = bilan.inner_text().replace("\u00a0", " ").replace("\u202f", " ")
    assert texte.startswith("L’annuaire compte plus de 10 000 entreprises dans ce rayon, fermées comprises. Plus de "), texte
    assert "61 retenues" in texte and "par secteur, par activité et par zone" in texte, texte
    assert "2 retenues ont un téléphone, un mail ou un site" in texte, texte
    assert not GRAND_VIOLATIONS, GRAND_VIOLATIONS
    capture(page, f"47-recherche-decoupee-{suffixe}")
    with page.expect_download() as telechargement:
        page.get_by_role("button", name="Exporter en Excel").click()
    fichier = telechargement.value
    assert re.match(r"^Hiranali radar Cherbourg-en-Cotentin 40 km \d{4}-\d{2}-\d{2}\.xlsx$", fichier.suggested_filename), fichier.suggested_filename
    classeur = openpyxl.load_workbook(io.BytesIO(pathlib.Path(fichier.path()).read_bytes()))
    lignes = list(classeur["Entreprises"].iter_rows(min_row=2, values_only=True))
    noms = [l[0] for l in lignes]
    # Toutes les jeunes du rayon, une seule fois chacune ; celle à 42 km n'y est pas.
    assert len(noms) == len(set(noms)) == 61 and set(noms) == set(GRAND_JEUNES), sorted(set(GRAND_JEUNES) ^ set(noms))
    assert max(l[16] for l in lignes) <= 40, max(l[16] for l in lignes)
    cot0 = [l for l in lignes if l[0] == "JEUNE COTENTIN 00 TEST"][0]
    cot1 = [l for l in lignes if l[0] == "JEUNE COTENTIN 01 TEST"][0]
    assert cot0[1] == "02 33 12 34 56" and cot0[4] == "OpenStreetMap (SIRET)", cot0
    assert cot1[1] == "02 33 98 76 54" and cot1[3] == '=HYPERLINK("https://cotentin01.fr","cotentin01.fr")' and cot1[4] == "Liste RGE (ADEME)", cot1
    recherche = {r[0]: str(r[1]).replace("\u00a0", " ").replace("\u202f", " ") for r in classeur["Recherche"].iter_rows(values_only=True)}
    assert recherche["Rayon"] == "40 km" and recherche["Lecture"] == "tout le rayon a été lu", recherche
    assert recherche["Découpage"].startswith("L’annuaire n’ouvre que 10 000 entreprises par recherche : la lecture a été découpée en "), recherche
    # Les numéros manquants : Google Maps (Outscraper) d'abord, puis PagesJaunes (Apify) pour ce qui manque encore.
    # En démonstration, des numéros fictifs dits comme tels, sans appel.
    bloc = page.locator(".payant-zone")
    expect(bloc).to_contain_text("59 retenues n’ont pas de téléphone")
    expect(bloc).to_contain_text("Google Maps (Outscraper) les cherche d’abord, puis PagesJaunes (Apify) celles qui manquent encore.")
    expect(bloc).to_contain_text("PagesJaunes (Apify), ce mois-ci : 4 recherches sur 300 permises")
    expect(bloc).to_contain_text("Démonstration : numéros fictifs, aucun appel à Outscraper ni à Apify.")
    bloc.get_by_role("button", name="Chercher les 59 numéros manquants").click()
    expect(bilan).to_contain_text("PagesJaunes via Apify :", timeout=90000)
    texte = bilan.inner_text().replace("\u00a0", " ").replace("\u202f", " ")
    trouves = re.search(r"Google Maps via Outscraper : (\d+) numéros trouvés sur 59 entreprises cherchées", texte)
    assert trouves and 20 <= int(trouves.group(1)) <= 59, texte
    reste = 59 - int(trouves.group(1))
    pj = re.search(r"PagesJaunes via Apify : (\d+) numéros? trouvés? sur (\d+) entreprises? cherchées?", texte)
    assert pj and int(pj.group(2)) == reste and 0 < int(pj.group(1)) < reste, texte
    expect(page.locator(".ligne-coord", has_text="Démonstration : numéro fictif (Google Maps via Outscraper)").first).to_be_visible()
    expect(page.locator(".ligne-coord", has_text="Démonstration : numéro fictif (PagesJaunes via Apify)").first).to_be_visible()
    # Plus rien à chercher : le bouton disparaît, le bilan des deux sources reste.
    expect(bloc.get_by_role("button", name=re.compile("Chercher"))).to_have_count(0)
    with page.expect_download() as telechargement:
        page.get_by_role("button", name="Exporter en Excel").click()
    classeur2 = openpyxl.load_workbook(io.BytesIO(pathlib.Path(telechargement.value.path()).read_bytes()))
    lignes2 = list(classeur2["Entreprises"].iter_rows(min_row=2, values_only=True))
    gm = [l for l in lignes2 if l[4] and "Démonstration : numéro fictif (Google Maps via Outscraper)" in l[4]]
    pjl = [l for l in lignes2 if l[4] and "Démonstration : numéro fictif (PagesJaunes via Apify)" in l[4]]
    assert len(gm) == int(trouves.group(1)) and all(re.match(r"^02 33 \d\d \d\d 00$", l[1]) for l in gm), gm[:3]
    assert len(pjl) == int(pj.group(1)) and all(re.match(r"^02 31 \d\d \d\d 00$", l[1]) for l in pjl), pjl[:3]
    recherche2 = {r[0]: str(r[1]).replace("\u00a0", " ").replace("\u202f", " ") for r in classeur2["Recherche"].iter_rows(values_only=True)}
    assert "de Google Maps via Outscraper (" in recherche2["Coordonnées"] and "et de PagesJaunes via Apify (" in recherche2["Coordonnées"], recherche2["Coordonnées"]


def parcours_temps(page, suffixe):
    choisir_role(page, "Apporteur d’affaires")
    page.locator(".onglets").get_by_text("Recherche").click()
    expect(page.get_by_role("heading", name="Trouver des entreprises", level=1)).to_be_visible()
    GRAND_VIOLATIONS.clear(); REQUETES_IGN.clear()
    page.locator(".filtres-bouton").click()
    # Les deux façons de dire la zone, l'une ou l'autre.
    page.get_by_role("group", name="Temps de route en voiture").get_by_role("button", name="1 h", exact=True).click()
    expect(page.get_by_role("group", name="Rayon autour de la ville").locator("[aria-pressed=true]")).to_have_count(0)
    expect(page.locator(".filtres-resume")).to_contain_text("1 h de route")
    for libelle in ("15 min", "30 min", "45 min", "1 h", "1 h 30", "2 h"):
        expect(page.get_by_role("group", name="Temps de route en voiture").get_by_role("button", name=libelle, exact=True)).to_be_visible()
    page.get_by_role("textbox", name="Ville").fill("Cherbourg-en-Cotentin")
    page.get_by_role("button", name="Chercher", exact=True).click()
    bilan = page.locator("#bilan-recherche")
    expect(bilan).to_contain_text(re.compile(r"toute\s+la\s+zone\s+a\s+été\s+lue", re.I), timeout=240000)
    expect(bilan).to_contain_text("un téléphone, un mail ou un site", timeout=30000)
    texte = bilan.inner_text().replace("\u00a0", " ").replace("\u202f", " ")
    cercles = re.match(r"^Zone à 1 h de route en voiture \(calcul de l’IGN\) : jusqu’à 72 km à vol d’oiseau, lue en (\d+) cercles de l’annuaire\.", texte)
    assert cercles and int(cercles.group(1)) >= 2, texte
    assert not GRAND_VIOLATIONS, GRAND_VIOLATIONS
    # Une zone par palier, jusqu'au temps choisi, en voiture, en minutes, au départ du centre de la ville.
    assert sorted(int(float(q["costValue"])) for q in REQUETES_IGN) == [15, 30, 45, 60], REQUETES_IGN
    assert all(q["resource"] == "bdtopo-valhalla" and q["costType"] == "time" and q["timeUnit"] == "minute" and q["profile"] == "car"
               and q["point"] == "%.6f,%.6f" % (CHERBOURG[1], CHERBOURG[0]) for q in REQUETES_IGN), REQUETES_IGN
    expect(page.locator(".radar-lieu")).to_contain_text("1 h de route en voiture")
    capture(page, f"48-recherche-temps-{suffixe}")
    with page.expect_download() as telechargement:
        page.get_by_role("button", name="Exporter en Excel").click()
    fichier = telechargement.value
    assert re.match(r"^Hiranali radar Cherbourg-en-Cotentin 1 h de route \d{4}-\d{2}-\d{2}\.xlsx$", fichier.suggested_filename), fichier.suggested_filename
    classeur = openpyxl.load_workbook(io.BytesIO(pathlib.Path(fichier.path()).read_bytes()))
    entete = [c.value for c in classeur["Entreprises"][1]]
    assert entete[16:18] == ["Distance (km)", "Temps de route"], entete
    lignes = list(classeur["Entreprises"].iter_rows(min_row=2, values_only=True))
    noms = [l[0] for l in lignes]
    # Exactement les jeunes dont l'établissement est dans la zone d'1 h : la pointe vers le sud-est comprise.
    zone = anneau_iso(60)
    attendues = {x["nom_complet"] for x in grand_rayon() if x["nom_complet"] in GRAND_JEUNES and dans_anneau(zone, x["_lon"], x["_lat"])}
    assert len(noms) == len(set(noms)) and set(noms) == attendues, sorted(set(noms) ^ attendues)
    assert "JEUNE LIMITE TEST" not in noms and "JEUNE HORS RAYON TEST" not in noms, noms
    par_nom = {l[0]: l for l in lignes}
    assert par_nom["JEUNE COTENTIN 00 TEST"][17] == "moins de 15 min" and par_nom["JEUNE COTENTIN 01 TEST"][17] == "45 min à 1 h", (par_nom["JEUNE COTENTIN 00 TEST"], par_nom["JEUNE COTENTIN 01 TEST"])
    assert par_nom["JEUNE COTENTIN 00 TEST"][1] == "02 33 12 34 56", par_nom["JEUNE COTENTIN 00 TEST"]
    recherche = {r[0]: str(r[1]).replace("\u00a0", " ").replace("\u202f", " ") for r in classeur["Recherche"].iter_rows(values_only=True)}
    assert recherche["Zone"].startswith("Jusqu’à 1 h de route en voiture depuis Cherbourg-en-Cotentin (isochrone de l’IGN"), recherche
    assert "Rayon" not in recherche, recherche
    # Revenir aux kilomètres : le temps de route se désélectionne.
    page.locator(".filtres-bouton").click()
    page.get_by_role("group", name="Rayon autour de la ville").get_by_role("button", name="40 km").click()
    expect(page.get_by_role("group", name="Temps de route en voiture").locator("[aria-pressed=true]")).to_have_count(0)
    expect(page.locator(".filtres-resume")).to_contain_text("40 km")


def parcours_jeu(page, suffixe):
    choisir_role(page, "Apporteur d’affaires")
    heros = page.get_by_role("link", name=re.compile("Ma progression : niveau 5, Apporteur confirmé. 3 975 XP"))
    expect(heros).to_be_visible()
    expect(heros).to_contain_text("Série de 6 jours")
    heros.click()
    expect(page.get_by_role("heading", name="Progression", level=1)).to_be_visible()
    # Les défis du jour sont ici, sous le niveau
    expect(page.get_by_role("heading", name="Défis du jour")).to_be_visible()
    expect(page.locator(".defi").first).to_contain_text("4/10")
    expect(page.get_by_role("heading", name="Ce qui rapporte des points")).to_be_visible()
    expect(page.locator(".niveaux li.ici")).to_contain_text("Apporteur confirmé")
    expect(page.locator(".medailles-grille .medaille")).to_have_count(12)
    capture(page, f"50-progression-{suffixe}")
    page.get_by_role("button", name="5 appels", exact=True).click()
    expect(page.locator(".anneau")).to_contain_text("sur 5 appels")
    page.get_by_role("button", name="10 appels", exact=True).click()
    expect(page.locator(".anneau")).to_contain_text("sur 10 appels")

    # Une fiche de plus dans la mission, puis trois appels sans réponse : la fiche suivante s'ouvre seule, et le palier tombe.
    page.goto(URL + "#/missions")
    page.get_by_role("link", name="Jeunes entreprises : télécoms et internet").first.click()
    page.get_by_role("link", name="Prospecter pour cette mission").click()
    page.get_by_label("Entreprise", exact=True).fill("Chaîne Test")
    page.get_by_label("Contact", exact=True).fill("Inès Morel")
    page.get_by_label("Téléphone", exact=True).fill("06 39 98 44 55")
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_role("heading", name="Chaîne Test", level=1)).to_be_visible()
    expect(page.locator(".xp-vol")).to_contain_text("+5 XP")
    page.locator(".onglets").get_by_text("Carnet").click()
    page.get_by_role("link", name="Cabinet Lefèvre").click()
    page.get_by_role("link", name="Guide d’appel").click()
    # Avant de composer : l'offre des moins de deux ans tombe dans deux mois, c'est un vrai délai.
    expect(page.locator(".notes-appel")).to_contain_text("Offre encore possible jusqu’au")
    # La suivante vient de la file rangée : la recommandée passe avant la fiche qu'on vient de créer.
    for ici, suivante in (("Cabinet Lefèvre", "Optique Lumière"), ("Optique Lumière", "Cabinet Lefèvre"), ("Cabinet Lefèvre", "Optique Lumière")):
        expect(page.get_by_role("heading", name=ici, level=1)).to_be_visible()
        expect(page.get_by_role("heading", name="Se présenter")).to_be_visible()
        page.get_by_role("button", name="Noter l’issue de l’appel").click()
        page.get_by_role("button", name=re.compile("Pas de réponse")).click()
        expect(page.get_by_text("Essai noté. Fiche suivante : " + suivante + ".").last).to_be_visible()
        expect(page.get_by_role("heading", name=suivante, level=1)).to_be_visible()
    # Pendant l'appel, les onglets se retirent : on revient à l'accueil par la marque.
    page.get_by_role("link", name="Hiranali, accueil").click()
    sacre = page.locator("dialog.sacre")
    expect(sacre.get_by_text("Niveau 6 atteint")).to_be_visible()
    expect(sacre.get_by_role("heading", name="Faiseur d’affaires")).to_be_visible()
    page.wait_for_timeout(1300)
    page.screenshot(path=str(CAPTURES / f"51-niveau-{suffixe}.png"))
    sacre.get_by_role("button", name="Continuer").click()
    expect(sacre).to_have_count(0)
    expect(page.locator(".ligne-progression")).to_contain_text("Faiseur d’affaires")
    page.goto(URL + "#/progression")
    expect(page.locator(".defi").first).to_contain_text("7/10")

    # Un lead neuf : les points et les confettis, pas pour un doublon
    page.goto(URL + "#/transmettre")
    expect(page.get_by_role("heading", name="Transmettre un lead", level=1)).to_be_visible()
    page.get_by_label("Entreprise", exact=True).fill("Atelier Neuf")
    page.get_by_label("Contact", exact=True).fill("Léa Roy")
    page.get_by_label("Téléphone", exact=True).fill("06 39 98 55 44")
    page.get_by_label("Quand le rappeler ?").fill("Jeudi vers 14 h")
    page.get_by_role("tab", name="Non", exact=True).click()
    page.get_by_role("group", name=re.compile("commercial de l.opérateur le suit-il")).get_by_role("button", name="Non", exact=True).click()
    page.get_by_label("Le besoin").fill("Une ligne fixe et la fibre pour l’ouverture de l’atelier.")
    page.locator('label.case input[type="checkbox"]').check()
    page.get_by_role("button", name="Transmettre le lead").click()
    expect(page.get_by_role("heading", name="Lead transmis")).to_be_visible()
    expect(page.get_by_text("Rappel promis")).to_be_visible()
    expect(page.locator(".xp-gain")).to_have_text("+20 XP")
    # La preuve est demandée, puis signée sous les yeux de l'apporteur
    expect(page.locator(".preuve-attente")).to_contain_text("Qualifiée eIDAS, signée le", timeout=9000)
    page.wait_for_timeout(650)
    page.screenshot(path=str(CAPTURES / f"52-lead-transmis-{suffixe}.png"))
    # Une recommandation, notée dans la fenêtre : la fiche passe en tête de la file, avec la consigne de citer.
    fen = page.locator("dialog", has_text="Lead transmis")
    fen.get_by_role("button", name="On m’en recommande un").click()
    fen.get_by_label("Entreprise recommandée").fill("Boulangerie Voisine")
    fen.get_by_label("Dirigeant").fill("Marc Voisin")
    fen.get_by_text("La personne accepte que je la cite").click()
    fen.get_by_role("button", name="Ajouter au carnet").click()
    expect(fen.get_by_text("Boulangerie Voisine passe en tête de votre liste à appeler.")).to_be_visible()
    capture(page, f"54-recommandation-{suffixe}")
    page.get_by_role("button", name="Voir mes leads").click()
    expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()
    page.goto(URL + "#/carnet")
    premiere = page.locator(".carnet-groupe", has_text="À appeler").locator("li").first
    expect(premiere.locator(".ligne-titre")).to_have_text("Boulangerie Voisine")
    expect(premiere).to_contain_text("Recommandée par Atelier Neuf")
    premiere.get_by_role("link").click()
    page.get_by_role("link", name="Guide d’appel").click()
    expect(page.locator(".notes-appel")).to_contain_text("Recommandée par Léa Roy (Atelier Neuf), qui accepte d’être citée. Commencez par là : « Léa Roy m’a conseillé de vous appeler. »")
    page.goto(URL + "#/progression")
    expect(page.locator(".defi").nth(2)).to_contain_text("Fait")


def parcours_rappel(page, suffixe):
    # Les raccourcis de rappel tombent sur une heure d'appel : le mardi 8 décembre à 11 h, « Lundi 10 h » vise le 14.
    choisir_role(page, "Apporteur d’affaires")
    page.locator(".onglets").get_by_text("Carnet").click()
    page.get_by_role("link", name="Cabinet Lefèvre").click()
    page.get_by_role("link", name="Guide d’appel").click()
    expect(page.get_by_role("heading", name="Cabinet Lefèvre", level=1)).to_be_visible()
    page.get_by_role("button", name="Noter l’issue de l’appel").click()
    page.get_by_role("button", name=re.compile("^À rappeler")).click()
    dlg = page.locator("dialog", has_text="Quand rappeler ?")
    expect(dlg.locator(".puce")).to_have_text(["Dans 2 h", "Demain 9 h", "Demain 14 h", "Lundi 10 h"])
    dlg.get_by_role("button", name="Lundi 10 h").click()
    expect(dlg.locator('input[type="datetime-local"]')).to_have_value("2026-12-14T10:00")
    capture(page, f"53-rappel-{suffixe}")
    dlg.get_by_role("button", name="Annuler").click()
    expect(dlg).to_have_count(0)


def parcours_intraitable(page, suffixe):
    # Un commercial de l'opérateur suit déjà l'entreprise : l'issue clôt la fiche, qui quitte la file.
    choisir_role(page, "Apporteur d’affaires")
    page.locator(".onglets").get_by_text("Carnet").click()
    page.get_by_role("link", name="Cabinet Lefèvre").click()
    page.get_by_role("link", name="Guide d’appel").click()
    expect(page.get_by_role("heading", name="Cabinet Lefèvre", level=1)).to_be_visible()
    page.get_by_role("button", name="Noter l’issue de l’appel").click()
    dlg = page.locator("dialog", has_text="Comment s’est passé l’appel ?")
    expect(dlg.get_by_role("button", name=re.compile("^Suivie par un commercial de l’opérateur"))).to_be_visible()
    capture(page, f"54-issue-intraitable-{suffixe}")
    dlg.get_by_role("button", name="Fermer", exact=True).click()
    expect(dlg).to_have_count(0)
    page.get_by_role("tab", name="Questions").click()
    groupe = page.get_by_role("group", name=re.compile("commercial de l.opérateur le suit-il"))
    groupe.get_by_role("button", name="Oui", exact=True).click()
    expect(page.get_by_text("Suivie par un commercial de l’opérateur : lead intraitable pour Télécoms Exemple.")).to_be_visible()
    capture(page, f"55-question-intraitable-{suffixe}")
    page.get_by_role("button", name="Clore la fiche").click()
    expect(page.get_by_text("Fiche close : intraitable pour Télécoms Exemple.")).to_be_visible()
    # Sans recharger la page : la démonstration repartirait de zéro.
    page.evaluate("location.hash = '#/carnet'")
    closes = page.locator(".carnet-repli-closes")
    closes.locator("summary").click()
    expect(closes.locator(".ligne", has_text="Cabinet Lefèvre")).to_contain_text("Intraitable")


def parcours_droits(page, suffixe):
    choisir_role(page, "La société")
    page.locator(".onglets").get_by_text("Accès").click()
    expect(page.get_by_role("heading", name="Accès et droits", level=1)).to_be_visible()
    expect(page.get_by_text("Nadia Benali (vous)")).to_be_visible()
    expect(page.get_by_role("heading", name="Qui peut faire quoi")).to_be_visible()
    lina = page.locator(".acces-ligne", has_text="Lina Moreau")
    expect(lina).to_contain_text("Mot de passe provisoire")
    expect(lina).to_contain_text("Aucune connexion pour l’instant")
    capture(page, f"60-acces-{suffixe}")

    # Un droit se change sur place ; tout donner demande confirmation.
    page.get_by_label("Droit de Lina Moreau").select_option("lecture")
    expect(page.get_by_text("Droit de Lina Moreau : Lecture.")).to_be_visible()
    page.get_by_label("Droit de Lina Moreau").select_option("complet")
    expect(page.get_by_role("heading", name="Tous les droits pour Lina Moreau ?")).to_be_visible()
    page.locator("dialog").get_by_role("button", name="Annuler").click()
    expect(page.get_by_label("Droit de Lina Moreau")).to_have_value("lecture")

    # Les missions d'un apporteur.
    page.get_by_role("button", name=re.compile("Missions de Julien Morel")).click()
    dlg = page.locator("dialog")
    expect(dlg.get_by_role("heading", name="Missions de Julien Morel")).to_be_visible()
    capture(page, f"61-acces-missions-{suffixe}")
    dlg.get_by_text("Toutes les missions, y compris les prochaines").click()
    dlg.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_text("Missions de Julien Morel : Toutes les missions.")).to_be_visible()

    # Couper un accès en deux temps, puis le rétablir.
    page.locator(".acces-ligne", has_text="Sarah Haddad").get_by_role("button", name="Couper l’accès").click()
    page.locator(".acces-ligne", has_text="Sarah Haddad").get_by_role("button", name="Confirmer la coupure").click()
    expect(page.get_by_text("Accès coupé : Sarah Haddad")).to_be_visible()
    expect(page.locator(".acces-ligne", has_text="Sarah Haddad")).to_contain_text("Accès coupé")
    page.locator(".acces-ligne", has_text="Sarah Haddad").get_by_role("button", name="Rétablir l’accès").click()
    expect(page.get_by_text("Accès rétabli pour Sarah Haddad.")).to_be_visible()

    # Donner l'accès : Gestion par défaut pour la société, un mot de passe provisoire, aucun mail.
    page.get_by_role("button", name="Donner l’accès", exact=True).click()
    dlg = page.locator("dialog")
    dlg.get_by_label("Rôle").select_option("admin")
    expect(dlg.get_by_label("Droit")).to_have_value("gestion")
    expect(dlg.get_by_text("Ne voit pas l’argent")).to_be_visible()
    dlg.get_by_label("Adresse mail").fill("paul@example.com")
    dlg.get_by_label("Prénom et nom").fill("Paul Renard")
    capture(page, f"62-donner-acces-{suffixe}")
    dlg.get_by_role("button", name="Créer l’accès").click()
    expect(page.get_by_role("heading", name="Accès prêt")).to_be_visible()
    message = page.get_by_label("Message à transmettre").input_value()
    assert "Mot de passe provisoire" in message and "code" not in message.lower(), message
    expect(page.locator('dialog a[href^="mailto:"]')).to_have_count(0)
    page.get_by_role("button", name="Fermer", exact=True).last.click()
    expect(page.get_by_label("Droit de Paul Renard")).to_have_value("gestion")

    # Le client télécoms se renomme depuis sa mission ; une mission sans lead se supprime, puis son client.
    page.locator(".onglets").get_by_text("Missions").click()
    page.get_by_role("link", name=re.compile("Jeunes entreprises : télécoms et internet")).first.click()
    expect(page.get_by_role("heading", name="Fermer la mission")).to_be_visible()
    page.get_by_role("button", name="Renommer « Télécoms Exemple »").click()
    page.get_by_label("Nom du client").fill("Télécoms Exemple Ouest")
    page.locator("dialog").get_by_role("button", name="Renommer").click()
    expect(page.get_by_text("Client renommé : Télécoms Exemple Ouest.")).to_be_visible()
    expect(page.locator(".entete-page .sous")).to_have_text("Télécoms Exemple Ouest")
    capture(page, f"63-mission-client-{suffixe}")
    page.locator(".onglets").get_by_text("Missions").click()
    expect(page.get_by_text("Télécoms Exemple Ouest").first).to_be_visible()
    page.get_by_role("link", name=re.compile("Assurance des artisans du bâtiment")).click()
    expect(page.get_by_text("Elle n’a reçu aucun lead")).to_be_visible()
    page.get_by_role("button", name="Supprimer la mission").click()
    page.locator("dialog").get_by_role("button", name="Supprimer la mission").click()
    expect(page.get_by_text("Mission supprimée.")).to_be_visible()
    expect(page.get_by_role("link", name=re.compile("Assurance des artisans du bâtiment"))).to_have_count(0)
    page.locator(".onglets").get_by_text("Réseau").click()
    page.get_by_role("tab", name="Clients").click()
    page.get_by_role("link", name=re.compile("Assurance Exemple")).click()
    expect(page.get_by_text("Il n’a ni mission ni accès")).to_be_visible()
    page.get_by_role("button", name="Supprimer le client").click()
    page.locator("dialog").get_by_role("button", name="Supprimer le client").click()
    expect(page.get_by_text("Client supprimé.")).to_be_visible()
    page.get_by_role("tab", name="Clients").click()
    expect(page.get_by_role("link", name=re.compile("Assurance Exemple"))).to_have_count(0)

    # Les candidatures de la vitrine : contactée, accès créé depuis la candidature (champs déjà remplis), effacée.
    page.locator(".onglets").get_by_text("Accès").click()
    cands = page.locator("section.candidatures")
    expect(cands.get_by_role("heading", name="Candidatures")).to_be_visible()
    expect(cands).to_contain_text("2 à traiter")
    clara = cands.locator(".candidature", has_text="Clara Vidal")
    clara.get_by_role("button", name="Contactée").click()
    expect(page.get_by_text("Candidature de Clara Vidal : contactée.")).to_be_visible()
    expect(clara).to_contain_text("Contactée")
    capture(page, f"64-candidatures-{suffixe}")
    clara.get_by_role("button", name="Donner l’accès à Clara Vidal").click()
    dlg = page.locator("dialog")
    expect(dlg.get_by_label("Adresse mail")).to_have_value("clara.vidal@example.com")
    expect(dlg.get_by_label("Prénom et nom")).to_have_value("Clara Vidal")
    dlg.get_by_role("button", name="Créer l’accès").click()
    expect(page.get_by_role("heading", name="Accès prêt")).to_be_visible()
    page.get_by_role("button", name="Fermer", exact=True).last.click()
    cands = page.locator("section.candidatures")
    expect(cands).to_contain_text("1 à traiter")
    cands.get_by_role("button", name="Voir la candidature traitée").click()
    expect(cands.locator(".candidature", has_text="Clara Vidal")).to_contain_text("Accès créé")
    mehdi = cands.locator(".candidature", has_text="Mehdi Aubert")
    mehdi.get_by_role("button", name="Effacer").click()
    page.locator("dialog").get_by_role("button", name="Effacer").click()
    expect(page.get_by_text("Candidature effacée.")).to_be_visible()
    expect(cands.locator(".candidature", has_text="Mehdi Aubert")).to_have_count(0)


with sync_playwright() as p:
    navigateur = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    formats = {
        "mobile": dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True),
        "bureau": dict(viewport={"width": 1366, "height": 860}),
    }
    for suffixe, options in formats.items():
        if os.environ.get("FORMAT") and os.environ["FORMAT"] != suffixe:
            continue
        contexte = navigateur.new_context(locale="fr-FR", timezone_id="Europe/Paris", **options)
        contexte.set_default_timeout(8000)
        brancher_annuaire(contexte)
        for parcours in (parcours_vitrine, parcours_apporteur, parcours_recherche, parcours_decoupe, parcours_temps, parcours_admin, parcours_client, parcours_jeu, parcours_droits, parcours_rappel, parcours_intraitable):
            if os.environ.get("PARCOURS") and os.environ["PARCOURS"] not in parcours.__name__:
                continue
            page = contexte.new_page()
            page.clock.set_system_time(HORLOGE)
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
