// Revue du 2026-12-31, lot montre, Tony et musique : le rang des gestes, l'attente de Tony, le lecteur, le minuteur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet, deplier } from "./banc.mjs";
import { JOUR, DC, avecCtx, appui } from "./fixtures.mjs";

const q = JSON.stringify, T0 = appui(0).ts * 1000, CLE = { "carnet:cle": "cle-d-essai-0000000" };
let n = 1794330342;
const geste = (g, ts, plus = {}) => ({ type: "geste", n: ++n, ts, g, j: JOUR, ...plus });
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };
const series = (b) => b.json(`seanceDuJour().exos.find((e) => e.nom === ${q(DC)})?.series ?? []`).map((s) => [s.m ? Number(s.m.split("|")[2]) : null, s.c, s.e ?? null]);
const dernier = (b, cle) => b.pont.envoyes.filter((x) => x.cle === cle).at(-1).message;
// L'horloge du banc est figée : ici elle avance à la main.
const HORLOGE = `{ const V = Date; globalThis.__M = Date.now(); globalThis.Date = class Date extends V { constructor(...a) { if (a.length) super(...a); else super(globalThis.__M); } static now() { return globalThis.__M; } }; }`;
// Trois séries validées au poignet, la première retirée au téléphone : rangs 0 et 1 ici, « 1 » et « 2 » à la montre.
async function troisMoinsUne() {
  const b = await chargerCarnet({ stockage: avecCtx(CLE), pont: {}, maintenant: "2026-11-09T16:57:00+01:00" });
  b.evaluer(HORLOGE);
  for (let k = 0; k < 3; k++) {
    const ts = T0 + k * 180000;
    b.evaluer(`__M = ${ts + 1000}`);
    await recevoir(b, geste("appui", ts, { a: appui(k, { ts: ts / 1000, vm: 2 }) }));
  }
  b.evaluer(`retirerSerie(${q(DC)}, 0); dessiner()`); await b.attendre();
  return b;
}

test("après un retrait : la charge réglée au poignet va à la série à faire, pas à celle déjà faite sous ce numéro", async () => {
  const b = await troisMoinsUne(), ts = T0 + 360000 + 200000;   // repos (150 s) fini
  b.evaluer(`__M = ${ts}`);
  const k = deplier(dernier(b, "plan"))[0].k;
  assert.equal(k, 2);
  await recevoir(b, geste("regler", ts, { nom: DC, k, ech: false, champ: "c", v: 45 }));
  assert.deepEqual(series(b), [[1, 42.5, null], [2, 42.5, null]]);
  assert.equal(b.json(`lignesDe(${q(DC)}).L[2].c`), 45);
});

test("après un retrait : pendant le repos, la correction du poignet va à la série qu'il vient de faire ; la bulle règle celle à faire", async () => {
  const b = await troisMoinsUne(), ts = T0 + 360000 + 20000;
  b.evaluer(`__M = ${ts}`);
  await recevoir(b, geste("regler", ts, { nom: DC, k: 2, ech: false, champ: "c", v: 45 }));
  assert.deepEqual(series(b).map((s) => s[1]), [42.5, 45]);
  await recevoir(b, { ...geste("regler", ts, { nom: DC, k: 2, ech: false, champ: "r", v: 4 }), n: 5, src: "bulle" });
  assert.equal(b.json(`lignesDe(${q(DC)}).L[2].r`), 4);
});

test("après un retrait : la réserve va à la série dont le carnet a posé la question, notée au téléphone ou au poignet", async () => {
  const b = await troisMoinsUne();
  // la question reposée par le carnet vise le rang 1 (« 2 » à la montre) : la réponse n'allait pas à « 1 », plus haut
  assert.equal(dernier(b, "repos").r.ef.k, 1);
  await recevoir(b, geste("reserve", T0 + 370000, { nom: DC, k: 1, e: 3 }));
  assert.deepEqual(series(b).map((s) => s[2]), [null, 3]);
  // la suivante au téléphone : rang 2, comme le numéro de la précédente à la montre
  b.evaluer(`__M = ${T0 + 700000}; validerSerie(${q(DC)}); dessiner()`); await b.attendre();
  assert.equal(dernier(b, "repos").r.ef.k, 2);
  await recevoir(b, geste("reserve", T0 + 710000, { nom: DC, k: 2, e: 1 }));
  assert.deepEqual(series(b).map((s) => s[2]), [null, 3, 1]);
});

