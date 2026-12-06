// Tests de l'horodatage qualifié des leads.
// 1. Le protocole (RFC 3161) contre une vraie autorité d'horodatage locale, montée avec openssl : requête,
//    réponse, vérification de la signature (RSA et ECDSA), refus, falsifications, déclaration « qualifié ».
// 2. La base (PGlite) : relevé figé au dépôt, file d'attente, reprises, droits de lecture, preuve téléchargée,
//    et cette preuve vérifiée par openssl, comme le ferait un expert.
// Lancer : cd tests && node horodatage.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let reussis = 0;
const echecs = [];
function ok(cond, libelle) { if (cond) { reussis++; return; } echecs.push(libelle); console.log('ÉCHEC  ' + libelle); }
async function attendErreur(promesse, motif, libelle) {
  try { await promesse; ok(false, libelle + ' (aucune erreur levée)'); }
  catch (e) { const t = String(e && (e.message || e)), c = String(e && e.code || ''); ok(motif.test(t) || motif.test(c), libelle + ' [' + c + ' ' + t + ']'); }
}

const dossier = mkdtempSync(join(tmpdir(), 'horodatage-'));
writeFileSync(join(dossier, 'horodatage.mjs'), readFileSync(new URL('../supabase/functions/horodatage/index.ts', import.meta.url), 'utf8'));
const H = await import(join(dossier, 'horodatage.mjs'));
const sha256 = (x) => new Uint8Array(createHash('sha256').update(x).digest());
const ossl = (...args) => execFileSync('openssl', args, { cwd: dossier, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

// --- Une autorité d'horodatage locale : une racine, deux unités (RSA, ECDSA) ------------------------
writeFileSync(join(dossier, 'ext.cnf'), 'keyUsage = critical,digitalSignature\nextendedKeyUsage = critical,timeStamping\nsubjectKeyIdentifier = hash\n');
writeFileSync(join(dossier, 'ts.cnf'), `[ tsa ]
default_tsa = unite
[ unite ]
dir = .
serial = ./serie
crypto_device = builtin
signer_digest = sha256
default_policy = 1.2.3.4.1
digests = sha256, sha384, sha512
accuracy = secs:1
ordering = no
tsa_name = no
ess_cert_id_chain = no
ess_cert_id_alg = sha256
`);
writeFileSync(join(dossier, 'serie'), '01\n');
ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-subj', '/CN=Racine essai/O=Essais Hiranali', '-days', '3650');
for (const [nom, cle] of [['rsa', ['-newkey', 'rsa:2048']], ['ec', ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256']]]) {
  ossl('req', ...cle, '-nodes', '-keyout', nom + '.key', '-out', nom + '.csr', '-subj', `/CN=Unite ${nom.toUpperCase()} essai/O=Essais Hiranali`);
  ossl('x509', '-req', '-in', nom + '.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', nom + '.crt', '-days', '3650', '-extfile', 'ext.cnf');
}
function autorite(nom, triche) {
  return async (adresse, init) => {
    writeFileSync(join(dossier, 'req.tsq'), init.body);
    ossl('ts', '-reply', '-config', 'ts.cnf', '-queryfile', 'req.tsq', '-inkey', nom + '.key', '-signer', nom + '.crt', '-out', 'rep.tsr');
    let brut = new Uint8Array(readFileSync(join(dossier, 'rep.tsr')));
    if (triche) brut = triche(brut);
    return { ok: true, status: 200, arrayBuffer: async () => brut.buffer.slice(brut.byteOffset, brut.byteOffset + brut.byteLength) };
  };
}
const config = { adresses: ['https://autorite.essai/tsa'], auth: null };

// --- 1. La requête est un TimeStampReq que openssl comprend ----------------------------------------
const releve = '{"id": "essai", "lead": 1}';
const empreinte = sha256(releve);
const req = H.requete(empreinte, new Uint8Array([0x9f, 1, 2, 3, 4, 5, 6, 7]));
writeFileSync(join(dossier, 'req.tsq'), req);
const texteReq = ossl('ts', '-query', '-in', 'req.tsq', '-text');
const hexReq = texteReq.split('\n').filter((l) => /^\s+[0-9a-f]{4} - /.test(l)).map((l) => l.slice(l.indexOf(' - ') + 3, l.indexOf(' - ') + 50).replace(/[ -]/g, '')).join('');
ok(/Hash Algorithm: sha256/.test(texteReq) && hexReq === H.hex(empreinte), 'la requête porte l\'empreinte SHA-256');
ok(/Certificate required: yes/.test(texteReq) && /Nonce: 0x9F01020304050607/i.test(texteReq) && H.hex(req).includes('02090' + '09f01020304050607'), 'la requête demande le certificat et porte un nonce positif (octet nul en tête)');
ok((() => { try { H.requete(new Uint8Array(20), new Uint8Array(8)); return false; } catch (_) { return true; } })(), 'une empreinte qui n\'est pas SHA-256 est refusée');

// --- 2. Le jeton : lu, vérifié, en RSA comme en ECDSA ----------------------------------------------
for (const nom of ['rsa', 'ec']) {
  const avant = Date.now();
  const { jeton, infos } = await H.horodater(empreinte, config, autorite(nom));
  ok(infos.autorite === `Unite ${nom.toUpperCase()} essai (Essais Hiranali)`, `${nom} : l'autorité est lue dans le certificat signataire`);
  ok(Math.abs(Date.parse(infos.heure) - avant) < 5000, `${nom} : l'heure du jeton est celle de l'autorité`);
  ok(H.hex(infos.empreinte) === H.hex(empreinte) && infos.politique === '1.2.3.4.1' && infos.numeroSerie, `${nom} : empreinte, politique et numéro de série lus`);
  ok(infos.qualifie === false, `${nom} : un jeton sans déclaration eIDAS n'est pas dit qualifié`);
  writeFileSync(join(dossier, 'donnees.txt'), releve);
  writeFileSync(join(dossier, 'jeton.tsr'), jeton);
  ok(/Verification: OK/.test(ossl('ts', '-verify', '-data', 'donnees.txt', '-in', 'jeton.tsr', '-token_in', '-CAfile', 'ca.crt')), `${nom} : openssl vérifie le jeton rangé, sur le relevé`);
}

// --- 3. Ce qui doit échouer ----------------------------------------------------------------------
await attendErreur(H.horodater(empreinte, config, autorite('rsa', (o) => { const c = o.slice(); c[c.length - 9] ^= 0xff; return c; })), /signature du jeton est fausse|illisible/, 'une signature abîmée est rejetée');
await attendErreur(H.horodater(sha256('autre chose'), config, async (a, init) => autorite('rsa')(a, { ...init, body: H.requete(empreinte, new Uint8Array(8).fill(1)) })), /empreinte demandée|nonce/, 'un jeton pour une autre empreinte est rejeté');
await attendErreur(H.horodater(empreinte, config, async (a, init) => autorite('rsa')(a, { ...init, body: H.requete(empreinte, new Uint8Array(8).fill(3)) })), /nonce/, 'un jeton qui ne répond pas à notre nonce est rejeté');
const refus = H.der(0x30, H.der(0x30, H.der(0x02, new Uint8Array([2])), H.der(0x30, H.der(0x0c, new TextEncoder().encode('algorithme non accepté')))));
await attendErreur(H.horodater(empreinte, config, async () => ({ ok: true, status: 200, arrayBuffer: async () => refus.buffer })), /refusé la demande \(statut 2, algorithme non accepté\)/, 'un refus de l\'autorité est rapporté avec son motif');
await attendErreur(H.horodater(empreinte, config, async () => ({ ok: false, status: 401, arrayBuffer: async () => new ArrayBuffer(0) })), /répond 401/, 'une authentification refusée est rapportée');
let essais = 0;
const deux = { adresses: ['https://premiere.essai', 'http://seconde.essai'], auth: 'Basic eDp5' };
const r2 = await H.horodater(empreinte, deux, async (a, init) => { essais++; if (a.startsWith('https://premiere')) throw new Error('TLS'); ok(init.headers.Authorization === 'Basic eDp5', 'l\'authentification HTTP Basic est envoyée'); return autorite('rsa')(a, init); });
ok(essais === 2 && r2.adresse === 'http://seconde.essai', 'si la première adresse échoue, la seconde est essayée');
ok(H.configuration({}).adresses[0] === 'https://timestamp.sectigo.com/qualified' && H.configuration({}).auth === null, 'sans réglage : le service qualifié de Sectigo, sans compte');
ok(H.configuration({ HORODATAGE_URL: 'https://timestamp.dhimyotis.com/api/v1/', HORODATAGE_IDENTIFIANT: 'moi', HORODATAGE_SECRET: 's3cret' }).auth === 'Basic ' + btoa('moi:s3cret'), 'un prestataire sous contrat se règle par trois secrets');
ok(H.configuration({}).intervalle === 15 && H.configuration({ HORODATAGE_URL: 'https://tsa.essai' }).intervalle === 1 && H.configuration({ HORODATAGE_INTERVALLE: '0' }).intervalle === 0 && H.configuration({ HORODATAGE_INTERVALLE: 'n' }).intervalle === 15, "la cadence : 15 secondes chez Sectigo, réglable par un secret");

// --- 4. La déclaration « horodatage qualifié » (ETSI EN 319 422, esi4-qtstStatement-1) ---------------
const oidDer = (o) => { const p = o.split('.').map(Number); const b = [p[0] * 40 + p[1]]; for (const n of p.slice(2)) { const t = [n & 0x7f]; let x = Math.floor(n / 128); while (x > 0) { t.unshift((x & 0x7f) | 0x80); x = Math.floor(x / 128); } b.push(...t); } return H.der(0x06, new Uint8Array(b)); };
function tstInfo(avecDeclaration) {
  const ext = H.der(0x30, oidDer('1.3.6.1.5.5.7.1.3'), H.der(0x04, H.der(0x30, H.der(0x30, oidDer(avecDeclaration ? '0.4.0.19422.1.1' : '0.4.0.1862.1.1')))));
  return H.der(0x30, H.der(0x02, new Uint8Array([1])), oidDer('1.2.3.4.1'), H.der(0x30, H.der(0x30, oidDer('2.16.840.1.101.3.4.2.1'), new Uint8Array([5, 0])), H.der(0x04, empreinte)),
    H.der(0x02, new Uint8Array([0x1c, 0x2d])), H.der(0x18, new TextEncoder().encode('20261208100003.25Z')), H.der(0x02, new Uint8Array([7])), H.der(0xa1, ext));
}
const q = H.lireTstInfo(tstInfo(true)), nq = H.lireTstInfo(tstInfo(false));
ok(q.qualifie === true && nq.qualifie === false, 'seul un jeton qui porte la déclaration eIDAS est dit qualifié');
ok(q.heure === '2026-12-08T10:00:03.250Z' && q.numeroSerie === '1c2d' && q.nonce === '07', 'heure (avec fraction), numéro de série et nonce lus');

// --- 5. La base ------------------------------------------------------------------------------------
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
const lireSql = (f) => readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8');
for (const f of ['0001_base', '0003_progression', '0004_droits', '0005_suppressions', '0006_doublons_carnet', '0007_rappel_engagement', '0008_vitrine', '0009_notifications', '0013_candidatures', '0014_candidatures_droits']) await db.exec(lireSql(f));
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

await db.query(`update app.reglages set valeur = '["admin@societe.fr"]'::jsonb where cle = 'admins_amorce'`);
const admin = await creerCompte('admin@societe.fr');
const c1 = await en(admin, 'ap_admin_client_enregistrer', JSON.stringify({ nom: 'Client Un', secteur: 'Télécoms' }));
const m1 = await en(admin, 'ap_admin_mission_enregistrer', JSON.stringify({ client_id: c1.id, titre: 'Mission Un', anteriorite_mois: 12 }));
const a1 = await inviter('a1@exemple.fr', { role: 'apporteur', nom: 'Alice Martin' });
const a2 = await inviter('a2@exemple.fr', { role: 'apporteur', nom: 'Bruno Petit' });
const u1 = await inviter('achat@client-un.fr', { role: 'client', nom: 'Claire Client', client_id: c1.id });
for (const a of [a1, a2]) await en(a, 'ap_accepter_charte');
const lead = (x = {}) => JSON.stringify({ mission_id: m1.id, type: 'rappel', creneaux: 'mardi matin', societe: 'Boulangerie Dupont', siren: '552100554', contact: 'Jean Dupont', telephone: '06 12 34 56 78', ville: 'Caen', accord_prospect: true, ...x });

// Un lead déposé avant la migration : il recevra son relevé avec elle.
const ancien = await en(a1, 'ap_deposer', lead({ societe: 'Garage Ancien', siren: '', telephone: '02 31 00 00 01' }));
await db.exec(lireSql('0015_horodatage'));
await db.exec(lireSql('0015_horodatage'));
const nbH = async () => Number((await db.query('select count(*) as n from app.horodatages')).rows[0].n);
ok(await nbH() === 1, 'la migration (posée deux fois) donne un relevé aux leads déjà transmis, une seule fois');

const d1 = await en(a1, 'ap_deposer', lead());
const h1 = (await db.query('select * from app.horodatages where depot_id = $1', [d1.id])).rows[0];
ok(h1 && h1.statut === 'a_faire', 'au dépôt, le relevé est figé et attend son jeton');
const rel = JSON.parse(h1.donnees);
ok(rel.lead === Number(d1.numero) && rel.registre === 'Hiranali' && rel.entreprise.siren === '552100554' && rel.contact.telephone === '06 12 34 56 78' && rel.apporteur === a1 && rel.mission.client === 'Client Un', 'le relevé porte numéro, entreprise, contact, mission et apporteur');
ok(!h1.donnees.includes('Alice'), "le relevé ne donne pas le nom de l'apporteur : le client le lit");
ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(rel.depose_le) && Math.abs(Date.parse(rel.depose_le) - Date.parse(d1.depose_le)) < 1, 'la date du dépôt est écrite en UTC, à la microseconde');
ok(H.hex(new Uint8Array(h1.empreinte)) === H.hex(sha256(h1.donnees)), "l'empreinte est le SHA-256 du relevé, au caractère près");

await attendErreur(en(a1, 'ap_srv_horodatage_prendre', 5), /permission denied/, "un apporteur n'appelle pas la file du serveur");
await attendErreur(anon('ap_srv_horodatage_enregistrer', '{}'), /permission denied/, "un visiteur n'écrit pas de jeton");
await attendErreur(sous('authenticated', a1, () => db.query('select * from app.horodatages')), /permission denied/, 'personne ne lit la table directement');

const lot = await srv('ap_srv_horodatage_prendre', 10);
ok(lot.length === 2 && lot[1].depot_id === d1.id && lot[1].empreinte === H.hex(sha256(h1.donnees)) && lot[1].essais === 1, 'le serveur prend les deux leads en attente, les plus anciens en premier');
ok((await srv('ap_srv_horodatage_prendre', 10)).length === 0, 'un lead pris ne se reprend pas tout de suite');
ok((await en(a1, 'ap_horodatage', d1.id)).statut === 'en_cours', "l'apporteur voit la demande en cours");

// Le jeton d'une vraie autorité (locale), pour l'empreinte du relevé.
const { jeton, infos } = await H.horodater(dehex(lot[1].empreinte), config, autorite('ec'));
function dehex(t) { return H.dehex(t); }
const fait = await srv('ap_srv_horodatage_enregistrer', JSON.stringify({ depot_id: d1.id, jeton: H.b64(jeton), heure: infos.heure, autorite: infos.autorite, qualifie: infos.qualifie, numero_serie: infos.numeroSerie, politique: infos.politique }));
ok(fait.statut === 'fait', 'le jeton est rangé');
ok((await srv('ap_srv_horodatage_enregistrer', JSON.stringify({ depot_id: d1.id, erreur: 'tard' }))).statut === 'fait', 'un lead horodaté le reste : une erreur tardive ne l\'efface pas');
await srv('ap_srv_horodatage_enregistrer', JSON.stringify({ depot_id: ancien.id, erreur: "L'autorité répond 503." }));
const hAncien = (await db.query('select statut, erreur, prochain_essai > now() + interval \'50 seconds\' as plus_tard from app.horodatages where depot_id = $1', [ancien.id])).rows[0];
ok(hAncien.statut === 'echec' && /503/.test(hAncien.erreur) && hAncien.plus_tard, "un échec est noté, et le lead attend une minute avant l'essai suivant");
ok((await srv('ap_srv_horodatage_prendre', 10)).length === 0, "pas de nouvel essai avant l'heure");
await db.query(`update app.horodatages set prochain_essai = now() - interval '1 second' where depot_id = $1`, [ancien.id]);
const repris = await srv('ap_srv_horodatage_prendre', 10);
ok(repris.length === 1 && repris[0].essais === 2, "à l'heure dite, il est repris (deuxième essai)");
await db.query(`update app.horodatages set pris_le = now() - interval '6 minutes' where depot_id = $1`, [ancien.id]);
ok((await srv('ap_srv_horodatage_prendre', 10)).length === 1, 'un lead pris sans réponse depuis cinq minutes est repris');

// --- 6. Qui voit la preuve -----------------------------------------------------------------------
const vu = await en(a1, 'ap_horodatage', d1.id);
ok(vu.statut === 'fait' && vu.autorite === 'Unite EC essai (Essais Hiranali)' && vu.qualifie === false && vu.heure, "l'apporteur voit l'heure et l'autorité du jeton");
ok((await en(u1, 'ap_horodatage', d1.id)).statut === 'fait' && (await en(admin, 'ap_horodatage', d1.id)).statut === 'fait', 'le client et la société la voient aussi');
await attendErreur(en(a2, 'ap_horodatage', d1.id), /introuvable/, "un autre apporteur ne la voit pas");
const mesLeads = await en(a1, 'ap_mes_depots');
ok(mesLeads.find((d) => d.id === d1.id).horodatage.statut === 'fait' && (await en(u1, 'ap_client_depots')).find((d) => d.id === d1.id).horodatage.qualifie === false && (await en(admin, 'ap_admin_depots')).find((d) => d.id === d1.id).horodatage.autorite, 'les trois listes de leads donnent l\'état de la preuve');
const dbl = await en(a2, 'ap_deposer', lead({ contact: 'Jean D.' }));
ok(dbl.statut === 'doublon', 'un second dépôt de la même entreprise est un doublon');
await attendErreur(en(u1, 'ap_preuve', dbl.id), /introuvable/, "le client ne voit pas la preuve d'un doublon, qu'il ne voit pas");
ok((await en(a2, 'ap_horodatage', dbl.id)).statut === 'a_faire', "le doublon a quand même son relevé : l'apporteur peut prouver la date de son dépôt");

// --- 7. La preuve téléchargée se vérifie avec openssl --------------------------------------------
const preuve = await en(a1, 'ap_preuve', d1.id);
ok(preuve.donnees === h1.donnees && preuve.empreinte === H.hex(sha256(h1.donnees)) && !/\s/.test(preuve.jeton), 'la preuve rend le relevé exact, son empreinte et le jeton en base64 sur une ligne');
writeFileSync(join(dossier, 'releve.json'), preuve.donnees);
writeFileSync(join(dossier, 'preuve.tsr'), Buffer.from(preuve.jeton, 'base64'));
ok(/Verification: OK/.test(ossl('ts', '-verify', '-data', 'releve.json', '-in', 'preuve.tsr', '-token_in', '-CAfile', 'ca.crt')), 'openssl vérifie la preuve téléchargée : relevé, jeton et autorité concordent');
writeFileSync(join(dossier, 'releve-modifie.json'), preuve.donnees.replace('Boulangerie Dupont', 'Boulangerie Durand'));
let refuse = false;
try { ossl('ts', '-verify', '-data', 'releve-modifie.json', '-in', 'preuve.tsr', '-token_in', '-CAfile', 'ca.crt'); } catch (_) { refuse = true; }
ok(refuse, "un relevé modifié d'une lettre ne passe plus la vérification");
await attendErreur(en(a1, 'ap_preuve', '00000000-0000-4000-8000-000000000999'), /introuvable/, 'un lead inconnu est signalé');

// --- 8. La vitrine ne parle d'horodatage qualifié que si le dernier jeton l'est -------------------
ok(await anon('ap_horodatage_actif') === false, "jeton non qualifié : la vitrine n'en parle pas");
await db.query(`update app.horodatages set qualifie = true where depot_id = $1`, [d1.id]);
ok(await anon('ap_horodatage_actif') === true, 'jeton qualifié : la vitrine peut le dire');

// --- 9. Un passage de la fonction : la cadence de l'autorité, toutes exécutions confondues ----------------
// La base et l'autorité sont branchées sur le « fetch » de la fonction ; l'horloge est simulée, et le temps qui
// passe est reporté sur la cadence gardée en base.
const sirens = ['732829320', '552081317', '542107651', '775670417', '403335904'];
for (let i = 0; i < 5; i++) await en(a1, 'ap_deposer', lead({ societe: 'Lot ' + i, siren: sirens[i], telephone: '06 70 00 00 0' + i }));
const enAttente = async () => Number((await db.query("select count(*) as n from app.horodatages where statut <> 'fait'")).rows[0].n);
// Le lead resté « en cours » plus haut est abandonné depuis plus de cinq minutes : il sera repris.
await db.query("update app.horodatages set pris_le = now() - interval '6 minutes' where statut = 'en_cours'");
const avantPassage = await enAttente();
ok(avantPassage >= 5, 'des leads attendent leur jeton (' + avantPassage + ')');
const envBase = { SUPABASE_URL: 'https://base.essai', SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_essai' }) };
const versAutorite = [], quand = [];
let horloge = 0;
function branchement(tsa) {
  return async (adresse, init) => {
    const m = /\/rest\/v1\/rpc\/(\w+)$/.exec(adresse);
    if (!m) { versAutorite.push(adresse); quand.push(horloge); return tsa(adresse, init); }
    ok(init.headers.apikey === 'sb_secret_essai' && !init.headers.Authorization, 'la fonction parle à la base avec la clé secrète, sans en-tête Bearer');
    const corps = JSON.parse(init.body);
    const args = m[1] === 'ap_srv_horodatage_prendre' ? [corps.p_limite, corps.p_intervalle] : [JSON.stringify(corps.p)];
    const res = await srv(m[1], ...args);
    horloge += 700; // une base lente à répondre (connexion à froid) ne doit pas faire perdre la cadence
    return { ok: true, status: 200, text: async () => JSON.stringify(res) };
  };
}
const options = {
  maintenant: () => horloge,
  dormir: async (ms) => { horloge += ms; await db.query("update app.horodatage_cadence set dernier = dernier - make_interval(secs => $1)", [ms / 1000]); }
};
const passage = await H.traiterLot(envBase, branchement(autorite('rsa')), options);
// La base met 0,7 seconde à répondre (connexion à froid) : la cadence tient quand même, sans perdre de tour.
ok(passage.pris === 3 && passage.faits === 3 && passage.echecs === 0, 'en 50 secondes, trois leads horodatés un par un, base lente comprise (' + JSON.stringify(passage) + ')');
const ecarts = quand.slice(1).map((t, i) => t - quand[i]);
ok(quand.length === 3 && ecarts.every((ms) => ms >= 15000), 'quinze secondes au moins entre deux demandes à l\'autorité, comme Sectigo le demande (' + ecarts.join(', ') + ' ms)');
ok(versAutorite.every((a) => a === 'https://timestamp.sectigo.com/qualified'), "sans réglage, les demandes partent au service qualifié de Sectigo");
ok(await enAttente() === avantPassage - 3, 'les trois leads ont leur jeton');
const concurrent = await H.traiterLot(envBase, branchement(autorite('rsa')), { maintenant: () => 0, dormir: async () => {} });
ok(concurrent.pris === 0 && versAutorite.length === 3, "une seconde exécution au même moment n'envoie rien : la cadence vaut pour toutes");
await db.query("update app.horodatage_cadence set dernier = now() - interval '16 seconds'");
const unSeul = await H.traiterLot(envBase, branchement(autorite('ec')), { budget: 0, maintenant: () => 0, dormir: async () => { throw new Error('pas de sommeil'); } });
ok(unSeul.pris === 1 && unSeul.faits === 1, "l'intervalle écoulé, la suivante repart, un lead à la fois");
const dejaFaits = versAutorite.length;
const sousContrat = await H.traiterLot({ ...envBase, HORODATAGE_URL: 'https://tsa.essai/contrat', HORODATAGE_INTERVALLE: '0' }, branchement(autorite('rsa')), { dormir: async () => { throw new Error('pas de sommeil'); } });
ok(sousContrat.pris === avantPassage - dejaFaits && await enAttente() === 0 && versAutorite.slice(dejaFaits).every((a) => a === 'https://tsa.essai/contrat'), 'sous contrat et sans cadence, tout le reste part d\'un coup chez le prestataire');
const enPanne = await H.traiterLot({ ...envBase, HORODATAGE_INTERVALLE: '0' }, branchement(async () => { throw new Error('réseau'); }), { dormir: async () => {} });
ok(enPanne.pris === 0, 'plus rien à faire : la fonction ne contacte personne');
ok((await H.traiterLot({}, async () => { throw new Error('jamais'); })).erreur === 'Fonction mal configurée.', 'sans adresse ni clé de la base, la fonction le dit');

// La réponse à l'appli part tout de suite : le passage continue en arrière-plan.
let enFond = null;
globalThis.EdgeRuntime = { waitUntil: (p) => { enFond = p; } };
const rep202 = await H.traiter(new Request('https://projet.essai/functions/v1/horodatage', { method: 'POST', body: JSON.stringify({ action: 'traiter' }) }));
ok(rep202.status === 202 && (await rep202.json()).lance === true && enFond && (await enFond).erreur === 'Fonction mal configurée.', "l'appli reçoit 202 sans attendre ; le passage tourne en arrière-plan");
delete globalThis.EdgeRuntime;
ok((await H.traiter(new Request('https://projet.essai/f', { method: 'POST', body: JSON.stringify({ action: 'tout' }) }))).status === 400, 'une action inconnue est refusée');
ok((await H.traiter(new Request('https://projet.essai/f', { method: 'GET' }))).status === 405, 'seul POST est accepté');

console.log(`\n${reussis} vérifications réussies, ${echecs.length} en échec.`);
if (echecs.length) process.exit(1);
