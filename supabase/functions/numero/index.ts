// Fonction « numero » : le numéro d'une entreprise du carnet, lu sur Google Maps au moment où l'apporteur le demande.
//
// Ce que Google permet (Places API) : montrer le contenu au moment de la demande, avec l'attribution « Google Maps » ;
// ne rien garder, sauf l'identifiant de la fiche Google. Ici, rien n'est gardé du tout : le numéro va de Google
// à l'écran de l'apporteur, et la base ne note que l'issue (trouvé, à vérifier, sans numéro, introuvable...).
//
// Au plus deux appels à Google par demande :
//  1. Text Search, identifiants seuls : retrouve la fiche Google de l'entreprise. Gratuit, sans limite.
//  2. Place Details : lit cette fiche, numéro compris. Facturé au tarif Enterprise (1 000 gratuits par mois).
// Avant Google, l'annuaire public des entreprises (sans clé) donne l'adresse de l'établissement et ses enseignes,
// et dit si l'entreprise s'est opposée à la prospection ou a cessé son activité : dans ces deux cas, Google n'est
// pas appelé. Après Google, le code postal (ou la commune) et le nom sont comparés : le numéro d'une autre
// entreprise n'est jamais montré, et un doute est toujours dit.
//
// Qui voit le bouton : les apporteurs que la société a cochés dans Réglages, ou tous (base, ap_srv_numero_etat).
// La clé : collée dans Réglages et gardée par la base, ou posée en secret GOOGLE_PLACES_CLE, qui passe avant.
// L'action « tester » (droits complets) fait une recherche gratuite pour vérifier la clé, et rend le lien de la
// console Google qui corrige l'erreur (activer l'API, activer la facturation).
//
// Secrets : GOOGLE_PLACES_CLE (facultatif) ; NUMEROS_PLAFOND_MOIS (1 000 lectures par défaut :
// la part gratuite de Google, qui repart le 1er à minuit heure du Pacifique) ; NUMEROS_PLAFOND_JOUR (50 par défaut,
// toute la plateforme) et NUMEROS_PLAFOND_APPORTEUR (20 par défaut), comptés par jour, heure de Paris.
//
// Déploiement : verify_jwt = false (les nouvelles clés ne sont pas des JWT), le contrôle est fait ici.

const ENTETES_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const ANNUAIRE = "https://recherche-entreprises.api.gouv.fr/search";
const PLACES = "https://places.googleapis.com/v1/";
// Les champs lus sur la fiche Google. Le numéro les fait tous facturer au tarif Enterprise, le plus haut demandé.
const CHAMPS_FICHE = "id,displayName,formattedAddress,addressComponents,location,nationalPhoneNumber,internationalPhoneNumber,businessStatus,googleMapsUri,attributions";
const DELAI_MS = 8000;

function reponse(corps, statut = 200) {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { ...ENTETES_CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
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

async function appeler(url, options = {}) {
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), DELAI_MS);
  let r;
  try {
    r = await fetch(url, { ...options, signal: ctrl.signal });
  } catch (_) {
    clearTimeout(minuteur);
    return { ok: false, statut: 0, corps: null };
  }
  let texte = "";
  try {
    texte = await r.text();
  } catch (_) {
    texte = "";
  }
  clearTimeout(minuteur);
  let corps = null;
  try {
    corps = texte ? JSON.parse(texte) : null;
  } catch (_) {
    corps = texte;
  }
  return { ok: r.ok, statut: r.status, corps };
}

async function rpc(base, cle, nom, args) {
  return appeler(base + "/rest/v1/rpc/" + nom, {
    method: "POST",
    headers: entetesServeur(cle),
    body: JSON.stringify(args),
  });
}

function texte(v, max) {
  return String(v ?? "").trim().slice(0, max);
}

function entier(v, defaut) {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) && n >= 0 ? n : defaut;
}

// Les limites : par défaut, la part gratuite de Google sur le mois, étalée sur les jours ouvrés.
function plafonds() {
  return {
    mois: entier(Deno.env.get("NUMEROS_PLAFOND_MOIS"), 1000),
    jour: entier(Deno.env.get("NUMEROS_PLAFOND_JOUR"), 50),
    apporteur: entier(Deno.env.get("NUMEROS_PLAFOND_APPORTEUR"), 20),
  };
}

