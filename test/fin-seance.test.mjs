// L'écran de fin de séance (feuilleBilan) : ouvert quand la séance est terminée, fermé quand elle est rouverte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { avecCtx, ctxPush, enCours, DC } from "./fixtures.mjs";

const quatre = (c, r) => [0, 1, 2, 3].map((i) => ({ c, r, t: `16:0${i}:00` }));
const carnet = (series, plus = {}) => chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-essai",
  "carnet:ctx": { ...ctxPush, progres: { [DC]: [["2026-11-05", 42.5, 51, [[42.5, 6]]]] } }, ...enCours(series), ...plus }) });

test("écran de fin : rien avant la fin, puis séries, progrès et record avec ce qu'il a battu", async () => {
  const b = await carnet(quatre(45, 6));
  assert.equal(b.json("feuilleBilan()"), "");
  b.evaluer("terminerSeance()");
  const h = b.json("feuilleBilan()");
  assert.match(h, /^<div class="fb" tabindex="-1" autofocus>/);   // le clavier ne s'ouvre pas sur la note
  assert.match(h, /Séance push terminée/);
  assert.match(h, /<b>4<small> \/ \d+<\/small><\/b><span>séries/);
  assert.match(h, /<b>1<small> \/ 1<\/small><\/b><span>mieux que la dernière fois/);
  assert.match(h, /fb-record"><b>Développé couché guidé<\/b>[^]*record<\/span> 42,5 → 45 kg/);
});

test("écran de fin : moins bien que la dernière fois, dit sans record", async () => {
  const b = await carnet(quatre(40, 5));
  b.evaluer("terminerSeance()");
  const h = b.json("feuilleBilan()");
  assert.match(h, /↓ moins/);
  assert.doesNotMatch(h, /fb-record/);
});

test("écran de fin : « Reprendre » (téléphone ou montre) le ferme ; sans série, il ne s'ouvre pas", async () => {
  const b = await carnet(quatre(45, 6));
  b.evaluer("terminerSeance(); ouvrirBilan()");
  assert.equal(b.json("feuilleOuverte.quoi"), "bilan");
  b.evaluer("reprendreSeance(); majFeuille()");
  assert.equal(b.json("feuilleOuverte"), null);
  const vide = await carnet([]);
  vide.evaluer("terminerSeance(); ouvrirBilan()");
  assert.equal(vide.json("feuilleOuverte"), null);
});

test("écran de fin : le trophée gagné aujourd'hui y est, pas celui d'un autre jour", async () => {
  const b = await carnet(quatre(45, 6), { "carnet:trophees-vus": [] });
  b.evaluer("terminerSeance()");
  b.evaluer(`annoncerTrophees([{ id: "x", titre: "Dix séances", obtenu: true }])`);
  assert.match(b.json("feuilleBilan()"), /Dix séances[^]*trophée/);
  b.evaluer(`ecrire("carnet:trophees-jour", { jour: "2026-11-01", titres: ["Dix séances"] })`);
  assert.doesNotMatch(b.json("feuilleBilan()"), /Dix séances/);
});
