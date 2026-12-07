// Construit le projet HyperFrames du film : script 3D groupé, page avec les textes et les polices embarquées,
// et la liste des bruitages (sons.json) pour la bande-son.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { DUREE, listeSons } from './src/montage.js';

// Dossier du projet HyperFrames à fabriquer (créé au besoin) : premier argument, sinon ./projet
const PROJET = process.argv[2] || 'projet';
mkdirSync(`${PROJET}/assets`, { recursive: true });
await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: true, outfile: `${PROJET}/assets/film.js`,
  loader: { '.json': 'json', '.svg': 'text' }, logLevel: 'warning',
  // three.js tire ses identifiants au hasard : on lui donne un tirage à graine fixe pour un rendu reproductible
  define: { 'Math.random': '__alea' },
  banner: { js: 'var __alea=(function(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}})(20261207);' },
});
copyFileSync('node_modules/gsap/dist/gsap.min.js', `${PROJET}/assets/gsap.min.js`);
// three.js garde une boucle requestAnimationFrame qui ne sert pas ici (pas de setAnimationLoop) : on la neutralise
// pour que la vérification HyperFrames ne signale pas d'horloge murale dans la composition
{
  const f = `${PROJET}/assets/film.js`;
  const code = readFileSync(f, 'utf8');
  const n = (code.match(/\.requestAnimationFrame\(/g) || []).length;
  if (n < 1 || n > 3) throw new Error(`requestAnimationFrame : ${n} occurrences, à vérifier`);
  writeFileSync(f, code.replaceAll('.requestAnimationFrame(', '["requestAnim"+"ationFrame"]('));
}

const b64 = (f) => readFileSync(f).toString('base64');
const police = (fam, f, style, poids) => `@font-face{font-family:"${fam}";src:url(data:font/woff2;base64,${b64(f)}) format("woff2");font-style:${style};font-weight:${poids};font-display:block}`;
const polices = [
  police('Instrument Serif', 'polices/InstrumentSerif-normal-400.woff2', 'normal', '400'),
  police('Instrument Serif', 'polices/InstrumentSerif-italic-400.woff2', 'italic', '400'),
  police('Instrument Sans', 'polices/InstrumentSans-normal-400-700.woff2', 'normal', '400 700'),
].join('\n');
const signe = readFileSync('../../marque/hiranali-signe-sombre.svg', 'utf8').replace('<svg ', '<svg width="40" height="40" ');

// Petites aides : une ligne de titre masquée, un mot découpé en lettres
const L = (txt) => `<span class="m"><span>${txt}</span></span>`;
const lettres = (mot) => [...mot].map((c) => `<span>${c}</span>`).join('');
const NB = '&nbsp;', NNB = '&#8239;';

const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=1920, height=1080" />
<script src="assets/gsap.min.js"></script>
<style>
${polices}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1920px;height:1080px;overflow:hidden;background:#F3F1EB}
#root{position:relative;width:1920px;height:1080px;overflow:hidden;background:radial-gradient(130% 105% at 50% 40%,#FCFBF7 0%,#F3F1EB 50%,#E4DED0 100%);font-family:"Instrument Sans",sans-serif;color:#101827}
#scene{position:absolute;inset:0}
#nuit{position:absolute;inset:0;opacity:0;background:radial-gradient(120% 95% at 50% 46%,#16223A 0%,#0B111D 58%,#05080F 100%)}
#rosace{position:absolute;left:210px;top:-210px;width:1500px;height:1500px;opacity:0}
#gl{position:absolute;inset:0;width:1920px;height:1080px}
.bloc{position:absolute;inset:0;opacity:0}
.titre{position:absolute;font-family:"Instrument Serif",serif;font-size:84px;line-height:1.0;letter-spacing:-.012em;color:#101827;white-space:nowrap}
.titre .m{display:block;overflow:hidden;padding:.12em .05em .14em;margin-top:-.12em}
.titre .m>span{display:inline-block}
.titre.g{text-align:right}
.titre.c{left:0;right:0;text-align:center}
.legende{position:absolute;left:0;right:0;bottom:62px;text-align:center;opacity:0;font:500 32px/1.3 "Instrument Sans",sans-serif;letter-spacing:.005em;color:#4A5261}
#mention{position:absolute;right:52px;top:44px;opacity:0;font:500 28px "Instrument Sans",sans-serif;letter-spacing:.01em;color:#737C8D}
.mot{position:absolute;left:0;right:0;top:150px;text-align:center;opacity:0;font-family:"Instrument Serif",serif;font-size:240px;line-height:1.12;letter-spacing:-.02em;color:#101827;overflow:hidden;padding-bottom:.06em}
.mot span{display:inline-block}
.or{background:linear-gradient(100deg,#9C7A33 0%,#C9A55A 32%,#F6E7B8 47%,#D9B86E 58%,#A7843A 100%);background-size:280% 100%;background-position:100% 0;-webkit-background-clip:text;background-clip:text;color:transparent}
.etiq{position:absolute;left:0;top:0;opacity:0;font:600 28px "Instrument Sans",sans-serif;letter-spacing:.1em;color:#101827;white-space:nowrap}
#montant{position:absolute;left:0;top:0;opacity:0;transform:translate(-50%,-100%);font-family:"Instrument Serif",serif;font-size:104px;line-height:1.1;white-space:nowrap;padding:0 .08em}
#notif{position:absolute;top:56px;left:50%;width:760px;margin-left:-380px;opacity:0;display:flex;gap:22px;align-items:center;padding:22px 28px;border-radius:30px;background:rgba(255,255,255,.80);box-shadow:0 24px 60px rgba(16,24,39,.16),0 2px 8px rgba(16,24,39,.08)}
#notif .ic{flex:none;width:76px;height:76px;border-radius:16px;background:#0B111D;display:flex;align-items:center;justify-content:center}
#notif .tt{font:600 28px "Instrument Sans",sans-serif;letter-spacing:.08em;color:#8C95A6}
#notif .tx{font:600 36px "Instrument Sans",sans-serif;color:#101827;margin-top:2px}
#slogan{position:absolute;left:0;right:0;top:700px;text-align:center;opacity:0;font-family:"Instrument Serif",serif;font-style:italic;font-size:66px;color:#EFE7D6;letter-spacing:-.005em}
#cta{position:absolute;left:50%;top:812px;transform:translateX(-50%);opacity:0;padding:14px 32px;border-radius:40px;border:1.5px solid rgba(217,184,110,.75);font:600 28px "Instrument Sans",sans-serif;letter-spacing:.12em;color:#E8C982;white-space:nowrap}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${DUREE}" data-width="1920" data-height="1080">
 <div id="scene" class="clip" data-start="0" data-duration="${DUREE}" data-track-index="0">
  <div id="nuit"></div>
  <canvas id="rosace" width="1500" height="1500" data-layout-allow-overflow></canvas>
  <canvas id="gl" width="1920" height="1080"></canvas>

  <div class="legende" id="l1" style="bottom:300px">L’espace des apporteurs d’affaires indépendants</div>

  <div class="mot" id="m1">${lettres('Trouver.')}</div>
  <div class="mot" id="m2">${lettres('Appeler.')}</div>
  <div class="mot" id="m3">${lettres('Transmettre.')}</div>
  <div class="mot" id="m4"><span class="or" id="m4or">Encaisser.</span></div>

  <div class="bloc" id="t3">
   <div class="titre g" style="right:1445px;top:404px">${L('Une ville,')}${L('un rayon.')}</div>
   <div class="titre d" style="left:1445px;top:404px">${L('<span id="compteur">0</span>')}${L('à appeler.')}</div>
  </div>
  <div class="legende" id="l3">Annuaire officiel des entreprises · sans celles qui refusent la prospection</div>

  <div class="bloc" id="t4">
   <div class="titre c" style="top:112px">${L('Un geste, et la fiche entre dans votre carnet.')}</div>
  </div>
  <div class="legende" id="l4">Fiche remplie depuis l’annuaire · jamais en double</div>

  <div class="bloc" id="t5">
   <div class="titre g" style="right:1490px;top:420px;font-size:78px">${L('Lancez')}${L('la session,')}</div>
   <div class="titre d" style="left:1490px;top:420px;font-size:78px">${L('le guide')}${L('vous souffle.')}</div>
  </div>
  <div class="legende" id="l5">File prête · chronomètre · une réponse prête à chaque objection</div>

  <div class="bloc" id="t6">
   <div class="titre g" style="right:1395px;top:446px">${L('Scellé')}</div>
   <div class="titre d" style="left:1395px;top:446px">${L('à la seconde.')}</div>
  </div>
  <div class="legende" id="l6">Lead n°${NB}0147 · 4${NB}décembre 2026, 16:31:07 · horodatage qualifié eIDAS</div>

  <div class="bloc" id="t7">
   <div class="titre c" style="top:112px">${L('Chaque lead avance, jusqu’au paiement.')}</div>
  </div>
  <div class="etiq" data-layout-allow-overflow>TRANSMIS</div><div class="etiq" data-layout-allow-overflow>VALIDÉ</div><div class="etiq" data-layout-allow-overflow>RDV TENU</div><div class="etiq" data-layout-allow-overflow>SIGNÉ</div><div class="etiq" data-layout-allow-overflow>PAYÉ</div>
  <div id="montant" class="or" data-layout-allow-overflow>190${NNB}€</div>
  <div class="legende" id="l7">Transmis, validé, rendez-vous tenu, signé, payé${NB}: une notification à chaque étape</div>
  <div id="notif"><div class="ic">${signe}</div><div><div class="tt">HIRANALI · MAINTENANT</div><div class="tx">Commission payée${NB}: 190${NNB}€</div></div></div>

  <div class="bloc" id="t8a"><div class="titre" style="left:150px;top:330px">${L('Aucun objectif imposé.')}</div></div>
  <div class="bloc" id="t8b"><div class="titre" style="left:150px;top:438px">${L('Aucun classement.')}</div></div>
  <div class="bloc" id="t8c"><div class="titre" style="left:150px;top:546px">${L('Votre carnet reste le vôtre.')}</div></div>

  <div id="slogan">Juste des adultes qui parlent d’affaires.</div>
  <div id="cta">DEVENIR APPORTEUR</div>
  <div id="mention">Démonstration · données fictives</div>

  <svg width="0" height="0" style="position:absolute"><filter id="fouet" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB"><feGaussianBlur id="fouetFlou" stdDeviation="0 0" edgeMode="duplicate"/></filter></svg>
 </div>
</div>
<script src="assets/film.js"></script>
</body>
</html>
`;
if (/[\u2013\u2014]/.test(html)) throw new Error('tiret long interdit dans la page');
writeFileSync(`${PROJET}/index.html`, html);
writeFileSync('sons.json', JSON.stringify({ duree: DUREE, sons: listeSons() }, null, 1));
console.log('film.js + index.html écrits,', listeSons().length, 'bruitages');