// --- Comparer deux noms --------------------------------------------------------------------------------------
// Une entreprise a souvent sur Google son enseigne, pas sa raison sociale. On cherche donc un mot qui la désigne
// en propre (un nom de famille, un nom de marque), en écartant les formes juridiques, les petits mots, le métier
// et la commune : deux boulangeries d'une même ville ne se ressemblent pas pour autant.
const FORMES = new Set(["sarl", "sas", "sasu", "eurl", "sa", "sci", "snc", "scp", "scm", "scop", "selarl", "selas", "selafa",
  "selca", "sel", "earl", "gaec", "scea", "sca", "gie", "ei", "eirl", "ste", "societe", "cie", "compagnie", "ets",
  "etablissements", "entreprise", "entreprises"]);
const PETITS_MOTS = new Set(["le", "la", "les", "de", "du", "des", "et", "l", "d", "au", "aux", "a", "en", "chez", "sur",
  "par", "pour", "un", "une", "son", "ses", "the", "and", "of", "st", "saint", "sainte"]);
const METIERS = new Set(["boulangerie", "patisserie", "boucherie", "charcuterie", "traiteur", "epicerie", "primeur",
  "restaurant", "brasserie", "pizzeria", "cafe", "bar", "tabac", "hotel", "garage", "auto", "automobiles", "carrosserie",
  "coiffure", "coiffeur", "salon", "institut", "beaute", "esthetique", "onglerie", "barbier", "pharmacie", "optique",
  "opticien", "cabinet", "agence", "atelier", "boutique", "magasin", "centre", "studio", "maison", "bureau", "office",
  "plomberie", "plombier", "chauffage", "electricite", "electricien", "menuiserie", "maconnerie", "couverture",
  "peinture", "batiment", "renovation", "travaux", "construction", "nettoyage", "proprete", "services", "service",
  "conseil", "consulting", "immobilier", "immobiliere", "transport", "transports", "taxi", "ambulances", "fleuriste",
  "fleurs", "pressing", "laverie", "auto-ecole", "ecole", "formation", "informatique", "communication", "solutions",
  "france", "groupe", "holding", "commerce", "distribution", "location", "sante", "medical", "dentaire", "infirmier",
  "kine", "veterinaire", "avocat", "avocats", "notaire", "expert", "comptable", "architecte", "assurances", "assurance",
  "pompes", "funebres", "jardin", "jardins", "paysage", "paysagiste", "piscine", "piscines", "energie", "habitat"]);

function normaliser(t) {
  return String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function mots(t) {
  return normaliser(t).split(" ").filter((m) => m && !FORMES.has(m) && !PETITS_MOTS.has(m));
}

export function nomsProches(nomGoogle, noms, activite, commune) {
  const g = mots(nomGoogle);
  if (!g.length) return false;
  const exclus = new Set([...METIERS, ...mots(activite), ...mots(commune)]);
  const gSet = new Set(g);
  for (const n of noms || []) {
    const m = mots(n);
    if (!m.length) continue;
    if (m.join(" ") === g.join(" ")) return true;
    if (m.some((x) => x.length >= 3 && !exclus.has(x) && gSet.has(x))) return true;
  }
  return false;
}

function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2), b = Math.sin((lon2 - lon1) * r / 2);
  const x = a * a + Math.cos(lat1 * r) * Math.cos(lat2 * r) * b * b;
  return 12742 * Math.asin(Math.sqrt(x));
}