test("une réserve donnée avant la série notée au téléphone reste à la série d'avant", async () => {
  const b = await troisMoinsUne();
  b.evaluer(`__M = ${T0 + 700000}; validerSerie(${q(DC)}); dessiner()`); await b.attendre();
  await recevoir(b, geste("reserve", T0 + 400000, { nom: DC, k: 2, e: 1 }));   // lue en retard
  assert.deepEqual(series(b).map((s) => s[2]), [null, 1, null]);
});

test("Tony : la relecture s'espace quand le message n'est pas pris, et s'arrête hors ligne", async () => {
  const b = await chargerCarnet({ stockage: avecCtx(CLE) });
  b.evaluer(HORLOGE);
  b.evaluer(`tonyEtat = { doc: null, maj: null, attente: [{ uid: "u", genre: "dire", texte: "x", pris: null }] }; globalThis.__d = []; setTimeout = (f, ms) => { __d.push(ms); return 1; }`);
  const delai = (s) => b.json(`(__M += ${s * 1000}, programmerTony(), __d.at(-1))`);
  assert.deepEqual([delai(0), delai(50), delai(20), delai(300)], [3000, 3000, 15000, 30000]);
  b.evaluer(`tonyEtat.attente[0].pris = "2026-11-09T16:00:00Z"`);
  assert.equal(delai(0), 3000);   // Tony l'a pris : la réponse est proche
  b.evaluer("navigator.onLine = false; __d = []; programmerTony()");
  assert.deepEqual(b.json("__d"), []);
});

test("Tony : un tableau réduit à ses tirets ne casse ni md() ni le fil ; un délai dépassé n'est pas un refus", async () => {
  const b = await chargerCarnet({ stockage: avecCtx(CLE) });
  assert.equal(b.evaluer(`md("|---|---|")`), "");
  assert.match(b.evaluer(`md("| a |\\n|---|\\n| b |")`), /<th>a<\/th>[\s\S]*<td>b<\/td>/);
  b.evaluer(`tonyEtat = { doc: { fil: [{ qui: "tony", texte: "avant\\n|---|---|\\naprès", heure: "10:00" }] }, attente: [] }`);
  assert.match(b.evaluer("filTony()"), /avant[\s\S]*après/);
  b.evaluer(`globalThis.console = { ...console, warn() {} }; fetch = async () => { throw Object.assign(new Error("trop long"), { code: 23 }); }`);   // 23 : DOMException TimeoutError
  await b.evaluer("passerTony()");
  assert.equal(b.json("tonyPanne"), "pas de réseau");
});

// Fausse IndexedDB : une transaction peut échouer à la validation (quota), une connexion fermée lève à transaction().
const IDB = `globalThis.idb = { blobs: new Map(["a.mp3", "b.mp3", "c.mp3"].map((x) => [x, { b: x }])), fermee: false, quota: false, ouvertures: 0 };
globalThis.indexedDB = { open() { const r = {}, num = ++idb.ouvertures; const db = { transaction() {
    if (idb.fermee && num === 1) throw Object.assign(new Error("fermée"), { name: "InvalidStateError" });
    const tx = {}, faire = (f) => { const d = {}; setImmediate(() => { d.result = f(); d.onsuccess?.(); setImmediate(() => (idb.quota ? tx.onabort?.() : tx.oncomplete?.())); }); return d; };
    tx.objectStore = () => ({ get: (k) => faire(() => (idb.blobs.has(k) ? { nom: k, blob: idb.blobs.get(k) } : undefined)),
      put: (v) => faire(() => { if (!idb.quota) idb.blobs.set(v.nom, v.blob); return v.nom; }), delete: (k) => faire(() => idb.blobs.delete(k)) });
    return tx; } };
  setImmediate(() => { r.result = db; r.onsuccess?.(); }); return r; } };
URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
globalThis.toasts = []; toast = (t) => toasts.push(t); globalThis.console = { ...console, warn() {} };
{ const a = audioEl(); a.paused = true; a.play = async () => { a.paused = false; }; a.pause = () => { a.paused = true; }; a.load = () => {}; a.removeAttribute = () => { a.src = ""; }; }`;
async function lecteur(pistes = ["a.mp3", "b.mp3", "c.mp3"]) {
  const b = await chargerCarnet({ stockage: avecCtx({ ...CLE, "carnet:playlist": pistes, "carnet:musique": { alea: false, i: 0 } }) });
  b.evaluer(IDB);
  return b;
}
const att = async (b) => { for (let i = 0; i < 4; i++) await b.attendre(); };

