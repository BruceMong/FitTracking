// Revue du 2026-12-31, lot « données » : mémoire presque pleine, séance passée corrigée, minuit, envoi sauté, repas de la même
// minute, erreurs recopiées, clé par l'adresse, stockage interdit, champs numériques de la base.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chargerCarnet, StockageFactice } from "./banc.mjs";
import { DC, TRI, JOUR, ctxPush, avecCtxSansSs } from "./fixtures.mjs";
import { reunirSeances } from "../fusion.js";

const q = JSON.stringify, copie = (x) => JSON.parse(q(x)), CLE = "k".repeat(20);
const HIER = "2026-11-09", S = (n, nom = DC) => ({ nom, series: Array.from({ length: n }, (_, i) => ({ c: 42.5, r: 6, e: 2, t: `16:0${i}:00` })) });
const nb = (d, nom = DC) => d?.exos?.find((e) => e.nom === nom)?.series.length ?? 0;
const tourner = async (c, n = 8) => { for (let i = 0; i < n; i++) await c.attendre(); };

// Un stockage qui refuse toute écriture au-delà de quota.
class Plein extends StockageFactice {
  constructor(R) { super(); Object.defineProperty(this, "R", { value: R, enumerable: false }); }
  setItem(k, v) {
    const autres = Object.keys(this).filter((x) => x !== k).reduce((a, x) => a + x.length + this[x].length, 0), total = autres + k.length + String(v).length;
    if (total > this.R.quota || this.R.refuse?.(k)) throw new Error("QuotaExceededError");
    super.setItem(k, v);
    if (k === "carnet:seances" && this.R.serrer) { this.R.quota = total + 50; this.R.serrer = false; }
  }
}
function baseGardee(doc) {
  const base = { doc: copie(doc) };
  base.ecrire = (p) => {
    if (p.p_base != null && base.doc.maj !== p.p_base) throw { status: 400, code: "CA409", message: "changée", details: q(base.doc) };
    base.doc = copie(p.p_doc); return "2026-11-09T16:00:00Z";
  };
  return base;
}

for (const [cas, refuse] of [["la place revient en vidant le cache", null], ["rien ne s'écrit", (k) => k === `carnet:seance:${JOUR}`]])
  test(`mémoire presque pleine, journée complétée ailleurs : rien ne se perd (${cas})`, async () => {
    const v1 = { jour: JOUR, type: "push", exos: [S(1)], note: "", maj: "2026-11-09T15:01:00.000Z" };
    const base = baseGardee({ ...v1, exos: [S(3), S(2, TRI)], poids: 80.4, maj: "2026-11-09T15:30:00.000Z" });
    const passe = Array.from({ length: 40 }, (_, i) => ({ jour: `2026-10-${String(i % 28 + 1).padStart(2, "0")}`, type: "pull", exos: [], note: "x".repeat(200), maj: "2026-10-01T10:00:00.000Z" }));
    const R = { quota: Infinity }, partage = new Plein(R);
    const c = await chargerCarnet({ partage, stockage: { "carnet:ctx": ctxPush, [`carnet:seance:${JOUR}`]: { doc: v1, sale: false } },
      reponses: { carnet_lire: () => ({ contexte: null, seances: [...passe, copie(base.doc)] }), carnet_ecrire: base.ecrire } });
    R.serrer = true; R.refuse = refuse;
    c.evaluer(`collerCle("${CLE}")`); await tourner(c);
    c.evaluer(`validerSerie(${q(DC)})`); c.lancerMinuteurs(); await tourner(c);
    assert.equal(nb(base.doc), 4); assert.equal(nb(base.doc, TRI), 2); assert.equal(base.doc.poids, 80.4);
  });

test("une copie du téléphone plus ancienne que la séance en mémoire ne passe pas pour l'écriture d'un autre onglet", async () => {
  const c = await chargerCarnet({ stockage: avecCtxSansSs({ [`carnet:seance:${JOUR}`]: { doc: { jour: JOUR, type: "push", exos: [S(1)], note: "", maj: "2026-11-09T15:01:00.000Z" }, sale: false } }) });
  c.evaluer(`doc = ${q({ jour: JOUR, type: "push", exos: [S(3)], note: "", maj: "2026-11-09T15:30:00.000000+00:00" })}; retenirVu()`);
  assert.equal(c.json("rattraperOnglet()"), false);
  assert.equal(nb(c.json("doc")), 3);
});

