// Deux carnets ouverts sur la même journée, une base simulée qui compare les versions comme carnet_ecrire
// (migration 2026-12-28). Audit du 2026-12-28 : une case de Santé cochée sur le second vidait la séance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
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
