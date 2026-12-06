// Fonction « horodatage » : la preuve d'antériorité des leads, signée par une autorité d'horodatage (RFC 3161).
//
// POST traiter   répond tout de suite, puis traite en arrière-plan les leads en attente : pour chacun, un jeton
//                demandé à l'autorité et rangé. Une demande toutes les 15 secondes au plus (Sectigo le demande aux
//                scripts), toutes exécutions confondues, pendant 50 secondes. La base l'appelle chaque minute s'il
//                reste quelque chose à faire (pg_cron) ; l'appli l'appelle aussi juste après un dépôt. Sans risque si
//                un autre l'appelle : elle ne traite que ce qui attend, une seule fois.
//
// L'autorité ne reçoit que l'empreinte SHA-256 du relevé, jamais le relevé. Avant de ranger un jeton, on vérifie
// qu'il porte bien notre empreinte et notre nonce, que la signature est juste (WebCrypto, sans bibliothèque), et
// on note s'il se déclare qualifié eIDAS (déclaration esi4-qtstStatement-1 de la norme ETSI EN 319 422).
//
// Autorité : HORODATAGE_URL, par défaut le service qualifié de Sectigo, ouvert sans compte. Pour un prestataire
// sous contrat (Certigna, Universign...), l'administrateur pose lui-même dans Supabase HORODATAGE_URL et, si le
// prestataire le demande, HORODATAGE_IDENTIFIANT et HORODATAGE_SECRET (authentification HTTP Basic).
// HORODATAGE_INTERVALLE : secondes entre deux demandes (15 avec Sectigo, 1 par défaut avec un prestataire).
//
// Déploiement : verify_jwt = false, comme la fonction « push » (les nouvelles clés ne sont pas des JWT).

const ENTETES_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
export const AUTORITES_PAR_DEFAUT = ["https://timestamp.sectigo.com/qualified", "http://timestamp.sectigo.com/qualified"];

function reponse(corps, statut = 200) {
  return new Response(JSON.stringify(corps), { status: statut, headers: { ...ENTETES_CORS, "Content-Type": "application/json; charset=utf-8" } });
}

