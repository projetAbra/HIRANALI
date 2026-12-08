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
import urllib.error
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright, expect

SITE = "http://localhost:8080/"
API = "http://localhost:54321"
CAPTURES = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/captures-reel")
CAPTURES.mkdir(parents=True, exist_ok=True)
erreurs = []


def api(chemin, corps=None):
    """Un appel direct à la passerelle, avec la clé publiable."""
    donnees = json.dumps(corps).encode() if corps is not None else None
    req = urllib.request.Request(API + chemin, data=donnees, method="POST" if donnees is not None else "GET",
                                 headers={"apikey": "sb_publishable_test", "Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


# Un faux PushManager : le navigateur d'essai ne joint aucun vrai service de notifications. L'abonnement a une
# vraie paire de clés, pour que les messages reçus par le faux service puissent être déchiffrés.
FAUX_PUSH = """() => {
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  let abo = null;
  PushManager.prototype.getSubscription = async function () { return abo; };
  PushManager.prototype.subscribe = async function (options) {
    const paire = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pub = b64(await crypto.subtle.exportKey('raw', paire.publicKey));
    const auth = b64(crypto.getRandomValues(new Uint8Array(16)));
    window.__push = { pub, auth, prive: await crypto.subtle.exportKey('jwk', paire.privateKey) };
    abo = { endpoint: 'https://push.test/appareil-1', options: { applicationServerKey: options.applicationServerKey },
      toJSON() { return { endpoint: this.endpoint, keys: { p256dh: pub, auth } }; },
      unsubscribe: async () => { abo = null; return true; } };
    return abo;
  };
}"""

# Le déchiffrement côté appareil (RFC 8291) et la vérification de la signature VAPID (RFC 8292).
DECHIFFRER = """async (messages) => {
  const sub = crypto.subtle, enc = new TextEncoder();
  const deb = (t) => { t = t.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(t + '==='.slice((t.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  const cat = (...p) => { const o = new Uint8Array(p.reduce((t, x) => t + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
  const hmac = async (k, d) => new Uint8Array(await sub.sign('HMAC', await sub.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), d));
  const { pub, auth, prive } = window.__push;
  const ua = await sub.importKey('jwk', prive, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const sortie = [];
  for (const m of messages) {
    const c = deb(m.corps), sel = c.slice(0, 16), n = c[20], as = c.slice(21, 21 + n), donnees = c.slice(21 + n);
    const asCle = await sub.importKey('raw', as, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const secret = new Uint8Array(await sub.deriveBits({ name: 'ECDH', public: asCle }, ua, 256));
    const ikm = await hmac(await hmac(deb(auth), secret), cat(enc.encode('WebPush: info\\0'), deb(pub), as, new Uint8Array([1])));
    const prk = await hmac(sel, ikm);
    const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\\0'), new Uint8Array([1])))).slice(0, 16);
    const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\\0'), new Uint8Array([1])))).slice(0, 12);
    const clair = new Uint8Array(await sub.decrypt({ name: 'AES-GCM', iv: nonce }, await sub.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']), donnees));
    const json = JSON.parse(new TextDecoder().decode(clair.slice(0, -1)));
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(m.autorisation);
    const [h64, p64, s64] = t.split('.');
    const cleV = await sub.importKey('raw', deb(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const signee = await sub.verify({ name: 'ECDSA', hash: 'SHA-256' }, cleV, deb(s64), enc.encode(h64 + '.' + p64));
    const charge = JSON.parse(new TextDecoder().decode(deb(p64)));
    sortie.push({ titre: json.notification.title, corps: json.notification.body, lien: json.notification.navigate, signee, aud: charge.aud, encodage: m.encodage, dernier: clair[clair.length - 1] });
  }
  return sortie;
}"""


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
    # Le temps réel se lit trame par trame en cas d'échec.
    trames = []
    def suivre_ws(ws):
        trames.append("ouverte " + ws.url.split("?")[0])
        ws.on("framesent", lambda f: trames.append("→ " + str(f)[:220]))
        ws.on("framereceived", lambda f: trames.append("← " + str(f)[:220]))
        ws.on("close", lambda w: trames.append("fermée"))
    page.on("websocket", suivre_ws)
    # Hors réseau, le navigateur signale chaque requête coupée : c'est attendu.
    page.on("console", lambda m: erreurs.append(f"console.error: {m.text}") if m.type == "error" and "403" not in m.text and "400" not in m.text and "422" not in m.text and "ERR_INTERNET_DISCONNECTED" not in m.text else None)
    try:
        # Un visiteur dépose sa candidature depuis la vitrine, sans compte. Seul le dépôt est ouvert sans compte.
        page.goto(SITE + "#/decouvrir")
        page.locator(".vit-heros").get_by_role("button", name="Devenir apporteur").click()
        form = page.locator("form.vit-candidature")
        form.get_by_label("Prénom et nom").fill("Bruno Candidat")
        form.get_by_label("Adresse mail").fill("bruno@candidat.fr")
        # Les précisions facultatives sont repliées depuis la refonte de la vitrine.
        form.get_by_text("Ajouter quelques précisions").click()
        form.get_by_label("Ville ou secteur").fill("Rouen")
        form.get_by_label("Téléphone").fill("pas de numéro")
        form.locator(".case input").check()
        form.get_by_role("button", name="Envoyer ma candidature").click()
        expect(form.get_by_role("alert")).to_have_text("Numéro de téléphone invalide.")
        form.get_by_label("Téléphone").fill("06 12 34 56 78")
        form.get_by_role("button", name="Envoyer ma candidature").click()
        expect(page.get_by_role("heading", name="Merci, c’est noté.")).to_be_visible()
        try:
            api("/rest/v1/rpc/ap_admin_candidatures", {})
            anonyme = 200
        except urllib.error.HTTPError as e:
            anonyme = e.code
        assert anonyme in (401, 403), f"la liste des candidatures aurait dû être refusée sans compte, statut {anonyme}"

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

        # La candidature de la vitrine attend dans Accès et droits.
        page.locator(".onglets").get_by_text("Accès").click()
        bruno = page.locator("section.candidatures .candidature", has_text="Bruno Candidat")
        expect(bruno).to_contain_text("bruno@candidat.fr")
        expect(bruno).to_contain_text("Rouen")
        bruno.get_by_role("button", name="Contactée").click()
        expect(page.get_by_text("Candidature de Bruno Candidat : contactée.")).to_be_visible()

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

        # Le numéro automatique : personne ne l'a au départ. La société essaie la clé, puis coche Alice dans Réglages.
        page.goto(SITE + "#/a/reglages")
        carte = page.locator(".carte", has=page.get_by_role("heading", name="Numéros de téléphone"))
        expect(carte).to_contain_text("Branché sur Google Maps.")
        expect(carte).to_contain_text("La clé est posée dans les secrets de Supabase")
        carte.get_by_role("button", name="Tester la clé").click()
        expect(carte).to_contain_text("Google répond : la clé fonctionne.")
        alice = carte.get_by_role("checkbox", name=re.compile("Alice Martin"))
        expect(alice).not_to_be_checked()
        alice.check()
        carte.get_by_role("button", name="Enregistrer l’accès").click()
        expect(page.get_by_text("Accès enregistré.")).to_be_visible()
        expect(carte.get_by_role("checkbox", name=re.compile("Alice Martin"))).to_be_checked()
        page.screenshot(path=str(CAPTURES / "reel-01b-numeros-acces.png"), full_page=True)
        deconnexion(page)

        # Apporteur : première connexion, charte, fiche, appel, transmission
        premiere_connexion(page, "apporteur@test.fr", mdp_apporteur, "Apporteur-Essai-2026")
        expect(page.get_by_role("heading", name="Avant de commencer")).to_be_visible()
        page.get_by_text("J’ai lu la charte et je m’engage à la respecter.").click()
        page.get_by_role("button", name="Continuer").click()
        # Bonjour le jour, bonsoir après 18 h : le test tourne à toute heure.
        expect(page.get_by_role("heading", name=re.compile(r"^Bon(jour|soir) Alice$"))).to_be_visible()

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

        # Le numéro de la fiche Google : demandé au serveur au moment voulu, montré, jamais enregistré.
        page.locator(".onglets").get_by_text("Missions").click()
        page.get_by_role("link", name=re.compile("Mission test")).click()
        page.get_by_role("link", name="Prospecter pour cette mission").click()
        page.get_by_label("Entreprise", exact=True).fill("Plomberie Essai")
        page.get_by_label("SIREN").fill("732 829 320")
        page.get_by_label("Code postal").fill("14000")
        page.get_by_label("Ville").fill("Caen")
        page.get_by_role("button", name="Enregistrer").click()
        expect(page.get_by_role("heading", name="Plomberie Essai", level=1)).to_be_visible()
        google_avant = api("/__numeros")["google"]
        page.get_by_role("button", name="Afficher le numéro").click()
        expect(page.locator(".numero-appel")).to_have_attribute("href", "tel:0231001122")
        expect(page.locator(".numero-source .gmp-attribution")).to_have_text("Google Maps")
        expect(page.get_by_label("Téléphone", exact=True)).to_have_value("")
        traces = api("/__numeros")
        assert traces["recherches"] == [{"resultat": "trouve", "google": True, "facture": True}] and traces["google"] == google_avant + 2, traces
        carnet = page.evaluate("""async () => {
          const s = JSON.parse(localStorage.getItem('apporteurs-session'));
          const h = { apikey: 'sb_publishable_test', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
          return await (await fetch('http://localhost:54321/rest/v1/rpc/ap_carnet', { method: 'POST', headers: h, body: '{}' })).json();
        }""")
        assert all("0231001122" not in json.dumps(f).replace(" ", "") for f in carnet), "le numéro de Google n'entre pas dans le carnet"
        page.screenshot(path=str(CAPTURES / "reel-02a-numero.png"), full_page=True)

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
        # Pendant le guide d'appel, la barre d'onglets se retire : on change d'écran par l'adresse (sans réseau, rien ne se charge).
        page.evaluate("location.hash = '#/carnet'")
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

        # Notifications : l'appareil s'abonne d'un geste ; l'essai puis un rappel arrivent chiffrés au service de
        # notifications, signés VAPID, et se déchiffrent avec la clé de l'appareil.
        ctx.grant_permissions(["notifications"], origin=SITE.rstrip("/"))
        page.evaluate(FAUX_PUSH)
        page.goto(SITE + "#/compte")
        bloc = page.locator(".notif")
        expect(bloc.get_by_role("button", name="Activer les notifications")).to_be_visible()
        # Un clic pendant la transition entre deux écrans tombe sur la transition, pas sur le bouton.
        page.wait_for_function("!document.documentElement.matches(':active-view-transition')")
        bloc.get_by_role("button", name="Activer les notifications").click()
        expect(bloc.get_by_text("Activées sur cet appareil.")).to_be_visible()
        bloc.get_by_role("button", name="Envoyer un essai").click()
        expect(page.get_by_text(re.compile(r"Notification d’essai envoyée à\s1\sappareil"))).to_be_visible()
        page.evaluate("""async () => {
          const s = JSON.parse(localStorage.getItem('apporteurs-session'));
          const h = { apikey: 'sb_publishable_test', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
          const c = await (await fetch('http://localhost:54321/rest/v1/rpc/ap_carnet', { method: 'POST', headers: h, body: '{}' })).json();
          const f = c.find((x) => x.societe === 'Garage Hors Réseau');
          const p = { ...f, etape: 'a_rappeler', rappel_le: new Date(Date.now() - 60000).toISOString() };
          await fetch('http://localhost:54321/rest/v1/rpc/ap_carnet_enregistrer', { method: 'POST', headers: h, body: JSON.stringify({ p }) });
        }""")
        assert api("/__preparer", {})["n"] == 1, "le rappel dû aurait dû entrer dans la file"
        envoi = api("/functions/v1/push", {"action": "envoyer"})
        assert envoi == {"envoyes": 1, "echecs": 0, "morts": 0}, envoi
        recus = page.evaluate(DECHIFFRER, api("/__push")["messages"])
        assert [r["titre"] for r in recus] == ["Notifications actives", "Rappel : Garage Hors Réseau"], recus
        assert all(r["signee"] and r["aud"] == "https://push.test" and r["encodage"] == "aes128gcm" for r in recus), recus
        assert recus[1]["corps"].startswith("Paul Test. Prévu à ") and re.search(r"^https://projetabra\.github\.io/HIRANALI/#/appel/[0-9a-f-]{36}$", recus[1]["lien"]), recus[1]
        assert all(r["dernier"] == 2 for r in recus), "chaque message se termine par le délimiteur du dernier enregistrement"
        assert api("/functions/v1/push", {"action": "envoyer"}) == {"envoyes": 0, "echecs": 0, "morts": 0}, "un rappel ne part qu’une fois"
        page.screenshot(path=str(CAPTURES / "reel-02c-notifications.png"), full_page=True)
        page.goto(SITE + "#/leads")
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
        # La signature a fait passer deux paliers : trois fiches 15, deux appels 20, lead 20, recevable 100, rendez-vous 100, signature 300.
        sacre = page.locator("dialog.sacre")
        expect(sacre.get_by_text("Niveau 3 atteint")).to_be_visible()
        expect(sacre.get_by_role("heading", name="Dénicheur")).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-06-niveau.png"))
        sacre.get_by_role("button", name="Continuer").click()
        expect(page.get_by_role("link", name=re.compile("Ma progression : niveau 3, Dénicheur. 555 XP"))).to_be_visible()
        page.locator(".onglets").get_by_text("Mes leads").click()
        expect(page.get_by_text("150,00 € due")).to_be_visible()
        page.screenshot(path=str(CAPTURES / "reel-04-apporteur-commission.png"), full_page=True)

        # Temps réel : la société paie la commission sur un autre appareil ; ici, sans rien toucher,
        # le message arrive et le jeton passe à « Payé ». Le canal d'un autre reste fermé.
        for _ in range(50):
            if stats()["canaux"] >= 1:
                break
            page.wait_for_timeout(200)
        assert stats()["canaux"] >= 1, "le canal de l’apporteur aurait dû s’ouvrir"
        refus = page.evaluate("""async () => {
          const s = JSON.parse(localStorage.getItem('apporteurs-session'));
          return await new Promise((ok) => {
            const ws = new WebSocket('ws://localhost:54321/realtime/v1/websocket?apikey=sb_publishable_test&vsn=1.0.0');
            ws.onopen = () => ws.send(JSON.stringify({ topic: 'realtime:ap:societe', event: 'phx_join', ref: '1', join_ref: '1',
              payload: { config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, postgres_changes: [], private: true }, access_token: s.access_token } }));
            ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.event === 'phx_reply') { ws.close(); ok(m.payload.status + ' ' + (m.payload.response.reason || '')); } };
            setTimeout(() => ok('délai'), 5000);
          });
        }""")
        assert refus.startswith("error Unauthorized"), "un apporteur ne doit pas écouter la société : " + refus
        paye = page.locator(".chemin .etape-paye .chemin-legende strong")
        expect(paye).to_have_text("0")
        ctx2 = nav.new_context(locale="fr-FR", timezone_id="Europe/Paris", viewport={"width": 1280, "height": 860})
        ctx2.set_default_timeout(10000)
        p2 = ctx2.new_page()
        connexion(p2, "admin@societe.fr", "Admin-Essai-2026")
        p2.get_by_role("button", name=re.compile("Signés")).click()
        p2.get_by_role("link", name=re.compile("Boulangerie Test")).first.click()
        p2.get_by_label("Statut de la commission").select_option("payee")
        p2.get_by_role("button", name="Enregistrer").click()
        expect(p2.get_by_text("Lead mis à jour.")).to_be_visible()
        ctx2.close()
        expect(page.get_by_text(re.compile(r"Commission payée pour le lead n°\s1\s:\s150\s€\."))).to_be_visible()
        expect(paye).to_have_text("1")
        expect(page.locator('.chemin .etape-paye a.jeton')).to_have_count(1)
        assert stats()["diffusions"] >= 1
        page.screenshot(path=str(CAPTURES / "reel-04b-temps-reel.png"), full_page=True)

        # La session d'appels suit l'apporteur : commencée sur le téléphone, reprise et scellée sur l'ordinateur,
        # son bilan revient dans l'historique du téléphone, où elle n'est plus « en cours ».
        def sessions_serveur(p):
            return p.evaluate("""async () => {
              const s = JSON.parse(localStorage.getItem('apporteurs-session'));
              const h = { apikey: 'sb_publishable_test', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
              return await (await fetch('http://localhost:54321/rest/v1/rpc/ap_sessions', { method: 'POST', headers: h, body: '{}' })).json();
            }""")
        page.goto(SITE + "#/session")
        page.get_by_role("button", name="Commencer la session").click()
        expect(page).to_have_url(re.compile(r"#/appel/[0-9a-f-]{36}$"))
        for _ in range(40):
            if sessions_serveur(page).get("active"):
                break
            page.wait_for_timeout(150)
        assert sessions_serveur(page)["active"]["n"] == 1, "la session commencée aurait dû partir au serveur"
        ctx3 = nav.new_context(locale="fr-FR", timezone_id="Europe/Paris", viewport={"width": 1280, "height": 860})
        ctx3.set_default_timeout(10000)
        p3 = ctx3.new_page()
        p3.on("pageerror", lambda e: erreurs.append(f"pageerror (ordinateur) : {e}"))
        connexion(p3, "apporteur@test.fr", "Apporteur-Essai-2026")
        p3.goto(SITE + "#/session")
        expect(p3.get_by_text(re.compile(r"Session n°\s1 en cours"))).to_be_visible()
        p3.get_by_role("button", name="Reprendre la session").click()
        expect(p3).to_have_url(re.compile(r"#/appel/"))
        p3.locator(".pied-session").get_by_role("button", name="Pas de réponse").click()
        expect(p3.get_by_text(re.compile(r"^Essai noté\."))).to_be_visible()
        p3.goto(SITE + "#/session/bilan")
        expect(p3.get_by_role("heading", name=re.compile(r"Session n°\s1 scellée"))).to_be_visible()
        for _ in range(40):
            if sessions_serveur(p3).get("historique"):
                break
            p3.wait_for_timeout(150)
        r = sessions_serveur(p3)
        assert r["active"] is None and [x["appels"] for x in r["historique"]] == [1], r
        ctx3.close()
        page.goto(SITE + "#/session")
        expect(page.locator('a[href="#/session/bilan?n=1"]')).to_have_count(1)
        expect(page.get_by_text(re.compile(r"Session n°\s1 en cours"))).to_have_count(0)
        assert page.evaluate("() => Object.keys(localStorage).filter((k) => k.startsWith('hiranali-session:') && localStorage.getItem(k)).length") == 0, "la session scellée ailleurs aurait dû se refermer ici"
        page.screenshot(path=str(CAPTURES / "reel-04c-session-partagee.png"), full_page=True)

        # --- Droits : un membre de la société en gestion, sans argent ni accès ---
        deconnexion(page)
        expect(page.get_by_text("Recevoir")).to_have_count(0)
        connexion(page, "admin@societe.fr", "Admin-Essai-2026")
        page.locator(".onglets").get_by_text("Accès").click()
        expect(page.get_by_role("heading", name="Accès et droits", level=1)).to_be_visible()
        expect(page.get_by_text("Dernière connexion").first).to_be_visible()
        page.get_by_role("button", name="Donner l’accès", exact=True).click()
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
        try:
            print("ÉCHEC à", page.url, "| toasts :", page.locator(".toasts").inner_text(timeout=1000).replace("\n", " / "))
        except Exception:
            pass
        try:
            print("passerelle :", stats())
            print("\n".join(trames[-25:]))
        except Exception:
            pass
        erreurs.append(f"parcours réel : {e}")
    nav.close()

if erreurs:
    print("\n".join(erreurs))
    sys.exit(1)
print("Parcours réel de bout en bout : OK (connexion, mots de passe, charte, transmission, hors réseau, notifications chiffrées, client, admin, commission, temps réel, session partagée, refus serveur, rafraîchissement, droits).")
