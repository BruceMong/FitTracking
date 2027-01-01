// Les corrections de l'audit du 2026-12-28 (v85) ; la séance à deux appareils est dans deux-appareils.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, avecCtx } from "./fixtures.mjs";

const q = JSON.stringify;
const ouvrir = (plus = {}) => chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-essai", ...plus }) });

test("couper le superset après la première série : « Ta série 1 » reste demandée", async () => {
  const b = await ouvrir();
  b.evaluer(`validerSerie(${q(TRI)})`);
  assert.equal(b.json("minu.mode"), "superset");
  b.evaluer(`clicMinuteur({ target: { closest: (s) => (s === "[data-min]" ? { dataset: { min: "repos-seul" } } : null) } }); dessiner()`);
  assert.equal(b.json("minu.mode"), "repos");
  assert.equal(b.json("aDire()"), "effort");
  assert.deepEqual(b.json("[minu.effort.nom, minu.effort.i]"), [TRI, 0]);
});
test("recopier une série : la question en cours suit la sienne, la copie n'a pas de « Go »", () => {
  const code = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(code, /const \{ m, go, nc, \.\.\.copie \}/);
  assert.match(code, /minu\[cle\]\.i > i\) \{ minu\[cle\]\.i\+\+; recale = true; \}/);
});
test("durée d'une séance qui passe minuit ; une journée matin et soir n'est pas touchée", async () => {
  const b = await ouvrir(), duree = (...ts) => b.json(`avancement({ exos: [{ nom: ${q(DC)}, series: ${q(ts.map((t) => ({ c: 1, r: 1, t })))} }] }).duree`);
  assert.equal(duree("23:20:00", "23:50:00", "00:04:00"), "44 min");
  assert.equal(duree("06:30:00", "19:00:00"), "750 min");
});
test("horloge reculée : les boutons répondent", async () => {
  const b = await ouvrir();
  b.evaluer("ecranChangeA = 100000");
  assert.equal(b.json("rebond(100100)"), true);
  assert.equal(b.json("rebond(40000)"), false);
});
test("écran allumé : deux demandes rapprochées ne prennent qu'un verrou", async () => {
  const b = await ouvrir();
  b.evaluer(`verrou = null; verrouDemande = false; globalThis.pris = 0; navigator.wakeLock = { request: async () => { pris++; return { addEventListener() {}, release: async () => {} }; } }; ecranAllume(); ecranAllume()`);
  await b.attendre();
  assert.equal(b.json("pris"), 1);
});
test("même règle des charges qu'au serveur (360 cas calculés par herdr-sante, reprises comprises)", async () => {
  const cas = JSON.parse(readFileSync(new URL("cas-charges.json", import.meta.url)));
  const b = await chargerCarnet({ stockage: { "carnet:cle": "x", "carnet:ctx": { historique: {}, exercices: [] } } });
  const r = b.json(`${q(cas)}.map((x) => { ctx.exercices = [{ nom: x.nom, schema: { series: x.S, reps: x.R } }]; ctx.historique = { [x.nom]: { jour: x.jour, series: x.series } };
    ctx.progres = x.avant ? { [x.nom]: [[x.avant.jour, 0, 0, x.avant.series]] } : {};
    const p = cible({ jour: x.jour, series: x.series, rir: x.rir, nc: x.nc, vu: x.vu }, x.nom); return p && { sens: p.sens, c: p.c, rs: p.rs }; })`);
  cas.forEach((c, i) => assert.deepEqual(r[i], c.attendu, q(c)));
});
test("reprise après une longue pause : une série de moins, et la raison en clair", async () => {
  const b = await ouvrir();
  b.evaluer(`ctx.historique[${q(DC)}] = { ...ctx.historique[${q(DC)}], jour: "2026-10-15" }; ctx.progres = {}; distantes = []; saisie = {}`);
  const x = b.json(`(() => { const { ci, der, L } = lignesDe(${q(DC)}); return { sens: ci.sens, n: L.length, S: schemaDe(${q(DC)}).series, txt: consigne(ci, der, schemaDe(${q(DC)})) }; })()`);
  assert.equal(x.sens, "reprise"); assert.equal(x.n, x.S - 1); assert.match(x.txt, /jours sans cet exercice, on reprend en douceur/);
});
test("« Go » donne le début de la série suivante, une fois", async () => {
  const b = await ouvrir();
  b.evaluer(`validerSerie(${q(DC)}); dite(); clicGrand({ target: { closest: (s) => (s === "[data-g]" ? { dataset: { g: "go" } } : null) } })`);
  assert.equal(b.json("minu"), null);
  b.evaluer(`validerSerie(${q(DC)})`);
  const s = b.json("doc.exos[0].series");
  assert.equal(s[0].go, undefined); assert.match(s[1].go, /^\d\d:\d\d:\d\d$/);
  b.evaluer(`arreterRepos(); validerSerie(${q(DC)})`);
  assert.equal(b.json("doc.exos[0].series[2].go ?? null"), null);
});
test("journal des erreurs : gardé, sans la clé, sans doublon, joint à la séance", async () => {
  const b = await ouvrir();
  b.evaluer(`noterErreur(new Error("raté https://x/#cle=secret123")); noterErreur(new Error("raté https://x/#cle=secret123")); geste("journal", "Énergie", 3)`);
  const l = b.json("doc.err");
  assert.equal(l.length, 1); assert.equal(l[0].n, 2);
  assert.doesNotMatch(q(l), /secret123/);
});
test("Liste : le bouton avant le mot de Tony ; Tony et la récupération sous les exercices une fois la séance commencée", async () => {
  const b = await ouvrir();
  b.evaluer(`ctx.conseil = { titre: "Tony", texte: "Allez.", niveau: "modere" }; ctx.aujourdhui = jour; allerListe(); dessiner()`);
  const rang = (h, ...l) => l.map((x) => h.indexOf(x));
  let [a, t, e] = rang(b.evaluer(`$("#app").innerHTML`), "Commencer la séance", "mot-texte", "data-exo=");
  assert.ok(a > 0 && a < t && t < e);
  b.evaluer(`validerSerie(${q(DC)}); arreterRepos(); allerListe(); dessiner()`);
  [a, t, e] = rang(b.evaluer(`$("#app").innerHTML`), "Continuer la séance", "mot-texte", "data-exo=");
  assert.ok(a > 0 && a < e && e < t);
});
test("Progrès : le repère tombe dans la case de son niveau", async () => {
  const b = await ouvrir(), pos = (note) => Number(b.json(`blocNiveau(${q(DC)}, { note: ${note}, palier: 1, suivant: null, valeur: 1, seuils: [] })`).match(/left:([\d.]+)%/)[1]);
  assert.equal(pos(1), 0); assert.equal(pos(2.8), 36); assert.equal(pos(4.5), 70); assert.equal(pos(5), 90);
});