// --- Octets -----------------------------------------------------------------------------------
export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const o = new Uint8Array(n);
  let i = 0;
  for (const p of parts) { o.set(p, i); i += p.length; }
  return o;
}
export function hex(o) { return Array.from(o, (b) => b.toString(16).padStart(2, "0")).join(""); }
export function dehex(t) {
  const s = String(t || "").replace(/[^0-9a-f]/gi, "");
  const o = new Uint8Array(s.length >> 1);
  for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(i * 2, 2), 16);
  return o;
}
export function b64(o) { let s = ""; for (let i = 0; i < o.length; i++) s += String.fromCharCode(o[i]); return btoa(s); }
function egaux(a, b) { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

// --- DER : écriture (la requête) --------------------------------------------------------------
function longueur(n) {
  if (n < 128) return [n];
  const b = [];
  while (n > 0) { b.unshift(n & 0xff); n = Math.floor(n / 256); }
  return [0x80 | b.length, ...b];
}
export function der(tag, ...parts) { const corps = concat(parts); return concat([new Uint8Array([tag, ...longueur(corps.length)]), corps]); }
function entierPositif(o) {
  let i = 0;
  while (i < o.length - 1 && o[i] === 0) i++;
  const v = o.subarray(i);
  return v[0] & 0x80 ? concat([new Uint8Array([0]), v]) : v;
}
const OID_SHA256 = new Uint8Array([0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]);

// TimeStampReq : version 1, empreinte SHA-256, nonce, et le certificat de l'autorité dans la réponse (certReq).
export function requete(empreinte, nonce) {
  if (!empreinte || empreinte.length !== 32) throw new Error("Empreinte SHA-256 attendue.");
  const algo = der(0x30, OID_SHA256, new Uint8Array([0x05, 0x00]));
  return der(0x30,
    new Uint8Array([0x02, 0x01, 0x01]),
    der(0x30, algo, der(0x04, empreinte)),
    der(0x02, entierPositif(nonce)),
    new Uint8Array([0x01, 0x01, 0xff]));
}

// --- DER : lecture ----------------------------------------------------------------------------
export function lire(o, debut = 0) {
  let i = debut;
  if (i + 2 > o.length) throw new Error("DER : données tronquées.");
  const tag = o[i++];
  if ((tag & 0x1f) === 0x1f) { while (o[i++] & 0x80) { /* étiquette longue : sautée */ } }
  let l = o[i++];
  if (l & 0x80) {
    const n = l & 0x7f;
    if (n === 0 || n > 4) throw new Error("DER : longueur illisible.");
    l = 0;
    for (let k = 0; k < n; k++) l = l * 256 + o[i++];
  }
  const fin = i + l;
  if (fin > o.length) throw new Error("DER : données tronquées.");
  return { tag, debut, contenu: i, fin, valeur: o.subarray(i, fin) };
}
export function enfants(o, n) {
  const r = [];
  let i = n.contenu;
  while (i < n.fin) { const c = lire(o, i); r.push(c); i = c.fin; }
  return r;
}
export function oid(v) {
  const p = v[0] >= 80 ? [2, v[0] - 80] : [Math.floor(v[0] / 40), v[0] % 40];
  let x = 0;
  for (let i = 1; i < v.length; i++) { x = x * 128 + (v[i] & 0x7f); if (!(v[i] & 0x80)) { p.push(x); x = 0; } }
  return p.join(".");
}
function texte(n) {
  const v = n.valeur;
  if (n.tag === 0x1e) { let s = ""; for (let i = 0; i + 1 < v.length; i += 2) s += String.fromCharCode(v[i] * 256 + v[i + 1]); return s; }
  return new TextDecoder().decode(v);
}
function entierHex(v) { let i = 0; while (i < v.length - 1 && v[i] === 0) i++; return hex(v.subarray(i)); }
// GeneralizedTime « AAAAMMJJhhmmss[.fff]Z » en date ISO.
export function heureIso(t) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:[.,](\d+))?Z$/.exec(t);
  if (!m) throw new Error("Heure du jeton illisible : " + t);
  const ms = m[7] ? Math.round(Number("0." + m[7]) * 1000) : 0;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms)).toISOString();
}

const OID = {
  donneesSignees: "1.2.840.113549.1.7.2",
  tstInfo: "1.2.840.113549.1.9.16.1.4",
  typeContenu: "1.2.840.113549.1.9.3",
  empreinteMessage: "1.2.840.113549.1.9.4",
  qcStatements: "1.3.6.1.5.5.7.1.3",
  horodatageQualifie: "0.4.0.19422.1.1", // esi4-qtstStatement-1, ETSI EN 319 422
  usageEtendu: "2.5.29.37",
  usageHorodatage: "1.3.6.1.5.5.7.3.8",
  identifiantCle: "2.5.29.14",
  nomCommun: "2.5.4.3",
  organisation: "2.5.4.10",
};
const HACHAGES = {
  "1.3.14.3.2.26": "SHA-1", "2.16.840.1.101.3.4.2.1": "SHA-256", "2.16.840.1.101.3.4.2.2": "SHA-384", "2.16.840.1.101.3.4.2.3": "SHA-512",
};
const SIGNATURES = {
  "1.2.840.113549.1.1.1": ["RSASSA-PKCS1-v1_5", null],
  "1.2.840.113549.1.1.5": ["RSASSA-PKCS1-v1_5", "SHA-1"],
  "1.2.840.113549.1.1.11": ["RSASSA-PKCS1-v1_5", "SHA-256"],
  "1.2.840.113549.1.1.12": ["RSASSA-PKCS1-v1_5", "SHA-384"],
  "1.2.840.113549.1.1.13": ["RSASSA-PKCS1-v1_5", "SHA-512"],
  "1.2.840.113549.1.1.10": ["RSA-PSS", null],
  "1.2.840.10045.4.3.2": ["ECDSA", "SHA-256"],
  "1.2.840.10045.4.3.3": ["ECDSA", "SHA-384"],
  "1.2.840.10045.4.3.4": ["ECDSA", "SHA-512"],
};
const COURBES = { "1.2.840.10045.3.1.7": "P-256", "1.3.132.0.34": "P-384", "1.3.132.0.35": "P-521" };

