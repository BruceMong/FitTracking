// Revue de design de janvier 2027 : ce qui se vérifie sans écran (les captures ont été regardées à part).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargerCarnet } from "./banc.mjs";
import { DC, ELE, avecCtxSansSs } from "./fixtures.mjs";
import { pile, echelle } from "../plaques.js";
const q = JSON.stringify;
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const carnet = () => chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-d-essai-0000000" }) });
const page = (b) => b.evaluer(`dessiner(); document.querySelector("#app").innerHTML`);
const nb = (h, re) => (h.match(re) || []).length;

test("la pile et l'échelle prennent le nombre de crans demandé, neuf d'office", () => {
  assert.equal(nb(pile({ c: 50, pas: 2.5 }), /data-cran/g), 9);
  const h = pile({ c: 50, pas: 2.5, n: 7 });
  assert.equal(nb(h, /data-cran/g), 7);
  assert.match(h, /data-cran="50" class="choisi"/);
  assert.equal(nb(echelle({ r: 6, n: 7 }), /data-barreau/g), 7);
});

test("toutes les fenêtres sont des feuilles du bas, nommées, avec un bouton plein au pied", () => {
  const dialogues = html.match(/<dialog[^]*?<\/dialog>/g);
  assert.equal(dialogues.length, 3);
  for (const d of dialogues) { assert.match(d, /^<dialog id="\w+" class="feuille"/); assert.match(d, /class="f-pied"[^]*class="gros/); }
  assert.match(html, /id="fiche" class="feuille" aria-label=/);
  assert.match(html, /id="ajout" class="feuille" aria-labelledby="ajout-titre"/);
});

test("le pied de la feuille : « OK » sur une série, « Fermer » sur le menu, absent du bilan et de la note", async () => {
  const b = await carnet();
  const pied = (sujet) => b.json(`(ouvrirFeuille("x", ${q(sujet)}), [$("#feuille-pied").hidden, $("#feuille-ok").textContent])`);
  assert.deepEqual(pied({ quoi: "serie", nom: DC, k: 0 }), [false, "OK"]);
  assert.deepEqual(pied({ quoi: "menu", nom: DC }), [false, "Fermer"]);
  assert.equal(pied({ quoi: "note", nom: DC })[0], true);
  assert.equal(pied({ quoi: "bilan" })[0], true);
});

test("la feuille d'une série pose la même question de réserve que « Ta série N », avec « à fond » et « facile »", async () => {
  const b = await carnet();
  b.evaluer(`seanceDuJour().exos.push({ nom: ${q(DC)}, series: [{ c: 40, r: 6, t: "18:00", e: 2 }] })`);
  const h = b.evaluer(`feuilleSerie(${q(DC)}, 0, false)`);
  assert.match(h, /Combien tu aurais pu en faire de plus/);
  assert.match(h, /data-f-reserve="2" class="choisi"/);
  assert.match(h, /à fond/); assert.match(h, /facile/);
});

test("le superset s'annonce dès la première série, et au repos de la paire", async () => {
  const b = await carnet();
  const ecran = (etat) => b.evaluer(`corpsGrand(${q(etat)})`);
  b.evaluer(`ouvrirCarte(${q(ELE)})`);
  assert.doesNotMatch(ecran("serie"), /superset avec/);
  b.evaluer(`basculerSuperset(${q(ELE)}); ouvrirCarte(${q(ELE)})`);
  const part = b.evaluer(`partenaireSuperset(${q(ELE)})`);
  assert.match(ecran("serie"), new RegExp(`série 1 sur \\d · superset avec ${part}`));
  b.evaluer(`minu = { nom: ${q(ELE)}, mode: "repos", fin: Date.now() + 60000, duree: 120, restant: null }`);
  assert.match(ecran("repos"), new RegExp(`Superset : puis (${part}|${ELE}), sans repos`));
});

test("Liste : en-tête réduit une fois la séance commencée, « Fin de séance » juste après les exercices", async () => {
  const b = await carnet();
  let h = page(b);
  assert.equal(b.evaluer("document.body.dataset.entamee"), undefined);
  assert.match(h, /en-cours" aria-current="step"/);
  b.evaluer(`seanceDuJour().exos.push({ nom: ${q(DC)}, series: [{ c: 40, r: 6, t: "18:00" }] })`);
  h = page(b);
  assert.equal(b.evaluer("document.body.dataset.entamee"), "1");
  assert.ok(h.indexOf("data-fin-seance") > h.lastIndexOf('class="carte exo'));
  assert.ok(h.indexOf("data-fin-seance") < h.indexOf("Glisser une série faite"));
});

test("sans programme reçu : le message en tête, pas d'en-tête de colonnes vide", async () => {
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-d-essai-0000000" } });
  const h = page(b);
  assert.match(h, /Ton programme n'est pas encore arrivé/);
  assert.ok(h.indexOf("pas encore arrivé") < h.indexOf('id="ajouter"'));
  assert.doesNotMatch(h, /l-tete/);
});

test("sans clé : Musique s'ouvre, les autres onglets restent sur l'accueil", async () => {
  const b = await chargerCarnet({ stockage: {} });
  assert.match(page(b), /Relier ce téléphone/);
  b.evaluer(`allerOnglet("sante")`);
  assert.equal(b.evaluer("onglet"), "seance");
  b.evaluer(`allerOnglet("musique")`);
  assert.match(page(b), /Ajouter des musiques/);
});

test("un point d'alerte dit ce qu'il veut dire ; rien quand tout va bien", async () => {
  const b = await carnet();
  assert.match(b.evaluer(`tuile("Nuit", "5h", "", "hier", "jaune")`), /pastille jaune"><\/i>à surveiller</);
  assert.doesNotMatch(b.evaluer(`tuile("Nuit", "8h", "", "hier", "vert")`), /pastille/);
});

test("barre d'onglets : navigation nommée, page courante dite, une icône par onglet", () => {
  const barre = html.match(/<nav class="onglets" aria-label="[^"]+">[^]*?<\/nav>/)[0];
  assert.equal(nb(barre, /<svg/g), 5);
  assert.match(barre, /data-onglet="seance" class="choisi" aria-current="page"/);
});
