// Audit d'ergonomie de l'onglet Séance (2026-12-08), une séance push déroulée écran par écran dans le vrai carnet :
// l'écran entre deux exercices parlait des deux à la fois, la réserve de la dernière série se perdait, un exercice
// arrêté en route revenait sans fin, et une décharge remontait d'elle-même à 4+ en réserve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, JOUR, ctxPush, avecCtx, avecCtxSansSs } from "./fixtures.mjs";

const q = JSON.stringify;
const S = (c, r, plus = {}) => ({ c, r, t: "16:00:00", ...plus });
const fois = (n, c, r) => Array.from({ length: n }, () => S(c, r));
const seance = (exos) => ({ [`carnet:seance:${JOUR}`]: { doc: { jour: JOUR, type: "push", exos, note: "", maj: "2026-11-09T15:00:00Z" }, sale: false } });
const vue = { "carnet:cle": "cle-essai", "carnet:vue": { vue: "exercice", jour: JOUR } };
const sansSs = (exos, ctx) => ({ ...avecCtxSansSs({ ...vue, ...seance(exos) }), ...(ctx ? { "carnet:ctx": ctx } : {}) });
const clicG = (b, g) => b.evaluer(`clicGrand({ target: { closest: () => ({ dataset: { g: ${q(g)} } }) } })`);
const reserve = (b, e, attr = "data-effort") => b.evaluer(`clicMinuteur({ target: { closest: (s) => (s === ${q(`[${attr}]`)} ? { dataset: { ${attr === "data-effort" ? "effort" : "effortAvant"}: "${e}" } } : null) } })`);
// Le titre de l'écran (le <b> de l'en-tête) et les pastilles (data-pn) qu'il montre.
const titre = (h) => h.match(/<div class="g-titre"><b>([^<]*)<\/b>/)?.[1];
const pastillesDe = (h) => [...new Set([...h.matchAll(/data-pn="([^"]*)"/g)].map((m) => m[1]))];

test("dernière série d'un exercice : l'écran est le sien tant que sa réserve est demandée, puis celui du suivant", async () => {
  const b = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: fois(3, 42.5, 6) }]) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); dessiner()`);
  assert.equal(b.json("exoGrand()"), TRI);
  // Temps 1 : tout parle du développé.
  for (const e of ["repos", "fini"]) {
    const h = b.json(`corpsGrand(${q(e)})`);
    assert.equal(titre(h), DC);
    assert.match(h, /Ta série 4/);
    assert.match(h, /data-effort="2"/);
    assert.doesNotMatch(h, /Ensuite|Triceps/);           // un écran, une série
    assert.match(h, e === "repos" ? /data-g="dit">Continuer/ : /data-g="go">Go/);
    assert.doesNotMatch(h, /data-pm=/);                  // pas le réglage du triceps sous le titre du développé
  }
  // Répondre passe au temps 2 : tout parle du triceps.
  reserve(b, 2);
  assert.equal(b.json(`doc.exos[0].series[3].e`), 2);
  for (const e of ["repos", "fini"]) {
    const h = b.json(`corpsGrand(${q(e)})`);
    assert.equal(titre(h), TRI);
    assert.deepEqual(pastillesDe(h), [TRI]);
    assert.match(h, /exercice suivant/);
    assert.doesNotMatch(h, /data-pm=/);                  // la charge se règle avant la série, après « Go »
    assert.match(h, /\+ une série de Développé couché guidé/);
    assert.doesNotMatch(h, /data-effort=/);
    if (e === "repos") assert.match(h, /Série 4 notée · Développé couché guidé/);
  }
  assert.match(b.json(`corpsGrand("fini")`), /data-g="go">Go</);
});

test("« Continuer » passe à l'exercice suivant ; la réserve reste vide, à corriger par sa pastille", async () => {
  const b = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: fois(3, 42.5, 6) }]) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); dessiner()`);
  clicG(b, "dit");
  assert.equal(b.json("minu.effort.dit"), true);
  assert.equal(titre(b.json(`corpsGrand("repos")`)), TRI);
  assert.equal(b.json(`doc.exos[0].series[3].e ?? null`), null);
  // Gardé avec le repos (rechargement), oublié au repos suivant.
  const c = await chargerCarnet({ stockage: b.stockage() });
  c.evaluer("dessiner()");
  assert.equal(titre(c.json(`corpsGrand("repos")`)), TRI);
});

