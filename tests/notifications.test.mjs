// Tests des notifications : la base (abonnements, file, rappels, statuts, commissions, nouveaux leads)
// et la fonction « push » (chiffrement RFC 8291 contre le vecteur de la norme, signature VAPID, aller-retour).
// Lancer : cd tests && node notifications.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let reussis = 0;
const echecs = [];
function ok(cond, libelle) {
  if (cond) { reussis++; return; }
  echecs.push(libelle);
  console.log('ÉCHEC  ' + libelle);
}
async function attendErreur(promesse, motif, libelle) {
  try { await promesse; ok(false, libelle + ' (aucune erreur levée)'); }
  catch (e) { const t = String(e && (e.message || e)), c = String(e && e.code || ''); ok(motif.test(t) || motif.test(c), libelle + ' [' + c + ' ' + t + ']'); }
}

// =====================================================================================
// 1. La fonction push : chiffrement, signature
// =====================================================================================
const dossier = mkdtempSync(join(tmpdir(), 'push-'));
writeFileSync(join(dossier, 'push.mjs'), readFileSync(new URL('../supabase/functions/push/index.ts', import.meta.url), 'utf8'));
const push = await import(join(dossier, 'push.mjs'));
const { chiffrer, deb64url, b64url, jetonVapid, lireVapid, message, traiter } = push;
const sub = crypto.subtle;

