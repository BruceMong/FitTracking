// La mise à jour depuis l'appli : les écrans servis sans la relancer (APK 4), et ce qui reste sans elle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { avecCtx } from "./fixtures.mjs";

const carnet = (majCarnet, appliquer = "{ ok: true }") => chargerCarnet({ stockage: avecCtx(), pont: {} }).then((b) => {
  b.evaluer(`globalThis.appels = []; pont.majCarnet = async () => { appels.push("maj"); return ${majCarnet}; };
    pont.appliquerCarnet = async () => { appels.push("appliquer"); return ${appliquer}; };`);
  return b;
});

test("écrans : une version prête est servie tout de suite", async () => {
  const b = await carnet(`{ etat: "prete", version: "fittracking-v99" }`);
  assert.equal(await b.evaluer("majEcrans()"), "rechargee");
  assert.deepEqual(b.json("appels"), ["maj", "appliquer"]);
});
test("écrans : à jour, ou réseau coupé : rien n'est appliqué", async () => {
  const b = await carnet(`{ etat: "a-jour" }`);
  assert.equal(await b.evaluer("majEcrans()"), "a-jour");
  const c = await carnet(`{ etat: "echec", raison: "pas de réseau" }`);
  assert.equal(await c.evaluer("majEcrans()"), "pas de réseau");
  assert.deepEqual(c.json("appels"), ["maj"]);
});
test("écrans : sans l'APK 4 (Chrome, APK d'avant), l'ancienne voie", async () => {
  const b = await chargerCarnet({ stockage: avecCtx() });
  assert.equal(await b.evaluer("majEcrans()"), null);
  const c = await chargerCarnet({ stockage: avecCtx(), pont: {} });
  assert.equal(await c.evaluer("majEcrans()"), null);
});
