// Revue du 2026-12-31 : charges légères, tractions, reprise, séries sans réponse, consigne recalée, bilan d'une reprise, barème du
// militaire. La règle elle-même est comparée à celle du PC sur test/cas-charges.json (audit-v85.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { reunirSeances } from "../fusion.js";
import { BAREMES } from "../niveaux.js";
import { MODELES } from "../modeles.js";
import { FICHES, DEMOS } from "../fiches.js";

const q = JSON.stringify, DC = "Développé couché guidé", EL = "Élévations latérales poulie", AVANT = "2026-11-05";   // le banc est au 2026-11-09
const ctxDe = (nom, S, R, series, rir, plus = {}) => ({ rotation: ["push"], programme: { push: [nom] },
  exercices: [{ nom, seance: "push", groupe: "pecs", schema: { series: S, reps: R } }], historique: { [nom]: { jour: AVANT, series, rir, ...plus } } });
const ouvrir = (ctx, plus = {}) => chargerCarnet({ stockage: { "carnet:cle": "x".repeat(20), "carnet:ctx": ctx, ...plus } });
const faite = (jour, nom, series, hp) => ({ [`carnet:seance:${jour}`]: { doc: { jour, type: "push", exos: [{ nom, series, ...(hp ? { hp: true } : {}) }], note: "" }, sale: false } });
const serie = (b, i = 0) => b.json(`doc.exos[0].series[${i}]`);

test("élévations du 29/12 : 5 kg tenus à l'échec, des répétitions avant le cran, et la raison en clair", async () => {
  const b = await ouvrir(ctxDe(EL, 3, 12, [[5, 12], [5, 12], [5, 12]], [0, null, 0]));
  const x = b.json(`(() => { const { ci, der, L } = lignesDe(${q(EL)}); return { L: L.map((l) => [l.c, l.r]), txt: consigne(ci, der, schemaDe(${q(EL)}), ${q(EL)}) }; })()`);
  assert.deepEqual(x.L, [[5, 13], [5, 13], [5, 13]]);
  assert.match(x.txt, /même charge, 13 répétitions par série/);
});
test("pause : une séance « pas comptée » il y a 4 jours suffit, et une séance facile ne fait pas baisser", async () => {
  const s = Array(4).fill({ c: 40, r: 6, e: 2 });
  let b = await ouvrir(ctxDe(DC, 4, 6, [[40, 6]], null, { jour: "2026-10-10" }), { ...faite("2026-10-20", DC, s), ...faite("2026-11-05", DC, [{ c: 20, r: 6 }], true) });
  assert.equal(b.json(`derniereFois(${q(DC)}).vu`), "2026-11-05");
  assert.equal(b.json(`lignesDe(${q(DC)}).ci.sens`), "monte");
  b = await ouvrir(ctxDe(DC, 4, 6, [[40, 6]], null, { jour: "2026-10-10" }), faite("2026-10-20", DC, s.map((x) => ({ ...x, e: 4 }))));
  assert.deepEqual(b.json(`(({ sens, c }) => [sens, c])(lignesDe(${q(DC)}).ci)`), ["garde", 40]);
});

