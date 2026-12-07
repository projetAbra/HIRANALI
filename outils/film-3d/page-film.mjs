// Page publique du film sur le site Hiranali (GitHub Pages) : un lien à partager, autonome, polices embarquées.
import { readFileSync, writeFileSync } from 'node:fs';

const DEPOT = '../..';
const URL = 'https://projetabra.github.io/HIRANALI';
const b64 = (f) => readFileSync(f).toString('base64');
const police = (fam, f, style, poids) => `@font-face{font-family:"${fam}";src:url(data:font/woff2;base64,${b64(f)}) format("woff2");font-style:${style};font-weight:${poids};font-display:swap}`;

const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Hiranali, le film</title>
<meta name="description" content="Juste des adultes qui parlent d’affaires. Le film de Hiranali, l’espace des apporteurs d’affaires indépendants, en 52 secondes.">
<meta name="theme-color" content="#0B111D">
<link rel="icon" href="marque/hiranali-icone.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="marque/icone-180.png">
<meta property="og:type" content="video.other">
<meta property="og:site_name" content="Hiranali">
<meta property="og:locale" content="fr_FR">
<meta property="og:title" content="Hiranali, le film">
<meta property="og:description" content="Juste des adultes qui parlent d’affaires. 52 secondes pour découvrir l’espace des apporteurs d’affaires indépendants.">
<meta property="og:url" content="${URL}/film.html">
<meta property="og:image" content="${URL}/media/hiranali-film.jpg">
<meta property="og:image:width" content="1920">
<meta property="og:image:height" content="1080">
<meta property="og:image:alt" content="Le logo Hiranali et son slogan sur fond nuit">
<meta property="og:video" content="${URL}/media/hiranali-film.mp4">
<meta property="og:video:secure_url" content="${URL}/media/hiranali-film.mp4">
<meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="1920">
<meta property="og:video:height" content="1080">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Hiranali, le film">
<meta name="twitter:image" content="${URL}/media/hiranali-film.jpg">
<style>
${police('Instrument Serif', 'polices/InstrumentSerif-normal-400.woff2', 'normal', '400')}
${police('Instrument Serif', 'polices/InstrumentSerif-italic-400.woff2', 'italic', '400')}
${police('Instrument Sans', 'polices/InstrumentSans-normal-400-700.woff2', 'normal', '400 700')}
:root{
  --nuit:#0B111D;--ivoire:#EFE7D6;--texte-2:#B9BFCB;--texte-3:#8C95A6;--laiton:#D9B86E;
  --dur-micro:150ms;--dur-base:250ms;--dur-large:400ms;
  --ease-standard:cubic-bezier(0.2,0,0,1);--ease-enter:cubic-bezier(0.05,0.7,0.1,1);--ease-exit:cubic-bezier(0.3,0,1,1);
}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--nuit);color-scheme:dark}
body{min-height:100vh;min-height:100dvh;background:radial-gradient(120% 70% at 50% 0%,#16223A 0%,#0B111D 58%,#070B13 100%);color:var(--ivoire);font:400 17px/1.5 "Instrument Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.page{width:min(1200px,100% - 40px);margin:0 auto;padding:max(26px,env(safe-area-inset-top)) 0 max(48px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:26px}
header{display:flex;align-items:center;justify-content:space-between;gap:16px}
header img{display:block;height:34px;width:auto}
.lien{color:var(--texte-2);text-decoration:none;font-weight:600;font-size:15px;letter-spacing:.02em;border-bottom:1px solid rgba(217,184,110,.35);padding-bottom:2px;transition:color var(--dur-micro) var(--ease-standard),border-color var(--dur-micro) var(--ease-standard)}
.lien:hover{color:var(--ivoire);border-color:var(--laiton)}
.surtitre{font-weight:600;font-size:14px;letter-spacing:.16em;text-transform:uppercase;color:var(--laiton)}
h1{font-family:"Instrument Serif",Georgia,serif;font-weight:400;font-size:clamp(38px,6vw,70px);line-height:1.04;letter-spacing:-.015em;margin-top:8px;text-wrap:balance}
.film{border-radius:18px;overflow:hidden;background:#000;aspect-ratio:16/9;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(239,231,214,.08)}
.film video{display:block;width:100%;height:100%;background:#000}
.mention{font-size:14px;color:var(--texte-3);margin-top:-12px}
.slogan{font-family:"Instrument Serif",Georgia,serif;font-style:italic;font-size:clamp(26px,3.4vw,40px);line-height:1.15}
.actions{display:flex;flex-wrap:wrap;gap:12px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:0 26px;border-radius:999px;font:600 16px "Instrument Sans",system-ui,sans-serif;letter-spacing:.02em;text-decoration:none;transition:transform var(--dur-micro) var(--ease-standard),border-color var(--dur-micro) var(--ease-standard),filter var(--dur-micro) var(--ease-standard)}
.btn-or{background:linear-gradient(135deg,#F3E2AE 0%,#D9B86E 55%,#A7843A 100%);color:#0B111D}
.btn-or:hover{filter:brightness(1.06)}
.btn-ligne{border:1px solid rgba(239,231,214,.28);color:var(--ivoire)}
.btn-ligne:hover{border-color:rgba(239,231,214,.6)}
.btn:active{transform:scale(.97)}
a:focus-visible{outline:2px solid var(--laiton);outline-offset:3px;border-radius:6px}
@media (prefers-reduced-motion:no-preference){
  .entree{opacity:0;transform:translateY(12px);animation:entree var(--dur-large) var(--ease-enter) forwards}
  .entree:nth-child(2){animation-delay:60ms}
  .entree:nth-child(3){animation-delay:120ms}
  .entree:nth-child(n+4){animation-delay:180ms}
  @keyframes entree{to{opacity:1;transform:none}}
}
</style>
</head>
<body>
<main class="page">
  <header class="entree">
    <a href="./#/decouvrir"><img src="marque/hiranali-logo-sombre.svg" alt="Hiranali" width="137" height="34"></a>
    <a class="lien" href="./#/decouvrir">Découvrir la plateforme</a>
  </header>
  <div class="entree">
    <p class="surtitre">Le film</p>
    <h1>Trouver. Appeler. Transmettre. Encaisser.</h1>
  </div>
  <figure class="film entree">
    <video controls playsinline preload="metadata" poster="media/hiranali-film.jpg" aria-label="Le film de Hiranali, 52 secondes, musique sans voix">
      <source src="media/hiranali-film.mp4" type="video/mp4">
    </video>
  </figure>
  <p class="mention entree">52 secondes · musique et bruitages, sans voix · démonstration, données fictives</p>
  <p class="slogan entree">Juste des adultes qui parlent d’affaires.</p>
  <div class="actions entree">
    <a class="btn btn-or" href="./#/decouvrir">Devenir apporteur</a>
    <a class="btn btn-ligne" href="./#/connexion">Se connecter</a>
  </div>
</main>
</body>
</html>
`;
if (/[\u2013\u2014]/.test(html)) throw new Error('tiret long interdit');
writeFileSync(`${DEPOT}/film.html`, html);
console.log('film.html écrite :', (html.length / 1024).toFixed(0), 'Ko');