// Second audit du 2026-12-28 (v86).
const poserHist = (b, h) => b.evaluer(`ctx.historique[${q(DC)}] = { jour: "2026-10-20", series: [[42.5, 6], [42.5, 6], [42.5, 6], [42.5, 6]], ...${q(h)} }; ctx.progres = {}; distantes = []; saisie = {}; histAvant.h = {}`);
const vu = (b) => b.json(`(() => { const { ci, L, n } = lignesDe(${q(DC)}); return [ci.sens, ci.c, n, L.length]; })()`);
test("Tony : son nombre de séries est celui de l'exercice, et l'exercice finit là", async () => {
  const b = await ouvrir();
  poserHist(b, { jour: "2026-11-05", source: "tony", cible: "Tony : 42,5 kg, 3×6", prescription: { sens: "garde", c: 42.5, rs: [6, 6, 6], le: "2026-11-05" } });
  assert.deepEqual(vu(b), ["garde", 42.5, 3, 3]);
  b.evaluer(`for (let i = 0; i < 3; i++) validerSerie(${q(DC)})`);
  assert.equal(b.json(`resteSeries(${q(DC)})`), false);
});
test("Tony : sa charge écrite pendant une longue pause est gardée ; périmée ou calculée avant, c'est la reprise", async () => {
  const b = await ouvrir(), p = { sens: "baisse", c: 40, rs: [6, 6, 6, 6] };
  poserHist(b, { source: "tony", prescription: { ...p, le: "2026-11-08" } }); assert.deepEqual(vu(b).slice(0, 3), ["baisse", 40, 4]);
  poserHist(b, { source: "tony", prescription: { ...p, le: "2026-10-21" } }); assert.equal(vu(b)[0], "reprise");
  poserHist(b, { source: "calcul", prescription: p }); assert.equal(vu(b)[0], "reprise");
});
test("« Go » de la montre : son heure est notée avec la série qui suit, pas avec la première", async () => {
  const b = await ouvrir(), T = Date.parse("2026-11-09T17:00:00+01:00");
  b.evaluer(`appliquerAppui({ id: "a", jour, nom: ${q(DC)}, k: 0, c: 42.5, r: 6, ts: ${T / 1000 - 300}, t: "16:55:00", quand: "x", repos: 150, vm: 2 }, new Map(), { duJourSur: true });
    appliquerGeste({ type: "geste", n: 1000, g: "passer", ts: ${T - 150000} });
    appliquerAppui({ id: "b", jour, nom: ${q(DC)}, k: 1, c: 42.5, r: 6, ts: ${T / 1000 - 110}, t: "16:58:10", quand: "x", repos: 150, vm: 2 }, new Map(), { duJourSur: true })`);
  assert.deepEqual(b.json("doc.exos[0].series.map((s) => s.go ?? null)"), [null, "16:57:30"]);
  assert.equal(b.json("lire(GO)"), null);
});
test("séries en clair, charge hors bornes refusée", async () => {
  const b = await ouvrir();
  assert.equal(b.json(`seriesEnClair([{ c: 30, r: 6, e: 2 }, { c: 30, r: 6, e: 1 }, { c: 27.5, r: 5, e: 0 }, { c: 0, r: 8 }])`), "30 kg : 6 (2 en réserve), 6 (1) · 27,5 kg : 5 (à fond) · poids du corps : 8");
  const avant = b.json(`lignesDe(${q(DC)}).L[0].c`);
  b.taper(DC, 0, "c", "3240,5"); assert.equal(b.json(`lignesDe(${q(DC)}).L[0].c`), avant);
  b.taper(DC, 0, "c", "40"); assert.equal(b.json(`lignesDe(${q(DC)}).L[0].c`), 40);
});
test("tour de taille : noté, refusé hors bornes, effacé, la dernière mesure affichée", async () => {
  const b = await ouvrir();
  b.evaluer(`ctx.taille_derniere = ["2026-11-02", 85]; tailleTapee = "84,55"; noterTaille()`);
  assert.equal(b.json("doc.taille"), 84.6);
  assert.match(b.json("carteTaille(doc)"), /dernier : 85(,0)? cm le 02\/11/);
  b.evaluer(`tailleTapee = "8,4"; noterTaille()`); assert.equal(b.json("doc.taille"), 84.6);
  b.evaluer(`tailleTapee = ""; noterTaille()`); assert.equal(b.json("doc.taille"), null);
});