const DIRE = [
  ["la réserve", `noterReserve(${q(DC)}, 0, 2)`], ["une correction", `regler(${q(DC)}, 0, false, "r", 6)`], ["« Continuer »", "dite()"],
];
for (const [quoi, geste] of DIRE) test(`série sans réponse : marquée, puis dite par ${quoi}`, async () => {
  const b = await ouvrir(ctxDe(DC, 4, 6, Array(4).fill([45, 5]), null));
  b.evaluer(`validerSerie(${q(DC)})`);
  assert.equal(serie(b).nc, 1);
  b.evaluer(geste);
  assert.equal(serie(b).nc, undefined);
});
test("série sans réponse : « Go » la laisse marquée ; ni cran, ni record au bilan", async () => {
  const b = await ouvrir(ctxDe(DC, 4, 6, Array(4).fill([42.5, 6]), [4, 4, 4, 4]));
  b.evaluer(`ctx.progres = { ${q(DC)}: [["${AVANT}", 42.5, 51, [[42.5, 6]]]] }`);
  for (let i = 0; i < 4; i++) b.evaluer(`validerSerie(${q(DC)}); passerRepos()`);
  const x = b.json(`(() => { const f = donneesBilan(doc)[0]; return { nc: doc.exos[0].series.map((s) => s.nc), rec: f.rec, sens: f.ci.sens, texte: f.ci.texte, c: f.ci.c }; })()`);
  assert.deepEqual(x.nc, [1, 1, 1, 1]); assert.equal(x.rec, false);
  assert.deepEqual([x.sens, x.c], ["garde", 45]); assert.match(x.texte, /4 séries sans réponse/);
  // Les mêmes, dites : record, et on monte.
  b.evaluer(`for (let i = 0; i < 4; i++) regler(${q(DC)}, i, false, "r", 6)`);
  assert.deepEqual(b.json(`(({ rec, ci }) => [rec, ci.sens])(donneesBilan(doc)[0])`), [true, "monte"]);
});
test("série dite ici pendant que la base garde l'ancienne : la marque ne revient pas", () => {
  const d = (x) => ({ jour: "2026-11-09", type: "push", maj: "2026-11-09T16:00:00Z", exos: [{ nom: DC, series: [{ c: 45, r: 6, t: "17:00:00", ...x }] }] });
  const base = d({ nc: 1 });
  const distant = { ...base, poids: 80 };
  const r = reunirSeances(base, d({ e: 2 }), distant);
  assert.deepEqual(r.exos[0].series, [{ c: 45, r: 6, t: "17:00:00", e: 2 }]); assert.equal(r.poids, 80);
});

test("consigne : un cran de plus après une première série facile, plus « même charge »", async () => {
  const b = await ouvrir(ctxDe(DC, 4, 6, [[42.5, 6], [42.5, 6], [42.5, 5], [42.5, 5]], [2, 1, 1, 0]));
  const txt = `infosGrand(${q(DC)}, doc)`;
  assert.match(b.evaluer(txt), /même charge que la dernière fois/);
  b.evaluer(`validerSerie(${q(DC)}); noterReserve(${q(DC)}, 0, 4)`);
  assert.match(b.evaluer(txt), /45 kg pour la suite, un cran de plus : la première série était facile/);
  b.evaluer(`validerSerie(${q(DC)})`);   // vrai aussi après la deuxième
  assert.match(b.evaluer(txt), /45 kg pour la suite/);
  b.evaluer(`regler(${q(DC)}, 2, false, "c", 40)`);   // réglée à la main : ce n'est plus la raison
  assert.doesNotMatch(b.evaluer(txt), /pour la suite/);
});
test("bilan d'une reprise faite comme demandé : ni « moins », ni flèche", async () => {
  const b = await ouvrir(ctxDe(DC, 4, 6, Array(4).fill([40, 6]), [2, 2, 1, 1], { jour: "2026-10-20" }));
  const c = b.json(`lignesDe(${q(DC)}).ci`);
  assert.equal(c.sens, "reprise");
  b.evaluer(`for (const r of lignesDe(${q(DC)}).ci.rs) { validerSerie(${q(DC)}); dite(); passerRepos(); } terminerSeance()`);
  assert.equal(b.json(`donneesBilan(doc)[0].suivi`), "reprise faite");
  const html = b.evaluer("bilan(doc, '') + feuilleBilan()");
  assert.match(html, /reprise faite/); assert.doesNotMatch(html, /↓/);
  b.evaluer(`regler(${q(DC)}, 0, false, "r", 2)`);   // pas tenue : c'est bien « moins »
  assert.match(b.evaluer("bilan(doc, '')"), /↓ moins/);
});

test("développé militaire aux haltères : barème, fiche, vidéo et modèle de l'exercice aux haltères", () => {
  const M = "Développé militaire", H = "Développé épaules haltères";
  assert.deepEqual(BAREMES[M], BAREMES[H]); assert.equal(MODELES[M], MODELES[H]); assert.equal(DEMOS[M], DEMOS[H]); assert.equal(FICHES[M].img, FICHES[H].img);
});
