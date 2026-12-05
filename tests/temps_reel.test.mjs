// Tests du temps réel et des sessions d'appels partagées, sur PGlite.
// Le schéma realtime de Supabase est imité : realtime.send écrit dans realtime.messages, comme en vrai.
// Lancer : cd tests && node temps_reel.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

let reussis = 0;
const echecs = [];
function ok(cond, libelle) { if (cond) { reussis++; return; } echecs.push(libelle); console.log('ÉCHEC  ' + libelle); }
async function attendErreur(promesse, motif, libelle) {
  try { await promesse; ok(false, libelle + ' (aucune erreur levée)'); }
  catch (e) { const t = String(e && (e.message || e)), c = String(e && e.code || ''); ok(motif.test(t) || motif.test(c), libelle + ' [' + c + ' ' + t + ']'); }
}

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
  -- Ce que Supabase fournit pour le temps réel, en plus simple.
  create schema realtime;
  create table realtime.messages (topic text, extension text, payload jsonb, event text, private boolean, inserted_at timestamptz default now());
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$
    insert into realtime.messages (topic, extension, payload, event, private) values (topic, 'broadcast', payload, event, private)
  $$;
  grant usage on schema realtime to authenticated;
  grant select on realtime.messages to authenticated;
  grant execute on function realtime.topic() to authenticated;
`);
for (const f of ['0001_base', '0003_progression', '0004_droits', '0005_suppressions', '0006_doublons_carnet', '0007_rappel_engagement', '0008_vitrine', '0009_notifications', '0011_temps_reel', '0012_sessions']) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8'));
}
for (const f of ['0011_temps_reel', '0012_sessions']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8'));

async function sous(role, uid, fn, topic) {
  await db.exec(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [uid ? JSON.stringify({ sub: uid, role }) : '']);
  await db.query(`select set_config('realtime.topic', $1, false)`, [topic || '']);
  try { return await fn(); }
  finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`); await db.query(`select set_config('realtime.topic', '', false)`); }
}
async function rpc(role, uid, nom, args = []) {
  const marques = args.map((_, i) => '$' + (i + 1)).join(', ');
  return sous(role, uid, async () => (await db.query(`select public.${nom}(${marques}) as r`, args)).rows[0].r);
}
const en = (uid, nom, ...args) => rpc('authenticated', uid, nom, args);
const srv = (nom, ...args) => rpc('service_role', null, nom, args);
async function creerCompte(email) { return (await db.query('insert into auth.users (email) values ($1) returning id', [email])).rows[0].id; }
async function inviter(email, profil) { await srv('ap_srv_inviter', email); const id = await creerCompte(email); await srv('ap_srv_creer_profil', id, JSON.stringify(profil)); return id; }
async function messages() { return (await db.query('select topic, event, payload, private from realtime.messages order by inserted_at, ctid')).rows; }
async function vider() { await db.query('delete from realtime.messages'); }

await db.query(`update app.reglages set valeur = '["admin@societe.fr"]'::jsonb where cle = 'admins_amorce'`);
const admin = await creerCompte('admin@societe.fr');
const c1 = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client Un' }));
const c2 = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client Deux' }));
const m1 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission Un', anteriorite_mois: 12 }));
const a1 = await inviter('a1@exemple.fr', { role: 'apporteur', nom: 'Alice Martin' });
const a2 = await inviter('a2@exemple.fr', { role: 'apporteur', nom: 'Bruno Petit' });
for (const a of [a1, a2]) { await en(a, 'ap_mdp_modifie'); await en(a, 'ap_accepter_charte'); }
const cl1 = await inviter('client1@exemple.fr', { role: 'client', nom: 'Claire', client_id: c1.id });
const cl2 = await inviter('client2@exemple.fr', { role: 'client', nom: 'Denis', client_id: c2.id });

