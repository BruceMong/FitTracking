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
  assert.equal(verdictAppui({ jour: JOUR, exos: [{ nom: DC, series: [{ c: 1, r: 1 }, { c: 1, r: 1, m: ID1 }] }] }, a), "doublon");
});

// ── N. Ligne notée avant la mise à jour (marque m, sans heure mt)

test("N. ligne d'avant la mise à jour (m sans mt) : l'id seul fait le doublon, même décalée sur un rang libre (sa copie par la base n'est pas notée en double)", async () => {
  const a = appuiA(1, 120);
  // la série du rang 1, notée par la version d'avant, puis la première retirée : elle est au rang 0, le rang 1 est libre
  assert.equal(verdictAppui({ jour: JOUR, exos: [{ nom: DC, series: [{ c: 42.5, r: 6, m: ID1 }] }] }, a), "doublon");
  // le jour de la mise à jour : séance du matin notée par le Bluetooth (sans mt), la base rend les mêmes appuis
  const deja = { [`carnet:seance:${JOUR}`]: { doc: { jour: JOUR, type: "push", note: "", exos: [{ nom: DC, series: [{ c: 42.5, r: 6, t: "16:58:00", m: ID1 }] }] }, sale: false } };
  const b = await chargerCarnet({ stockage: avecCle(deja), reponses: { carnet_montre_appuis: () => [{ id: 1, appui: appui(1) }] } });
  await b.attendre();
  assert.equal(series(b).length, 1);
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

// ── A. Charge inconnue (première fois)

const ctxPremiere = { ...ctxPush, historique: { [TRI]: ctxPush.historique[TRI], [ELE]: ctxPush.historique[ELE] } };   // DC jamais fait
const premiereFois = (plus = {}) => ({ "carnet:ctx": ctxPremiere, "carnet:cle": "cle-essai", ...plus });

test("A. messagePlan : q, les indices des étapes à charge inconnue, seulement s'il y en a", () => {
  const et = (k, plus = {}) => ({ nom: DC, k, c: 0, r: 6, repos: 150, ech: false, u: null, pas: 2.5, ...plus });
  const exos = { [DC]: { n: 4, ss: false, mode: "charge" } };
  const m = messagePlan({ jour: JOUR, etapes: [et(0, { inc: true }), et(1, { inc: true }), et(2, { c: 40 })] }, exos, { v: 1, dg: 0 });
  assert.deepEqual(m.q, [0, 1]);
  assert.deepEqual(m.e[0], [0, 0, 0, 6, 150, 0]);   // la forme de e ne change pas
  assert.equal("q" in messagePlan({ jour: JOUR, etapes: [et(0, { c: 40 })] }, exos, { v: 1, dg: 0 }), false);
});

test("A. première fois : les étapes de l'exercice portent inc (plan de la base) et q (plan compact), jusqu'à ce que la charge soit choisie", async () => {
  const b = await carnet(premiereFois());
  const e = b.json("planMontre().etapes");
  assert.deepEqual(e.filter((x) => x.nom === DC).map((x) => [x.c, x.inc]), [[0, true], [0, true], [0, true], [0, true]]);
  assert.ok(e.filter((x) => x.nom !== DC).every((x) => !("inc" in x)));
  b.evaluer("envoyerPlanPont(true)");
  assert.deepEqual(dernier(b, "plan").q, [0, 1, 2, 3]);
  // la charge choisie (ici au poids du corps) : plus rien d'inconnu
  await recevoir(b, geste(N, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 0 }));
  assert.equal("q" in dernier(b, "plan"), false);
  assert.ok(b.json("planMontre().etapes").every((x) => !("inc" in x)));
});

test("A. appui à 0 kg sur une charge encore inconnue : refusé comme « Série faite » au téléphone, l'état repart ; charge choisie, il est noté", async () => {
  const b = await carnet(premiereFois());
  espionToasts(b);
  await recevoir(b, gesteAppui(N, appuiA(0, 0, { c: 0 })));
  assert.deepEqual(series(b), []);
  assert.equal(b.json("minu"), null);
  assert.match(b.json("toasts").at(-1), /choisis d'abord la charge/);
  assert.deepEqual(b.pont.envoyes.map((x) => x.cle), ["plan", "repos"]);
  assert.deepEqual(dernier(b, "plan").q, [0, 1, 2, 3]);
  // une charge donnée par la montre (elle l'a réglée de son côté), ou choisie au carnet : noté
  await recevoir(b, gesteAppui(N + 1, appuiA(0, 10, { c: 30 })));
  assert.deepEqual(series(b).map((s) => s.c), [30]);
  const c = await carnet(premiereFois());
  await recevoir(c, geste(N, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 0 }), gesteAppui(N + 1, appuiA(0, 10, { c: 0 })));
  assert.deepEqual(series(c).map((s) => s.c), [0]);
});

test("A. par la base aussi : l'appui à 0 kg sur une charge inconnue n'est pas noté, le curseur avance et c'est dit", async () => {
  const b = await chargerCarnet({ stockage: premiereFois(),
    reponses: { carnet_montre_appuis: () => [{ id: 7, appui: appui(0, { c: 0 }) }] } });
  await b.attendre();
  assert.deepEqual(series(b), []);
  assert.equal(b.stockage()["carnet:montre-appui"], 7);
  assert.match(b.journalMontre().at(-1).quoi, /charge à choisir/);
});

test("A. montre d'après le 2026-12-02 (vm 2) : son appui à 0 kg est un poids du corps choisi, noté même sans « regler »", async () => {
  const b = await chargerCarnet({ stockage: premiereFois(),
    reponses: { carnet_montre_appuis: () => [{ id: 7, appui: appui(0, { c: 0, vm: 2 }) }] } });
  await b.attendre();
  assert.equal(series(b).length, 1);
  assert.equal(series(b)[0].c, 0);
});

// ── C. Gestes sans jour : un lot lu le lendemain

const HIER = "2026-11-08", TS_HIER = Date.parse("2026-11-08T18:00:00+01:00");
const appuiHier = (plus = {}) => appui(0, { id: `${HIER}|${DC}|0`, jour: HIER, t: "18:00:00", ts: TS_HIER / 1000, ...plus });
const seanceHier = (b) => b.stockage()[`carnet:seance:${HIER}`]?.doc ?? null;

test("C. gestes de la veille lus aujourd'hui (fin, régler, + une série, échauffement, superset, choisir, réserve, repos) : écartés, acquittés, avertis", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.avertis = []; globalThis.console = { ...console, warn: (...a) => avertis.push(a.join(" ")) };`);
  b.evaluer(`validerSerie(${q(DC)})`);   // une série et un repos d'aujourd'hui, que rien ne doit toucher
  const avant = b.json("[doc, saisie, minu, [...ssOn], choixSuivant()]");
  const hier = (n, g, plus) => ({ ...geste(n, g, plus), ts: TS_HIER });
  await recevoir(b, hier(N, "fin"), hier(N + 1, "regler", { nom: TRI, k: 0, ech: false, champ: "c", v: 30 }), hier(N + 2, "plus1", { nom: TRI }),
    hier(N + 3, "echauf", { nom: TRI }), hier(N + 4, "superset", { nom: TRI, on: false }), hier(N + 5, "choisir", { nom: ELE }),
    hier(N + 6, "reserve", { nom: DC, k: 0, e: 1 }), hier(N + 7, "plus15"), hier(N + 8, "pause"), hier(N + 9, "passer"));
  assert.deepEqual(b.json("[doc, saisie, minu, [...ssOn], choixSuivant()]"), avant);
  assert.equal(b.json("pontDg"), N + 9);
  assert.deepEqual(b.pont.acquis, [10]);
  assert.equal(b.json("avertis").length, 10);
  assert.match(b.json("avertis")[0], /« fin ».*2026-11-08/);
  // le même geste, d'aujourd'hui, s'applique
  await recevoir(b, geste(N + 10, "plus1", { nom: TRI }));
  assert.equal(b.json(`lignesDe(${q(TRI)}).st.extra`), 1);
});

test("C. appui de la veille puis son annulation, lus aujourd'hui : la série quitte la séance de la veille, et sa copie par la base n'y revient pas", async () => {
  const etat = { appuis: [] };
  const b = await carnet(avecCle(), { reponses: { carnet_montre_appuis: () => etat.appuis } });
  await recevoir(b, gesteAppui(N, appuiHier()));
  assert.equal(seanceHier(b).exos[0].series.length, 1);
  await recevoir(b, { ...geste(N + 1, "annuler", { id: appuiHier().id }), ts: TS_HIER + 20000 });
  assert.deepEqual(seanceHier(b).exos, []);
  assert.deepEqual(b.appels.filter((x) => x.fonction === "carnet_ecrire" && x.corps.p_jour === HIER).at(-1).corps.p_doc.exos, []);   // renvoyée
  assert.deepEqual(b.stockage()[`carnet:montre-annules:${HIER}`], [{ id: appuiHier().id, ts: TS_HIER / 1000, avant: TS_HIER + 20000 }]);
  assert.deepEqual(b.json("seanceDuJour().exos"), []);   // rien n'a touché aujourd'hui
  etat.appuis = [{ id: 1, appui: appuiHier() }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual(seanceHier(b).exos, []);
  assert.equal(b.stockage()["carnet:montre-appui"], 1);
  // la série refaite après l'annulation (même id, plus tard) est notée
  etat.appuis = [{ id: 2, appui: appuiHier({ ts: TS_HIER / 1000 + 60 }) }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(seanceHier(b).exos[0].series.length, 1);
});

test("C. annulation de la veille dont l'appui n'est jamais passé par le Bluetooth : gardée au jour de l'appui, la copie de la base n'est pas notée, même après un rechargement", async () => {
  const b = await carnet();
  await recevoir(b, { ...geste(N, "annuler", { id: appuiHier().id }), ts: TS_HIER + 20000 });
  assert.deepEqual(b.stockage()[`carnet:montre-annules:${HIER}`], [{ id: appuiHier().id, ts: null, avant: TS_HIER + 20000 }]);
  // la page rechargée : les annulés de la veille sont encore là (7 jours), plus ceux d'avant
  const c = await carnet({ ...b.stockage(), "carnet:montre-annules:2026-11-01": [{ id: "x", ts: 1 }] },
    { reponses: { carnet_montre_appuis: () => [{ id: 1, appui: appuiHier() }] } });
  await c.attendre();
  assert.equal(seanceHier(c), null);
  assert.equal(c.stockage()["carnet:montre-appui"], 1);
  assert.equal(c.stockage()["carnet:montre-annules:2026-11-01"], undefined);
  assert.ok(c.stockage()[`carnet:montre-annules:${HIER}`]);
});

// ── G. Gestes datés de leur heure, pas de celle de leur lecture

test("G. superset coupé à la montre en plein enchaînement : le repos part de l'heure du geste ; déjà fini à la lecture, il n'est pas lancé", async () => {
  const b = await carnet();
  b.evaluer(`validerSerie(${q(TRI)}); minu = null`);     // série de la paire notée à la montre : pas de minuteur ici
  const ts = MAINTENANT - 10000;
  await recevoir(b, { ...geste(N, "superset", { nom: ELE, on: false }), ts });
  assert.deepEqual(b.json("[minu.mode, minu.nom, minu.debut, minu.fin]"), ["repos", TRI, ts, ts + 90000]);
  assert.equal(dernier(b, "repos").r.fin, ts + 90000);
  // le même geste lu deux minutes après : le repos (1:30) est fini, rien ne part, l'exercice en avance est ouvert
  const c = await carnet();
  c.evaluer(`validerSerie(${q(TRI)}); minu = null`);
  await recevoir(c, geste(N, "superset", { nom: ELE, on: false }));
  assert.deepEqual(c.json("[minu, ouvert, ssActif(" + q(TRI) + ")]"), [null, TRI, false]);
  assert.equal(c.vibrations.filter((v) => Array.isArray(v)).length, 0);   // pas de sonnerie de fin
});

test("G. fin de séance par la montre : l'heure de fin est celle du geste", async () => {
  const b = await carnet();
  b.evaluer(`validerSerie(${q(DC)})`);
  await recevoir(b, geste(N, "fin"));
  assert.equal(b.json("doc.fin"), TS);
  b.evaluer("reprendreSeance(); terminerSeance()");
  assert.equal(b.json("doc.fin"), MAINTENANT);   // au téléphone : maintenant
});

// ── H. Superset : la réserve de la première série de la paire validée au poignet

test("H. superset, première série de la paire validée à la montre (sans repos) : l'enchaînement est à l'écran avec la question de la réserve, comme au téléphone", async () => {
  const b = await carnet();
  const tri = { id: `${JOUR}|${TRI}|0`, nom: TRI, jour: JOUR, quand: "série 1/3 · superset", ech: false, k: 0, c: 20, r: 12, t: "16:59:30",
    ts: MAINTENANT / 1000 - 30, repos: 0 };
  await recevoir(b, gesteAppui(N, tri));
  assert.deepEqual(b.json("[minu.mode, minu.nom, minu.ssFrom, minu.debut, minu.appui]"), ["superset", ELE, TRI, tri.ts * 1000, tri.id]);
  assert.deepEqual(b.json("minu.effort"), { nom: TRI, i: 0, vise: 12 });
  assert.equal(b.json("exoGrand()"), ELE);
  assert.equal(deplier(dernier(b, "plan"))[0].nom, ELE);
  // la réserve répondue à la montre se note ; l'appui du partenaire lance le repos de la paire, avec sa propre question
  await recevoir(b, { ...geste(N + 1, "reserve", { nom: TRI, k: 0, e: 2 }), ts: tri.ts * 1000 + 5000 });
  assert.equal(series(b, TRI)[0].e, 2);
  const ele = { ...tri, id: `${JOUR}|${ELE}|0`, nom: ELE, c: 8, r: 9, ts: tri.ts + 20, repos: 120 };
  await recevoir(b, gesteAppui(N + 2, ele));
  assert.deepEqual(b.json("[minu.mode, minu.effort.nom]"), ["repos", ELE]);
  // annulé avant la série du partenaire : l'enchaînement tombe avec la série
  const c = await carnet();
  await recevoir(c, gesteAppui(N, tri), { ...geste(N + 1, "annuler", { id: tri.id }), ts: tri.ts * 1000 + 5000 });
  assert.deepEqual(c.json("[minu, seanceDuJour().exos]"), [null, []]);
});

// ── I. Au retour à l'écran : le lot Bluetooth avant la relève par la base

test("I. dans l'APK, la relève des appuis par la base attend le lot Bluetooth : la série est notée par le geste, avec sa question de réserve", async () => {
  const etat = { appuis: [] };
  const b = await carnet(avecCle(), { reponses: { carnet_montre_appuis: () => etat.appuis } });
  espionToasts(b);
  // le pont tarde à rendre ses messages (retour à l'écran) ; la base, elle, répond tout de suite
  b.evaluer(`{ const vrai = pont.prendreMessages.bind(pont);
    pont.prendreMessages = () => new Promise((ok) => { globalThis.lacher = () => { pont.prendreMessages = vrai; ok(vrai()); }; }); }`);
  const a = appuiA(0, 100);   // il y a 20 s : son repos court encore
  b.pont.recevoir(gesteAppui(N, a)); await b.attendre();
  etat.appuis = [{ id: 1, appui: a }];
  const releve = b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual(series(b), []);   // la relève attend
  b.evaluer("lacher()"); await releve; await b.attendre();
  assert.equal(series(b).length, 1);
  assert.deepEqual(b.json("minu.effort"), { nom: DC, i: 0, vise: 6 });
  assert.equal(b.json("minu.debut"), a.ts * 1000);
  assert.equal(b.stockage()["carnet:montre-appui"], 1);
  assert.deepEqual(b.json("toasts"), []);   // ni « série notée » ni « déjà notée » : la base n'a rien appris
  // un pont qui ne répond pas : au bout de 5 s la relève passe quand même
  b.evaluer(`pont.prendreMessages = () => new Promise(() => {})`);
  b.pont.recevoir(gesteAppui(N + 1, appuiA(1, 110))); await b.attendre();
  etat.appuis = [{ id: 2, appui: appuiA(1, 110) }];
  const seconde = b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(series(b).length, 1);
  b.lancerMinuteurs(); await seconde;
  assert.equal(series(b).length, 2);
});

// ── E. Un envoi `plan` ou `repos` qui échoue

const ECHEC = "FAILURE_DEVICE_NOT_CONNECTED";
const cles = (b) => b.pont.envoyes.map((x) => x.cle);

test("E. envoi du plan en échec : renvoyé une fois ; encore en échec, pas de boucle, mais le plan n'est plus tenu pour vu", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.console = { ...console, warn() {} }`);
  b.pont.statuts.push(ECHEC);
  b.evaluer("envoyerPlanPont(true)"); await b.attendre();
  assert.deepEqual(cles(b), ["plan", "plan"]);
  assert.ok(b.pont.envoyes[1].message.v > b.pont.envoyes[0].message.v);
  b.evaluer("dessiner()"); await b.attendre();
  assert.equal(b.pont.envoyes.length, 2);   // le second est passé : rien à renvoyer
  b.pont.vider(); b.pont.statuts.push(ECHEC, ECHEC);
  b.evaluer("envoyerPlanPont(true)"); await b.attendre();
  assert.deepEqual(cles(b), ["plan", "plan"]);
  assert.equal(b.json("pontPlanVu"), null);
  b.evaluer("dessiner()"); await b.attendre();   // le prochain envoi, même inchangé, repart
  assert.deepEqual(cles(b), ["plan", "plan", "plan"]);
});

