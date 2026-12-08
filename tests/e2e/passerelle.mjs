// Banc d'essai de bout en bout, sans réseau : une fausse passerelle Supabase en local.
//  * l'authentification (mot de passe, jeton de rafraîchissement, changement de mot de passe, API admin) ;
//  * les appels /rest/v1/rpc/ exécutés sur la vraie base (PGlite + migration), avec les rôles de Supabase ;
//  * /functions/v1/comptes, /functions/v1/push et /functions/v1/numero servis par le vrai code des fonctions ;
//  * un faux annuaire des entreprises et un faux Google Places, pour la fonction numero (/__numeros relit son journal) ;
//  * un faux service de notifications (https://push.test/) qui garde chaque message reçu, lisible sur /__push ;
//  * le temps réel : un serveur WebSocket qui parle le protocole Realtime 1.0.0 (phx_join, heartbeat, broadcast),
//    vérifie chaque canal avec ap_canal_permis et relaie ce que la base envoie par realtime.send ;
//  * la page elle-même, configurée pour viser cette passerelle.
// Lancer : node passerelle.mjs (ports 54321 et 8080)
import http from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const PORT_API = 54321;
const PORT_SITE = 8080;
const BASE = `http://localhost:${PORT_API}`;
const PUBLIQUE = 'sb_publishable_test';
const SECRETE = 'sb_secret_test';
const ici = new URL('.', import.meta.url);

// --- Base -----------------------------------------------------------------------
const db = new PGlite();
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text not null, raw_user_meta_data jsonb not null default '{}', last_sign_in_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
  $$;
  grant usage on schema public to anon, authenticated, service_role;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`);
await db.exec(readFileSync(new URL('../../supabase/migrations/0001_base.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0003_progression.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0004_droits.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0005_suppressions.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0006_doublons_carnet.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0007_rappel_engagement.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0008_vitrine.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0009_notifications.sql', ici), 'utf8'));
// Le schéma realtime de Supabase, en plus simple : realtime.send écrit le message et prévient la passerelle.
await db.exec(`
  create schema realtime;
  create table realtime.messages (topic text, extension text, payload jsonb, event text, private boolean, inserted_at timestamptz default now());
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language plpgsql as $$
  begin
    insert into realtime.messages (topic, extension, payload, event, private) values (send.topic, 'broadcast', send.payload, send.event, send.private);
    perform pg_notify('temps_reel', json_build_object('topic', send.topic, 'event', send.event, 'payload', send.payload)::text);
  end $$;
