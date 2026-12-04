// Fonction « comptes » : création et réinitialisation des accès.
//
// Elle seule détient la clé secrète du projet. Avant de toucher à quoi que ce soit,
// elle vérifie le jeton de la personne qui l'appelle, puis son rôle et son droit dans la base :
// seul un administrateur actif, avec tous les droits, peut créer un compte ou en réinitialiser un.
// Le droit et les missions choisis à la création sont contrôlés par la base (ap_srv_creer_profil).
//
// Aucun mail n'est envoyé : la fonction renvoie un mot de passe provisoire, que l'admin
// transmet lui-même. La personne doit le changer à sa première connexion.
//
// Déploiement : verify_jwt = false (les nouvelles clés ne sont pas des JWT), le contrôle est fait ici.

const ENTETES_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const ROLES = ["admin", "apporteur", "client"];

function reponse(corps, statut = 200) {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { ...ENTETES_CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function lireCles(nom) {
  const brut = Deno.env.get(nom);
  if (!brut) return null;
  try {
    const cles = JSON.parse(brut);
    if (cles && typeof cles.default === "string" && cles.default) return cles.default;
    const premiere = Object.values(cles || {}).find((v) => typeof v === "string" && v);
    return premiere || null;
  } catch (_) {
    return null;
  }
}

function cleSecrete() {
  return lireCles("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || null;
}

function clePublique() {
  return lireCles("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY") || null;
}

// Les nouvelles clés (sb_secret_...) ne passent que dans apikey. L'ancienne clé service_role est un JWT.
function entetesServeur(cle) {
  return cle.startsWith("sb_secret_")
    ? { apikey: cle, "Content-Type": "application/json" }
    : { apikey: cle, Authorization: "Bearer " + cle, "Content-Type": "application/json" };
}

async function appeler(url, options) {
  let r;
  try {
    r = await fetch(url, options);
  } catch (_) {
    return { ok: false, statut: 0, corps: null };
  }
  const texte = await r.text();
  let corps = null;
  try {
    corps = texte ? JSON.parse(texte) : null;
  } catch (_) {
    corps = texte;
  }
  return { ok: r.ok, statut: r.status, corps };
}

// 12 caractères sans ambiguïté (pas de 0/O, 1/l/I), tirés sans biais, groupés par 4.
function motDePasseProvisoire() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const limite = 256 - (256 % alphabet.length);
  let sortie = "";
  while (sortie.length < 12) {
    const octets = new Uint8Array(24);
    crypto.getRandomValues(octets);
    for (const o of octets) {
      if (o < limite && sortie.length < 12) sortie += alphabet[o % alphabet.length];
    }
  }
  return sortie.slice(0, 4) + "-" + sortie.slice(4, 8) + "-" + sortie.slice(8, 12);
}

function texte(v, max) {
  return String(v ?? "").trim().slice(0, max);
}

function emailValide(v) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
}

function messageServeur(r) {
  const c = r.corps;
  if (c && typeof c === "object") return String(c.message || c.msg || c.error_description || c.error || "");
  return typeof c === "string" ? c : "";
}

async function rpc(base, cle, nom, args) {
  return appeler(base + "/rest/v1/rpc/" + nom, {
    method: "POST",
    headers: entetesServeur(cle),
    body: JSON.stringify(args),
  });
}

async function creer(base, cle, demande) {
  const email = texte(demande.email, 200).toLowerCase();
  const role = texte(demande.role, 20);
  if (!emailValide(email)) return reponse({ erreur: "Adresse mail invalide." }, 400);
  if (!ROLES.includes(role)) return reponse({ erreur: "Rôle inconnu." }, 400);
  if (role === "client" && !texte(demande.client_id, 40)) return reponse({ erreur: "Choisissez le client de cet accès." }, 400);

  const invitation = await rpc(base, cle, "ap_srv_inviter", { p_email: email });
  if (!invitation.ok) return reponse({ erreur: "Invitation impossible : " + messageServeur(invitation) }, 400);

  const motDePasse = motDePasseProvisoire();
  const compte = await appeler(base + "/auth/v1/admin/users", {
    method: "POST",
    headers: entetesServeur(cle),
    body: JSON.stringify({
      email,
      password: motDePasse,
      email_confirm: true,
      user_metadata: { nom: texte(demande.nom, 160) },
    }),
  });
  if (!compte.ok) {
    const m = messageServeur(compte);
    if (compte.statut === 422 || /already|exists|registered/i.test(m)) {
      return reponse({ erreur: "Cette adresse a déjà un compte. Utilisez plutôt « Réinitialiser l'accès »." }, 409);
    }
    return reponse({ erreur: "Création du compte impossible : " + m }, 502);
  }
  const userId = compte.corps && (compte.corps.id || (compte.corps.user && compte.corps.user.id));
  if (!userId) return reponse({ erreur: "Réponse inattendue du service d'authentification." }, 502);

  const profil = await rpc(base, cle, "ap_srv_creer_profil", {
    p_user: userId,
    p: {
      role,
      nom: texte(demande.nom, 160),
      telephone: texte(demande.telephone, 40),
      societe: texte(demande.societe, 160),
      siret: texte(demande.siret, 20),
      ville: texte(demande.ville, 120),
      client_id: role === "client" ? texte(demande.client_id, 40) : "",
      droit: texte(demande.droit, 20),
      missions: role === "apporteur" && Array.isArray(demande.missions) ? demande.missions.slice(0, 200).map((m) => texte(m, 40)) : null,
    },
  });
  if (!profil.ok) {
    // Pas de compte à moitié créé : on retire celui qui vient de naître.
    await appeler(base + "/auth/v1/admin/users/" + encodeURIComponent(userId), {
      method: "DELETE",
      headers: entetesServeur(cle),
    });
    return reponse({ erreur: "Profil impossible à créer : " + messageServeur(profil) }, 400);
  }
  return reponse({ user_id: userId, email, mot_de_passe: motDePasse });
}

async function reinitialiser(base, cle, demande) {
  const userId = texte(demande.user_id, 40);
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return reponse({ erreur: "Personne inconnue." }, 400);
  const motDePasse = motDePasseProvisoire();
  const maj = await appeler(base + "/auth/v1/admin/users/" + encodeURIComponent(userId), {
    method: "PUT",
    headers: entetesServeur(cle),
    body: JSON.stringify({ password: motDePasse }),
  });
  if (!maj.ok) return reponse({ erreur: "Réinitialisation impossible : " + messageServeur(maj) }, 502);
  const profil = await rpc(base, cle, "ap_srv_reinitialiser", { p_user: userId });
  if (!profil.ok) return reponse({ erreur: "Profil introuvable : " + messageServeur(profil) }, 404);
  return reponse({ user_id: userId, email: profil.corps && profil.corps.email, mot_de_passe: motDePasse });
}

export async function traiter(req) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: ENTETES_CORS });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non permise." }, 405);

  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const cle = cleSecrete();
  if (!base || !cle) return reponse({ erreur: "Configuration du serveur incomplète." }, 500);

  const jeton = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jeton || jeton.split(".").length !== 3) return reponse({ erreur: "Connexion requise." }, 401);

  // 1. Qui appelle ? Le service d'authentification valide le jeton lui-même.
  const cleAppel = req.headers.get("apikey") || clePublique() || cle;
  const qui = await appeler(base + "/auth/v1/user", {
    headers: { apikey: cleAppel, Authorization: "Bearer " + jeton },
  });
  const appelant = qui.ok && qui.corps && qui.corps.id;
  if (!appelant) return reponse({ erreur: "Session expirée. Reconnectez-vous." }, 401);

  // 2. Avec quel rôle ?
  const profil = await rpc(base, cle, "ap_srv_profil", { p_user: appelant });
  // Tant que la migration des droits n'est pas posée, le droit est absent : seul le rôle compte.
  const droit = profil.ok && profil.corps ? profil.corps.droit : undefined;
  if (!profil.ok || !profil.corps || profil.corps.role !== "admin" || profil.corps.statut !== "actif" || (droit !== undefined && droit !== "complet")) {
    return reponse({ erreur: "Action réservée aux administrateurs de la plateforme." }, 403);
  }

  // 3. Pour faire quoi ?
  let demande;
  try {
    demande = await req.json();
  } catch (_) {
    return reponse({ erreur: "Requête illisible." }, 400);
  }
  if (!demande || typeof demande !== "object") return reponse({ erreur: "Requête illisible." }, 400);
  if (demande.action === "creer") return creer(base, cle, demande);
  if (demande.action === "reinitialiser") return reinitialiser(base, cle, demande);
  return reponse({ erreur: "Action inconnue." }, 400);
}

Deno.serve(traiter);
