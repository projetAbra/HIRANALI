// Toutes les textures dessinées à la main sur des canevas : fiche, écran du téléphone,
// formulaire de transmission, gravure des pièces, ombres douces, faisceau du radar, rosace de nuit.
import * as THREE from 'three';

const SERIF = '"Instrument Serif", Georgia, serif';
const SANS = '"Instrument Sans", Arial, sans-serif';
export const COUL = {
  papier: '#F3F1EB', encre: '#101827', encre2: '#4A5261', encre3: '#8C95A6', ivoire: '#EFE7D6',
  nuit: '#0B111D', ardoise: '#17223A', laiton: '#D9B86E', laitonClair: '#F3E2AE', laitonFonce: '#A7843A',
};
const NBSP = ' ';

function toile(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function texture(c, couleur = true) {
  const t = new THREE.CanvasTexture(c);
  if (couleur) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
function lignes(g, texte, x, y, largeur, interligne) {
  const mots = texte.split(' ');
  let ligne = '', yy = y;
  for (const m of mots) {
    const essai = ligne ? ligne + ' ' + m : m;
    if (g.measureText(essai).width > largeur && ligne) {
      g.fillText(ligne, x, yy); ligne = m; yy += interligne;
    } else ligne = essai;
  }
  if (ligne) g.fillText(ligne, x, yy);
  return yy;
}
function coche(g, x, y, s, couleur, epaisseur = 6) {
  g.save(); g.strokeStyle = couleur; g.lineWidth = epaisseur; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(x, y + s * 0.5); g.lineTo(x + s * 0.38, y + s * 0.88); g.lineTo(x + s, y + s * 0.08); g.stroke(); g.restore();
}

// ------------------------------------------------------------------ redessinables (polices)
const aRedessiner = [];
function dessinable(w, h, fn, couleur = true) {
  const c = toile(w, h);
  const t = texture(c, couleur);
  const refaire = () => { fn(c.getContext('2d'), w, h); t.needsUpdate = true; };
  refaire();
  aRedessiner.push(refaire);
  return t;
}
export function redessinerTout() { aRedessiner.forEach((f) => f()); }

// Fiche entreprise posée dans le carnet
export function texFiche() {
  return dessinable(1024, 600, (g, w, h) => {
    g.fillStyle = '#FCFBF8'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(16,24,39,.16)'; g.lineWidth = 4; g.beginPath(); g.roundRect(14, 14, w - 28, h - 28, 30); g.stroke();
    g.fillStyle = COUL.encre; g.beginPath(); g.roundRect(14, 14, 18, h - 28, [30, 0, 0, 30]); g.fill();
    g.fillStyle = COUL.encre3; g.font = `600 26px ${SANS}`; g.letterSpacing = '4px'; g.fillText('FICHE ENTREPRISE', 70, 96);
    g.letterSpacing = '0px'; g.fillStyle = COUL.encre; g.font = `92px ${SERIF}`; g.fillText('Atelier Exemple', 66, 205);
    g.fillStyle = COUL.encre2; g.font = `500 34px ${SANS}`;
    g.fillText('SAS · créée en mars 2025 · 3 salariés', 70, 272); g.fillText('Lyon 7e', 70, 322);
    g.fillStyle = 'rgba(16,24,39,.08)'; g.fillRect(70, 380, w - 140, 2);
    coche(g, 72, 424, 34, COUL.encre, 6);
    g.fillStyle = COUL.encre; g.font = `600 30px ${SANS}`; g.fillText('Remplie depuis l’annuaire', 126, 452);
    g.fillStyle = COUL.encre3; g.font = `500 28px ${SANS}`; g.fillText('SIRET vérifié · jamais en double', 126, 500);
  });
}

// Page du carnet : un registre ligné avec quelques fiches déjà notées
export function texPage() {
  return dessinable(800, 1080, (g, w, h) => {
    g.fillStyle = '#FBF9F3'; g.fillRect(0, 0, w, h);
    g.fillStyle = COUL.encre3; g.font = `600 22px ${SANS}`; g.letterSpacing = '4px'; g.fillText('CARNET', 60, 80);
    g.letterSpacing = '0px'; g.fillStyle = COUL.encre; g.font = `54px ${SERIF}`; g.fillText('À appeler', 58, 150);
    const lignesNoms = ['Studio Exemple', 'Maison Exemple', 'Garage Exemple', 'Café Exemple'];
    for (let k = 0; k < 9; k++) {
      const y = 230 + k * 92;
      g.fillStyle = 'rgba(16,24,39,.07)'; g.fillRect(58, y + 34, w - 116, 2);
      if (k < lignesNoms.length) {
        g.fillStyle = COUL.encre; g.font = `500 28px ${SANS}`; g.fillText(lignesNoms[k], 60, y + 14);
        g.fillStyle = COUL.encre3; g.font = `500 22px ${SANS}`; g.fillText('Rappel noté', w - 200, y + 14);
      }
    }
  });
}

// Écran du téléphone : le guide d'appel en thème nuit
export function texTelephone(variante = 'guide') {
  return dessinable(720, 1480, (g, w, h) => {
    g.fillStyle = COUL.nuit; g.fillRect(0, 0, w, h);
    // barre de session
    g.fillStyle = '#111A2A'; g.beginPath(); g.roundRect(36, 70, w - 72, 150, 34); g.fill();
    g.fillStyle = COUL.encre3; g.font = `600 24px ${SANS}`; g.letterSpacing = '3px'; g.fillText('SESSION', 72, 128);
    g.letterSpacing = '0px'; g.fillStyle = COUL.ivoire; g.font = `64px ${SERIF}`; g.fillText('12:48', 72, 192);
    g.fillStyle = COUL.encre3; g.font = `600 24px ${SANS}`; g.fillText('APPEL', 420, 128);
    g.fillStyle = COUL.ivoire; g.font = `64px ${SERIF}`; g.fillText('01:32', 420, 192);
    // fiche en cours
    const nom = variante === 'suivante' ? 'Studio Exemple' : 'Atelier Exemple';
    g.fillStyle = COUL.ivoire; g.font = `600 30px ${SANS}`; g.fillText(nom, 40, 292);
    g.fillStyle = COUL.encre3; g.font = `500 24px ${SANS}`; g.fillText(variante === 'suivante' ? 'Villeurbanne · 2 salariés' : 'Lyon 7e · 3 salariés', 40, 330);
    if (variante === 'suivante') {
      g.fillStyle = '#111A2A'; g.beginPath(); g.roundRect(36, 380, w - 72, 640, 34); g.fill();
      g.fillStyle = COUL.encre3; g.font = `600 24px ${SANS}`; g.letterSpacing = '3px'; g.fillText('FICHE SUIVANTE', 72, 444);
      g.letterSpacing = '0px'; g.fillStyle = COUL.ivoire; g.font = `52px ${SERIF}`; lignes(g, 'Prête à appeler, le guide reprend à l’étape 1.', 72, 530, w - 150, 64);
    } else {
      g.fillStyle = '#111A2A'; g.beginPath(); g.roundRect(36, 380, w - 72, 640, 34); g.fill();
      g.fillStyle = COUL.encre3; g.font = `600 24px ${SANS}`; g.letterSpacing = '3px'; g.fillText('ÉTAPE 2 SUR 5 · PRÉSENTER L’OFFRE', 72, 444);
      g.letterSpacing = '0px'; g.fillStyle = COUL.ivoire; g.font = `50px ${SERIF}`;
      lignes(g, `Je vous appelle parce que vous venez de créer votre entreprise. Je peux vous poser deux questions rapides${NBSP}?`, 72, 530, w - 150, 62);
      g.fillStyle = COUL.encre3; g.font = `600 24px ${SANS}`; g.letterSpacing = '3px'; g.fillText('SELON SA RÉPONSE', 72, 912);
      g.letterSpacing = '0px';
      let x = 72;
      for (const p of ['Oui', 'Pas le temps', 'Déjà équipé']) {
        g.font = `600 26px ${SANS}`; const lw = g.measureText(p).width + 44;
        g.strokeStyle = 'rgba(239,231,214,.45)'; g.lineWidth = 2; g.beginPath(); g.roundRect(x, 940, lw, 56, 28); g.stroke();
        g.fillStyle = COUL.ivoire; g.fillText(p, x + 22, 977); x += lw + 14;
      }
    }
    // boutons
    g.strokeStyle = 'rgba(239,231,214,.5)'; g.lineWidth = 2.5; g.beginPath(); g.roundRect(36, 1300, 312, 104, 52); g.stroke();
    g.fillStyle = COUL.ivoire; g.font = `600 28px ${SANS}`; g.fillText('Pas de réponse', 82, 1361);
    g.fillStyle = COUL.ivoire; g.beginPath(); g.roundRect(372, 1300, 312, 104, 52); g.fill();
    g.fillStyle = COUL.nuit; g.fillText('Intéressé', 466, 1361);
  });
}

// Pastilles de réponse qui flottent au-dessus du téléphone
export function texPastille(libelle, active = false) {
  return dessinable(640, 220, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = active ? COUL.encre : '#FCFBF8'; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 100); g.fill();
    if (!active) { g.strokeStyle = 'rgba(16,24,39,.12)'; g.lineWidth = 3; g.stroke(); }
    g.fillStyle = active ? COUL.ivoire : COUL.encre; g.font = `600 64px ${SANS}`; g.textAlign = 'center'; g.fillText(libelle, w / 2, 134); g.textAlign = 'left';
  });
}
export function texBulle() {
  return dessinable(1100, 300, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#FCFBF8'; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 60); g.fill();
    g.strokeStyle = 'rgba(16,24,39,.12)'; g.lineWidth = 3; g.stroke();
    g.fillStyle = COUL.encre3; g.font = `600 30px ${SANS}`; g.letterSpacing = '4px'; g.fillText('RÉPONSE PRÊTE', 64, 92);
    g.letterSpacing = '0px'; g.fillStyle = COUL.encre; g.font = `58px ${SERIF}`;
    lignes(g, `Je comprends. Quel moment vous arrange pour qu’on vous rappelle${NBSP}?`, 64, 170, w - 128, 66);
  });
}

