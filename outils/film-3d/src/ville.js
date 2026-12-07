// Données de la ville isométrique du radar : tout est tiré d'un générateur à graine fixe,
// donc chaque rendu redonne exactement la même ville (et les mêmes instants pour les bruitages).
export function prng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export const R_VILLE = 6.2;

export function genererVille() {
  const rnd = prng(20261207);
  const pas = 0.8, taille = 0.6, n = Math.ceil(R_VILLE / pas) + 1;
  const bats = [];
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      if (((i % 4) + 4) % 4 === 0 || ((j % 4) + 4) % 4 === 0) continue; // les rues
      const x = i * pas, z = j * pas, d = Math.hypot(x, z);
      if (d > R_VILLE - 0.55) continue;
      const bloc = Math.floor((i + 100) / 4) * 1000 + Math.floor((j + 100) / 4);
      bats.push({ i, j, x, z, d, bloc });
    }
  }
  const blocs = [...new Set(bats.map((b) => b.bloc))].sort((a, b) => a - b);
  const parcs = new Set(blocs.filter(() => rnd() < 0.16));
  for (const b of bats) {
    b.parc = parcs.has(b.bloc);
    const f = Math.pow(Math.max(0, 1 - b.d / R_VILLE), 1.5);
    b.h = b.parc ? 0.06 : 0.3 + 2.7 * f * (0.3 + 0.7 * Math.pow(rnd(), 1.4)) + 0.14 * rnd();
    b.w = taille * (0.8 + 0.2 * rnd());
    b.p = taille * (0.8 + 0.2 * rnd());
    b.arbre = b.parc && rnd() < 0.55;
    b.angle = Math.atan2(-b.z, b.x);
  }
  // Les entreprises retenues : de jeunes sociétés, plutôt basses, réparties tout autour.
  const cand = bats.filter((b) => !b.parc && b.d > 1.4 && b.h < 1.6);
  const retenus = [];
  const secteurs = 16;
  for (let k = 0; k < secteurs; k++) {
    const a0 = -Math.PI + (k * 2 * Math.PI) / secteurs, a1 = a0 + (2 * Math.PI) / secteurs;
    const ici = cand.filter((b) => b.angle >= a0 && b.angle < a1 && !b.retenu);
    if (!ici.length) continue;
    const b = ici[Math.floor(rnd() * ici.length)];
    b.retenu = true;
    retenus.push(b);
  }
  return { bats, retenus };
}
