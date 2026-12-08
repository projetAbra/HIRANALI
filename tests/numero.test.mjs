// Tests de la fonction « numero », sans réseau : Deno, la base, l'annuaire et Google sont simulés.
// Lancer : node numero.test.mjs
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
  const [statut, reponse] = scenario[regle](corps, entetes, url);
  return new Response(reponse === null ? '' : JSON.stringify(reponse), { status: statut });
};

const source = readFileSync(new URL('../supabase/functions/numero/index.ts', import.meta.url), 'utf8');
const dossier = mkdtempSync(join(tmpdir(), 'numero-'));
const fichier = join(dossier, 'numero.mjs');
writeFileSync(fichier, source);
const { traiter, nomsProches, juger } = await import(fichier);

const JWT = 'aaa.bbb.ccc';
const APPORTEUR = '11111111-1111-1111-1111-111111111111';
const FICHE = '33333333-3333-3333-3333-333333333333';
const TEL = '02 31 85 40 12';

function requete(corps, { methode = 'POST', jeton = JWT } = {}) {
  const entetes = { 'Content-Type': 'application/json', apikey: 'sb_publishable_test' };
  if (jeton) entetes.Authorization = 'Bearer ' + jeton;
  return new Request('https://projet.supabase.co/functions/v1/numero', {
    method: methode, headers: entetes, body: methode === 'POST' ? JSON.stringify(corps) : undefined,
  });
}

// Une entreprise de l'annuaire : raison sociale, enseigne, établissement à Caen.
function entreprise(extra = {}, etab = {}) {
  const et = {
    siret: '73282932000017', adresse: '12 RUE DU PORT 14000 CAEN', code_postal: '14000', libelle_commune: 'CAEN',
    latitude: '49.1829', longitude: '-0.3707', etat_administratif: 'A', liste_enseignes: ['LE FOURNIL DU PORT'], ...etab,
  };
  return {
    siren: '732829320', nom_complet: 'MARTIN ET FILS', nom_raison_sociale: 'MARTIN ET FILS', etat_administratif: 'A',
    statut_diffusion: 'O', siege: et, matching_etablissements: [et],
    dirigeants: [{ type_dirigeant: 'personne physique', nom: 'MARTIN', prenoms: 'Paul' }], ...extra,
  };
}

function fiche(extra = {}) {
  return {
    displayName: { text: 'Le Fournil du Port', languageCode: 'fr' },
    formattedAddress: '12 Rue du Port, 14000 Caen, France',
    addressComponents: [
      { longText: '14000', shortText: '14000', types: ['postal_code'] },
      { longText: 'Caen', shortText: 'Caen', types: ['locality', 'political'] },
    ],
    location: { latitude: 49.18291, longitude: -0.37071 },
    nationalPhoneNumber: TEL, internationalPhoneNumber: '+33 2 31 85 40 12',
    businessStatus: 'OPERATIONAL', googleMapsUri: 'https://maps.google.com/?cid=123',
    ...extra,
  };
}

function scenarioComplet(extra = {}) {
  return {
    'GET /auth/v1/user': () => [200, { id: APPORTEUR, email: 'a@b.fr' }],
    'POST /rest/v1/rpc/ap_srv_numero_etat': () => [200, { cle: '', acces: true }],
    'POST /rest/v1/rpc/ap_srv_numero_preparer': () => [200, { recherche: 41, societe: 'MARTIN ET FILS', siren: '732829320', ville: 'Caen', code_postal: '14000', activite: 'Boulangerie et boulangerie-pâtisserie', contact: 'Paul Martin' }],
    'POST /rest/v1/rpc/ap_srv_numero_noter': () => [200, null],
    'GET https://recherche-entreprises.api.gouv.fr/search': () => [200, { results: [entreprise()] }],
    'POST https://places.googleapis.com/v1/places:searchText': () => [200, { places: [{ id: 'ChIJ-fournil' }] }],
    'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche()],
    ...extra,
  };
}

async function lire(r) { return { statut: r.status, corps: r.status === 204 ? null : await r.json(), entetes: r.headers }; }
const appelsGoogle = () => journal.filter((j) => j.url.startsWith('https://places.googleapis.com/'));
const notes = () => journal.filter((j) => j.url.endsWith('/rpc/ap_srv_numero_noter')).map((j) => j.corps);
const chercher = () => traiter(requete({ action: 'chercher', fiche_id: FICHE }));