test("E. envoi du repos en échec : renvoyé une fois ; « remplacé par un plus récent » n'est pas un échec", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.console = { ...console, warn() {} }`);
  b.pont.statuts.push(ECHEC);
  b.evaluer(`lancerRepos(${q(DC)}, "repos", "")`); await b.attendre();
  assert.deepEqual(cles(b), ["repos", "repos"]);
  assert.equal(b.pont.envoyes[1].message.r.fin, b.pont.envoyes[0].message.r.fin);
  b.pont.vider(); b.pont.statuts.push("REMPLACE", "REMPLACE");
  b.evaluer("envoyerEtatPont()"); await b.attendre();
  assert.deepEqual(cles(b), ["plan", "repos"]);
  assert.notEqual(b.json("pontPlanVu"), null);
  assert.notEqual(b.json("pontReposVu"), null);
});

// ── J. Le coût d'un lot de gestes, et l'état complet à l'ouverture de la montre

test("J. un lot de gestes : le plan n'est calculé et envoyé qu'une fois, le repos aussi, la fin programmée une fois, à la fin du lot", async () => {
  const b = await carnet();
  b.evaluer(`{ const vrai = planMontre; globalThis.nPlans = 0; planMontre = () => { nPlans++; return vrai(); }; }`);
  const t = MAINTENANT - 20000;
  const g = (n, nom, s, plus) => ({ ...geste(n, nom, plus), ts: t + s * 1000 });
  await recevoir(b, gesteAppui(N, appuiA(0, 100)), g(N + 1, "plus15", 1), g(N + 2, "pause", 2), g(N + 3, "reprendre", 4),
    g(N + 4, "regler", 5, { nom: DC, k: 1, ech: false, champ: "c", v: 45 }), g(N + 5, "passer", 6), g(N + 6, "plus1", 7, { nom: TRI }));
  assert.deepEqual(cles(b), ["repos", "plan"]);
  assert.equal(b.json("nPlans"), 1);
  assert.equal(b.pont.fins.length, 1);
  // ce qui part est l'état d'après le lot : repos passé, dg du dernier geste, la série faite, la charge réglée
  assert.deepEqual([dernier(b, "repos").r, dernier(b, "repos").dg, dernier(b, "repos").fait], [null, N + 6, ID0]);
  assert.deepEqual(deplier(dernier(b, "plan"))[0].id, ID1);
  assert.equal(deplier(dernier(b, "plan"))[0].c, 45);
  assert.equal(b.pont.fins[0].fin, null);
});

test("J. ouverture de l'appli montre (événement connexion, puis son bonjour) : un seul état complet ; il repart après un départ, ou plus tard", async () => {
  const b = await carnet();
  b.pont.connexion(false); b.pont.vider();
  b.pont.connexion(true);
  await recevoir(b, { type: "bonjour" });
  assert.deepEqual(cles(b), ["plan", "repos"]);
  // elle part et revient aussitôt : son bonjour refait partir l'état (elle a pu tout oublier)
  b.pont.connexion(false); b.pont.connexion(true); await recevoir(b, { type: "bonjour" });
  assert.deepEqual(cles(b), ["plan", "repos", "plan", "repos"]);
  // un bonjour redit plus tard (liaison retrouvée) : l'état repart, même inchangé
  b.pont.vider(); b.evaluer("pontEtatA -= 6000");
  await recevoir(b, { type: "bonjour" });
  assert.deepEqual(cles(b), ["plan", "repos"]);
  // retour à l'écran avec un bonjour dans la file : une seule fois aussi
  b.pont.vider(); b.evaluer("pontEtatA -= 6000");
  b.visibilite(false); b.pont.recevoir({ type: "bonjour" }); b.visibilite(true);
  await b.attendre(); await b.attendre();
  assert.deepEqual(cles(b), ["plan", "repos"]);
});

// ── F. Un geste ignoré : la montre, qui a déjà agi de son côté, est recalée

test("F. un geste ignoré dans le lot (sans objet, déjà noté) : l'état complet repart, une fois, à la fin du lot", async () => {
  const b = await carnet();
  b.evaluer(`validerSerie(${q(DC)})`); await b.attendre(); b.pont.vider();
  // la montre note la série 1, déjà notée au téléphone, puis règle une ligne qui existe : un ignoré, un appliqué
  await recevoir(b, gesteAppui(N, appuiA(0, 100)), geste(N + 1, "regler", { nom: DC, k: 1, ech: false, champ: "c", v: 45 }),
    geste(N + 2, "plus1", { nom: "Inconnu" }));
  assert.deepEqual(cles(b), ["plan", "repos"]);
  assert.equal(series(b).length, 1);
  assert.deepEqual([deplier(dernier(b, "plan"))[0].id, deplier(dernier(b, "plan"))[0].c, dernier(b, "plan").dg], [ID1, 45, N + 2]);
  assert.notEqual(dernier(b, "repos").r, null);   // le repos du téléphone, qui court, repart avec le plan
  // rien d'ignoré : seulement ce qui a changé
  b.pont.vider();
  await recevoir(b, geste(N + 3, "plus15"));
  assert.deepEqual(cles(b), ["repos"]);
  // ni un geste illisible ni un geste déjà pris (rendu de nouveau par le pont) ne font repartir l'état
  b.pont.vider();
  await recevoir(b, { type: "geste", n: N + 9, g: "plus15" }, geste(N + 3, "plus15"));
  assert.deepEqual(cles(b), []);
});

// ── L. Geste « rouvrir » : le « Reprendre » de la Liste, depuis l'écran de fin de la montre

test("L. rouvrir : la séance terminée est rouverte et sauvée, le plan repart sans fin ; sans objet si elle n'est pas terminée", async () => {
  const { lireGeste, GESTES } = await import("../pont.js");
  assert.ok(GESTES.includes("rouvrir"));
  assert.deepEqual(lireGeste(geste(N, "rouvrir", { x: 1 })), { n: N, ts: TS, g: "rouvrir" });
  const b = await carnet();
  b.evaluer(`validerSerie(${q(DC)}); terminerSeance(); finAConfirmer = true; dessiner()`); await b.attendre(); b.pont.vider();
  assert.equal(dernier(b, "plan"), undefined);
  await recevoir(b, geste(N, "rouvrir"));
  assert.deepEqual(b.json(`["fin" in seanceDuJour(), finAConfirmer]`), [false, false]);
  assert.equal("fin" in b.stockage()[`carnet:seance:${JOUR}`].doc, false);
  const p = dernier(b, "plan");
  assert.equal("fin" in p, false);
  assert.equal(deplier(p)[0].id, ID1);
  assert.deepEqual(cles(b), ["repos", "plan"]);
  // séance déjà ouverte : ignoré, l'état complet repart pour recaler la montre
  b.pont.vider();
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 1, "rouvrir"))})`), "ignore");
  await recevoir(b, geste(N + 2, "rouvrir"));
  assert.deepEqual(cles(b), ["plan", "repos"]);
});

