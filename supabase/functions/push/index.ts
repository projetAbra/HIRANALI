// Fonction « push » : les notifications sur l'écran verrouillé.
//
// GET              la clé publique VAPID, pour que les appareils s'abonnent (null tant qu'elle n'est pas posée).
// POST envoyer     envoie les notifications arrivées à échéance. La base l'appelle chaque minute (pg_cron),
//                  seulement s'il y a quelque chose à envoyer. Sans risque si un autre l'appelle : elle n'envoie
//                  que ce qui est dû, et une seule fois.
// POST essai       une notification d'essai à la personne connectée, sur chacun de ses appareils.
//
// Le chiffrement (RFC 8291) et la signature VAPID (RFC 8292) sont faits ici avec WebCrypto, sans bibliothèque.
// Les clés : un seul secret, VAPID_CLES = "<clé publique>.<clé privée>", en base64url. L'administrateur le
// génère dans Réglages et le pose lui-même dans Supabase : il ne passe par personne d'autre.
//
// Déploiement : verify_jwt = false (les nouvelles clés ne sont pas des JWT) ; le jeton de l'essai est contrôlé ici.

const ENTETES_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const SITE = "https://projetabra.github.io/HIRANALI/";
const enc = new TextEncoder();

function reponse(corps, statut = 200) {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { ...ENTETES_CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// --- Octets et base64url -----------------------------------------------------------------
export function b64url(octets) {
  let bin = "";
  for (let i = 0; i < octets.length; i++) bin += String.fromCharCode(octets[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function deb64url(texte) {
  const t = String(texte || "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const o = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i);
  return o;
}
function concat(...parts) {
  const n = parts.reduce((t, p) => t + p.length, 0), o = new Uint8Array(n);
  let i = 0;
  for (const p of parts) { o.set(p, i); i += p.length; }
  return o;
}

// --- Les clés ------------------------------------------------------------------------------
export function lireVapid(brut) {
  const [pub, priv] = String(brut || "").trim().split(".");
  if (!pub || !priv) return null;
  let P, D;
  try { P = deb64url(pub); D = deb64url(priv); } catch (_) { return null; }
  if (P.length !== 65 || P[0] !== 4 || D.length !== 32) return null;
  return { publique: b64url(P), P, D };
}
function vapidDuProjet() {
  return lireVapid(globalThis.Deno ? Deno.env.get("VAPID_CLES") : "");
}

// --- Chiffrement du message (RFC 8291, aes128gcm) --------------------------------------------
async function hmac(cle, donnees) {
  const k = await crypto.subtle.importKey("raw", cle, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, donnees));
}
// clair, p256dh (65 octets), auth (16 octets). Le sel et la paire éphémère ne se fixent que pour les essais.
export async function chiffrer(clair, p256dh, auth, sel, paire) {
  const ua = await crypto.subtle.importKey("raw", p256dh, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const eph = paire || await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, eph.privateKey, 256));
  const prkCle = await hmac(auth, secret);
  const ikm = await hmac(prkCle, concat(enc.encode("WebPush: info\0"), p256dh, asPub, new Uint8Array([1])));
  const salt = sel || crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const cleAes = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  // Un seul enregistrement : le message, puis l'octet 2 qui marque le dernier.
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, cleAes, concat(clair, new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPub, chiffre);
}

// --- Signature VAPID (RFC 8292) ----------------------------------------------------------------
export async function jetonVapid(vapid, audience, maintenant) {
  const entete = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const corps = b64url(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor((maintenant || Date.now()) / 1000) + 12 * 3600, sub: SITE })));
  const cle = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", x: b64url(vapid.P.slice(1, 33)), y: b64url(vapid.P.slice(33, 65)), d: b64url(vapid.D), ext: true,
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cle, enc.encode(entete + "." + corps)));
  return entete + "." + corps + "." + b64url(signature);
}

// Le message suit le format déclaratif de Safari ; le service worker de la page le lit aussi.
export function message(n) {
  return {
    web_push: 8030,
    notification: { title: n.titre, body: n.corps || "", navigate: SITE + (n.lien || "#/"), lang: "fr", tag: n.cle || undefined, timestamp: Date.now() },
  };
}

const jetons = new Map();
async function pousser(vapid, abo, n, envoyer) {
  let corps;
  try {
    corps = await chiffrer(enc.encode(JSON.stringify(message(n))), deb64url(abo.p256dh), deb64url(abo.auth));
  } catch (_) {
    return 0; // clés d'abonnement illisibles : on le traite comme un abonnement mort
  }
  const audience = new URL(abo.endpoint).origin;
  let j = jetons.get(audience);
  if (!j) { j = await jetonVapid(vapid, audience); jetons.set(audience, j); }
  try {
    const r = await (envoyer || fetch)(abo.endpoint, {
      method: "POST",
      headers: {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(n.ttl || 86400),
        Urgency: n.urgent ? "high" : "normal",
        Authorization: "vapid t=" + j + ", k=" + vapid.publique,
      },
      body: corps,
    });
    return r.status;
  } catch (_) {
    return -1; // réseau : on retentera à la minute suivante
  }
}

