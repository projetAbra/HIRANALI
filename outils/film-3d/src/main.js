// Hiranali : film de présentation en 3D isométrique, rendu image par image par HyperFrames.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import logoSVG from '../marque/hiranali-logo-sombre.svg';
import { DUREE, T, RADAR, angleRadar, instantAllumage, VILLE, HEROS, IMPACT_SCEAU, SAUTS, APPARITIONS_PIECES, DUREE_SAUT } from './montage.js';
import { R_VILLE } from './ville.js';
import * as TX from './textures.js';

const RACINE = document.getElementById('root');
const W = Number(RACINE.dataset.width), H = Number(RACINE.dataset.height);
const P = H > W; // version verticale (9:16)
const gsap = window.gsap;
const PI = Math.PI;
const ISO = Math.atan(1 / Math.SQRT2); // 35,26° : l'élévation de l'isométrie vraie

// ------------------------------------------------------------------ moteur
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const cam = new THREE.PerspectiveCamera(16, W / H, 0.1, 600);
const rig = { tx: 0, ty: 0, tz: 0, dist: 40, az: 0, el: 0.2, fov: 16, dAz: 0, secX: 0, secY: 0, decal: 0, k: 1, azP: 0, decalY: 0 };
function appliquerCamera() {
  const az = rig.az + rig.dAz + rig.azP, el = Math.min(rig.el, 1.562);
  const ce = Math.cos(el), d = rig.dist * rig.k;
  cam.position.set(rig.tx + d * ce * Math.sin(az), rig.ty + d * Math.sin(el), rig.tz + d * ce * Math.cos(az));
  cam.up.set(0, 1, 0);
  cam.lookAt(rig.tx, rig.ty, rig.tz);
  cam.fov = rig.fov;
  cam.setViewOffset(W, H, -rig.decal + rig.secX, -rig.decalY + rig.secY, W, H);
  cam.updateProjectionMatrix();
}

// Lumières : une lumière principale qui reste à gauche de la caméra, un ciel, un contre-jour
const cle = new THREE.DirectionalLight(0xfff3e4, 2.85);
cle.castShadow = true;
cle.shadow.mapSize.set(2048, 2048);
Object.assign(cle.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 60 });
cle.shadow.radius = 5;
cle.shadow.bias = -0.0005;
cle.shadow.normalBias = 0.02;
scene.add(cle, cle.target);
const ciel = new THREE.HemisphereLight(0xffffff, 0xe4dccb, 0.55);
scene.add(ciel);
const contre = new THREE.DirectionalLight(0xffffff, 0.7);
scene.add(contre, contre.target);
const reflet = new THREE.PointLight(0xfff0d0, 0, 9, 1.6); // la bande de lumière qui traverse le sceau
scene.add(reflet);

const sol = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.17 }));
sol.rotation.x = -PI / 2;
sol.receiveShadow = true;
scene.add(sol);
const cache = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshBasicMaterial({ colorWrite: false }));
cache.rotation.x = -PI / 2;
cache.renderOrder = -10;
scene.add(cache);

// ------------------------------------------------------------------ matières
const MAT = {
  blanc: new THREE.MeshStandardMaterial({ color: 0xf7f4ed, roughness: 0.62, envMapIntensity: 0.38, vertexColors: true }),
  socle: new THREE.MeshStandardMaterial({ color: 0xe3dccd, roughness: 0.78, envMapIntensity: 0.4 }),
  parc: new THREE.MeshStandardMaterial({ color: 0xc3d3b8, roughness: 0.9, envMapIntensity: 0.4 }),
  arbre: new THREE.MeshStandardMaterial({ color: 0xaac39e, roughness: 0.85, envMapIntensity: 0.4 }),
  laiton: new THREE.MeshStandardMaterial({ color: 0xe0be78, metalness: 1, roughness: 0.27, envMapIntensity: 1.5 }),
  laitonPoli: new THREE.MeshStandardMaterial({ color: 0xe8c983, metalness: 1, roughness: 0.15, envMapIntensity: 1.7 }),
  encre: new THREE.MeshPhysicalMaterial({ color: 0x101827, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.9 }),
  ivoire: new THREE.MeshPhysicalMaterial({ color: 0xefe7d6, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.8 }),
  papier: new THREE.MeshStandardMaterial({ color: 0xfbf9f4, roughness: 0.85, envMapIntensity: 0.45 }),
  ardoise: new THREE.MeshStandardMaterial({ color: 0x1b2740, roughness: 0.5, envMapIntensity: 0.7 }),
  cadre: new THREE.MeshStandardMaterial({ color: 0x1c222e, metalness: 0.75, roughness: 0.28, envMapIntensity: 1.2 }),
};
const TEX_OMBRE = TX.texOmbre();
function ombre(rx, rz, op = 0.5) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: TEX_OMBRE, transparent: true, depthWrite: false, opacity: op, toneMapped: false }));
  m.rotation.x = -PI / 2;
  m.scale.set(rx * 2, rz * 2, 1);
  m.position.y = 0.003;
  m.renderOrder = 1;
  return m;
}
function geoAO(geo, h, bas = 0.74) {
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = THREE.MathUtils.clamp((pos.getY(i) + h / 2) / h, 0, 1);
    const v = bas + (1 - bas) * Math.pow(k, 0.55);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
function ombrer(o) {
  o.traverse((m) => { if (m.isMesh && !m.material.transparent) { m.castShadow = true; m.receiveShadow = true; } });
  return o;
}

// ------------------------------------------------------------------ le signe et le mot, en relief
const SIGNE = { tiges: [...logoSVG.matchAll(/<path d="(M[^"]+Z)" fill="#EFE7D6"\/>/g)].slice(0, 2).map((m) => m[1]) };
const S = 0.05, CX = 129, BASE = 54;
const gLogo = new THREE.Group();
scene.add(gLogo);
const logo = { lettres: [], tiges: [], delie: null, point: null, pointsMot: [] };
function vers3D(x, y) { return new THREE.Vector3((x - CX) * S, (BASE - y) * S, 0); }
(function construireLogo() {
  const data = new SVGLoader().parse(logoSVG);
  const opts = { depth: 6, bevelEnabled: true, bevelThickness: 0.7, bevelSize: 0.42, bevelSegments: 3, curveSegments: 20 };
  const formes = [];
  data.paths.forEach((p, index) => {
    const st = p.userData.style;
    if (!st.fill || st.fill === 'none' || st.fill.startsWith('url')) return;
    for (const sh of SVGLoader.createShapes(p)) formes.push({ sh, signe: index < 2 });
  });
  for (const { sh, signe } of formes) {
    const pts = sh.extractPoints(20);
    const forme = new THREE.Shape(pts.shape.map((v) => new THREE.Vector2(v.x, -v.y)));
    forme.holes = pts.holes.map((h) => new THREE.Path(h.map((v) => new THREE.Vector2(v.x, -v.y))));
    const geo = new THREE.ExtrudeGeometry(forme, opts);
    geo.computeBoundingBox();
    const bb = geo.boundingBox, cx = (bb.min.x + bb.max.x) / 2;
    geo.translate(-cx, BASE, -opts.depth / 2);
    geo.scale(S, S, S);
    const m = new THREE.Mesh(geo, MAT.encre);
    m.position.set((cx - CX) * S, 0, 0);
    m.userData.x = cx;
    (signe ? logo.tiges : logo.lettres).push(m);
    gLogo.add(m);
  }
  logo.lettres.sort((a, b) => a.userData.x - b.userData.x);
  logo.tiges.sort((a, b) => a.userData.x - b.userData.x);
  // le délié qui relie le l au i
  const a = vers3D(23.96, 37.8), b = vers3D(39.64, 31.2), L = a.distanceTo(b);
  const geoD = new THREE.BoxGeometry(L, 2.4 * S, 6 * S * 0.7);
  geoD.translate(L / 2, 0, 0);
  logo.delie = new THREE.Mesh(geoD, MAT.encre);
  logo.delie.position.copy(a);
  logo.delie.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
  gLogo.add(logo.delie);
  // le point de laiton du signe, et les deux points des i du mot
  const sphere = (r) => new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), MAT.laitonPoli);
  logo.point = sphere(3.75 * S * 1.06);
  logo.point.position.copy(vers3D(41.31, 14.31));
  gLogo.add(logo.point);
  for (const cx of [0.061111 * 659.5 + 82.36, 0.061111 * 2742.5 + 82.36]) {
    const p = sphere(58.8 * 0.061111 * S * 1.06);
    p.position.copy(vers3D(cx, 0.061111 * -657.5 + 54));
    logo.pointsMot.push(p);
    gLogo.add(p);
  }
  ombrer(gLogo);
})();
const POINT_SIGNE_Y = logo.point.position.y;
const POINTS_MOT_Y = logo.pointsMot[0].position.y;