env = {
  SUPABASE_URL: 'https://projet.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_abc' }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_test' }),
};

// --- Accès ----------------------------------------------------------------------
let r = await lire(await traiter(new Request('https://projet.supabase.co/functions/v1/numero', { method: 'OPTIONS' })));
ok(r.statut === 204 && r.entetes.get('access-control-allow-origin') === '*', 'OPTIONS répond aux navigateurs');
r = await lire(await traiter(requete(null, { methode: 'GET' })));
ok(r.statut === 405, 'GET refusé');
journal = []; scenario = scenarioComplet();
r = await lire(await traiter(requete({ action: 'etat' }, { jeton: null })));
ok(r.statut === 401 && journal.length === 0, 'sans jeton : refus immédiat, aucun appel');
journal = []; scenario = scenarioComplet({ 'GET /auth/v1/user': () => [401, { message: 'invalid JWT' }] });
r = await lire(await chercher());
ok(r.statut === 401 && appelsGoogle().length === 0, 'jeton invalide : refus, Google jamais appelé');

// --- État : sans clé, puis avec ----------------------------------------------------------
journal = []; scenario = scenarioComplet();
r = await lire(await traiter(requete({ action: 'etat' })));
ok(r.statut === 200 && r.corps.disponible === false && r.corps.plafond_mois === 1000 && r.corps.plafond_jour === 50 && r.corps.plafond_apporteur === 20, 'sans clé : pas branché ; par défaut, la part gratuite de Google sur le mois, étalée par jour');
ok(r.entetes.get('cache-control') === 'no-store', "rien n'est mis en cache par le navigateur");
journal = []; scenario = scenarioComplet();
r = await lire(await chercher());
ok(r.statut === 200 && r.corps.etat === 'indisponible' && appelsGoogle().length === 0 && !journal.some((j) => j.url.endsWith('/ap_srv_numero_preparer')), 'sans clé : « pas encore branché », sans recherche ni Google');
env.GOOGLE_PLACES_CLE = 'cle-google-test';
env.NUMEROS_PLAFOND_JOUR = '40';
env.NUMEROS_PLAFOND_APPORTEUR = 'n’importe quoi';
r = await lire(await traiter(requete({ action: 'etat' })));
ok(r.corps.disponible === true && r.corps.plafond_jour === 40 && r.corps.plafond_apporteur === 20 && r.corps.plafond_mois === 1000, 'avec la clé : branché ; une limite illisible reprend sa valeur par défaut');
r = await lire(await traiter(requete({ action: 'chercher', fiche_id: 'pas-un-uuid' })));
ok(r.statut === 400, 'une fiche mal formée est refusée');
// Un apporteur non coché par la société : pas de bouton, et le serveur refuse même si on force.
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_etat': () => [200, { cle: '', acces: false }] });
r = await lire(await traiter(requete({ action: 'etat' })));
ok(r.corps.disponible === false && r.corps.cle_posee === true && r.corps.cle_secret === true && r.corps.acces === false, 'clé posée mais compte non coché : pas de bouton');
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_etat': () => [200, { cle: '', acces: false }] });
r = await lire(await chercher());
ok(r.statut === 403 && /pas ouvert à votre compte/.test(r.corps.erreur) && appelsGoogle().length === 0 && !journal.some((j) => j.url.endsWith('/ap_srv_numero_preparer')), 'compte non coché : refusé, sans recherche ni Google');
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_preparer': () => [200, { refus: 'acces' }] });
r = await lire(await chercher());
ok(r.statut === 403 && appelsGoogle().length === 0, "la base refuse aussi un compte que la société n'a pas coché");
// La clé collée dans Réglages sert quand aucun secret n'est posé ; le secret passe avant elle.
const CLE_BASE = 'AIza' + 'C'.repeat(35);
delete env.GOOGLE_PLACES_CLE;
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_etat': () => [200, { cle: CLE_BASE, acces: true }] });
r = await lire(await chercher());
ok(r.corps.etat === 'trouve' && appelsGoogle().every((j) => j.entetes['X-Goog-Api-Key'] === CLE_BASE), 'sans secret, la clé collée dans Réglages est utilisée');
r = await lire(await traiter(requete({ action: 'etat' })));
ok(r.corps.disponible === true && r.corps.cle_secret === false, "l'état dit d'où vient la clé");
env.GOOGLE_PLACES_CLE = 'cle-google-test';
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_etat': () => [200, { cle: CLE_BASE, acces: true }] });
await lire(await chercher());
ok(appelsGoogle().every((j) => j.entetes['X-Goog-Api-Key'] === 'cle-google-test'), 'le secret passe avant la clé de Réglages');

