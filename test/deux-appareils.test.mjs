// Deux carnets ouverts sur la même journée, une base simulée qui compare les versions comme carnet_ecrire
// (migration 2026-12-28). Audit du 2026-12-28 : une case de Santé cochée sur le second vidait la séance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet, StockageFactice } from "./banc.mjs";
import { DC, avecCtx } from "./fixtures.mjs";

const q = JSON.stringify, copie = (x) => JSON.parse(JSON.stringify(x));
function base({ ancienne = false } = {}) {
  const b = { docs: {}, ecrits: 0, perdre: 0 };
  b.reponses = {
    carnet_lire: () => ({ contexte: null, seances: Object.values(copie(b.docs)) }),
    carnet_ecrire: (c) => {
      if (ancienne && "p_base" in c) throw { status: 404, code: "PGRST202", message: "fonction inconnue" };
      const vu = b.docs[c.p_jour];
      if (c.p_base != null && vu && vu.maj !== c.p_base) throw { status: 400, code: "CA409", message: "séance changée", details: q(vu) };
      b.docs[c.p_jour] = copie(c.p_doc); b.ecrits++;
      if (b.perdre-- > 0) throw { status: 503, message: "réponse perdue" };
      return "2026-11-09T16:00:00Z";
    },
  };
  return b;
}
const ouvrir = async (b) => { const c = await chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-essai" }), reponses: b.reponses }); c.evaluer("void charger()"); await c.attendre(); return c; };
const envoyer = async (c) => { c.evaluer("void synchroniser()"); for (let i = 0; i < 6; i++) await c.attendre(); };
const nb = (d) => (d.exos.find((e) => e.nom === DC)?.series || []).length;
const seule = (b) => Object.values(b.docs)[0];

test("deux appareils : une case de Santé sur le second, en retard, garde la séance du premier", async () => {
  const b = base(), B = await ouvrir(b), A = await ouvrir(b);
  A.evaluer(`for (let i = 0; i < 3; i++) validerSerie(${q(DC)})`); await envoyer(A);
  assert.equal(nb(seule(b)), 3);
  B.evaluer(`geste("journal", "Énergie", 4)`); await envoyer(B);
  assert.equal(nb(seule(b)), 3);
  assert.equal(seule(b).journal["Énergie"].v, 4);
  assert.equal(nb(B.json("doc")), 3);
  // Le premier continue : sa série suivante garde la case du second.
  A.evaluer(`validerSerie(${q(DC)})`); await envoyer(A);
  assert.equal(nb(seule(b)), 4);
  assert.equal(seule(b).journal["Énergie"].v, 4);
  assert.equal(A.json(`lire("carnet:seance:" + jour).sale`), false);
});
test("deux appareils : une série retirée sur l'un ne revient pas par l'autre", async () => {
  const b = base(), A = await ouvrir(b);
  A.evaluer(`validerSerie(${q(DC)}); doc.exos[0].series[0].t = "10:00:00"; validerSerie(${q(DC)}); sauver()`); await envoyer(A);
  const B = await ouvrir(b);
  assert.equal(nb(B.json("doc")), 2);
  B.evaluer(`geste("journal", "Énergie", 4)`); await envoyer(B);
  A.evaluer(`retirerSerie(${q(DC)}, 1); sauver()`); await envoyer(A);
  assert.equal(nb(seule(b)), 1);
  assert.equal(seule(b).journal["Énergie"].v, 4);
});
test("envoi arrivé mais réponse perdue : la série retirée ensuite reste retirée", async () => {
  const b = base(), A = await ouvrir(b);
  b.perdre = 1;
  A.evaluer(`validerSerie(${q(DC)})`); await envoyer(A);
  assert.equal(nb(seule(b)), 1);
  A.evaluer(`retirerSerie(${q(DC)}, 0); sauver()`); await envoyer(A);
  assert.equal(nb(seule(b)), 0);
  assert.equal(nb(A.json("doc")), 0);
});
test("question « Ta série N » en cours : elle suit sa série quand les deux séances sont réunies", async () => {
  const b = base(), A = await ouvrir(b), B = await ouvrir(b);
  B.evaluer(`validerSerie(${q(DC)}); doc.exos[0].series[0].t = "00:00:01"; sauver()`); await envoyer(B);
  A.evaluer(`validerSerie(${q(DC)}); doc.exos[0].series[0].r = 3; sauver()`); await envoyer(A);
  assert.equal(nb(A.json("doc")), 2);
  assert.equal(A.json("serieDEffort(minu.effort).r"), 3);
});
test("base d'avant la migration : l'envoi passe sans comparer, comme avant", async () => {
  const b = base({ ancienne: true }), A = await ouvrir(b);
  A.evaluer(`validerSerie(${q(DC)})`); await envoyer(A);
  assert.equal(nb(seule(b)), 1);
  assert.equal(A.json("baseSansGarde"), true);
});

// Deux onglets du même navigateur : stockage partagé, séance en mémoire propre à chacun.
async function onglets(b) {
  const p = new StockageFactice(), o = () => chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-essai" }), reponses: b.reponses, partage: p });
  const A = await o(), B = await o();
  for (const c of [A, B]) { c.evaluer("void charger()"); await c.attendre(); }
  return { p, A, B, garde: () => JSON.parse(p.getItem("carnet:seance:2026-11-09")).doc };
}
const plusTard = (c, min) => c.evaluer(`Date.now = () => ${Date.parse("2026-11-09T17:00:00+01:00")} + ${min} * 60000`);
test("deux onglets : une case touchée sur l'onglet en retard, avant sa relecture du serveur, garde les séries", async () => {
  const b = base(), { A, B, garde } = await onglets(b);
  A.evaluer(`for (let i = 0; i < 3; i++) validerSerie(${q(DC)})`); await envoyer(A);
  plusTard(B, 30); B.evaluer(`geste("journal", "Énergie", 4)`); await envoyer(B);
  assert.equal(nb(seule(b)), 3); assert.equal(nb(garde()), 3); assert.equal(nb(B.json("doc")), 3);
  assert.equal(seule(b).journal["Énergie"].v, 4);
});
test("deux onglets : modifiés chacun de son côté, puis une série retirée : rien ne se perd, rien ne revient", async () => {
  const b = base(), { A, B, garde } = await onglets(b);
  A.evaluer(`validerSerie(${q(DC)}); doc.exos[0].series[0].t = "10:00:00"; sauver(); validerSerie(${q(DC)})`); await envoyer(A);
  plusTard(B, 30); B.evaluer("rattraperOnglet()"); assert.equal(nb(B.json("doc")), 2);
  B.evaluer(`retirerSerie(${q(DC)}, 0); sauver()`); await envoyer(B);
  plusTard(A, 40); A.evaluer(`geste("journal", "Énergie", 4)`); await envoyer(A);
  assert.equal(nb(seule(b)), 1); assert.equal(nb(garde()), 1); assert.equal(seule(b).journal["Énergie"].v, 4);
});
test("réponse perdue, série retirée, puis longtemps sans réseau : elle ne revient pas", async () => {
  const b = base(), A = await ouvrir(b), vrai = b.reponses.carnet_ecrire;
  b.perdre = 1; A.evaluer(`validerSerie(${q(DC)})`); await envoyer(A);
  A.evaluer(`retirerSerie(${q(DC)}, 0); sauver()`);
  b.reponses.carnet_ecrire = () => { throw { status: 503, message: "réseau coupé" }; };
  for (let i = 0; i < 8; i++) await envoyer(A);
  b.reponses.carnet_ecrire = vrai; await envoyer(A);
  assert.equal(nb(seule(b)), 0); assert.equal(nb(A.json("doc")), 0);
});