// La réponse : PKIStatusInfo puis le jeton. Statuts 0 (accordé) et 1 (accordé avec modifications) seulement.
export function jetonDeReponse(o) {
  const racine = lire(o, 0);
  if (racine.tag !== 0x30 || racine.fin !== o.length) throw new Error("Réponse de l'autorité illisible.");
  const [statut, jeton] = enfants(o, racine);
  const s = enfants(o, statut);
  const code = s.length && s[0].tag === 0x02 ? s[0].valeur[s[0].valeur.length - 1] : -1;
  if (code !== 0 && code !== 1) {
    const motif = s[1] && s[1].tag === 0x30 ? enfants(o, s[1]).map(texte).join(" ") : "";
    throw new Error("L'autorité a refusé la demande (statut " + code + (motif ? ", " + motif : "") + ").");
  }
  if (!jeton) throw new Error("L'autorité n'a pas renvoyé de jeton.");
  return o.slice(jeton.debut, jeton.fin);
}

function lireCertificat(o, c) {
  const tbs = enfants(o, enfants(o, c)[0]);
  let k = 0;
  if (tbs[0].tag === 0xa0) k = 1; // [0] version
  const serie = tbs[k].valeur, emetteur = o.subarray(tbs[k + 2].debut, tbs[k + 2].fin), sujet = tbs[k + 4], cle = tbs[k + 5];
  const noms = {};
  for (const rdn of enfants(o, sujet)) for (const att of enfants(o, rdn)) {
    const [type, val] = enfants(o, att);
    noms[oid(type.valeur)] = texte(val);
  }
  let horodatage = false, identifiantCle = null;
  for (const x of tbs.slice(k + 6)) {
    if (x.tag !== 0xa3) continue;
    for (const ext of enfants(o, enfants(o, x)[0])) {
      const e = enfants(o, ext);
      const id = oid(e[0].valeur), val = e[e.length - 1].valeur;
      if (id === OID.usageEtendu) horodatage = enfants(val, lire(val, 0)).some((u) => oid(u.valeur) === OID.usageHorodatage);
      if (id === OID.identifiantCle) identifiantCle = lire(val, 0).valeur;
    }
  }
  const algoCle = enfants(o, enfants(o, cle)[0]);
  return {
    serie, emetteur, horodatage, identifiantCle, spki: o.slice(cle.debut, cle.fin),
    typeCle: oid(algoCle[0].valeur), courbe: algoCle[1] && algoCle[1].tag === 0x06 ? COURBES[oid(algoCle[1].valeur)] : null,
    nom: noms[OID.nomCommun] || "", organisation: noms[OID.organisation] || "",
  };
}

// Le contenu signé : l'empreinte, l'heure, le numéro de série, le nonce, et la déclaration « qualifié ».
export function lireTstInfo(tst) {
  const f = enfants(tst, lire(tst, 0));
  const imprint = enfants(tst, f[2]);
  const r = {
    politique: oid(f[1].valeur),
    algorithme: oid(enfants(tst, imprint[0])[0].valeur),
    empreinte: imprint[1].valeur,
    numeroSerie: entierHex(f[3].valeur),
    heure: heureIso(texte(f[4])),
    nonce: null,
    qualifie: false,
  };
  for (const x of f.slice(5)) {
    if (x.tag === 0x02) r.nonce = entierHex(x.valeur);
    if (x.tag !== 0xa1) continue;
    for (const ext of enfants(tst, x)) {
      const e = enfants(tst, ext);
      if (oid(e[0].valeur) !== OID.qcStatements) continue;
      const val = e[e.length - 1].valeur;
      for (const decl of enfants(val, lire(val, 0))) if (oid(enfants(val, decl)[0].valeur) === OID.horodatageQualifie) r.qualifie = true;
    }
  }
  return r;
}

function signatureBrute(sig, taille) {
  // ECDSA : DER (r, s) vers r || s, chacun cadré à droite sur la taille de la courbe.
  const o = new Uint8Array(taille * 2);
  enfants(sig, lire(sig, 0)).forEach((n, k) => {
    let i = 0;
    while (i < n.valeur.length - 1 && n.valeur[i] === 0) i++;
    const v = n.valeur.subarray(i);
    if (v.length > taille || k > 1) throw new Error("Signature ECDSA illisible.");
    o.set(v, k * taille + taille - v.length);
  });
  return o;
}