`);
await db.exec(readFileSync(new URL('../../supabase/migrations/0011_temps_reel.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0012_sessions.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0013_candidatures.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0014_candidatures_droits.sql', ici), 'utf8'));
// La preuve d'antériorité (0015) : sa planification (0016) demande pg_cron, absent ici.
await db.exec(readFileSync(new URL('../../supabase/migrations/0015_horodatage.sql', ici), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/0017_numeros.sql', ici), 'utf8'));
// SANS_0018=1 : la base d'avant la file d'appels, pour vérifier que le site d'après s'y tient.
if (!process.env.SANS_0018) await db.exec(readFileSync(new URL('../../supabase/migrations/0018_file_appels.sql', ici), 'utf8'));
// SANS_0019=1 : la base d'avant les leads intraitables.
if (!process.env.SANS_0018 && !process.env.SANS_0019) await db.exec(readFileSync(new URL('../../supabase/migrations/0019_intraitables.sql', ici), 'utf8'));
await db.query(`update app.reglages set valeur = '["admin@societe.fr"]'::jsonb where cle = 'admins_amorce'`);

// PGlite n'a qu'une connexion : chaque appel passe à son tour.
let file = Promise.resolve();
function enFile(fn) { const p = file.then(fn, fn); file = p.then(() => {}, () => {}); return p; }

// --- Comptes (ce que fait GoTrue) ----------------------------------------------------
const mdp = new Map();          // id -> mot de passe
const rafraichir = new Map();   // jeton de rafraîchissement -> id
const codes = new Map();        // adresse -> code de connexion en attente
const stats = { connexions: 0, rafraichissements: 0, mails: 0, canaux: 0, refus: 0, diffusions: 0, jetons: 0 };
const DUREE = 3600;

function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function jwt(id, email) { return b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: id, email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + DUREE }) + '.signature'; }
function lireJwt(t) {
  try {
    const p = JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch { return null; }
}
async function utilisateur(id) { const r = await enFile(() => db.query('select id, email from auth.users where id = $1', [id])); return r.rows[0] || null; }
async function parEmail(email) { const r = await enFile(() => db.query('select id, email from auth.users where lower(email) = lower($1)', [email])); return r.rows[0] || null; }
// Comme le vrai service : une connexion réussie note l'heure, un simple rafraîchissement non.
async function connecte(u) { await enFile(() => db.query('update auth.users set last_sign_in_at = now() where id = $1', [u.id])); return session(u); }
async function session(u) {
  const r = randomUUID();
  rafraichir.set(r, u.id);
  return { access_token: jwt(u.id, u.email), token_type: 'bearer', expires_in: DUREE, expires_at: Math.floor(Date.now() / 1000) + DUREE, refresh_token: r, user: { id: u.id, email: u.email } };
}
async function creerCompte(email, motDePasse) {
  try {
    const r = await enFile(() => db.query('insert into auth.users (email) values ($1) returning id, email', [email]));
    mdp.set(r.rows[0].id, motDePasse);
    return [200, r.rows[0]];
  } catch (e) {
    return [500, { code: 'unexpected_failure', message: 'Database error creating new user' }];
  }
}
// L'admin amorcé, comme s'il avait été créé dans le tableau de bord Supabase.
await creerCompte('admin@societe.fr', 'Admin-Essai-2026');

// --- RPC (ce que fait PostgREST) ------------------------------------------------------
async function rpc(nom, args, role, uid) {
  return enFile(async () => {
    const meta = await db.query(`select p.proargnames as noms, array(select format_type(t, null) from unnest(p.proargtypes::oid[]) t) as types
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [nom]);
    if (!meta.rows.length) return [404, { code: 'PGRST202', message: 'Could not find the function public.' + nom }];
    const noms = meta.rows[0].noms || [], types = meta.rows[0].types || [];
    const valeurs = [], morceaux = [];
    noms.forEach((n, i) => {
      if (!(n in args)) return;
      const v = args[n];
      valeurs.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
      morceaux.push(`${n} => $${valeurs.length}::${types[i]}`);
    });
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [uid ? JSON.stringify({ sub: uid, role }) : '']);
    try {
      const r = await db.query(`select public.${nom}(${morceaux.join(', ')}) as r`, valeurs);
      return [200, r.rows[0].r === undefined ? null : r.rows[0].r];
    } catch (e) {
      const code = String(e.code || '');
      const statut = code === '42501' ? (role === 'anon' ? 401 : 403) : code === '42883' ? 404 : (code.startsWith('P0') && code !== 'P0001') ? 500 : code === '23505' ? 409 : 400;
      return [statut, { code, message: e.message, details: null, hint: null }];
    } finally {
      await db.exec('reset role');
      await db.query(`select set_config('request.jwt.claims', '', false)`);
    }
  });
}

