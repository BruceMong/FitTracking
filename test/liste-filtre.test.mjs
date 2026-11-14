// Le filtre de la Liste : « Masquer les terminés » cache les exercices dont toutes les séries prévues sont faites,
// retenu d'une ouverture à l'autre.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, avecCtx } from "./fixtures.mjs";

const q = JSON.stringify;

test("masquer les terminés : la Liste ne garde que les exercices qui ont encore des séries", async () => {
  const b = await chargerCarnet({ stockage: avecCtx({ "carnet:cle": "c" }) }); await b.attendre();
  b.evaluer(`for (let i = 0; i < lignesDe(${q(DC)}).n; i++) validerSerie(${q(DC)}); arreterRepos()`);
  assert.deepEqual(b.json("exosDeLaListe(seanceDuJour())"), [DC, TRI, ELE]);   // par défaut, tout
  assert.deepEqual(b.json("exosTermines(seanceDuJour())"), [DC]);
  b.evaluer("basculerFinis()");
  assert.deepEqual(b.json("exosDeLaListe(seanceDuJour())"), [TRI, ELE]);
  assert.equal(b.stockage()["carnet:masquer-finis"], true);
  b.evaluer("basculerFinis()");
  assert.deepEqual(b.json("exosDeLaListe(seanceDuJour())"), [DC, TRI, ELE]);
});

test("masquer les terminés : retenu à la réouverture", async () => {
  const b = await chargerCarnet({ stockage: avecCtx({ "carnet:cle": "c", "carnet:masquer-finis": true }) });
  await b.attendre();
  b.evaluer(`for (let i = 0; i < lignesDe(${q(DC)}).n; i++) validerSerie(${q(DC)}); arreterRepos()`);
  assert.deepEqual(b.json("exosDeLaListe(seanceDuJour())"), [TRI, ELE]);
});