// Trouvé, à vérifier (le nom ou l'adresse diffère) ou introuvable (une autre entreprise : rien n'est montré).
export function juger(place, ref) {
  const comps = Array.isArray(place.addressComponents) ? place.addressComponents : [];
  const comp = (type) => {
    const c = comps.find((x) => x && Array.isArray(x.types) && x.types.includes(type));
    return c ? String(c.longText || c.shortText || "") : "";
  };
  const adresseGoogle = String(place.formattedAddress || "");
  const cpTexte = (adresseGoogle.match(/\b(\d{5})\b/) || [])[1] || "";
  const cpGoogle = comp("postal_code").replace(/\s/g, "") || cpTexte;
  const villeGoogle = comp("locality") || comp("postal_town");
  const nomGoogle = place.displayName && place.displayName.text ? String(place.displayName.text) : "";
  const cpOk = cpGoogle && ref.codePostal ? cpGoogle === ref.codePostal : null;
  const villeOk = villeGoogle && ref.commune ? normaliser(villeGoogle) === normaliser(ref.commune)
    : adresseGoogle && ref.commune && normaliser(ref.commune) ? (" " + normaliser(adresseGoogle) + " ").includes(" " + normaliser(ref.commune) + " ") || null : null;
  const adresseOk = cpOk === true || (cpOk === null && villeOk === true);
  const loc = place.location || {};
  const distance = ref.lat !== null && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)
    ? km(ref.lat, ref.lon, loc.latitude, loc.longitude) : null;
  const memeDepartement = cpGoogle && ref.codePostal ? cpGoogle.slice(0, 2) === ref.codePostal.slice(0, 2) : villeOk === true;
  // Un artisan qui se déplace chez ses clients peut n'avoir sur Google ni adresse ni position.
  const sansLieu = !cpGoogle && !villeGoogle && !adresseGoogle.trim() && !Number.isFinite(loc.latitude);
  const nomOk = nomsProches(nomGoogle, ref.noms, ref.activite, ref.commune);
  if (adresseOk && nomOk) return { etat: "trouve", motif: null };
  if (adresseOk || (distance !== null && distance < 0.15)) return { etat: "a_verifier", motif: "nom" };
  if (nomOk && (memeDepartement || (distance !== null && distance < 15))) return { etat: "a_verifier", motif: "adresse" };
  if (nomOk && sansLieu) return { etat: "a_verifier", motif: "zone" };
  return { etat: "introuvable", motif: null };
}

// --- L'annuaire public ----------------------------------------------------------------------------------------
function masque(v) {
  const t = String(v ?? "").trim();
  return t.includes("NON-DIFFUSIBLE") ? "" : t;
}

async function lireAnnuaire(siren, codePostal) {
  if (!/^\d{9}$/.test(siren)) return null;
  const r = await appeler(ANNUAIRE + "?q=" + siren + "&per_page=1&limite_matching_etablissements=100", { headers: { Accept: "application/json" } });
  if (!r.ok || !r.corps || !Array.isArray(r.corps.results)) return null;
  const e = r.corps.results.find((x) => x && x.siren === siren);
  if (!e) return null;
  const etabs = Array.isArray(e.matching_etablissements) ? e.matching_etablissements.filter(Boolean) : [];
  const ouverts = etabs.filter((x) => x.etat_administratif !== "F");
  const siege = e.siege && typeof e.siege === "object" ? e.siege : null;
  const et = (codePostal && ouverts.find((x) => x.code_postal === codePostal))
    || (siege && siege.etat_administratif !== "F" && (!codePostal || siege.code_postal === codePostal) ? siege : null)
    || ouverts[0] || siege || {};
  const noms = [];
  const ajouter = (n) => { const x = masque(n).replace(/\s*\([^)]*\)\s*/g, " ").trim(); if (x && !noms.includes(x)) noms.push(x); };
  (Array.isArray(et.liste_enseignes) ? et.liste_enseignes : []).forEach(ajouter);
  ajouter(et.nom_commercial);
  ajouter(e.nom_raison_sociale);
  ajouter(e.sigle);
  ajouter(e.nom_complet);
  for (const d of Array.isArray(e.dirigeants) ? e.dirigeants : []) {
    if (d && d.type_dirigeant !== "personne morale") ajouter(d.nom);
  }
  const lat = parseFloat(et.latitude), lon = parseFloat(et.longitude);
  return {
    oppose: e.statut_diffusion === "P",
    cessee: e.etat_administratif === "C",
    noms,
    adresse: masque(et.adresse),
    codePostal: masque(et.code_postal),
    commune: masque(et.libelle_commune),
    lat: Number.isFinite(lat) ? lat : null,
    lon: Number.isFinite(lon) ? lon : null,
  };
}