// ------------------------------------------------------------------ pièces
const GRAVURE_SCEAU = TX.texGravure(SIGNE, '0147');
const GRAVURE = TX.texGravure(SIGNE, null);
function creerPiece(r, ep, gravure, poli = false) {
  const tranche = new THREE.MeshStandardMaterial({ color: 0xd4b066, metalness: 1, roughness: 0.34, envMapIntensity: 1.5 });
  const face = new THREE.MeshStandardMaterial({ color: 0xe6c47c, metalness: 1, roughness: poli ? 0.17 : 0.24, envMapIntensity: 1.65, bumpMap: gravure, bumpScale: 2.2 });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, ep * 0.86, 128, 1), [tranche, face, face]));
  for (const s of [1, -1]) {
    const tore = new THREE.Mesh(new THREE.TorusGeometry(r - ep * 0.07, ep * 0.07, 10, 128), tranche);
    tore.rotation.x = PI / 2;
    tore.position.y = s * ep * 0.43;
    g.add(tore);
  }
  return ombrer(g);
}
// Une pièce orientable : extérieur (position, précession) > milieu (inclinaison) > intérieur (rotation propre)
function pieceArticulee(r, ep, gravure, poli) {
  const ext = new THREE.Group(), mil = new THREE.Group(), int = new THREE.Group();
  ext.add(mil); mil.add(int); int.add(creerPiece(r, ep, gravure, poli));
  return { ext, mil, int, r, ep, etat: { x: 0, y: 0, z: 0, prec: 0, incl: 0, rot: 0, s: 1 } };
}
function poserPiece(p) {
  const e = p.etat;
  p.ext.position.set(e.x, e.y, e.z);
  p.ext.rotation.set(0, e.prec, 0);
  p.mil.rotation.set(e.incl, 0, 0);
  p.int.rotation.set(0, e.rot, 0);
  p.ext.scale.setScalar(e.s);
}

// ------------------------------------------------------------------ plan 2 : la pièce qui roule
const gPiece = new THREE.Group();
scene.add(gPiece);
const roulante = pieceArticulee(1.15, 0.22, GRAVURE, true);
gPiece.add(roulante.ext);
const ombreRoulante = ombre(1.3, 0.5, 0.45);
gPiece.add(ombreRoulante);

