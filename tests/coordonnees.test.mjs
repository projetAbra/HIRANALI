// Tests de la fonction « coordonnees » (Google Maps via Outscraper, PagesJaunes via Apify), sans réseau : Deno, la base,
// Outscraper et Apify sont simulés.
// Lancer : node coordonnees.test.mjs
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

const source = readFileSync(new URL('../supabase/functions/coordonnees/index.ts', import.meta.url), 'utf8');
const dossier = mkdtempSync(join(tmpdir(), 'coordonnees-'));
const fichier = join(dossier, 'coordonnees.mjs');
writeFileSync(fichier, source);
const { traiter, juger, nomsProches, telFrancais, premierTel, annonce, urlPagesJaunes, requete: requeteOutscraper } = await import(fichier);

const JWT = 'aaa.bbb.ccc';
const APPORTEUR = '11111111-1111-1111-1111-111111111111';

function requete(corps, { methode = 'POST', jeton = JWT } = {}) {
  const entetes = { 'Content-Type': 'application/json', apikey: 'sb_publishable_test' };
  if (jeton) entetes.Authorization = 'Bearer ' + jeton;
  return new Request('https://projet.supabase.co/functions/v1/coordonnees', {
    method: methode, headers: entetes, body: methode === 'POST' ? JSON.stringify(corps) : undefined,
  });
}

// Trois entreprises du radar : une boulangerie à enseigne, un plombier, un salon introuvable.
const FOURNIL = { siren: '732829320', nom: 'MARTIN ET FILS', enseigne: 'LE FOURNIL DU PORT', adresse: '12 RUE DU PORT 14000 CAEN', code_postal: '14000', ville: 'Caen', lat: 49.1829, lon: -0.3707 };
const PLOMBIER = { siren: '410910830', nom: 'DUPONT PLOMBERIE', enseigne: '', adresse: '3 AVENUE DE PARIS 14000 CAEN', code_postal: '14000', ville: 'Caen', lat: 49.18, lon: -0.36 };
const SALON = { siren: '552100554', nom: 'SALON INCONNU', enseigne: '', adresse: '1 PLACE X 14000 CAEN', code_postal: '14000', ville: 'Caen', lat: 49.19, lon: -0.38 };

function lieu(extra = {}) {
  return { name: 'Le Fournil du Port', full_address: '12 Rue du Port, 14000 Caen', postal_code: '14000', latitude: 49.18291, longitude: -0.37071,
    phone: '+33 2 31 85 40 12', site: 'https://lefournil.fr/', business_status: 'OPERATIONAL', ...extra };
}

function scenarioComplet(extra = {}) {
  return {
    'GET /auth/v1/user': () => [200, { id: APPORTEUR, email: 'a@b.fr' }],
    'POST /rest/v1/rpc/ap_srv_coordonnees_etat': () => [200, { acces: true, utilisees: { outscraper: 40, apify: 7 } }],
    'POST /rest/v1/rpc/ap_srv_coordonnees_preparer': (c) => [200, { lot: 7, nombre: c.p_nombre, utilisees_mois: 40 + c.p_nombre, plafond_mois: c.p_plafond_mois }],
    'POST /rest/v1/rpc/ap_srv_coordonnees_noter': () => [200, null],
    'GET https://api.app.outscraper.com/maps/search-v3': () => [200, { id: 'r1', status: 'Success', data: [
      [lieu()],
      [lieu({ name: 'Dupont Plomberie Chauffage', full_address: '3 Av. de Paris, 14000 Caen', latitude: 49.18001, longitude: -0.36002, phone: '02 31 11 22 33', site: '' })],
      [lieu({ name: 'Coiffure Elegance', full_address: '9 Rue Autre, 14200 Hérouville', postal_code: '14200', latitude: 49.21, longitude: -0.33, phone: '02 31 99 99 99' })],
    ] }],
    ...extra,
  };
}