// Le vecteur de la RFC 8291, section 5 et annexe A.
const V = {
  clair: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPriv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPriv: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPub: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  sel: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  corps: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
function jwk(pub, priv) {
  const P = deb64url(pub);
  return { kty: 'EC', crv: 'P-256', x: b64url(P.slice(1, 33)), y: b64url(P.slice(33, 65)), d: priv, ext: true };
}
async function paireEcdh(pub, priv) {
  const privateKey = await sub.importKey('jwk', jwk(pub, priv), { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicKey = await sub.importKey('raw', deb64url(pub), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  return { privateKey, publicKey };
}
const paireAs = await paireEcdh(V.asPub, V.asPriv);
const corps = await chiffrer(deb64url(V.clair), deb64url(V.uaPub), deb64url(V.auth), deb64url(V.sel), paireAs);
ok(b64url(corps) === V.corps, 'le chiffrement donne octet pour octet le message de la RFC 8291');

// Déchiffrer comme le ferait le téléphone : la même dérivation, côté appareil.
async function hmac(cle, d) { const k = await sub.importKey('raw', cle, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return new Uint8Array(await sub.sign('HMAC', k, d)); }
const enc = new TextEncoder();
function concat(...p) { const o = new Uint8Array(p.reduce((t, x) => t + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; }
async function dechiffrer(c, uaPub, uaPriv, auth) {
  const sel = c.slice(0, 16), idlen = c[20], asPub = c.slice(21, 21 + idlen), donnees = c.slice(21 + idlen);
  const ua = await sub.importKey('jwk', jwk(uaPub, uaPriv), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const as = await sub.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await sub.deriveBits({ name: 'ECDH', public: as }, ua, 256));
  const ikm = await hmac(await hmac(auth, secret), concat(enc.encode('WebPush: info\0'), deb64url(uaPub), asPub, new Uint8Array([1])));
  const prk = await hmac(sel, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const k = await sub.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const clair = new Uint8Array(await sub.decrypt({ name: 'AES-GCM', iv: nonce }, k, donnees));
  ok(clair[clair.length - 1] === 2, 'le dernier enregistrement porte le délimiteur 2');
  return new TextDecoder().decode(clair.slice(0, -1));
}
ok(await dechiffrer(corps, V.uaPub, V.uaPriv, deb64url(V.auth)) === 'When I grow up, I want to be a watermelon', 'le message de la RFC se déchiffre');

// Un vrai aller-retour, avec des clés tirées au hasard et un message Hiranali.
const appareil = await sub.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const appPub = b64url(new Uint8Array(await sub.exportKey('raw', appareil.publicKey)));
const appPriv = (await sub.exportKey('jwk', appareil.privateKey)).d;
const authApp = crypto.getRandomValues(new Uint8Array(16));
const msg = message({ titre: 'Rappel : Boulangerie Martin', corps: 'Sophie Martin. Prévu à 15 h 30.', lien: '#/appel/abc', cle: 'rappel:1' });
ok(msg.web_push === 8030 && msg.notification.navigate === 'https://projetabra.github.io/HIRANALI/#/appel/abc', 'le message suit le format déclaratif, avec le lien complet');
const c2 = await chiffrer(enc.encode(JSON.stringify(msg)), deb64url(appPub), authApp);
const relu = JSON.parse(await dechiffrer(c2, appPub, appPriv, authApp));
ok(relu.notification.title === 'Rappel : Boulangerie Martin', "l'appareil relit le message envoyé");
ok(c2.length < 4096, 'le message tient dans un enregistrement');

// VAPID : une paire comme celle que génère l'écran Réglages, et la signature vérifiée avec la clé publique.
const vp = await sub.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const vpPub = b64url(new Uint8Array(await sub.exportKey('raw', vp.publicKey)));
const vpD = (await sub.exportKey('jwk', vp.privateKey)).d;
const vapid = lireVapid(vpPub + '.' + vpD);
ok(vapid && vapid.publique === vpPub, 'la clé VAPID_CLES se lit');
ok(lireVapid('n.importe') === null && lireVapid('') === null && lireVapid(vpPub) === null, 'une clé VAPID_CLES abîmée est refusée');
const jwt = await jetonVapid(vapid, 'https://web.push.apple.com', Date.UTC(2026, 11, 5, 12));
const [h64, p64, s64] = jwt.split('.');
const charge = JSON.parse(new TextDecoder().decode(deb64url(p64)));
ok(charge.aud === 'https://web.push.apple.com' && charge.sub === 'https://projetabra.github.io/HIRANALI/' && charge.exp === Date.UTC(2026, 11, 5, 12) / 1000 + 43200, 'le jeton VAPID porte audience, sujet et expiration');
ok(JSON.parse(new TextDecoder().decode(deb64url(h64))).alg === 'ES256', 'le jeton VAPID est signé en ES256');
ok(await sub.verify({ name: 'ECDSA', hash: 'SHA-256' }, vp.publicKey, deb64url(s64), enc.encode(h64 + '.' + p64)), 'la signature VAPID se vérifie avec la clé publique');

const r = await traiter(new Request('https://x/functions/v1/push', { method: 'GET' }));
ok(r.status === 200 && (await r.json()).cle === null, 'sans clé posée, la fonction le dit sans erreur');

// =====================================================================================
// 2. La base
// =====================================================================================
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
for (const f of ['0001_base', '0003_progression', '0004_droits', '0005_suppressions', '0006_doublons_carnet', '0007_rappel_engagement', '0008_vitrine', '0009_notifications']) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8'));
}
// Rejouable : posée une deuxième fois sans effet.
await db.exec(readFileSync(new URL('../supabase/migrations/0009_notifications.sql', import.meta.url), 'utf8'));

async function sous(role, uid, fn) {
  await db.exec(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [uid ? JSON.stringify({ sub: uid, role }) : '']);
  try { return await fn(); }
  finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`); }
}
async function rpc(role, uid, nom, args = []) {
  const marques = args.map((_, i) => '$' + (i + 1)).join(', ');
  return sous(role, uid, async () => (await db.query(`select public.${nom}(${marques}) as r`, args)).rows[0].r);
}
const en = (uid, nom, ...args) => rpc('authenticated', uid, nom, args);
const srv = (nom, ...args) => rpc('service_role', null, nom, args);
async function creerCompte(email) { return (await db.query('insert into auth.users (email) values ($1) returning id', [email])).rows[0].id; }
async function inviter(email, profil) { await srv('ap_srv_inviter', email); const id = await creerCompte(email); await srv('ap_srv_creer_profil', id, JSON.stringify(profil)); return id; }
async function notifs(uid) { return (await db.query('select * from app.notifications where user_id = $1 order by id', [uid])).rows; }

await db.query(`update app.reglages set valeur = '["admin@societe.fr"]'::jsonb where cle = 'admins_amorce'`);
const admin = await creerCompte('admin@societe.fr');
const c1 = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client Un', secteur: 'Télécoms' }));
const m1 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission Un', anteriorite_mois: 12 }));
const a1 = await inviter('a1@exemple.fr', { role: 'apporteur', nom: 'Alice Martin' });
await en(a1, 'ap_mdp_modifie'); await en(a1, 'ap_accepter_charte');
const cl = await inviter('client@exemple.fr', { role: 'client', nom: 'Claire Client', client_id: c1.id });
await en(cl, 'ap_mdp_modifie');

// Formats lisibles
const fmt = (await db.query(`select app.euros(150) a, app.euros(1250.5) b, app.euros(12000) c, app.heure_fr('2026-12-05T08:00:00Z') d, app.heure_fr('2026-12-05T14:30:00Z') e`)).rows[0];
ok(fmt.a === '150 €' && fmt.b === '1 250,50 €' && fmt.c === '12 000 €', 'les montants se lisent à la française : ' + JSON.stringify(fmt));
ok(fmt.d === '9 h' && fmt.e === '15 h 30', "l'heure se lit à Paris : " + fmt.d + ' / ' + fmt.e);

// Abonnements
const ABO = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', p256dh: appPub, auth: b64url(authApp), appareil: 'Essai' };
await attendErreur(rpc('anon', null, 'ap_push_abonner', [JSON.stringify(ABO)]), /permission denied/, 'un anonyme ne peut pas abonner un appareil');
await attendErreur(en(a1, 'ap_push_abonner', JSON.stringify({ ...ABO, endpoint: 'http://pas-sur.fr/x' })), /invalide/, 'un abonnement sans https est refusé');
await attendErreur(en(a1, 'ap_push_abonner', JSON.stringify({ ...ABO, p256dh: 'court' })), /invalide/, 'une clé d’abonnement abîmée est refusée');
ok((await en(a1, 'ap_push_abonner', JSON.stringify(ABO))).appareils === 1, "l'apporteur abonne son téléphone");
ok((await en(a1, 'ap_push_abonner', JSON.stringify(ABO))).appareils === 1, 'le même appareil ne compte qu’une fois');
for (let i = 0; i < 12; i++) await en(a1, 'ap_push_abonner', JSON.stringify({ ...ABO, endpoint: ABO.endpoint + '-' + i }));
ok((await db.query('select count(*)::int n from app.abonnements_push where user_id = $1', [a1])).rows[0].n === 10, 'dix appareils au plus par personne');
await db.query('delete from app.abonnements_push where user_id = $1', [a1]);
await en(a1, 'ap_push_abonner', JSON.stringify(ABO));
await attendErreur(en(a1, 'ap_srv_push_lot', 100), /permission denied/, "l'apporteur ne lit pas la file d'envoi");
await attendErreur(sous('authenticated', a1, () => db.query('select * from app.notifications')), /permission denied/, 'la file ne se lit pas directement');

// Rappels : à l'heure dite, une seule fois, et rien pour une fiche qui n'est plus à rappeler
const f1 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Boulangerie Martin', contact: 'Sophie Martin', fonction: 'Gérante', telephone: '06 12 34 56 78', mission_id: m1.id }));
const dans = (s) => new Date(Date.now() + s * 1000).toISOString();
await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ ...f1, etape: 'a_rappeler', rappel_le: dans(3600) }));
let n = await db.query('select app.push_preparer() n');
ok(n.rows[0].n === 0 && (await notifs(a1)).length === 0, 'un rappel dans une heure ne part pas maintenant');
await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ ...f1, etape: 'a_rappeler', rappel_le: dans(20) }));
n = await db.query('select app.push_preparer() n');
let liste = await notifs(a1);
ok(n.rows[0].n === 1 && liste.length === 1, 'le rappel arrivé à échéance entre dans la file');
ok(liste[0].titre === 'Rappel : Boulangerie Martin' && /^Sophie Martin, Gérante\. Prévu à \d{1,2} h/.test(liste[0].corps) && liste[0].lien === '#/appel/' + f1.id, 'le rappel dit qui et à quelle heure : ' + liste[0].corps);
await db.query('select app.push_preparer()');
ok((await notifs(a1)).length === 1, 'un même rappel ne part qu’une fois');
const f2 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Dupuis', telephone: '06 22 33 44 55', mission_id: m1.id, etape: 'pas_interesse', rappel_le: dans(10) }));
await db.query('select app.push_preparer()');
ok((await notifs(a1)).length === 1, 'une fiche mise de côté ne sonne pas');

// Envoi : le lot est pris une fois, marqué envoyé, les appareils morts oubliés
const lot = await srv('ap_srv_push_lot', 100);
ok(lot.length === 1 && lot[0].abonnements.length === 1 && lot[0].urgent === true && lot[0].abonnements[0].p256dh === appPub, 'le lot porte la notification et ses appareils');
ok((await srv('ap_srv_push_lot', 100)).length === 0, 'une notification prise ne repart pas aussitôt');
const fait = await srv('ap_srv_push_fait', JSON.stringify({ envoyes: [lot[0].id], morts: [] }));
ok(fait.envoyes === 1 && (await notifs(a1))[0].envoye_le !== null, 'la notification envoyée est marquée');

// Statuts : le client valide, l'apporteur est prévenu ; ce que l'apporteur fait lui-même ne le notifie pas
const d1 = await en(a1, 'ap_deposer', JSON.stringify({ mission_id: m1.id, societe: 'Atelier Vasseur', contact: 'Jean Vasseur', telephone: '06 39 98 21 01', accord_prospect: true, type: 'rappel', creneaux: 'Jeudi vers 14 h' }));
liste = await notifs(a1);
ok(liste.length === 1, "l'apporteur n'est pas prévenu de son propre dépôt");
// Le client n'a pas d'appareil : rien pour lui. L'admin non plus.
ok((await notifs(cl)).length === 0 && (await notifs(admin)).length === 0, 'personne sans appareil ne reçoit rien');
await en(cl, 'ap_push_abonner', JSON.stringify({ ...ABO, endpoint: 'https://web.push.apple.com/client-1' }));
await en(admin, 'ap_push_abonner', JSON.stringify({ ...ABO, endpoint: 'https://web.push.apple.com/admin-1' }));
await en(cl, 'ap_client_maj_depot', d1.id, 'recevable', '');
liste = await notifs(a1);
ok(liste.length === 2 && liste[1].titre === 'Lead n° ' + d1.numero + ' validé' && liste[1].corps === 'Atelier Vasseur.' && liste[1].lien === '#/lead/' + d1.id, "l'apporteur apprend que son lead est validé");
await en(cl, 'ap_client_maj_depot', d1.id, 'perdu', 'Déjà équipé ailleurs');
liste = await notifs(a1);
ok(liste[2].titre === 'Lead n° ' + d1.numero + ' perdu' && liste[2].corps === 'Atelier Vasseur. Déjà équipé ailleurs', 'le motif accompagne le statut');

// Un nouveau lead : la société et le client de la mission, chacun vers sa page
const d2 = await en(a1, 'ap_deposer', JSON.stringify({ mission_id: m1.id, societe: 'Studio Lumière', contact: 'Inès Caradec', telephone: '06 39 98 21 02', accord_prospect: true, type: 'rappel', creneaux: 'Demain matin' }));
const pourClient = await notifs(cl), pourAdmin = await notifs(admin);
ok(pourClient.length === 1 && pourClient[0].titre === 'Nouveau lead n° ' + d2.numero && pourClient[0].lien === '#/c/lead/' + d2.id, 'le client de la mission est prévenu du nouveau lead');
ok(pourAdmin.length === 1 && pourAdmin[0].lien === '#/a/lead/' + d2.id && pourAdmin[0].corps === 'Studio Lumière. Rappel souhaité : Demain matin.', 'la société aussi');
// Un doublon ne dérange personne
await en(a1, 'ap_deposer', JSON.stringify({ mission_id: m1.id, societe: 'Studio Lumière', contact: 'Inès Caradec', telephone: '06 39 98 21 02', accord_prospect: true, type: 'rappel', creneaux: 'Demain' }));
ok((await notifs(cl)).length === 1 && (await notifs(admin)).length === 1, 'un doublon ne fait pas sonner les téléphones');

// Commission payée
await en(admin, 'ap_admin_maj_depot', d2.id, JSON.stringify({ statut: 'signe', commission: 150, commission_statut: 'due' }));
liste = await notifs(a1);
const avantPaye = liste.length;
ok(liste[liste.length - 1].titre === 'Lead n° ' + d2.numero + ' signé', "la signature prévient l'apporteur");
await en(admin, 'ap_admin_maj_depot', d2.id, JSON.stringify({ commission_statut: 'payee', commission_payee_le: '2026-12-05' }));
liste = await notifs(a1);
ok(liste.length === avantPaye + 1 && liste[liste.length - 1].titre === 'Commission payée : 150 €' && liste[liste.length - 1].corps === 'Lead n° ' + d2.numero + ', Studio Lumière.', 'la commission payée aussi');
await en(admin, 'ap_admin_maj_depot', d2.id, JSON.stringify({ commission_statut: 'payee', motif: 'Relu' }));
ok((await notifs(a1)).length === avantPaye + 1, 'une commission déjà payée ne repart pas');

// Désabonnement
ok((await en(a1, 'ap_push_desabonner', ABO.endpoint)).appareils === 0, "l'apporteur désabonne son téléphone");
await srv('ap_srv_push_fait', JSON.stringify({ envoyes: [], morts: ['https://web.push.apple.com/client-1'] }));
ok((await db.query('select count(*)::int n from app.abonnements_push where user_id = $1', [cl])).rows[0].n === 0, 'un appareil mort est oublié');
// Plus d'appareil : plus de rappel en file
const f3 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Café des Arts', telephone: '06 99 88 77 66', mission_id: m1.id, etape: 'a_rappeler', rappel_le: dans(5) }));
const avant = (await notifs(a1)).length;
await db.query('select app.push_preparer()');
ok((await notifs(a1)).length === avant, 'sans appareil, aucun rappel n’entre dans la file');

// Un lead classé intraitable (0019) : l'apporteur le sait, avec le motif.
for (const f of ['0018_file_appels', '0019_intraitables']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8'));
await en(a1, 'ap_push_abonner', JSON.stringify(ABO));
await en(cl, 'ap_client_maj_depot', d1.id, 'intraitable', 'Suivie par un commercial');
liste = await notifs(a1);
ok(liste[liste.length - 1].titre === 'Lead n° ' + d1.numero + ' intraitable' && liste[liste.length - 1].corps === 'Atelier Vasseur. Suivie par un commercial', "l'apporteur apprend que son lead est intraitable, et pourquoi");

console.log(`${reussis} vérifications réussies, ${echecs.length} en échec.`);
if (echecs.length) process.exit(1);