// Formulaire de transmission du lead
export function texDocument() {
  return dessinable(1040, 1400, (g, w, h) => {
    g.fillStyle = '#FBFAF6'; g.fillRect(0, 0, w, h);
    g.fillStyle = COUL.encre3; g.font = `600 26px ${SANS}`; g.letterSpacing = '4px'; g.fillText('TRANSMETTRE LE LEAD', 80, 120);
    g.letterSpacing = '0px'; g.fillStyle = COUL.encre; g.font = `84px ${SERIF}`; g.fillText('Atelier Exemple', 76, 226);
    const champs = [
      ['RAPPEL SOUHAITÉ', 'Mardi 9 décembre, 10 h'],
      ['DÉLAI DU CLIENT', 'Rappel sous 72 h'],
      ['ENGAGEMENT RESTANT CHEZ UN CONCURRENT', '3 mois · moins de 6 mois, lead accepté'],
    ];
    let y = 330;
    for (const [lib, val] of champs) {
      g.fillStyle = COUL.encre3; g.font = `600 22px ${SANS}`; g.letterSpacing = '3px'; g.fillText(lib, 80, y);
      g.letterSpacing = '0px'; g.fillStyle = COUL.encre; g.font = `500 38px ${SANS}`; g.fillText(val, 80, y + 56);
      g.fillStyle = 'rgba(16,24,39,.08)'; g.fillRect(80, y + 92, w - 160, 2);
      y += 170;
    }
    // case d'accord (la coche est un objet 3D posé par-dessus)
    g.strokeStyle = COUL.encre; g.lineWidth = 4; g.beginPath(); g.roundRect(80, 880, 64, 64, 14); g.stroke();
    g.fillStyle = COUL.encre; g.font = `600 34px ${SANS}`; g.fillText('Le prospect accepte d’être rappelé', 172, 925);
    // emplacement du sceau
    g.strokeStyle = 'rgba(16,24,39,.10)'; g.setLineDash([10, 12]); g.lineWidth = 3; g.beginPath(); g.arc(w / 2, 1170, 150, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
  });
}

// Gravure des pièces (carte de relief) : rosace guillochée, signe, numéro
export function texGravure(signe, numero) {
  return dessinable(1024, 1024, (g, w, h) => {
    const cx = w / 2, cy = h / 2;
    g.fillStyle = '#6a6a6a'; g.fillRect(0, 0, w, h);
    // listel extérieur en relief
    g.fillStyle = '#d8d8d8'; g.beginPath(); g.arc(cx, cy, 500, 0, Math.PI * 2); g.arc(cx, cy, 448, 0, Math.PI * 2, true); g.fill('evenodd');
    // rosace : courbes entrelacées
    g.strokeStyle = 'rgba(232,232,232,.9)'; g.lineWidth = 3.4;
    const N = 22, k = 8;
    for (let i = 0; i < N; i++) {
      const d = (i * 2 * Math.PI) / N / k;
      g.beginPath();
      for (let s = 0; s <= 720; s++) {
        const th = (s / 720) * Math.PI * 2;
        const r = 330 + 62 * Math.sin(k * (th + d));
        const x = cx + r * Math.cos(th), y = cy + r * Math.sin(th);
        s ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
    // champ central lisse
    g.fillStyle = '#7a7a7a'; g.beginPath(); g.arc(cx, cy, 238, 0, Math.PI * 2); g.fill();
    // le signe Hiranali au centre, en relief
    g.save(); g.translate(cx - 31 * 6.2, cy - 33 * 6.2); g.scale(6.2, 6.2);
    g.fillStyle = '#f2f2f2';
    for (const d of signe.tiges) g.fill(new Path2D(d));
    g.strokeStyle = '#f2f2f2'; g.lineWidth = 2.4; g.lineCap = 'round'; g.beginPath(); g.moveTo(23.96, 37.8); g.lineTo(39.64, 31.2); g.stroke();
    g.beginPath(); g.arc(41.31, 14.31, 3.75, 0, Math.PI * 2); g.fill();
    g.restore();
    // inscription circulaire
    if (numero) {
      const txt = `HIRANALI · LEAD N° ${numero} · SCELLÉ · `;
      g.fillStyle = '#e6e6e6'; g.font = `600 34px ${SANS}`;
      const total = txt.length, r = 404;
      for (let i = 0; i < total; i++) {
        const a = -Math.PI / 2 + (i / total) * Math.PI * 2;
        g.save(); g.translate(cx + r * Math.cos(a), cy + r * Math.sin(a)); g.rotate(a + Math.PI / 2);
        g.textAlign = 'center'; g.fillText(txt[i], 0, 0); g.restore();
      }
    }
  }, false);
}

// Ombre douce de contact
export function texOmbre() {
  const c = toile(256, 256), g = c.getContext('2d');
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(20,24,32,.55)'); r.addColorStop(0.45, 'rgba(20,24,32,.25)'); r.addColorStop(1, 'rgba(20,24,32,0)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  return texture(c);
}

// Faisceau du radar : dégradé angulaire laiton, plus dense au bord d'attaque
export function texBalayage(ouverture) {
  const c = toile(1024, 1024), g = c.getContext('2d');
  const n = 160;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * ouverture, a1 = ((i + 1.2) / n) * ouverture;
    const alpha = Math.pow(i / n, 1.8) * 0.85;
    g.fillStyle = `rgba(217,184,110,${alpha.toFixed(3)})`;
    g.beginPath(); g.moveTo(512, 512);
    // le canevas a l'axe y vers le bas : l'angle géométrique a se dessine à -a
    g.arc(512, 512, 512, -a1, -a0); g.closePath(); g.fill();
  }
  return texture(c);
}

// Rosace guillochée du fond de nuit (canevas HTML)
export function dessinerRosace(c) {
  const g = c.getContext('2d'), w = c.width, cx = w / 2;
  g.clearRect(0, 0, w, w);
  const anneaux = [[640, 46, 12, 48, .30], [470, 38, 9, 40, .26], [300, 30, 7, 32, .22]];
  for (const [R, A, k, N, op] of anneaux) {
    g.strokeStyle = `rgba(217,184,110,${op})`; g.lineWidth = 1.3;
    for (let i = 0; i < N; i++) {
      const d = (i * 2 * Math.PI) / N / k;
      g.beginPath();
      for (let s = 0; s <= 900; s++) {
        const th = (s / 900) * Math.PI * 2, r = R + A * Math.sin(k * (th + d));
        const x = cx + r * Math.cos(th), y = cx + r * Math.sin(th);
        s ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
  }
}
