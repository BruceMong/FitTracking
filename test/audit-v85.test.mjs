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
  assert.match(code, /const \{ m, go, \.\.\.copie \}/);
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
test("même règle des charges qu'au serveur (200 cas calculés par herdr-sante, reprises comprises)", async () => {
  const cas = JSON.parse(readFileSync(new URL("cas-charges.json", import.meta.url)));
  const b = await chargerCarnet({ stockage: { "carnet:cle": "x", "carnet:ctx": { historique: {}, exercices: [] } } });
  const r = b.json(`${q(cas)}.map((x) => { ctx.exercices = [{ nom: x.nom, schema: { series: x.S, reps: x.R } }]; ctx.historique = { [x.nom]: { jour: x.jour, series: x.series } };
    const p = cible({ jour: x.jour, series: x.series, rir: x.rir }, x.nom); return p && { sens: p.sens, c: p.c, rs: p.rs }; })`);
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