// --- Fonction comptes : le vrai code, avec un environnement Deno simulé ---------------
// Une paire VAPID d'essai, comme celle que l'administrateur génère dans Réglages.
const b64u = (o) => Buffer.from(o).toString('base64url');
const vapidPaire = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
// SANS_VAPID=1 : la plateforme n'a pas encore sa clé (pour voir l'écran de réglage).
const VAPID_CLES = process.env.SANS_VAPID ? '' : b64u(new Uint8Array(await crypto.subtle.exportKey('raw', vapidPaire.publicKey))) + '.' + (await crypto.subtle.exportKey('jwk', vapidPaire.privateKey)).d;
globalThis.Deno = {
  env: { get: (k) => ({ SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRETE }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLIQUE }), VAPID_CLES,
    // SANS_GOOGLE=1 : la recherche de numéro n'est pas branchée.
    GOOGLE_PLACES_CLE: process.env.SANS_GOOGLE ? '' : 'cle-essai-google' })[k] },
  serve: () => {},
};
// Le faux service de notifications : ce que la fonction push y envoie est gardé tel quel.
const pousses = [];
const fetchReel = globalThis.fetch;
globalThis.fetch = async (cible, options) => {
  const u = typeof cible === 'string' ? cible : cible.url;
  // L'annuaire et Google, tels que les voit la fonction numero : une plomberie à Caen, avec sa fiche Google.
  if (u.startsWith('https://recherche-entreprises.api.gouv.fr/')) {
    const siren = new URL(u).searchParams.get('q');
    const et = { siret: siren + '00017', adresse: '5 RUE DES ESSAIS 14000 CAEN', code_postal: '14000', libelle_commune: 'CAEN', latitude: '49.18', longitude: '-0.37', etat_administratif: 'A' };
    return new Response(JSON.stringify({ results: [{ siren, nom_complet: 'PLOMBERIE ESSAI', nom_raison_sociale: 'PLOMBERIE ESSAI', etat_administratif: 'A', statut_diffusion: 'O', siege: et, matching_etablissements: [et], dirigeants: [] }] }), { status: 200 });
  }
  if (u.startsWith('https://places.googleapis.com/')) {
    stats.google = (stats.google || 0) + 1;
    if (u.endsWith('places:searchText')) return new Response(JSON.stringify({ places: [{ id: 'ChIJ-essai' }] }), { status: 200 });
    return new Response(JSON.stringify({ id: 'ChIJ-essai', displayName: { text: 'Plomberie Essai' }, formattedAddress: '5 Rue des Essais, 14000 Caen, France',
      addressComponents: [{ longText: '14000', types: ['postal_code'] }, { longText: 'Caen', types: ['locality'] }], location: { latitude: 49.18, longitude: -0.37 },
      nationalPhoneNumber: '02 31 00 11 22', internationalPhoneNumber: '+33 2 31 00 11 22', businessStatus: 'OPERATIONAL', googleMapsUri: 'https://maps.google.com/?cid=1' }), { status: 200 });
  }
  if (u.startsWith('https://push.test/')) {
    const h = new Headers(options && options.headers);
    pousses.push({ endpoint: u, autorisation: h.get('authorization'), encodage: h.get('content-encoding'), ttl: h.get('ttl'), urgence: h.get('urgency'), corps: b64u(new Uint8Array(options.body)) });
    return new Response(null, { status: u.includes('/mort') ? 410 : 201 });
  }
  return fetchReel(cible, options);
};
const dossier = mkdtempSync(join(tmpdir(), 'fonction-'));
writeFileSync(join(dossier, 'comptes.mjs'), readFileSync(new URL('../../supabase/functions/comptes/index.ts', ici), 'utf8'));
const { traiter } = await import(join(dossier, 'comptes.mjs'));
writeFileSync(join(dossier, 'push.mjs'), readFileSync(new URL('../../supabase/functions/push/index.ts', ici), 'utf8'));
const { traiter: traiterPush } = await import(join(dossier, 'push.mjs'));
writeFileSync(join(dossier, 'numero.mjs'), readFileSync(new URL('../../supabase/functions/numero/index.ts', ici), 'utf8'));
const { traiter: traiterNumero } = await import(join(dossier, 'numero.mjs'));

// --- Serveur API ----------------------------------------------------------------------
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};
function envoyer(res, statut, corps) {
  res.writeHead(statut, { ...CORS, 'Content-Type': 'application/json' });
  res.end(corps === undefined ? '' : JSON.stringify(corps));
}
function lireCorps(req) {
  return new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => ok(d)); });
}