// --- La base ----------------------------------------------------------------------------------
function lireCles(nom) {
  const brut = globalThis.Deno ? Deno.env.get(nom) : null;
  if (!brut) return null;
  try {
    const cles = JSON.parse(brut);
    if (cles && typeof cles.default === "string" && cles.default) return cles.default;
    return Object.values(cles || {}).find((v) => typeof v === "string" && v) || null;
  } catch (_) {
    return null;
  }
}
function cleSecrete() { return lireCles("SUPABASE_SECRET_KEYS") || (globalThis.Deno ? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") : null) || null; }
function clePublique() { return lireCles("SUPABASE_PUBLISHABLE_KEYS") || (globalThis.Deno ? Deno.env.get("SUPABASE_ANON_KEY") : null) || null; }
function entetesServeur(cle) {
  return cle.startsWith("sb_secret_")
    ? { apikey: cle, "Content-Type": "application/json" }
    : { apikey: cle, Authorization: "Bearer " + cle, "Content-Type": "application/json" };
}
async function rpc(base, cle, nom, args) {
  try {
    const r = await fetch(base + "/rest/v1/rpc/" + nom, { method: "POST", headers: entetesServeur(cle), body: JSON.stringify(args || {}) });
    const t = await r.text();
    let corps = null;
    try { corps = t ? JSON.parse(t) : null; } catch (_) { corps = t; }
    return { ok: r.ok, statut: r.status, corps };
  } catch (_) {
    return { ok: false, statut: 0, corps: null };
  }
}

// Envoie un lot : chaque notification à chaque appareil de la personne. Les abonnements morts sont oubliés.
async function envoyerLot(base, cle, vapid) {
  const lot = await rpc(base, cle, "ap_srv_push_lot", { p_limite: 200 });
  if (!lot.ok) return { erreur: "lot", statut: lot.statut };
  const envoyes = [], morts = new Set();
  let echecs = 0;
  for (const n of lot.corps || []) {
    let reussi = false, reste = false;
    for (const abo of n.abonnements || []) {
      const s = await pousser(vapid, abo, n);
      if (s >= 200 && s < 300) reussi = true;
      else if (s === 0 || s === 404 || s === 410) morts.add(abo.endpoint);
      else reste = true;
    }
    // Envoyée à au moins un appareil, ou plus aucun appareil vivant : elle est faite. Sinon, elle repassera.
    if (reussi || !reste) envoyes.push(n.id); else echecs++;
  }
  if (envoyes.length || morts.size) await rpc(base, cle, "ap_srv_push_fait", { p: { envoyes, morts: [...morts] } });
  return { envoyes: envoyes.length, echecs, morts: morts.size };
}

export async function traiter(req) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: ENTETES_CORS });
  const vapid = vapidDuProjet();
  if (req.method === "GET") return reponse({ cle: vapid ? vapid.publique : null });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non permise." }, 405);

  const base = (globalThis.Deno ? Deno.env.get("SUPABASE_URL") : "") || "";
  const cle = cleSecrete();
  if (!base || !cle) return reponse({ erreur: "Fonction mal configurée." }, 500);

  let demande;
  try { demande = await req.json(); } catch (_) { return reponse({ erreur: "Requête illisible." }, 400); }
  if (!demande || typeof demande !== "object") return reponse({ erreur: "Requête illisible." }, 400);
  if (!vapid) return reponse({ erreur: "Les notifications ne sont pas encore activées : la clé VAPID_CLES manque dans Supabase." }, 503);

  if (demande.action === "envoyer") return reponse(await envoyerLot(base, cle, vapid));

  if (demande.action === "essai") {
    const jeton = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!jeton) return reponse({ erreur: "Session expirée. Reconnectez-vous." }, 401);
    let qui = null;
    try {
      const r = await fetch(base + "/auth/v1/user", { headers: { apikey: req.headers.get("apikey") || clePublique() || cle, Authorization: "Bearer " + jeton } });
      qui = r.ok ? await r.json() : null;
    } catch (_) { qui = null; }
    if (!qui || !qui.id) return reponse({ erreur: "Session expirée. Reconnectez-vous." }, 401);
    const abos = await rpc(base, cle, "ap_srv_push_abonnements", { p_user: qui.id });
    if (!abos.ok) return reponse({ erreur: "Lecture des appareils impossible." }, 502);
    const n = { titre: "Notifications actives", corps: "Cet appareil recevra vos rappels et le suivi de vos leads.", lien: "#/compte", cle: "essai", ttl: 600, urgent: true };
    let reussis = 0;
    const morts = [];
    for (const abo of abos.corps || []) {
      const s = await pousser(vapid, abo, n);
      if (s >= 200 && s < 300) reussis++;
      else if (s === 0 || s === 404 || s === 410) morts.push(abo.endpoint);
    }
    if (morts.length) await rpc(base, cle, "ap_srv_push_fait", { p: { envoyes: [], morts } });
    return reponse({ appareils: (abos.corps || []).length, reussis });
  }
  return reponse({ erreur: "Action inconnue." }, 400);
}

if (globalThis.Deno && Deno.serve) Deno.serve(traiter);
