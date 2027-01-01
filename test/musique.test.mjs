// Les playlists « Motivation » et « Sport » de l'onglet Musique (2026-12-19).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargerCarnet } from "./banc.mjs";
import { avecCtx } from "./fixtures.mjs";

const carnet = (plus = {}) => chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-d-essai-0000000",
  "carnet:playlist": ["a.mp3", "b.mp3", "c.mp3", "d.mp3"], ...plus }) });

test("une piste se range dans l'une, l'autre ou les deux playlists, et s'en retire", async () => {
  const b = await carnet();
  b.evaluer(`rangerPiste("c.mp3", "sport"); rangerPiste("a.mp3", "sport"); rangerPiste("a.mp3", "motivation")`);
  assert.deepEqual(b.json(`pistesDe("sport")`), ["a.mp3", "c.mp3"]);   // l'ordre de la liste entière
  assert.deepEqual(b.json(`pistesDe("motivation")`), ["a.mp3"]);
  assert.equal(b.json(`pistesDe("").length`), 4);
  b.evaluer(`rangerPiste("a.mp3", "sport")`);
  assert.deepEqual(b.json(`pistesDe("sport")`), ["c.mp3"]);
  assert.deepEqual(b.json(`lire("carnet:listes-musique", null)`), { motivation: ["a.mp3"], sport: ["c.mp3"], running: [] });
});

test("suivant et précédent restent dans la playlist lancée", async () => {
  const b = await carnet({ "carnet:listes-musique": { motivation: [], sport: ["a.mp3", "c.mp3"] }, "carnet:musique": { alea: false, i: 0, file: "sport" } });
  assert.equal(b.json("nomVoisin(1)"), "c.mp3");
  assert.equal(b.json("nomVoisin(-1)"), "c.mp3");
  b.evaluer("reglMus.i = 2");
  assert.equal(b.json("nomVoisin(1)"), "a.mp3");
  b.evaluer("reglMus.alea = true");
  for (let k = 0; k < 10; k++) assert.equal(b.json("nomVoisin(1)"), "a.mp3");
  b.evaluer("reglMus.alea = false; reglMus.i = 1");   // la piste en cours vient d'être retirée de la playlist
  assert.equal(b.json("nomVoisin(1)"), "c.mp3");
  assert.equal(b.json("nomVoisin(-1)"), "a.mp3");
});

test("sans playlist (réglages d'avant), toutes les pistes s'enchaînent ; une playlist vidée aussi", async () => {
  const b = await carnet({ "carnet:musique": { alea: false, i: 3 } });
  assert.equal(b.json("nomVoisin(1)"), "a.mp3");
  assert.equal(b.json("nomVoisin(-1)"), "c.mp3");
  b.evaluer(`reglMus.file = "sport"`);
  assert.equal(b.json("nomVoisin(1)"), "a.mp3");
});

test("supprimer une piste la retire des playlists et garde la piste en cours", async () => {
  const b = await carnet({ "carnet:listes-musique": { motivation: ["a.mp3"], sport: ["a.mp3", "c.mp3"] }, "carnet:musique": { alea: false, i: 2 } });
  b.evaluer(`oublierPiste("a.mp3")`);
  assert.deepEqual(b.json(`lire("carnet:listes-musique", null)`), { motivation: [], sport: ["c.mp3"], running: [] });
  assert.equal(b.json("playlist()[reglMus.i]"), "c.mp3");
});

test("l'onglet : filtres, boutons de rangement ; ✕ seulement dans « Toutes », après « Modifier »", async () => {
  const b = await carnet({ "carnet:listes-musique": { motivation: [], sport: ["b.mp3"] } });
  assert.doesNotMatch(b.evaluer("musique()"), /data-mus="suppr"/);
  b.evaluer("musModif = true");
  const toutes = b.evaluer("musique()");
  assert.match(toutes, /data-liste="motivation"[\s\S]*data-liste="sport"/);
  assert.equal((toutes.match(/data-mus="ranger"/g) || []).length, 12);
  assert.equal((toutes.match(/data-mus="suppr"/g) || []).length, 4);
  b.evaluer(`reglMus.vue = "sport"`);
  const sport = b.evaluer("musique()");
  assert.match(sport, /data-nom="b.mp3"/);
  assert.doesNotMatch(sport, /data-nom="a.mp3"|data-mus="suppr"/);
  b.evaluer(`reglMus.vue = "motivation"`);
  assert.match(b.evaluer("musique()"), /Aucune musique dans « Motivation »/);
});

test("le lecteur n'affiche plus d'emoji", async () => {
  const b = await carnet();
  b.evaluer(`onglet = "musique"; majMini()`);
  const h = b.evaluer(`document.getElementById("miniplayer").innerHTML`);
  assert.match(h, /data-mus="play"[^>]*><svg/);
  assert.doesNotMatch(h, /[⏮⏸▶⏭☰]/u);
});

// Le banc n'a pas de vrai champ de fichiers : c'est le code qui est relu (vu dans Chrome : 7 mp3 choisis, 1 seul ajouté).
test("les fichiers choisis sont copiés avant que le champ soit vidé", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /ajouterMusiques\(\[\.\.\.ev\.target\.files\]\)/);
});

test("playlists en icônes, « Running » comprise, avec leur nom pour les lecteurs d'écran", async () => {
  const b = await carnet({ "carnet:listes-musique": { motivation: [], sport: [] } });   // rangement d'avant la v87
  b.evaluer(`rangerPiste("b.mp3", "running")`);
  assert.deepEqual(b.json(`pistesDe("running")`), ["b.mp3"]);
  const h = b.evaluer("musique()");
  // Demande du 2026-12-29 : des icônes à la place des mots ; seule la playlist affichée porte son nom.
  assert.match(h, /data-liste="sport" aria-pressed="false" aria-label="Sport, 0"><svg/);
  assert.doesNotMatch(h, /<b>(Motivation|Sport|Running)<\/b>/);
  assert.match(b.evaluer(`reglMus.vue = "sport"; musique()`), /<b>Sport<\/b>/);
  assert.match(h, /data-liste="running" data-nom="b.mp3" aria-pressed="true" aria-label="Running"><svg/);
});

test("barre de son écartée : absente ailleurs, le lecteur reste dans Musique", async () => {
  const b = await carnet({ "carnet:musique": { alea: false, i: 0, ecarte: true } });
  b.evaluer(`pisteChargee = "a.mp3"`);   // une piste dans le lecteur : sans elle, pas de barre hors de Musique
  const classe = (o) => b.evaluer(`onglet = "${o}"; dessiner(); document.getElementById("miniplayer").className`);
  assert.equal(classe("seance"), "miniplayer");
  assert.equal(classe("musique"), "miniplayer actif");
  assert.equal(classe("sante"), "miniplayer");
  b.evaluer(`reglMus.ecarte = false; majMini()`);
  assert.equal(classe("sante"), "miniplayer actif");
});
