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
  const b = await carnet({ "carnet:replie": { "p-g-push": false, "p-g-pull": false, "p-g-hors programme": false } });
  const h = b.json("progres()");
  assert.match(h, /Exercices en hausse<\/div>\s*<div class="t-val">2<small> \/ 4<\/small>/);
  assert.match(h, /1 stagne · 1 en baisse/);
  const ordre = [...h.matchAll(/class="exo-groupe">([^<]+)|data-exo-graphe="([^"]+)"/g)].map((m) => m[1] || m[2]);
  assert.deepEqual(ordre, ["push", DC, TRI, ELE, "pull", TRACTIONS, "hors programme", ANCIEN]);
  assert.match(h, /en pause/);
  assert.match(h, /<b>8 reps<\/b>/);
  assert.doesNotMatch(h, /exo-detail|choix-exo/);
  assert.match(h, /data-replie="p-muscles" aria-expanded="false"/);   // la planche du haut montre déjà le mois
  for (const id of ["p-exos", "p-regul"]) assert.match(h, new RegExp(`data-replie="${id}" aria-expanded="true"`));
});

test("progrès : un exercice ouvert montre repères et courbes ; au poids du corps, la seule courbe série par série", async () => {
  const b = await carnet({ "carnet:exo-graphe": DC, "carnet:replie": { "p-g-pull": false } });
  let h = b.json("progres()");
  assert.match(h, /data-exo-graphe="Développé couché guidé" aria-expanded="true"/);
  for (const t of ["Dernière séance · 05/11", "Record</span><b>42,5 kg", "Depuis le 01/10</span><b class=\"vert\">\\+4,3 kg", "Prochaine fois → 42,5 kg : vise 6, 6, 6, 5",
    "— force estimée</h4>", "— série par série</h4>", "— charge la plus haute</h4>"]) assert.match(h, new RegExp(t));
  b.evaluer(`exoGraphe = ${JSON.stringify(TRACTIONS)}`);
  h = b.json("progres()");
  assert.match(h, /Tractions — série par série/);
  assert.doesNotMatch(h, /force estimée<\/h4>|charge la plus haute/);
  b.evaluer(`exoGraphe = "Exercice disparu"`);
  assert.doesNotMatch(b.json("progres()"), /exo-detail/);
});

test("progrès : d'office, seule la séance du jour est dépliée ; les autres disent leur tendance", async () => {
  const b = await carnet();
  b.evaluer(`seanceDuJour().type = "push"`);
  const exos = () => [...b.json("progres()").matchAll(/data-exo-graphe="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(exos(), [DC, TRI, ELE]);
  assert.match(b.json("progres()"), /data-replie="p-g-pull" aria-expanded="false"><span><b class="exo-groupe">pull<\/b> <small class="du">1 exercice<\/small><small class="exo-sens"><i class="vert">↑ 1<\/i>/);
  b.evaluer(`basculerReplie("p-g-pull"); basculerReplie("p-g-push")`);
  assert.deepEqual(exos(), [TRACTIONS]);
});

test("progrès : les trophées obtenus et le prochain de chaque famille, tous à la demande", async () => {
  const b = await carnet();
  const liste = [["a1", "A", true], ["a2", "A", false], ["a3", "A", false], ["b1", "B", false], ["b2", "B", false], ["c1", "C", true]]
    .map(([id, famille, obtenu]) => ({ id, famille, titre: id, texte: "règle", obtenu }));
  const vus = () => [...b.evaluer(`carteTrophees(${JSON.stringify(liste)})`).matchAll(/data-trophee="(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(vus(), ["a1", "c1", "a2", "b1"]);
  assert.match(b.evaluer(`carteTrophees(${JSON.stringify(liste)})`), /Voir les 6 trophées/);
  b.evaluer(`basculerReplie("p-tous-trophees")`);
  assert.deepEqual(vus(), ["a1", "a2", "a3", "b1", "b2", "c1"]);
});

test("progrès : une section repliée ne montre que son intertitre", async () => {
  const b = await carnet();
  b.evaluer(`basculerReplie("p-exos"); basculerReplie("p-regul")`);
  const h = b.json("progres()");
  assert.doesNotMatch(h, /data-exo-graphe|data-cal=/);
  assert.match(h, /Semaines d'affilée/);
});