const serveurApi = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  const url = new URL(req.url, BASE);
  const brut = await lireCorps(req);
  let corps = {};
  try { corps = brut ? JSON.parse(brut) : {}; } catch { envoyer(res, 400, { message: 'json invalide' }); return; }
  const apikey = req.headers.apikey || '';
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (apikey !== PUBLIQUE && apikey !== SECRETE) { envoyer(res, 401, { message: 'Invalid API key' }); return; }
  const chemin = url.pathname;

  if (chemin === '/__stats') { envoyer(res, 200, stats); return; }

  if (chemin === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
    const u = await parEmail(corps.email || '');
    if (!u || mdp.get(u.id) !== corps.password) { envoyer(res, 400, { code: 'invalid_credentials', message: 'Invalid login credentials' }); return; }
    stats.connexions++;
    envoyer(res, 200, await connecte(u)); return;
  }
  if (chemin === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    const id = rafraichir.get(corps.refresh_token);
    if (!id) { envoyer(res, 400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }); return; }
    rafraichir.delete(corps.refresh_token);
    stats.rafraichissements++;
    envoyer(res, 200, await session(await utilisateur(id))); return;
  }
  // Code par mail : comme GoTrue, rien ne part vers une adresse sans compte, et le code ne sert qu'une fois.
  if (chemin === '/auth/v1/otp') {
    const u = await parEmail(corps.email || '');
    if (!u) { envoyer(res, 422, { code: 422, error_code: 'otp_disabled', msg: 'Signups not allowed for otp' }); return; }
    codes.set(u.id, '123456'); stats.mails++;
    envoyer(res, 200, {}); return;
  }
  if (chemin === '/auth/v1/verify') {
    const u = corps.type === 'email' ? await parEmail(corps.email || '') : null;
    if (!u || codes.get(u.id) !== corps.token) { envoyer(res, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }); return; }
    codes.delete(u.id); stats.connexions++;
    envoyer(res, 200, await connecte(u)); return;
  }
  if (chemin === '/auth/v1/logout') { res.writeHead(204, CORS); res.end(); return; }
  if (chemin === '/auth/v1/user') {
    const p = lireJwt(bearer);
    if (!p) { envoyer(res, 401, { code: 'bad_jwt', message: 'invalid JWT' }); return; }
    if (req.method === 'PUT') {
      if (!corps.password || corps.password.length < 6) { envoyer(res, 422, { code: 'weak_password', message: 'Password should be at least 6 characters.' }); return; }
      if (mdp.get(p.sub) === corps.password) { envoyer(res, 422, { code: 'same_password', message: 'New password should be different from the old password.' }); return; }
      mdp.set(p.sub, corps.password);
    }
    envoyer(res, 200, await utilisateur(p.sub)); return;
  }
  if (chemin.startsWith('/auth/v1/admin/users')) {
    if (apikey !== SECRETE) { envoyer(res, 403, { message: 'User not allowed' }); return; }
    const id = chemin.split('/')[5];
    if (req.method === 'POST' && !id) {
      if (await parEmail(corps.email)) { envoyer(res, 422, { code: 'email_exists', msg: 'A user with this email address has already been registered' }); return; }
      const [s, r] = await creerCompte(corps.email, corps.password);
      envoyer(res, s, r); return;
    }
    if (req.method === 'PUT' && id) { mdp.set(id, corps.password); envoyer(res, 200, await utilisateur(id)); return; }
    if (req.method === 'DELETE' && id) { await enFile(() => db.query('delete from auth.users where id = $1', [id])); envoyer(res, 200, {}); return; }
  }
  if (chemin.startsWith('/rest/v1/rpc/')) {
    const nom = chemin.slice('/rest/v1/rpc/'.length);
    let role = 'anon', uid = null;
    if (apikey === SECRETE && !bearer) role = 'service_role';
    else if (bearer) {
      const p = lireJwt(bearer);
      if (!p) { envoyer(res, 401, { code: 'PGRST301', message: 'JWT expired' }); return; }
      role = 'authenticated'; uid = p.sub;
    }
    const [s, r] = await rpc(nom, corps, role, uid);
    envoyer(res, s, r); return;
  }
  if (chemin === '/__push') { envoyer(res, 200, { messages: pousses, vapid: VAPID_CLES.split('.')[0] }); return; }
  // Ce que fait la planification chaque minute en production : préparer les rappels dus.
  if (chemin === '/__preparer') { const r = await enFile(() => db.query('select app.push_preparer() as n')); envoyer(res, 200, { n: r.rows[0].n }); return; }
  // L'horodatage qualifié appelle une autorité extérieure : hors de ce banc, la page le réveille seulement.
  if (chemin === '/functions/v1/horodatage') { envoyer(res, 200, { traites: 0 }); return; }
  // Le journal des recherches de numéro, tel que la base le garde : l'issue, jamais le numéro.
  if (chemin === '/__numeros') {
    const r = await enFile(() => db.query('select resultat, google, facture from app.numeros_recherches order by id'));
    envoyer(res, 200, { recherches: r.rows, google: stats.google || 0 }); return;
  }
  if (chemin === '/functions/v1/comptes' || chemin === '/functions/v1/push' || chemin === '/functions/v1/numero') {
    const entetes = new Headers();
    Object.entries(req.headers).forEach(([k, v]) => entetes.set(k, Array.isArray(v) ? v.join(',') : v));
    const traiteur = chemin.endsWith('/push') ? traiterPush : chemin.endsWith('/numero') ? traiterNumero : traiter;
    const r = await traiteur(new Request(BASE + chemin, { method: req.method, headers: entetes, body: req.method === 'GET' ? undefined : (brut || undefined) }));
    const t = await r.text();
    res.writeHead(r.status, { ...CORS, 'Content-Type': 'application/json' });
    res.end(t); return;
  }
  envoyer(res, 404, { message: 'inconnu : ' + chemin });
});
serveurApi.listen(PORT_API, () => console.log('passerelle prête sur ' + BASE));