// --- Tester la clé (droits complets) : une recherche gratuite, et le lien qui corrige ---------------------
const tester = () => traiter(requete({ action: 'tester' }));
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'apporteur', statut: 'actif', droit: 'standard' }] });
r = await lire(await tester());
ok(r.statut === 403 && appelsGoogle().length === 0, 'un apporteur ne teste pas la clé');
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'admin', statut: 'actif', droit: 'gestion' }] });
r = await lire(await tester());
ok(r.statut === 403, 'la gestion non plus');
const ADMIN_OK = { 'POST /rest/v1/rpc/ap_srv_profil': () => [200, { role: 'admin', statut: 'actif', droit: 'complet' }] };
journal = []; scenario = scenarioComplet(ADMIN_OK);
r = await lire(await tester());
ok(r.corps.ok === true && appelsGoogle().length === 1 && appelsGoogle()[0].entetes['X-Goog-FieldMask'] === 'places.id', 'le test ne fait qu’une recherche gratuite');
const ACTIVER = 'https://console.developers.google.com/apis/api/places.googleapis.com/overview?project=123';
journal = []; scenario = scenarioComplet({ ...ADMIN_OK, 'POST https://places.googleapis.com/v1/places:searchText': () => [403, { error: { code: 403, status: 'PERMISSION_DENIED',
  message: 'Places API (New) has not been used in project 123 before or it is disabled. Enable it by visiting ' + ACTIVER + ' then retry.',
  details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { activationUrl: ACTIVER, service: 'places.googleapis.com' } }] } }] });
r = await lire(await tester());
ok(r.corps.ok === false && /n.est pas activée/.test(r.corps.erreur) && r.corps.lien.url === ACTIVER && r.corps.lien.texte === 'Activer Places API (New)', "API non activée : le bouton mène à la page qui l'active");
const FACTURE = 'https://console.developers.google.com/billing/enable?project=123';
journal = []; scenario = scenarioComplet({ ...ADMIN_OK, 'POST https://places.googleapis.com/v1/places:searchText': () => [403, { error: { code: 403, status: 'PERMISSION_DENIED',
  message: 'This API method requires billing to be enabled. Please enable billing on project #123 by visiting ' + FACTURE + ' then retry.',
  details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'BILLING_DISABLED' }] } }] });
r = await lire(await tester());
ok(/facturation/.test(r.corps.erreur) && r.corps.lien.url === FACTURE && r.corps.lien.texte === 'Activer la facturation', 'facturation inactive : le bouton mène à la page qui l’active');
journal = []; scenario = scenarioComplet({ ...ADMIN_OK, 'POST https://places.googleapis.com/v1/places:searchText': () => [403, { error: { code: 403,
  message: 'Requests blocked. See https://exemple-douteux.test/console.developers.google.com/x' } }] });
r = await lire(await tester());
ok(r.corps.ok === false && !r.corps.lien, "un lien hors de la console Google n'est jamais rendu");
delete env.GOOGLE_PLACES_CLE;
journal = []; scenario = scenarioComplet(ADMIN_OK);
r = await lire(await tester());
ok(r.corps.ok === false && /Aucune clé/.test(r.corps.erreur) && appelsGoogle().length === 0, 'sans clé, rien à tester');
env.GOOGLE_PLACES_CLE = 'cle-google-test';