// --- Google ---------------------------------------------------------------------------------------------------
function erreurGoogle(r) {
  const e = r.corps && typeof r.corps === "object" && r.corps.error ? r.corps.error : {};
  const details = Array.isArray(e.details) ? e.details : [];
  const info = details.find((d) => d && typeof d.reason === "string") || {};
  return { message: String(e.message || ""), raison: String(info.reason || ""), meta: info.metadata || {} };
}

function messageGoogle(r) {
  const { message: m, raison } = erreurGoogle(r);
  if (r.statut === 0) return "Google ne répond pas. Réessayez dans un instant.";
  if (r.statut === 429) return "Google limite les demandes en ce moment. Réessayez dans une minute.";
  if (raison === "API_KEY_INVALID" || (r.statut === 400 && /api key/i.test(m))) return "La clé Google n'est pas valable : recopiez-la depuis la console Google.";
  if (raison === "SERVICE_DISABLED" || /has not been used|is disabled/i.test(m)) return "Places API (New) n'est pas activée sur le projet Google de cette clé.";
  if (raison === "BILLING_DISABLED" || /billing/i.test(m)) return "La facturation n'est pas active sur le projet Google de cette clé.";
  if (raison === "API_KEY_SERVICE_BLOCKED" || /are blocked/i.test(m)) return "La clé n'autorise pas Places API (New) : ajoutez cette API à ses restrictions.";
  if (r.statut === 403 || r.statut === 401) {
    return "Google refuse la clé : vérifiez que « Places API (New) » est activée, que la clé l'autorise et que la facturation du projet est active.";
  }
  return "Google a répondu par une erreur (" + r.statut + ").";
}

// Le lien de la console Google qui corrige l'erreur, quand Google le donne. Seulement vers la console de Google.
function lienCorrectif(r) {
  const { message, raison, meta } = erreurGoogle(r);
  const sur = (u) => typeof u === "string" && /^https:\/\/console\.(developers|cloud)\.google\.com\//.test(u);
  if (sur(meta.activationUrl)) return { texte: "Activer Places API (New)", url: meta.activationUrl };
  const m = message.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"'<>]+/);
  if (!m) return null;
  const url = m[0].replace(/[.,;)]+$/, "");
  return { texte: /billing/.test(url) || raison === "BILLING_DISABLED" ? "Activer la facturation" : "Activer Places API (New)", url };
}

async function chercherFiche(cle, requete, ref) {
  const corps = { textQuery: requete, languageCode: "fr", regionCode: "FR", pageSize: 1, includePureServiceAreaBusinesses: true };
  if (ref.lat !== null) corps.locationBias = { circle: { center: { latitude: ref.lat, longitude: ref.lon }, radius: 2000 } };
  return appeler(PLACES + "places:searchText", {
    method: "POST",
    // Identifiants seuls : c'est ce qui rend la recherche gratuite.
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": cle, "X-Goog-FieldMask": "places.id" },
    body: JSON.stringify(corps),
  });
}

async function lireFiche(cle, id) {
  return appeler(PLACES + "places/" + encodeURIComponent(id) + "?languageCode=fr&regionCode=FR", {
    headers: { "X-Goog-Api-Key": cle, "X-Goog-FieldMask": CHAMPS_FICHE },
  });
}

