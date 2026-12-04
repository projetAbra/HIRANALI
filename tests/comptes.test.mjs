// Tests de la fonction « comptes », sans réseau : Deno et fetch sont simulés.
// Lancer : node comptes.test.mjs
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

// --- Environnement Deno simulé ------------------------------------------------
let env = {};
globalThis.Deno = { env: { get: (k) => env[k] }, serve: () => {} };

let journal = [];
let scenario = {};
globalThis.fetch = async (url, options = {}) => {
  const methode = (options.method || 'GET').toUpperCase();
  const entetes = options.headers || {};
  const corps = options.body ? JSON.parse(options.body) : null;
  journal.push({ url, methode, entetes, corps });
  const cle = methode + ' ' + url.replace('https://projet.supabase.co', '');
  const regle = Object.keys(scenario).find((k) => cle.startsWith(k));
  if (!regle) return new Response(JSON.stringify({ message: 'non prévu: ' + cle }), { status: 500 });
  const [statut, reponse] = scenario[regle](corps, entetes);
  return new Response(reponse === null ? '' : JSON.stringify(reponse), { status: statut });
};

const source = readFileSync(new URL('../supabase/functions/comptes/index.ts', import.meta.url), 'utf8');
const dossier = mkdtempSync(join(tmpdir(), 'comptes-'));
const fichier = join(dossier, 'comptes.mjs');
writeFileSync(fichier, source);
const { traiter } = await import(fichier);

const JWT = 'aaa.bbb.ccc';
const ADMIN = '11111111-1111-1111-1111-111111111111';
const NOUVEAU = '22222222-2222-2222-2222-222222222222';

function requete(corps, { methode = 'POST', jeton = JWT } = {}) {
  const entetes = { 'Content-Type': 'application/json', apikey: 'sb_publishable_test' };
  if (jeton) entetes.Authorization = 'Bearer ' + jeton;
  return new Request('https://projet.supabase.co/functions/v1/comptes', {
    method: methode, headers: entetes, body: methode === 'POST' ? JSON.stringify(corps) : undefined,
  });
}

function scenarioAdmin(extra = {}) {
  return {
    'GET /auth/v1/user': () => [200, { id: ADMIN, email: 'admin@societe.fr' }],
    'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'admin', statut: 'actif', email: 'admin@societe.fr' }],
    'POST /rest/v1/rpc/ap_srv_inviter': () => [200, null],
    'POST /auth/v1/admin/users': (c) => [200, { id: NOUVEAU, email: c.email }],
    'POST /rest/v1/rpc/ap_srv_creer_profil': () => [200, { user_id: NOUVEAU, role: 'apporteur' }],
    'PUT /auth/v1/admin/users/': () => [200, { id: NOUVEAU }],
    'POST /rest/v1/rpc/ap_srv_reinitialiser': () => [200, { user_id: NOUVEAU, email: 'a1@exemple.fr' }],
    'DELETE /auth/v1/admin/users/': () => [200, null],
    ...extra,
  };
}

async function lire(r) { return { statut: r.status, corps: r.status === 204 ? null : await r.json(), entetes: r.headers }; }

// --- Nouvelles clés -------------------------------------------------------------------
env = {
  SUPABASE_URL: 'https://projet.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_abc' }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_test' }),
};

let r = await lire(await traiter(new Request('https://projet.supabase.co/functions/v1/comptes', { method: 'OPTIONS' })));
ok(r.statut === 204 && r.entetes.get('access-control-allow-origin') === '*', 'OPTIONS répond aux navigateurs');

r = await lire(await traiter(requete(null, { methode: 'GET' })));
ok(r.statut === 405, 'GET refusé');

journal = []; scenario = scenarioAdmin();
r = await lire(await traiter(requete({ action: 'creer', email: 'x@y.fr', role: 'apporteur' }, { jeton: null })));
ok(r.statut === 401 && journal.length === 0, 'sans jeton : refus immédiat, aucun appel');

