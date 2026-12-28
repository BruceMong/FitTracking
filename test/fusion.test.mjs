// Réunir deux versions de la même journée (fusion.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { reunirSeances } from "../fusion.js";

const s = (t, r = 6, plus = {}) => ({ c: 30, r, t, ...plus });
const doc = (exos = [], plus = {}) => ({ jour: "2026-12-28", type: "push", exos, note: "", maj: "2026-12-28T10:00:00.000Z", ...plus });
const ex = (nom, ...series) => ({ nom, series });
const rs = (d, nom = "A") => d.exos.find((e) => e.nom === nom)?.series.map((x) => x.r);

test("fusion : une case de Santé notée sur un appareil en retard n'efface pas la séance", () => {
  const base = doc(), ici = doc([], { type: "pull", journal: { Énergie: { v: 4, t: "x" } } });
  const r = reunirSeances(base, ici, doc([ex("A", s("18:00:00"), s("18:04:00"))]));
  assert.deepEqual(rs(r), [6, 6]);
  assert.equal(r.journal["Énergie"].v, 4);
  assert.equal(r.type, "push");
});
test("fusion : gestes de Santé des deux côtés, tous gardés", () => {
  const r = reunirSeances(doc(), doc([], { journal: { a: { v: 1 } } }), doc([], { journal: { b: { v: 2 } } }));
  assert.deepEqual(r.journal, { a: { v: 1 }, b: { v: 2 } });
});
test("fusion : une série retirée ici reste retirée, une série ajoutée là-bas est gardée, dans l'ordre des heures", () => {
  const base = doc([ex("A", s("18:00:00", 1), s("18:04:00", 2))]);
  const r = reunirSeances(base, doc([ex("A", s("18:00:00", 1), s("18:12:00", 4))]), doc([ex("A", s("18:00:00", 1), s("18:04:00", 2), s("18:08:00", 3))]));
  assert.deepEqual(rs(r), [1, 3, 4]);
});
test("fusion : une série corrigée d'un côté prend la correction, l'autre côté inchangé", () => {
  const base = doc([ex("A", s("18:00:00", 6))]);
  assert.deepEqual(rs(reunirSeances(base, base, doc([ex("A", s("18:00:00", 9))]))), [9]);
  assert.deepEqual(rs(reunirSeances(base, doc([ex("A", s("18:00:00", 4))]), doc([ex("A", s("18:00:00", 6), s("18:04:00", 5))]))), [4, 5]);
});
test("fusion : sans version commune, union ; deux séries à la même seconde restent deux", () => {
  const r = reunirSeances(null, doc([ex("A", s("18:00:00", 1), s("18:00:00", 2))]), doc([ex("A", s("18:00:00", 1)), ex("B", s("17:00:00", 3))], { note: "bien" }));
  assert.deepEqual(rs(r), [1, 2]); assert.deepEqual(rs(r, "B"), [3]); assert.equal(r.note, "bien");
});
test("fusion : l'ordre des clés rendu par la base ne compte pas pour un changement", () => {
  const base = doc([ex("A", s("18:00:00", 6))]), distant = JSON.parse(JSON.stringify({ maj: base.maj, exos: [{ series: [{ t: "18:00:00", r: 6, c: 30 }], nom: "A" }], note: "", type: "push", jour: base.jour }));
  assert.deepEqual(reunirSeances(base, doc([]), distant).exos, []);   // retirée ici, inchangée là-bas : retirée
});
test("fusion : un exercice vidé ici garde ce que l'autre y a ajouté, pas la série retirée ; vidé sans rien d'autre, il part", () => {
  const base = doc([ex("A", s("18:00:00", 1))]);
  assert.deepEqual(rs(reunirSeances(base, doc([]), doc([ex("A", s("18:00:00", 1), s("18:05:00", 2))]))), [2]);
  assert.deepEqual(rs(reunirSeances(base, doc([ex("A", s("18:00:00", 1), s("18:05:00", 2))]), doc([]))), [2]);
  assert.deepEqual(reunirSeances(base, doc([]), doc([ex("A", s("18:00:00", 1))], { note: "x" })).exos, []);
});