// Lit le jeton (ContentInfo) et vérifie sa signature avec le certificat qu'il contient.
export async function analyserJeton(j) {
  const ci = enfants(j, lire(j, 0));
  if (oid(ci[0].valeur) !== OID.donneesSignees) throw new Error("Le jeton n'est pas une donnée signée.");
  const sd = enfants(j, enfants(j, ci[1])[0]);
  const encap = enfants(j, sd[2]);
  if (oid(encap[0].valeur) !== OID.tstInfo) throw new Error("Le jeton ne contient pas d'horodatage.");
  const tst = enfants(j, encap[1])[0].valeur;
  const info = lireTstInfo(tst);
  let certs = [], signataires = [];
  for (const c of sd.slice(3)) {
    if (c.tag === 0xa0) certs = enfants(j, c).filter((x) => x.tag === 0x30).map((x) => lireCertificat(j, x));
    if (c.tag === 0x31) signataires = enfants(j, c);
  }
  if (!signataires.length) throw new Error("Le jeton n'est pas signé.");
  const si = enfants(j, signataires[0]);
  const sid = si[1];
  let cert = null;
  if (sid.tag === 0x30) {
    const [emetteur, serie] = enfants(j, sid);
    const e = j.subarray(emetteur.debut, emetteur.fin);
    cert = certs.find((c) => egaux(c.serie, serie.valeur) && egaux(c.emetteur, e)) || null;
  } else if (sid.tag === 0x80) {
    cert = certs.find((c) => c.identifiantCle && egaux(c.identifiantCle, sid.valeur)) || null;
  }
  if (!cert) cert = certs.find((c) => c.horodatage) || null;
  if (!cert) throw new Error("Le jeton ne contient pas le certificat de l'autorité.");

  const hachage = HACHAGES[oid(enfants(j, si[2])[0].valeur)];
  if (!hachage) throw new Error("Algorithme d'empreinte de la signature inconnu.");
  let k = 3, attributs = null;
  if (si[k].tag === 0xa0) { attributs = si[k]; k++; }
  const algoSig = enfants(j, si[k]);
  const signature = si[k + 1].valeur;
  const sub = crypto.subtle;
  let signe;
  if (attributs) {
    let empreinteMessage = null, typeContenu = null;
    for (const att of enfants(j, attributs)) {
      const [type, valeurs] = enfants(j, att);
      const v = enfants(j, valeurs)[0];
      if (oid(type.valeur) === OID.empreinteMessage) empreinteMessage = v.valeur;
      if (oid(type.valeur) === OID.typeContenu) typeContenu = oid(v.valeur);
    }
    if (typeContenu !== OID.tstInfo) throw new Error("Attributs signés incohérents.");
    if (!egaux(empreinteMessage, new Uint8Array(await sub.digest(hachage, tst)))) throw new Error("L'empreinte signée ne correspond pas au contenu du jeton.");
    signe = j.slice(attributs.debut, attributs.fin);
    signe[0] = 0x31; // [0] IMPLICIT devient SET OF pour le calcul de la signature
  } else {
    signe = tst;
  }
  const [nomAlgo, hachageSig] = SIGNATURES[oid(algoSig[0].valeur)] || [];
  if (!nomAlgo) throw new Error("Algorithme de signature inconnu.");
  let valide = false;
  if (nomAlgo === "ECDSA") {
    if (!cert.courbe) throw new Error("Courbe de la clé inconnue.");
    const cle = await sub.importKey("spki", cert.spki, { name: "ECDSA", namedCurve: cert.courbe }, false, ["verify"]);
    const taille = { "P-256": 32, "P-384": 48, "P-521": 66 }[cert.courbe];
    valide = await sub.verify({ name: "ECDSA", hash: hachageSig }, cle, signatureBrute(signature, taille), signe);
  } else if (nomAlgo === "RSA-PSS") {
    const p = algoSig[1] ? enfants(j, algoSig[1]) : [];
    let hachagePss = "SHA-1", sel = 20;
    for (const x of p) {
      if (x.tag === 0xa0) hachagePss = HACHAGES[oid(enfants(j, enfants(j, x)[0])[0].valeur)] || hachagePss;
      if (x.tag === 0xa2) { const v = enfants(j, x)[0].valeur; sel = 0; for (const b of v) sel = sel * 256 + b; }
    }
    const cle = await sub.importKey("spki", cert.spki, { name: "RSA-PSS", hash: hachagePss }, false, ["verify"]);
    valide = await sub.verify({ name: "RSA-PSS", saltLength: sel }, cle, signature, signe);
  } else {
    const cle = await sub.importKey("spki", cert.spki, { name: "RSASSA-PKCS1-v1_5", hash: hachageSig || hachage }, false, ["verify"]);
    valide = await sub.verify({ name: "RSASSA-PKCS1-v1_5" }, cle, signature, signe);
  }
  if (!valide) throw new Error("La signature du jeton est fausse.");
  const autorite = cert.organisation && cert.nom.indexOf(cert.organisation) < 0 ? cert.nom + " (" + cert.organisation + ")" : cert.nom || cert.organisation;
  return { ...info, autorite };
}