// --- 1. Qui écoute quoi -------------------------------------------------------------------
ok(await en(a1, 'ap_canal_permis', 'ap:' + a1) === true, "l'apporteur écoute son canal");
ok(await en(a1, 'ap_canal_permis', 'ap:' + a2) === false, "l'apporteur n'écoute pas celui d'un autre");
ok(await en(a1, 'ap_canal_permis', 'ap:societe') === false, "l'apporteur n'écoute pas la société");
ok(await en(admin, 'ap_canal_permis', 'ap:societe') === true, 'la société écoute son canal');
ok(await en(cl1, 'ap_canal_permis', 'ap:client:' + c1.id) === true, 'le client écoute le canal de ses missions');
ok(await en(cl1, 'ap_canal_permis', 'ap:client:' + c2.id) === false, "le client n'écoute pas celui d'un autre client");
// Chacun sait quel canal ouvrir : son identifiant, et pour un compte client celui de son client.
const moiA = await en(a1, 'ap_moi'), moiC = await en(cl1, 'ap_moi');
ok(moiA.id === a1 && moiA.client_id === null, "ap_moi donne l'identifiant de l'apporteur");
ok(moiC.client_id === c1.id && moiC.client === 'Client Un', 'ap_moi donne au compte client son client');
await attendErreur(rpc('anon', null, 'ap_canal_permis', ['ap:societe']), /permission denied/, 'un anonyme ne vérifie aucun canal');
await db.query(`update app.profils set statut = 'suspendu' where user_id = $1`, [a2]);
ok(await en(a2, 'ap_canal_permis', 'ap:' + a2) === false, 'un accès suspendu n’écoute plus rien');
await db.query(`update app.profils set statut = 'actif' where user_id = $1`, [a2]);

// --- 2. Ce qui part, et vers qui ------------------------------------------------------------
await vider();
const d1 = await en(a1, 'ap_deposer', JSON.stringify({ mission_id: m1.id, societe: 'Atelier Vasseur', contact: 'Jean Vasseur', telephone: '06 39 98 21 01', accord_prospect: true, type: 'rappel', creneaux: 'Jeudi' }));
let ms = await messages();
ok(ms.length === 3 && ms.every((m) => m.event === 'lead' && m.private === true), 'un nouveau lead part sur trois canaux privés');
ok(ms.map((m) => m.topic).sort().join(',') === ['ap:' + a1, 'ap:client:' + c1.id, 'ap:societe'].sort().join(','), "l'apporteur, la société et le client de la mission");
const pourA1 = ms.find((m) => m.topic === 'ap:' + a1).payload;
ok(pourA1.id === d1.id && pourA1.numero === d1.numero && pourA1.statut === 'recu' && pourA1.quoi === 'insert' && pourA1.par === a1, 'le message dit quoi, lequel et qui');
ok(Object.keys(ms.find((m) => m.topic === 'ap:client:' + c1.id).payload).sort().join(',') === 'id,numero,par,quoi,statut', 'le client ne reçoit ni nom ni montant');

await vider();
await en(a1, 'ap_deposer', JSON.stringify({ mission_id: m1.id, societe: 'Atelier Vasseur', contact: 'Jean Vasseur', telephone: '06 39 98 21 01', accord_prospect: true, type: 'rappel', creneaux: 'Vendredi' }));
ms = await messages();
ok(ms.length === 2 && !ms.some((m) => m.topic.startsWith('ap:client:')), 'un doublon ne va pas chez le client');

await vider();
await en(cl1, 'ap_client_maj_depot', d1.id, 'recevable', '');
ms = await messages();
ok(ms.length === 3 && ms.every((m) => m.payload.statut === 'recevable' && m.payload.par === cl1 && m.payload.quoi === 'update'), 'la validation par le client part partout, avec son auteur');

await vider();
await en(admin, 'ap_admin_maj_depot', d1.id, JSON.stringify({ note_interne: 'Rien à signaler' }));
ok((await messages()).length === 0, 'une note interne ne fait rien partir');
await en(admin, 'ap_admin_maj_depot', d1.id, JSON.stringify({ statut: 'signe', commission: 150, commission_statut: 'due' }));
ms = await messages();
ok(ms.length === 3 && ms.find((m) => m.topic === 'ap:' + a1).payload.commission_statut === 'due', "la signature part, et l'apporteur voit la commission due");
await vider();
await en(admin, 'ap_admin_maj_depot', d1.id, JSON.stringify({ commission_statut: 'payee', commission_payee_le: '2026-12-05' }));
ms = await messages();
ok(ms.length === 3 && ms.find((m) => m.topic === 'ap:' + a1).payload.commission_statut === 'payee', 'le paiement part aussi');