async function lire(r) { return { statut: r.status, corps: r.status === 204 ? null : await r.json(), entetes: r.headers }; }
const appelsOutscraper = () => journal.filter((j) => j.url.startsWith('https://api.app.outscraper.com/'));
const appelsApify = () => journal.filter((j) => j.url.startsWith('https://api.apify.com/'));
const notes = () => journal.filter((j) => j.url.endsWith('/rpc/ap_srv_coordonnees_noter')).map((j) => j.corps);
const completer = (liste = [FOURNIL, PLOMBIER, SALON], source) => traiter(requete({ action: 'completer', entreprises: liste, ...(source ? { source } : {}) }));

env = {
  SUPABASE_URL: 'https://projet.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_abc' }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_test' }),
};

// --- Accès ----------------------------------------------------------------------
let r = await lire(await traiter(new Request('https://projet.supabase.co/functions/v1/coordonnees', { method: 'OPTIONS' })));
ok(r.statut === 204 && r.entetes.get('access-control-allow-origin') === '*', 'OPTIONS répond aux navigateurs');
r = await lire(await traiter(requete(null, { methode: 'GET' })));
ok(r.statut === 405, 'GET refusé');
journal = []; scenario = scenarioComplet();
r = await lire(await traiter(requete({ action: 'etat' }, { jeton: null })));
ok(r.statut === 401 && journal.length === 0, 'sans connexion : refusé, sans rien appeler');
scenario = scenarioComplet({ 'GET /auth/v1/user': () => [401, { msg: 'bad jwt' }] });
r = await lire(await traiter(requete({ action: 'etat' })));
ok(r.statut === 401, 'jeton refusé par l\'authentification : refusé');

// --- État : sans clé, pas de bouton ; avec la clé, l'accès et le mois ------------------------------------------
journal = []; scenario = scenarioComplet();
r = await lire(await traiter(requete({ action: 'etat' })));
let so = r.corps.sources && r.corps.sources.outscraper, sa = r.corps.sources && r.corps.sources.apify;
ok(r.corps.disponible === false && r.corps.acces === true && so.cle_posee === false && so.plafond_mois === 500 && so.utilisees_mois === 40
  && sa.cle_posee === false && sa.plafond_mois === 300 && sa.utilisees_mois === 7, "sans clé : indisponible, avec les limites par défaut et l'usage du mois par source");
ok(appelsOutscraper().length === 0 && appelsApify().length === 0, "l'état n'appelle jamais les services");
env.OUTSCRAPER_CLE = 'cle-outscraper-test';
env.OUTSCRAPER_PLAFOND_MOIS = '2000';
r = await lire(await traiter(requete({ action: 'etat' })));
so = r.corps.sources.outscraper;
ok(r.corps.disponible === true && so.cle_posee === true && so.plafond_mois === 2000 && so.par_appel === 10 && r.corps.sources.apify.cle_posee === false,
  "avec la clé Outscraper et l'accès : disponible, limite réglable, Apify toujours sans clé");
r = await lire(await traiter(requete({ action: 'nimporte' })));
ok(r.statut === 400, 'action inconnue refusée');

// --- Compléter : une requête par entreprise, une fiche au plus, jugée avant d'être rendue ------------------------
journal = []; scenario = scenarioComplet();
r = await lire(await completer());
const appel = appelsOutscraper()[0];
const params = new URL(appel.url).searchParams;
ok(appel.entetes['X-API-KEY'] === 'cle-outscraper-test', 'la clé part dans l\'en-tête, jamais dans l\'adresse');
ok(!appel.url.includes('cle-outscraper-test'), "la clé n'apparaît pas dans l'adresse");
ok(JSON.stringify(params.getAll('query')) === JSON.stringify(['LE FOURNIL DU PORT, 12 RUE DU PORT 14000 CAEN', 'DUPONT PLOMBERIE, 3 AVENUE DE PARIS 14000 CAEN', 'SALON INCONNU, 1 PLACE X 14000 CAEN']),
  "une requête par entreprise : l'enseigne (sinon le nom) et l'adresse : " + params.getAll('query').join(' | '));
