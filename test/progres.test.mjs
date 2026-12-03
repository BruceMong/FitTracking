// L'onglet Progrès : le résumé en tuiles, la liste des exercices avec leur tendance (ouverte d'un toucher sur
// ses courbes), puis les sections repliables (régularité, muscles, balance, course).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, JOUR, ctxPush } from "./fixtures.mjs";

const TRACTIONS = "Tractions";
const ANCIEN = "Pec deck";
const ctx = {
  ...ctxPush,
  programme: { push: [DC, TRI, ELE], pull: [TRACTIONS] },
  pause: [{ nom: ANCIEN, raison: "machine en panne" }],
  historique: {
    ...ctxPush.historique,
    [TRI]: { ...ctxPush.historique[TRI], stagne: true, cible: "décharge : 18 kg, 3×12" },
    [DC]: { ...ctxPush.historique[DC], cible: "42,5 kg : vise 6, 6, 6, 5" },
  },
  records: { [DC]: { charge: 42.5, e1rm: 51, reps: null } },
  progres: {
    [DC]: [["2026-10-01", 40, 46.7, [[40, 5], [40, 5]]], ["2026-10-20", 40, 48, [[40, 6], [40, 6]]], ["2026-11-05", 42.5, 51, [[42.5, 6], [42.5, 6], [42.5, 5], [42.5, 5]]]],
    [TRI]: [["2026-10-22", 20, 28, [[20, 12]]], ["2026-10-29", 20, 28, [[20, 12]]], ["2026-11-05", 20, 28, [[20, 12], [20, 12], [20, 11]]]],
    [ELE]: [["2026-10-01", 9, 12.6, [[9, 12]]], ["2026-11-05", 8, 10.4, [[8, 9], [8, 9], [8, 8]]]],
    [TRACTIONS]: [["2026-10-02", 0, 0, [[0, 6], [0, 5]]], ["2026-11-06", 0, 0, [[0, 8], [0, 6]]]],
    [ANCIEN]: [["2026-09-01", 30, 40, [[30, 10]]]],
  },
  muscu_jours: { "2026-11-05": { type: "push", series: 10 }, "2026-11-06": { type: "pull", series: 2 } },
};
const carnet = (plus = {}) => chargerCarnet({ stockage: { "carnet:ctx": ctx, "carnet:cle": "cle-essai", ...plus } });

test("progrès : la tendance de chaque exercice (hausse, baisse, stagne selon le PC, poids du corps en répétitions)", async () => {
  const b = await carnet();
  const su = b.json("progresExos()");
  assert.equal(su[DC].sens, "hausse");
  assert.equal(su[DC].ref[0], "2026-10-01");            // la séance d'il y a 4 semaines au moins, pas celle du 20/10
  assert.equal(Math.round(su[DC].d * 10) / 10, 4.3);
  assert.equal(su[TRI].sens, "stagne");
  assert.equal(su[ELE].sens, "baisse");
  assert.equal(su[TRACTIONS].pdc, true);
  assert.deepEqual(su[TRACTIONS].der, ["2026-11-06", 8]);
  assert.equal(su[TRACTIONS].sens, "hausse");
  assert.equal(su[ANCIEN].sens, "");                    // une seule séance : pas d'écart
});

test("progrès : un verdict du PC plus vieux que la dernière séance du téléphone ne vaut plus", async () => {
  const doc = { jour: JOUR, type: "push", exos: [{ nom: TRI, series: [{ c: 22, r: 12 }] }], note: "", maj: "2026-11-09T15:53:10.000Z" };
  const b = await carnet({ [`carnet:seance:${JOUR}`]: { doc, sale: false } });
  const su = b.json("progresExos()")[TRI];
  assert.equal(su.sens, "hausse");
  assert.equal(su.cible, "");
});

test("progrès : résumé, exercices rangés par séance du programme, les autres après", async () => {
  const b = await carnet();
  const h = b.json("progres()");
  assert.match(h, /Exercices en hausse<\/div>\s*<div class="t-val">2<small> \/ 4<\/small>/);
  assert.match(h, /1 stagne · 1 en baisse/);
  const ordre = [...h.matchAll(/class="exo-groupe">([^<]+)|data-exo-graphe="([^"]+)"/g)].map((m) => m[1] || m[2]);
  assert.deepEqual(ordre, ["push", DC, TRI, ELE, "pull", TRACTIONS, "hors programme", ANCIEN]);
  assert.match(h, /en pause/);
  assert.match(h, /<b>8 reps<\/b>/);
  assert.doesNotMatch(h, /exo-detail|choix-exo/);
  for (const id of ["p-exos", "p-regul", "p-muscles"]) assert.match(h, new RegExp(`data-replie="${id}" aria-expanded="true"`));
});

test("progrès : un exercice ouvert montre repères et courbes ; au poids du corps, la seule courbe série par série", async () => {
  const b = await carnet({ "carnet:exo-graphe": DC });
  let h = b.json("progres()");
  assert.match(h, /data-exo-graphe="Développé couché guidé" aria-expanded="true"/);
  for (const t of ["Dernière séance · 05/11", "Record</span><b>42,5 kg", "Depuis le 01/10</span><b class=\"vert\">\\+4,3 kg", "Prochaine fois → 42,5 kg : vise 6, 6, 6, 5",
    "— 1RM estimé</h4>", "— série par série</h4>", "— charge la plus haute</h4>"]) assert.match(h, new RegExp(t));
  b.evaluer(`exoGraphe = ${JSON.stringify(TRACTIONS)}`);
  h = b.json("progres()");
  assert.match(h, /Tractions — série par série/);
  assert.doesNotMatch(h, /1RM estimé<\/h4>|charge la plus haute/);
  b.evaluer(`exoGraphe = "Exercice disparu"`);
  assert.doesNotMatch(b.json("progres()"), /exo-detail/);
});

test("progrès : une section repliée ne montre que son intertitre", async () => {
  const b = await carnet();
  b.evaluer(`basculerReplie("p-exos"); basculerReplie("p-regul")`);
  const h = b.json("progres()");
  assert.doesNotMatch(h, /data-exo-graphe|data-cal=/);
  assert.match(h, /Semaines d'affilée/);
});
