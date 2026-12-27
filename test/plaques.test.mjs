// La pile de plaques, le râtelier et l'échelle de la vue Exercice (plaques.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { crans, pile, echelle, CRANS } from "../plaques.js";
import { chargerCarnet } from "./banc.mjs";
import { avecCtxSansSs, DC } from "./fixtures.mjs";

test("pile : la fenêtre reste en place autour de la dernière fois quand on change de cran", () => {
  const a = crans({ c: 32.5, pas: 2.5, ref: 30 });
  assert.deepEqual(a, [20, 22.5, 25, 27.5, 30, 32.5, 35, 37.5, 40]);
  assert.deepEqual(crans({ c: 40, pas: 2.5, ref: 30 }), a);
  assert.ok(crans({ c: 60, pas: 2.5, ref: 30 }).includes(60));
});
test("pile : jamais de charge nulle ou négative, ni au-delà des haltères de la salle", () => {
  assert.equal(crans({ c: 5, pas: 2.5, ref: 5 })[0], 2.5);
  const h = crans({ c: 24, pas: 2, ref: 22, max: 28 });
  assert.equal(h.at(-1), 28); assert.equal(h.length, CRANS);
});
test("pile : une charge hors cran est montrée telle quelle", () => {
  assert.ok(crans({ c: 31.25, pas: 2.5, ref: 30 }).includes(31.25));
  assert.deepEqual(crans({ c: 0, pas: 2.5 }), []);
});
test("pile et échelle : un seul choix, le repère de la dernière fois", () => {
  const h = pile({ c: 32.5, pas: 2.5, ref: 30, repere: "19/12" });
  assert.equal((h.match(/aria-pressed="true"/g) || []).length, 1);
  assert.match(h, /data-cran="30" class="avant"[^>]*aria-label="30 kg, le 19\/12"/);
  assert.match(echelle({ r: 7, ref: 6, repere: "20/12" }), /data-barreau="7" class="choisi"/);
});
test("vue Exercice : toucher un cran règle la charge de la série à faire", async () => {
  const b = await chargerCarnet({ stockage: avecCtxSansSs() });
  b.evaluer(`vueAuto = false; vue = "exercice"; ouvert = ${JSON.stringify(DC)}; dessiner()`);
  assert.match(b.json(`corpsGrand("serie")`), /data-cran="45"/);
  b.evaluer(`reglerCran({ cran: "45" })`);
  assert.equal(b.json(`aFaire(${JSON.stringify(DC)}).l.c`), 45);
  b.evaluer(`reglerCran({ cran: "0" })`);
});
