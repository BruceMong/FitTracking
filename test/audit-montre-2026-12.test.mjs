// Audit du 2026-12-02 (dialogue avec l'appli montre) : une régression par constat corrigé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet, deplier } from "./banc.mjs";
import { JOUR, DC, TRI, ELE, ctxPush, avecCtx, avecCtxSansSs, appui } from "./fixtures.mjs";
import { verdictAppui } from "../montre.js";
import { messagePlan } from "../pont.js";

const q = JSON.stringify;
const N = 1794330342, TS = appui(0).ts * 1000, MAINTENANT = Date.parse("2026-11-09T17:00:00+01:00");
const ID0 = `${JOUR}|${DC}|0`, ID1 = `${JOUR}|${DC}|1`;
const geste = (n, g, plus = {}) => ({ type: "geste", n, ts: TS, g, ...plus });
const avecCle = (plus = {}) => avecCtx({ "carnet:cle": "cle-essai", ...plus });
async function carnet(stockage = avecCle(), plus = {}) {
  const b = await chargerCarnet({ stockage, pont: {}, ...plus });
  await b.attendre(); b.pont.vider();
  return b;
}
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };
const series = (b, nom = DC) => b.json(`seanceDuJour().exos.find((e) => e.nom === ${q(nom)})?.series ?? []`);
const dernier = (b, cle) => b.pont.envoyes.filter((x) => x.cle === cle).at(-1)?.message;
const espionToasts = (b) => b.evaluer("globalThis.toasts = []; toast = (t) => toasts.push(t)");
// L'appui de la série k, une minute après le précédent, et son geste (à l'heure de l'appui).
const appuiA = (k, s = 0, plus = {}) => appui(k, { ts: appui(k).ts + s, ...plus });
const gesteAppui = (n, a) => ({ type: "geste", n, ts: a.ts * 1000, g: "appui", a });

// ── B. Une série retirée au téléphone qui n'est pas la dernière

test("B. verdictAppui : doublon sur (id, heure) ; une ligne décalée qui porte l'id d'un rang libre ne bloque plus", () => {
  const a = appuiA(1, 120);
  const d = (ligne) => ({ jour: JOUR, exos: [{ nom: DC, series: [ligne] }] });
  // la série du rang 1, notée par l'appui de 17:00, est passée au rang 0 (la première a été retirée)
  assert.equal(verdictAppui(d({ c: 42.5, r: 6, m: ID1, mt: a.ts }), a), "doublon");            // le même appui, par la base
  assert.equal(verdictAppui(d({ c: 42.5, r: 6, m: ID1, mt: a.ts }), { ...a, ts: a.ts + 90 }), "noter");   // un nouvel appui
  // ligne d'avant (sans heure) : l'id suffit si le rang est occupé, sinon il est libre
  assert.equal(verdictAppui(d({ c: 42.5, r: 6, m: ID1 }), a), "noter");
  assert.equal(verdictAppui({ jour: JOUR, exos: [{ nom: DC, series: [{ c: 1, r: 1 }, { c: 1, r: 1, m: ID1 }] }] }, a), "doublon");
});