ok(params.get('organizationsPerQueryLimit') === '1' && params.get('language') === 'fr' && params.get('region') === 'FR' && params.get('async') === 'false', 'une fiche au plus par requête, en français, en France');
const [rFournil, rPlombier, rSalon] = r.corps.resultats;
ok(rFournil.etat === 'trouvee' && rFournil.telephone === '02 31 85 40 12' && rFournil.site === 'https://lefournil.fr/', 'la boulangerie : trouvée par son enseigne, numéro au format français');
ok(rPlombier.etat === 'trouvee' && rPlombier.telephone === '02 31 11 22 33' && rPlombier.site === '', 'le plombier : trouvé par son nom, sans site');
ok(rSalon.etat === 'introuvable' && !('telephone' in rSalon), "le salon : une autre entreprise ailleurs, rien n'est rendu");
const prep = journal.find((j) => j.url.endsWith('/rpc/ap_srv_coordonnees_preparer')).corps;
ok(prep.p_user === APPORTEUR && prep.p_source === 'outscraper' && prep.p_nombre === 3 && prep.p_plafond_mois === 2000 && prep.p_plafond_jour === 200, 'sans source dite : Outscraper, avec ses limites');
ok(JSON.stringify(notes()) === JSON.stringify([{ p_lot: 7, p_rendues: 3, p_retenues: 2, p_statut: 'fait' }]), 'la base note ce qui est rendu (facturé) et retenu, rien d\'autre : ' + JSON.stringify(notes()));
ok(r.corps.utilisees_mois === 43 && r.corps.traitees === 3 && r.corps.source === 'outscraper', 'le mois compte les fiches rendues');
ok(appelsApify().length === 0, "Outscraper n'appelle pas Apify");

// Pas plus de dix par appel ; le lot accordé par la base peut être plus petit.
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_coordonnees_preparer': () => [200, { lot: 8, nombre: 1, utilisees_mois: 499, plafond_mois: 500 }] });
const douze = Array.from({ length: 12 }, (_, i) => ({ ...FOURNIL, siren: String(732829320 + i) }));
r = await lire(await completer(douze));
const prep2 = journal.find((j) => j.url.endsWith('/rpc/ap_srv_coordonnees_preparer')).corps;
ok(prep2.p_nombre === 10, 'au plus dix entreprises par appel');
ok(new URL(appelsOutscraper()[0].url).searchParams.getAll('query').length === 1 && r.corps.resultats.length === 1, 'seulement ce que la base accorde part chez Outscraper');

// Les refus de la base : limite du mois, rôle, accès.
journal = []; scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_coordonnees_preparer': () => [200, { refus: 'plafond_mois', plafond_mois: 500, utilisees_mois: 500, reprise: '2027-01-01T00:00:00Z' }] });
r = await lire(await completer());
ok(r.corps.etat === 'plafond_mois' && r.corps.plafond_mois === 500 && appelsOutscraper().length === 0, 'limite du mois : rien ne part chez Outscraper');
scenario = scenarioComplet({ 'POST /rest/v1/rpc/ap_srv_coordonnees_preparer': () => [200, { refus: 'acces' }] });
r = await lire(await completer());
ok(r.statut === 403, 'sans accès : refusé');
journal = []; scenario = scenarioComplet();
r = await lire(await completer([{ siren: '12', nom: '' }]));
ok(r.statut === 400 && journal.filter((j) => j.url.includes('preparer')).length === 0, 'une entreprise sans SIREN ni nom ne coûte rien');

// Outscraper refuse la clé, ou n'a plus de crédit : le lot est noté en erreur, sans rien de facturé.
journal = []; scenario = scenarioComplet({ 'GET https://api.app.outscraper.com/maps/search-v3': () => [401, { error: 'Unauthorized' }] });
r = await lire(await completer());
ok(r.statut === 502 && /OUTSCRAPER_CLE/.test(r.corps.erreur) && notes()[0].p_statut === 'erreur' && notes()[0].p_rendues === 0, 'clé refusée : erreur claire, lot noté sans facturation');
scenario = scenarioComplet({ 'GET https://api.app.outscraper.com/maps/search-v3': () => [402, { error: 'Payment required' }] });
r = await lire(await completer());
ok(r.statut === 502 && /crédit/.test(r.corps.erreur), "plus de crédit : on le dit");