// --- Le temps réel (ce que fait Realtime) ----------------------------------------------------
const abonnes = new Map();   // canal -> prises abonnées
function trame(texte) {
  const d = Buffer.from(texte);
  let tete;
  if (d.length < 126) tete = Buffer.from([0x81, d.length]);
  else if (d.length < 65536) { tete = Buffer.alloc(4); tete[0] = 0x81; tete[1] = 126; tete.writeUInt16BE(d.length, 2); }
  else { tete = Buffer.alloc(10); tete[0] = 0x81; tete[1] = 127; tete.writeBigUInt64BE(BigInt(d.length), 2); }
  return Buffer.concat([tete, d]);
}
async function messageWs(m, ecrire, sujets, prise) {
  const canal = String(m.topic || '').replace(/^realtime:/, '');
  const repondre = (statut, reponse) => ecrire({ topic: m.topic, event: 'phx_reply', payload: { status: statut, response: reponse }, ref: m.ref, join_ref: m.join_ref });
  if (m.event === 'heartbeat') { repondre('ok', {}); return; }
  if (m.event === 'access_token') { stats.jetons++; return; }
  if (m.event === 'phx_leave') { sujets.delete(canal); abonnes.get(canal)?.delete(prise); repondre('ok', {}); return; }
  if (m.event !== 'phx_join') return;
  const p = lireJwt(m.payload && m.payload.access_token);
  if (!p) { stats.refus++; repondre('error', { reason: 'InvalidJWTExpiration: Token has expired' }); return; }
  const [s, permis] = await rpc('ap_canal_permis', { p_topic: canal }, 'authenticated', p.sub);
  if (s !== 200 || permis !== true) { stats.refus++; repondre('error', { reason: 'Unauthorized: You do not have permissions to read from this Channel topic: ' + canal }); return; }
  sujets.add(canal);
  if (!abonnes.has(canal)) abonnes.set(canal, new Set());
  abonnes.get(canal).add(prise);
  stats.canaux++;
  repondre('ok', { postgres_changes: [] });
}
serveurApi.on('upgrade', (req, prise) => {
  const u = new URL(req.url, BASE);
  if (u.pathname !== '/realtime/v1/websocket' || u.searchParams.get('apikey') !== PUBLIQUE || u.searchParams.get('vsn') !== '1.0.0') { prise.destroy(); return; }
  const accepte = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  prise.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accepte + '\r\n\r\n');
  let tampon = Buffer.alloc(0);
  const sujets = new Set();
  const ecrire = (o) => { try { prise.write(trame(JSON.stringify(o))); } catch { /* prise fermée */ } };
  prise.on('data', (morceau) => {
    tampon = Buffer.concat([tampon, morceau]);
    while (tampon.length >= 2) {
      const op = tampon[0] & 0x0f, masque = tampon[1] & 0x80;
      let long = tampon[1] & 0x7f, pos = 2;
      if (long === 126) { if (tampon.length < 4) return; long = tampon.readUInt16BE(2); pos = 4; }
      else if (long === 127) { if (tampon.length < 10) return; long = Number(tampon.readBigUInt64BE(2)); pos = 10; }
      const cle = masque ? tampon.subarray(pos, pos + 4) : null;
      if (masque) pos += 4;
      if (tampon.length < pos + long) return;
      let charge = Buffer.from(tampon.subarray(pos, pos + long));
      if (cle) for (let i = 0; i < charge.length; i++) charge[i] ^= cle[i % 4];
      tampon = tampon.subarray(pos + long);
      if (op === 8) { prise.end(); return; }
      if (op === 1) { let m = null; try { m = JSON.parse(charge.toString()); } catch { continue; } messageWs(m, ecrire, sujets, prise); }
    }
  });
  const fin = () => sujets.forEach((c) => abonnes.get(c)?.delete(prise));
  prise.on('close', fin);
  prise.on('error', fin);
});
await db.listen('temps_reel', (texte) => {
  const m = JSON.parse(texte);
  for (const prise of abonnes.get(m.topic) || []) {
    stats.diffusions++;
    try { prise.write(trame(JSON.stringify({ topic: 'realtime:' + m.topic, event: 'broadcast', payload: { event: m.event, payload: m.payload, type: 'broadcast', meta: { id: randomUUID() } }, ref: null }))); } catch { /* prise fermée */ }
  }
});