// --- Ce que la base refuse -------------------------------------------------------------
for (const [refus, attendu] of [['role', 403], ['fiche', 404]]) {
  journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_preparer': () => [200, { refus }] });
  r = await lire(await chercher());
  ok(r.statut === attendu && appelsGoogle().length === 0, `refus « ${refus} » : ${attendu}, Google jamais appelé`);
}
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_preparer': (c) => [200, { refus: 'plafond', plafond: c.p_plafond_jour }] });
r = await lire(await chercher());
ok(r.corps.etat === 'plafond' && r.corps.plafond === 40 && appelsGoogle().length === 0, 'limite du jour atteinte : on le dit, sans appeler Google');
const prep = journal.find((j) => j.url.endsWith('/rpc/ap_srv_numero_preparer'));
ok(prep.corps.p_user === APPORTEUR && prep.corps.p_fiche === FICHE && prep.corps.p_plafond_apporteur === 20 && prep.corps.p_plafond_mois === 1000, "la base reçoit l'appelant vérifié, la fiche et les limites");
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_preparer': (c) => [200, { refus: 'plafond_mois', plafond: c.p_plafond_mois, reprise: '2027-01-01T08:00:00+00:00' }] });
r = await lire(await chercher());
ok(r.corps.etat === 'plafond_mois' && r.corps.plafond === 1000 && r.corps.reprise === '2027-01-01T08:00:00+00:00' && appelsGoogle().length === 0, 'part gratuite du mois épuisée : on dit quand elle repart, sans appeler Google');
env.NUMEROS_PLAFOND_MOIS = '400';
journal = []; scenario = scenarioComplet();
await lire(await chercher());
ok(journal.find((j) => j.url.endsWith('/rpc/ap_srv_numero_preparer')).corps.p_plafond_mois === 400, 'la limite du mois se règle par un secret');
delete env.NUMEROS_PLAFOND_MOIS;
ok(prep.entetes.apikey === 'sb_secret_abc', 'la base est appelée avec la clé secrète');
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_numero_preparer': () => [200, { refus: 'opposee' }] });
r = await lire(await chercher());
ok(r.corps.etat === 'opposee' && appelsGoogle().length === 0 && !journal.some((j) => j.url.includes('recherche-entreprises')), 'opposition notée dans un carnet : pas de numéro, personne n’est interrogé');

// --- L'annuaire avant Google -------------------------------------------------------------
journal = []; scenario = scenarioComplet({ 'GET https://recherche-entreprises.api.gouv.fr/search': () => [200, { results: [entreprise({ statut_diffusion: 'P' })] }] });
r = await lire(await chercher());
ok(r.corps.etat === 'opposee' && appelsGoogle().length === 0, "opposée à la prospection dans l'annuaire : Google n'est pas appelé");
ok(notes()[0].p_resultat === 'opposee' && notes()[0].p_google === false && notes()[0].p_facture === false, "l'issue notée : opposée, sans Google ni facture");
journal = []; scenario = scenarioComplet({ 'GET https://recherche-entreprises.api.gouv.fr/search': () => [200, { results: [entreprise({ etat_administratif: 'C' })] }] });
r = await lire(await chercher());
ok(r.corps.etat === 'fermee' && r.corps.source === 'annuaire' && appelsGoogle().length === 0, "entreprise cessée selon l'annuaire : Google n'est pas appelé");

