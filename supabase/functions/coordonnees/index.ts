// Fonction « coordonnees » : compléter le téléphone et le site des entreprises du radar par Google Maps, via Outscraper.
//
// Outscraper lit les fiches Google Maps et facture chaque fiche qu'il rend (500 gratuites par mois, puis 3 dollars
// les 1 000). Une requête par entreprise : son enseigne (ou son nom) et l'adresse de son établissement, une fiche au
// plus. La fiche n'est retenue que si elle ressemble à l'entreprise : un mot qui la désigne en propre en commun, et le
// même code postal ou moins de 300 m d'écart (« trouvée ») ; un lieu à moins de 150 m sous un autre nom reste « à
// vérifier ». Sinon rien n'est rendu. C'est Outscraper qui lit Google : ses conditions laissent les données à son
// client ; elles s'affichent, entrent dans le carnet et dans l'export.
//
// Qui : les apporteurs qui ont le numéro automatique (Réglages, même liste que la fonction « numero »).
// Secrets : OUTSCRAPER_CLE (la clé API du compte Outscraper) ; OUTSCRAPER_PLAFOND_MOIS (500 par défaut : la part
// gratuite), pour toute la plateforme ; OUTSCRAPER_PLAFOND_JOUR (200 par défaut), par apporteur et par jour.
// Par appel : 10 entreprises au plus ; l'écran enchaîne les appels.
//
// Déploiement : verify_jwt = false (les nouvelles clés ne sont pas des JWT), le contrôle est fait ici.

const ENTETES_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const OUTSCRAPER = "https://api.app.outscraper.com";
const PAR_APPEL = 10;
const DELAI_BASE_MS = 8000;
// Outscraper répond en général en moins d'une minute pour dix requêtes ; au-delà, on va chercher le résultat.
const DELAI_OUTSCRAPER_MS = 90000;
const ATTENTE_MAX_MS = 110000;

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

async function appeler(url, options = {}, delai = DELAI_BASE_MS) {
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), delai);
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
  return appeler(base + "/rest/v1/rpc/" + nom, { method: "POST", headers: entetesServeur(cle), body: JSON.stringify(args) });
}

function texte(v, max) {
  return String(v ?? "").trim().slice(0, max);
}

function entier(v, defaut) {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) && n >= 0 ? n : defaut;
}

function plafonds() {
  return {
    mois: entier(Deno.env.get("OUTSCRAPER_PLAFOND_MOIS"), 500),
    jour: entier(Deno.env.get("OUTSCRAPER_PLAFOND_JOUR"), 200),
  };
}

const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));

// --- Comparer deux noms ---------------------------------------------------------------------------------------
// Sur Google, une entreprise a souvent son enseigne, pas sa raison sociale. On cherche un mot qui la désigne en propre
// (un nom de famille, un nom de marque), en écartant formes juridiques, petits mots, métier et commune.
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
  return String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function mots(t) {
  return normaliser(t).split(" ").filter((m) => m && !FORMES.has(m) && !PETITS_MOTS.has(m));
}

