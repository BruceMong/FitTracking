// Lignes des derniers correctifs qu'aucun test ne couvrait (relevées par la relecture de la v60).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { JOUR, DC, TRI, ELE, avecCtxSansSs, appui } from "./fixtures.mjs";

const q = JSON.stringify;
const N = 1794330342, TS = appui(0).ts * 1000;
const geste = (n, g, plus = {}) => ({ type: "geste", n, ts: TS, g, ...plus });
const PAIRE = { "carnet:ss-on:2026-11-09": ["Triceps poulie basse + Élévations latérales"] };
const vueExo = { "carnet:vue": { vue: "exercice", jour: JOUR } };
async function carnet(plus = {}) {
  const b = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-essai", ...vueExo, ...plus }), pont: {} });
  await b.attendre(); b.pont.vider();
  return b;
}
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };

test("superset : la seconde série validée à la montre garde la réserve en attente de la première", async () => {
  const b = await carnet(PAIRE);
  b.evaluer(`dessiner(); ouvert = ${q(TRI)}; validerSerie(${q(TRI)})`);
  assert.equal(b.json("minu.mode"), "superset");
  // L'appui est fait après la série du téléphone (sinon le minuteur du téléphone, plus récent, reste tel quel).
  const t = b.json("Date.now()") + 2000;
  await recevoir(b, { ...geste(N, "appui", { a: appui(0, { id: `${JOUR}|${ELE}|0`, nom: ELE, quand: "série 1/3", c: 8, r: 9, repos: 120, ts: t / 1000 }) }), ts: t });
  assert.equal(b.json(`doc.exos.find((e) => e.nom === ${q(ELE)}).series.length`), 1);
  assert.equal(b.json("minu.effortAvant?.nom"), TRI);
  assert.match(b.json(`corpsGrand(etatGrand())`), /data-effort-avant/);
});

test("superset : la réserve en attente suit sa série quand une série plus ancienne est retirée, et tombe avec la sienne", async () => {
  const b = await carnet(PAIRE);
  b.evaluer(`dessiner(); ouvert = ${q(TRI)}; validerSerie(${q(TRI)}); validerSerie(${q(ELE)}); passerRepos(); validerSerie(${q(TRI)}); validerSerie(${q(ELE)})`);
  assert.deepEqual(b.json("[minu.effortAvant.nom, minu.effortAvant.i]"), [TRI, 1]);
  b.evaluer(`retirerSerie(${q(TRI)}, 0)`);
  assert.equal(b.json("minu.effortAvant.i"), 0);
  assert.equal(b.json(`lire("carnet:minuteur").effortAvant.i`), 0);   // réécrit (garder)
  b.evaluer(`retirerSerie(${q(TRI)}, 0)`);
  assert.equal(b.json("minu.effortAvant"), undefined);
});

test("« Annuler » d'un retrait réécrit le minuteur gardé (un rechargement retrouve la question au bon rang)", async () => {
  const b = await carnet();
  b.evaluer(`dessiner(); for (let i = 0; i < 2; i++) { validerSerie(${q(DC)}); passerRepos(); } validerSerie(${q(DC)}); retirerSerie(${q(DC)}, 0)`);
  assert.equal(b.json(`lire("carnet:minuteur").effort.i`), 1);
  b.evaluer("annulerRetrait()");
  assert.equal(b.json(`lire("carnet:minuteur").effort.i`), 2);
});

test("échauffements prévus d'office, l'appui du premier perdu : le second noté, le premier reste prévu avec ses valeurs", async () => {
  const hier = { doc: { jour: "2026-11-05", type: "push", note: "", exos: [{ nom: DC, ech: [{ c: 20, r: 10 }, { c: 30, r: 5 }], series: [{ c: 42.5, r: 6 }] }] }, sale: false };
  const b = await carnet({ "carnet:seance:2026-11-05": hier });
  assert.deepEqual(b.json(`lignesDe(${q(DC)}).W.map((w) => [w.c, w.r])`), [[20, 10], [30, 5]]);
  await recevoir(b, geste(N, "appui", { a: appui(1, { id: `${JOUR}|${DC}|e1`, ech: true, c: 30, r: 5, quand: "échauffement", repos: 60 }) }));
  const W = b.json(`lignesDe(${q(DC)}).W.map((w) => [w.c, w.r, w.fait])`);
  console.log("W après l'appui du second échauffement :", JSON.stringify(W), "| ech faits :", b.json(`JSON.stringify(doc.exos[0]?.ech || [])`));
  assert.deepEqual(W.filter((w) => !w[2]).map((w) => [w[0], w[1]]), [[20, 10]]);
});