// Une demande trop longue : Outscraper rend un identifiant, la fonction va chercher le résultat.
journal = []; let tours = 0;
scenario = scenarioComplet({
  'GET https://api.app.outscraper.com/maps/search-v3': () => [202, { id: 'lent-1', status: 'Pending' }],
  'GET https://api.app.outscraper.com/requests/lent-1': () => (++tours < 2 ? [200, { id: 'lent-1', status: 'Pending' }] : [200, { id: 'lent-1', status: 'Success', data: [[lieu()]] }]),
});
r = await lire(await completer([FOURNIL]));
ok(r.corps.resultats[0].etat === 'trouvee' && tours === 2, 'une demande en attente est relue jusqu\'au résultat');

// Sans clé : indisponible, rien ne part.
delete env.OUTSCRAPER_CLE;
journal = []; scenario = scenarioComplet();
r = await lire(await completer());
ok(r.corps.etat === 'indisponible' && journal.filter((j) => j.url.includes('preparer')).length === 0, 'sans clé : indisponible, aucun lot');

// --- Apify : un robot PagesJaunes ---------------------------------------------------------------------------------------
// Une annonce PagesJaunes telle que la rend le robot par défaut (automation-lab).
function pj(extra = {}) {
  return { businessName: 'LE FOURNIL DU PORT', phone: '02 31 85 40 12', email: 'contact@lefournil.fr', website: 'lefournil.fr', address: '12 rue du Port 14000 Caen',
    city: 'Caen', postalCode: '14000', category: 'Boulangeries, pâtisseries', ...extra };
}
function scenarioApify(parTerme, extra = {}) {
  return scenarioComplet({
    'POST https://api.apify.com/v2/actors/': (c) => (parTerme[c.searchTerms] || (() => [201, []]))(c),
    ...extra,
  });
}
const PJ_DEFAUT = {
  'LE FOURNIL DU PORT': () => [201, [pj(), pj({ businessName: 'Boulangerie Lebrun', phone: '02 31 00 00 01', email: '', postalCode: '14000' })]],
  'DUPONT PLOMBERIE': () => [201, [pj({ businessName: 'Plomberie Durand', phone: '02 31 44 55 66', email: '', website: '', address: '8 rue X 14000 Caen' })]],
  'SALON INCONNU': () => [201, []],
};

journal = []; scenario = scenarioApify(PJ_DEFAUT);
r = await lire(await completer(undefined, 'apify'));
ok(r.corps.etat === 'indisponible' && r.corps.source === 'apify' && journal.filter((j) => j.url.includes('preparer')).length === 0, 'sans jeton Apify : indisponible, aucun lot');
env.APIFY_JETON = 'apify_api_test';
r = await lire(await traiter(requete({ action: 'etat' })));
sa = r.corps.sources.apify;
ok(sa.cle_posee === true && sa.acteur === 'automation-lab~pagesjaunes-france-business-scraper' && sa.plafond_mois === 300 && sa.plafond_jour === 100 && sa.par_appel === 5,
  "avec le jeton : Apify branché, robot par défaut, limites par défaut (dans le crédit offert)");

