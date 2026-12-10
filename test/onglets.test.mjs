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

test("chaque onglet garde sa place ; l'onglet déjà ouvert remonte en haut", async () => {
  const b = await chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-d-essai-0000000" }) });
  b.evaluer(`globalThis.vus = []; globalThis.scrollTo = (x, y) => { vus.push(y); globalThis.scrollY = y; }; onglet = "progres"; scrollY = 2000`);
  b.evaluer(`allerOnglet("sante"); dessiner()`);
  b.evaluer(`scrollY = 300; allerOnglet("progres"); dessiner()`);
  b.evaluer(`dessiner()`);   // un réaffichage ne redéfile pas
  b.evaluer(`allerOnglet("progres"); dessiner()`);
  assert.deepEqual(b.json("vus"), [0, 2000, 0]);
});

test("un long mot de Tony est replié, « Lire la suite » le déplie ; un court reste entier", async () => {
  const b = await chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-d-essai-0000000" }) });
  const page = (texte) => { b.evaluer(`ctx.aujourdhui = jour; ctx.conseil = { titre: "Tony", texte: ${JSON.stringify(texte)}, niveau: "repos" }; vue = "liste"; vueAuto = false; dessiner()`); return b.evaluer(`$("#app").innerHTML`); };
  assert.match(page("mot ".repeat(100)), /mot-texte court[\s\S]*Lire la suite/);
  b.evaluer("conseilOuvert = true");
  assert.match(page("mot ".repeat(100)), /mot-texte "[\s\S]*Réduire/);
  assert.doesNotMatch(page("Repos."), /data-conseil/);
});