// --- La page, configurée pour la passerelle ------------------------------------------
// La page publiée vise le vrai projet : on la redirige vers la passerelle, quelle que soit l'adresse écrite.
const page = readFileSync(new URL('../../index.html', ici), 'utf8')
  .replace(/supabaseUrl: "[^"]*"/, `supabaseUrl: "${BASE}"`)
  .replace(/clePublique: "[^"]*"/, `clePublique: "${PUBLIQUE}"`);
if (!page.includes(BASE)) throw new Error('configuration de la page introuvable');
// Le service worker, le manifeste et les icônes sont servis tels quels ; tout le reste est la page.
const TYPES = { js: 'text/javascript; charset=utf-8', webmanifest: 'application/manifest+json', png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg' };
http.createServer((req, res) => {
  const chemin = new URL(req.url, 'http://localhost').pathname;
  const m = chemin.match(/^\/(sw\.js|manifest\.webmanifest|marque\/[\w.-]+)$/);
  if (m) {
    try {
      const corps = readFileSync(new URL('../../' + m[1], ici));
      res.writeHead(200, { 'Content-Type': TYPES[m[1].split('.').pop()] || 'application/octet-stream' });
      res.end(corps); return;
    } catch (_) { res.writeHead(404); res.end(); return; }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(PORT_SITE, () => console.log(`page prête sur http://localhost:${PORT_SITE}/`));