test("séance d'un autre jour réunie mais pas écrite : la base n'est pas écrasée par la copie non réunie", async () => {
  const J = "2026-11-07", v1 = { jour: J, type: "push", exos: [S(1)], note: "", maj: "2026-11-07T15:00:00.000Z" };
  const ici = { ...v1, note: "ici", maj: "2026-11-07T15:10:00.000Z" };
  const base = baseGardee({ ...v1, exos: [S(3)], maj: "2026-11-07T15:20:00.000Z" }), R = { quota: Infinity }, partage = new Plein(R);
  for (const [k, v] of Object.entries({ "carnet:cle": CLE, "carnet:ctx": ctxPush, [`carnet:seance:${J}`]: { doc: ici, sale: true }, [`carnet:commun:${J}`]: { doc: v1, essais: [] } })) partage.setItem(k, q(v));
  R.refuse = (k) => k === `carnet:seance:${J}`;
  const c = await chargerCarnet({ partage, reponses: { carnet_ecrire: base.ecrire } });
  await tourner(c); c.evaluer("void synchroniser()"); await tourner(c);
  assert.equal(nb(base.doc), 3);
  R.refuse = null;
  c.evaluer("void synchroniser()"); await tourner(c);
  assert.equal(nb(base.doc), 3); assert.equal(base.doc.note, "ici");
});

test("une séance passée corrigée dans la base remplace la copie du téléphone, pas une copie à envoyer", async () => {
  const J = "2026-11-05", avec = (c, maj) => ({ jour: J, type: "push", exos: [{ nom: DC, series: [{ c, r: 6, t: "18:00:00" }] }], note: "", maj });
  for (const [sale, attendu] of [[false, 47.5], [true, 42.5]]) {
    const c = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": CLE, [`carnet:seance:${J}`]: { doc: avec(42.5, "2026-11-05T17:10:00.000Z"), sale } }),
      reponses: { carnet_lire: () => ({ contexte: null, seances: [avec(47.5, "2026-11-06T09:00:00.123456+00:00")] }), carnet_ecrire: () => { throw { status: 503, message: "coupé" }; } } });
    await tourner(c);
    assert.equal(c.json(`toutesSeances().find((s) => s.jour === "${J}").exos[0].series[0].c`), attendu);
    assert.equal(c.stockage()[`carnet:seance:${J}`].doc.exos[0].series[0].c, attendu);
  }
});

const regler = (c, quand) => c.evaluer(`{ const V = Object.getPrototypeOf(Date), M = ${Date.parse(quand)}; globalThis.Date = class extends V { constructor(...a) { if (a.length) super(...a); else super(M); } static now() { return M; } }; }`);
test("minuit : la séance en cours reste d'un seul tenant, au retour à l'écran comme au rechargement", async () => {
  const partage = new StockageFactice();
  const A = await chargerCarnet({ maintenant: `${HIER}T23:56:00+01:00`, partage, stockage: avecCtxSansSs() });
  A.evaluer(`validerSerie(${q(DC)}); validerSerie(${q(DC)}); globalThis.__r = 0; location.reload = () => { __r++; }`);
  regler(A, "2026-11-10T00:03:00+01:00"); A.visibilite(false); A.visibilite(true);
  assert.equal(A.json("__r"), 0);
  const B = await chargerCarnet({ maintenant: "2026-11-10T00:03:00+01:00", partage });
  assert.equal(B.json("jour"), HIER); assert.equal(B.json("minu?.mode"), "repos");
  B.evaluer(`partir(); validerSerie(${q(DC)})`);
  assert.equal(nb(B.json("doc")), 3); assert.equal(B.json("doc.exos[0].series[2].go"), "00:03:00");
  // La série d'après minuit compte pour la suite : toujours en cours à 1 h 50, plus à 2 h 10.
  assert.equal((await chargerCarnet({ maintenant: "2026-11-10T01:50:00+01:00", partage })).json("jour"), HIER);
  const C = await chargerCarnet({ maintenant: "2026-11-10T02:10:00+01:00", partage });
  assert.equal(C.json("jour"), "2026-11-10"); assert.equal(C.json("minu"), null);
});
test("minuit : séance terminée, le retour à l'écran passe au nouveau jour", async () => {
  const A = await chargerCarnet({ maintenant: `${HIER}T23:56:00+01:00`, stockage: avecCtxSansSs() });
  A.evaluer(`validerSerie(${q(DC)}); terminerSeance(); globalThis.__r = 0; location.reload = () => { __r++; }`);
  regler(A, "2026-11-10T00:03:00+01:00"); A.visibilite(false); A.visibilite(true);
  assert.equal(A.json("__r"), 1);
});

