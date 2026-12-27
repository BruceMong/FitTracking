// La bulle flottante de l'APK : l'état que le carnet lui confie, et ses gestes relus au retour dans l'appli.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { JOUR, DC, avecCtx, enCours, appui } from "./fixtures.mjs";

const q = JSON.stringify;
const stockage = (plus = {}) => avecCtx({ "carnet:cle": "cle-essai", ...plus });
const TS = appui(1).ts * 1000, N = TS;
const geste = (n, g, plus = {}) => ({ type: "geste", src: "bulle", n, ts: TS, g, ...plus });
const uneSerie = enCours([{ c: 42.5, r: 6, t: "16:50:00" }]);
const series = (b) => b.json(`seanceDuJour().exos.find((e) => e.nom === ${q(DC)})?.series ?? []`);
async function carnet(plus = {}, pont = {}) {
  const b = await chargerCarnet({ stockage: stockage(plus), pont: { presente: false, bulle: true, ...pont } });
  await b.attendre();
  return b;
}
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };
const etat = (b) => b.pont.bulles.at(-1);

test("rien de noté : la bulle n'a pas lieu d'être", async () => {
  const b = await carnet();
  assert.equal(etat(b).actif, false);
  assert.deepEqual(etat(b).etapes, []);
});

test("séance en cours : les séries qui restent, sans montre reliée", async () => {
  const b = await carnet(uneSerie), e = etat(b);
  assert.equal(e.actif, true);
  assert.deepEqual(e.etapes[0], { id: `${JOUR}|${DC}|1`, nom: DC, quoi: "série 2/4", txt: "42,5 kg × 6", repos: 150, ech: false, k: 1, c: 42.5, r: 6, u: null, charge: true, inc: false });
  assert.equal(e.repos, null);
});

test("« Série faite » au téléphone : repos à heure de fin absolue, réserve demandée, étape suivante", async () => {
  const b = await carnet(uneSerie);
  b.evaluer(`validerSerie(${q(DC)}); dessiner()`); await b.attendre();
  const e = etat(b);
  assert.equal(e.repos.fin, b.json("Date.now()") + 150000);
  assert.equal(e.repos.restant, null);
  assert.deepEqual(e.ef, { nom: DC, k: 1, e: null });
  assert.equal(e.etapes[0].k, 2);
});

test("séance terminée : plus de bulle", async () => {
  const b = await carnet(uneSerie);
  b.evaluer("terminerSeance(); dessiner()"); await b.attendre();
  assert.equal(etat(b).actif, false);
});

test("série notée dans la bulle : à son heure, une fois, et la bulle apprend qu'elle est prise", async () => {
  const b = await carnet(uneSerie), g = geste(N, "appui", { a: appui(1) });
  await recevoir(b, g, geste(N + 1, "reserve", { nom: DC, k: 1, e: 2 }));
  assert.equal(series(b).length, 2);
  assert.deepEqual([series(b)[1].t, series(b)[1].e], ["16:58:00", 2]);
  assert.equal(b.json("minu.fin"), TS + 150000);
  assert.match(b.json("minu.quoi"), /^Bulle/);
  assert.equal(etat(b).bdg, N + 1);
  const b2 = await chargerCarnet({ stockage: b.stockage(), pont: { presente: false, bulle: true, messages: [g] } });
  await b2.attendre(); await b2.attendre();
  assert.equal(series(b2).length, 2);
});

test("les numéros de la bulle ne masquent pas ceux de la montre", async () => {
  const b = await carnet(uneSerie);
  await recevoir(b, geste(N, "appui", { a: appui(1) }));
  assert.equal(b.json("pontDg"), 0);
  await recevoir(b, { ...geste(5, "plus15"), src: undefined });
  assert.equal(b.json("minu.fin"), TS + 165000);
  assert.deepEqual([etat(b).dg, etat(b).bdg], [5, N]);
});

test("série annulée dans la bulle : retirée, repos arrêté", async () => {
  const b = await carnet(uneSerie);
  await recevoir(b, geste(N, "appui", { a: appui(1) }), geste(N + 1, "annuler", { id: appui(1).id }));
  assert.equal(series(b).length, 1);
  assert.equal(b.json("minu"), null);
});

test("un geste sans effet est quand même tenu pour vu", async () => {
  const b = await carnet(uneSerie);
  await recevoir(b, geste(N, "plus15"));   // pas de repos en cours
  assert.equal(etat(b).bdg, N);
});

test("permission absente : la Liste la propose, « Non merci » l'éteint", async () => {
  const b = await carnet();
  assert.equal(b.json("carteBulle()"), "");
  b.pont.reglage.permise = false;
  await b.evaluer("reglerBulle()");
  assert.match(b.json("carteBulle()"), /Autoriser/);
  b.clic({ bulle: "oui" }); await b.attendre();
  assert.deepEqual(b.pont.demandes.at(-1), { active: true, demander: true });
  b.clic({ bulle: "non" }); await b.attendre();
  assert.equal(b.json("carteBulle()"), "");
});

test("APK d'avant la bulle, ou Chrome : rien n'est appelé, rien n'est proposé", async () => {
  const b = await carnet(uneSerie, { bulle: false });
  assert.equal(b.json("bulleReglage"), null);
  assert.equal(b.json("carteBulle()"), "");
});