// ── M. Minuit : le geste porte le jour du plan de la montre (j)

test("M. lireGeste garde j (jour du plan de la montre) s'il a la forme d'un jour, et reste valide sans lui", async () => {
  const { lireGeste } = await import("../pont.js");
  assert.deepEqual(lireGeste({ ...geste(N, "fin"), j: JOUR }), { n: N, ts: TS, g: "fin", j: JOUR });
  assert.deepEqual(lireGeste(geste(N, "fin")), { n: N, ts: TS, g: "fin" });
  for (const j of ["hier", 20261109, "2026-11-9", null]) assert.deepEqual(lireGeste({ ...geste(N, "fin"), j }), { n: N, ts: TS, g: "fin" });
});

test("M. page rechargée à 00:06, geste fin de 00:05 fait sur le plan de la veille (j) : écarté, aucune séance « terminée » créée aujourd'hui", async () => {
  const b = await carnet(avecCle(), { maintenant: "2026-11-10T00:06:00+01:00" });
  b.evaluer(`globalThis.console = { ...console, warn() {} }`);
  assert.equal(b.json("jour"), "2026-11-10");
  const fin = { type: "geste", n: N, ts: Date.parse("2026-11-10T00:05:00+01:00"), g: "fin", j: JOUR };
  await recevoir(b, fin);
  assert.equal(b.json("doc?.fin ?? null"), null);
  assert.equal(b.stockage()["carnet:seance:2026-11-10"], undefined);
  assert.deepEqual(b.pont.acquis, [1]);
  // le même, du plan d'aujourd'hui, ou d'une montre ancienne (sans j, jugé sur son heure) : appliqué
  await recevoir(b, { ...fin, n: N + 1, j: "2026-11-10" });
  assert.equal(b.json("doc.fin"), fin.ts);
  const c = await carnet(avecCle(), { maintenant: "2026-11-10T00:06:00+01:00" });
  const { j, ...sansJ } = fin;
  await recevoir(c, sansJ);
  assert.equal(c.json("doc.fin"), fin.ts);
});