function attributionsDe(place) {
  return (Array.isArray(place.attributions) ? place.attributions : [])
    .filter((a) => a && a.provider)
    .map((a) => ({ fournisseur: String(a.provider), lien: /^https:\/\//.test(String(a.providerUri || "")) ? String(a.providerUri) : null }));
}

// --- La demande -------------------------------------------------------------------------------------------------
// La clé (le secret passe avant celle de Réglages) et l'accès de l'appelant.
async function etatBase(base, cle, appelant) {
  const st = await rpc(base, cle, "ap_srv_numero_etat", { p_user: appelant });
  const ok = st.ok && st.corps && typeof st.corps === "object";
  const secret = (Deno.env.get("GOOGLE_PLACES_CLE") || "").trim();
  return {
    cle: secret || (ok ? String(st.corps.cle || "").trim() : ""),
    secret: !!secret,
    acces: ok ? st.corps.acces === true : false,
  };
}

async function tester(base, cle, appelant) {
  const profil = await rpc(base, cle, "ap_srv_profil", { p_user: appelant });
  const pr = profil.ok && profil.corps ? profil.corps : {};
  if (pr.role !== "admin" || pr.statut !== "actif" || (pr.droit !== undefined && pr.droit !== "complet")) {
    return reponse({ erreur: "Action réservée aux administrateurs, avec tous les droits." }, 403);
  }
  const et = await etatBase(base, cle, appelant);
  if (!et.cle) return reponse({ ok: false, erreur: "Aucune clé n'est posée." });
  // Une recherche « identifiants seuls » : gratuite, elle suffit à savoir si Google accepte la clé.
  const r = await chercherFiche(et.cle, "Mairie de Caen, 14000 Caen", { lat: null, lon: null });
  if (r.ok) return reponse({ ok: true });
  return reponse({ ok: false, erreur: messageGoogle(r), lien: lienCorrectif(r) });
}

async function chercher(base, cle, appelant, demande) {
  const ficheId = texte(demande.fiche_id, 40);
  if (!/^[0-9a-f-]{36}$/i.test(ficheId)) return reponse({ erreur: "Fiche inconnue." }, 400);
  const et = await etatBase(base, cle, appelant);
  if (!et.cle) return reponse({ etat: "indisponible" });
  if (!et.acces) return reponse({ erreur: "Le numéro automatique n'est pas ouvert à votre compte." }, 403);
  const cleGoogle = et.cle;

  const lim = plafonds();
  const prep = await rpc(base, cle, "ap_srv_numero_preparer", {
    p_user: appelant,
    p_fiche: ficheId,
    p_plafond_jour: lim.jour,
    p_plafond_apporteur: lim.apporteur,
    p_plafond_mois: lim.mois,
  });
  if (!prep.ok || !prep.corps || typeof prep.corps !== "object") return reponse({ erreur: "La base ne répond pas. Réessayez dans un instant." }, 502);
  const p = prep.corps;
  if (p.refus === "role") return reponse({ erreur: "Réservé aux apporteurs." }, 403);
  if (p.refus === "acces") return reponse({ erreur: "Le numéro automatique n'est pas ouvert à votre compte." }, 403);
  if (p.refus === "fiche") return reponse({ erreur: "Cette fiche n'existe plus." }, 404);
  if (p.refus === "opposee") return reponse({ etat: "opposee" });
  if (p.refus === "plafond_mois") return reponse({ etat: "plafond_mois", plafond: p.plafond ?? null, reprise: p.reprise ?? null });
  if (p.refus === "plafond" || p.refus === "plafond_apporteur") return reponse({ etat: p.refus, plafond: p.plafond ?? null });
  if (!p.recherche) return reponse({ erreur: "La base ne répond pas. Réessayez dans un instant." }, 502);

  const noter = async (resultat, google, facture) => {
    await rpc(base, cle, "ap_srv_numero_noter", { p_recherche: p.recherche, p_resultat: resultat, p_google: google, p_facture: facture });
  };

  // 1. L'annuaire : l'adresse exacte, les enseignes, et les deux cas où l'on n'appelle pas Google.
  const siren = String(p.siren || "").replace(/\D/g, "");
  const annuaire = siren ? await lireAnnuaire(siren, texte(p.code_postal, 10)) : null;
  if (annuaire && annuaire.oppose) {
    await noter("opposee", false, false);
    return reponse({ etat: "opposee" });
  }
  if (annuaire && annuaire.cessee) {
    await noter("fermee", false, false);
    return reponse({ etat: "fermee", source: "annuaire" });
  }
  const noms = annuaire && annuaire.noms.length ? annuaire.noms.slice() : [];
  if (texte(p.societe, 160) && !noms.includes(texte(p.societe, 160))) noms.push(texte(p.societe, 160));
  const nomContact = texte(p.contact, 160).split(/\s+/).pop();
  if (nomContact && nomContact.length >= 3) noms.push(nomContact);
  const ref = {
    noms,
    activite: texte(p.activite, 200),
    adresse: annuaire ? annuaire.adresse : "",
    codePostal: (annuaire && annuaire.codePostal) || texte(p.code_postal, 10).replace(/\s/g, ""),
    commune: (annuaire && annuaire.commune) || texte(p.ville, 120),
    lat: annuaire ? annuaire.lat : null,
    lon: annuaire ? annuaire.lon : null,
  };
  const lieu = ref.adresse || [ref.codePostal, ref.commune].filter(Boolean).join(" ");
  if (!noms.length || !lieu) {
    await noter("introuvable", false, false);
    return reponse({ etat: "introuvable" });
  }

  // 2. Google : retrouver la fiche (gratuit), puis la lire (facturé).
  const s = await chercherFiche(cleGoogle, noms[0] + ", " + lieu, ref);
  if (!s.ok) {
    await noter("erreur", true, false);
    return reponse({ etat: "erreur", erreur: messageGoogle(s) }, 502);
  }
  const id = s.corps && Array.isArray(s.corps.places) && s.corps.places[0] && s.corps.places[0].id;
  if (!id) {
    await noter("introuvable", true, false);
    return reponse({ etat: "introuvable" });
  }
  const d = await lireFiche(cleGoogle, String(id));
  if (!d.ok || !d.corps || typeof d.corps !== "object") {
    await noter("erreur", true, false);
    return reponse({ etat: "erreur", erreur: messageGoogle(d) }, 502);
  }
  const place = d.corps;
  const verdict = juger(place, ref);
  if (verdict.etat === "introuvable") {
    await noter("introuvable", true, true);
    return reponse({ etat: "introuvable" });
  }
  const fiche = {
    nom: place.displayName && place.displayName.text ? String(place.displayName.text) : "",
    adresse: String(place.formattedAddress || ""),
    lien: /^https:\/\//.test(String(place.googleMapsUri || "")) ? String(place.googleMapsUri) : null,
    attributions: attributionsDe(place),
  };
  if (place.businessStatus === "CLOSED_PERMANENTLY") {
    await noter("fermee", true, true);
    return reponse({ etat: "fermee", source: "google", ...fiche });
  }
  const national = String(place.nationalPhoneNumber || "");
  const international = String(place.internationalPhoneNumber || "");
  if (!national && !international) {
    await noter("sans_numero", true, true);
    return reponse({ etat: "sans_numero", ...fiche });
  }
  await noter(verdict.etat, true, true);
  return reponse({
    etat: verdict.etat,
    motif: verdict.motif,
    telephone: national || international,
    international,
    ferme_temporaire: place.businessStatus === "CLOSED_TEMPORARILY",
    ...fiche,
  });
}

export async function traiter(req) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: ENTETES_CORS });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non permise." }, 405);

  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const cle = cleSecrete();
  if (!base || !cle) return reponse({ erreur: "Configuration du serveur incomplète." }, 500);

  const jeton = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jeton || jeton.split(".").length !== 3) return reponse({ erreur: "Connexion requise." }, 401);

  // Qui appelle ? Le service d'authentification valide le jeton lui-même.
  const cleAppel = req.headers.get("apikey") || clePublique() || cle;
  const qui = await appeler(base + "/auth/v1/user", { headers: { apikey: cleAppel, Authorization: "Bearer " + jeton } });
  const appelant = qui.ok && qui.corps && qui.corps.id;
  if (!appelant) return reponse({ erreur: "Session expirée. Reconnectez-vous." }, 401);

  let demande;
  try {
    demande = await req.json();
  } catch (_) {
    return reponse({ erreur: "Requête illisible." }, 400);
  }
  if (!demande || typeof demande !== "object") return reponse({ erreur: "Requête illisible." }, 400);

  // L'état : la clé est-elle posée, l'appelant a-t-il le bouton, quelles limites. Aucun appel à Google.
  if (demande.action === "etat") {
    const lim = plafonds();
    const et = await etatBase(base, cle, appelant);
    return reponse({ disponible: !!et.cle && et.acces, cle_posee: !!et.cle, cle_secret: et.secret, acces: et.acces,
      plafond_mois: lim.mois, plafond_jour: lim.jour, plafond_apporteur: lim.apporteur });
  }
  if (demande.action === "tester") return tester(base, cle, appelant);
  if (demande.action === "chercher") return chercher(base, cle, appelant, demande);
  return reponse({ erreur: "Action inconnue." }, 400);
}

Deno.serve(traiter);