journal = []; scenario = scenarioApify(PJ_DEFAUT);
r = await lire(await completer(undefined, 'apify'));
const courses = appelsApify();
ok(courses.length === 3 && appelsOutscraper().length === 0, 'une course par entreprise, rien chez Outscraper');
const u0 = new URL(courses[0].url);
ok(u0.pathname === '/v2/actors/automation-lab~pagesjaunes-france-business-scraper/run-sync-get-dataset-items' && courses[0].methode === 'POST', 'le robot est appelé en synchrone : ' + u0.pathname);
ok(courses[0].entetes.Authorization === 'Bearer apify_api_test' && !courses.some((c) => c.url.includes('apify_api_test')), "le jeton part dans l'en-tête, jamais dans l'adresse");
ok(u0.searchParams.get('maxItems') === '3' && u0.searchParams.get('maxTotalChargeUsd') === '0.05' && u0.searchParams.get('timeout') === '90', 'chaque course est bornée : trois annonces, 5 centimes, 90 secondes');
ok(JSON.stringify(courses.map((c) => c.corps)) === JSON.stringify([
  { searchTerms: 'LE FOURNIL DU PORT', location: '14000', maxResults: 3, proxyCountry: 'FR' },
  { searchTerms: 'DUPONT PLOMBERIE', location: '14000', maxResults: 3, proxyCountry: 'FR' },
  { searchTerms: 'SALON INCONNU', location: '14000', maxResults: 3, proxyCountry: 'FR' }]), "l'enseigne (sinon le nom) et le code postal : " + JSON.stringify(courses.map((c) => c.corps)));
const [aFournil, aPlombier, aSalon] = r.corps.resultats;
ok(aFournil.etat === 'trouvee' && aFournil.telephone === '02 31 85 40 12' && aFournil.mail === 'contact@lefournil.fr' && aFournil.site === 'https://lefournil.fr', 'la boulangerie : son annonce, avec mail et site');
ok(aPlombier.etat === 'introuvable' && !('telephone' in aPlombier), "le plombier : une autre plomberie du même code postal n'est pas retenue");
ok(aSalon.etat === 'sans_resultat', 'le salon : aucune annonce');
const prepA = journal.find((j) => j.url.endsWith('/rpc/ap_srv_coordonnees_preparer')).corps;
ok(prepA.p_source === 'apify' && prepA.p_plafond_mois === 300 && prepA.p_plafond_jour === 100, 'la base prépare un lot Apify avec ses limites');
ok(JSON.stringify(notes()) === JSON.stringify([{ p_lot: 7, p_rendues: 3, p_retenues: 1, p_statut: 'fait' }]), 'la base note les annonces rendues et ce qui est retenu : ' + JSON.stringify(notes()));
ok(r.corps.source === 'apify' && r.corps.utilisees_mois === 43, 'le mois Apify compte les entreprises cherchées');

// Au plus cinq par appel ; une course qui n'aboutit pas ne compte que pour son entreprise.
journal = []; scenario = scenarioApify(PJ_DEFAUT);
r = await lire(await completer(Array.from({ length: 8 }, (_, i) => ({ ...FOURNIL, siren: String(732829320 + i) })), 'apify'));
ok(journal.find((j) => j.url.endsWith('/rpc/ap_srv_coordonnees_preparer')).corps.p_nombre === 5 && appelsApify().length === 5, 'au plus cinq entreprises par appel');
journal = []; scenario = scenarioApify({ ...PJ_DEFAUT, 'DUPONT PLOMBERIE': () => [408, { error: { type: 'run-timeout-exceeded' } }] });
r = await lire(await completer(undefined, 'apify'));
ok(r.statut === 200 && r.corps.resultats[0].etat === 'trouvee' && r.corps.resultats[1].etat === 'sans_resultat' && notes()[0].p_statut === 'fait', 'une course trop longue : les autres comptent');

// Les refus d'Apify : jeton, crédit, robot introuvable, tout en échec.
for (const [statut, motif, libelle] of [[401, /APIFY_JETON/, 'jeton refusé'], [402, /crédit/, 'plus de crédit'], [404, /APIFY_ACTEUR/, 'robot introuvable'], [400, /Apify ne répond pas/, 'toutes les courses en échec']]) {
  journal = []; scenario = scenarioComplet({ 'POST https://api.apify.com/v2/actors/': () => [statut, { error: { type: 'x' } }] });
  r = await lire(await completer(undefined, 'apify'));
  ok(r.statut === 502 && motif.test(r.corps.erreur) && notes()[0].p_statut === 'erreur' && notes()[0].p_rendues === 0, libelle + ' : erreur claire, lot noté en erreur');
}

