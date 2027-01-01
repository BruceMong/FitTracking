// Relecture de la v88 avant publication : les croisements entre les lots de la revue de janvier 2027.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, ctxPush, enCours } from "./fixtures.mjs";
import { reunirSeances } from "../fusion.js";

const q = JSON.stringify, INC = "Développé incliné haltères", MIL = "Développé militaire", ECA = "Écarté machine";
const exo = (nom, seance, groupe, series, reps) => ({ nom, seance, groupe, schema: { series, reps } });
const ctx = { ...ctxPush, supersets: {},
  programme: { push: [DC, MIL, INC, ECA, ELE, TRI], pull: ["Tirage", "Rowing", "Curl"], legs: ["Presse"] },
  exercices: [...ctxPush.exercices, exo(MIL, "push", "épaules", 4, 6), exo(INC, "push", "pecs", 4, 6), exo(ECA, "push", "pecs", 3, 12),
    ...["Tirage", "Rowing", "Curl"].map((n) => exo(n, "pull", "dos", 3, 12)), exo("Presse", "legs", "quadriceps", 4, 6)] };
const carnet = (plus = {}, c = ctx, o = {}) => chargerCarnet({ stockage: { "carnet:ctx": c, "carnet:cle": "cle-essai", ...plus }, ...o });
const s = (c, r, t, p = {}) => ({ c, r, t, ...p });

test("séance de 30 minutes : un exercice sauté ne prend plus de temps aux autres", async () => {
  const b = await carnet();
  b.evaluer(`arreterExercice(${q(DC)}); arreterExercice(${q(MIL)}); basculerCourt()`);
  const c = b.json("court.q");
  assert.deepEqual([c[DC], c[MIL], c[INC]], [0, 0, 3]);
  assert.ok(Object.values(c).reduce((a, n) => a + n, 0) > 3, "d'autres exercices tiennent dans les 30 minutes");
});

test("séance de 30 minutes : le type corrigé ensuite recalcule les plafonds", async () => {
  const b = await carnet();
  b.evaluer(`basculerCourt(); doc.type = "pull"; recalerCourt()`);
  assert.ok("Tirage" in b.json("court.q"));
  assert.ok(!(DC in b.json("court.q")));
});

test("séance de 30 minutes : type inchangé, un exercice repris en entier le reste après une lecture du serveur", async () => {
  const b = await carnet();
  b.evaluer(`basculerCourt(); reprendreExercice(${q(ECA)}); typeAuto = true; retyperSeanceVide()`);
  assert.equal(b.json("court.q")[ECA], 99);
  b.evaluer(`prochaine = () => "pull"; retyperSeanceVide()`);
  assert.ok("Tirage" in b.json("court.q"));
});

test("séance commencée le soir et finie après minuit : la fatigue part de la vraie première série", async () => {
  const b = await carnet({}, { ...ctx, demi_vie: { pecs: 30 }, doses: {} });
  b.evaluer(`doc.exos = [{ nom: ${q(DC)}, series: ${q([s(40, 6, "23:50:00"), s(40, 6, "00:05:00")])} }]; sauver()`);
  assert.deepEqual(b.json("Object.keys(doses())"), ["2026-11-09T23:50"]);
});

test("fusion de deux appareils après minuit : les séries restent dans l'ordre", () => {
  const d = (l, maj) => ({ jour: "2026-11-09", type: "push", exos: [{ nom: DC, series: l }], maj: `2026-11-09T${maj}Z` });
  const a = s(40, 6, "23:50:00"), r = reunirSeances(d([a], "22:50:00"), d([a, s(40, 6, "00:05:00")], "23:05:00"), d([a, s(40, 6, "23:57:00")], "22:57:00"));
  assert.deepEqual(r.exos[0].series.map((x) => x.t), ["23:50:00", "23:57:00", "00:05:00"]);
});

test("exercice tenu : les séances connues du PC seul restent dans Progrès", async () => {
  const b = await carnet({ [`carnet:mesure:${DC}`]: "duree" });
  const su = b.json(`suiviExo(${q(DC)}, [["2026-10-01", 0, 0, [[0, 30]]], ["2026-10-08", 0, 0, [[0, 35]]], ["2026-11-05", 0, 0, [[0, 45]], "s"]])`);
  assert.equal(su.seances.length, 3);
  assert.equal(su.tenue, true);
});

test("consigne d'une reprise en séance courte : le nombre de séries permis", async () => {
  const b = await carnet({ "carnet:court:2026-11-09": { q: { [DC]: 2 } } });
  const c = `consigne({ sens: "reprise", c: 35, rs: [6, 6, 6], texte: "" }, { jour: "2026-10-01", series: [[40, 6]] }, schemaDe(${q(DC)}), ${q(DC)})`;
  assert.match(b.evaluer(c), /, 2 séries :/);
});

test("une réserve donnée l'emporte sur la marque « sans réponse »", async () => {
  const b = await carnet();
  assert.deepEqual(b.json(`rangsNc([{ nc: 1 }, { nc: 1, e: 0 }, {}])`), [0]);
});

test("premier passage en v88 : un cap passé depuis longtemps ne s'annonce pas, celui d'aujourd'hui si", async () => {
  const b = await carnet({ "carnet:trophees-vus": ["a"] });
  b.evaluer(`annoncerTrophees([{ id: "a", obtenu: true }, { id: "vieux", titre: "Vieux", obtenu: true, date: "2026-10-01" }, { id: "neuf", titre: "Neuf", obtenu: true, date: jour }])`);
  assert.deepEqual(b.json(`lire("carnet:trophees-jour").titres`), ["Neuf"]);
  assert.deepEqual(b.json(`lire("carnet:trophees-vus")`), ["a", "vieux", "neuf"]);
  b.evaluer(`annoncerTrophees([{ id: "apres", titre: "Après", obtenu: true, date: "2026-11-01" }])`);
  assert.deepEqual(b.json(`lire("carnet:trophees-jour").titres`), ["Neuf", "Après"]);
});

test("musique : seul un son qui joue remet à zéro le compte des pistes illisibles", () => {
  const src = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(src, /addEventListener\("playing", \(\) => \{ pistesRatees = 0; \}\)/);
  assert.doesNotMatch(src, /addEventListener\("play", [^\n]*pistesRatees/);
});