// ------------------------------------------------------------------ plan 3 : la ville et le radar
const gVille = new THREE.Group();
scene.add(gVille);
const socle = new THREE.Mesh(new THREE.CylinderGeometry(R_VILLE + 0.45, R_VILLE + 0.55, 0.3, 128), MAT.socle);
socle.position.y = 0.15;
gVille.add(socle);
const anneau = new THREE.Mesh(new THREE.TorusGeometry(R_VILLE + 0.47, 0.045, 12, 160), MAT.laiton);
anneau.rotation.x = PI / 2;
anneau.position.y = 0.31;
gVille.add(anneau);
const statiques = [], parcs = [], arbres = [];
const batRetenus = new Map();
for (const b of VILLE.bats) {
  if (b.parc) {
    const g = new THREE.BoxGeometry(b.w + 0.2, 0.05, b.p + 0.2);
    g.translate(b.x, 0.325, b.z);
    parcs.push(g);
    if (b.arbre) {
      const s = new THREE.SphereGeometry(0.19, 14, 10);
      s.translate(b.x, 0.56, b.z);
      arbres.push(s);
    }
    continue;
  }
  const g = geoAO(new THREE.BoxGeometry(b.w, b.h, b.p), b.h);
  if (b.retenu) {
    const mat = MAT.blanc.clone();
    const m = new THREE.Mesh(g, mat);
    m.position.set(b.x, 0.3 + b.h / 2, b.z);
    gVille.add(m);
    const onde = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.025, 8, 64), new THREE.MeshBasicMaterial({ color: 0xd9b86e, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    onde.rotation.x = PI / 2;
    onde.position.set(b.x, 0.33, b.z);
    gVille.add(onde);
    batRetenus.set(b, { m, mat, onde });
  } else {
    g.translate(b.x, 0.3 + b.h / 2, b.z);
    statiques.push(g);
  }
}
gVille.add(new THREE.Mesh(mergeGeometries(statiques), MAT.blanc));
gVille.add(new THREE.Mesh(mergeGeometries(parcs), MAT.parc));
if (arbres.length) gVille.add(new THREE.Mesh(mergeGeometries(arbres), MAT.arbre));
ombrer(gVille);
const pivotRadar = new THREE.Group();
pivotRadar.position.y = 0.33;
gVille.add(pivotRadar);
const faisceau = new THREE.Mesh(new THREE.CircleGeometry(R_VILLE + 0.42, 96, 0, RADAR.ouverture), new THREE.MeshBasicMaterial({ map: TX.texBalayage(RADAR.ouverture), transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }));
faisceau.rotation.x = -PI / 2;
faisceau.renderOrder = 2;
pivotRadar.add(faisceau);
const bord = new THREE.Mesh(new THREE.BoxGeometry(R_VILLE + 0.4, 0.1, 0.075), new THREE.MeshBasicMaterial({ color: 0xe8c983, transparent: true, opacity: 0, toneMapped: false }));
bord.geometry.translate((R_VILLE + 0.4) / 2, 0, 0);
bord.rotation.y = RADAR.ouverture;
pivotRadar.add(bord);
const heros = batRetenus.get(HEROS);
const HEROS_HAUT = new THREE.Vector3(HEROS.x, 0.3 + HEROS.h + 0.22, HEROS.z);

// ------------------------------------------------------------------ plans 4 et 8 : le carnet et la fiche
const gCarnet = new THREE.Group();
scene.add(gCarnet);
const CARNET_POS = new THREE.Vector3(12.5, 0, -9.5);
gCarnet.position.copy(CARNET_POS);
gCarnet.rotation.y = -0.18;
const dos = new THREE.Mesh(new RoundedBoxGeometry(4.4, 0.14, 6.0, 4, 0.06), MAT.ardoise);
dos.position.y = 0.07;
const pages = new THREE.Mesh(new RoundedBoxGeometry(4.12, 0.42, 5.72, 4, 0.05), MAT.papier);
pages.position.y = 0.14 + 0.21;
const page = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 5.6), new THREE.MeshStandardMaterial({ map: TX.texPage(), roughness: 0.85, envMapIntensity: 0.45 }));
page.rotation.x = -PI / 2;
page.position.y = 0.562;
gCarnet.add(dos, pages, page);
const charniere = new THREE.Group();
charniere.position.set(-2.2, 0.34, 0);
gCarnet.add(charniere);
const couverture = new THREE.Mesh(new RoundedBoxGeometry(4.4, 0.14, 6.0, 4, 0.06), MAT.ardoise);
couverture.position.set(2.2, 0.27, 0);
charniere.add(couverture);
const signeCouverture = new THREE.Group();
for (const t of logo.tiges) signeCouverture.add(new THREE.Mesh(t.geometry, MAT.laitonPoli).translateX(t.position.x));
signeCouverture.add(new THREE.Mesh(logo.delie.geometry, MAT.laitonPoli).translateX(logo.delie.position.x).translateY(logo.delie.position.y));
signeCouverture.children[2].rotation.z = logo.delie.rotation.z;
const pointCouv = new THREE.Mesh(logo.point.geometry, MAT.laitonPoli);
pointCouv.position.copy(logo.point.position);
signeCouverture.add(pointCouv);
signeCouverture.rotation.x = -PI / 2;
signeCouverture.scale.setScalar(0.62);
signeCouverture.position.set(2.2 + 4.38 * 0.62, 0.355, 0.62 * 1.1);
charniere.add(signeCouverture);
// la sangle de laiton (fermoir)
const sangle = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.05, 6.16, 2, 0.02), MAT.laitonPoli);
sangle.position.set(1.55, 0.715, 0);
gCarnet.add(sangle);
gCarnet.add(ombre(3.0, 3.6, 0.42));
ombrer(gCarnet);
// la fiche
const fiche = new THREE.Group();
const ficheCorps = new THREE.Mesh(new RoundedBoxGeometry(3.3, 0.06, 1.93, 2, 0.025), MAT.papier);
const ficheFace = new THREE.Mesh(new THREE.PlaneGeometry(3.25, 1.9), new THREE.MeshStandardMaterial({ map: TX.texFiche(), roughness: 0.8, envMapIntensity: 0.45 }));
ficheFace.rotation.x = -PI / 2;
ficheFace.position.y = 0.031;
fiche.add(ficheCorps, ficheFace);
ombrer(fiche);
scene.add(fiche);
const ficheEtat = { x: HEROS_HAUT.x, y: HEROS_HAUT.y, z: HEROS_HAUT.z, rx: 0, ry: 0, rz: 0, s: 0.0001, vol: 0 };
const FICHE_DEST = new THREE.Vector3(0.1, 0.62, 0.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.18).add(CARNET_POS);

// ------------------------------------------------------------------ plan 5 : le téléphone et le guide d'appel
const gTel = new THREE.Group();
scene.add(gTel);
const corpsTel = new THREE.Mesh(new RoundedBoxGeometry(3.1, 0.3, 6.3, 6, 0.36), MAT.cadre);
corpsTel.position.y = 0.15;
const ecranGuide = TX.texTelephone('guide'), ecranSuivante = TX.texTelephone('suivante');
const matEcran = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: ecranGuide, roughness: 0.16, metalness: 0, envMapIntensity: 0.35 });
const ecran = new THREE.Mesh(new THREE.PlaneGeometry(2.86, 5.94), matEcran);
ecran.rotation.x = -PI / 2;
ecran.position.y = 0.302;
gTel.add(corpsTel, ecran, ombre(2.2, 3.8, 0.45));
// le cadran du chronomètre, posé au sol autour du téléphone
const RC = 3.75;
const cadran = new THREE.Mesh(new THREE.TorusGeometry(RC, 0.05, 10, 200), MAT.laiton);
cadran.rotation.x = PI / 2;
cadran.position.y = 0.05;
gTel.add(cadran);
const graduations = [];
for (let k = 0; k < 60; k++) {
  const long = k % 5 === 0 ? 0.42 : 0.2;
  const g = new THREE.BoxGeometry(long, 0.04, k % 5 === 0 ? 0.06 : 0.035);
  g.translate(RC - 0.25 - long / 2, 0.03, 0);
  g.rotateY((k / 60) * 2 * PI);
  graduations.push(g);
}
gTel.add(new THREE.Mesh(mergeGeometries(graduations), MAT.laiton));
const perle = new THREE.Mesh(new THREE.SphereGeometry(0.17, 32, 20), MAT.laitonPoli);
perle.position.y = 0.12;
gTel.add(perle);
// pastilles de réponse et bulle
function plaque(tex, w, h) {
  const g = new THREE.Group();
  const corps = new THREE.Mesh(new RoundedBoxGeometry(w, 0.06, h, 3, 0.025), MAT.papier);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.985, h * 0.97), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.8, envMapIntensity: 0.45 }));
  face.rotation.x = -PI / 2;
  face.position.y = 0.032;
  g.add(corps, face);
  g.userData.face = face;
  return ombrer(g);
}
const pastilles = [['Oui'], ['Pas le temps'], ['Déjà équipé']].map(([l], i) => {
  const p = plaque(TX.texPastille(l), 2.3, 0.79);
  p.userData.texNormale = p.userData.face.material.map;
  p.userData.texActive = TX.texPastille(l, true);
  p.position.set(1.0, 1.9 + i * 0.62, -0.5 - i * 0.62);
  p.scale.setScalar(0.0001);
  gTel.add(p);
  return p;
});
const bulle = plaque(TX.texBulle(), 4.0, 1.09);
bulle.position.set(-0.9, 3.55, -2.0);
bulle.scale.setScalar(0.0001);
gTel.add(bulle);