// ── O. Mémoire du téléphone pleine : une écriture qui ne tient pas est dite, et rien n'est tenu pour noté

// localStorage refuse les clés qui commencent par l'un des préfixes (QuotaExceededError).
const memoirePleinePour = (b, ...prefixes) => b.evaluer(`{ const vrai = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (k, v) => { if (${q(prefixes)}.some((p) => k.startsWith(p))) throw new Error("QuotaExceededError"); vrai(k, v); }; }`);

test("O. appui d'un autre jour dont la séance ne s'écrit pas : pas noté, en attente (curseur arrêté), mémoire pleine dite", async () => {
  const etat = { appuis: [] };
  const b = await carnet(avecCle(), { reponses: { carnet_montre_appuis: () => etat.appuis } });
  memoirePleinePour(b, `carnet:seance:${HIER}`);
  etat.appuis = [{ id: 5, appui: appuiHier() }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(seanceHier(b), null);
  assert.equal(b.stockage()["carnet:montre-appui"] ?? 0, 0);
  assert.equal(b.json("etatVu.texte"), "mémoire pleine");
  assert.ok(!(b.journalMontre() || []).some((x) => /notée/.test(x.quoi)));
  assert.equal(b.appels.some((x) => x.fonction === "carnet_ecrire" && x.corps.p_jour === HIER), false);
  // par le Bluetooth aussi : rien de noté
  assert.equal(b.json(`appliquerAppui(${q(appuiHier())})`), "attente");
});

test("O. annulation d'un appui d'un autre jour, séance qui ne se réécrit pas : la série n'est pas dite annulée, mémoire pleine dite", async () => {
  const b = await carnet();
  await recevoir(b, gesteAppui(N, appuiHier()));
  memoirePleinePour(b, `carnet:seance:${HIER}`);
  assert.equal(b.json(`annulerAppuiAutreJour(${q(appuiHier().id)}, ${q(HIER)}, ${TS_HIER + 20000})`), false);
  await b.attendre();
  assert.equal(seanceHier(b).exos[0].series.length, 1);
  assert.equal(b.json("etatVu.texte"), "mémoire pleine");
  assert.ok(!b.journalMontre().some((x) => /annulée/.test(x.quoi)));
});

test("O. appuis annulés ou dernier geste qui ne s'écrivent pas : mémoire pleine dite (toast), le geste s'applique quand même", async () => {
  const plein = (b) => b.json("toasts").some((t) => /Mémoire du téléphone pleine/.test(t));
  const redire = (b) => b.evaluer("pleinDit = false; toasts.length = 0");
  const b = await carnet();
  espionToasts(b);
  await recevoir(b, gesteAppui(N, appuiA(0, 100)));
  // le numéro du dernier geste
  memoirePleinePour(b, "carnet:montre-dg");
  await recevoir(b, { ...geste(N + 1, "plus15"), ts: MAINTENANT - 5000 });
  assert.deepEqual([b.json("pontDg"), b.json("minu.duree"), plein(b)], [N + 1, 165, true]);
  // l'annulation de la montre
  redire(b); memoirePleinePour(b, "carnet:montre-annules:");
  assert.equal(b.json(`annulerAppui(${q(ID0)})`), true);
  assert.deepEqual([series(b), plein(b)], [[], true]);
  // une série de la montre retirée au téléphone, et l'annulation d'un appui d'un autre jour
  const c = await carnet();
  espionToasts(c);
  await recevoir(c, gesteAppui(N, appuiA(0, 100)));
  memoirePleinePour(c, "carnet:montre-annules:");
  c.evaluer(`retirerSerie(${q(DC)}, 0)`);
  assert.equal(plein(c), true);
  redire(c); c.evaluer(`annulerAppuiAutreJour("${HIER}|x|0", ${q(HIER)}, 1)`);
  assert.equal(plein(c), true);
});

// ── P. Échec tardif d'un envoi déjà dépassé

test("P. l'échec d'un plan (ou d'un repos) qui n'est plus le dernier envoyé est ignoré : ni oubli du vu, ni renvoi", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.console = { ...console, warn() {} }`);
  b.pont.statuts.push(ECHEC, "SUCCESS");   // le premier échoue alors que le second, plus récent, est déjà parti
  b.evaluer("envoyerPlanPont(true); envoyerPlanPont(true)"); await b.attendre();
  assert.deepEqual(cles(b), ["plan", "plan"]);
  assert.notEqual(b.json("pontPlanVu"), null);
  b.pont.vider(); b.pont.statuts.push(ECHEC, "SUCCESS");
  b.evaluer("envoyerReposPont(true); envoyerReposPont(true)"); await b.attendre();
  assert.deepEqual(cles(b), ["repos", "repos"]);
  assert.notEqual(b.json("pontReposVu"), null);
  // le dernier envoyé qui échoue repart toujours une fois
  b.pont.vider(); b.pont.statuts.push("SUCCESS", ECHEC);
  b.evaluer("envoyerPlanPont(true); envoyerPlanPont(true)"); await b.attendre();
  assert.deepEqual(cles(b), ["plan", "plan", "plan"]);
});

// ── Q. Un geste « appui » perdu au milieu (téléphone hors de portée), rendu ensuite par la base

const ID2 = `${JOUR}|${DC}|2`, ID3 = `${JOUR}|${DC}|3`;

test("Q. verdictAppui / noterAppui : la série manquante au milieu (les suivantes déjà notées par la montre) se note, à son rang", async () => {
  const { noterAppui } = await import("../montre.js");
  const l = (k, s) => ({ c: 42.5, r: 6, m: `${JOUR}|${DC}|${k}`, mt: appui(k).ts + s });
  const d = { jour: JOUR, exos: [{ nom: DC, series: [l(0, 0), l(1, 180), l(3, 540)] }] };
  const a2 = appuiA(2, 360, { c: 40 });
  assert.equal(verdictAppui(d, a2), "noter");
  noterAppui(d, a2);
  assert.deepEqual(d.exos[0].series.map((s) => s.m), [ID0, ID1, ID2, ID3]);
  assert.equal(verdictAppui(d, a2), "doublon");
  // un rang occupé par une série notée au téléphone (sans marque) reste « déjà noté »
  const t = { jour: JOUR, exos: [{ nom: DC, series: [{ c: 1, r: 1 }, { c: 1, r: 1 }, l(3, 540)] }] };
  assert.equal(verdictAppui(t, appuiA(1, 180)), "deja-note");
});

test("Q. lot 1, 2, 4 (l'appui 3 perdu), corrections de la 4e, puis la base rend la 3e : quatre séries dans l'ordre, la correction et la réserve sur la 4e", async () => {
  const etat = { appuis: [] };
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }), { maintenant: "2026-11-09T17:15:00+01:00", reponses: { carnet_montre_appuis: () => etat.appuis } });
  const as = [appuiA(0, 0), appuiA(1, 180), appuiA(2, 360), appuiA(3, 540)], t = (i, s) => (as[i].ts + s) * 1000;
  await recevoir(b, gesteAppui(N, as[0]), { ...geste(N + 1, "reserve", { nom: DC, k: 0, e: 2 }), ts: t(0, 5) },
    gesteAppui(N + 2, as[1]),
    // la réserve de la 3e arrive sans son appui : elle ne va sur aucune autre série
    { ...geste(N + 5, "reserve", { nom: DC, k: 2, e: 1 }), ts: t(2, 5) },
    gesteAppui(N + 6, as[3]), { ...geste(N + 7, "regler", { nom: DC, k: 3, ech: false, champ: "c", v: 45 }), ts: t(3, 5) },
    { ...geste(N + 8, "reserve", { nom: DC, k: 3, e: 0 }), ts: t(3, 8) });
  assert.deepEqual(series(b).map((s) => [s.m, s.c, s.e ?? null]), [[ID0, 42.5, 2], [ID1, 42.5, null], [ID3, 45, 0]]);
  assert.deepEqual(b.json(`saisie[${q(DC)}].edits`), {});   // la correction n'a pas réglé une ligne prévue
  etat.appuis = as.map((appui, i) => ({ id: i + 1, appui }));
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual(series(b).map((s) => [s.m, s.c, s.e ?? null, s.t]),
    [[ID0, 42.5, 2, "16:58:00"], [ID1, 42.5, null, "16:58:00"], [ID2, 42.5, null, "16:58:00"], [ID3, 45, 0, "16:58:00"]]);
  assert.equal(b.json(`lignesDe(${q(DC)}).L.filter((l) => !l.fait).length`), 0);
  assert.equal(b.stockage()["carnet:montre-appui"], 4);
  // la réserve en attente (celle de la 4e) suit sa série, passée du rang 2 au rang 3
  assert.equal(b.json("minu?.effort?.i ?? 3"), 3);
});

// ── S. Lot d'un autre jour : un seul envoi, et une copie plus ancienne n'écrase pas la séance

const envoisHier = (b) => b.appels.filter((x) => x.fonction === "carnet_ecrire" && x.corps.p_jour === HIER).map((x) => x.corps.p_doc.exos.map((e) => e.series.length));
const appuisHier = (n) => Array.from({ length: n }, (_, k) => appuiHier({ id: `${HIER}|${DC}|${k}`, k, ts: TS_HIER / 1000 + k * 180 }));

test("S. quatre appuis de la veille dans un lot (même milliseconde) : la séance écrite et envoyée a ses quatre séries, en un envoi", async () => {
  const b = await carnet();
  await recevoir(b, ...appuisHier(4).map((a, i) => gesteAppui(N + i, a)));
  await b.attendre();
  assert.equal(seanceHier(b).exos[0].series.length, 4);
  assert.equal(b.stockage()[`carnet:seance:${HIER}`].sale, false);
  assert.deepEqual(envoisHier(b), [[4]]);
});

test("S. lot [appui, annuler] de la veille : la séance envoyée et gardée est celle d'après l'annulation", async () => {
  const b = await carnet();
  const [a] = appuisHier(1);
  await recevoir(b, gesteAppui(N, a), { ...geste(N + 1, "annuler", { id: a.id }), ts: TS_HIER + 20000 });
  await b.attendre(); b.lancerMinuteurs(); await b.attendre();
  assert.deepEqual(seanceHier(b).exos, []);
  assert.deepEqual(envoisHier(b).at(-1), []);
});

test("S. une séance modifiée pendant son envoi, dans la même milliseconde, reste « à envoyer » et repart", async () => {
  let rendre;
  const b = await carnet(avecCle(), { reponses: { carnet_ecrire: () => new Promise((ok) => { rendre = () => ok("2026-11-09T16:00:00Z"); }) } });
  b.evaluer(`validerSerie(${q(DC)}); arreterRepos(); synchroniser()`); await b.attendre();   // l'envoi est en vol
  b.evaluer(`validerSerie(${q(DC)})`);                                                         // même instant (horloge figée)
  const majs = b.appels.filter((x) => x.fonction === "carnet_ecrire").map((x) => x.corps.p_doc.maj);
  assert.notEqual(b.json("doc.maj"), majs[0]);   // maj strictement croissant
  rendre(); await b.attendre(); rendre(); await b.attendre();
  assert.deepEqual(b.appels.filter((x) => x.fonction === "carnet_ecrire").map((x) => x.corps.p_doc.exos[0].series.length), [1, 2]);
  assert.equal(b.stockage()[`carnet:seance:${JOUR}`].doc.exos[0].series.length, 2);
});

// ── R. Lot lu le lendemain : la charge corrigée au poignet et les réserves de la veille

test("R. régler (une série faite) et réserve de la veille, lus aujourd'hui : appliqués à la séance de la veille, par la marque ; le reste est écarté", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.console = { ...console, warn() {} }`);
  const [a0, a1] = appuisHier(2), h = (n, g, s, plus) => ({ ...geste(n, g, plus), ts: TS_HIER + s * 1000, j: HIER });
  await recevoir(b, gesteAppui(N, a0), h(N + 1, "reserve", 5, { nom: DC, k: 0, e: 2 }), gesteAppui(N + 2, a1),
    h(N + 3, "regler", 185, { nom: DC, k: 1, ech: false, champ: "c", v: 45 }), h(N + 4, "reserve", 188, { nom: DC, k: 1, e: 1 }),
    h(N + 5, "regler", 190, { nom: DC, k: 2, ech: false, champ: "c", v: 50 }),   // une ligne prévue de la veille : sans objet
    h(N + 6, "reserve", 195, { nom: TRI, k: 0, e: 3 }), h(N + 7, "plus1", 200, { nom: DC }), h(N + 8, "fin", 300));
  await b.attendre();
  assert.deepEqual(seanceHier(b).exos.map((e) => [e.nom, e.series.map((s) => [s.c, s.r, s.e ?? null])]), [[DC, [[42.5, 6, 2], [45, 6, 1]]]]);
  assert.equal("fin" in seanceHier(b), false);
  assert.deepEqual(b.appels.filter((x) => x.fonction === "carnet_ecrire" && x.corps.p_jour === HIER).map((x) => x.corps.p_doc.exos[0].series.map((s) => [s.c, s.e])),
    [[[42.5, 2], [45, 1]]]);
  assert.deepEqual(b.json("[doc.exos, saisie, doc.fin ?? null]"), [[], b.json("saisie"), null]);   // aujourd'hui : rien
  assert.equal(b.json(`lignesDe(${q(DC)}).st.extra`), 0);
  assert.deepEqual(b.pont.acquis, [9]);
});

