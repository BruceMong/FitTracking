// Corrections du 2026-12-01 (relecture complète du parcours) : une régression par constat corrigé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { JOUR, DC, TRI, ELE, avecCtx, avecCtxSansSs, appui } from "./fixtures.mjs";

const q = JSON.stringify;
const N = 1794330342, TS = appui(0).ts * 1000;
const geste = (n, g, plus = {}) => ({ type: "geste", n, ts: TS, g, ...plus });
const avecCle = (plus = {}) => avecCtx({ "carnet:cle": "cle-essai", ...plus });
async function carnet(stockage = avecCle()) {
  const b = await chargerCarnet({ stockage, pont: {} });
  await b.attendre(); b.pont.vider();
  return b;
}
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };

test("une série notée par la montre puis retirée au téléphone rejoint les annulés : elle ne reviendra pas par la base", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.evaluer(`retirerSerie(${q(DC)}, 0)`);
  const annules = b.stockage()[`carnet:montre-annules:${JOUR}`];
  assert.equal(annules.length, 1);
  assert.equal(annules[0].id, `${JOUR}|${DC}|0`);
  assert.equal(b.json(`appuiAnnule(${q(appui(0))})`), true);
});

test("un choix fait au téléphone (flèches, carte) remplace l'exercice choisi à la montre", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "choisir", { nom: ELE }));
  assert.equal(b.json("exoGrand()"), ELE);
  b.evaluer(`allerExercice(${q(DC)})`);
  assert.equal(b.json("choixSuivant()"), null);
  assert.equal(b.json("exoGrand()"), DC);
  b.evaluer(`choisirSuivant(${q(ELE)}); changerExo(1, ${q(DC)})`);
  assert.equal(b.json("choixSuivant()"), null);
});

test("échauffement avec le superset actif : après « Échauffement fait », la série du même exercice, pas le partenaire", async () => {
  const b = await carnet();
  b.evaluer(`ouvert = ${q(TRI)}; lignesDe(${q(TRI)}).st.ech++; cocherEchauffement(${q(TRI)})`);
  assert.equal(b.json("minu.ech"), true);
  assert.equal(b.json("exoGrand()"), TRI);
  const e = b.json("planMontre().etapes");
  assert.deepEqual([e[0].nom, e[0].ech], [TRI, false]);
});

test("geste echauf refusé pour un exercice sans charge, superset et + une série refusés séance terminée", async () => {
  const b = await carnet(avecCle({ [`carnet:mesure:${DC}`]: "reps" }));
  const v = (n, g, plus) => b.json(`appliquerGeste(${q(geste(n, g, plus))})`);
  assert.equal(v(N, "echauf", { nom: DC }), "ignore");
  assert.equal(v(N + 1, "echauf", { nom: TRI }), "applique");
  b.evaluer("terminerSeance()");
  assert.equal(v(N + 2, "superset", { nom: TRI, on: false }), "ignore");
  assert.equal(v(N + 3, "plus1", { nom: TRI }), "ignore");
});

test("geste superset de la montre : pas de toast ; coupé en plein enchaînement noté à la montre, un repos part", async () => {
  const b = await carnet();
  b.evaluer("globalThis.toasts = []; toast = (t) => toasts.push(t)");
  b.evaluer(`validerSerie(${q(TRI)}); minu = null`);     // série de la paire faite, pas de minuteur ici (notée à la montre)
  await recevoir(b, { ...geste(N, "superset", { nom: ELE, on: false }), ts: TS + 110000 });   // il y a 10 s : le repos (1:30) court encore
  assert.deepEqual(b.json("toasts"), []);
  assert.deepEqual(b.json("[minu.mode, minu.nom]"), ["repos", TRI]);
});

test("partenaire de superset remplacé aujourd'hui : plus de paire", async () => {
  const b = await carnet();
  assert.equal(b.json(`partenaireSuperset(${q(TRI)})`), ELE);
  b.evaluer(`seanceDuJour().remplace = { [${q(ELE)}]: "Oiseau poulie" }`);
  assert.equal(b.json(`partenaireSuperset(${q(TRI)}) ?? null`), null);
  assert.equal(b.json(`ssActif(${q(TRI)})`), false);
  assert.deepEqual(b.json("pairesPont()"), []);
});

test("série en plus prévue : la Liste ne dit plus « fait », et la ligne ajoutée se retire sans la valider", async () => {
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }));
  b.evaluer(`for (let i = 0; i < 4; i++) validerSerie(${q(DC)}); arreterRepos()`);
  assert.ok(b.json("exosTermines(seanceDuJour())").includes(DC));
  b.evaluer(`lignesDe(${q(DC)}).st.extra++`);
  assert.ok(!b.json("exosTermines(seanceDuJour())").includes(DC));
  assert.match(b.json(`feuilleSerie(${q(DC)}, 4, false)`), /data-f-retirer-prevue/);
  b.evaluer(`lignesDe(${q(TRI)}).st.ech++`);
  assert.match(b.json(`feuilleSerie(${q(TRI)}, 0, true)`), /Retirer cet échauffement prévu/);
  assert.doesNotMatch(b.json(`feuilleSerie(${q(TRI)}, 0, false)`), /data-f-retirer/);   // ligne du schéma : rien à retirer
});

test("séance terminée : la carte d'un exercice inachevé ne s'ouvre pas en silence, celle d'un exercice fini s'ouvre", async () => {
  const b = await carnet(avecCtxSansSs({ "carnet:cle": "cle-essai" }));
  b.evaluer("globalThis.toasts = []; toast = (t) => toasts.push(t)");
  b.evaluer(`for (let i = 0; i < 4; i++) validerSerie(${q(DC)}); arreterRepos(); terminerSeance()`);
  assert.equal(b.json(`ouvrirCarte(${q(TRI)})`), false);
  assert.match(b.json("toasts").at(-1), /Reprendre/);
  assert.equal(b.json(`ouvrirCarte(${q(DC)})`), true);
});

test("« pdc », jamais « pdc kg », dans la cible d'un exercice à charge fait au poids du corps", async () => {
  const b = await carnet();
  b.evaluer(`regler(${q(DC)}, 0, false, "c", 0)`);
  assert.doesNotMatch(b.json(`cibleTxt(${q(DC)})`), /pdc kg/);
  assert.match(b.json(`cibleTxt(${q(DC)})`), /^pdc × /);
});