test("repos au milieu d'un exercice : la question, puis le réglage de la série suivante une fois répondu", async () => {
  const b = await chargerCarnet({ stockage: sansSs([]) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); dessiner()`);
  let h = b.json(`corpsGrand("repos")`);
  assert.equal(titre(h), DC);
  assert.match(h, /data-effort=/);
  assert.doesNotMatch(h, /data-pm=/);
  // Repos fini sans réponse : la question reste, « Go » mène à la série.
  h = b.json(`corpsGrand("fini")`);
  assert.match(h, /data-effort=/);
  assert.match(h, /data-g="go">Go</);
  reserve(b, 2);
  h = b.json(`corpsGrand("repos")`);
  assert.match(h, /Série 1 notée/);
  assert.match(h, /data-g="go">Passer/);
});

test("superset : au repos de la paire, les deux réserves d'abord ; ensuite l'écran et « Série N faite » sont ceux du même exercice", async () => {
  const b = await chargerCarnet({ stockage: { ...avecCtx(vue), ...seance([]) } });
  b.evaluer(`dessiner(); validerSerie(${q(TRI)}); dessiner(); validerSerie(${q(ELE)}); dessiner()`);
  assert.equal(b.json("minu.mode"), "repos");
  assert.equal(b.json("exoGrand()"), TRI);
  let h = b.json(`corpsGrand("fini")`);
  assert.equal(titre(h), "Superset : 1 sur 2");
  assert.match(h, /<b>Triceps poulie basse<\/b><span class="d-rang">Ta série 1/);
  assert.match(h, /data-effort-avant=/);
  assert.doesNotMatch(h, /data-effort=/);
  reserve(b, 2, "data-effort-avant");
  h = b.json(`corpsGrand("fini")`);
  assert.equal(titre(h), "Superset : 2 sur 2");
  assert.match(h, /data-effort=/);
  reserve(b, 1);
  h = b.json(`corpsGrand("fini")`);
  assert.equal(titre(h), TRI);
  assert.deepEqual(pastillesDe(h), [TRI]);
  assert.match(h, /class="prochaine" data-pastille="1" data-pn="Triceps poulie basse"/);
  assert.match(h, /data-g="go">Go</);
  clicG(b, "go");
  assert.equal(b.json("minu"), null);
  assert.match(b.json(`corpsGrand("serie")`), /data-cocher>J'ai fini la série 2/);
  b.evaluer(`validerSerie(exoGrand()); dessiner()`);
  assert.equal(b.json(`doc.exos.find((e) => e.nom === ${q(TRI)}).series.length`), 2);
});

test("« Arrêter cet exercice ici » : ses séries prévues tombent pour la journée, il ne revient plus ; « Reprendre » les rend", async () => {
  const b = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: [S(42.5, 6, { e: 1 })] }]) });
  b.evaluer(`ouvert = ${q(DC)}; dessiner()`);
  assert.equal(b.json("exoGrand()"), DC);
  assert.match(b.json(`menuExo(${q(DC)})`), /data-arreter>Arrêter cet exercice ici/);
  assert.match(b.json(`menuExo(${q(TRI)})`), /data-arreter>Sauter cet exercice aujourd'hui/);
  b.evaluer(`arreterExercice(${q(DC)}); dessiner()`);
  assert.equal(b.json(`resteSeries(${q(DC)})`), false);
  assert.equal(b.json("exoGrand()"), TRI);
  assert.equal(b.json(`lignesDe(${q(DC)}).n`), 1);
  assert.equal(b.json("avancement(seanceDuJour()).prevues"), 1 + 3 + 3);
  assert.ok(!b.json("planMontre().etapes").some((x) => x.nom === DC));
  // Le triceps fini, le développé ne revient pas : c'est l'élévation.
  b.evaluer(`for (let i = 0; i < 3; i++) { validerSerie(${q(TRI)}); passerRepos(); } dessiner()`);
  assert.equal(b.json("exoGrand()"), ELE);
  // Gardé au rechargement (saisie du jour).
  const c = await chargerCarnet({ stockage: b.stockage() });
  assert.equal(c.json(`resteSeries(${q(DC)})`), false);
  assert.match(c.json(`menuExo(${q(DC)})`), /data-reprendre-exo>Reprendre cet exercice/);
  c.evaluer(`clicFeuille({ hasAttribute: (a) => a === "data-reprendre-exo", dataset: {}, closest: () => null }, ${q(DC)})`);
  assert.equal(c.json(`resteSeries(${q(DC)})`), true);
  assert.equal(c.json(`lignesDe(${q(DC)}).L.length`), 4);
});

test("décharge prescrite : 4+ en réserve à la première série ne remonte pas la charge ; un échec la baisse toujours", async () => {
  const ctx = { ...ctxPush, historique: { ...ctxPush.historique,
    [DC]: { ...ctxPush.historique[DC], cible: "décharge", prescription: { sens: "decharge", c: 40, rs: [6, 6, 6, 6] } } } };
  const b = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: [S(40, 6, { e: 4 })] }], ctx) });
  assert.equal(b.json(`lignesDe(${q(DC)}).ci.sens`), "decharge");
  assert.equal(b.json(`lignesDe(${q(DC)}).L[1].c`), 40);
  const c = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: [S(40, 3, { e: 0 })] }], ctx) });
  assert.equal(c.json(`lignesDe(${q(DC)}).L[1].c`), 37.5);
  // Hors décharge, la hausse reste.
  const d = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: [S(42.5, 6, { e: 4 })] }]) });
  assert.equal(d.json(`lignesDe(${q(DC)}).L[1].c`), 45);
});

test("dernier exercice de la séance : « + une série » en refait une, avec un repos et sa réserve", async () => {
  const b = await chargerCarnet({ stockage: sansSs([{ nom: DC, series: fois(3, 42.5, 6) }, { nom: TRI, series: fois(3, 20, 12) },
    { nom: ELE, series: fois(3, 8, 12) }]) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); dessiner()`);
  assert.equal(b.json("etatGrand()"), "fin");
  assert.match(b.json(`corpsGrand("fin")`), /Ta série 4/);
  clicG(b, "dit");
  assert.match(b.json(`corpsGrand("fin")`), /data-g="plus">\+ une série de Développé couché guidé/);
  clicG(b, "plus");
  assert.equal(b.json("minu.mode"), "repos");
  assert.equal(b.json("exoGrand()"), DC);
  assert.equal(b.json("minu.effort.i"), 3);
});

test("le menu ⋯ ouvert : activer le superset n'affiche pas de message par-dessus la vue (sa case le dit)", async () => {
  const b = await chargerCarnet({ stockage: sansSs([]) });
  b.evaluer(`dessiner(); ouvrirFeuille(menuExo(${q(TRI)}), { quoi: "menu", nom: ${q(TRI)} }); window.__t = 0; const t0 = toast; toast = (...a) => { window.__t++; }; basculerSuperset(${q(TRI)})`);
  assert.equal(b.json("ssActif(" + q(TRI) + ")"), true);
  assert.equal(b.json("window.__t"), 0);
});