// --- L'autorité ---------------------------------------------------------------------------------
export function configuration(env) {
  const url = (env.HORODATAGE_URL || "").trim();
  const id = (env.HORODATAGE_IDENTIFIANT || "").trim(), secret = env.HORODATAGE_SECRET || "";
  // Secondes entre deux demandes. Sectigo demande au moins 15 secondes aux scripts qui horodatent en série.
  const brut = String(env.HORODATAGE_INTERVALLE || "").trim(), choisi = brut === "" ? NaN : Number(brut);
  const intervalle = Number.isFinite(choisi) && choisi >= 0 ? choisi : url ? 1 : 15;
  return { adresses: url ? [url] : AUTORITES_PAR_DEFAUT, auth: id ? "Basic " + btoa(id + ":" + secret) : null, intervalle };
}

// Demande un jeton pour une empreinte, le vérifie, et renvoie le jeton (octets) avec ce qu'il dit.
export async function horodater(empreinte, config, envoyer = fetch) {
  const nonce = crypto.getRandomValues(new Uint8Array(8));
  const corps = requete(empreinte, nonce);
  let derniere = null;
  // Une adresse qui échoue, quelle qu'en soit la raison, laisse sa chance à la suivante.
  for (const adresse of config.adresses) {
    try {
      const entetes = { "Content-Type": "application/timestamp-query", Accept: "application/timestamp-reply" };
      if (config.auth) entetes.Authorization = config.auth;
      let r;
      try { r = await envoyer(adresse, { method: "POST", headers: entetes, body: corps }); }
      catch (e) { throw new Error("Autorité injoignable (" + (e && e.message || e) + ")."); }
      if (!r.ok) throw new Error("L'autorité répond " + r.status + ".");
      const jeton = jetonDeReponse(new Uint8Array(await r.arrayBuffer()));
      const infos = await analyserJeton(jeton);
      if (infos.algorithme !== "2.16.840.1.101.3.4.2.1" || !egaux(infos.empreinte, empreinte)) throw new Error("Le jeton ne porte pas l'empreinte demandée.");
      if (infos.nonce !== null && infos.nonce !== entierHex(nonce)) throw new Error("Le jeton ne répond pas à cette demande (nonce).");
      return { jeton, infos, adresse };
    } catch (e) {
      derniere = e;
    }
  }
  throw derniere || new Error("Aucune autorité configurée.");
}

// --- La base ----------------------------------------------------------------------------------
function lireCles(env, nom) {
  const brut = env[nom];
  if (!brut) return null;
  try {
    const cles = JSON.parse(brut);
    if (cles && typeof cles.default === "string" && cles.default) return cles.default;
    return Object.values(cles || {}).find((v) => typeof v === "string" && v) || null;
  } catch (_) {
    return null;
  }
}
function entetesServeur(cle) {
  return cle.startsWith("sb_secret_")
    ? { apikey: cle, "Content-Type": "application/json" }
    : { apikey: cle, Authorization: "Bearer " + cle, "Content-Type": "application/json" };
}
async function rpc(base, cle, nom, args, envoyer) {
  const r = await envoyer(base + "/rest/v1/rpc/" + nom, { method: "POST", headers: entetesServeur(cle), body: JSON.stringify(args || {}) });
  const t = await r.text();
  let corps = null;
  try { corps = t ? JSON.parse(t) : null; } catch (_) { corps = t; }
  if (!r.ok) throw new Error("Base : " + nom + " répond " + r.status + ".");
  return corps;
}