// ------------------------------------------------------------------ plan 6 : le formulaire et le sceau
const gDoc = new THREE.Group();
scene.add(gDoc);
const feuille = new THREE.Mesh(new RoundedBoxGeometry(5.2, 0.05, 7.0, 2, 0.02), MAT.papier);
feuille.position.y = 0.025;
const feuilleFace = new THREE.Mesh(new THREE.PlaneGeometry(5.16, 6.95), new THREE.MeshStandardMaterial({ map: TX.texDocument(), roughness: 0.85, envMapIntensity: 0.45 }));
feuilleFace.rotation.x = -PI / 2;
feuilleFace.position.y = 0.0515;
gDoc.add(feuille, feuilleFace, ombre(3.2, 4.1, 0.35));
// la coche d'accord, en relief
const formeCoche = new THREE.Shape([new THREE.Vector2(-0.16, 0.0), new THREE.Vector2(-0.05, -0.12), new THREE.Vector2(0.18, 0.16), new THREE.Vector2(0.14, 0.2), new THREE.Vector2(-0.05, -0.04), new THREE.Vector2(-0.12, 0.04)]);
const cocheMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(formeCoche, { depth: 0.04, bevelEnabled: false }), MAT.encre);
cocheMesh.rotation.x = -PI / 2;
cocheMesh.position.set(-2.04, 0.06, 1.06);
cocheMesh.scale.setScalar(0.0001);
gDoc.add(cocheMesh);
// le soulignement du rappel souhaité
const souligne = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.012, 0.035), MAT.encre);
souligne.geometry.translate(1.3, 0, 0);
souligne.position.set(-2.2, 0.058, -1.92);
souligne.scale.x = 0.0001;
gDoc.add(souligne);
const sceau = pieceArticulee(1.0, 0.26, GRAVURE_SCEAU, true);
gDoc.add(sceau.ext);
const SCEAU_POS = new THREE.Vector3(0, 0.05 + 0.13, 2.35);
const onde = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.014, 8, 128), new THREE.MeshBasicMaterial({ color: 0xc9a55a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
onde.rotation.x = PI / 2;
onde.position.set(0, 0.06, 2.35);
gDoc.add(onde);
const ombreSceau = ombre(1.25, 1.25, 0);
ombreSceau.position.set(0, 0.056, 2.35);
gDoc.add(ombreSceau);

// ------------------------------------------------------------------ plan 7 : le chemin de l'argent
const gChemin = new THREE.Group();
scene.add(gChemin);
const STATIONS = [0, 1, 2, 3, 4].map((k) => {
  const h = 0.35 + k * 0.42;
  return { x: -4.6 + k * 2.3, z: 4.6 - k * 2.3, h, haut: h + 0.06 };
});
for (const s of STATIONS) {
  const g = geoAO(new THREE.CylinderGeometry(0.86, 0.9, s.h, 72), s.h, 0.8);
  const m = new THREE.Mesh(g, MAT.blanc);
  m.position.set(s.x, s.h / 2, s.z);
  gChemin.add(m);
  const liseré = new THREE.Mesh(new THREE.TorusGeometry(0.87, 0.022, 8, 96), MAT.laiton);
  liseré.rotation.x = PI / 2;
  liseré.position.set(s.x, s.h, s.z);
  gChemin.add(liseré);
}
const rail = new THREE.CatmullRomCurve3(STATIONS.map((s) => new THREE.Vector3(s.x, s.h + 0.03, s.z)));
gChemin.add(new THREE.Mesh(new THREE.TubeGeometry(rail, 120, 0.028, 8, false), MAT.laiton));
const plateau = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.62, 0], [0.7, 0.08], [0.72, 0.1], [0.66, 0.1], [0.6, 0.03], [0, 0.03]].map(([x, y]) => new THREE.Vector2(x, y)), 72), MAT.laitonPoli);
plateau.position.set(STATIONS[4].x, STATIONS[4].h, STATIONS[4].z);
gChemin.add(plateau);
ombrer(gChemin);
const piecesChemin = [0, 1, 2].map(() => {
  const p = pieceArticulee(0.46, 0.11, GRAVURE, false);
  p.etat.s = 0.0001;
  gChemin.add(p.ext);
  return p;
});

// ------------------------------------------------------------------ la chronologie
const tl = gsap.timeline({ paused: true });
const $ = (id) => document.getElementById(id);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const etat = { compteur: 0, ecran: 0, nuit: 0, reflet: 0 };

