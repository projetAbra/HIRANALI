// Tests de la base, sur un Postgres local (PGlite) qui imite ce que Supabase fournit :
// rôles anon / authenticated / service_role, schéma auth et auth.uid().
// Lancer : cd tests && npm install && node base.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const db = new PGlite();
let reussis = 0;
const echecs = [];

function ok(cond, libelle) {
  if (cond) { reussis++; return; }
  echecs.push(libelle);
  console.log('ÉCHEC  ' + libelle);
}

async function attendErreur(promesse, motif, libelle) {
  try {
    await promesse;
    ok(false, libelle + ' (aucune erreur levée)');
  } catch (e) {
    const texte = String(e && (e.message || e));
    const code = String(e && e.code || '');
    ok(motif.test(texte) || motif.test(code), libelle + ' [' + code + ' ' + texte + ']');
  }
}

// --- Ce que Supabase met en place avant toute migration ---------------------
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text not null,
    raw_user_meta_data jsonb not null default '{}',
    last_sign_in_at timestamptz
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
  $$;
  grant usage on schema public to anon, authenticated, service_role;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`);

const migration = readFileSync(new URL('../supabase/migrations/0001_base.sql', import.meta.url), 'utf8');
await db.exec(migration);
// Le rattrapage doit pouvoir être rejoué sans effet sur une base déjà complète.
await db.exec(readFileSync(new URL('../supabase/migrations/0002_suppression_carnet.sql', import.meta.url), 'utf8'));
// Le journal d'activité : posé deux fois, pour vérifier qu'il se rejoue sans erreur.
const progression = readFileSync(new URL('../supabase/migrations/0003_progression.sql', import.meta.url), 'utf8');
await db.exec(progression);
await db.exec(progression);
// Les droits : posés deux fois aussi.
const droitsSql = readFileSync(new URL('../supabase/migrations/0004_droits.sql', import.meta.url), 'utf8');
await db.exec(droitsSql);
await db.exec(droitsSql);
const suppressionsSql = readFileSync(new URL('../supabase/migrations/0005_suppressions.sql', import.meta.url), 'utf8');
await db.exec(suppressionsSql);
await db.exec(suppressionsSql);
// Une entreprise par carnet : posé deux fois aussi.
const doublonsSql = readFileSync(new URL('../supabase/migrations/0006_doublons_carnet.sql', import.meta.url), 'utf8');
await db.exec(doublonsSql);
await db.exec(doublonsSql);
// Rappel sous 72 h et engagement chez un concurrent : posé deux fois aussi.
const rappelSql = readFileSync(new URL('../supabase/migrations/0007_rappel_engagement.sql', import.meta.url), 'utf8');
await db.exec(rappelSql);
await db.exec(rappelSql);
// L'horodatage qualifié (0015) redéfinit les listes de leads et ajoute un déclencheur au dépôt : posé deux fois aussi.
const horodatageSql = readFileSync(new URL('../supabase/migrations/0015_horodatage.sql', import.meta.url), 'utf8');
await db.exec(horodatageSql);
await db.exec(horodatageSql);
// Le numéro lu sur Google Maps (0017) : posé deux fois aussi.
const numerosSql = readFileSync(new URL('../supabase/migrations/0017_numeros.sql', import.meta.url), 'utf8');
await db.exec(numerosSql);
await db.exec(numerosSql);
// Réservation, offre des jeunes entreprises, file d'appels, recommandations (0018) : posé deux fois aussi.
const fileSql = readFileSync(new URL('../supabase/migrations/0018_file_appels.sql', import.meta.url), 'utf8');
await db.exec(fileSql);
await db.exec(fileSql);
// Les leads intraitables (0019) : posé deux fois aussi.
const intraitablesSql = readFileSync(new URL('../supabase/migrations/0019_intraitables.sql', import.meta.url), 'utf8');
await db.exec(intraitablesSql);
await db.exec(intraitablesSql);
// Compléter les numéros par Google Maps via Outscraper (0020) : posé deux fois aussi.
const coordonneesSql = readFileSync(new URL('../supabase/migrations/0020_coordonnees.sql', import.meta.url), 'utf8');
await db.exec(coordonneesSql);
await db.exec(coordonneesSql);

// --- Outils -----------------------------------------------------------------
async function sous(role, uid, fn) {
  await db.exec(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [uid ? JSON.stringify({ sub: uid, role }) : '']);
  try { return await fn(); }
  finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}

async function rpc(role, uid, nom, args = []) {
  const marques = args.map((_, i) => '$' + (i + 1)).join(', ');
  return sous(role, uid, async () => {
    const r = await db.query(`select public.${nom}(${marques}) as r`, args);
    return r.rows[0].r;
  });
}

const en = (uid, nom, ...args) => rpc('authenticated', uid, nom, args);
const srv = (nom, ...args) => rpc('service_role', null, nom, args);

async function creerCompte(email) {
  const r = await db.query('insert into auth.users (email) values ($1) returning id', [email]);
  return r.rows[0].id;
}

async function inviter(email, profil) {
  await srv('ap_srv_inviter', email);
  const id = await creerCompte(email);
  await srv('ap_srv_creer_profil', id, JSON.stringify(profil));
  return id;
}

// --- 1. Inscriptions fermées et amorçage de l'admin --------------------------
await attendErreur(creerCompte('inconnu@exemple.fr'), /Inscription fermée/, 'une adresse non invitée ne peut pas créer de compte');

await db.query(`update app.reglages set valeur = '["admin@societe.fr"]'::jsonb where cle = 'admins_amorce'`);
const admin = await creerCompte('Admin@Societe.fr');
const moiAdmin = await en(admin, 'ap_moi');
ok(moiAdmin && moiAdmin.role === 'admin', "l'adresse d'amorçage devient admin");
ok(moiAdmin && moiAdmin.doit_changer_mdp === false, "l'admin amorcé n'a pas de mot de passe provisoire");

// --- 2. Anonyme : rien -----------------------------------------------------------
await attendErreur(rpc('anon', null, 'ap_moi'), /permission denied/, 'anon ne peut appeler aucune fonction');
await attendErreur(sous('anon', null, () => db.query('select * from app.depots')), /permission denied/, 'anon ne lit pas les tables');

// --- 3. Clients et missions --------------------------------------------------------
const c1 = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client Un', secteur: 'Télécoms' }));
const c2 = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client Deux', secteur: 'Énergie' }));
ok(c1.id && c2.id, "l'admin crée deux clients");

const questions = [{ id: 'q1', libelle: 'Qui décide ?', type: 'texte' }, { id: 'q2', libelle: 'Échéance du contrat', type: 'date' }];
const trame = [{ titre: 'Se présenter', texte: 'Bonjour, je suis apporteur indépendant.' }];
const m1 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission Un', questions, trame, anteriorite_mois: 12 }));
const m2 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c2.id, titre: 'Mission Deux' }));
const m3 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission sans antériorité', anteriorite_mois: 0 }));
ok(m1.id && m2.id && m3.id, "l'admin crée des missions");
ok(Array.isArray(m1.questions) && m1.questions.length === 2, 'les questions de la mission sont gardées');
await attendErreur(en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'X', questions: { a: 1 } })), /liste/, 'les questions doivent être une liste');

// --- 4. Apporteurs ------------------------------------------------------------------
const a1 = await inviter('a1@exemple.fr', { role: 'apporteur', nom: 'Alice Martin', siret: '123 456 789 00012' });
const a2 = await inviter('a2@exemple.fr', { role: 'apporteur', nom: 'Bruno Petit' });
const moiA1 = await en(a1, 'ap_moi');
ok(moiA1.role === 'apporteur' && moiA1.doit_changer_mdp === true, 'un apporteur invité doit changer son mot de passe');
ok(moiA1.charte && typeof moiA1.charte.texte === 'string' && moiA1.charte.texte.length > 50, 'la charte est servie');
await en(a1, 'ap_mdp_modifie');
ok((await en(a1, 'ap_moi')).doit_changer_mdp === false, 'le changement de mot de passe est noté');

await attendErreur(srv('ap_srv_creer_profil', a1, JSON.stringify({ role: 'apporteur' })), /duplicate|unique/, 'pas de double profil');
await attendErreur(en(a1, 'ap_srv_profil', a1), /permission denied/, 'un compte connecté ne peut pas appeler les fonctions serveur');

const missionsA1 = await en(a1, 'ap_missions');
ok(missionsA1.length === 3 && missionsA1.every((m) => m.client), "l'apporteur voit les missions actives et le nom du client");

// --- 5. Carnet privé ---------------------------------------------------------------
const f1 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Boulangerie Dupont', siren: '552 100 554', contact: 'Jean Dupont', telephone: '06 12 34 56 78', mission_id: m1.id }));
ok(f1.id && f1.siren === '552100554' && !('apporteur' in f1), 'une fiche du carnet est enregistrée, SIREN nettoyé, sans exposer le propriétaire');
const f1b = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ ...f1, etape: 'a_rappeler', rappel_le: '2030-01-15T09:00:00Z', tentatives: 2 }));
ok(f1b.etape === 'a_rappeler' && f1b.tentatives === 2, 'la fiche se met à jour');
await attendErreur(en(a1, 'ap_carnet_enregistrer', JSON.stringify({ notes: 'rien' })), /entreprise ou un contact/, 'une fiche vide est refusée');
await attendErreur(en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'X', etape: 'nimporte' })), /Étape invalide/, 'une étape inconnue est refusée');
await attendErreur(en(a2, 'ap_carnet_enregistrer', JSON.stringify({ ...f1, societe: 'Piratage' })), /introuvable/, "un apporteur ne peut pas modifier la fiche d'un autre");
ok((await en(a2, 'ap_carnet')).length === 0, "un apporteur ne voit pas le carnet d'un autre");
await attendErreur(en(admin, 'ap_carnet'), /Accès refusé/, "l'admin n'a pas accès aux carnets");

// --- 5 bis. Pas de doublon dans un carnet (0006) ------------------------------------
const ajoutsDe = async (uid) => (await db.query('select coalesce(sum(ajouts), 0)::int as n from app.activite where apporteur = $1', [uid])).rows[0].n;
const dblD1 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Doublon SAS', siren: '732 829 320', ville: 'Caen' }));
ok(dblD1.deja === false && dblD1.siren === '732829320', 'une nouvelle entreprise entre dans le carnet');
const ajoutsAvant = await ajoutsDe(a1);
const dblD2 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Doublon SAS bis', siren: '73282932000017', telephone: '02 31 00 00 00', ville: 'Ailleurs' }));
ok(dblD2.deja === true && dblD2.id === dblD1.id, 'la même entreprise, même saisie par son SIRET, renvoie la fiche existante');
ok(dblD2.telephone === '02 31 00 00 00' && dblD2.ville === 'Caen' && dblD2.societe === 'Doublon SAS', 'seuls les champs vides de la fiche existante sont complétés');
ok((await ajoutsDe(a1)) === ajoutsAvant, "un doublon ne rapporte aucun point d'ajout");
ok((await en(a1, 'ap_carnet')).filter((f) => f.siren === '732829320').length === 1, "le carnet ne garde qu'une fiche par entreprise");
const dblD3 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Autre SARL', siren: '410 910 830' }));
await attendErreur(en(a1, 'ap_carnet_enregistrer', JSON.stringify({ ...dblD3, siren: '732829320' })), /déjà dans votre carnet/, "une fiche ne peut pas prendre le SIREN d'une autre fiche du carnet");
const dblD5 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ ...dblD2, notes: 'Rappeler lundi' }));
ok(dblD5.id === dblD1.id && dblD5.notes === 'Rappeler lundi' && dblD5.deja === false, 'une fiche se met à jour en gardant son propre SIREN');
const dblD4 = await en(a2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Doublon SAS', siren: '732829320' }));
ok(dblD4.deja === false && dblD4.id !== dblD1.id, "deux apporteurs peuvent chacun l'avoir dans leur carnet");
const dblS1 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Sans numéro' }));
const dblS2 = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Sans numéro' }));
ok(dblS1.id !== dblS2.id && !dblS1.deja && !dblS2.deja, "sans SIREN, rien n'est fusionné");
await attendErreur(db.query(`insert into app.carnet (apporteur, societe, siren) values ($1, 'Forcée', '732829320')`, [a1]), /duplicate key|unique/, "la base refuse elle-même un second exemplaire");
for (const [uid, id] of [[a1, dblD1.id], [a1, dblD3.id], [a1, dblS1.id], [a1, dblS2.id], [a2, dblD4.id]]) await en(uid, 'ap_carnet_supprimer', id);
ok((await en(a2, 'ap_carnet')).length === 0 && (await en(a1, 'ap_carnet')).length === 1, 'les fiches de ce test sont retirées');

// --- 6. Transmission et antériorité ---------------------------------------------------
const lead = (extra) => JSON.stringify({
  mission_id: m1.id, type: 'rappel', creneaux: 'mardi matin', societe: 'Boulangerie Dupont', siren: '552100554',
  contact: 'Jean Dupont', telephone: '06 12 34 56 78', accord_prospect: true,
  reponses: [{ question: 'Qui décide ?', reponse: 'Le gérant' }], ...extra,
});
await attendErreur(en(a1, 'ap_deposer', lead({})), /charte/, 'pas de transmission avant la charte');
await en(a1, 'ap_accepter_charte');
await attendErreur(en(a1, 'ap_deposer', lead({ accord_prospect: false })), /accord/, "l'accord du prospect est obligatoire");
await attendErreur(en(a1, 'ap_deposer', lead({ type: 'rdv', rdv_le: '2030-03-02T09:30:00Z', rdv_mode: 'sur_place' })), /heure fixe/, "un rendez-vous à heure fixe n'est plus accepté");
await attendErreur(en(a1, 'ap_deposer', lead({ creneaux: '  ' })), /rappelé/, 'sans le moment du rappel, le lead est refusé');
await attendErreur(en(a1, 'ap_deposer', lead({ telephone: '12' })), /obligatoires/, 'un téléphone incomplet est refusé');

const d1 = await en(a1, 'ap_deposer', lead({ carnet_id: f1.id }));
ok(d1.statut === 'recu' && Number(d1.numero) === 1, 'le premier dépôt est reçu, numéro 1');
const ficheApres = (await en(a1, 'ap_carnet')).find((f) => f.id === f1.id);
ok(ficheApres && ficheApres.etape === 'transmis', 'la fiche du carnet passe en transmis');

await en(a2, 'ap_accepter_charte');
const d2 = await en(a2, 'ap_deposer', lead({ contact: 'J. Dupont', telephone: '01 02 03 04 05' }));
ok(d2.statut === 'doublon', 'même SIREN, même mission : doublon');
const d3 = await en(a2, 'ap_deposer', lead({ siren: '', telephone: '+33 6 12 34 56 78' }));
ok(d3.statut === 'doublon', 'même téléphone écrit autrement : doublon');
const d4 = await en(a2, 'ap_deposer', lead({ mission_id: m2.id }));
ok(d4.statut === 'recu', 'même entreprise sur une autre mission : reçu');
const d5 = await en(a2, 'ap_deposer', lead({ mission_id: m3.id }));
const d6 = await en(a1, 'ap_deposer', lead({ mission_id: m3.id }));
ok(d5.statut === 'recu' && d6.statut === 'recu', 'mission sans antériorité : pas de doublon');
const rdv = await en(a1, 'ap_deposer', lead({ siren: '732 829 320', telephone: '07 11 22 33 44', societe: 'Garage Leroy', creneaux: 'jeudi vers 14 h' }));
const promis = (new Date(rdv.rappel_avant) - Date.now()) / 36e5;
ok(rdv.statut === 'recu' && promis > 71.9 && promis <= 72, 'le lead est reçu avec un rappel promis sous 72 heures');

const ant = await en(a2, 'ap_anteriorite', m1.id, '552100554', '');
ok(ant.libre === false && ant.mois === 12, "la vérification d'antériorité répond « déjà transmis »");
ok((await en(a2, 'ap_anteriorite', m1.id, '999999999', '')).libre === true, "une entreprise neuve est libre");

const mesA1 = await en(a1, 'ap_mes_depots');
const mesA2 = await en(a2, 'ap_mes_depots');
ok(mesA1.length === 3 && mesA2.length === 4, 'chaque apporteur ne voit que ses propres leads');
ok(mesA1.every((d) => !('apporteur' in d) && !('note_interne' in d) && !('montant_client' in d)), "l'apporteur ne voit ni note interne ni montant client");
ok(mesA2.find((d) => d.id === d2.id).evenements[0].motif.includes('Déjà transmis'), 'le doublon porte son explication');

// --- 7. Client ------------------------------------------------------------------------
const u1 = await inviter('acheteur@client-un.fr', { role: 'client', nom: 'Claire Client', client_id: c1.id });
await attendErreur(inviter('sansclient@exemple.fr', { role: 'client', nom: 'X' }), /rattaché/, 'un accès client exige un client');
const leadsU1 = await en(u1, 'ap_client_depots');
ok(leadsU1.length === 4, 'le client voit les leads de ses missions, sans les doublons');
ok(leadsU1.every((d) => !('apporteur' in d) && !('apporteur_nom' in d) && !('commission' in d) && !('montant_client' in d)), "le client ne voit ni l'apporteur ni les montants");
await en(u1, 'ap_client_maj_depot', d1.id, 'recevable', 'Bien qualifié');
const vuParA1 = (await en(a1, 'ap_mes_depots')).find((d) => d.id === d1.id);
ok(vuParA1.statut === 'recevable' && vuParA1.evenements.length === 2, "l'apporteur voit la décision du client et son historique");
await attendErreur(en(u1, 'ap_client_maj_depot', d4.id, 'signe', ''), /introuvable/, "un client ne touche pas aux leads d'un autre client");
await attendErreur(en(u1, 'ap_client_maj_depot', d2.id, 'signe', ''), /introuvable/, 'un client ne voit pas les doublons');
await attendErreur(en(u1, 'ap_client_maj_depot', d1.id, 'recu', ''), /Statut invalide/, 'un client ne peut pas remettre un lead à zéro');
ok((await en(u1, 'ap_missions')).length === 2, 'le client voit les missions de son entreprise, et seulement elles');

// --- 8. Admin : leads, argent, personnes ----------------------------------------------
const tous = await en(admin, 'ap_admin_depots');
ok(tous.length === 7, "l'admin voit tous les dépôts, doublons compris");
const vueD2 = tous.find((d) => d.id === d2.id);
ok(vueD2.apporteur_nom === 'Bruno Petit' && Number(vueD2.anteriorite_numero) === 1 && !('carnet_id' in vueD2), "l'admin voit l'apporteur et le dépôt d'origine, jamais le lien vers le carnet");
await en(admin, 'ap_admin_maj_depot', d1.id, JSON.stringify({ statut: 'signe', commission: '150', commission_statut: 'due', montant_client: '400', facturation: 'a_facturer' }));
const signeA1 = (await en(a1, 'ap_mes_depots')).find((d) => d.id === d1.id);
ok(signeA1.statut === 'signe' && Number(signeA1.commission) === 150 && signeA1.commission_statut === 'due', "l'apporteur voit sa commission due");
const personnes = await en(admin, 'ap_admin_personnes');
const pA1 = personnes.find((p) => p.user_id === a1);
ok(Number(pA1.commissions_dues) === 150 && Number(pA1.signes) === 1 && Number(pA1.leads) === 3, 'les résultats par apporteur sont justes');
ok(personnes.every((p) => !('carnet' in p)), 'aucune trace du carnet dans la vue admin');
await attendErreur(en(admin, 'ap_admin_maj_depot', d1.id, JSON.stringify({ commission_statut: 'peut-etre' })), /invalide/, 'un statut de commission inconnu est refusé');

// --- 9. Accès directs aux tables et fonctions réservées -----------------------------
await attendErreur(sous('authenticated', a1, () => db.query('select * from app.carnet')), /permission denied/, 'un compte connecté ne lit pas les tables directement');
await attendErreur(en(a1, 'ap_admin_depots'), /Accès refusé/, "un apporteur n'appelle pas les fonctions admin");
await attendErreur(en(u1, 'ap_mes_depots'), /Accès refusé/, "un client n'appelle pas les fonctions apporteur");

// --- 10. Suspension, mission fermée, charte modifiée ------------------------------------
await en(admin, 'ap_admin_personne_maj', a2, JSON.stringify({ statut: 'suspendu' }));
await attendErreur(en(a2, 'ap_carnet'), /Accès refusé/, 'un apporteur suspendu ne peut plus rien faire');
ok((await en(a2, 'ap_moi')).statut === 'suspendu', 'un apporteur suspendu le voit en se connectant');
await attendErreur(en(admin, 'ap_admin_personne_maj', admin, JSON.stringify({ statut: 'suspendu' })), /propre/, "l'admin ne peut pas se suspendre lui-même");

await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ ...m2, actif: false }));
ok((await en(a1, 'ap_missions')).length === 2, 'une mission fermée disparaît pour les apporteurs');
await attendErreur(en(a1, 'ap_deposer', lead({ mission_id: m2.id, siren: '111111111', telephone: '0699999999' })), /plus ouverte/, 'pas de dépôt sur une mission fermée');

const avant = (await en(a1, 'ap_moi')).charte.maj_le;
await new Promise((r) => setTimeout(r, 20));
await en(admin, 'ap_admin_reglages_enregistrer', JSON.stringify({ plateforme: { nom: 'Ma Société' }, charte: { texte: '## Nouvelle charte\nTexte revu.' } }));
const apres = await en(a1, 'ap_moi');
ok(apres.plateforme.nom === 'Ma Société' && apres.charte.maj_le !== avant, 'les réglages et la charte se mettent à jour');

const vide = await en(a1, 'ap_carnet_vider');
ok(vide === 1 && (await en(a1, 'ap_carnet')).length === 0, "l'apporteur peut vider tout son carnet");

// --- 11. Progression : le journal d'activité tenu par la base ------------------------------
const somme = (p, k) => p.jours.reduce((t, j) => t + j[k], 0);
const p0 = await en(a1, 'ap_progression');
const totalA2 = async () => (await db.query('select coalesce(sum(appels + ajouts + leads), 0)::int as n from app.activite where apporteur = $1', [a2])).rows[0].n;
const a2Avant = await totalA2();
ok(/^\d{4}-\d{2}-\d{2}$/.test(p0.aujourdhui) && Array.isArray(p0.jours), 'la progression donne le jour de Paris et la liste des jours');
ok(somme(p0, 'ajouts') >= 1 && somme(p0, 'leads') >= 1, "les actions passées sont déjà au journal, même une fois le carnet vidé");
const fj = await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Journal SARL' }));
const p1 = await en(a1, 'ap_progression');
ok(somme(p1, 'ajouts') === somme(p0, 'ajouts') + 1 && somme(p1, 'appels') === somme(p0, 'appels'), 'une fiche créée compte pour un ajout, pas pour un appel');
await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ id: fj.id, societe: 'Journal SARL', tentatives: 1, dernier_appel: new Date().toISOString() }));
const p2 = await en(a1, 'ap_progression');
ok(somme(p2, 'appels') === somme(p1, 'appels') + 1, 'un appel noté compte pour un appel');
await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ id: fj.id, societe: 'Journal SARL renommée', tentatives: 1 }));
ok(somme(await en(a1, 'ap_progression'), 'appels') === somme(p2, 'appels'), 'corriger une fiche sans nouvel appel ne compte rien');
await en(a1, 'ap_carnet_enregistrer', JSON.stringify({ id: fj.id, societe: 'Journal SARL', tentatives: 400 }));
const p3 = await en(a1, 'ap_progression');
ok(somme(p3, 'appels') === somme(p2, 'appels') + 1, 'gonfler le nombre de tentatives ne rapporte qu\'un seul appel');
ok(p3.jours.length >= 1 && p3.jours[p3.jours.length - 1].jour === p3.aujourdhui, "l'activité du jour est rangée au jour de Paris");
const avantLead = somme(p3, 'leads');
await en(a1, 'ap_deposer', lead({ mission_id: m3.id, societe: 'Lead Journal', siren: '552100554', telephone: '0611223344' }));
ok(somme(await en(a1, 'ap_progression'), 'leads') === avantLead + 1, 'un lead transmis compte pour un lead');
ok((await totalA2()) === a2Avant, "le journal d'un apporteur ne se mélange pas à celui d'un autre");
await attendErreur(en(admin, 'ap_progression'), /Accès refusé/, "la progression est réservée à l'apporteur");
await attendErreur(rpc('anon', null, 'ap_progression'), /permission denied/, 'anon ne lit pas la progression');
await attendErreur(sous('authenticated', a1, () => db.query('select * from app.activite')), /permission denied/, "le journal ne se lit pas en direct");
await attendErreur(sous('authenticated', a1, () => db.query(`select app.noter_activite('${a1}', 500, 0, 0)`)), /permission denied/, "personne ne s'ajoute des appels à la main");

// --- 12. Droits : qui peut faire quoi ------------------------------------------------------
ok((await en(admin, 'ap_moi')).droit === 'complet', "l'administrateur amorcé a tous les droits");
const moiA1d = await en(a1, 'ap_moi');
ok(moiA1d.droit === 'standard' && moiA1d.missions === null, 'un apporteur voit toutes les missions par défaut');
ok((await en(u1, 'ap_moi')).droit === 'validation', 'un client qualifie ses leads par défaut');

const g1 = await inviter('gestion@societe.fr', { role: 'admin', nom: 'Gaëlle Gestion', droit: 'gestion' });
const l1 = await inviter('lecture@societe.fr', { role: 'admin', nom: 'Louis Lecture', droit: 'lecture' });
await attendErreur(inviter('mauvais@societe.fr', { role: 'admin', nom: 'X', droit: 'validation' }), /Droit invalide/, 'un droit qui ne va pas avec le rôle est refusé');
ok((await en(g1, 'ap_moi')).droit === 'gestion' && (await en(l1, 'ap_moi')).droit === 'lecture', 'le droit choisi à la création est gardé');
ok((await srv('ap_srv_profil', g1)).droit === 'gestion', 'la fonction comptes lit le droit');

const depotsG = await en(g1, 'ap_admin_depots');
ok(depotsG.length > 0 && depotsG.every((d) => !('commission' in d) && !('montant_client' in d) && !('facturation' in d) && !('commission_statut' in d) && !('commission_payee_le' in d)), 'la gestion voit les leads, sans aucun montant');
ok((await en(admin, 'ap_admin_depots')).some((d) => 'commission' in d), "l'administrateur voit les montants");
ok((await en(l1, 'ap_admin_depots')).every((d) => !('montant_client' in d)), 'la lecture ne voit pas les montants');
await en(g1, 'ap_admin_maj_depot', d5.id, JSON.stringify({ statut: 'recevable', motif: 'Vu par la gestion' }));
ok((await en(admin, 'ap_admin_depots')).find((d) => d.id === d5.id).statut === 'recevable', 'la gestion qualifie un lead');
await attendErreur(en(g1, 'ap_admin_maj_depot', d5.id, JSON.stringify({ commission: '500' })), /montants/, 'la gestion ne touche pas aux montants');
await attendErreur(en(l1, 'ap_admin_maj_depot', d5.id, JSON.stringify({ statut: 'perdu' })), /Accès refusé/, 'la lecture ne modifie aucun lead');
ok((await en(g1, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission de la gestion' }))).id, 'la gestion crée une mission');
await attendErreur(en(l1, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Non' })), /Accès refusé/, 'la lecture ne crée pas de mission');
await attendErreur(en(l1, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Non' })), /Accès refusé/, 'la lecture ne crée pas de client');
ok((await en(l1, 'ap_admin_missions')).length >= 3 && (await en(l1, 'ap_admin_clients')).length >= 2, 'la lecture consulte missions et clients');
ok((await en(g1, 'ap_admin_personnes')).every((p) => p.commissions_dues === null && p.commissions_payees === null), 'la gestion ne voit pas les commissions du réseau');
ok((await en(admin, 'ap_admin_personnes')).some((p) => p.commissions_dues !== null), "l'administrateur les voit");
await attendErreur(en(g1, 'ap_admin_personne_maj', a1, JSON.stringify({ statut: 'suspendu' })), /Accès refusé/, 'la gestion ne coupe pas un accès');
await attendErreur(en(g1, 'ap_admin_reglages_enregistrer', JSON.stringify({ plateforme: { nom: 'Pirate' } })), /Accès refusé/, 'la gestion ne touche pas aux réglages');
await attendErreur(en(g1, 'ap_admin_acces'), /Accès refusé/, 'la gestion ne voit pas la page des accès');
await attendErreur(en(g1, 'ap_admin_droit_maj', l1, JSON.stringify({ droit: 'complet' })), /Accès refusé/, "la gestion ne donne de droits à personne");

await db.query(`update auth.users set last_sign_in_at = '2026-12-01T08:30:00Z' where id = $1`, [a1]);
const acces = await en(admin, 'ap_admin_acces');
const lA1 = acces.find((x) => x.user_id === a1);
ok(lA1 && String(lA1.derniere_connexion).startsWith('2026-12-01') && lA1.droit === 'standard', 'la page des accès donne le droit et la dernière connexion');
ok(acces.find((x) => x.user_id === l1).derniere_connexion === null, "quelqu'un qui ne s'est jamais connecté se repère");
ok(acces[0].role === 'admin' && acces[acces.length - 1].role === 'client', "la société d'abord, les clients à la fin");

const lg = await en(admin, 'ap_admin_droit_maj', l1, JSON.stringify({ droit: 'gestion' }));
ok(lg.droit === 'gestion' && (await en(l1, 'ap_moi')).droit === 'gestion', "l'administrateur change un droit, avec effet immédiat");
await attendErreur(en(admin, 'ap_admin_droit_maj', l1, JSON.stringify({ droit: 'validation' })), /Droit invalide/, 'un droit de client ne va pas à la société');
await attendErreur(en(admin, 'ap_admin_droit_maj', admin, JSON.stringify({ droit: 'lecture' })), /propres droits/, "l'administrateur ne baisse pas ses propres droits");
await attendErreur(en(admin, 'ap_admin_droit_maj', admin, JSON.stringify({ statut: 'suspendu' })), /propres droits/, 'ni ne coupe son propre accès');

await en(admin, 'ap_admin_droit_maj', u1, JSON.stringify({ droit: 'lecture' }));
await attendErreur(en(u1, 'ap_client_maj_depot', d6.id, 'recevable', ''), /lecture seule/, 'un client en lecture ne qualifie pas');
ok((await en(u1, 'ap_client_depots')).length >= 4, 'mais il voit toujours ses leads');
await en(admin, 'ap_admin_droit_maj', u1, JSON.stringify({ droit: 'validation' }));
ok((await en(u1, 'ap_client_maj_depot', d6.id, 'recevable', '')).statut === 'recevable', 'rétabli en validation, il qualifie de nouveau');

const restreint = await en(admin, 'ap_admin_droit_maj', a1, JSON.stringify({ missions: [m3.id] }));
ok(Array.isArray(restreint.missions) && restreint.missions.length === 1, "les missions ouvertes à l'apporteur sont enregistrées");
const vuesA1 = await en(a1, 'ap_missions');
ok(vuesA1.length === 1 && vuesA1[0].id === m3.id, "l'apporteur ne voit plus que sa mission");
await attendErreur(en(a1, 'ap_deposer', lead({ mission_id: m1.id, siren: '', telephone: '06 55 44 33 22', societe: 'Hors mission' })), /pas ouverte/, 'pas de transmission hors de ses missions');
await attendErreur(en(a1, 'ap_anteriorite', m1.id, '552100554', ''), /pas ouverte/, "pas de vérification d'antériorité hors de ses missions");
ok((await en(a1, 'ap_deposer', lead({ mission_id: m3.id, siren: '', telephone: '06 55 44 33 21', societe: 'Dans la mission' }))).statut === 'recu', 'la transmission reste possible sur sa mission');
await attendErreur(en(admin, 'ap_admin_droit_maj', a1, JSON.stringify({ missions: [] })), /au moins une mission/, 'une liste vide est refusée');
await attendErreur(en(admin, 'ap_admin_droit_maj', a1, JSON.stringify({ missions: ['00000000-0000-4000-8000-000000000999'] })), /Mission inconnue/, 'une mission inconnue est refusée');
await en(admin, 'ap_admin_droit_maj', a1, JSON.stringify({ missions: null }));
ok((await en(a1, 'ap_missions')).length >= 3, 'toutes les missions sont rouvertes');
ok((await en(admin, 'ap_admin_droit_maj', g1, JSON.stringify({ missions: [m1.id] }))).missions === null, "une liste de missions ne s'applique qu'aux apporteurs");

await en(admin, 'ap_admin_droit_maj', l1, JSON.stringify({ statut: 'suspendu' }));
await attendErreur(en(l1, 'ap_admin_depots'), /Accès refusé/, 'un accès coupé ne lit plus rien');
ok((await en(admin, 'ap_admin_droit_maj', l1, JSON.stringify({ statut: 'actif' }))).statut === 'actif', "l'accès se rétablit");
await attendErreur(en(admin, 'ap_admin_droit_maj', l1, JSON.stringify({ statut: 'parti' })), /Statut invalide/, 'un statut inconnu est refusé');
await attendErreur(sous('authenticated', g1, () => db.query(`update app.profils set droit = 'complet' where user_id = '${g1}'`)), /permission denied/, 'personne ne se donne un droit en direct');
await attendErreur(rpc('anon', null, 'ap_admin_acces'), /permission denied/, 'anon ne lit pas les accès');
await attendErreur(en(a1, 'ap_admin_droit_maj', a1, JSON.stringify({ droit: 'complet' })), /Accès refusé/, 'un apporteur ne se donne aucun droit');
await attendErreur(db.query(`update app.profils set droit = 'complet' where user_id = $1`, [a1]), /droit_selon_role/, 'la base refuse un droit de société pour un apporteur');

// --- 13. Renommer, supprimer une mission ou un client ----------------------------------------
const mVide = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c2.id, titre: 'Mission à supprimer' }));
await en(admin, 'ap_admin_droit_maj', a1, JSON.stringify({ missions: [mVide.id, m3.id] }));
await attendErreur(en(g1, 'ap_admin_mission_supprimer', mVide.id), /Accès refusé/, 'la gestion ne supprime pas de mission');
await attendErreur(en(admin, 'ap_admin_mission_supprimer', m1.id), /fermez-la/, 'une mission qui a reçu des leads ne se supprime pas');
ok((await en(admin, 'ap_admin_mission_supprimer', mVide.id)).id === mVide.id, 'une mission sans lead se supprime');
ok(!(await en(admin, 'ap_admin_missions')).some((x) => x.id === mVide.id), 'elle disparaît de la liste');
const a1Apres = (await en(admin, 'ap_admin_acces')).find((x) => x.user_id === a1);
ok(a1Apres.missions.length === 1 && a1Apres.missions[0] === m3.id, "elle sort aussi des missions ouvertes à l'apporteur");
await attendErreur(en(admin, 'ap_admin_mission_supprimer', mVide.id), /introuvable/, 'supprimée deux fois : introuvable');
const cVide = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client à supprimer' }));
await attendErreur(en(admin, 'ap_admin_client_supprimer', c1.id), /missions/, 'un client qui a des missions ne se supprime pas');
await attendErreur(en(g1, 'ap_admin_client_supprimer', cVide.id), /Accès refusé/, 'la gestion ne supprime pas de client');
ok((await en(admin, 'ap_admin_client_supprimer', cVide.id)).id === cVide.id, 'un client sans mission ni accès se supprime');
const cAcces = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client avec un accès' }));
await inviter('acces@client-trois.fr', { role: 'client', nom: 'Paul Client', client_id: cAcces.id });
await attendErreur(en(admin, 'ap_admin_client_supprimer', cAcces.id), /désactivez-le/, 'un client qui a des accès ne se supprime pas');
const renomme = await en(g1, 'ap_admin_client_enregistrer', JSON.stringify({ ...c1, nom: 'Télécoms Exemple Ouest' }));
ok(renomme.nom === 'Télécoms Exemple Ouest' && renomme.secteur === c1.secteur, 'la gestion renomme un client sans effacer le reste de sa fiche');
ok((await en(a1, 'ap_missions')).every((x) => x.client === 'Télécoms Exemple Ouest'), 'le nouveau nom apparaît partout, apporteurs compris');

// --- 14. Engagement chez un concurrent et délai de rappel (0007) ------------------------------
const moisDans = (k) => { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth() + k, 1)).toISOString().slice(0, 7); };
await en(admin, 'ap_admin_droit_maj', a1, JSON.stringify({ missions: null }));   // toutes les missions à nouveau
await db.query(`update app.missions set engagement_mois_max = 6 where id = $1`, [m1.id]);
const eng = (k, extra) => lead({ siren: '', societe: 'Engagement ' + k, telephone: '05 55 00 00 ' + String(10 + k).padStart(2, '0'), ...extra });
await attendErreur(en(a1, 'ap_deposer', eng(1, {})), /concurrent/, "la mission exige de savoir s'il est engagé chez un concurrent");
await attendErreur(en(a1, 'ap_deposer', eng(2, { concurrent: 'oui' })), /fin de son engagement/, 'chez un concurrent, le mois de fin est obligatoire');
await attendErreur(en(a1, 'ap_deposer', eng(3, { concurrent: 'oui', fin_engagement: moisDans(8) })), /Il lui reste 8 mois/, 'huit mois restants : refusé, avec le nombre de mois');
await attendErreur(en(a1, 'ap_deposer', eng(4, { concurrent: 'oui', fin_engagement: moisDans(6) })), /Il lui reste 6 mois.*moins de 6 mois/, 'six mois restants : refusé aussi');
await attendErreur(en(a1, 'ap_deposer', eng(5, { concurrent: 'oui', fin_engagement: 'juin' })), /illisible/, 'un mois illisible est refusé');
await attendErreur(en(a1, 'ap_deposer', eng(6, { concurrent: 'peut-être' })), /invalide/, 'une réponse inconnue est refusée');
const e5 = await en(a1, 'ap_deposer', eng(7, { concurrent: 'oui', fin_engagement: moisDans(5) + '-17' }));
const e5Vu = (await en(a1, 'ap_mes_depots')).find((d) => d.id === e5.id);
ok(e5.statut === 'recu' && e5Vu.concurrent === 'oui' && e5Vu.fin_engagement === moisDans(5) + '-01', 'cinq mois restants : reçu, fin ramenée au premier du mois');
const eNon = await en(a1, 'ap_deposer', eng(8, { concurrent: 'non' }));
const eInc = await en(a1, 'ap_deposer', eng(9, { concurrent: 'inconnu', fin_engagement: moisDans(20) }));
ok(eNon.statut === 'recu' && eInc.statut === 'recu', "pas chez un concurrent, ou il ne sait pas : reçu");
const vusClient = await en(u1, 'ap_client_depots');
ok(vusClient.find((d) => d.id === eInc.id).fin_engagement === null, "« il ne sait pas » n'enregistre pas de date");
ok(vusClient.find((d) => d.id === e5.id).rappel_avant && vusClient.find((d) => d.id === e5.id).concurrent === 'oui', 'le client voit le rappel promis et la situation du prospect');
await db.query(`update app.missions set rappel_heures = 48 where id = $1`, [m1.id]);
const e48 = await en(a1, 'ap_deposer', eng(10, { concurrent: 'non' }));
const h48 = (new Date(e48.rappel_avant) - Date.now()) / 36e5;
ok(h48 > 47.9 && h48 <= 48, 'le délai de rappel suit la mission');
const mVue = (await en(a1, 'ap_missions')).find((x) => x.id === m1.id);
ok(mVue.rappel_heures === 48 && mVue.engagement_mois_max === 6, "l'apporteur reçoit le délai de rappel et la règle d'engagement");
const mAdm = (await en(admin, 'ap_admin_missions')).find((x) => x.id === m1.id);
await attendErreur(en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ ...mAdm, engagement_mois_max: 0 })), /1 à 60/, "une règle d'engagement à 0 mois est refusée");
const sansRegle = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ ...mAdm, engagement_mois_max: '', rappel_heures: 72 }));
ok(sansRegle.engagement_mois_max === null && sansRegle.rappel_heures === 72, "l'admin retire la règle et remet 72 heures");
const libre = await en(a1, 'ap_deposer', eng(11, {}));
ok(libre.statut === 'recu', 'sans règle, la question de l\'engagement redevient facultative');

// --- Le numéro lu sur Google Maps (0017) ------------------------------------------------------------
{
  // Deux apporteurs neufs : ceux du début ont pu changer de statut en route.
  const b1 = await inviter('numero1@exemple.fr', { role: 'apporteur', nom: 'Léa Numéro' });
  const b2 = await inviter('numero2@exemple.fr', { role: 'apporteur', nom: 'Marc Numéro' });
  const colonnes = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'numeros_recherches'`)).rows.map((r) => r.column_name).sort();
  ok(JSON.stringify(colonnes) === JSON.stringify(['apporteur', 'facture', 'google', 'id', 'le', 'resultat']), 'le journal des recherches ne garde ni numéro ni fiche Google : ' + colonnes.join(', '));
  const n1 = await en(b1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Fournil Numéro', siren: '732 829 320', ville: 'Caen', code_postal: '14000', contact: 'Léa Fournier' }));
  // Personne n'a le bouton tant que la société ne l'a pas ouvert ; la clé se pose dans Réglages et n'en ressort jamais entière.
  ok((await srv('ap_srv_numero_preparer', b1, n1.id, 150, 60, 1000)).refus === 'acces', "personne n'a le bouton tant que la société ne l'a pas ouvert");
  const et0 = await srv('ap_srv_numero_etat', b1);
  ok(et0.cle === '' && et0.acces === false, "l'état dit : ni clé ni accès");
  await attendErreur(en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ cle: 'pas-une-cle' })), /ne ressemble pas/, 'une clé mal formée est refusée');
  const CLE = 'AIza' + 'B'.repeat(35);
  const rg1 = await en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ cle: '  ' + CLE + ' ', comptes: [b1, b2, admin, 'nimporte'] }));
  ok(rg1.cle_posee && rg1.cle_fin === 'BBBB' && !JSON.stringify(rg1).includes(CLE), "la clé est gardée, l'écran n'en voit que la fin");
  ok(rg1.comptes.length === 2 && rg1.comptes.includes(b1) && rg1.comptes.includes(b2), 'seuls des apporteurs peuvent être cochés');
  ok(rg1.apporteurs.some((a) => a.user_id === b1 && a.nom === 'Léa Numéro'), 'la liste des apporteurs est fournie, pour cocher');
  const et1 = await srv('ap_srv_numero_etat', b1);
  ok(et1.cle === CLE && et1.acces === true, "la fonction lit la clé et l'accès");
  await attendErreur(en(b1, 'ap_admin_numeros_reglages'), /Accès refusé/, 'un apporteur ne lit pas la clé');
  await attendErreur(en(g1, 'ap_admin_numeros_enregistrer', JSON.stringify({ tous: true })), /Accès refusé/, "la gestion ne règle ni la clé ni l'accès");
  await attendErreur(en(b1, 'ap_srv_numero_etat', b1), /permission denied/, "un compte connecté n'appelle pas l'état serveur");
  ok(!JSON.stringify(await en(admin, 'ap_admin_reglages')).includes(CLE) && !JSON.stringify(await en(b1, 'ap_moi')).includes(CLE), 'ni les réglages de la plateforme ni le compte ne montrent la clé');
  const prep = await srv('ap_srv_numero_preparer', b1, n1.id, 150, 60, 1000);
  ok(prep.recherche > 0 && prep.siren === '732829320' && prep.code_postal === '14000' && prep.contact === 'Léa Fournier', 'la base prépare la recherche et inscrit la demande');
  ok((await srv('ap_srv_numero_preparer', b2, n1.id, 150, 60, 1000)).refus === 'fiche', "un apporteur ne cherche pas le numéro d'une fiche d'un autre");
  ok((await srv('ap_srv_numero_preparer', admin, n1.id, 150, 60, 1000)).refus === 'role', 'seuls les apporteurs cherchent un numéro');
  await attendErreur(en(b1, 'ap_srv_numero_preparer', b1, n1.id, 150, 60, 1000), /permission denied/, "un compte connecté n'appelle pas la préparation lui-même");
  await attendErreur(en(b1, 'ap_srv_numero_noter', prep.recherche, 'trouve', true, true), /permission denied/, "un compte connecté n'écrit pas l'issue lui-même");
  await attendErreur(srv('ap_srv_numero_noter', prep.recherche, 'nimporte', true, true), /Issue inconnue/, 'une issue inconnue est refusée');
  await srv('ap_srv_numero_noter', prep.recherche, 'trouve', true, true);
  const ligne = (await db.query('select resultat, google, facture, apporteur from app.numeros_recherches where id = $1', [prep.recherche])).rows[0];
  ok(ligne.resultat === 'trouve' && ligne.google && ligne.facture && ligne.apporteur === b1, "l'issue est notée, sans rien d'autre");
  await srv('ap_srv_numero_noter', prep.recherche, 'erreur', false, false);
  ok((await db.query('select resultat from app.numeros_recherches where id = $1', [prep.recherche])).rows[0].resultat === 'trouve', 'une issue notée ne se réécrit pas');

  // Les limites du jour : par apporteur, puis pour la plateforme. Une demande refusée ne compte pas.
  ok((await srv('ap_srv_numero_preparer', b1, n1.id, 150, 1, 1000)).refus === 'plafond_apporteur', 'la limite par apporteur est tenue');
  ok((await srv('ap_srv_numero_preparer', b1, n1.id, 1, 60, 1000)).refus === 'plafond', 'la limite de la plateforme est tenue');
  const n2 = await en(b2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Autre Fournil', siren: '410 910 830', ville: 'Caen' }));
  ok((await srv('ap_srv_numero_preparer', b2, n2.id, 150, 1, 1000)).recherche > 0, "la limite d'un apporteur ne gêne pas les autres");
  ok((await srv('ap_srv_numero_preparer', b2, n2.id, 2, 60, 1000)).refus === 'plafond', 'une recherche en cours compte dans la limite');

  // Le mois de Google : la part gratuite se compte depuis le 1er à minuit, heure du Pacifique ; une lecture en cours compte.
  const plein = await srv('ap_srv_numero_preparer', b2, n2.id, 150, 60, 1);
  const reprise = new Date(plein.reprise);
  ok(plein.refus === 'plafond_mois' && plein.plafond === 1 && reprise.getUTCDate() === 1 && [7, 8].includes(reprise.getUTCHours()) && reprise > new Date(),
    'la limite du mois est tenue, et elle repart le 1er à minuit heure du Pacifique : ' + plein.reprise);
  ok((await srv('ap_srv_numero_preparer', b2, n2.id, 150, 60, 3)).recherche > 0, 'sous la limite du mois, la recherche part');
  ok((await srv('ap_srv_numero_preparer', b2, n2.id, 150, 60, 3)).refus === 'plafond_mois', 'les lectures en cours comptent dans la limite du mois');
  await db.query(`update app.numeros_recherches set le = now() - interval '40 days' where resultat = 'en_cours'`);
  ok((await srv('ap_srv_numero_preparer', b2, n2.id, 150, 60, 3)).recherche > 0, "une lecture d'un mois passé ne compte plus");
  await db.query(`update app.numeros_recherches set resultat = 'erreur' where resultat = 'en_cours'`);

  // Une entreprise notée « ne plus appeler » dans un carnet n'a plus de numéro pour personne.
  const n3 = await en(b2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Fournil Numéro', siren: '732829320', etape: 'ne_plus_appeler' }));
  const opp = await srv('ap_srv_numero_preparer', b1, n1.id, 150, 60, 1000);
  ok(opp.refus === 'opposee' && Object.keys(opp).length === 1, "l'opposition notée par un autre apporteur vaut pour tous, sans dire qui");
  await en(b2, 'ap_carnet_supprimer', n3.id);
  ok((await srv('ap_srv_numero_preparer', b1, n1.id, 150, 60, 1000)).recherche > 0, "sans opposition, la recherche reprend");

  // Passé deux jours, une recherche n'est plus rattachée à personne.
  await db.query(`insert into app.numeros_recherches (le, apporteur, resultat, google, facture) values (now() - interval '3 days', $1, 'sans_numero', true, true)`, [b1]);
  await srv('ap_srv_numero_noter', prep.recherche + 999999, 'trouve', true, true);
  ok((await db.query(`select count(*)::int as n from app.numeros_recherches where apporteur is not null and le < now() - interval '2 days'`)).rows[0].n === 0, 'au-delà de deux jours, la recherche est détachée de l’apporteur');

  // Pour la société : des totaux, jamais le détail par apporteur ; le coût aux droits complets seulement.
  const st = await en(admin, 'ap_admin_numeros');
  ok(st.recherches >= 1 && st.facturees >= 1 && st.trouves >= 1 && st.refusees >= 3 && /^\d{4}-\d{2}$/.test(st.mois), 'la société lit les totaux du mois');
  ok(st.cout_estime_usd === 0 && !JSON.stringify(st).includes(b1) && !JSON.stringify(st).includes(b2), "sous 1 000 lectures, le coût est nul, et aucun apporteur n'apparaît");
  await attendErreur(en(b1, 'ap_admin_numeros'), /Accès refusé/, "un apporteur ne lit pas les totaux");
  // Tous les apporteurs d'un coup, puis la clé retirée : le bouton disparaît pour tout le monde.
  const b3 = await inviter('numero3@exemple.fr', { role: 'apporteur', nom: 'Zoé Numéro' });
  const n4 = await en(b3, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Troisième Fournil', siren: '552 100 554', ville: 'Caen' }));
  ok((await srv('ap_srv_numero_preparer', b3, n4.id, 150, 60, 1000)).refus === 'acces', 'un apporteur non coché reste sans bouton');
  await en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ tous: true }));
  ok((await srv('ap_srv_numero_etat', b3)).acces === true && (await srv('ap_srv_numero_etat', admin)).acces === false, 'ouvert à tous : chaque apporteur, jamais un administrateur');
  const rg2 = await en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ cle: '' }));
  ok(rg2.cle_posee === false && (await srv('ap_srv_numero_etat', b3)).cle === '', 'la clé retirée, plus rien ne part vers Google');
  await en(b3, 'ap_carnet_supprimer', n4.id);
  await attendErreur(rpc('anon', null, 'ap_admin_numeros'), /permission denied/, 'anon non plus');
  await en(b1, 'ap_carnet_supprimer', n1.id);
  await en(b2, 'ap_carnet_supprimer', n2.id);
}

