// Tests des candidatures d'apporteurs déposées depuis la vitrine, sur PGlite.
// Lancer : cd tests && node candidatures.test.mjs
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
`);
const lire = (f) => readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8');
for (const f of ['0001_base', '0003_progression', '0004_droits', '0005_suppressions', '0006_doublons_carnet', '0007_rappel_engagement', '0008_vitrine', '0009_notifications']) await db.exec(lire(f));
// Posée deux fois : elle doit se rejouer sans erreur.
await db.exec(lire('0013_candidatures'));
await db.exec(lire('0013_candidatures'));
await db.exec(lire('0014_candidatures_droits'));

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
const anon = (nom, ...args) => rpc('anon', null, nom, args);
const srv = (nom, ...args) => rpc('service_role', null, nom, args);
async function creerCompte(email) { return (await db.query('insert into auth.users (email) values ($1) returning id', [email])).rows[0].id; }
async function inviter(email, profil) { await srv('ap_srv_inviter', email); const id = await creerCompte(email); await srv('ap_srv_creer_profil', id, JSON.stringify(profil)); return id; }
const candidature = (x = {}) => JSON.stringify({ nom: 'Léa Morel', email: 'lea@exemple.fr', telephone: '06 12 34 56 78', ville: 'Caen', experience: 'prospection', disponibilite: 'mi_temps', message: 'Disponible le matin.', accord: 'oui', ...x });
const nb = async () => Number((await db.query('select count(*) as n from app.candidatures')).rows[0].n);

await db.query(`update app.reglages set valeur = '["admin@societe.fr"]'::jsonb where cle = 'admins_amorce'`);
const admin = await creerCompte('admin@societe.fr');
const a1 = await inviter('a1@exemple.fr', { role: 'apporteur', nom: 'Alice Martin' });
await db.query(`insert into app.abonnements_push (endpoint, user_id, p256dh, auth) values ('https://push.exemple.fr/a', $1, repeat('x', 60), repeat('y', 20))`, [admin]);

// --- 1. Le dépôt, sans compte ---------------------------------------------------------------
ok((await anon('ap_candidater', candidature())).ok === true, 'un visiteur sans compte dépose une candidature');
ok(await nb() === 1, 'la candidature est enregistrée');
const notif = (await db.query(`select user_id, titre, corps, lien from app.notifications where cle like 'candidature:%'`)).rows;
ok(notif.length === 1 && notif[0].user_id === admin && notif[0].lien === '#/a/acces' && /Léa Morel, Caen/.test(notif[0].corps), 'la société est prévenue sur son appareil');
await attendErreur(anon('ap_candidater', candidature({ nom: 'L' })), /prénom et votre nom/, 'un nom trop court est refusé');
await attendErreur(anon('ap_candidater', candidature({ email: 'lea@' })), /Adresse mail invalide/, 'une adresse invalide est refusée');
await attendErreur(anon('ap_candidater', candidature({ telephone: 'appelez-moi' })), /téléphone invalide/, 'un téléphone illisible est refusé');
await attendErreur(anon('ap_candidater', candidature({ accord: 'non' })), /recontacter/, "sans l'accord pour être recontacté, rien n'est enregistré");
ok((await anon('ap_candidater', candidature({ site: 'https://spam.example', email: 'robot@exemple.fr' }))).ok === true && await nb() === 1, 'le champ piège : le robot croit avoir réussi, rien n\'est enregistré');
await anon('ap_candidater', candidature({ experience: 'pirate', disponibilite: 'toujours', email: 'lea2@exemple.fr' }));
const bizarre = (await db.query(`select experience, disponibilite from app.candidatures where email = 'lea2@exemple.fr'`)).rows[0];
ok(bizarre.experience === '' && bizarre.disponibilite === '', 'une expérience ou une disponibilité inconnue est laissée vide');
await anon('ap_candidater', candidature({ email: 'LEA@exemple.fr' }));
await anon('ap_candidater', candidature());
await attendErreur(anon('ap_candidater', candidature()), /Trop de candidatures/, 'trois dépôts par adresse et par jour, pas un de plus');
await attendErreur(anon('ap_candidater', JSON.stringify(['liste'])), /invalides/, 'des données qui ne sont pas un objet sont refusées');
await attendErreur(sous('anon', null, () => db.query('select * from app.candidatures')), /permission denied/, 'un visiteur ne lit pas les candidatures');
await attendErreur(anon('ap_admin_candidatures'), /permission denied/, "un visiteur n'appelle pas la liste");

// --- 2. La société les traite -------------------------------------------------------------
await attendErreur(en(a1, 'ap_admin_candidatures'), /Accès refusé/, "un apporteur ne voit pas les candidatures");
const gestion = await inviter('gestion@societe.fr', { role: 'admin', nom: 'Gaëlle Gestion', droit: 'gestion' });
await attendErreur(en(gestion, 'ap_admin_candidatures'), /droit ne permet pas/, 'sans tous les droits, la société ne les voit pas non plus');
const liste = await en(admin, 'ap_admin_candidatures');
ok(Array.isArray(liste) && liste.length === 4 && liste[0].statut === 'nouvelle' && !('traite_par' in liste[0]), "l'admin voit les quatre candidatures, sans le détail interne");
const lea = liste.find((c) => c.email === 'lea2@exemple.fr');
const contactee = await en(admin, 'ap_admin_candidature_statut', lea.id, 'contactee');
ok(contactee.statut === 'contactee' && contactee.traite_le, 'marquée contactée, avec la date');
await attendErreur(en(admin, 'ap_admin_candidature_statut', lea.id, 'invitee'), /Statut inconnu/, "« invitée » ne se pose pas à la main");
await attendErreur(en(admin, 'ap_admin_candidature_statut', '00000000-0000-4000-8000-000000000999', 'refusee'), /introuvable/, 'une candidature inconnue est signalée');

// --- 3. L'accès créé la marque invitée ; l'effacement retire la personne ---------------------
await inviter('lea2@exemple.fr', { role: 'apporteur', nom: 'Léa Morel' });
ok((await en(admin, 'ap_admin_candidatures')).find((c) => c.id === lea.id).statut === 'invitee', "l'accès créé à son adresse la marque invitée");
const autre = (await en(admin, 'ap_admin_candidatures')).find((c) => c.email === 'lea@exemple.fr');
ok((await en(admin, 'ap_admin_candidature_effacer', autre.id)).ok === true, "l'admin efface une candidature");
const effacee = (await db.query('select nom, email, telephone, ville, message, statut from app.candidatures where id = $1', [autre.id])).rows[0];
ok(effacee.statut === 'effacee' && effacee.nom === 'Candidature effacée' && effacee.telephone === '' && effacee.message === '' && !/lea/.test(effacee.email), "effacée : plus rien n'y désigne la personne");
ok(!(await en(admin, 'ap_admin_candidatures')).some((c) => c.id === autre.id), "une candidature effacée n'apparaît plus");
await attendErreur(en(admin, 'ap_admin_candidature_effacer', autre.id), /introuvable/, "on n'efface pas deux fois");

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
process.exit(echecs.length ? 1 : 0);