// ── T. Mémoire pleine pendant un lot : rien n'est tenu pour acquis tant que la séance n'est ni écrite ni envoyée

test("T. mémoire pleine et pas de réseau : le lot n'est pas acquitté, ni le dernier geste ni le curseur de la base gardés ; relancée, l'appli retrouve tout ; le réseau revenu, tout est acquitté", async () => {
  const etat = { appuis: [], reseau: false };
  const reponses = { carnet_montre_appuis: (c) => etat.appuis.filter((x) => x.id > (c?.p_depuis ?? 0)),
    carnet_ecrire: () => { if (!etat.reseau) throw { status: 503, message: "hors ligne" }; return "2026-11-09T16:00:00Z"; } };
  const b = await carnet(avecCle(), { reponses });
  b.evaluer(`globalThis.console = { ...console, warn() {} }`);
  espionToasts(b);
  const avant = b.stockage();
  memoirePleinePour(b, "carnet:seance:");
  const a = appuiA(0, 100);
  const lot = [gesteAppui(N, a), { ...geste(N + 1, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 45 }), ts: MAINTENANT - 15000 },
    { ...geste(N + 2, "reserve", { nom: DC, k: 0, e: 2 }), ts: MAINTENANT - 12000 }];
  await recevoir(b, ...lot);
  assert.deepEqual(series(b).map((s) => [s.c, s.e]), [[45, 2]]);   // en mémoire vive seulement
  assert.equal(b.stockage()[`carnet:seance:${JOUR}`], undefined);
  assert.deepEqual(b.pont.acquis, []);
  assert.equal(b.stockage()["carnet:montre-dg"] ?? 0, 0);
  // la relève par la base, de même : la série (déjà là) n'avance pas le curseur tant qu'elle n'est gardée nulle part
  const a1 = appuiA(1, 110);
  etat.appuis = [{ id: 1, appui: a }, { id: 2, appui: a1 }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(series(b).length, 2);
  assert.equal(b.stockage()["carnet:montre-appui"] ?? 0, 0);
  // l'appli tuée là : la file du pont (non acquittée) et la base rendent tout
  const c = await carnet(avant, { reponses, pont: { messages: lot } });
  await c.attendre();
  assert.deepEqual(series(c).map((s) => [s.c, s.e ?? null]), [[45, 2], [42.5, null]]);
  // ou bien le réseau revient : la séance part, le lot est acquitté, le geste et le curseur gardés
  etat.reseau = true;
  await b.evaluer("synchroniser()"); await b.attendre(); await b.attendre();
  assert.deepEqual(b.pont.acquis, [3]);
  assert.equal(b.stockage()["carnet:montre-dg"], N + 2);
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(b.stockage()["carnet:montre-appui"], 2);
  assert.equal(series(b).length, 2);
});