journal = []; scenario = scenarioAdmin({ 'GET /auth/v1/user': () => [401, { message: 'invalid JWT' }] });
r = await lire(await traiter(requete({ action: 'creer', email: 'x@y.fr', role: 'apporteur' })));
ok(r.statut === 401, 'jeton invalide : refus');

journal = []; scenario = scenarioAdmin({ 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'apporteur', statut: 'actif' }] });
r = await lire(await traiter(requete({ action: 'creer', email: 'x@y.fr', role: 'admin' })));
ok(r.statut === 403 && !journal.some((j) => j.url.includes('/admin/users')), "un apporteur ne peut pas créer de compte, même en essayant");

journal = []; scenario = scenarioAdmin({ 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'admin', statut: 'suspendu' }] });
r = await lire(await traiter(requete({ action: 'creer', email: 'x@y.fr', role: 'apporteur' })));
ok(r.statut === 403, 'un admin suspendu ne peut plus créer de compte');

for (const droit of ['gestion', 'lecture']) {
  journal = []; scenario = scenarioAdmin({ 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'admin', statut: 'actif', droit }] });
  r = await lire(await traiter(requete({ action: 'creer', email: 'x@y.fr', role: 'apporteur' })));
  ok(r.statut === 403 && !journal.some((j) => j.url.includes('/admin/users')), 'un membre en ' + droit + ' ne crée pas de compte');
  r = await lire(await traiter(requete({ action: 'reinitialiser', user_id: NOUVEAU })));
  ok(r.statut === 403 && !journal.some((j) => j.methode === 'PUT'), 'ni ne réinitialise un accès (' + droit + ')');
}
journal = []; scenario = scenarioAdmin({ 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'admin', statut: 'actif', droit: 'complet' }] });
r = await lire(await traiter(requete({ action: 'creer', email: 'g@societe.fr', role: 'admin', nom: 'Gaëlle', droit: 'gestion' })));
const profilGestion = journal.find((j) => j.url.endsWith('/ap_srv_creer_profil'));
ok(r.statut === 200 && profilGestion && profilGestion.corps.p.droit === 'gestion' && profilGestion.corps.p.missions === null, 'un administrateur complet crée un membre en gestion, le droit part à la base');
journal = [];
r = await lire(await traiter(requete({ action: 'creer', email: 'a2@exemple.fr', role: 'apporteur', missions: ['11111111-1111-1111-1111-111111111111'] })));
const profilMissions = journal.find((j) => j.url.endsWith('/ap_srv_creer_profil'));
ok(r.statut === 200 && profilMissions && profilMissions.corps.p.missions.length === 1, "les missions ouvertes à l'apporteur partent à la base");

journal = []; scenario = scenarioAdmin();
r = await lire(await traiter(requete({ action: 'creer', email: '  A1@Exemple.fr ', role: 'apporteur', nom: 'Alice' })));
ok(r.statut === 200 && r.corps.user_id === NOUVEAU && r.corps.email === 'a1@exemple.fr', 'un admin crée un apporteur');
ok(/^[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}$/.test(r.corps.mot_de_passe), 'le mot de passe provisoire a le bon format');
const creation = journal.find((j) => j.methode === 'POST' && j.url.endsWith('/auth/v1/admin/users'));
ok(creation && creation.corps.email_confirm === true && creation.entetes.apikey === 'sb_secret_abc' && !creation.entetes.Authorization, 'la clé secrète passe seulement dans apikey');
const ordre = journal.map((j) => j.url.split('/').pop());
ok(ordre.indexOf('ap_srv_inviter') < ordre.indexOf('users') && ordre.indexOf('users') < ordre.indexOf('ap_srv_creer_profil'), "l'invitation précède la création du compte, puis le profil");
const qui = journal.find((j) => j.url.endsWith('/auth/v1/user'));
ok(qui.entetes.apikey === 'sb_publishable_test' && qui.entetes.Authorization === 'Bearer ' + JWT, "le jeton de l'appelant est vérifié avec la clé publique");