test("une clé retirée pendant un envoi ne fait pas sauter la journée suivante", async () => {
  const d = (j) => ({ doc: { jour: j, type: "push", exos: [S(1)], note: "", maj: `${j}T17:10:00.000Z` }, sale: true }), recus = [], partage = new StockageFactice();
  const c = await chargerCarnet({ partage, stockage: { "carnet:cle": CLE, "carnet:essai": 1, "carnet:seance:2026-11-07": d("2026-11-07"), "carnet:seance:2026-11-08": d("2026-11-08") },
    reponses: { carnet_ecrire: (p) => { recus.push(p.p_jour); partage.removeItem("carnet:essai"); return "x"; } } });
  await tourner(c);
  assert.deepEqual(recus, ["2026-11-07", "2026-11-08"]);
});

test("deux repas de la même minute, notés sur deux appareils : les deux restent", () => {
  const base = { jour: JOUR, type: "push", exos: [], note: "", maj: "2026-11-09T10:00:00.000Z" }, r = (id) => ({ ...base, repas: [{ id, t: "12:30", note: id }] });
  for (const b of [base, null]) assert.deepEqual(reunirSeances(b, r("a1"), r("b7")).repas.map((x) => x.id), ["a1", "b7"]);
});

test("une erreur n'est jointe qu'à la séance d'un jour, et revient si elle se reproduit", async () => {
  const partage = new StockageFactice();
  const A = await chargerCarnet({ partage, stockage: avecCtxSansSs() });
  A.evaluer(`noterErreur(new Error("panne")); seanceDuJour(); sauver()`);
  assert.equal(A.json("doc.err.length"), 1); assert.deepEqual(Object.keys(A.json("doc.err[0]")).sort(), ["m", "o", "t", "v"]);
  A.evaluer("sauver()"); assert.equal(A.json("doc.err.length"), 1);
  const B = await chargerCarnet({ maintenant: "2026-11-10T17:00:00+01:00", partage });
  B.evaluer("seanceDuJour(); sauver()"); assert.equal(B.json("doc.err ?? null"), null);
  B.evaluer(`{ const l = lire(ERREURS); noterErreur({ message: "panne", stack: "" }, l[0].o); } sauver()`);
  assert.equal(B.json("doc.err[0].n"), 2);
});

test("lien #cle= : mal formé ou trop court, ignoré ; autre clé, seulement après accord", async () => {
  const cle = async (hash, stockage = {}, accord = true) => (await chargerCarnet({ hash, accord, stockage })).json("cle");
  assert.equal(await cle("#cle=%"), null);
  assert.equal(await cle("#cle=%", { "carnet:cle": CLE }), CLE);
  assert.equal(await cle("#cle=court", { "carnet:cle": CLE }), CLE);
  const neuve = "n".repeat(20);
  assert.equal(await cle(`#cle=${neuve}`, {}, false), neuve);   // pas de clé : rien à demander
  assert.equal(await cle(`#cle=${neuve}`, { "carnet:cle": CLE }, false), CLE);
  assert.equal(await cle(`#cle=${neuve}`, { "carnet:cle": CLE }, true), neuve);
});