test("B. série retirée au téléphone avant la dernière : l'appui suivant de la montre est noté, sa copie par la base non, et annuler vise la bonne ligne", async () => {
  const etat = { appuis: [] };
  const b = await carnet(avecCle(), { reponses: { carnet_montre_appuis: () => etat.appuis } });
  const a0 = appuiA(0), a1 = appuiA(1, 20), a1bis = appuiA(1, 40, { c: 45 });
  await recevoir(b, gesteAppui(N, a0), gesteAppui(N + 1, a1));
  b.evaluer(`retirerSerie(${q(DC)}, 0)`);
  assert.deepEqual(series(b).map((s) => s.m), [ID1]);
  // la montre, recalée sur le plan, refait la série 2 : même id, autre heure
  await recevoir(b, gesteAppui(N + 2, a1bis));
  assert.deepEqual(series(b).map((s) => [s.c, s.m, s.mt]), [[42.5, ID1, a1.ts], [45, ID1, a1bis.ts]]);
  // les trois appuis reviennent par la base : le retiré est annulé, les deux autres sont des doublons
  etat.appuis = [a0, a1, a1bis].map((appui, i) => ({ id: i + 1, appui }));
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(series(b).length, 2);
  // « annuler » de la montre : la dernière ligne qui porte l'id, pas la première
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 3, "annuler", { id: ID1 }))})`), "applique");
  assert.deepEqual(series(b).map((s) => s.mt), [a1.ts]);
  assert.deepEqual(b.stockage()[`carnet:montre-annules:${JOUR}`], [{ id: ID0, ts: a0.ts }, { id: ID1, ts: a1bis.ts }]);
});

test("B. échauffement retiré au téléphone : l'échauffement suivant de la montre (même id e0) est noté", async () => {
  const b = await carnet();
  const e = (s) => appui(0, { id: `${JOUR}|${DC}|e0`, ech: true, c: 20, r: 10, repos: 60, ts: appui(0).ts + s });
  b.evaluer(`lignesDe(${q(DC)}).st.ech = 2`);
  const e1 = { ...e(20), id: `${JOUR}|${DC}|e1`, k: 1 };
  await recevoir(b, gesteAppui(N, e(0)), gesteAppui(N + 1, e1));
  b.evaluer(`feuilleOuverte = { quoi: "serie", nom: ${q(DC)}, k: 0, ech: true }; clicFeuille({ hasAttribute: (a) => a === "data-f-retirer", dataset: {} }, ${q(DC)})`);
  const ech = () => b.json(`seanceDuJour().exos.find((x) => x.nom === ${q(DC)}).ech`);
  assert.deepEqual(ech().map((x) => x.m), [e1.id]);
  await recevoir(b, gesteAppui(N + 2, { ...e1, ts: e1.ts + 30 }));
  assert.equal(ech().length, 2);
});

// ── D. Repos d'échauffement lancé par la montre, superset actif

test("D. échauffement validé à la montre avec le superset actif : la série du même exercice suit, pas le partenaire", async () => {
  const b = await carnet();
  b.evaluer(`ouvert = ${q(TRI)}; lignesDe(${q(TRI)}).st.ech++`);
  const e = { id: `${JOUR}|${TRI}|e0`, nom: TRI, jour: JOUR, quand: "échauffement", ech: true, k: 0, c: 10, r: 10, t: "16:59:30",
    ts: MAINTENANT / 1000 - 30, repos: 60 };
  await recevoir(b, gesteAppui(N, e));
  assert.deepEqual(b.json("[minu.mode, minu.ech, minu.appli]"), ["repos", true, true]);
  assert.equal(b.json("exoGrand()"), TRI);
  assert.deepEqual(deplier(dernier(b, "plan")).slice(0, 2).map((x) => [x.nom, x.ech]), [[TRI, false], [ELE, false]]);
  // repos déjà fini à la lecture (appui tardif) : pas de minuteur, et la suite ouverte est encore le même exercice
  const c = await carnet();
  c.evaluer(`ouvert = ${q(TRI)}; lignesDe(${q(TRI)}).st.ech++`);
  await recevoir(c, gesteAppui(N, { ...e, ts: e.ts - 600 }));
  assert.deepEqual(c.json("[minu, ouvert]"), [null, TRI]);
});

// ── K. La cible de chaque exercice dans la liste de la montre

test("K. messagePlan : t, les cibles, à côté de s et seulement avec elle", () => {
  const plan = { jour: JOUR, etapes: [] };
  const s = [[DC, 4, 4], [TRI, 0, 3]], t = ["", "20 kg × 12"];
  assert.deepEqual(messagePlan(plan, {}, { v: 1, dg: 0, s, t }).t, t);
  assert.deepEqual(messagePlan(plan, {}, { v: 1, dg: 0, s, t }).s, s);   // s garde ses lignes de trois éléments
  assert.equal("t" in messagePlan(plan, {}, { v: 1, dg: 0, t }), false);
  assert.equal("t" in messagePlan(plan, {}, { v: 1, dg: 0, s }), false);
});

test("K. le plan Bluetooth porte la prochaine cible de chaque exercice (t, parallèle à s), vide une fois l'exercice fini", async () => {
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }));
  b.evaluer("envoyerPlanPont(true)");
  let m = dernier(b, "plan");
  assert.deepEqual(m.s.map((x) => x[0]), [DC, TRI, ELE]);
  assert.deepEqual(m.t, ["42,5 kg × 6", "20 kg × 12", "8 kg × 9"]);
  // une charge réglée change la cible : le plan repart, même si aucune étape ne changeait de forme
  b.evaluer(`regler(${q(ELE)}, 0, false, "c", 9); dessiner()`);
  assert.equal(dernier(b, "plan").t[2], "9 kg × 9");
  b.evaluer(`for (let i = 0; i < 4; i++) validerSerie(${q(DC)}); arreterRepos(); dessiner()`);
  m = dernier(b, "plan");
  assert.deepEqual([m.s[0], m.t[0], m.t.length], [[DC, 4, 4], "", 3]);
});
