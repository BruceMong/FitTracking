// Glisser un doigt à l'horizontale : l'onglet voisin (2026-12-10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargerCarnet } from "./banc.mjs";
import { avecCtx } from "./fixtures.mjs";

test("ongletVoisin : l'ordre de la barre, rien au bout, ni court, ni en biais", async () => {
  const b = await chargerCarnet({ stockage: avecCtx() });
  const depuis = (nom, dx, dy = 0) => b.json(`(onglet = ${JSON.stringify(nom)}, ongletVoisin(${dx}, ${dy}))`);
  assert.equal(depuis("seance", -80), "sante");
  assert.equal(depuis("sante", 80), "seance");
  assert.equal(depuis("progres", -80, 40), "tony");
  assert.equal(depuis("seance", 80), null);
  assert.equal(depuis("musique", -80), null);
  assert.equal(depuis("sante", -59), null);
  assert.equal(depuis("sante", -80, 60), null);
});

test("ONGLETS suit la barre de la page", async () => {
  const b = await chargerCarnet({ stockage: avecCtx() });
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const barre = html.slice(html.indexOf('<div class="onglets">')).split("</div>")[0];
  assert.deepEqual(b.json("ONGLETS"), [...barre.matchAll(/data-onglet="(\w+)"/g)].map((m) => m[1]));
});
