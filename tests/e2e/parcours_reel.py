"""Parcours de bout en bout en mode réel, contre la passerelle locale (passerelle.mjs).

Admin amorcé -> client, mission, invitations -> apporteur (mot de passe, charte, fiche, appel, transmission)
-> client (validation) -> admin (signature, commission) -> apporteur (commission visible).
Vérifie aussi les refus côté serveur et le rafraîchissement de session.
Lancer : node passerelle.mjs &  puis  python3 parcours_reel.py [dossier_captures]
"""
import json
import re
import sys
import pathlib
import urllib.request
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright, expect

SITE = "http://localhost:8080/"
API = "http://localhost:54321"
CAPTURES = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/captures-reel")
CAPTURES.mkdir(parents=True, exist_ok=True)
erreurs = []


def stats():
    req = urllib.request.Request(API + "/__stats", headers={"apikey": "sb_publishable_test"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


def mois_dans(k):
    """Le mois situé k mois après le mois en cours, au format AAAA-MM."""
    n = datetime.now(); t = n.year * 12 + (n.month - 1) + k
    return f"{t // 12}-{t % 12 + 1:02d}"


def connexion(page, email, mdp):
    page.goto(SITE + "#/connexion")
    page.get_by_label("Adresse mail").fill(email)
    page.get_by_label("Mot de passe", exact=True).fill(mdp)
    page.get_by_role("button", name="Se connecter").click()


def deconnexion(page):
    page.get_by_label("Mon compte").click()
    page.get_by_role("button", name="Se déconnecter").click()
    expect(page.get_by_role("heading", name="Connexion")).to_be_visible()


def secret_affiche(page):
    expect(page.get_by_role("heading", name="Accès prêt")).to_be_visible()
    mdp = page.locator(".secret").inner_text().strip()
    page.locator("dialog").get_by_role("button", name="Fermer", exact=True).last.click()
    return mdp


def premiere_connexion(page, email, provisoire, definitif):
    connexion(page, email, provisoire)
    expect(page.get_by_role("heading", name="Choisissez votre mot de passe")).to_be_visible()
    page.get_by_label("Nouveau mot de passe").fill(definitif)
    page.get_by_label("Confirmation").fill(definitif)
    page.get_by_role("button", name="Enregistrer mon mot de passe").click()


with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = nav.new_context(locale="fr-FR", timezone_id="Europe/Paris", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    # L'annuaire public n'est pas joignable ici : il répond « rien trouvé ».
    ctx.route(re.compile(r"https://(recherche-entreprises|geo)\.api\.gouv\.fr/.*"), lambda r: r.fulfill(status=200, content_type="application/json", body='{"results": [], "total_results": 0, "total_pages": 0}'))
    ctx.set_default_timeout(10000)
    page = ctx.new_page()
    page.on("pageerror", lambda e: erreurs.append(f"pageerror: {e}"))
    # Hors réseau, le navigateur signale chaque requête coupée : c'est attendu.
    page.on("console", lambda m: erreurs.append(f"console.error: {m.text}") if m.type == "error" and "403" not in m.text and "400" not in m.text and "422" not in m.text and "ERR_INTERNET_DISCONNECTED" not in m.text else None)
    try:
        # Mauvais mot de passe
        connexion(page, "admin@societe.fr", "faux")
        expect(page.get_by_text("Adresse ou mot de passe incorrect.")).to_be_visible()

        # Admin amorcé : client, mission, invitations
        connexion(page, "admin@societe.fr", "Admin-Essai-2026")
        expect(page.get_by_role("heading", name="Leads", level=1)).to_be_visible()
        page.locator(".onglets").get_by_text("Réseau").click()
        page.get_by_role("tab", name="Clients").click()
        page.get_by_role("link", name="Nouveau client").click()
        page.get_by_label("Nom", exact=True).fill("Client Test")
        page.get_by_label("Secteur").fill("Télécoms")
        page.get_by_role("button", name="Enregistrer").click()
        expect(page.get_by_text("Client enregistré.")).to_be_visible()
        expect(page.get_by_role("heading", name="Accès client")).to_be_visible()

        page.get_by_role("button", name="Créer").click()
        dlg = page.locator("dialog")
        dlg.get_by_label("Adresse mail").fill("client@test.fr")
        dlg.get_by_label("Prénom et nom").fill("Claire Client")
        dlg.get_by_role("button", name="Créer l’accès").click()
        mdp_client = secret_affiche(page)

        page.locator(".onglets").get_by_text("Missions").click()
        page.get_by_role("link", name="Nouvelle mission").first.click()
        page.get_by_label("Titre").fill("Mission test")
        page.get_by_label("Rappel promis (heures)").fill("48")
        page.get_by_label("Engagement restant maximal (mois)").fill("6")
        page.get_by_role("button", name="Enregistrer la mission").click()
        expect(page.get_by_text("Mission enregistrée.")).to_be_visible()

        page.locator(".onglets").get_by_text("Réseau").click()
        page.get_by_role("tab", name="Apporteurs").click()
        page.get_by_role("button", name="Inviter un apporteur").click()
        dlg = page.locator("dialog")
        dlg.get_by_label("Adresse mail").fill("apporteur@test.fr")
        dlg.get_by_label("Prénom et nom").fill("Alice Martin")
        dlg.get_by_role("button", name="Créer l’accès").click()
        mdp_apporteur = secret_affiche(page)
        assert re.fullmatch(r"[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}", mdp_apporteur), mdp_apporteur
        expect(page.get_by_text("Invité", exact=True)).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-01-admin-reseau.png"), full_page=True)
        deconnexion(page)

        # Apporteur : première connexion, charte, fiche, appel, transmission
        premiere_connexion(page, "apporteur@test.fr", mdp_apporteur, "Apporteur-Essai-2026")
        expect(page.get_by_role("heading", name="Avant de commencer")).to_be_visible()
        page.get_by_text("J’ai lu la charte et je m’engage à la respecter.").click()
        page.get_by_role("button", name="Continuer").click()
        expect(page.get_by_role("heading", name="Bonjour Alice")).to_be_visible()

        # Le serveur refuse ce que l'interface ne propose pas
        refus = page.evaluate("""async () => {
          const s = JSON.parse(localStorage.getItem('apporteurs-session'));
          const h = { apikey: 'sb_publishable_test', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
          const a = await fetch('http://localhost:54321/functions/v1/comptes', { method: 'POST', headers: h, body: JSON.stringify({ action: 'creer', email: 'pirate@test.fr', role: 'admin' }) });
          const b = await fetch('http://localhost:54321/rest/v1/rpc/ap_admin_depots', { method: 'POST', headers: h, body: '{}' });
          return [a.status, b.status];
        }""")
        assert refus == [403, 403], f"refus attendus 403/403, obtenus {refus}"

        page.locator(".onglets").get_by_text("Missions").click()
        page.get_by_role("link", name=re.compile("Mission test")).click()
        page.get_by_role("link", name="Prospecter pour cette mission").click()
        page.get_by_label("Entreprise", exact=True).fill("Boulangerie Test")
        page.get_by_label("SIREN").fill("552 100 554")
        page.get_by_label("Contact", exact=True).fill("Jean Test")
        page.get_by_label("Téléphone", exact=True).fill("06 12 34 56 78")
        page.get_by_role("button", name="Enregistrer").click()
        expect(page.get_by_role("heading", name="Boulangerie Test", level=1)).to_be_visible()
        page.get_by_role("link", name="Guide d’appel").click()
        expect(page.get_by_role("heading", name="Se présenter")).to_be_visible()
        etape = page.get_by_role("heading", name="Se présenter").locator("xpath=..")
        expect(etape.locator(".script mark", has_text="Alice")).to_be_visible()
        page.get_by_role("button", name="Noter l’issue de l’appel").click()
        page.get_by_role("button", name="Intéressé : je transmets").click()
        expect(page.get_by_role("heading", name="Transmettre un lead", level=1)).to_be_visible()
        expect(page.get_by_text("Aucune transmission antérieure pour cette mission.")).to_be_visible()
        # Pas d'heure de rendez-vous : le moment du rappel, promis sous 48 heures pour cette mission
        expect(page.locator('input[type="datetime-local"]')).to_have_count(0)
        expect(page.get_by_text("s’engage à rappeler sous 48 heures")).to_be_visible()
        page.get_by_label("Quand le rappeler ?").fill("Jeudi vers 14 h")
        page.get_by_role("tab", name="Oui", exact=True).click()
        page.get_by_label("Fin de son engagement").fill(mois_dans(8))
        expect(page.get_by_text("Il lui reste 8 mois d’engagement")).to_be_visible()
        # Le serveur refuse lui aussi un prospect engagé huit mois de plus
        refus_eng = page.evaluate("""async (fin) => {
          const s = JSON.parse(localStorage.getItem('apporteurs-session'));
          const h = { apikey: 'sb_publishable_test', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
          const ms = await (await fetch('http://localhost:54321/rest/v1/rpc/ap_missions', { method: 'POST', headers: h, body: '{}' })).json();
          const p = { mission_id: ms[0].id, societe: 'Essai Serveur', contact: 'Jean Essai', telephone: '06 98 76 54 32', accord_prospect: true,
            type: 'rappel', creneaux: 'Demain matin', concurrent: 'oui', fin_engagement: fin };
          const r = await fetch('http://localhost:54321/rest/v1/rpc/ap_deposer', { method: 'POST', headers: h, body: JSON.stringify({ p }) });
          return [r.status, await r.text()];
        }""", mois_dans(8))
        assert refus_eng[0] == 400 and "Il lui reste 8 mois" in refus_eng[1], refus_eng
        page.get_by_label("Fin de son engagement").fill(mois_dans(2))
        expect(page.get_by_text("Il lui reste 2 mois : vous pouvez transmettre.")).to_be_visible()
        page.locator('label.case input[type="checkbox"]').check()
        page.get_by_role("button", name="Transmettre le lead").click()
        expect(page.get_by_role("heading", name="Lead transmis")).to_be_visible()
        expect(page.get_by_text("Rappel promis")).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-02-transmis.png"), full_page=True)
        page.get_by_role("button", name="Voir mes leads").click()
        expect(page.get_by_text("Reçu, en vérification")).to_be_visible()

        # Hors réseau : la session tient, les dernières données restent, la fiche notée attend puis part.
        page.locator(".onglets").get_by_text("Missions").click()
        page.get_by_role("link", name=re.compile("Mission test")).click()
        page.get_by_role("link", name="Prospecter pour cette mission").click()
        page.get_by_label("Entreprise", exact=True).fill("Garage Hors Réseau")
        page.get_by_label("Contact", exact=True).fill("Paul Test")
        page.get_by_label("Téléphone", exact=True).fill("06 11 22 33 44")
        page.get_by_role("button", name="Enregistrer").click()
        expect(page.get_by_role("heading", name="Garage Hors Réseau", level=1)).to_be_visible()
        page.get_by_role("link", name="Guide d’appel").click()
        expect(page.get_by_role("heading", name="Se présenter")).to_be_visible()
        ctx.set_offline(True)
        page.evaluate("""() => { const s = JSON.parse(localStorage.getItem('apporteurs-session')); s.expires_at = 0; localStorage.setItem('apporteurs-session', JSON.stringify(s)); }""")
        page.get_by_role("button", name="Noter l’issue de l’appel").click()
        page.get_by_role("button", name=re.compile("^Pas de réponse")).click()
        expect(page.get_by_text("Essai noté.").first).to_be_visible()
        puce = page.locator(".reseau-puce")
        expect(puce).to_be_visible()
        expect(puce.locator(".n")).to_have_text("1")
        page.locator(".onglets").get_by_text("Carnet").click()
        expect(page.get_by_role("heading", name="Carnet", level=1)).to_be_visible()
        expect(page.get_by_role("link", name=re.compile("Garage Hors Réseau"))).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-02b-hors-reseau.png"), full_page=True)
        ctx.set_offline(False)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(page.get_by_text(re.compile(r"1\sfiche notée hors réseau envoyée"))).to_be_visible()
        expect(puce).to_be_hidden()
        tentatives = page.evaluate("""async () => {
          const s = JSON.parse(localStorage.getItem('apporteurs-session'));
          const h = { apikey: 'sb_publishable_test', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
          const c = await (await fetch('http://localhost:54321/rest/v1/rpc/ap_carnet', { method: 'POST', headers: h, body: '{}' })).json();
          return (c.find((f) => f.societe === 'Garage Hors Réseau') || {}).tentatives;
        }""")
        assert tentatives == 1, f"l’essai noté hors réseau aurait dû arriver en base, tentatives = {tentatives}"
        page.get_by_role("link", name=re.compile("Mes leads")).first.click() if page.get_by_role("link", name=re.compile("Mes leads")).count() else page.goto(SITE + "#/leads")
        expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()

        # Session expirée : la page se rafraîchit seule
        avant = stats()["rafraichissements"]
        page.evaluate("""() => { const s = JSON.parse(localStorage.getItem('apporteurs-session')); s.expires_at = 0; localStorage.setItem('apporteurs-session', JSON.stringify(s)); }""")
        page.reload()
        expect(page.get_by_role("heading", name="Mes leads", level=1)).to_be_visible()
        assert stats()["rafraichissements"] > avant, "le jeton aurait dû être rafraîchi"
        deconnexion(page)

        # Client : première connexion, validation, sans voir l'apporteur
        premiere_connexion(page, "client@test.fr", mdp_client, "Client-Essai-2026")
        expect(page.get_by_role("heading", name="Leads reçus", level=1)).to_be_visible()
        expect(page.get_by_text(re.compile(r"À\srappeler avant"))).to_be_visible()
        page.get_by_role("link", name=re.compile("Boulangerie Test")).click()
        expect(page.get_by_text("Jeudi vers 14 h")).to_be_visible()
        expect(page.get_by_text(re.compile("^Chez un concurrent, jusqu’en "))).to_be_visible()
        texte = page.locator("main").inner_text()
        assert "Alice" not in texte and "€" not in texte, "le client voit l’apporteur ou un montant"
        page.get_by_role("button", name="Valider").click()
        expect(page.get_by_text("Statut enregistré : Validé.")).to_be_visible()
        deconnexion(page)

        # Admin : signature et commission
        connexion(page, "admin@societe.fr", "Admin-Essai-2026")
        page.get_by_role("button", name=re.compile("En cours")).click()
        page.get_by_role("link", name=re.compile("Boulangerie Test")).click()
        page.get_by_label("Statut", exact=True).select_option("signe")
        page.get_by_label("Commission de l’apporteur").fill("150")
        page.get_by_label("Statut de la commission").select_option("due")
        page.get_by_role("button", name="Enregistrer").click()
        expect(page.get_by_text("Lead mis à jour.")).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-03-admin-lead.png"), full_page=True)
        deconnexion(page)

        # Apporteur : la commission apparaît
        connexion(page, "apporteur@test.fr", "Apporteur-Essai-2026")
        # La signature a fait passer deux paliers : deux fiches 10, deux appels 20, lead 20, recevable 100, rendez-vous 100, signature 300.
        sacre = page.locator("dialog.sacre")
        expect(sacre.get_by_text("Niveau 3 atteint")).to_be_visible()
        expect(sacre.get_by_role("heading", name="Dénicheur")).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-06-niveau.png"))
        sacre.get_by_role("button", name="Continuer").click()
        expect(page.get_by_role("link", name=re.compile("Ma progression : niveau 3, Dénicheur. 550 XP"))).to_be_visible()
        page.locator(".onglets").get_by_text("Mes leads").click()
        expect(page.get_by_text("150,00 € due")).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-04-apporteur-commission.png"), full_page=True)

        # --- Droits : un membre de la société en gestion, sans argent ni accès ---
        deconnexion(page)
        expect(page.get_by_text("Recevoir")).to_have_count(0)
        connexion(page, "admin@societe.fr", "Admin-Essai-2026")
        page.locator(".onglets").get_by_text("Accès").click()
        expect(page.get_by_role("heading", name="Accès et droits", level=1)).to_be_visible()
        expect(page.get_by_text("Dernière connexion").first).to_be_visible()
        page.get_by_role("button", name="Donner l’accès").click()
        dlg = page.locator("dialog")
        dlg.get_by_label("Rôle").select_option("admin")
        expect(dlg.get_by_label("Droit")).to_have_value("gestion")
        dlg.get_by_label("Adresse mail").fill("gestion@societe.fr")
        dlg.get_by_label("Prénom et nom").fill("Gaëlle Gestion")
        dlg.get_by_role("button", name="Créer l’accès").click()
        expect(page.get_by_role("heading", name="Accès prêt")).to_be_visible()
        message = page.get_by_label("Message à transmettre").input_value()
        assert "Mot de passe provisoire" in message and "code" not in message.lower(), message
        provisoire = secret_affiche(page)
        expect(page.get_by_label("Droit de Gaëlle Gestion")).to_have_value("gestion")
        page.screenshot(path=str(CAPTURES / "reel-05-acces.png"), full_page=True)
        deconnexion(page)
        premiere_connexion(page, "gestion@societe.fr", provisoire, "Gestion-Essai-2026")
        expect(page.get_by_role("heading", name="Leads", level=1)).to_be_visible()
        expect(page.locator(".onglets").get_by_text("Finances")).to_have_count(0)
        expect(page.locator(".onglets").get_by_text("Accès")).to_have_count(0)
        page.get_by_role("button", name=re.compile("Signés")).click()
        page.get_by_role("link", name=re.compile("Boulangerie Test")).first.click()
        expect(page.get_by_label("Statut", exact=True)).to_be_visible()
        expect(page.get_by_label("Commission de l’apporteur")).to_have_count(0)
        assert "150,00" not in page.locator("main").inner_text(), "la gestion voit un montant"
        page.get_by_label("Motif").fill("Relu par la gestion")
        page.get_by_role("button", name="Enregistrer").click()
        expect(page.get_by_text("Lead mis à jour.")).to_be_visible()
        page.goto(SITE + "#/a/finances")
        expect(page.get_by_role("heading", name="Leads", level=1)).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-07-gestion.png"), full_page=True)
        deconnexion(page)
        # Le mot de passe provisoire ne vaut plus rien une fois le sien choisi.
        connexion(page, "gestion@societe.fr", provisoire)
        expect(page.get_by_text("Adresse ou mot de passe incorrect.")).to_be_visible()
    except Exception as e:
        page.screenshot(path=str(CAPTURES / "reel-ECHEC.png"), full_page=True)
        erreurs.append(f"parcours réel : {e}")
    nav.close()

if erreurs:
    print("\n".join(erreurs))
    sys.exit(1)
print("Parcours réel de bout en bout : OK (connexion, mots de passe, charte, transmission, client, admin, commission, refus serveur, rafraîchissement, droits).")