// La politique : chacun ne lit que les canaux auxquels il a droit.
const lus = await sous('authenticated', a1, async () => (await db.query('select count(*)::int n from realtime.messages')).rows[0].n, 'ap:' + a1);
const pasLus = await sous('authenticated', a2, async () => (await db.query('select count(*)::int n from realtime.messages')).rows[0].n, 'ap:' + a1);
ok(lus === 3 && pasLus === 0, 'la politique ouvre le canal à son titulaire et à lui seul : ' + lus + ' / ' + pasLus);

// --- 3. La session d'appels, d'un appareil à l'autre ------------------------------------------
const debut = '2026-12-05T08:00:00.000Z';
const s1 = { n: 4, debut, file: ['f1', 'f2'], faits: {}, appels: [], maj: '2026-12-05T08:00:01.000Z' };
let r = await en(a1, 'ap_sessions');
ok(r.active === null && Array.isArray(r.historique) && r.historique.length === 0, 'au départ, rien sur le serveur');
await en(a1, 'ap_session_poser', JSON.stringify({ session: s1 }));
r = await en(a1, 'ap_sessions');
ok(r.active && r.active.n === 4 && r.active.debut === debut, 'la session en cours se retrouve ailleurs');
ok((await en(a2, 'ap_sessions')).active === null, "un autre apporteur ne la voit pas");
await en(a1, 'ap_session_poser', JSON.stringify({ session: { ...s1, appels: [{ id: 'f1', issue: 'interesse', t: debut }], faits: { f1: 'interesse' } } }));
ok((await en(a1, 'ap_sessions')).active.appels.length === 1, 'elle avance au fil des appels');
await attendErreur(en(a1, 'ap_session_poser', JSON.stringify({ session: { n: 1 } })), /Session invalide/, 'une session sans début est refusée');
await attendErreur(en(a1, 'ap_session_poser', JSON.stringify({ session: { debut: 'hier' } })), /Session invalide/, 'un début illisible aussi');
await attendErreur(en(cl1, 'ap_sessions'), /Accès refusé/, "un client n'a pas de session d'appels");

// Une autre session ouverte ailleurs remplace la précédente.
const debut2 = '2026-12-05T10:00:00.000Z';
await en(a1, 'ap_session_poser', JSON.stringify({ session: { ...s1, n: 5, debut: debut2 } }));
ok((await en(a1, 'ap_sessions')).active.n === 5 && (await db.query('select count(*)::int n from app.sessions_appels where apporteur = $1 and ouverte', [a1])).rows[0].n === 1, 'une seule session ouverte à la fois');

// Sceller : le bilan entre dans l'historique, la session ne se rouvre pas.
await en(a1, 'ap_session_sceller', JSON.stringify({ entree: { n: 5, debut: debut2, fin: debut2, appels: 3, joints: 2 } }));
r = await en(a1, 'ap_sessions');
ok(r.active === null && r.historique.length === 1 && r.historique[0].n === 5, 'le bilan rejoint l’historique');
await en(a1, 'ap_session_poser', JSON.stringify({ session: { ...s1, n: 5, debut: debut2 } }));
ok((await en(a1, 'ap_sessions')).active === null, 'une session scellée ne se rouvre pas');
// Abandon sans bilan
await en(a1, 'ap_session_poser', JSON.stringify({ session: s1 }));
await en(a1, 'ap_session_poser', JSON.stringify({ session: null, debut }));
ok((await en(a1, 'ap_sessions')).active === null, 'une session abandonnée disparaît');
// Trente bilans au plus
for (let i = 0; i < 35; i++) {
  const d = new Date(Date.UTC(2026, 10, 1 + i, 9)).toISOString();
  await en(a1, 'ap_session_sceller', JSON.stringify({ entree: { n: 10 + i, debut: d, appels: 1 } }));
}
r = await en(a1, 'ap_sessions');
ok(r.historique.length === 30 && r.historique[0].n === 5 && r.historique[1].n === 44 && r.historique[29].n === 16, 'trente bilans au plus, les plus récents : ' + r.historique.map((x) => x.n).join(','));

console.log(`${reussis} vérifications réussies, ${echecs.length} en échec.`);
if (echecs.length) process.exit(1);