// --- Trouvé ------------------------------------------------------------------------------------
journal = []; scenario = scenarioComplet();
r = await lire(await chercher());
ok(r.statut === 200 && r.corps.etat === 'trouve' && r.corps.telephone === TEL, 'trouvé : le numéro de la fiche Google part à l’écran');
ok(r.corps.nom === 'Le Fournil du Port' && r.corps.adresse.includes('14000 Caen') && r.corps.lien === 'https://maps.google.com/?cid=123', 'avec le nom, l’adresse et le lien de la fiche Google, pour vérifier');
const recherche = appelsGoogle()[0];
ok(recherche.entetes['X-Goog-FieldMask'] === 'places.id', 'la recherche ne demande que les identifiants : elle est gratuite');
ok(recherche.entetes['X-Goog-Api-Key'] === 'cle-google-test', 'la clé part dans un en-tête, jamais dans l’adresse');
ok(recherche.corps.textQuery === 'LE FOURNIL DU PORT, 12 RUE DU PORT 14000 CAEN', "on cherche l'enseigne à l'adresse de l'établissement");
ok(recherche.corps.pageSize === 1 && recherche.corps.includePureServiceAreaBusinesses === true && recherche.corps.regionCode === 'FR', 'un seul résultat, artisans sans vitrine compris');
ok(recherche.corps.locationBias.circle.center.latitude === 49.1829 && recherche.corps.locationBias.circle.radius === 2000, "la recherche est centrée sur l'établissement");
const lecture = appelsGoogle()[1];
ok(appelsGoogle().length === 2 && lecture.methode === 'GET' && lecture.url.startsWith('https://places.googleapis.com/v1/places/ChIJ-fournil?'), 'une seule lecture de fiche');
const champs = lecture.entetes['X-Goog-FieldMask'].split(',');
ok(champs.includes('nationalPhoneNumber') && !champs.some((c) => /review|photo|rating|summary|Hours/i.test(c)), 'la lecture ne demande pas les avis, photos ou horaires (Enterprise, pas Atmosphere)');
ok(!lecture.url.includes('cle-google-test'), 'la clé ne passe pas dans l’adresse de la lecture non plus');
ok(notes().length === 1 && notes()[0].p_resultat === 'trouve' && notes()[0].p_google === true && notes()[0].p_facture === true && notes()[0].p_recherche === 41, "l'issue est notée : trouvé, lecture facturée");
const versBase = journal.filter((j) => j.url.startsWith('https://projet.supabase.co/')).map((j) => JSON.stringify(j.corps || '')).join(' ');
ok(!versBase.includes('85 40 12') && !versBase.includes('854012') && !versBase.includes('ChIJ'), 'ni le numéro ni la fiche Google ne partent vers la base');

// --- À vérifier, introuvable, sans numéro, fermé ---------------------------------------------------
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({ displayName: { text: 'Pressing Lavande' } })] });
r = await lire(await chercher());
ok(r.corps.etat === 'a_verifier' && r.corps.motif === 'nom' && r.corps.telephone === TEL, 'même adresse, autre nom : montré, à vérifier');
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({
  formattedAddress: '3 Place Saint-Pierre, 14200 Hérouville-Saint-Clair, France', location: { latitude: 49.2, longitude: -0.33 },
  addressComponents: [{ longText: '14200', types: ['postal_code'] }, { longText: 'Hérouville-Saint-Clair', types: ['locality'] }] })] });
r = await lire(await chercher());
ok(r.corps.etat === 'a_verifier' && r.corps.motif === 'adresse', 'même nom, ailleurs dans le département : montré, à vérifier');
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({
  displayName: { text: 'Boulangerie Dupuis' }, formattedAddress: '8 Rue Nationale, 35000 Rennes, France', location: { latitude: 48.11, longitude: -1.68 },
  addressComponents: [{ longText: '35000', types: ['postal_code'] }, { longText: 'Rennes', types: ['locality'] }] })] });