journal = []; scenario = scenarioAdmin();
r = await lire(await traiter(requete({ action: 'creer', email: 'pas-une-adresse', role: 'apporteur' })));
ok(r.statut === 400, 'adresse invalide refusée');
r = await lire(await traiter(requete({ action: 'creer', email: 'c@client.fr', role: 'client' })));
ok(r.statut === 400 && /client/.test(r.corps.erreur), 'un accès client sans client est refusé');
r = await lire(await traiter(requete({ action: 'creer', email: 'x@y.fr', role: 'pirate' })));
ok(r.statut === 400, 'rôle inconnu refusé');

journal = []; scenario = scenarioAdmin({ 'POST /auth/v1/admin/users': () => [422, { msg: 'A user with this email address has already been registered' }] });
r = await lire(await traiter(requete({ action: 'creer', email: 'deja@exemple.fr', role: 'apporteur' })));
ok(r.statut === 409, 'adresse déjà utilisée : message clair');

journal = []; scenario = scenarioAdmin({ 'POST /rest/v1/rpc/ap_srv_creer_profil': () => [400, { message: 'un acces client doit etre rattache a un client' }] });
r = await lire(await traiter(requete({ action: 'creer', email: 'c@client.fr', role: 'client', client_id: '33333333-3333-3333-3333-333333333333' })));
ok(r.statut === 400 && journal.some((j) => j.methode === 'DELETE' && j.url.endsWith(NOUVEAU)), 'profil en échec : le compte créé est retiré');

journal = []; scenario = scenarioAdmin();
r = await lire(await traiter(requete({ action: 'reinitialiser', user_id: NOUVEAU })));
ok(r.statut === 200 && r.corps.email === 'a1@exemple.fr' && r.corps.mot_de_passe, "réinitialisation : nouveau mot de passe provisoire");
ok(journal.some((j) => j.methode === 'PUT' && j.corps && typeof j.corps.password === 'string'), 'le mot de passe est changé côté authentification');

r = await lire(await traiter(requete({ action: 'reinitialiser', user_id: 'pas-un-id' })));
ok(r.statut === 400, 'identifiant invalide refusé');
r = await lire(await traiter(requete({ action: 'supprimer_tout' })));
ok(r.statut === 400, 'action inconnue refusée');

// --- Anciennes clés -------------------------------------------------------------------
env = { SUPABASE_URL: 'https://projet.supabase.co/', SUPABASE_SERVICE_ROLE_KEY: 'eyJ.service.role', SUPABASE_ANON_KEY: 'eyJ.anon.key' };
journal = []; scenario = scenarioAdmin();
r = await lire(await traiter(requete({ action: 'creer', email: 'b@exemple.fr', role: 'apporteur' })));
const creationHist = journal.find((j) => j.methode === 'POST' && j.url.endsWith('/auth/v1/admin/users'));
ok(r.statut === 200 && creationHist.entetes.Authorization === 'Bearer eyJ.service.role', "avec l'ancienne clé service_role, elle passe aussi en Bearer");

env = { SUPABASE_URL: 'https://projet.supabase.co' };
r = await lire(await traiter(requete({ action: 'creer', email: 'b@exemple.fr', role: 'apporteur' })));
ok(r.statut === 500, 'sans clé secrète : erreur de configuration, rien ne part');

// Le tirage du mot de passe ne doit pas favoriser de caractères : contrôle grossier sur 3 000 tirages.
env = { SUPABASE_URL: 'https://projet.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_abc' }) };
const compte = {};
for (let i = 0; i < 250; i++) {
  journal = []; scenario = scenarioAdmin();
  const x = await lire(await traiter(requete({ action: 'reinitialiser', user_id: NOUVEAU })));
  for (const ch of x.corps.mot_de_passe.replace(/-/g, '')) compte[ch] = (compte[ch] || 0) + 1;
}
const valeurs = Object.values(compte);
ok(Object.keys(compte).length === 55 && Math.max(...valeurs) < 3 * Math.min(...valeurs), 'les 55 caractères sortent, sans déséquilibre flagrant');

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
process.exit(echecs.length ? 1 : 0);