export function nomsProches(nomGoogle, noms, commune) {
  const g = mots(nomGoogle);
  if (!g.length) return false;
  const exclus = new Set([...METIERS, ...mots(commune)]);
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

// Un numéro français lisible (02 31 45 67 89), ou rien.
export function telFrancais(t) {
  let c = String(t ?? "").replace(/\(0\)/g, "").replace(/[^\d+]/g, "");
  if (c.startsWith("+33")) c = "0" + c.slice(3);
  else if (c.startsWith("0033")) c = "0" + c.slice(4);
  return /^0[1-9]\d{8}$/.test(c) ? c.replace(/(\d{2})(?=\d)/g, "$1 ") : "";
}

function siteWeb(t) {
  const s = String(t ?? "").trim().split(/\s+/)[0] || "";
  if (!s || !s.includes(".")) return "";
  return /^https?:\/\//i.test(s) ? s : "https://" + s;
}

// La fiche Google ressemble-t-elle à l'entreprise ? « trouvee », « a_verifier » ou « introuvable ».
export function juger(fiche, ref) {
  if (!fiche || typeof fiche !== "object") return "introuvable";
  if (fiche.business_status === "CLOSED_PERMANENTLY") return "introuvable";
  const adresse = String(fiche.full_address || fiche.address || "");
  const cp = String(fiche.postal_code || (adresse.match(/\b(\d{5})\b/) || [])[1] || "").replace(/\s/g, "");
  const cpOk = cp && ref.code_postal ? cp === ref.code_postal : null;
  const lat = Number(fiche.latitude), lon = Number(fiche.longitude);
  const d = ref.lat !== null && Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? km(ref.lat, ref.lon, lat, lon) : null;
  const nomOk = nomsProches(fiche.name, ref.noms, ref.ville);
  if (nomOk && (cpOk === true || (d !== null && d <= 0.3))) return "trouvee";
  if (d !== null && d <= 0.15) return "a_verifier";
  return "introuvable";
}

// Une entreprise venue de l'écran, nettoyée.
function entreprise(x) {
  const lat = Number(x && x.lat), lon = Number(x && x.lon);
  return {
    siren: texte(x && x.siren, 9).replace(/\D/g, ""),
    noms: [texte(x && x.enseigne, 120), texte(x && x.nom, 160)].filter(Boolean),
    adresse: texte(x && x.adresse, 200),
    code_postal: texte(x && x.code_postal, 5).replace(/\D/g, ""),
    ville: texte(x && x.ville, 80),
    lat: Number.isFinite(lat) && lat ? lat : null,
    lon: Number.isFinite(lon) && lon ? lon : null,
  };
}

// La requête Outscraper d'une entreprise : son enseigne (ou son nom), puis son adresse.
export function requete(e) {
  return [e.noms[0] || "", e.adresse || [e.code_postal, e.ville].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

// Un appel à Outscraper pour plusieurs requêtes. Rend la liste des fiches par requête, ou une erreur.
async function outscraper(cleApi, requetes) {
  const params = new URLSearchParams();
  for (const q of requetes) params.append("query", q);
  params.set("organizationsPerQueryLimit", "1");
  params.set("language", "fr");
  params.set("region", "FR");
  params.set("async", "false");
  const entetes = { "X-API-KEY": cleApi, client: "Hiranali" };
  const debut = Date.now();
  let r = await appeler(OUTSCRAPER + "/maps/search-v3?" + params.toString(), { headers: entetes }, DELAI_OUTSCRAPER_MS);
  if (r.statut === 401 || r.statut === 403) return { erreur: "La clé Outscraper est refusée. Vérifiez le secret OUTSCRAPER_CLE." };
  if (r.statut === 402) return { erreur: "Le compte Outscraper n'a plus de crédit." };
  if (r.statut === 429) return { erreur: "Outscraper limite les demandes. Réessayez dans un instant." };
  // Trop long pour une réponse immédiate : Outscraper rend l'identifiant de la demande, on va chercher le résultat.
  while (r.ok && r.corps && typeof r.corps === "object" && r.corps.status === "Pending" && r.corps.id && Date.now() - debut < ATTENTE_MAX_MS) {
    await attendre(3000);
    r = await appeler(OUTSCRAPER + "/requests/" + encodeURIComponent(String(r.corps.id)), { headers: entetes }, 20000);
  }
  if (!r.ok || !r.corps || typeof r.corps !== "object") return { erreur: "Outscraper ne répond pas. Réessayez dans un instant." };
  if (r.corps.status === "Pending") return { erreur: "Outscraper met trop de temps à répondre. Réessayez dans un instant." };
  const data = Array.isArray(r.corps.data) ? r.corps.data : Array.isArray(r.corps) ? r.corps : null;
  if (!data) return { erreur: "Réponse d'Outscraper illisible." };
  return { listes: requetes.map((_, i) => (Array.isArray(data[i]) ? data[i] : data[i] ? [data[i]] : [])) };
}

async function completer(base, cle, appelant, demande) {
  const cleApi = Deno.env.get("OUTSCRAPER_CLE");
  if (!cleApi) return reponse({ etat: "indisponible" });
  const liste = (Array.isArray(demande.entreprises) ? demande.entreprises : []).slice(0, PAR_APPEL).map(entreprise)
    .filter((e) => e.siren.length === 9 && e.noms.length);
  if (!liste.length) return reponse({ erreur: "Aucune entreprise à compléter." }, 400);
  const lim = plafonds();
  const prep = await rpc(base, cle, "ap_srv_coordonnees_preparer", { p_user: appelant, p_nombre: liste.length, p_plafond_mois: lim.mois, p_plafond_jour: lim.jour });
  if (!prep.ok || !prep.corps || typeof prep.corps !== "object") return reponse({ erreur: "La base ne répond pas. Réessayez dans un instant." }, 502);
  const p = prep.corps;
  if (p.refus === "role") return reponse({ erreur: "Réservé aux apporteurs." }, 403);
  if (p.refus === "acces") return reponse({ erreur: "Les numéros automatiques ne sont pas ouverts à votre compte." }, 403);
  if (p.refus) return reponse({ etat: p.refus, plafond_mois: p.plafond_mois ?? lim.mois, plafond_jour: p.plafond_jour ?? lim.jour, utilisees_mois: p.utilisees_mois ?? null, reprise: p.reprise ?? null });
  const lot = liste.slice(0, Math.max(0, p.nombre | 0));
  const res = await outscraper(cleApi, lot.map(requete));
  if (res.erreur) {
    await rpc(base, cle, "ap_srv_coordonnees_noter", { p_lot: p.lot, p_rendues: 0, p_retenues: 0, p_statut: "erreur" });
    return reponse({ etat: "erreur", erreur: res.erreur }, 502);
  }
  let rendues = 0, retenues = 0;
  const resultats = lot.map((e, i) => {
    const fiche = res.listes[i][0] || null;
    if (fiche) rendues += res.listes[i].length;
    const verdict = juger(fiche, e);
    if (verdict === "introuvable") return { siren: e.siren, etat: "introuvable" };
    const telephone = telFrancais(fiche.phone), site = siteWeb(fiche.site);
    if (!telephone && !site) return { siren: e.siren, etat: "sans_coordonnees" };
    retenues++;
    return { siren: e.siren, etat: verdict, telephone, site, nom: texte(fiche.name, 160), adresse: texte(fiche.full_address, 200) };
  });
  await rpc(base, cle, "ap_srv_coordonnees_noter", { p_lot: p.lot, p_rendues: rendues, p_retenues: retenues, p_statut: "fait" });
  return reponse({ resultats, traitees: lot.length, utilisees_mois: (p.utilisees_mois ?? 0) - lot.length + rendues, plafond_mois: p.plafond_mois ?? lim.mois });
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

  // L'état : la clé est-elle posée, l'appelant a-t-il accès, que reste-t-il ce mois. Aucun appel à Outscraper.
  if (demande.action === "etat") {
    const lim = plafonds();
    const st = await rpc(base, cle, "ap_srv_coordonnees_etat", { p_user: appelant });
    const et = st.ok && st.corps && typeof st.corps === "object" ? st.corps : {};
    const posee = !!Deno.env.get("OUTSCRAPER_CLE");
    return reponse({ disponible: posee && !!et.acces, cle_posee: posee, acces: !!et.acces, source: "Outscraper",
      plafond_mois: lim.mois, plafond_jour: lim.jour, utilisees_mois: Number(et.utilisees_mois) || 0, par_appel: PAR_APPEL });
  }
  if (demande.action === "completer") return completer(base, cle, appelant, demande);
  return reponse({ erreur: "Action inconnue." }, 400);
}

Deno.serve(traiter);