// Correctif v62 : la mémoire pleine.
const quota = (max) => `{ const vrai = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (k, v) => { let n = String(v).length; for (const x of Object.keys(localStorage)) if (x !== k) n += localStorage[x].length; if (n > ${max}) throw new Error("QuotaExceededError"); vrai(k, v); }; }`;

test("la place manque : les caches que le serveur redonne partent, la séance du jour s'écrit", async () => {
  const b = await carnet({ "carnet:seances": [{ jour: "2026-10-01", type: "push", exos: [], note: "x".repeat(4000) }] });
  const taille = b.json("Object.keys(localStorage).reduce((a, k) => a + localStorage[k].length, 0)");
  b.evaluer(quota(taille + 50));   // presque plein : la séance (quelques centaines de caractères) ne tient pas
  b.evaluer(`dessiner(); validerSerie(${q(DC)})`);
  assert.equal(b.json("memoirePleine"), false);
  assert.equal(b.stockage()[`carnet:seance:${JOUR}`].doc.exos[0].series.length, 1);
  assert.equal(b.stockage()["carnet:seances"], undefined);   // sacrifié
  assert.ok(b.json("ctx.programme.push.length") > 0);        // le contexte en mémoire reste
});

test("copie retirée faute de place, rechargement hors ligne, nouvelle série : réunie à la base, pas écrasée", async () => {
  const base = { jour: JOUR, type: "push", note: "", maj: "2026-11-09T15:00:00.000Z",
    exos: [{ nom: DC, series: [{ c: 42.5, r: 6, t: "15:50:00" }, { c: 42.5, r: 6, t: "15:53:00" }, { c: 42.5, r: 5, t: "15:56:00" }] }] };
  let enLigne = false;
  const b = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-essai", ...vueExo, [`carnet:base-devant:${JOUR}`]: true }), pont: {},
    reponses: { carnet_lire: () => { if (!enLigne) throw new Error("hors ligne"); return { contexte: null, seances: [base] }; } } });
  await b.attendre();
  b.evaluer(`dessiner(); validerSerie(${q(DC)})`);   // la séance repart de zéro : 1 série
  assert.equal(b.json("doc.exos[0].series.length"), 1);
  enLigne = true; b.appels.length = 0;
  await b.evaluer("charger()"); await b.attendre();
  assert.equal(b.json("doc.exos[0].series.length"), 4);
  assert.deepEqual(b.json("doc.exos[0].series.map((x) => x.t).slice(0, 3)"), ["15:50:00", "15:53:00", "15:56:00"]);
  const envois = b.appels.filter((a) => a.fonction === "carnet_ecrire").map((a) => a.corps.p_doc.exos[0].series.length);
  assert.ok(envois.length && envois.every((n) => n === 4), `envois : ${envois}`);
  assert.equal(b.stockage()[`carnet:base-devant:${JOUR}`], undefined);
});

// Mise à jour de l'APK depuis l'appli (v63).
test("APK : plus récente publiée, « Mettre à jour » la confie au plugin ; à jour ou hors APK, rien", async () => {
  const b = await carnet();
  assert.equal(b.json("apkAJour()"), null);   // l'APK du banc n'a pas versionApk : inconnu, rien ne part
  assert.equal(await b.evaluer("majApk()"), false);
  b.evaluer(`globalThis.demande = null; pont.majApk = async (o) => { demande = o; return { ok: true }; };
    apkInstallee = { code: 2, nom: "2" }; apkPubliee = { code: 3, url: "https://github.com/BruceMong/FitTracking/releases/download/apk-3/carnet.apk" }`);
  assert.equal(b.json("apkAJour()"), false);
  assert.equal(await b.evaluer("majApk()"), true);
  assert.equal(b.json("demande.url"), "https://github.com/BruceMong/FitTracking/releases/download/apk-3/carnet.apk");
  b.evaluer(`demande = null; apkPubliee = { code: 2, url: "x" }`);
  assert.equal(b.json("apkAJour()"), true);
  assert.equal(await b.evaluer("majApk()"), false);
  assert.equal(b.json("demande"), null);
});