// --- 0018 : une entreprise suivie par un seul apporteur, l'offre des jeunes entreprises, la file d'appels ------
{
  const colonnes = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'carnet'`)).rows.map((r) => r.column_name);
  ok(['naf', 'creation', 'signes', 'essais'].every((c) => colonnes.includes(c)), 'le carnet garde activité, création, signes et essais');
  const e1 = await inviter('file1@exemple.fr', { role: 'apporteur', nom: 'Emma File' });
  const e2 = await inviter('file2@exemple.fr', { role: 'apporteur', nom: 'Hugo File' });
  const e3 = await inviter('file3@exemple.fr', { role: 'apporteur', nom: 'Inès File' });

  // Les fiches ajoutées avant 0018 retrouvent leur date de création, écrite dans les notes par la recherche.
  await db.query(`insert into app.carnet (apporteur, societe, siren, notes) values
    ($1, 'Ancienne Fiche', '777000101', 'Trouvée dans l''annuaire des entreprises. Créée le 5 oct. 2026. 12 RUE DES ESSAIS 14000 CAEN'),
    ($1, 'Ancienne Août', '777000102', 'Trouvée dans l''annuaire des entreprises. Créée le 1 août 2025.'),
    ($1, 'Sans date', '777000103', 'Saisie à la main.')`, [e3]);
  await db.exec(fileSql);
  const reprises = (await db.query(`select societe, creation::text as c from app.carnet where apporteur = $1 order by societe`, [e3])).rows;
  ok(JSON.stringify(reprises.map((r) => r.c)) === JSON.stringify(['2025-08-01', '2026-10-05', null]), 'la date de création est reprise des notes, mois abrégés ou non ' + JSON.stringify(reprises));
  await db.query(`delete from app.carnet where apporteur = $1`, [e3]);

  // Ce que la recherche sait est gardé ; une valeur illisible est ignorée sans erreur.
  const g1 = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Réservé', siren: '777 000 001', mission_id: m1.id, naf: '45.20A', creation: '2025-03-01', signes: ['salaries', 'enseigne', 'pirate', 'enseigne'] }));
  ok(g1.naf === '45.20A' && g1.creation === '2025-03-01' && JSON.stringify(g1.signes) === '["enseigne","salaries"]' && g1.essais.length === 0, 'activité, création et signes gardés, rien d\'inventé');
  const g2 = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Illisible', naf: '4520A', creation: 'demain', signes: 'enseigne' }));
  ok(g2.naf === '' && g2.creation === null && g2.signes.length === 0, 'une valeur illisible est ignorée');
  const g2b = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ id: g2.id, societe: 'Illisible', notes: 'Modifiée' }));
  ok(g2b.notes === 'Modifiée' && g2b.naf === '' && g2b.essais.length === 0, 'modifier une fiche ne touche ni ses essais ni ses champs absents');

  // Personne ne l'a appelée : un deuxième apporteur peut l'ajouter.
  ok(JSON.stringify(await en(e2, 'ap_suivies', '{777000001}', m1.id)) === '{}', "une entreprise jamais appelée reste libre");
  const h3 = await en(e3, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Réservé', siren: '777000001', mission_id: m1.id }));
  ok(h3.id && !h3.deja, 'ajoutée avant tout appel, elle entre dans un second carnet');

  // Un appel compté : l'issue va dans la statistique commune, sans personne ni entreprise, et dans l'historique de la fiche.
  const nIssues = async () => (await db.query('select count(*)::int as n from app.appels_issues')).rows[0].n;
  const avant = await nIssues();
  const g1b = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ ...g1, tentatives: 1, dernier_appel: new Date().toISOString(), appel: 'sans_reponse' }));
  const issue = (await db.query('select section, heure, decroche from app.appels_issues order by id desc limit 1')).rows[0];
  ok(await nIssues() === avant + 1 && issue.section === 'G' && issue.decroche === false && issue.heure >= 0 && issue.heure <= 23, "l'issue est notée par secteur et par heure");
  ok(g1b.essais.length === 1 && g1b.essais[0].ok === false && !!g1b.essais[0].le, "l'essai entre dans l'historique de la fiche");
  const colIssues = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'appels_issues' order by column_name`)).rows.map((r) => r.column_name);
  ok(JSON.stringify(colIssues) === '["decroche","heure","id","le","section"]', "la statistique ne garde ni apporteur, ni fiche, ni entreprise");
  await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ ...g1b, notes: 'Sans nouvel appel', appel: 'decroche' }));
  ok(await nIssues() === avant + 1, "sans tentative de plus, aucune issue n'est comptée");
  const g1c = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ ...g1b, tentatives: 2, appel: 'decroche', etape: 'a_rappeler', rappel_le: new Date(Date.now() + 2 * 864e5).toISOString() }));
  ok(await nIssues() === avant + 2 && g1c.essais.length === 2 && g1c.essais[1].ok === true, 'un appel décroché est noté comme tel');
  await attendErreur(en(e1, 'ap_carnet_enregistrer', JSON.stringify({ ...g1c, tentatives: 3, appel: 'peut-etre' })).then(async () => { if (await nIssues() !== avant + 2) throw new Error('compté'); throw new Error('ignoree'); }), /ignoree/, "une issue inconnue n'est pas comptée");

  // Les taux par secteur et par heure : des comptes, jamais une personne.
  const taux = await en(e2, 'ap_appels_taux');
  ok(Array.isArray(taux) && taux.some((t) => t.s === 'G' && t.n >= 2 && t.d >= 1) && !JSON.stringify(taux).includes(e1), 'les taux par secteur et par heure se lisent sans personne');
  await attendErreur(rpc('anon', null, 'ap_appels_taux'), /permission denied/, 'anon ne lit pas les taux');

  // Réservée dès l'appel : les autres la voient suivie et ne peuvent plus l'ajouter.
  const vue = await en(e2, 'ap_suivies', '{777000001,777000999}', m1.id);
  ok(vue['777000001'] === 'suivie' && Object.keys(vue).length === 1, 'un autre apporteur voit « suivie », sans savoir par qui');
  ok(!JSON.stringify(vue).includes(e1), "l'apporteur qui la suit n'est jamais nommé");
  await attendErreur(en(e2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Réservé', siren: '777000001', mission_id: m1.id })), /HN001|suit déjà/, "l'ajout par un autre apporteur est refusé");
  const ferme = await en(e2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Réservé', siren: '777000001', etape: 'pas_interesse' }));
  ok(ferme.id, "une fiche close se note quand même : rien n'est appelé");
  await en(e2, 'ap_carnet_supprimer', ferme.id);
  const carnet3 = await en(e3, 'ap_carnet');
  ok(carnet3.find((f) => f.id === h3.id).ailleurs === 'suivie', "celui qui l'avait ajoutée avant l'appel la voit suivie dans son carnet");
  ok((await en(e1, 'ap_carnet')).find((f) => f.id === g1.id).ailleurs === null, "celui qui l'appelle ne la voit pas marquée");
  // Le rappel prévu la garde jusqu'à 30 jours après sa date, même sans appel récent.
  await db.query(`update app.carnet set dernier_appel = now() - interval '40 days', rappel_le = now() + interval '90 days' where id = $1`, [g1.id]);
  ok((await en(e2, 'ap_suivies', '{777000001}', null))['777000001'] === 'suivie', 'un rappel prévu garde la réservation');
  await db.query(`update app.carnet set rappel_le = now() - interval '31 days' where id = $1`, [g1.id]);
  ok(JSON.stringify(await en(e2, 'ap_suivies', '{777000001}', null)) === '{}' && (await en(e3, 'ap_carnet')).find((f) => f.id === h3.id).ailleurs === null, 'trente jours après le rappel manqué, elle redevient libre');
  await db.query(`update app.carnet set dernier_appel = now() - interval '2 days', etape = 'a_appeler', rappel_le = null where id = $1`, [g1.id]);
  await db.query(`update app.profils set statut = 'suspendu' where user_id = $1`, [e1]);
  ok(JSON.stringify(await en(e2, 'ap_suivies', '{777000001}', null)) === '{}', 'un apporteur suspendu ne bloque plus personne');
  await db.query(`update app.profils set statut = 'actif' where user_id = $1`, [e1]);

  // « Ne plus appeler » vaut pour tous, sans limite de temps.
  const o1 = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Opposée SARL', siren: '777000002', etape: 'ne_plus_appeler' }));
  ok((await en(e2, 'ap_suivies', '{777000002}', null))['777000002'] === 'opposee', 'une opposition notée par un apporteur vaut pour tous');
  await attendErreur(en(e2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Opposée SARL', siren: '777000002' })), /HN002|ne plus être appelée/, "on ne l'ajoute plus à un autre carnet");

  // Déjà transmise pour une mission : refusée pour cette mission, libre pour une autre.
  await en(e1, 'ap_accepter_charte');
  const dep = await en(e1, 'ap_deposer', lead({ societe: 'Transmise SAS', siren: '777000003', contact: 'Paul Transmis', telephone: '06 11 22 33 44' }));
  ok(dep.statut === 'recu', 'le lead de référence est reçu');
  ok((await en(e2, 'ap_suivies', '{777000003}', m1.id))['777000003'] === 'transmise' && JSON.stringify(await en(e2, 'ap_suivies', '{777000003}', m2.id)) === '{}', "« transmise » ne vaut que pour la mission du lead");
  await attendErreur(en(e2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Transmise SAS', siren: '777000003', mission_id: m1.id })), /HN003|déjà été transmise/, 'pour la même mission, un second carnet est refusé');
  const autre = await en(e2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Transmise SAS', siren: '777000003', mission_id: m2.id }));
  ok(autre.id && !autre.deja, 'pour une autre mission, la même entreprise reste libre');

  // Vingt essais au plus dans l'historique d'une fiche.
  let g4 = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Injoignable SARL', siren: '777000004', naf: '56.10A' }));
  for (let k = 1; k <= 22; k++) g4 = await en(e1, 'ap_carnet_enregistrer', JSON.stringify({ ...g4, tentatives: k, dernier_appel: new Date().toISOString(), appel: 'sans_reponse' }));
  ok(g4.essais.length === 20 && g4.tentatives === 22, "l'historique garde les vingt derniers essais");

  // La section d'un code d'activité.
  const sec = (await db.query(`select app.section_naf('43.32A') as f, app.section_naf('56.10C') as i, app.section_naf('99.00Z') as u, app.section_naf('') as vide, app.section_naf('04.00Z') as trou`)).rows[0];
  ok(sec.f === 'F' && sec.i === 'I' && sec.u === 'U' && sec.vide === '' && sec.trou === '', 'la section NAF se lit sur les deux premiers chiffres');

  // L'âge maximal de l'offre : réglé par la société, lu par les apporteurs.
  const mo = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission Offre', offre_age_max_mois: 24 }));
  ok(mo.offre_age_max_mois === 24 && (await en(e1, 'ap_missions')).find((m) => m.id === mo.id).offre_age_max_mois === 24, "l'apporteur lit l'âge maximal de l'offre");
  await attendErreur(en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Trop', offre_age_max_mois: 500 })), /âge maximal/, "un âge invraisemblable est refusé");
  const mo2 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ id: mo.id, client_id: c1.id, titre: 'Mission Offre', offre_age_max_mois: '' }));
  ok(mo2.offre_age_max_mois === null, "vide, l'offre n'a pas de limite d'âge");
  const mo3 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ id: mo.id, client_id: c1.id, titre: 'Mission Offre renommée' }));
  ok(mo3.offre_age_max_mois === null && mo3.titre === 'Mission Offre renommée', "sans le champ, la limite reste telle quelle");

  for (const [uid, id] of [[e1, g1.id], [e1, g2.id], [e1, o1.id], [e1, g4.id], [e3, h3.id], [e2, autre.id]]) await en(uid, 'ap_carnet_supprimer', id);
}

// --- 0019 : les leads intraitables ------------------------------------------------------------------
{
  const colonnes = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'depots'`)).rows.map((r) => r.column_name);
  ok(colonnes.includes('creation'), 'le lead garde la date de création de l\'entreprise');

  // Une mission dont une réponse rend le lead intraitable.
  const qI = [
    { id: 'decide', libelle: 'Qui décide ?', type: 'texte' },
    { id: 'suivi', libelle: 'Un commercial le suit-il ?', type: 'oui_non', bloque: 'Oui', raison: 'Suivie par un commercial' },
    { id: 'equip', libelle: 'Équipement', type: 'choix', choix: ['Rien', 'Pro'], bloque: '', raison: '' }
  ];
  const mI = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission Intraitable', questions: qI, anteriorite_mois: 12 }));
  ok(mI.questions[1].bloque === 'Oui' && mI.questions[1].raison === 'Suivie par un commercial', 'la réponse qui exclut et sa raison sont gardées');
  const bloquantes = (await db.query(`select app.questions_bloquantes($1::jsonb) as q`, [JSON.stringify(qI)])).rows;
  ok(bloquantes.length === 1 && bloquantes[0].q.id === 'suivi', 'seules les questions avec une réponse qui exclut comptent');

  const i1 = await inviter('intr1@exemple.fr', { role: 'apporteur', nom: 'Iris Intraitable' });
  const i2 = await inviter('intr2@exemple.fr', { role: 'apporteur', nom: 'Igor Intraitable' });
  await en(i1, 'ap_accepter_charte');
  await en(i2, 'ap_accepter_charte');
  const leadI = (extra) => lead({ mission_id: mI.id, societe: 'Garage Suivi', siren: '777000010', contact: 'Gaston Suivi', telephone: '06 55 44 33 22', ...extra });

  await attendErreur(en(i1, 'ap_deposer', leadI({ reponses: [] })), /Posez cette question/, 'sans la réponse à la question qui exclut, rien ne part');
  await attendErreur(en(i1, 'ap_deposer', leadI({ reponses: [{ id: 'suivi', question: 'Un commercial le suit-il ?', reponse: 'Oui' }] })), /HN004|intraitable/, 'la réponse qui exclut bloque la transmission');
  await attendErreur(en(i1, 'ap_deposer', leadI({ reponses: [{ question: 'Un commercial le suit-il ?', reponse: ' oui ' }] })), /HN004|intraitable/, 'reconnue aussi par le libellé, sans tenir compte des majuscules');
  const dI = await en(i1, 'ap_deposer', leadI({ creation: '2025-06-01', reponses: [{ id: 'suivi', question: 'Un commercial le suit-il ?', reponse: 'Non' }] }));
  ok(dI.statut === 'recu', 'avec la bonne réponse, le lead part');
  ok((await db.query('select creation::text as c from app.depots where id = $1', [dI.id])).rows[0].c === '2025-06-01', 'la date de création lue par l\'apporteur est gardée');

  // Sans date envoyée, celle de la fiche ; une date absurde est ignorée.
  const fI = await en(i1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Fiche Datée', siren: '777000011', mission_id: mI.id, creation: '2024-02-01' }));
  const dF = await en(i1, 'ap_deposer', leadI({ societe: 'Fiche Datée', siren: '777000011', telephone: '06 55 44 33 23', carnet_id: fI.id, creation: '3000-01-01', reponses: [{ id: 'suivi', reponse: 'Non' }] }));
  ok((await db.query('select creation::text as c from app.depots where id = $1', [dF.id])).rows[0].c === '2024-02-01', 'sans date lisible, celle de la fiche du carnet');
  await db.query('update app.depots set creation = null where id = $1', [dF.id]);
  await db.exec(intraitablesSql);
  ok((await db.query('select creation::text as c from app.depots where id = $1', [dF.id])).rows[0].c === '2024-02-01', 'un lead sans date la retrouve sur sa fiche quand la migration repasse');

  // Le client classe le lead intraitable, motif obligatoire ; l'apporteur le voit.
  await attendErreur(en(u1, 'ap_client_maj_depot', dI.id, 'intraitable', '  '), /pourquoi/, 'intraitable sans motif est refusé');
  await en(u1, 'ap_client_maj_depot', dI.id, 'intraitable', 'Suivie par un commercial');
  const vuI = (await en(i1, 'ap_mes_depots')).find((d) => d.id === dI.id);
  ok(vuI.statut === 'intraitable' && vuI.motif === 'Suivie par un commercial', "l'apporteur voit le lead intraitable et pourquoi");

  // Toute la clientèle de ce client le sait pendant 24 mois, sans savoir par qui ; les autres clients non.
  ok((await en(i2, 'ap_suivies', '{777000010}', mI.id))['777000010'] === 'intraitable', 'un autre apporteur la voit intraitable');
  ok((await en(i2, 'ap_suivies', '{777000010}', m1.id))['777000010'] === 'intraitable', 'pour toutes les missions du même client');
  ok(JSON.stringify(await en(i2, 'ap_suivies', '{777000010}', m2.id)) === '{}', "pour un autre client, elle reste libre");
  ok(!JSON.stringify(await en(i2, 'ap_suivies', '{777000010}', mI.id)).includes(i1), "l'apporteur d'origine n'est jamais nommé");
  await attendErreur(en(i2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Suivi', siren: '777000010', mission_id: mI.id })), /HN004|intraitable/, "elle n'entre plus dans un carnet pour ce client");
  const autreClient = await en(i2, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Garage Suivi', siren: '777000010', mission_id: m2.id }));
  ok(autreClient.id && !autreClient.deja, 'pour un autre client, elle entre dans le carnet');
  const antI = await en(i2, 'ap_anteriorite', mI.id, '777000010', '');
  ok(antI.libre === false && antI.intraitable === true, "avant de transmettre, l'apporteur est prévenu");
  await attendErreur(en(i2, 'ap_deposer', leadI({ mission_id: m1.id, contact: 'Autre', telephone: '06 55 44 33 99', reponses: [] })), /HN004|jugée intraitable/, 'un nouveau lead de cette entreprise est refusé, même sur une autre mission du client');
  await db.query(`update app.depots set maj_le = now() - interval '25 months' where id = $1`, [dI.id]);
  ok(JSON.stringify(await en(i2, 'ap_suivies', '{777000010}', m1.id)) === '{}', 'après 24 mois, elle redevient libre');
  await db.query(`update app.depots set maj_le = now() where id = $1`, [dI.id]);

  // Pendant l'appel : la fiche close « intraitable » prévient les autres de la même façon.
  const fC = await en(i1, 'ap_carnet_enregistrer', JSON.stringify({ societe: 'Close Pendant Appel', siren: '777000012', mission_id: mI.id }));
  const fC2 = await en(i1, 'ap_carnet_enregistrer', JSON.stringify({ ...fC, etape: 'intraitable', tentatives: 1, appel: 'decroche', reponses: { suivi: 'Oui' } }));
  ok(fC2.etape === 'intraitable', 'une fiche se clôt « intraitable »');
  ok((await en(i2, 'ap_suivies', '{777000012}', mI.id))['777000012'] === 'intraitable', 'les autres apporteurs du client la voient intraitable');
  ok((await en(i1, 'ap_carnet')).find((f) => f.id === fC.id).ailleurs === null, "sur la fiche close elle-même, rien de plus n'est marqué");
  const fRem = await en(i1, 'ap_carnet_enregistrer', JSON.stringify({ ...fC2, etape: 'a_appeler' }));
  ok(fRem.etape === 'a_appeler' && JSON.stringify(await en(i2, 'ap_suivies', '{777000012}', mI.id)) !== '{"777000012":"intraitable"}', 'remise à appeler, elle ne bloque plus personne pour cette raison');

  // La société classe aussi, motif obligatoire.
  await attendErreur(en(admin, 'ap_admin_maj_depot', dF.id, JSON.stringify({ statut: 'intraitable', motif: '' })), /pourquoi/, 'la société doit aussi donner un motif');
  await en(admin, 'ap_admin_maj_depot', dF.id, JSON.stringify({ statut: 'intraitable', motif: 'Suivie par un commercial' }));
  const vueAdm = (await en(admin, 'ap_admin_depots')).find((d) => d.id === dF.id);
  ok(vueAdm.statut === 'intraitable' && vueAdm.creation === '2024-02-01', "la société voit le statut et la date de création pour la mesure");
  await en(admin, 'ap_admin_maj_depot', dF.id, JSON.stringify({ statut: 'intraitable', note_interne: 'Vérifié' }));
  ok((await en(admin, 'ap_admin_depots')).find((d) => d.id === dF.id).note_interne === 'Vérifié', 'un lead déjà intraitable se retouche sans redonner le motif');

  for (const [uid, id] of [[i1, fI.id], [i1, fC.id], [i2, autreClient.id]]) await en(uid, 'ap_carnet_supprimer', id);
}

// --- 0020 : compléter les numéros par Google Maps (Outscraper) et PagesJaunes (Apify) ----------------------------------
{
  const c1 = await inviter('coord1@exemple.fr', { role: 'apporteur', nom: 'Léa Coordonnées' });
  const c2 = await inviter('coord2@exemple.fr', { role: 'apporteur', nom: 'Marc Coordonnées' });
  const colonnes = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'coordonnees_lots'`)).rows.map((r) => r.column_name).sort();
  ok(JSON.stringify(colonnes) === JSON.stringify(['apporteur', 'demandees', 'id', 'le', 'rendues', 'retenues', 'source', 'statut']), 'les lots ne gardent ni entreprise ni numéro : ' + colonnes.join(', '));
  const usage = async (u, s) => (await srv('ap_srv_coordonnees_etat', u)).utilisees[s];
  // Mêmes apporteurs que le numéro automatique : personne tant que la société ne l'ouvre pas.
  await en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ tous: false, comptes: [] }));
  ok((await srv('ap_srv_coordonnees_preparer', c1, 'outscraper', 5, 500, 200)).refus === 'acces', "sans le numéro automatique, pas d'Outscraper");
  ok((await srv('ap_srv_coordonnees_preparer', c1, 'apify', 5, 300, 100)).refus === 'acces', "ni d'Apify");
  ok((await srv('ap_srv_coordonnees_etat', c1)).acces === false, "l'état le dit");
  await en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ comptes: [c1, c2] }));
  ok((await srv('ap_srv_coordonnees_etat', c1)).acces === true, 'coché par la société : accès');
  ok((await srv('ap_srv_coordonnees_preparer', admin, 'outscraper', 5, 500, 200)).refus === 'role', 'seuls les apporteurs complètent des numéros');
  await attendErreur(srv('ap_srv_coordonnees_preparer', c1, 'pagesjaunes', 5, 500, 200), /Source inconnue/, 'une source inconnue est refusée');
  const p1 = await srv('ap_srv_coordonnees_preparer', c1, 'outscraper', 25, 500, 200);
  ok(p1.lot > 0 && p1.nombre === 10 && p1.utilisees_mois === 10, 'dix entreprises au plus par lot, inscrites tout de suite');
  await attendErreur(en(c1, 'ap_srv_coordonnees_preparer', c1, 'outscraper', 5, 500, 200), /permission denied/, "un compte connecté n'appelle pas la préparation lui-même");
  await attendErreur(en(c1, 'ap_srv_coordonnees_noter', p1.lot, 10, 10, 'fait'), /permission denied/, "ni la note");
  await attendErreur(srv('ap_srv_coordonnees_noter', p1.lot, 3, 2, 'nimporte'), /Statut inconnu/, 'un statut inconnu est refusé');
  await srv('ap_srv_coordonnees_noter', p1.lot, 4, 3, 'fait');
  ok(await usage(c1, 'outscraper') === 4, "fini, un lot Outscraper ne compte plus que les fiches rendues (facturées)");
  await srv('ap_srv_coordonnees_noter', p1.lot, 9, 9, 'erreur');
  ok((await db.query('select rendues, statut from app.coordonnees_lots where id = $1', [p1.lot])).rows[0].rendues === 4, 'un lot noté ne se réécrit pas');
  // La limite du mois, pour toute la plateforme : le lot accordé peut être plus petit ; un lot en cours compte pour ce qu'il demande.
  const p2 = await srv('ap_srv_coordonnees_preparer', c2, 'outscraper', 10, 10, 200);
  ok(p2.nombre === 6, 'le lot accordé tient dans la limite du mois');
  const p3 = await srv('ap_srv_coordonnees_preparer', c2, 'outscraper', 10, 10, 200);
  ok(p3.refus === 'plafond_mois' && p3.utilisees_mois === 10 && new Date(p3.reprise).getUTCDate() === 1, 'un lot en cours compte ; la limite repart le 1er');
  await srv('ap_srv_coordonnees_noter', p2.lot, 2, 1, 'fait');
  const p4 = await srv('ap_srv_coordonnees_preparer', c2, 'outscraper', 10, 10, 200);
  ok(p4.nombre === 4, 'fini, il libère ce qui n\'a pas été rendu');
  // Apify a ses propres limites : la limite d'Outscraper atteinte ne le bloque pas ; un lot fini compte ses entreprises cherchées.
  const a1 = await srv('ap_srv_coordonnees_preparer', c2, 'apify', 8, 300, 100);
  ok(a1.nombre === 8 && a1.utilisees_mois === 8, "Apify compte à part d'Outscraper");
  await srv('ap_srv_coordonnees_noter', a1.lot, 2, 1, 'fait');
  ok(await usage(c2, 'apify') === 8 && await usage(c2, 'outscraper') === 10, 'un lot Apify fini compte ses recherches, pas ses annonces');
  const a2 = await srv('ap_srv_coordonnees_preparer', c2, 'apify', 5, 300, 100);
  await srv('ap_srv_coordonnees_noter', a2.lot, 0, 0, 'erreur');
  ok(await usage(c2, 'apify') === 8, "un lot Apify en erreur (jeton, crédit) ne consomme pas la limite");
  ok((await srv('ap_srv_coordonnees_preparer', c2, 'apify', 5, 10, 100)).nombre === 2, 'la limite du mois Apify est tenue');
  // La limite du jour, par apporteur et par source ; un lot vide est refusé.
  ok((await srv('ap_srv_coordonnees_preparer', c1, 'outscraper', 10, 1000, 4)).refus === 'plafond_jour', 'la limite du jour par apporteur est tenue');
  ok((await srv('ap_srv_coordonnees_preparer', c1, 'apify', 3, 1000, 4)).nombre === 3, "celle d'Outscraper ne limite pas Apify");
  ok((await srv('ap_srv_coordonnees_preparer', c1, 'outscraper', 0, 1000, 200)).refus === 'vide', 'un lot vide est refusé');
  // Pour la société : des totaux par source, jamais le détail par apporteur ; le coût aux droits complets seulement.
  const st = await en(admin, 'ap_admin_coordonnees');
  ok(st.outscraper.lots === 3 && st.outscraper.demandees === 20 && st.outscraper.rendues === 6 && st.outscraper.retenues === 4 && st.outscraper.comptees === 10
    && st.apify.lots === 4 && st.apify.comptees === 13 && st.cout_estime_outscraper_usd === 0 && /^\d{4}-\d{2}$/.test(st.mois), 'la société lit les totaux du mois : ' + JSON.stringify(st));
  ok(!JSON.stringify(st).includes(c1) && !JSON.stringify(st).includes(c2), "aucun apporteur n'apparaît");
  ok(!('cout_estime_outscraper_usd' in await en(g1, 'ap_admin_coordonnees')), 'la gestion ne voit pas le coût');
  await attendErreur(en(c1, 'ap_admin_coordonnees'), /Accès refusé/, 'un apporteur ne lit pas les totaux');
  await attendErreur(rpc('anon', null, 'ap_admin_coordonnees'), /permission denied/, 'anon non plus');
  // Un mois passé ne compte plus ; passé deux jours, un lot est détaché de l'apporteur.
  await db.query(`update app.coordonnees_lots set le = now() - interval '40 days'`);
  ok(await usage(c1, 'outscraper') === 0 && await usage(c1, 'apify') === 0, 'un mois passé ne compte plus');
  await srv('ap_srv_coordonnees_noter', 999999, 0, 0, 'fait');
  ok((await db.query('select count(*)::int as n from app.coordonnees_lots where apporteur is not null')).rows[0].n === 0, "au-delà de deux jours, le lot est détaché de l'apporteur");
  await en(admin, 'ap_admin_numeros_enregistrer', JSON.stringify({ tous: true }));
}

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
process.exit(echecs.length ? 1 : 0);