function titre(id, t, sortie) {
  const el = $(id);
  tl.set(el, { opacity: 1, y: 0, filter: 'blur(0px)' }, t);
  tl.set(el.querySelectorAll('.m > span'), { yPercent: 140 }, 0);
  tl.fromTo(el.querySelectorAll('.m > span'), { yPercent: 140 }, { yPercent: 0, duration: 0.62, ease: 'expo.out', stagger: 0.07, immediateRender: false }, t);
  if (sortie) tl.to(el, { opacity: 0, y: -14, filter: 'blur(8px)', duration: 0.32, ease: 'power2.in' }, sortie);
}
function legende(id, t, sortie) {
  tl.fromTo($(id), { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out', immediateRender: false }, t);
  if (sortie) tl.to($(id), { opacity: 0, duration: 0.3, ease: 'power2.in' }, sortie);
}
// Coup de fouet : la caméra file, l'image se brouille dans le sens du mouvement, puis le plan suivant arrive lancé
function fouet(tc, sens = 1, amp = 0.55) {
  tl.set(canvas, { filter: 'url(#fouet)' }, tc - 0.26);
  tl.fromTo('#fouetFlou', { attr: { stdDeviation: '0 0' } }, { attr: { stdDeviation: '70 0' }, duration: 0.26, ease: 'power2.in', immediateRender: false }, tc - 0.26);
  tl.fromTo(rig, { dAz: 0 }, { dAz: sens * amp, duration: 0.26, ease: 'power2.in', immediateRender: false }, tc - 0.26);
  tl.set(rig, { dAz: -sens * amp }, tc);
  tl.to(rig, { dAz: 0, duration: 0.42, ease: 'power3.out' }, tc);
  tl.to('#fouetFlou', { attr: { stdDeviation: '0 0' }, duration: 0.42, ease: 'power3.out' }, tc);
  tl.set(canvas, { filter: 'none' }, tc + 0.43);
}

// ---------- plan 1 : le signe se lève, le mot suit (0 à 5 s)
tl.set(rig, { tx: logo.point.position.x + 0.2, ty: 1.0, tz: 0, dist: 10.5, el: 0.16, az: -0.32, fov: 22, decal: 0 }, 0);
if (P) tl.set(rig, { k: 2.55, azP: 0, decalY: 0 }, 0);
for (const m of [...logo.tiges, ...logo.lettres]) tl.set(m.position, { y: -2.6 }, 0);
tl.set(logo.delie.scale, { x: 0.0001 }, 0);
tl.set(logo.point.position, { y: POINT_SIGNE_Y + 1.5 }, 0);
tl.set(logo.point.scale, { x: 0.0001, y: 0.0001, z: 0.0001 }, 0);
tl.set(logo.point.scale, { x: 1, y: 1, z: 1 }, 0.72);
for (const p of logo.pointsMot) tl.set(p.position, { y: POINTS_MOT_Y + 1.6 }, 0);
tl.set(logo.pointsMot.map((p) => p.scale), { x: 0.0001, y: 0.0001, z: 0.0001 }, 0);
tl.to(logo.tiges[0].position, { y: 0, duration: 0.8, ease: 'expo.out' }, 0.1);
tl.to(logo.tiges[1].position, { y: 0, duration: 0.8, ease: 'expo.out' }, 0.24);
tl.to(logo.delie.scale, { x: 1, duration: 0.3, ease: 'power3.out' }, 0.62);
tl.to(logo.point.position, { y: POINT_SIGNE_Y, duration: 0.23, ease: 'power3.in' }, 0.72);
tl.to(rig, { tx: 0, ty: 1.05, dist: 37, el: 0.15, az: 0, fov: 18, duration: 2.3, ease: 'power3.inOut' }, 0.35);
logo.lettres.forEach((m, i) => tl.to(m.position, { y: 0, duration: 0.7, ease: 'expo.out' }, 1.2 + i * 0.075));
logo.pointsMot.forEach((p, i) => {
  tl.set(p.scale, { x: 1, y: 1, z: 1 }, 2.15 + i * 0.15);
  tl.to(p.position, { y: POINTS_MOT_Y, duration: 0.23, ease: 'power3.in' }, 2.15 + i * 0.15);
});
legende('l1', 2.9, 4.45);
tl.to(rig, { dist: 35, duration: 1.6, ease: 'none' }, 3.1);
fouet(T.promesse, 1);

// ---------- plan 2 : la promesse (5 à 9 s)
tl.set(rig, { tx: 0, ty: 2.35, tz: 0, dist: 30, el: 0.07, az: 0, fov: 18 }, T.promesse);
if (P) tl.set(rig, { k: 2.1, ty: 1.2 }, T.promesse);
const R2 = roulante.r;
const ROULE0 = P ? -4.6 : -10;
tl.set(roulante.etat, { x: ROULE0, y: R2, z: 0, incl: PI / 2, prec: 0, rot: 0, s: 1 }, 0);
tl.to(roulante.etat, { x: -0.5, rot: (-0.5 - ROULE0) / R2, duration: 2.9, ease: 'power1.out' }, T.promesse);
tl.to(roulante.etat, { incl: 0, duration: 0.6, ease: 'power2.in' }, 7.85);
tl.to(roulante.etat, { prec: 5 * PI, duration: 0.6, ease: 'power3.in' }, 7.85);
['m1', 'm2', 'm3'].forEach((id, i) => {
  const t0 = T.promesse + i;
  tl.set($(id), { opacity: 1, filter: 'blur(0px)' }, t0);
  tl.fromTo($(id).querySelectorAll('span'), { yPercent: 105 }, { yPercent: 0, duration: 0.5, ease: 'expo.out', stagger: 0.022, immediateRender: false }, t0);
  tl.to($(id), { opacity: 0, filter: 'blur(10px)', duration: 0.18, ease: 'power2.in' }, t0 + 0.82);
});
tl.set($('m4'), { opacity: 1, filter: 'blur(0px)' }, 8.0);
tl.fromTo($('m4').querySelectorAll('span'), { yPercent: 105 }, { yPercent: 0, duration: 0.5, ease: 'expo.out', stagger: 0.022, immediateRender: false }, 8.0);
tl.fromTo($('m4or'), { backgroundPosition: '100% 0' }, { backgroundPosition: '0% 0', duration: 0.8, ease: 'power2.inOut', immediateRender: false }, 8.05);
tl.to($('m4'), { opacity: 0, filter: 'blur(10px)', duration: 0.2, ease: 'power2.in' }, 8.72);
fouet(T.radar, 1);

// ---------- plan 3 : le radar sur la ville (9 à 15 s)
tl.set(rig, { tx: 0, ty: 0.9, tz: 0, dist: 60, el: 0.9, az: PI / 4 - 0.45, fov: 16, decal: 0 }, T.radar);
if (P) tl.set(rig, { k: 1.72, ty: 0.4, decalY: -130 }, T.radar);
tl.to(rig, { el: ISO, az: PI / 4, dist: 56, duration: 1.7, ease: 'power3.inOut' }, T.radar + 0.05);
tl.to(rig, { az: PI / 4 + 0.16, dist: 52, duration: 3.3, ease: 'none' }, T.radar + 1.75);
tl.to([faisceau.material, bord.material], { opacity: 1, duration: 0.4, ease: 'power2.out' }, RADAR.debut - 0.2);
tl.to([faisceau.material, bord.material], { opacity: 0, duration: 0.5, ease: 'power2.in' }, RADAR.debut + RADAR.duree);
const LAITON = new THREE.Color(0xe0be78);
for (const [b, o] of batRetenus) {
  const ti = instantAllumage(b);
  tl.to(o.m.position, { y: o.m.position.y + 0.22, duration: 0.4, ease: 'power3.out' }, ti);
  tl.to(o.mat.color, { r: LAITON.r, g: LAITON.g, b: LAITON.b, duration: 0.35, ease: 'power2.out' }, ti);
  tl.to(o.mat, { metalness: 1, roughness: 0.27, envMapIntensity: 1.5, duration: 0.35, ease: 'power2.out' }, ti);
  tl.fromTo(o.onde.scale, { x: 0.3, y: 0.3, z: 0.3 }, { x: 2.4, y: 2.4, z: 2.4, duration: 0.9, ease: 'power2.out', immediateRender: false }, ti);
  tl.fromTo(o.onde.material, { opacity: 0.95 }, { opacity: 0, duration: 0.9, ease: 'power2.in', immediateRender: false }, ti);
}
titre('t3', 10.35, 14.0);
tl.fromTo(etat, { compteur: 0 }, { compteur: 137, duration: 3.4, ease: 'power1.out', immediateRender: false }, 10.5);
legende('l3', 10.8, 14.0);
tl.set($('mention'), { opacity: 1 }, T.radar + 0.6);
tl.set($('mention'), { opacity: 0 }, T.liberte - 0.4);
// la caméra plonge vers l'entreprise « héros »
tl.to(rig, { tx: HEROS_HAUT.x, ty: HEROS_HAUT.y, tz: HEROS_HAUT.z, dist: 30, el: 0.7, az: PI / 4 + 0.05, duration: 1.15, ease: 'power3.inOut' }, 13.85);

// ---------- plan 4 : la fiche vole jusqu'au carnet (15 à 19 s)
tl.set(ficheEtat, { x: HEROS_HAUT.x, y: HEROS_HAUT.y, z: HEROS_HAUT.z, s: 0.0001, vol: 0, ry: 0, rx: 0 }, 0);
tl.to(ficheEtat, { s: 1, y: HEROS_HAUT.y + 1.2, duration: 0.45, ease: 'back.out(1.2)' }, T.carnet);
tl.to(ficheEtat, { vol: 1, duration: 1.15, ease: 'power2.inOut' }, T.carnet + 0.45);
tl.to(ficheEtat, { ry: -0.3 + 2 * PI, duration: 1.15, ease: 'power2.inOut' }, T.carnet + 0.45);
tl.to(rig, { tx: CARNET_POS.x - 1.4, ty: 1.9, tz: CARNET_POS.z + 0.5, dist: 38, el: 0.86, az: 0.62, duration: 1.6, ease: 'power2.inOut' }, T.carnet + 0.1);
if (P) tl.to(rig, { k: 2.35, decalY: -40, duration: 1.6, ease: 'power2.inOut' }, T.carnet + 0.1);
titre('t4', 16.2, 18.45);
legende('l4', 16.5, 18.45);
tl.to(rig, { dist: 36, duration: 2.0, ease: 'none' }, 16.7);
fouet(T.session, 1);

// ---------- plan 5 : la session d'appels (19 à 25 s)
tl.set(rig, { tx: 0.3, ty: 1.4, tz: -0.4, dist: 33, el: ISO, az: PI / 4, fov: 16, decal: 0 }, T.session);
if (P) tl.set(rig, { k: 2.05, ty: 1.9, decalY: -210 }, T.session);
tl.to(rig, { az: PI / 4 + 0.2, dist: 31, duration: 5.6, ease: 'none' }, T.session);
pastilles.forEach((p, i) => tl.to(p.scale, { x: 1, y: 1, z: 1, duration: 0.45, ease: 'back.out(1.4)' }, 20.0 + i * 0.12));
tl.set(pastilles[1].userData.face.material, { map: pastilles[1].userData.texActive }, 21.0);
tl.to(pastilles[1].position, { x: 1.6, y: pastilles[1].position.y + 0.2, duration: 0.3, ease: 'power3.out' }, 21.0);
tl.to(bulle.scale, { x: 1, y: 1, z: 1, duration: 0.5, ease: 'back.out(1.3)' }, 21.5);
tl.to([...pastilles.map((p) => p.scale), bulle.scale], { x: 0.0001, y: 0.0001, z: 0.0001, duration: 0.3, ease: 'power2.in', stagger: 0.04 }, 22.75);
tl.set(etat, { ecran: 1 }, 23.3);
titre('t5', 19.55, 24.45);
legende('l5', 19.85, 24.45);
fouet(T.sceau, 1);

// ---------- plan 6 : le sceau (25 à 33 s)
tl.set(rig, { tx: 0, ty: 0, tz: 0.6, dist: 34, el: 0.92, az: 0.55, fov: 16, decal: 0 }, T.sceau);
if (P) tl.set(rig, { k: 1.55, decalY: -90 }, T.sceau);
tl.to(rig, { dist: 30, duration: 2.4, ease: 'power1.out' }, T.sceau);
tl.to(cocheMesh.scale, { x: 1, y: 1, z: 1, duration: 0.35, ease: 'back.out(2)' }, 25.4);
tl.to(souligne.scale, { x: 1, duration: 0.4, ease: 'power3.out' }, 26.0);
tl.set(sceau.etat, { x: SCEAU_POS.x, y: 9, z: SCEAU_POS.z, incl: 0, prec: 0, rot: PI / 2 + 0.9, s: 0.0001 }, 0);
tl.set(sceau.etat, { s: 1 }, IMPACT_SCEAU - 0.72);
tl.to(sceau.etat, { y: SCEAU_POS.y, duration: 0.7, ease: 'power3.in' }, IMPACT_SCEAU - 0.7);
tl.to(sceau.etat, { rot: PI / 2, duration: 0.7, ease: 'power2.out' }, IMPACT_SCEAU - 0.7);
tl.to(ombreSceau.material, { opacity: 0.55, duration: 0.7, ease: 'power3.in' }, IMPACT_SCEAU - 0.7);
tl.fromTo(onde.scale, { x: 1.05, y: 1.05, z: 1.05 }, { x: 3.2, y: 3.2, z: 3.2, duration: 0.7, ease: 'power3.out', immediateRender: false }, IMPACT_SCEAU);
tl.fromTo(onde.material, { opacity: 0.9 }, { opacity: 0, duration: 0.7, ease: 'power2.in', immediateRender: false }, IMPACT_SCEAU);
// secousse
[[10, -6], [-8, 5], [5, -3], [-2, 2], [0, 0]].forEach(([x, y], i) => tl.to(rig, { secX: x, secY: y, duration: 0.05, ease: 'none' }, IMPACT_SCEAU + i * 0.05));
// la caméra se rapproche, le sceau se relève vers elle, une bande de lumière le traverse
tl.to(rig, { tx: SCEAU_POS.x, ty: 1.4, tz: SCEAU_POS.z, dist: 15.5, el: 0.11, az: 0.42, fov: 20, duration: 2.4, ease: 'power3.inOut' }, IMPACT_SCEAU + 0.35);
tl.to(sceau.etat, { y: 1.42, incl: 1.36, prec: 0.42, duration: 1.6, ease: 'power3.inOut' }, IMPACT_SCEAU + 0.6);
tl.to(ombreSceau.material, { opacity: 0.25, duration: 1.6 }, IMPACT_SCEAU + 0.6);
tl.fromTo(etat, { reflet: 0 }, { reflet: 1, duration: 1.8, ease: 'power1.inOut', immediateRender: false }, 28.9);
titre('t6', 28.3, 32.45);
legende('l6', 28.6, 32.45);
tl.to(rig, { az: 0.5, dist: 14.8, duration: 2.0, ease: 'none' }, 30.4);
fouet(T.argent, 1);

// ---------- plan 7 : le chemin de l'argent (33 à 41 s)
tl.set(rig, { tx: 0.2, ty: 1.1, tz: 0.2, dist: 44, el: 0.5, az: PI / 4, fov: 16, decal: 0 }, T.argent);
if (P) tl.set(rig, { k: 1.6, azP: -PI / 2 + 0.3, el: 0.42, ty: 0.9, decalY: -40 }, T.argent);
tl.to(rig, { dist: 41, az: PI / 4 - 0.06, duration: 7.6, ease: 'none' }, T.argent);
piecesChemin.forEach((p, i) => {
  const s0 = STATIONS[0];
  tl.set(p.etat, { x: s0.x, y: s0.haut + p.ep / 2 + 2.2, z: s0.z, s: 1, incl: 0, rot: i * 0.7 }, APPARITIONS_PIECES[i]);
  tl.to(p.etat, { y: s0.haut + p.ep / 2, duration: 0.3, ease: 'power3.in' }, APPARITIONS_PIECES[i]);
});
const hauteurPiece = (st) => st.haut + 0.055;
for (const [ip, de, vers, t0] of SAUTS) {
  const p = piecesChemin[ip], a = STATIONS[de], b = STATIONS[vers];
  const ya = hauteurPiece(a), yb = vers === 4 ? b.h + 0.04 + 0.055 : hauteurPiece(b);
  const sommet = Math.max(ya, yb) + 0.9;
  tl.to(p.etat, { x: b.x, z: b.z, duration: DUREE_SAUT, ease: 'none' }, t0);
  tl.to(p.etat, { y: sommet, duration: DUREE_SAUT * 0.5, ease: 'power2.out' }, t0);
  tl.to(p.etat, { y: yb, duration: DUREE_SAUT * 0.5, ease: 'power2.in' }, t0 + DUREE_SAUT * 0.5);
  tl.to(p.etat, { incl: `+=${2 * PI}`, duration: DUREE_SAUT, ease: 'power1.inOut' }, t0);
}
tl.set('.etiq', { xPercent: -50 }, 0);
tl.fromTo('.etiq', { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.4, stagger: 0.07, ease: 'power3.out', immediateRender: false }, 33.3);
tl.to('.etiq', { opacity: 0, duration: 0.3 }, 40.4);
if (P) tl.set('#montant', { xPercent: 0, yPercent: -50, transformOrigin: '0% 50%' }, 0);
tl.fromTo('#montant', { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.6)', immediateRender: false }, 35.45);
tl.fromTo('#montant', { backgroundPosition: '100% 0' }, { backgroundPosition: '0% 0', duration: 0.9, ease: 'power2.inOut', immediateRender: false }, 35.5);
tl.to('#montant', { opacity: 0, duration: 0.3 }, 40.4);
titre('t7', 33.6, 37.3);
legende('l7', 34.0, 40.4);
tl.fromTo('#notif', { opacity: 0, y: -120 }, { opacity: 1, y: 0, duration: 0.55, ease: 'expo.out', immediateRender: false }, 37.6);
// en vertical, la notification prend la place du montant, qui s'efface juste avant
if (P) tl.to('#montant', { opacity: 0, duration: 0.25, ease: 'power2.in' }, 37.35);
tl.to('#notif', { opacity: 0, y: -40, duration: 0.35, ease: 'power2.in' }, 40.2);
fouet(T.liberte, 1);

// ---------- plan 8 : le carnet se ferme (41 à 46 s)
tl.set(rig, { tx: CARNET_POS.x, ty: 0.4, tz: CARNET_POS.z, dist: 30, el: 0.74, az: 0.72, fov: 16, decal: 520 }, T.liberte);
if (P) tl.set(rig, { k: 2.2, azP: 0, decal: 0, decalY: 110 }, T.liberte);
tl.set(sangle.position, { y: 2.2 }, 0);
tl.set(sangle.rotation, { x: 0.5 }, 0);
tl.to(sangle.position, { y: 0.715, duration: 0.42, ease: 'power3.in' }, 41.18);
tl.to(sangle.rotation, { x: 0, duration: 0.42, ease: 'power3.in' }, 41.18);
tl.to(rig, { dist: 27, duration: 4.0, ease: 'none' }, T.liberte);
['t8a', 't8b', 't8c'].forEach((id, i) => titre(id, 41.7 + i * 0.75, 45.15));
// plongée dans la couverture, puis la nuit
tl.to(rig, { tx: CARNET_POS.x + 0.5, ty: 0.6, tz: CARNET_POS.z + 0.2, dist: 1.6, el: 1.2, fov: 30, decal: 0, duration: 0.8, ease: 'power3.in' }, 45.2);
tl.to('#nuit', { opacity: 1, duration: 0.3, ease: 'power2.in' }, 45.7);
if (P) tl.to(rig, { decalY: 0, duration: 0.8, ease: 'power3.in' }, 45.2);

// ---------- plan 9 : la fin, de nuit (46 à 52 s)
tl.set(etat, { nuit: 1 }, T.fin);
tl.set(rig, { tx: 0, ty: 1.45, tz: 0, dist: 46, el: 0.06, az: 0, fov: 16, decal: 0 }, T.fin);
if (P) tl.set(rig, { k: 2.45, ty: 1.2, decalY: 0 }, T.fin);
tl.to(rig, { dist: 43, duration: 6, ease: 'none' }, T.fin);
for (const m of [...logo.tiges, ...logo.lettres]) tl.set(m.position, { y: -2.6 }, T.fin);
tl.set(logo.delie.scale, { x: 0.0001 }, T.fin);
for (const p of logo.pointsMot) tl.set(p.position, { y: POINTS_MOT_Y + 1.6 }, T.fin);
tl.set(logo.point.position, { y: POINT_SIGNE_Y + 1.6 }, T.fin);
tl.to(logo.point.position, { y: POINT_SIGNE_Y, duration: 0.6, ease: 'power2.inOut' }, 46.1);
logo.tiges.forEach((m, i) => tl.to(m.position, { y: 0, duration: 0.7, ease: 'expo.out' }, 46.15 + i * 0.1));
tl.to(logo.delie.scale, { x: 1, duration: 0.3, ease: 'power3.out' }, 46.6);
logo.lettres.forEach((m, i) => tl.to(m.position, { y: 0, duration: 0.65, ease: 'expo.out' }, 46.7 + i * 0.07));
logo.pointsMot.forEach((p, i) => tl.to(p.position, { y: POINTS_MOT_Y, duration: 0.22, ease: 'power3.in' }, 47.18 + i * 0.15));
tl.fromTo('#rosace', { opacity: 0 }, { opacity: 0.42, duration: 1.2, ease: 'power2.out', immediateRender: false }, 46.0);
tl.fromTo('#rosace', { rotation: 0 }, { rotation: 14, duration: 6, ease: 'none', immediateRender: false }, 46.0);
tl.fromTo('#slogan', { opacity: 0, filter: 'blur(12px)', y: 16 }, { opacity: 1, filter: 'blur(0px)', y: 0, duration: 0.9, ease: 'power3.out', immediateRender: false }, 48.0);
tl.fromTo('#cta', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', immediateRender: false }, 49.4);
$$('.st').forEach((el) => {
  tl.set(el, { opacity: 1 }, Number(el.dataset.debut));
  tl.set(el, { opacity: 0 }, Number(el.dataset.fin));
});
tl.set({}, {}, DUREE);

// ------------------------------------------------------------------ rendu d'une image
const etiquettes = $$('.etiq');
const montant = $('montant');
const compteur = $('compteur');
const v = new THREE.Vector3();
function projeter(x, y, z) {
  v.set(x, y, z).project(cam);
  return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
}
function rendre() {
  const t = tl.time();
  const nuit = etat.nuit > 0.5;
  gLogo.visible = t < T.promesse || t >= T.fin;
  gPiece.visible = t >= T.promesse && t < T.radar;
  gVille.visible = t >= T.radar && t < T.session;
  gCarnet.visible = (t >= 13.8 && t < T.session) || (t >= T.liberte && t < T.fin);
  fiche.visible = t >= T.carnet && t < T.session;
  gTel.visible = t >= T.session && t < T.sceau;
  gDoc.visible = t >= T.sceau && t < T.argent;
  gChemin.visible = t >= T.argent && t < T.liberte;
  // jour ou nuit
  for (const m of [...logo.tiges, ...logo.lettres, logo.delie]) m.material = nuit ? MAT.ivoire : MAT.encre;
  sol.material.opacity = nuit ? 0 : 0.17;
  ciel.intensity = nuit ? 0.35 : 0.55;
  cle.intensity = nuit ? 2.9 : 2.85;
  // carnet ouvert au plan 4, fermé au plan 8
  charniere.rotation.z = t < T.liberte ? PI : 0;
  sangle.visible = t >= T.liberte;
  // radar
  pivotRadar.rotation.y = angleRadar(t);
  // pièce qui roule (plan 2)
  const e2 = roulante.etat;
  e2.y = R2 * Math.sin(e2.incl) + (roulante.ep / 2) * Math.cos(e2.incl);
  poserPiece(roulante);
  ombreRoulante.position.set(e2.x, 0.003, 0);
  // fiche en vol (plan 4) : un arc entre le toit du bâtiment et la page du carnet
  const f = ficheEtat;
  if (f.vol > 0) {
    const a = new THREE.Vector3(HEROS_HAUT.x, HEROS_HAUT.y + 1.2, HEROS_HAUT.z), b = FICHE_DEST;
    const c = a.clone().lerp(b, 0.5);
    c.y += 3.2;
    const u = f.vol, p = a.clone().multiplyScalar((1 - u) * (1 - u)).add(c.multiplyScalar(2 * u * (1 - u))).add(b.clone().multiplyScalar(u * u));
    fiche.position.copy(p);
    fiche.rotation.set(Math.sin(u * PI) * -0.5, f.ry, Math.sin(u * PI) * 0.35);
  } else {
    fiche.position.set(f.x, f.y, f.z);
    fiche.rotation.set(0, f.ry, 0);
  }
  fiche.scale.setScalar(f.s);
  // téléphone : perle du chronomètre, écran
  const ang = -((t - T.session) / 4) * 2 * PI;
  perle.position.set(RC * Math.cos(ang), 0.12, RC * Math.sin(ang));
  matEcran.emissiveMap = etat.ecran > 0.5 ? ecranSuivante : ecranGuide;
  // sceau et pièces du chemin
  poserPiece(sceau);
  sceau.ext.traverse((m) => { if (m.isMesh) m.castShadow = sceau.etat.y < 2.2; });
  piecesChemin.forEach(poserPiece);
  reflet.intensity = etat.reflet > 0 && etat.reflet < 1 ? 60 * Math.sin(etat.reflet * PI) : 0;
  reflet.position.set(SCEAU_POS.x - 3.2 + 6.4 * etat.reflet, 2.6, SCEAU_POS.z + 2.4);
  // caméra et lumières
  appliquerCamera();
  const az = rig.az + rig.dAz + rig.azP;
  const droite = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)), versCam = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
  const cible = new THREE.Vector3(rig.tx, rig.ty, rig.tz);
  cle.position.copy(cible).addScaledVector(droite, -11).addScaledVector(versCam, 4).add(new THREE.Vector3(0, 12, 0));
  cle.target.position.copy(cible);
  cle.target.updateMatrixWorld();
  contre.position.copy(cible).addScaledVector(droite, 8).addScaledVector(versCam, -10).add(new THREE.Vector3(0, 6, 0));
  contre.target.position.copy(cible);
  contre.target.updateMatrixWorld();
  // étiquettes et montant (plan 7)
  if (t >= T.argent - 0.1 && t < T.liberte) {
    STATIONS.forEach((s, k) => {
      const [x, y] = projeter(s.x + 0.62, 0, s.z + 0.62);
      etiquettes[k].style.left = `${x.toFixed(1)}px`;
      etiquettes[k].style.top = `${(y + 18).toFixed(1)}px`;
    });
    const s4 = STATIONS[4];
    // au-dessus de la dernière station en paysage ; à sa droite en vertical, pour laisser le titre libre
    const [mx, my] = P ? projeter(s4.x, s4.h + 0.3, s4.z) : projeter(s4.x, s4.h + 1.05, s4.z);
    montant.style.left = `${(P ? mx + 84 : mx).toFixed(1)}px`;
    montant.style.top = `${my.toFixed(1)}px`;
  }
  compteur.textContent = String(Math.round(etat.compteur));
  renderer.render(scene, cam);
}

window.__timelines = window.__timelines || {};
window.__timelines.main = tl;
tl.eventCallback('onUpdate', rendre);
tl.seek(0);
rendre();
// Les textures écrites en Instrument sont redessinées dès que les polices sont prêtes
document.fonts.ready.then(() => { TX.redessinerTout(); rendre(); });
const rosace = $('rosace');
TX.dessinerRosace(rosace);