// Un autre robot : celui d'abotapi, une seule course par lot, une adresse PagesJaunes par entreprise.
env.APIFY_ACTEUR = 'abotapi/pagesjaunes-fr-scraper';
journal = []; scenario = scenarioComplet({ 'POST https://api.apify.com/v2/actors/': () => [201, [
  { name: 'Le Fournil du Port', phone: '+33 2 31 85 40 12', address: '12 Rue du Port, 14000 Caen', latitude: 49.18292, longitude: -0.37069 },
  { name: 'Dupont Plomberie', phone: ['06 12 34 56 78'], address: '3 Av. de Paris, 14000 Caen' }] ] });
r = await lire(await completer(undefined, 'apify'));
ok(appelsApify().length === 1 && new URL(appelsApify()[0].url).pathname === '/v2/actors/abotapi~pagesjaunes-fr-scraper/run-sync-get-dataset-items', 'une seule course, robot écrit avec une barre ou un tilde');
const corpsAbot = appelsApify()[0].corps;
ok(corpsAbot.mode === 'url' && corpsAbot.urls.length === 3 && corpsAbot.scrapeDetails === false && corpsAbot.urls[0].url === urlPagesJaunes({ noms: ['LE FOURNIL DU PORT'], code_postal: '14000' }),
  'une adresse de recherche PagesJaunes par entreprise : ' + JSON.stringify(corpsAbot.urls[0]));
ok(r.corps.resultats[0].telephone === '02 31 85 40 12' && r.corps.resultats[1].telephone === '06 12 34 56 78' && r.corps.resultats[2].etat === 'introuvable', 'chaque entreprise retrouve son annonce parmi celles du lot');
ok(notes()[0].p_rendues === 2 && notes()[0].p_retenues === 2, 'les annonces rendues sont comptées une fois');
delete env.APIFY_ACTEUR;

ok(annonce({ businessName: 'X', fullAddress: { street: '1 rue Y', postalCode: '50100', locality: 'Cherbourg' }, phones: ['02 33 00 00 00'] }).postal_code === '50100', "une adresse en morceaux donne son code postal");
ok(premierTel('02 31 85 40 12, 06 12 34 56 78') === '02 31 85 40 12' && premierTel(['abc', '+33612345678']) === '06 12 34 56 78' && premierTel('') === '', 'le premier numéro valable d\'une liste');

// --- Juger une fiche ----------------------------------------------------------------------------------------------
const ref = { noms: ['LE FOURNIL DU PORT', 'MARTIN ET FILS'], code_postal: '14000', ville: 'Caen', lat: 49.1829, lon: -0.3707 };
ok(juger(lieu(), ref) === 'trouvee', 'même enseigne, même code postal : trouvée');
ok(juger(lieu({ name: 'Boulangerie Dupont', latitude: 49.18295, longitude: -0.37075 }), ref) === 'a_verifier', 'autre nom au même endroit : à vérifier');
ok(juger(lieu({ name: 'Le Fournil du Port', postal_code: '50100', full_address: 'Cherbourg', latitude: 49.63, longitude: -1.62 }), ref) === 'introuvable', 'même nom dans une autre ville : introuvable');
ok(juger(lieu({ business_status: 'CLOSED_PERMANENTLY' }), ref) === 'introuvable', 'fermée définitivement : introuvable');
ok(juger(null, ref) === 'introuvable', 'aucune fiche : introuvable');
ok(!nomsProches('Boulangerie Dupont', ['Boulangerie Martin'], 'Caen'), 'deux boulangeries ne se ressemblent pas pour leur métier');
ok(nomsProches('Fournil du Port', ['LE FOURNIL DU PORT'], 'Caen'), 'accents et articles ne comptent pas');
ok(telFrancais('+33 (0)2 31 85 40 12') === '02 31 85 40 12' && telFrancais('0033231854012') === '02 31 85 40 12' && telFrancais('12 34') === '', 'les numéros sont mis au format français, les autres écartés');
ok(requeteOutscraper({ noms: [], adresse: '', code_postal: '14000', ville: 'Caen' }) === '14000 Caen', 'sans adresse : le code postal et la ville');

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
process.exit(echecs.length ? 1 : 0);