test("lien #montre= : ne note plus rien", async () => {
  const d = { nom: DC, jour: JOUR, id: `${JOUR}|${DC}|0`, quand: "série 1/4" };
  const c = await chargerCarnet({ hash: `#montre=${encodeURIComponent(q(d))}`, stockage: avecCtxSansSs() });
  assert.equal(nb(c.json("doc")), 0);
});

test("champs numériques d'une séance venue de la base : jamais de texte à afficher", async () => {
  const x = { c: "<img src=x onerror=alert(1)>", r: "<b>6</b>", e: "2", t: "<i>", mt: "1" };
  const c = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": CLE }), reponses: { carnet_lire: () => ({ contexte: null,
    seances: [{ jour: JOUR, type: "push", exos: [{ nom: DC, series: [x, { c: 40, r: 6, t: "18:00:00" }] }, null], note: "", poids: "<u>", maj: "2026-11-09T15:00:00.000Z" }] }) } });
  await tourner(c);
  assert.deepEqual(c.json("doc.exos"), [{ nom: DC, series: [{ c: null, r: 0, e: 2, mt: 1 }, { c: 40, r: 6, t: "18:00:00" }] }]);
  assert.equal(c.json("doc.poids ?? null"), null);
});

test("stockage interdit : l'appli démarre et le dit", async () => {
  const interdit = new Proxy({}, { get() { throw new Error("SecurityError"); }, ownKeys() { throw new Error("SecurityError"); } });
  const c = await chargerCarnet({ partage: interdit });
  assert.match(c.json("accueilSansCle()"), /stockage/i);
  assert.equal(c.json(`collerCle("${CLE}")`), true);
});
test("clé refusée : l'accueil le dit aussi hors de l'APK", async () => {
  const c = await chargerCarnet({ stockage: { "carnet:cle": CLE }, reponses: { carnet_lire: () => { throw { status: 401, code: "28000", message: "refusée" }; } } });
  await tourner(c);
  assert.match(c.json("accueilSansCle()"), /Clé refusée/);
});

test("contrôle avant publication : une image préchargée modifiée sous le même nom est refusée, même avec une nouvelle version", () => {
  const d = mkdtempSync(join(tmpdir(), "pre-push-")), hook = new URL("../outils/hooks/pre-push", import.meta.url).pathname;
  const env = { ...process.env, GIT_AUTHOR_NAME: "x", GIT_AUTHOR_EMAIL: "x@x", GIT_COMMITTER_NAME: "x", GIT_COMMITTER_EMAIL: "x@x" };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "NODE_TEST_CONTEXT"]) delete env[k];
  const git = (...a) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...a], { cwd: d, env, encoding: "utf8" }).trim();
  const publier = (v, images) => {
    writeFileSync(join(d, "sw.js"), `const VERSION = "v${v}";\nconst FICHIERS = ["sw.js"];\nconst IMAGES = [\n  ${images.map((x) => `"fiches/${x}"`).join(", ")},\n];\n`);
    git("add", "-A"); git("commit", "-qm", `v${v}`); return git("rev-parse", "HEAD");
  };
  const pousser = (a, b) => spawnSync("bash", [hook], { cwd: d, env, encoding: "utf8", input: `refs/heads/main ${b} refs/heads/main ${a}\n` });
  try {
    git("init", "-q"); mkdirSync(join(d, "fiches")); mkdirSync(join(d, "test")); writeFileSync(join(d, "test/a.test.mjs"), "");
    writeFileSync(join(d, "fiches/a.jpg"), "1"); const un = publier(1, ["a.jpg"]);
    writeFileSync(join(d, "fiches/a.jpg"), "2"); const deux = publier(2, ["a.jpg"]);
    const r = pousser(un, deux); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /fiches\/a\.jpg/);
    writeFileSync(join(d, "fiches/b.jpg"), "1"); const trois = publier(3, ["a.jpg", "b.jpg"]);
    const s = pousser(deux, trois); assert.equal(s.status, 0, s.stderr);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
