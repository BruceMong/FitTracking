// Petites incohérences de l'onglet Séance relevées à la relecture d'ergonomie du 2026-12-03.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, ctxPush, avecCtx, enCours } from "./fixtures.mjs";

const q = JSON.stringify;
const avecCle = (plus = {}) => avecCtx({ "carnet:cle": "cle-essai", ...plus });
const liste = (b) => { b.evaluer("allerListe(); dessiner()"); return b.evaluer(`$("#app").innerHTML`); };

test("fin de séance : pas proposée tant que rien n'est noté (Liste et menu ⋯), proposée dès la première série", async () => {
  const vide = await chargerCarnet({ stockage: avecCle() });
  assert.doesNotMatch(liste(vide), /data-fin-seance/);
  assert.doesNotMatch(vide.json(`menuExo(${q(DC)})`), /data-f-fin/);
  const b = await chargerCarnet({ stockage: avecCle(enCours([{ c: 42.5, r: 6, t: "16:00:00" }])) });
  assert.match(liste(b), /data-fin-seance/);
  assert.match(b.json(`menuExo(${q(DC)})`), /data-f-fin/);
});

test("exercices en pause : une ligne repliée, la raison dedans", async () => {
  const ctx = { ...ctxPush, pause: [{ nom: "Mollets", raison: "déjà forts" }, { nom: "Soulevé de terre", raison: "technique à revoir" }] };
  const b = await chargerCarnet({ stockage: { "carnet:ctx": ctx, "carnet:cle": "cle-essai" } });
  const h = liste(b);
  assert.match(h, /<details class="pause"><summary>En pause : Mollets, Soulevé de terre<\/summary>/);
  assert.match(h, /<p><b>Mollets<\/b> : déjà forts<\/p>/);
  const sans = await chargerCarnet({ stockage: avecCle() });
  assert.doesNotMatch(liste(sans), /class="pause"/);
});

test("vue Exercice : l'état d'envoi seul sur sa ligne n'a pas de « · » devant ; au poids du corps, la charge est un lest", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`etat("attente", "à envoyer")`);
  assert.match(b.json("suiviGrand(seanceDuJour(), true)"), /data-seul="1">à envoyer</);
  assert.match(b.json("suiviGrand(seanceDuJour())"), /> · à envoyer</);
  const s = await chargerCarnet({ stockage: avecCle(enCours([{ c: 42.5, r: 6, t: "16:00:00" }])) });
  s.evaluer(`etat("attente", "à envoyer")`);
  assert.match(s.json("suiviGrand(seanceDuJour(), true)"), /séance : 1\/\d+ séries[^<]*<span id="g-etat" class="gris"> · à envoyer</);
  assert.match(b.json(`reglageGrand(${q(DC)})`), /<small>kg<\/small>/);
  b.evaluer(`regler(${q(DC)}, aFaire(${q(DC)}).l.k, false, "c", 0)`);
  assert.match(b.json(`reglageGrand(${q(DC)})`), /Lest<[\s\S]*placeholder="0"[^>]*><small>kg<\/small>/);
});

test("repos : « Ensuite » donne la charge et les répétitions avant le nom de l'exercice (c'est le nom qui est coupé sur une ligne courte)", async () => {
  // Paire de superset active (avecCtx) : après la série d'élévations, le repos annonce le triceps.
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`allerExercice(${q(TRI)}); dessiner(); validerSerie(${q(TRI)}); dessiner(); validerSerie(${q(ELE)}); dite(); dite(); dessiner()`);
  assert.equal(b.json("minu.mode"), "repos");
  const h = b.json(`corpsGrand("repos")`);
  assert.match(h, /<b>Triceps poulie basse<\/b>[\s\S]*Ensuite, série 2 : <b>20 kg × 12<\/b>/);
});