// Un passage : les leads en attente, à la cadence de l'autorité, pendant 50 secondes au plus (la planification
// relance la fonction chaque minute tant qu'il en reste). Chaque lead pris reçoit son jeton, ou son échec et la
// date du prochain essai.
export async function traiterLot(env, envoyer = fetch, options = {}) {
  const base = env.SUPABASE_URL || "";
  const cle = lireCles(env, "SUPABASE_SECRET_KEYS") || env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!base || !cle) return { erreur: "Fonction mal configurée." };
  const config = configuration(env);
  const budget = options.budget ?? 50000;
  const maintenant = options.maintenant || Date.now;
  const dormir = options.dormir || ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  const espace = config.intervalle * 1000, debut = maintenant();
  let pris = 0, faits = 0, echecs = 0;
  for (;;) {
    const lot = await rpc(base, cle, "ap_srv_horodatage_prendre", { p_limite: espace > 0 ? 1 : 10, p_intervalle: config.intervalle }, envoyer);
    // La base a daté la prise avant que sa réponse n'arrive : l'intervalle se compte d'ici, sans risque d'avance.
    const prise = maintenant();
    if (!Array.isArray(lot) || !lot.length) break;
    pris += lot.length;
    const r = await traiterPris(base, cle, lot, config, envoyer);
    faits += r.faits; echecs += r.echecs;
    if (espace <= 0) { if (lot.length < 10 || maintenant() - debut > budget) break; continue; }
    // La demande suivante attend l'intervalle, plus une seconde pour l'écart entre les horloges de la fonction et de la base.
    const attente = Math.max(0, prise + espace + 1000 - maintenant());
    if (maintenant() + attente - debut > budget) break;
    await dormir(attente);
  }
  return { pris, faits, echecs };
}

async function traiterPris(base, cle, lot, config, envoyer) {
  let faits = 0, echecs = 0;
  for (const t of lot) {
    let p;
    try {
      const { jeton, infos } = await horodater(dehex(t.empreinte), config, envoyer);
      p = { depot_id: t.depot_id, jeton: b64(jeton), heure: infos.heure, autorite: infos.autorite, qualifie: infos.qualifie, numero_serie: infos.numeroSerie, politique: infos.politique };
      faits++;
    } catch (e) {
      p = { depot_id: t.depot_id, erreur: String(e && e.message || e).slice(0, 480) };
      echecs++;
    }
    // Si la base ne répond pas, le lead reste « en cours » et sera repris cinq minutes plus tard.
    try { await rpc(base, cle, "ap_srv_horodatage_enregistrer", { p }, envoyer); } catch (_) { echecs++; }
  }
  return { faits, echecs };
}

export async function traiter(req) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: ENTETES_CORS });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non permise." }, 405);
  let demande = {};
  try { demande = await req.json(); } catch (_) { demande = {}; }
  if (demande && demande.action && demande.action !== "traiter") return reponse({ erreur: "Action inconnue." }, 400);
  const env = {};
  for (const k of ["SUPABASE_URL", "SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY", "HORODATAGE_URL", "HORODATAGE_IDENTIFIANT", "HORODATAGE_SECRET", "HORODATAGE_INTERVALLE"]) {
    env[k] = globalThis.Deno ? Deno.env.get(k) || "" : "";
  }
  const tache = traiterLot(env).catch((e) => ({ erreur: String(e && e.message || e) }));
  // Sur Supabase, la réponse part tout de suite et le passage continue en arrière-plan.
  const rt = globalThis.EdgeRuntime;
  if (rt && typeof rt.waitUntil === "function") {
    rt.waitUntil(tache);
    return reponse({ lance: true }, 202);
  }
  const r = await tache;
  return reponse(r, r.erreur ? 502 : 200);
}

if (globalThis.Deno && Deno.serve) Deno.serve(traiter);