test("musique : une piste introuvable est passée, une connexion fermée rouverte, un refus de place dit", async () => {
  const b = await lecteur();
  b.evaluer(`idb.blobs.delete("b.mp3"); jouerPiste("a.mp3")`); await att(b);
  b.evaluer("pisteVoisine(1)"); await att(b);
  assert.equal(b.json("pisteChargee"), "c.mp3");
  b.evaluer("idb.fermee = true; pisteVoisine(1)"); await att(b);
  assert.deepEqual(b.json("[pisteChargee, idb.ouvertures]"), ["a.mp3", 2]);
  b.evaluer(`idb.blobs.clear(); pisteVoisine(1)`); await att(b);   // plus aucune : un tour, pas une boucle
  b.evaluer(`toasts.length = 0; idb.quota = true; ajouterMusiques([{ name: "gros.mp3", type: "audio/mpeg" }])`); await att(b);
  assert.match(b.json("toasts[0]"), /^0 musique/);
  assert.equal(b.json("playlist()").includes("gros.mp3"), false);
});

test("musique : effacer la piste en cours passe à la suivante ; la dernière coupe le son", async () => {
  const b = await lecteur();
  b.evaluer(`jouerPiste("a.mp3")`); await att(b);
  b.evaluer(`supprimerMusique("a.mp3")`); await att(b);
  assert.deepEqual(b.json("[pisteChargee, playlist()[reglMus.i], audioEl().paused]"), ["b.mp3", "b.mp3", false]);
  const c = await lecteur(["a.mp3"]);
  c.evaluer(`jouerPiste("a.mp3")`); await att(c);
  c.evaluer(`supprimerMusique("a.mp3")`); await att(c);
  assert.deepEqual(c.json("[pisteChargee, audioEl().paused, audioEl().src]"), [null, true, ""]);
});

test("musique : barre hors de l'onglet et boutons au repos seulement avec une piste dans le lecteur", async () => {
  const b = await lecteur();
  const classe = (o) => b.evaluer(`onglet = "${o}"; dessiner(); document.getElementById("miniplayer").className`);
  assert.deepEqual([classe("sante"), classe("musique"), classe("seance")], ["miniplayer", "miniplayer actif", "miniplayer"]);
  b.evaluer(`validerSerie(${q(DC)}); dite(); dessiner()`);
  const corps = () => b.evaluer("corpsGrand(etatGrand())");
  assert.match(corps(), /g-chrono/);
  assert.doesNotMatch(corps(), /g-musique/);
  b.evaluer(`jouerPiste("a.mp3")`); await att(b);
  assert.match(corps(), /g-musique[\s\S]*data-mus="play"[^>]*pause[\s\S]*data-mus="suiv"/);
  assert.equal(classe("sante"), "miniplayer actif");
});

test("barre de son : un second doigt pendant le glissement la remet en place", async () => {
  const b = await lecteur();
  b.evaluer(`globalThis.__s = { transform: "translateX(40px)", opacity: "0.8" }; glisseMini = { el: { style: __s, animate: () => ({}) }, x: 0, y: 0, sens: true }; lacherMini(0)`);
  assert.deepEqual(b.json("__s"), { transform: "", opacity: "" });
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../app.js", import.meta.url), "utf8"), /"touchstart", \(ev\) => \{\n  if \(glisseMini\) lacherMini\(0\);/);
});

test("minuteur : quatre fois par seconde pendant le repos, une fois ensuite, arrêté page cachée ; l'écran peut s'éteindre après 15 min", async () => {
  const b = await chargerCarnet({ stockage: avecCtx(CLE) });
  b.evaluer(HORLOGE);
  b.evaluer(`lancerRepos(${q(DC)}, "x", "")`);
  assert.equal(b.json("rythmeTic()"), 250);
  b.visibilite(false);
  assert.equal(b.json("rythmeTic()"), 250);   // il sonne la fin
  b.evaluer(`__M = minu.fin + 1; sonne = true`);
  assert.equal(b.json("rythmeTic()"), 0);
  b.visibilite(true);
  assert.equal(b.json("rythmeTic()"), 1000);
  b.evaluer(`verrou = null; verrouDemande = false; globalThis.pris = 0; globalThis.rendus = 0; navigator.wakeLock = { request: async () => { pris++; return { addEventListener() {}, release: async () => { rendus++; verrou = null; } }; } }; gesteVu()`);
  await b.attendre();
  assert.deepEqual(b.json("[pris, rendus]"), [1, 0]);
  b.evaluer("__M += 16 * 60000"); b.lancerMinuteurs();
  assert.deepEqual(b.json("[pris, rendus]"), [1, 1]);
  b.evaluer("ecranAllume()"); assert.equal(b.json("pris"), 1);   // un réaffichage de fond ne le rallume pas
  b.evaluer("gesteVu()"); assert.equal(b.json("pris"), 2);
});
