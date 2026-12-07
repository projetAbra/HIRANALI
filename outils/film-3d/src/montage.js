// Le montage du film : 120 temps par minute, un temps = 0,5 s, une mesure = 2 s.
// Les mêmes instants servent à l'image (main.js) et au son (audio.py, via sons.json).
import { genererVille } from './ville.js';

export const DUREE = 52;
export const T = { logo: 0, promesse: 5, radar: 9, carnet: 15, session: 19, sceau: 25, argent: 33, liberte: 41, fin: 46 };

// Radar : deux tours en quatre secondes, faisceau de 0,75 rad
export const RADAR = { debut: 9.8, duree: 4.0, tours: 2, angle0: 0.4, ouverture: 0.75 };
const OMEGA = (RADAR.tours * 2 * Math.PI) / RADAR.duree;
export function angleRadar(t) {
  return RADAR.angle0 + OMEGA * Math.min(Math.max(t - RADAR.debut, 0), RADAR.duree);
}
export function instantAllumage(b) {
  const delta = (((b.angle - RADAR.angle0 - RADAR.ouverture) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return RADAR.debut + delta / OMEGA;
}

export const VILLE = genererVille();
// Le bâtiment « héros » d'où part la fiche : le retenu le plus à droite de l'écran (vers +x, +z)
export const HEROS = VILLE.retenus.slice().sort((a, b) => (b.x - b.z) - (a.x - a.z))[0];

export const IMPACT_SCEAU = 27.5;

// Les sauts des pièces sur le chemin de l'argent : [pièce, de, vers, instant]
export const SAUTS = [
  [0, 0, 1, 33.5], [0, 1, 2, 34.0], [0, 2, 3, 34.5], [0, 3, 4, 35.0],
  [1, 0, 1, 34.5], [1, 1, 2, 35.5], [1, 2, 3, 36.5],
  [2, 0, 1, 36.0], [2, 1, 2, 37.0],
];
export const APPARITIONS_PIECES = [33.0, 34.0, 35.5];
export const DUREE_SAUT = 0.42;

export function listeSons() {
  const s = [];
  const add = (t, type, gain = 1) => s.push({ t: Math.round(t * 1000) / 1000, type, gain });
  // Ouverture : le signe se pose, le mot se lève, les deux points tombent
  add(0.05, 'montee', 0.8); add(0.95, 'tic', 0.8); add(2.0, 'signe'); add(2.38, 'ting', 0.9); add(2.53, 'ting', 0.8);
  add(4.75, 'fouet');
  // Promesse : un mot par temps fort, la pièce roule puis se couche
  for (const t of [5.0, 6.0, 7.0]) add(t, 'mot', 0.9);
  add(8.0, 'encaisser'); add(8.42, 'jeton', 1.2); add(8.62, 'jeton', 0.6); add(8.75, 'fouet');
  // Radar : un tintement par entreprise retenue
  add(9.0, 'souffle', 0.7);
  for (const b of VILLE.retenus) add(instantAllumage(b), 'ping', 0.85);
  add(14.0, 'souffle', 0.8);
  // Carnet
  add(15.05, 'carte'); add(16.6, 'pose'); add(18.75, 'fouet');
  // Session d'appels
  add(19.5, 'tic', 0.6); add(20.0, 'carte', 0.7); add(21.0, 'tap'); add(21.5, 'carte', 0.8); add(23.0, 'tap'); add(23.3, 'carte', 0.9); add(24.75, 'fouet');
  // Sceau
  add(25.4, 'tic'); add(26.4, 'tap'); add(26.8, 'chute', 0.9); add(IMPACT_SCEAU, 'sceau'); add(28.7, 'eclat', 0.8); add(32.75, 'fouet');
  // Chemin de l'argent
  for (const [, , , t] of SAUTS) add(t + DUREE_SAUT, 'jeton', 0.8);
  add(35.08, 'paye'); add(37.6, 'notif'); add(40.75, 'fouet');
  // Liberté
  add(41.6, 'fermoir'); add(45.3, 'plongee', 0.9);
  // Fin
  add(47.0, 'signe'); add(47.4, 'ting', 0.9); add(47.55, 'ting', 0.8);
  return s.sort((a, b) => a.t - b.t);
}
