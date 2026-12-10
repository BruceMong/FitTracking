// L'exercice affiché, le même au téléphone et à la montre (demande de Bruce du 2026-12-07) : « quand je rentre dans un
// nouvel exo sur mon app mobile je voudrais que ma montre affiche aussi cet exo, et inversement si je sélectionne un
// autre exo sur ma montre (même si je ne l'ai pas commencé) l'app mobile se place dessus ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet, deplier } from "./banc.mjs";
import { DC, TRI, ELE, avecCtx, appui } from "./fixtures.mjs";

const q = JSON.stringify;
const N = 1794330342, TS = appui(0).ts * 1000;
const geste = (n, g, plus = {}) => ({ type: "geste", n, ts: TS, g, ...plus });
const avecCle = (plus = {}) => avecCtx({ "carnet:cle": "cle-essai", ...plus });
const dernier = (b, cle) => b.pont.envoyes.filter((x) => x.cle === cle).at(-1)?.message;
async function carnet(stockage = avecCle()) {
  const b = await chargerCarnet({ stockage, pont: {} });
  await b.attendre(); b.pont.vider();
  return b;
}
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };
const premierDuPlan = (b) => deplier(dernier(b, "plan"))[0].nom;

// ----- du téléphone vers la montre -----

test("téléphone → montre, hors repos : l'exercice ouvert devient le premier du plan", async () => {
  const b = await carnet();
  b.evaluer(`ouvrirCarte(${q(ELE)}); dessiner()`); await b.attendre();
  assert.equal(b.json("exoGrand()"), ELE);
  assert.equal(premierDuPlan(b), ELE);
});

test("téléphone → montre, pendant un repos : l'exercice ouvert vient ensuite, la montre l'annonce ; le repos continue", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));          // repos de DC
  b.pont.vider();
  b.evaluer(`ouvrirCarte(${q(ELE)}); dessiner()`); await b.attendre();
  assert.equal(b.json("minu.mode"), "repos");
  assert.equal(b.json("choixSuivant()"), ELE);
  assert.equal(b.json("exoGrand()"), ELE);
  assert.equal(premierDuPlan(b), ELE);
  // et c'est lui que l'écran montre, même si la réserve de la série faite reste à donner (depuis le 2026-12-10)
  assert.equal(b.json("exoDuTitre()"), ELE);
  assert.equal(b.json("exoAffiche()"), ELE);
});

test("téléphone, pendant un repos : un exercice fini touché se consulte pour être corrigé, sans changer la suite", async () => {
  const b = await carnet();
  b.evaluer(`for (let i = 0; i < 3; i++) validerSerie(${q(ELE)}); arreterRepos()`);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));          // repos de DC
  b.evaluer(`ouvrirCarte(${q(ELE)}); dessiner()`); await b.attendre();
  assert.equal(b.json("consultation()"), ELE);
  assert.equal(b.json("choixSuivant()"), null);
  assert.notEqual(b.json("exoGrand()"), ELE);
});

test("la ligne de repos d'un autre onglet ramène au repos sans rien choisir (le partenaire du superset reste le suivant)", async () => {
  const b = await carnet();
  b.evaluer(`ouvert = ${q(TRI)}; validerSerie(${q(TRI)})`);       // TRI ↔ ELE en superset : ELE enchaîne
  b.evaluer(`arreterRepos(); validerSerie(${q(ELE)})`);            // la paire faite : repos de 120 s, TRI ensuite
  const suivant = b.json("exoGrand()");
  b.evaluer(`onglet = "sante"; allerAuRepos(); dessiner()`); await b.attendre();
  assert.equal(b.json("onglet"), "seance");
  assert.equal(b.json("choixSuivant()"), null);
  assert.equal(b.json("exoGrand()"), suivant);
});

// ----- de la montre vers le téléphone -----

test("montre → téléphone, hors repos : l'exercice choisi à la montre s'affiche au téléphone, même depuis la Liste", async () => {
  const b = await carnet();
  b.evaluer(`allerListe(); dessiner()`); await b.attendre();
  assert.equal(b.json("grandVu"), false);
  await recevoir(b, geste(N, "choisir", { nom: ELE }));
  assert.equal(b.json("vue"), "exercice");
  assert.equal(b.json("grandVu"), true);
  assert.equal(b.json("exoAffiche()"), ELE);
});

test("montre → téléphone : la consultation en cours au téléphone cède au choix de la montre", async () => {
  const b = await carnet();
  b.evaluer(`for (let i = 0; i < 3; i++) validerSerie(${q(ELE)}); arreterRepos()`);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));          // repos de DC
  b.evaluer(`ouvrirCarte(${q(ELE)}); dessiner()`); await b.attendre();
  assert.equal(b.json("consultation()"), ELE);                    // ELE, fini, consulté
  await recevoir(b, geste(N + 1, "choisir", { nom: TRI }));
  assert.equal(b.json("consultation()"), null);
  assert.equal(b.json("exoAffiche()"), TRI);
});

test("montre → téléphone : un autre onglet ouvert au téléphone n'est pas quitté", async () => {
  const b = await carnet();
  b.evaluer(`onglet = "sante"; dessiner()`); await b.attendre();
  await recevoir(b, geste(N, "choisir", { nom: ELE }));
  assert.equal(b.json("onglet"), "sante");
  assert.equal(b.json("exoGrand()"), ELE);
});

// ----- la boîte noire de la montre -----

test("journal de la montre : gardé au téléphone et rangé avec la séance du jour (lisible du PC)", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));          // une séance avec un exercice
  const l = ["22:01:58 serie 2026-11-09|DC|1", "22:02:53 fin de seance : oui", "22:03:40 depart apres INTERRUPTION"];
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 1, "journal", { l }))})`), "applique");
  assert.deepEqual(b.json("seanceDuJour().jm.l"), l);
  assert.deepEqual(b.stockage()["carnet:montre-journaux"].at(-1).l, l);
});

test("journal de la montre : celui de la veille est gardé ; illisible, écarté", async () => {
  const b = await carnet();
  const hier = { ...geste(N, "journal", { l: ["21:00:00 depart"] }), j: "2026-11-08" };
  assert.equal(b.json(`appliquerGeste(${q(hier)})`), "applique");
  assert.equal(b.stockage()["carnet:montre-journaux"].length, 1);
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 1, "journal", { l: [1, 2] }))})`), "invalide");
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 2, "journal", {}))})`), "invalide");
});
