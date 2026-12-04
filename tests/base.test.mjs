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
    raw_user_meta_data jsonb not null default '{}'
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

// --- 6. Transmission et antériorité ---------------------------------------------------
const lead = (extra) => JSON.stringify({
  mission_id: m1.id, type: 'rappel', creneaux: 'mardi matin', societe: 'Boulangerie Dupont', siren: '552100554',
  contact: 'Jean Dupont', telephone: '06 12 34 56 78', accord_prospect: true,
  reponses: [{ question: 'Qui décide ?', reponse: 'Le gérant' }], ...extra,
});
await attendErreur(en(a1, 'ap_deposer', lead({})), /charte/, 'pas de transmission avant la charte');
await en(a1, 'ap_accepter_charte');
await attendErreur(en(a1, 'ap_deposer', lead({ accord_prospect: false })), /accord/, "l'accord du prospect est obligatoire");
await attendErreur(en(a1, 'ap_deposer', lead({ type: 'rdv' })), /rendez-vous/, 'un RDV sans date est refusé');
await attendErreur(en(a1, 'ap_deposer', lead({ type: 'rdv', rdv_le: '2020-01-01T10:00:00Z', rdv_mode: 'visio' })), /rendez-vous/, 'un RDV dans le passé est refusé');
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
const rdv = await en(a1, 'ap_deposer', lead({ siren: '732 829 320', telephone: '07 11 22 33 44', societe: 'Garage Leroy', type: 'rdv', rdv_le: '2030-03-02T09:30:00Z', rdv_mode: 'sur_place' }));
ok(rdv.statut === 'recu', 'un RDV daté est reçu');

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

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
process.exit(echecs.length ? 1 : 0);