r = await lire(await chercher());
ok(r.corps.etat === 'introuvable' && !('telephone' in r.corps) && !('nom' in r.corps), "une autre entreprise : rien n'est montré, pas même son nom");
ok(notes()[0].p_resultat === 'introuvable' && notes()[0].p_facture === true, 'la lecture a coûté : notée comme facturée');
journal = []; scenario = scenarioComplet({ 'POST https://places.googleapis.com/v1/places:searchText': () => [200, {}] });
r = await lire(await chercher());
ok(r.corps.etat === 'introuvable' && appelsGoogle().length === 1 && notes()[0].p_facture === false, 'aucune fiche Google : introuvable, rien de facturé');
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({ nationalPhoneNumber: undefined, internationalPhoneNumber: undefined })] });
r = await lire(await chercher());
ok(r.corps.etat === 'sans_numero' && r.corps.nom === 'Le Fournil du Port' && !r.corps.telephone, 'fiche Google sans numéro : on le dit');
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({ businessStatus: 'CLOSED_PERMANENTLY' })] });
r = await lire(await chercher());
ok(r.corps.etat === 'fermee' && r.corps.source === 'google' && !r.corps.telephone, 'fermée définitivement selon Google : pas de numéro');
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({ businessStatus: 'CLOSED_TEMPORARILY' })] });
r = await lire(await chercher());
ok(r.corps.etat === 'trouve' && r.corps.ferme_temporaire === true, 'fermeture temporaire : le numéro, avec la mention');
// Un artisan qui travaille chez ses clients : ni adresse ni position sur Google.
journal = []; scenario = scenarioComplet({
  'GET https://recherche-entreprises.api.gouv.fr/search': () => [200, { results: [entreprise({ nom_complet: 'PAUL MARTIN', nom_raison_sociale: null, dirigeants: [] }, { liste_enseignes: null, adresse: '4 RUE VERTE 14000 CAEN' })] }],
  'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({ displayName: { text: 'Martin Plomberie' }, formattedAddress: '', addressComponents: [], location: undefined })] });
r = await lire(await chercher());
ok(r.corps.etat === 'a_verifier' && r.corps.motif === 'zone' && r.corps.telephone === TEL, 'artisan sans vitrine au même nom : montré, à vérifier');

// --- Les attributions de tiers sont rendues, les erreurs de Google expliquées -----------------------------
journal = []; scenario = scenarioComplet({ 'GET https://places.googleapis.com/v1/places/ChIJ-fournil': () => [200, fiche({ attributions: [{ provider: 'Fournisseur X', providerUri: 'https://x.example' }, { provider: 'Y', providerUri: 'javascript:alert(1)' }] })] });
r = await lire(await chercher());
ok(r.corps.attributions.length === 2 && r.corps.attributions[0].lien === 'https://x.example' && r.corps.attributions[1].lien === null, 'les attributions de tiers sont transmises, sans lien douteux');
journal = []; scenario = scenarioComplet({ 'POST https://places.googleapis.com/v1/places:searchText': () => [403, { error: { code: 403, message: 'Places API (New) has not been used in project', status: 'PERMISSION_DENIED' } }] });
r = await lire(await chercher());
ok(r.statut === 502 && r.corps.etat === 'erreur' && /Places API \(New\) n.est pas activée/.test(r.corps.erreur), 'API non activée : le message le dit');
ok(notes()[0].p_resultat === 'erreur' && notes()[0].p_facture === false, "l'erreur est notée, sans facture");
journal = []; scenario = scenarioComplet({ 'POST https://places.googleapis.com/v1/places:searchText': () => [400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }] });
r = await lire(await chercher());
ok(/n.est pas valable/.test(r.corps.erreur), 'clé invalide : le message le dit');
// L'annuaire en panne : on cherche avec ce que dit la fiche.
journal = []; scenario = scenarioComplet({ 'GET https://recherche-entreprises.api.gouv.fr/search': () => [500, { message: 'panne' }] });
r = await lire(await chercher());
const q2 = appelsGoogle()[0].corps;
ok(r.corps.etat === 'a_verifier' && q2.textQuery === 'MARTIN ET FILS, 14000 Caen' && !q2.locationBias, "annuaire en panne : recherche avec le nom et la ville de la fiche, résultat à vérifier");

// --- Comparer les noms ------------------------------------------------------------------------------------------
const BOUL = 'Boulangerie et boulangerie-pâtisserie';
ok(!nomsProches('Boulangerie Dupont', ['Boulangerie Martin'], BOUL, 'Caen'), 'deux boulangeries ne se ressemblent pas pour leur métier');
ok(!nomsProches('Garage de Caen', ['Carrosserie de Caen'], '', 'Caen'), 'ni pour leur ville');
ok(nomsProches('Dupont Plomberie', ['JEAN DUPONT'], '', 'Caen'), 'le nom du dirigeant suffit');
ok(nomsProches('La Fournée', ['LA FOURNEE'], BOUL, 'Caen'), 'accents et articles ne comptent pas');
ok(nomsProches('Boulangerie du Centre', ['BOULANGERIE DU CENTRE'], BOUL, 'Caen'), 'un nom fait de mots courants se reconnaît en entier');
ok(!nomsProches('Boulangerie du Centre', ['SARL BOULANGERIE'], BOUL, 'Caen'), 'mais pas sur un seul mot courant');
ok(juger({ displayName: { text: 'X' }, addressComponents: [] }, { noms: ['Y'], codePostal: '14000', commune: 'Caen', lat: null, lon: null, activite: '' }).etat === 'introuvable', 'sans rien en commun : introuvable');

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
process.exit(echecs.length ? 1 : 0);
