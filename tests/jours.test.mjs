// Le calendrier de l'appel : jours fériés, série, raccourcis de rappel.
// Les fonctions sont extraites telles quelles de index.html et exécutées à part.
// Lancer : node tests/jours.test.mjs [chemin/vers/index.html]
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const page = process.argv[2] || new URL("../index.html", import.meta.url);
const s = fs.readFileSync(page, "utf8");

function extraire(nom) {
  const i = s.indexOf("function " + nom + "(");
  assert.ok(i >= 0, "fonction absente : " + nom);
  let j = s.indexOf("{", i), n = 0;
  for (; j < s.length; j++) { if (s[j] === "{") n++; else if (s[j] === "}" && --n === 0) break; }
  return s.slice(i, j + 1);
}

const tz = s.match(/var TZ = ("[^"]+")/)[1];
const noms = ["paques", "jourFerie", "heureParis", "jourOuvre", "cleJour", "momentAppels", "series",
  "ouvreSuivant", "aHeureParis", "nomJour", "raccourcisRappel"];
const ctx = {};
vm.createContext(ctx);
vm.runInContext("var TZ = " + tz + ";\n" + noms.map(extraire).join("\n") + "\nthis.f = { " + noms.join(", ") + " };", ctx);
const f = ctx.f;

let ok = 0;
function verifier(nom, fn) { fn(); ok++; console.log("ok  " + nom); }
function jours(liste) { const p = {}; for (const k of liste) p[k] = { appels: 3, ajouts: 0, leads: 0 }; return p; }
// Le JSON ramène les tableaux du bac à sable dans ce contexte-ci, pour que deepEqual les compare.
function chips(isoParis) { return JSON.parse(JSON.stringify(f.raccourcisRappel(new Date(isoParis)).map(([l, d]) => [l, d.toISOString()]))); }

verifier("jours fériés 2026-2027, Pâques comprise", () => {
  for (const c of ["2026-12-25", "2027-01-01", "2027-03-29", "2027-05-06", "2027-05-17", "2027-07-14"]) assert.equal(f.jourFerie(c), true, c);
  for (const c of ["2026-12-24", "2027-03-30", "2027-05-18"]) assert.equal(f.jourFerie(c), false, c);
});

verifier("série : Noël, un vendredi férié, ne la casse pas", () => {
  const r = f.series(jours(["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28"]), "2026-12-22", "2026-12-28");
  assert.equal(r.en, 4);
  assert.equal(r.record, 4);
});

verifier("série : un jour ouvré sans appel la casse toujours", () => {
  const r = f.series(jours(["2026-12-14", "2026-12-16", "2026-12-17"]), "2026-12-14", "2026-12-17");
  assert.equal(r.en, 2);
  assert.equal(r.record, 2);
});

verifier("série : aujourd'hui sans appel encore ne la casse pas", () => {
  const r = f.series(jours(["2026-12-07", "2026-12-08"]), "2026-12-07", "2026-12-09");
  assert.equal(r.en, 2);
  assert.equal(r.faitAuj, false);
});

verifier("rappel un mardi à 11 h : dans 2 h, demain, lundi", () => {
  assert.deepEqual(chips("2026-12-08T11:00:00+01:00"), [
    ["Dans 2 h", "2026-12-08T12:00:00.000Z"], ["Demain 9 h", "2026-12-09T08:00:00.000Z"],
    ["Demain 14 h", "2026-12-09T13:00:00.000Z"], ["Lundi 10 h", "2026-12-14T09:00:00.000Z"]]);
});

verifier("rappel un mardi à 17 h : pas de « dans 2 h » à 19 h", () => {
  assert.deepEqual(chips("2026-12-08T17:00:00+01:00").map((c) => c[0]), ["Demain 9 h", "Demain 14 h", "Lundi 10 h"]);
});

verifier("rappel un vendredi à 17 h 30 : lundi, pas samedi", () => {
  assert.deepEqual(chips("2026-12-18T17:30:00+01:00"), [["Lundi 9 h", "2026-12-21T08:00:00.000Z"], ["Lundi 14 h", "2026-12-21T13:00:00.000Z"]]);
});

verifier("rappel le 24 décembre : le 28, pas Noël ni le week-end", () => {
  assert.deepEqual(chips("2026-12-24T10:00:00+01:00").map((c) => c[0]), ["Dans 2 h", "Lundi 9 h", "Lundi 14 h"]);
  assert.equal(chips("2026-12-24T10:00:00+01:00")[1][1], "2026-12-28T08:00:00.000Z");
});

verifier("rappel avant le lundi de Pâques : mardi, à l'heure d'été", () => {
  assert.deepEqual(chips("2027-03-26T11:00:00+01:00"), [
    ["Dans 2 h", "2027-03-26T12:00:00.000Z"], ["Mardi 9 h", "2027-03-30T07:00:00.000Z"], ["Mardi 14 h", "2027-03-30T12:00:00.000Z"]]);
});

verifier("rappel tôt le matin et le week-end", () => {
  assert.deepEqual(chips("2027-07-07T07:15:00+02:00").map((c) => c[0]), ["Ce matin 9 h", "Demain 9 h", "Demain 14 h", "Lundi 10 h"]);
  assert.deepEqual(chips("2026-12-12T15:00:00+01:00").map((c) => c[0]), ["Lundi 9 h", "Lundi 14 h"]);
});

verifier("10 000 instants au hasard : chaque raccourci tombe dans une journée d'appel, plus tard", () => {
  const debut = Date.parse("2026-01-01T00:00:00Z"), duree = 3 * 365 * 864e5;
  let graine = 7;
  for (let i = 0; i < 10000; i++) {
    graine = (graine * 1103515245 + 12345) % 2147483648;
    const n = new Date(debut + (graine / 2147483648) * duree);
    const r = f.raccourcisRappel(n);
    assert.ok(r.length >= 2 && r.length <= 4, n.toISOString());
    const vus = new Set();
    for (const [libelle, d] of r) {
      assert.ok(d > n, libelle + " avant " + n.toISOString());
      assert.equal(f.momentAppels(d).etat, "journee", libelle + " " + d.toISOString());
      assert.ok(!vus.has(d.getTime()), "doublon " + libelle);
      vus.add(d.getTime());
    }
  }
});

console.log(ok + " vérifications, toutes bonnes");