// ── U. Série retirée au téléphone pendant le repos : la réserve demandée suit sa série

test("U. retirerSerie décale la réserve demandée (ou la retire avec sa série) ; la réserve et la correction du poignet vont à la bonne série", async () => {
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }), { maintenant: "2026-11-09T17:05:00+01:00" });
  const as = [appuiA(0, 0), appuiA(1, 180), appuiA(2, 400)];
  await recevoir(b, ...as.map((a, i) => gesteAppui(N + i, a)));
  assert.deepEqual(b.json("minu.effort"), { nom: DC, i: 2, vise: 6 });
  b.evaluer(`retirerSerie(${q(DC)}, 0)`);
  assert.equal(b.json("minu.effort.i"), 1);
  assert.equal(b.stockage()["carnet:minuteur"].effort.i, 1);
  assert.equal(dernier(b, "repos").r.ef.k, 1);
  // au poignet, la série est toujours « la 3e » (k = 2)
  await recevoir(b, { ...geste(N + 3, "reserve", { nom: DC, k: 2, e: 3 }), ts: MAINTENANT + 250000 },
    { ...geste(N + 4, "regler", { nom: DC, k: 2, ech: false, champ: "c", v: 47.5 }), ts: MAINTENANT + 255000 });
  assert.deepEqual(series(b).map((s) => [s.m, s.c, s.e ?? null]), [[ID1, 42.5, null], [ID2, 47.5, 3]]);
  assert.deepEqual(b.json(`saisie[${q(DC)}].edits`), {});
  // la série dont la réserve est demandée est retirée : la question tombe
  b.evaluer(`retirerSerie(${q(DC)}, 1)`);
  assert.equal("effort" in b.json("minu"), false);
});

// ── V. Enchaînement de superset vers un partenaire qui n'a plus de série

test("V. superset : la dernière série du partenaire arrive par la base après « Série faite » au téléphone : l'enchaînement s'arrête, le plan repart", async () => {
  const etat = { appuis: [] };
  const fait = (n, c) => Array.from({ length: n }, (_, i) => ({ c, r: 12, t: `16:5${i}:00` }));
  const doc = { jour: JOUR, type: "push", note: "", maj: "2026-11-09T15:59:00.000Z", exos: [{ nom: TRI, series: fait(2, 20) }, { nom: ELE, series: fait(2, 8) }] };
  const b = await carnet(avecCle({ [`carnet:seance:${JOUR}`]: { doc, sale: false } }),
    { reponses: { carnet_montre_appuis: () => etat.appuis, carnet_lire: () => ({ contexte: ctxPush, seances: [doc] }) } });
  b.evaluer(`globalThis.console = { ...console, warn() {} }; ouvert = ${q(TRI)}; dessiner()`);
  // au poignet, hors liaison : la 3e de triceps puis la 3e d'élévations ; le téléphone, lui, note la 3e de triceps
  const tri = { id: `${JOUR}|${TRI}|2`, nom: TRI, jour: JOUR, quand: "série 3/3 · superset", ech: false, k: 2, c: 20, r: 12, t: "16:58:00", ts: appui(0).ts, repos: 0 };
  const ele = { ...tri, id: `${JOUR}|${ELE}|2`, nom: ELE, c: 8, r: 9, ts: tri.ts + 40, repos: 120 };
  b.evaluer(`validerSerie(${q(TRI)}); dessiner()`);
  assert.deepEqual(b.json("[minu.mode, minu.nom]"), ["superset", ELE]);
  etat.appuis = [{ id: 1, appui: tri }, { id: 2, appui: ele }];
  b.pont.vider();
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual([series(b, TRI).length, series(b, ELE).length], [3, 3]);
  assert.notEqual(b.json("minu?.mode ?? null"), "superset");
  assert.equal(b.json("exoGrand()"), DC);
  assert.equal(b.json("planMontre().etapes[0].nom"), DC);
  assert.equal(deplier(dernier(b, "plan"))[0].nom, DC);
  assert.equal(b.stockage()["carnet:montre-appui"], 2);
  // planMontre ne lève pas non plus si l'exercice proposé n'a plus de ligne
  b.evaluer(`{ const vrai = exoGrand; let n = 0; exoGrand = () => (n++ ? null : ${q(TRI)}); globalThis.plan = planMontre(); exoGrand = vrai; }`);
  assert.deepEqual(b.json("plan.etapes"), []);
});

// ── W. Annulation d'un appui du jour que le carnet n'a pas encore (geste perdu, copie dans la base)

test("W. annuler un appui du jour pas encore reçu : l'annulation est gardée, la relève par la base ne note pas la série ; refaite ensuite, elle l'est", async () => {
  const etat = { appuis: [] };
  const b = await carnet(avecCle(), { reponses: { carnet_montre_appuis: () => etat.appuis } });
  const a = appuiA(0, 60), quand = (a.ts + 20) * 1000;
  await recevoir(b, { ...geste(N, "annuler", { id: ID0 }), ts: quand });
  assert.deepEqual(b.stockage()[`carnet:montre-annules:${JOUR}`], [{ id: ID0, avant: quand }]);
  etat.appuis = [{ id: 1, appui: a }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual(series(b), []);
  assert.equal(b.json("minu"), null);
  etat.appuis = [{ id: 2, appui: appuiA(0, 100) }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(series(b).length, 1);
  // un appui noté qui n'est pas le dernier de son exercice : l'annulation reste sans effet, rien n'est gardé
  await recevoir(b, gesteAppui(N + 1, appuiA(1, 110)), { ...geste(N + 2, "annuler", { id: ID0 }), ts: MAINTENANT });
  assert.equal(series(b).length, 2);
  assert.equal(b.stockage()[`carnet:montre-annules:${JOUR}`].length, 1);
});

// ── X. Le type proposé aujourd'hui après un lot de la veille

test("X. des appuis de la veille (push) lus aujourd'hui, rien de noté ni de choisi : la séance du jour passe au type suivant (pull), le plan aussi", async () => {
  const TIR = "Tirage vertical";
  const ctxR = { ...ctxPush, programme: { push: [DC, TRI, ELE], pull: [TIR] },
    exercices: [...ctxPush.exercices, { nom: TIR, seance: "pull", groupe: "dos", schema: { series: 4, reps: 8 } }] };
  const b = await carnet({ "carnet:ctx": ctxR, "carnet:cle": "cle-essai" });
  assert.equal(b.json("seanceDuJour().type"), "push");
  await recevoir(b, ...appuisHier(4).map((a, i) => gesteAppui(N + i, a)));
  assert.equal(seanceHier(b).type, "push");
  assert.equal(b.json("doc.type"), "pull");
  assert.equal(deplier(dernier(b, "plan"))[0].nom, TIR);
  // un type choisi à la main n'est pas recalculé
  const c = await carnet({ "carnet:ctx": ctxR, "carnet:cle": "cle-essai" });
  c.evaluer(`changerType("legs")`);
  await recevoir(c, ...appuisHier(2).map((a, i) => gesteAppui(N + i, a)));
  assert.equal(c.json("doc.type"), "legs");
  // par la base aussi
  const d = await chargerCarnet({ stockage: { "carnet:ctx": ctxR, "carnet:cle": "cle-essai" },
    reponses: { carnet_montre_appuis: () => appuisHier(4).map((appui, i) => ({ id: i + 1, appui })) } });
  await d.attendre(); await d.attendre();
  assert.equal(d.json("doc.type"), "pull");
});

// ── Y. Essai aléatoire : une série refaite après des retraits au téléphone ne passe pas devant une série plus ancienne

test("Y. placeAppui : devant une série d'un rang plus grand seulement si elle a été faite APRÈS l'appui (appui perdu) ; un appui plus récent va à la fin", async () => {
  const { placeAppui, noterAppui } = await import("../montre.js");
  const l = (k, s) => ({ c: 42.5, r: 6, m: `${JOUR}|${DC}|${k}`, mt: appui(0).ts + s });
  const d = () => ({ jour: JOUR, exos: [{ nom: DC, series: [l(0, 0), l(3, 540)] }] });   // les séries 2 et 3 retirées au téléphone
  assert.equal(placeAppui(d(), appuiA(2, 700)), 2);    // la montre, recalée, refait « la 3e » : après tout le reste
  assert.equal(verdictAppui(d(), appuiA(2, 700)), "noter");
  assert.equal(placeAppui(d(), appuiA(2, 360)), 1);    // l'appui de 17:04, perdu puis rendu par la base : avant la série de 17:07
  const x = d(); noterAppui(x, appuiA(2, 700));
  assert.deepEqual(x.exos[0].series.map((s) => s.m), [ID0, ID3, ID2]);
  // une ligne d'avant la mise à jour (sans heure) ne fait passer personne devant elle
  assert.equal(placeAppui({ jour: JOUR, exos: [{ nom: DC, series: [l(0, 0), { c: 1, r: 1, m: ID3 }] }] }, appuiA(2, 360)), 2);
});

test("Y. quatre séries au poignet, deux retirées au téléphone, la montre refait la 3e : notée en dernier, sa réserve et sa correction avec elle", async () => {
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }), { maintenant: "2026-11-09T17:20:00+01:00" });
  await recevoir(b, ...[0, 1, 2, 3].map((k) => gesteAppui(N + k, appuiA(k, k * 180))));
  b.evaluer(`retirerSerie(${q(DC)}, 1); retirerSerie(${q(DC)}, 1); arreterRepos(); ouvert = ${q(DC)}; dessiner()`);
  assert.deepEqual(series(b).map((s) => s.m), [ID0, ID3]);
  assert.equal(deplier(dernier(b, "plan"))[0].id, ID2);
  const a = appuiA(2, 1200, { c: 40 });
  await recevoir(b, gesteAppui(N + 4, a), { ...geste(N + 5, "reserve", { nom: DC, k: 2, e: 1 }), ts: a.ts * 1000 + 3000 },
    { ...geste(N + 6, "regler", { nom: DC, k: 2, ech: false, champ: "r", v: 5 }), ts: a.ts * 1000 + 5000 });
  assert.deepEqual(series(b).map((s) => [s.m, s.c, s.r, s.e ?? null]), [[ID0, 42.5, 6, null], [ID3, 42.5, 6, null], [ID2, 40, 5, 1]]);
});

// ── Z. Réserve et correction d'une série faite, hors d'un repos

const repondre = (n, a, s, e, v) => [{ ...geste(n, "reserve", { nom: a.nom, k: a.k, e }), ts: a.ts * 1000 + s * 1000 },
  { ...geste(n + 1, "regler", { nom: a.nom, k: a.k, ech: false, champ: "c", v }), ts: a.ts * 1000 + (s + 2) * 1000 }];

test("Z. superset, première série de la paire : réserve et correction du poignet vont à cette série pendant l'enchaînement, et encore après (minuteur arrêté, partenaire fait)", async () => {
  const tri = { id: `${JOUR}|${TRI}|0`, nom: TRI, jour: JOUR, quand: "série 1/3 · superset", ech: false, k: 0, c: 20, r: 12, t: "16:59:30",
    ts: MAINTENANT / 1000 - 30, repos: 0 };
  const ele = { ...tri, id: `${JOUR}|${ELE}|0`, nom: ELE, c: 8, r: 9, ts: tri.ts + 20, repos: 120 };
  // pendant l'enchaînement (minuteur « superset »)
  const b = await carnet();
  await recevoir(b, gesteAppui(N, tri), ...repondre(N + 1, tri, 3, 2, 22.5));
  assert.equal(b.json("minu.mode"), "superset");
  assert.deepEqual(series(b, TRI).map((s) => [s.c, s.e]), [[22.5, 2]]);
  assert.deepEqual(b.json(`saisie[${q(TRI)}].edits`), {});
  // sans aucun minuteur (« Passer » au téléphone), puis une fois le partenaire fait et son repos en cours
  const c = await carnet();
  await recevoir(c, gesteAppui(N, tri));
  c.evaluer("arreterRepos(); dessiner()");
  await recevoir(c, ...repondre(N + 1, tri, 3, 1, 25));
  assert.deepEqual([c.json("minu"), series(c, TRI).map((s) => [s.c, s.e])], [null, [[25, 1]]]);
  await recevoir(c, gesteAppui(N + 3, ele), ...repondre(N + 4, tri, 25, 3, 27.5));
  assert.deepEqual([c.json("minu.effort.nom"), series(c, TRI).map((s) => [s.c, s.e]), series(c, ELE).map((s) => [s.c, s.e ?? null])],
    [ELE, [[27.5, 3]], [[8, null]]]);
});

test("Z. dernière série de la séance (écran de fin) : réserve et correction s'appliquent, toutes les séries faites ou la séance terminée à la main", async () => {
  const fait = (n, c, r) => Array.from({ length: n }, (_, i) => ({ c, r, t: `16:4${i}:00` }));
  const presque = { [`carnet:seance:${JOUR}`]: { doc: { jour: JOUR, type: "push", note: "", maj: "2026-11-09T15:50:00.000Z",
    exos: [{ nom: DC, series: fait(4, 42.5, 6) }, { nom: TRI, series: fait(3, 20, 12) }, { nom: ELE, series: fait(2, 8, 9) }] }, sale: false } };
  const der = { id: `${JOUR}|${ELE}|2`, nom: ELE, jour: JOUR, quand: "série 3/3", ech: false, k: 2, c: 8, r: 9, t: "16:59:30", ts: MAINTENANT / 1000 - 30, repos: 0 };
  // la séance finie d'elle-même : plus aucune série à faire, aucun minuteur
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai", ...presque }));
  await recevoir(b, gesteAppui(N, der));
  assert.deepEqual([b.json("exoGrand()"), b.json("minu")], [null, null]);
  await recevoir(b, ...repondre(N + 1, der, 5, 0, 9));
  assert.deepEqual(series(b, ELE).at(-1), { c: 9, r: 9, t: "16:59:30", m: der.id, mt: der.ts, e: 0 });
  assert.deepEqual(b.stockage()[`carnet:seance:${JOUR}`].doc.exos[2].series[2].e, 0);
  // « Fin de séance » au poignet après une série qui n'était pas la dernière : la séance est terminée, les gestes passent
  const c = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }));
  const a = appuiA(0, 100);
  await recevoir(c, gesteAppui(N, a), { ...geste(N + 1, "fin"), ts: a.ts * 1000 + 2000 }, ...repondre(N + 2, a, 5, 4, 40));
  assert.equal(c.json("!!doc.fin"), true);
  assert.deepEqual(series(c).map((s) => [s.c, s.e]), [[40, 4]]);
  assert.deepEqual(c.json(`saisie[${q(DC)}]?.edits ?? {}`), {});
  assert.equal(deplier(dernier(c, "plan")).length, 0);
  assert.equal(dernier(c, "plan").fin, 1);
});

// ── AA. La base garde deux appuis du même id (série retirée puis refaite au poignet hors liaison)

test("AA. deux lignes de la base au même id, heures différentes : la première notée, retirée au téléphone, la seconde notée à son tour ; relues, ni l'une ni l'autre ne revient", async () => {
  const etat = { appuis: [] }, depuis = (c) => etat.appuis.filter((x) => x.id > (c?.p_depuis ?? 0));
  const a = appuiA(0, 0), refaite = appuiA(0, 90, { c: 45 });
  // hors APK (route de la base seule), puis dans l'APK
  for (const pont of [null, {}]) {
    etat.appuis = [{ id: 1, appui: a }];
    const b = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-essai" }), reponses: { carnet_montre_appuis: depuis }, pont });
    await b.attendre(); await b.attendre();
    assert.deepEqual(series(b).map((s) => s.mt), [a.ts]);
    b.evaluer(`retirerSerie(${q(DC)}, 0)`);
    etat.appuis.push({ id: 2, appui: refaite });
    await b.evaluer("integrerAppuis()"); await b.attendre();
    assert.deepEqual(series(b).map((s) => [s.m, s.mt, s.c]), [[ID0, refaite.ts, 45]]);
    assert.equal(b.stockage()["carnet:montre-appui"], 2);
    // le curseur perdu (téléphone réinstallé) : les deux lignes relues, rien de plus
    b.evaluer(`ecrire("carnet:montre-appui", 0)`);
    await b.evaluer("integrerAppuis()"); await b.attendre();
    assert.equal(series(b).length, 1, pont ? "APK" : "hors APK");
  }
  // les deux lignes rendues d'un coup, sans retrait entre les deux : une série, la seconde est « déjà notée »
  etat.appuis = [{ id: 1, appui: a }, { id: 2, appui: refaite }];
  const c = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-essai" }), reponses: { carnet_montre_appuis: depuis } });
  await c.attendre(); await c.attendre();
  assert.deepEqual(series(c).map((s) => s.mt), [a.ts]);
  assert.equal(c.stockage()["carnet:montre-appui"], 2);
});
