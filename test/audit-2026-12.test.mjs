// Audit du 2026-12-02 : une régression par constat corrigé (lenteur, mémoire pleine, type figé, bilan en cours,
// équilibre, poids, repas sans photo, jour du calendrier).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { JOUR, DC, TRI, ctxPush, avecCtx, avecCtxSansSs, enCours } from "./fixtures.mjs";

const q = JSON.stringify;
const avecCle = (plus = {}) => avecCtxSansSs({ "carnet:cle": "cle-essai", ...plus });
const seance = (jour, sale = false) => ({ doc: { jour, type: "push", exos: [{ nom: DC, series: [{ c: 40, r: 6 }] }], note: "" }, sale });

test("toutesSeances : lue une fois, relue dès qu'une séance est écrite", async () => {
  const b = await chargerCarnet({ stockage: avecCle({ "carnet:seance:2026-11-05": seance("2026-11-05") }) });
  assert.equal(b.json("toutesSeances() === toutesSeances()"), true);
  b.evaluer(`ecrire("carnet:seance:2026-11-06", ${q(seance("2026-11-06"))})`);
  assert.deepEqual(b.json("toutesSeances().map((s) => s.jour)"), ["2026-11-06", "2026-11-05"]);
  b.evaluer(`validerSerie(${q(DC)})`);   // la séance du jour, sauvée, y entre
  assert.equal(b.json("toutesSeances()[0].jour"), JOUR);
});

test("au démarrage, les séances de plus de 120 jours déjà envoyées quittent le téléphone, pas celles à envoyer", async () => {
  const b = await chargerCarnet({ stockage: avecCle({ "carnet:seance:2026-06-01": seance("2026-06-01"),
    "carnet:seance:2026-06-02": seance("2026-06-02", true), "carnet:seance:2026-11-05": seance("2026-11-05") }) });
  const cles = Object.keys(b.stockage()).filter((k) => k.startsWith("carnet:seance:")).sort();
  assert.deepEqual(cles, ["carnet:seance:2026-06-02", "carnet:seance:2026-11-05"]);
});

test("mémoire pleine : la séance n'est pas dite enregistrée, et part quand même à la base", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`{ const vrai = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k, v) => { if (k.startsWith("carnet:seance:")) throw new Error("QuotaExceededError"); vrai(k, v); }; }`);
  b.evaluer(`validerSerie(${q(DC)})`);
  assert.equal(b.json("memoirePleine"), true);
  assert.equal(b.json("etatVu.texte"), "mémoire pleine");
  b.appels.length = 0;
  await b.evaluer("synchroniser()");
  assert.ok(b.appels.some((a) => a.fonction === "carnet_ecrire" && a.corps.p_doc.exos[0].nom === DC));
  assert.notEqual(b.json("etatVu.texte"), "enregistré ✓");
});

test("le type proposé à l'ouverture suit le serveur tant que rien n'est noté ni choisi", async () => {
  const lire = () => ({ contexte: { ...ctxPush, derniere: { jour: "2026-11-08", type: "push" } }, seances: [] });
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai" }, reponses: { carnet_lire: lire } });
  await b.attendre();
  assert.equal(b.json("doc.type"), "pull");   // le cache vide proposait push
  // un type choisi à la main n'est plus recalculé
  const c = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai" }, reponses: { carnet_lire: lire } });
  c.evaluer(`changerType("legs")`);
  await c.evaluer("charger()");
  assert.equal(c.json("doc.type"), "legs");
});

test("bilan : un exercice en cours n'est ni comparé à la dernière fois ni projeté ; fini, il l'est", async () => {
  const b = await chargerCarnet({ stockage: avecCle(enCours([{ c: 42.5, r: 6, t: "16:00:00" }])) });
  const h = b.json(`bilan(seanceDuJour(), "")`);
  assert.match(h, /en cours/);
  assert.doesNotMatch(h, /moins que|prochaine fois/);
  const f = await chargerCarnet({ stockage: avecCle(enCours([1, 2, 3, 4].map(() => ({ c: 42.5, r: 6, t: "16:00:00" })))) });
  assert.match(f.json(`bilan(seanceDuJour(), "")`), /mieux que le 05\/11[^]*prochaine fois/);
});

test("tirer / pousser : jugé sur le rapport affiché (123 contre 126 = 1, équilibré)", async () => {
  const exos = (nom, n) => ({ nom, series: Array.from({ length: n }, () => ({ c: 10, r: 10 })) });
  const ctx = { ...ctxPush, tirer_pousser: { tirer: ["dorsaux"], pousser: ["pecs"] },
    exercices: [...ctxPush.exercices, { nom: "Tirage", seance: "pull", groupe: "dorsaux" }] };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx,
    "carnet:seance:2026-11-05": { doc: { jour: "2026-11-05", type: "autre", exos: [exos("Tirage", 123), exos(DC, 126)], note: "" }, sale: false } } });
  const h = b.json("carteEquilibre()");
  assert.match(h, /class="vert">rapport 1</);
  assert.match(h, /Équilibré/);
});

test("poids : une valeur illisible est refusée sans effacer la pesée ; une bonne est notée", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`seanceDuJour().poids = 82; poidsTape = "8,2"; noterPoids()`);
  assert.equal(b.json("doc.poids"), 82);
  assert.equal(b.json("poidsTape"), "8,2");   // gardé à l'écran pour être corrigé
  b.evaluer(`poidsTape = "81,6"; noterPoids()`);
  assert.equal(b.json("doc.poids"), 81.6);
  assert.match(b.json("cartePoids(seanceDuJour())"), /dernier : 81,6 kg/);
});

test("repas sans photo : la description part avec la séance (texte: true), rien sans description", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.clic({}, ["data-repas-texte"]);
  assert.equal(b.json("doc?.repas?.length || 0"), 0);
  b.evaluer(`repasNote = " shaker whey, 2 œufs "`);
  b.clic({}, ["data-repas-texte"]);
  const r = b.json("doc.repas");
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].note, r[0].texte], ["shaker whey, 2 œufs", true]);
  assert.match(r[0].id, /^[a-z0-9]{6}$/);
  assert.match(b.json("carteRepas()"), /analyse au prochain passage du PC/);
});

test("repas retiré : « Annuler » le remet", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`seanceDuJour().repas = [{ id: "abc123", t: "12:30", note: "" }]`);
  b.clic({ repasRetirer: "abc123" });
  assert.equal(b.json("doc.repas[0].retire"), true);
  b.evaluer("annulation.fn()");
  assert.equal(b.json("doc.repas[0].retire"), false);
});

test("un jour du calendrier : sa séance en lecture seule, réserves comprises", async () => {
  const doc = { jour: "2026-11-05", type: "push", note: "bonne forme", exos: [{ nom: DC, series: [{ c: 42.5, r: 6, e: 2 }, { c: 42.5, r: 5, e: 0 }] }] };
  const b = await chargerCarnet({ stockage: avecCle({ "carnet:seance:2026-11-05": { doc, sale: false } }) });
  const h = b.json(`htmlJour("2026-11-05")`);
  assert.match(h, /push · 2 séries/);
  assert.match(h, /42,5 kg : 6 \(2 en réserve\), 5 \(à fond\)/);
  assert.match(h, /bonne forme/);
  assert.match(b.json("progres()"), /data-cal="2026-11-05"/);
});

test("vue Exercice : l'avancement et ce qui n'est pas enregistré sont dans le sous-titre ; la dernière fois en clair, sans code de réserve", async () => {
  const ctx = { ...ctxPush, historique: { ...ctxPush.historique, [DC]: { ...ctxPush.historique[DC], rir: [2, 1, 0, null] } } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx, ...enCours([{ c: 42.5, r: 6, t: "16:00:00" }]) } });
  b.evaluer(`etat("attente", "à envoyer")`);
  const h = b.json(`corpsGrand("serie")`);
  assert.match(h, /1\/10 séries/);
  assert.match(h, /id="g-etat" class="gris"> · à envoyer</);
  assert.match(h, /la dernière fois : 42,5×6, 6, 5, 5 ·/);
});

test("première fois, sans charge : « au poids du corps » règle la série à pdc", async () => {
  const ctx = { ...ctxPush, historique: {} };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx } });
  assert.match(b.json(`corpsGrand("serie")`), /data-g="pdc"/);
  b.evaluer(`clicGrand({ target: { closest: (s) => (s === "[data-g]" ? { dataset: { g: "pdc" } } : null) } })`);
  assert.equal(b.json(`aFaire(${q(DC)}).l.c`), 0);
  assert.doesNotMatch(b.json(`corpsGrand("serie")`), /data-g="pdc"/);
});

test("menu ⋯ : « Fin de séance » mène à la confirmation de la Liste", async () => {
  const b = await chargerCarnet({ stockage: avecCle(enCours([{ c: 42.5, r: 6, t: "16:00:00" }])) });
  assert.match(b.json(`menuExo(${q(DC)})`), /data-f-fin/);
  b.evaluer(`feuilleOuverte = { quoi: "menu", nom: ${q(DC)} }; clicFeuille({ hasAttribute: (a) => a === "data-f-fin", dataset: {} }, ${q(DC)})`);
  assert.equal(b.json("finAConfirmer"), true);
  assert.equal(b.json("vue"), "liste");
});

// Relecture indépendante du 2026-12-02.
test("mémoire pleine, une copie plus ancienne encore à envoyer : la séance en mémoire part aussi, jamais « enregistré ✓ »", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`validerSerie(${q(DC)})`);   // série 1 : écrite, à envoyer
  b.evaluer(`{ const vrai = localStorage.setItem.bind(localStorage), k0 = "carnet:seance:${JOUR}", max = localStorage.getItem(k0).length + 5;
    localStorage.setItem = (k, v) => { if (k === k0 && String(v).length > max) throw new Error("QuotaExceededError"); vrai(k, v); }; }`);
  b.evaluer(`validerSerie(${q(DC)})`);   // série 2 : refusée par le quota
  assert.equal(b.json("memoirePleine"), true);
  b.appels.length = 0;
  await b.evaluer("synchroniser()");
  const envois = b.appels.filter((a) => a.fonction === "carnet_ecrire").map((a) => a.corps.p_doc.exos[0].series.length);
  assert.deepEqual(envois, [2]);   // la séance en mémoire seule : la copie écrite, plus ancienne, l'écraserait dans la base
  assert.equal(b.json("memoirePleine"), true);
  assert.equal(b.json("etatVu.texte"), "envoyé, mais mémoire pleine");
  b.appels.length = 0;
  await b.evaluer("synchroniser()");   // rien de neuf : pas de renvoi
  assert.equal(b.appels.filter((a) => a.fonction === "carnet_ecrire").length, 0);
});

test("un geste redessine toujours la page ; seul un réaffichage de fond attend la fin d'une saisie", async () => {
  const b = await chargerCarnet({ stockage: avecCle(enCours([{ c: 42.5, r: 6, t: "16:00:00" }])) });
  // un champ de la page a le clavier
  b.evaluer(`allerListe(); dessiner(); globalThis.champ = { tagName: "TEXTAREA" }; document.activeElement = champ;
    globalThis.vraiApp = $("#app"); globalThis.ecrits = 0;
    document.querySelector = (sel) => (sel === "#app" ? { contains: (x) => x === champ, set innerHTML(v) { ecrits++; }, get innerHTML() { return ""; } } : vraiApp)`);
  b.evaluer("dessiner(true)");
  assert.equal(b.json("[ecrits, pageEnAttente]")[0], 0);
  assert.equal(b.json("pageEnAttente"), true);
  b.evaluer("dessiner()");
  assert.equal(b.json("ecrits"), 1);
  assert.equal(b.json("pageEnAttente"), false);
});

// Séance jouée de bout en bout le 2026-12-02 : ce qui était illogique à l'usage.
const vueExo = { "carnet:vue": { vue: "exercice", jour: JOUR } };
test("règle : la consigne tenue après une hausse (11, 11, 11 à 1 en réserve) ne fait pas redescendre", async () => {
  const ctx = { ...ctxPush, progres: { [TRI]: [["2026-11-01", 24.5, 0, [[24, 12], [24.5, 11]]]] } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx } });
  const ci = b.json(`cible({ jour: "2026-11-08", series: [[24.5, 11], [24.5, 11], [24.5, 11]], rir: [1, 1, 1] }, ${q(TRI)})`);
  assert.deepEqual([ci.sens, ci.c, ci.rs], ["garde", 24.5, [12, 11, 11]]);
  // loin du schéma (12 à l'échec, puis 9 et 6) : on baisse toujours, et le motif le dit
  const bas = b.json(`cible({ jour: "2026-11-08", series: [[24.5, 12], [24.5, 9], [24.5, 6]], rir: [0, 0, 0] }, ${q(TRI)})`);
  assert.equal(bas.sens, "baisse");
  assert.match(bas.texte, /12 faites à 0 en réserve puis 6 : 3×12 hors de portée → trop lourd/);
  // une seule série à la charge haute, les autres allégées en cours d'exercice : elle baisse
  const seule = b.json(`cible({ jour: "2026-11-08", series: [[24.5, 12], [22, 10], [22, 9]], rir: [0, 1, 1] }, ${q(TRI)})`);
  assert.equal(seule.sens, "baisse");
});

test("bilan : à charge égale, les séries à cette charge, plafonnées au schéma ; un record n'est jamais « moins »", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  assert.equal(b.json("tendance([[22,6],[22,6],[22,6],[22,6]], [[22,6],[22,8],[22,6],[22,5]], 4, 6)"), 1);
  assert.equal(b.json("tendance([[5,12],[5,12],[5,12]], [[5,12],[5,12],[2.5,12]], 3, 12)"), 1);
  assert.equal(b.json("tendance([[20,9],[20,8],[20,8]], [[20,8],[20,8],[20,8],[20,8]], 3, 12)"), 1);
  assert.equal(b.json("tendance([[22,6],[22,5]], [[22,6],[22,6]], 4, 6)"), -1);
});

test("un exercice sauté revient dès que celui en cours est fini", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); changerExo(1, ${q(DC)})`);
  assert.equal(b.json("exoGrand()"), TRI);
  b.evaluer(`for (let i = 0; i < 3; i++) { validerSerie(${q(TRI)}); passerRepos(); }`);
  assert.equal(b.json("exoGrand()"), DC);
});

test("l'échauffement de la dernière séance est prévu d'office, et se retire", async () => {
  const hier = { doc: { jour: "2026-11-05", type: "push", note: "", exos: [{ nom: DC, ech: [{ c: 20, r: 10 }], series: [{ c: 42.5, r: 6 }] }] }, sale: false };
  const b = await chargerCarnet({ stockage: avecCle({ ...vueExo, "carnet:seance:2026-11-05": hier }) });
  assert.deepEqual(b.json(`lignesDe(${q(DC)}).W.map((w) => [w.c, w.r, w.fait])`), [[20, 10, false]]);
  assert.equal(b.json(`aFaire(${q(DC)}).ech`), true);
  b.evaluer(`feuilleOuverte = { quoi: "serie", nom: ${q(DC)}, k: 0, ech: true }; clicFeuille({ hasAttribute: (a) => a === "data-f-retirer-prevue", dataset: {} }, ${q(DC)})`);
  assert.equal(b.json(`lignesDe(${q(DC)}).W.length`), 0);
  // un exercice qui n'en avait pas n'en reçoit pas
  assert.equal(b.json(`lignesDe(${q(TRI)}).W.length`), 0);
});

test("superset : la réserve de la première série de la paire est redemandée au repos, chaque question nomme son exercice", async () => {
  const b = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-essai", ...vueExo, "carnet:ss-on:2026-11-09": ["Triceps poulie basse + Élévations latérales"] }) });
  b.evaluer(`dessiner(); ouvert = ${q(TRI)}; validerSerie(${q(TRI)})`);
  assert.equal(b.json("minu.mode"), "superset");
  assert.doesNotMatch(b.json(`corpsGrand("serie")`), /data-effort/);   // on enchaîne : la question attend le repos de la paire
  b.evaluer(`validerSerie("Élévations latérales")`);
  assert.equal(b.json("minu.effortAvant.nom"), TRI);
  const h = b.json(`corpsGrand("repos")`);
  assert.match(h, /data-effort-avant="2"/);
  assert.match(h, /<b>Triceps poulie basse<\/b>/);   // une série à la fois, sous le nom de son exercice
  assert.match(h, /Ta série 1/);
  b.evaluer(`clicMinuteur({ target: { closest: (s) => (s === "[data-effort-avant]" ? { dataset: { effortAvant: "2" } } : null) } })`);
  assert.equal(b.json(`doc.exos.find((e) => e.nom === ${q(TRI)}).series[0].e`), 2);
  assert.doesNotMatch(b.json(`corpsGrand("repos")`), /data-effort-avant/);
});

test("repos fini : « Go » d'abord, sans rien noter ; « Série faite » sur l'écran suivant (Bruce, 2026-12-27)", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); minu.fin = Date.now() - 1000`);
  assert.match(b.json(`corpsGrand("fini")`), /data-dire-r=[\s\S]*data-g="go">Go</);   // pas encore répondu : « Go » est là quand même
  b.evaluer("dite()");
  const h = b.json(`corpsGrand("fini")`);
  assert.match(h, /data-g="go">Go</);
  assert.doesNotMatch(h, /data-cocher|Série 2 faite/);
  b.evaluer(`clicGrand({ target: { closest: (s) => (s === "[data-g]" ? { dataset: { g: "go" } } : null) } })`);
  assert.equal(b.json(`doc.exos[0].series.length`), 1);
  assert.equal(b.json("minu"), null);
  assert.match(b.json(`corpsGrand(etatGrand())`), /data-cocher>J'ai fini la série 2/);
});

test("un second appui juste après un bouton du bas ne compte pas ; −15 / +15 se touchent à la suite", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  const appui = (min, t) => b.evaluer(`ecranChangeA ??= -Infinity; filtrerRebond({ stopPropagation() {}, preventDefault() {}, target: { closest: (s) => (s === ".g-actions button" ? { dataset: ${JSON.stringify(min ? { min } : {})} } : null) } }, ${t})`);
  assert.equal(appui(null, 10000), false);
  assert.equal(appui(null, 10300), true);
  assert.equal(appui(null, 10800), false);
  assert.equal(appui("-15", 12000), false);
  assert.equal(appui("-15", 12100), false);
});

test("« Go » de la ligne compacte (Liste, autre onglet) ouvre l'écran de la série", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); minu.fin = Date.now() - 1000; onglet = "musique"; dessiner();
    clicMinuteur({ target: { closest: (s) => (s === "[data-min]" ? { dataset: { min: "stop" } } : null) } })`);
  assert.deepEqual(b.json("[onglet, vue, grandVu, minu]"), ["seance", "exercice", true, null]);
});

// ----- « Une série se dit après l'avoir faite » (Bruce, 2026-12-28) -----
const toucheG = (b, sel, dataset) => b.evaluer(`clicGrand({ target: { closest: (s) => (s.split(", ").includes(${q(sel)}) ? { dataset: ${JSON.stringify(dataset)} } : null) } })`);

test("avant la série : la charge se règle, les répétitions sont un objectif sans − / +", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer("dessiner()");
  const h = b.json(`corpsGrand("serie")`);
  assert.match(h, /Mets<[\s\S]*data-pm="c"[\s\S]*Vise<\/small><b>6<\/b>/);
  assert.doesNotMatch(h, /data-pm="r"|data-effort/);
});
test("après la série : répétitions et charge corrigées sur la série faite, puis la réserve ; jamais sur la suivante", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); dessiner()`);
  let h = b.json(`corpsGrand("repos")`);
  assert.match(h, /Ta série 1/);
  assert.match(h, /data-dire-r="6" class="choisi"/);
  assert.doesNotMatch(h, /data-pm=|Ensuite/);              // rien sur la série suivante
  toucheG(b, "[data-dire-r]", { direR: "4" });
  toucheG(b, "[data-dire-c]", { direC: "-1" });
  assert.deepEqual(b.json("doc.exos[0].series.map((x) => [x.c, x.r])"), [[40, 4]]);
  assert.equal(b.json(`lignesDe(${q(DC)}).L[1].r`), 6);     // l'objectif de la suivante ne bouge pas
  assert.equal(b.json("aDire()"), "effort");                // on reste là tant que la réserve n'est pas donnée
  b.evaluer(`clicMinuteur({ target: { closest: (s) => (s === "[data-effort]" ? { dataset: { effort: "1" } } : null) } })`);
  assert.equal(b.json("aDire()"), null);
  h = b.json(`corpsGrand("repos")`);
  assert.match(h, /Série 1 notée<\/small><b>40 kg × 4, 1 en réserve/);
  assert.match(h, /Ensuite, série 2 : <b>40 kg × 6/);
  // « Corriger » y revient, et la réponse ramène au repos.
  toucheG(b, "[data-corriger]", { corriger: "effort" });
  assert.equal(b.json("aDire()"), "effort");
  b.evaluer(`clicMinuteur({ target: { closest: (s) => (s === "[data-effort]" ? { dataset: { effort: "1" } } : null) } })`);
  assert.equal(b.json("aDire()"), null);
});
test("la consigne se lit sans connaître la notation ; les chiffres sont dans Mets et Vise", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  const dit = (sens, c, haut, n = 4) => b.json(`consigne(${JSON.stringify({ sens, c, texte: "texte" })}, { series: Array(${n}).fill([${haut}, 6]) }, { series: 4, reps: 6 })`);
  assert.equal(dit("monte", 32.5, 30), "32,5 kg au lieu de 30 : tu as réussi la dernière fois");
  assert.equal(dit("baisse", 20, 22), "20 kg au lieu de 22 : c'était trop lourd la dernière fois");
  assert.equal(dit("garde", 22, 22), "même charge que la dernière fois");
  assert.match(dit("garde", 22, 22, 2), /en faisant les 4 séries/);
  assert.equal(dit("pdc", 0, 0), "texte");
  assert.doesNotMatch(b.json(`corpsGrand("serie")`), /\d×\d+-\d|un cran|tenu/);
});
test("douze répétitions proposées, celles faites toujours dedans", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  // Depuis le 2027-01-01, « moins » et « plus » prennent la place des deux bouts.
  assert.deepEqual(b.json("choixReps(5, 5)"), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(b.json("[choixReps(12, 12)[0], choixReps(12, 12).at(-1)]"), [5, 14]);
  for (const r of [1, 3, 8, 20, 40]) assert.ok(b.json(`choixReps(${r}, 12)`).includes(r), String(r));
});
test("réserve donnée à la montre : le téléphone ne la redemande pas ; superset : une série à la fois, dans l'ordre", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); noterReserve(${q(DC)}, 0, 2, { signaler: false })`);
  assert.equal(b.json("aDire()"), null);
  const c = await chargerCarnet({ stockage: avecCtx({ "carnet:cle": "cle-essai", ...vueExo }) });
  c.evaluer(`ouvert = ${q(TRI)}; dessiner(); validerSerie(${q(TRI)}); validerSerie("Élévations latérales"); dessiner()`);
  assert.equal(c.json("aDire()"), "effortAvant");
  c.evaluer("dite()");
  assert.equal(c.json("aDire()"), "effort");
  c.evaluer("dite()");
  assert.equal(c.json("aDire()"), null);
});

test("posture sans schéma : le dosage de la fiche fait le schéma (2 × 15), et le bilan ne parle pas de lest", async () => {
  const ROT = "Rotation externe coudes au corps";
  const ctx = { ...ctxPush, programme: { push: [ROT] }, exercices: [{ nom: ROT, seance: "posture", groupe: "épaules arrière", schema: null }] };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx, ...vueExo } });
  assert.deepEqual(b.json(`lignesDe(${q(ROT)}).L.map((l) => l.r)`), [15, 15]);
  b.evaluer(`validerSerie(${q(ROT)}); passerRepos(); validerSerie(${q(ROT)})`);
  assert.doesNotMatch(b.json(`bilan(seanceDuJour(), "")`), /lest|prochaine fois/);
});

// Relecture indépendante de la séance jouée (2026-12-02).
test("bilan : sans charge, dépasser la cible reste un progrès (pas de plafond au schéma)", async () => {
  const hier = { doc: { jour: "2026-11-05", type: "push", note: "", exos: [{ nom: DC, series: [0, 0, 0, 0].map(() => ({ c: 0, r: 6 })) }] }, sale: false };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": { ...ctxPush, historique: {} }, "carnet:seance:2026-11-05": hier,
    ...enCours([0, 0, 0, 0].map(() => ({ c: 0, r: 8, t: "16:00:00" }))) } });
  assert.match(b.json(`bilan(seanceDuJour(), "")`), /mieux que le 05\/11/);
});

test("échauffements d'office : retirer celui touché garde les valeurs des autres ; pas dans une paire de superset ; pas de retour après un changement de type", async () => {
  const hier = { doc: { jour: "2026-11-05", type: "push", note: "", exos: [
    { nom: DC, ech: [{ c: 20, r: 12 }, { c: 35, r: 3 }], series: [{ c: 42.5, r: 6 }] }, { nom: "Élévations latérales", ech: [{ c: 4, r: 10 }], series: [{ c: 8, r: 9 }] }] }, sale: false };
  const b = await chargerCarnet({ stockage: avecCle({ ...vueExo, "carnet:seance:2026-11-05": hier }) });
  const W = (n) => b.json(`lignesDe(${q(n)}).W.map((w) => [w.c, w.r])`);
  assert.deepEqual(W(DC), [[20, 12], [35, 3]]);
  b.evaluer(`feuilleOuverte = { quoi: "serie", nom: ${q(DC)}, k: 0, ech: true }; clicFeuille({ hasAttribute: (a) => a === "data-f-retirer-prevue", dataset: {} }, ${q(DC)})`);
  assert.deepEqual(W(DC), [[35, 3]]);
  b.evaluer(`feuilleOuverte = { quoi: "serie", nom: ${q(DC)}, k: 0, ech: true }; clicFeuille({ hasAttribute: (a) => a === "data-f-retirer-prevue", dataset: {} }, ${q(DC)})`);
  b.evaluer(`changerType("pull"); changerType("push")`);
  assert.deepEqual(W(DC), []);   // retiré aujourd'hui : il ne revient pas
  assert.deepEqual(W("Élévations latérales"), [[4, 10]]);
  b.evaluer(`basculerSuperset(${q(TRI)}, { signaler: false })`);
  assert.deepEqual(W("Élévations latérales"), []);   // paire active : l'enchaînement d'abord
});

test("ouverte sur la Liste par défaut, la vue passe à l'exercice dès qu'une série est notée (par la montre aussi)", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer("dessiner()");
  assert.equal(b.json("vue"), "liste");
  b.evaluer(`validerSerie(${q(DC)}); dessiner()`);
  assert.equal(b.json("[vue, grandVu]").join(), "exercice,true");
  // la Liste choisie ensuite reste la Liste
  b.evaluer(`allerListe(); validerSerie(${q(DC)}); dessiner()`);
  assert.equal(b.json("vue"), "liste");
});

test("une série retirée pendant le repos : la question de réserve suit sa série", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); passerRepos(); validerSerie(${q(DC)})`);
  assert.equal(b.json("minu.effort.i"), 1);
  b.evaluer(`retirerSerie(${q(DC)}, 0)`);
  assert.equal(b.json("minu.effort.i"), 0);
  b.evaluer(`retirerSerie(${q(DC)}, 0)`);
  assert.equal(b.json("minu.effort"), undefined);
});

// Seconde relecture indépendante de la séance jouée (2026-12-02).
test("règle : charge montée en cours d'exercice ou séance écourtée, pas de baisse ; charge allégée, baisse", async () => {
  const ctx = { ...ctxPush, progres: { [DC]: [["2026-11-01", 50, 0, [[47.5, 6], [50, 6], [52.5, 5]]]] } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx } });
  const sens = (series, rir) => b.json(`cible({ jour: "2026-11-08", series: ${q(series)}, rir: ${q(rir)} }, ${q(DC)}).sens`);
  assert.equal(sens([[50, 6], [52.5, 5], [52.5, 5], [52.5, 5]], [4, 1, 1, 1]), "garde");   // autorégulation à la hausse
  assert.equal(sens([[52.5, 5], [52.5, 5], [52.5, 5]], [1, 1, 1]), "garde");               // séance écourtée
  assert.equal(sens([[52.5, 5], [50, 6], [50, 6], [50, 6]], [0, 1, 1, 1]), "baisse");      // allégée en cours d'exercice
});

test("bilan : au plafond des haltères, les répétitions au-delà du schéma départagent", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  assert.equal(b.json("tendance([[28,10],[28,10],[28,10]], [[28,8],[28,8],[28,8]], 3, 8)"), 1);
  assert.equal(b.json("tendance([[28,8],[28,8],[28,8]], [[28,10],[28,10],[28,10]], 3, 8)"), -1);
  assert.equal(b.json("tendance([[22,6],[22,6],[22,6],[22,6]], [[22,6],[22,8],[22,6],[22,5]], 4, 6)"), 1);   // le schéma tenu d'abord
});

test("« Annuler » après un retrait : la question de réserve revient sur sa série", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); for (let i = 0; i < 2; i++) { validerSerie(${q(DC)}); noterReserve(${q(DC)}, i, 2); passerRepos(); } validerSerie(${q(DC)})`);
  assert.equal(b.json("minu.effort.i"), 2);
  b.evaluer(`retirerSerie(${q(DC)}, 0)`);
  assert.equal(b.json("minu.effort.i"), 1);
  b.evaluer(`noterReserve(${q(DC)}, 0, 2); annulerRetrait()`);   // (la série 2, devenue rang 0, a sa réserve)
  assert.equal(b.json("minu.effort.i"), 2);
  assert.equal(b.json("doc.exos[0].series.length"), 3);
  assert.equal(b.json("annulation"), null);
});

// Troisième relecture indépendante (2026-12-02).
test("règle : les séries du schéma tenues à la charge haute, une série légère de plus à la fin ne fait pas baisser", async () => {
  const ctx = { ...ctxPush, progres: { [DC]: [["2026-11-01", 42.5, 0, [[40, 6], [42.5, 5]]]] } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx } });
  const ci = b.json(`cible({ jour: "2026-11-08", series: [[42.5, 5], [42.5, 5], [42.5, 5], [42.5, 5], [35, 10]], rir: [1, 1, 1, 1, null] }, ${q(DC)})`);
  assert.deepEqual([ci.sens, ci.c, ci.rs], ["garde", 42.5, [6, 5, 5, 5]]);
});

test("le cran ne dépend pas des séries du jour : une charge inédite notée ne change pas la consigne en cours d'exercice", async () => {
  const ELE = "Élévations latérales";
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  const avant = b.json(`[pasDe(${q(ELE)}), lignesDe(${q(ELE)}).ci.texte]`);
  b.evaluer(`dessiner(); ouvert = ${q(ELE)}; regler(${q(ELE)}, 0, false, "c", 9); validerSerie(${q(ELE)})`);
  assert.deepEqual(b.json(`[pasDe(${q(ELE)}), lignesDe(${q(ELE)}).ci.texte]`), avant);
});

test("« Annuler » après une nouvelle série : la question suit la nouvelle série ; un exercice de superset recréé garde sa marque", async () => {
  const b = await chargerCarnet({ stockage: avecCle(vueExo) });
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); noterReserve(${q(DC)}, 0, 2); passerRepos(); validerSerie(${q(DC)}); noterReserve(${q(DC)}, 1, 1); passerRepos()`);
  b.evaluer(`retirerSerie(${q(DC)}, 1); validerSerie(${q(DC)})`);   // nouvelle série au rang 1, sa question en cours
  assert.equal(b.json("minu.effort.i"), 1);
  b.evaluer("annulerRetrait()");
  assert.equal(b.json("minu.effort.i"), 2);
  assert.deepEqual(b.json("doc.exos[0].series.map((x) => x.e ?? null)"), [2, 1, null]);
  const c = await chargerCarnet({ stockage: avecCtxSansSs({ "carnet:cle": "cle-essai", ...vueExo, "carnet:ss-on:2026-11-09": ["Triceps poulie basse + Élévations latérales"] }) });
  c.evaluer(`dessiner(); ouvert = ${q(TRI)}; validerSerie(${q(TRI)}); validerSerie("Élévations latérales"); retirerSerie(${q(TRI)}, 0); annulerRetrait()`);
  assert.equal(c.json(`doc.exos.find((e) => e.nom === ${q(TRI)}).ss`), "Triceps poulie basse + Élévations latérales");
});

test("bilan : une tenue sans schéma à elle n'est pas plafonnée au 4×8 du programme", async () => {
  const ET = "Étirement libre";
  const ctx = { ...ctxPush, programme: { push: [ET] }, exercices: [{ nom: ET, seance: "posture", groupe: "mobilité", schema: null }] };
  const hier = { doc: { jour: "2026-11-05", type: "posture", note: "", exos: [{ nom: ET, series: [{ c: 0, r: 45, u: "s" }, { c: 0, r: 45, u: "s" }] }] }, sale: false };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx, "carnet:seance:2026-11-05": hier,
    "carnet:seance:2026-11-09": { doc: { jour: JOUR, type: "push", note: "", fin: 1, exos: [{ nom: ET, series: [20, 20, 20].map((r) => ({ c: 0, r, u: "s" })) }] }, sale: false } } });
  assert.match(b.json(`bilan(seanceDuJour(), "")`), /moins que le 05\/11/);
});

// Quatrième relecture indépendante (2026-12-02).
test("le cran ignore aussi la séance du jour que le PC connaît déjà ; le bilan du jour, lui, la compte", async () => {
  const ELE = "Élévations latérales";
  const ctx = { ...ctxPush, historique: { ...ctxPush.historique, [ELE]: { jour: JOUR, series: [[9, 9]] } }, progres: { [ELE]: [["2026-11-05", 8, 0, [[8, 9]]], [JOUR, 9, 0, [[9, 9]]]] } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx } });
  assert.equal(b.json(`pasDe(${q(ELE)})`), 2.5);        // 8 seul avant aujourd'hui : cran par défaut
  assert.equal(b.json(`pasDe(${q(ELE)}, true)`), 1);    // avec le jour : 8 puis 9
});

test("la prescription du PC ne vaut que pour les séries qu'il a jugées ; passé en cours de séance, la dernière fois vient de ses courbes", async () => {
  const partielle = { jour: JOUR, series: [[42.5, 6], [42.5, 6]], prescription: { sens: "garde", c: 42.5, rs: [6, 6, 6, 6] }, cible: "reste à 42,5 : vise 4 séries (2 la dernière fois)" };
  const ctx = { ...ctxPush, historique: { ...ctxPush.historique, [DC]: partielle }, progres: { [DC]: [["2026-11-05", 42.5, 0, [[42.5, 6], [42.5, 6], [42.5, 5], [42.5, 5]]]] } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx } });
  const ci = b.json(`cible({ jour: ${q(JOUR)}, series: [[42.5, 6], [42.5, 6], [42.5, 6], [42.5, 6]], rir: [1, 1, 1, 1] }, ${q(DC)})`);
  assert.equal(ci.sens, "monte");
  assert.equal(b.json(`derniereFois(${q(DC)}).jour`), "2026-11-05");
});

// Relecture de la version publiée v60 (2026-12-02) : correctif v61.
test("mémoire pleine : la séance en mémoire partie, la copie ancienne ne reste pas « à envoyer » (elle écrasait la base au rechargement)", async () => {
  const b = await chargerCarnet({ stockage: avecCle() });
  b.evaluer(`validerSerie(${q(DC)})`);   // série 1 : écrite, à envoyer
  b.evaluer(`{ const vrai = localStorage.setItem.bind(localStorage), k0 = "carnet:seance:${JOUR}";
    localStorage.setItem = (k, v) => { if (k === k0) throw new Error("QuotaExceededError"); vrai(k, v); }; }`);
  b.evaluer(`validerSerie(${q(DC)}); validerSerie(${q(DC)})`);   // séries 2 et 3 : en mémoire seulement
  b.appels.length = 0;
  await b.evaluer("synchroniser()");
  assert.deepEqual(b.appels.filter((a) => a.fonction === "carnet_ecrire").map((a) => a.corps.p_doc.exos[0].series.length), [3]);
  const copie = b.stockage()[`carnet:seance:${JOUR}`];
  assert.ok(!copie || (copie.sale === false && copie.doc.exos[0].series.length === 3), "aucune copie ancienne « à envoyer »");
  // la place revenue : la séance est écrite à jour, et l'état redevient normal
  b.evaluer(`delete localStorage.setItem; majEnvoyee = null`);
  await b.evaluer("synchroniser()");
  assert.equal(b.json("memoirePleine"), false);
  assert.equal(b.stockage()[`carnet:seance:${JOUR}`].doc.exos[0].series.length, 3);
});

test("le PC passé pendant la séance : la consigne garde la prescription d'avant (décharge), la dernière fois reste la sienne", async () => {
  const avant = { jour: "2026-11-05", series: [[42.5, 6], [42.5, 6], [42.5, 5], [42.5, 5]], stagne: true, decharge: 38.5 };
  const ctxMatin = { ...ctxPush, historique: { ...ctxPush.historique, [DC]: avant } };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctxMatin } });
  assert.equal(b.json(`lignesDe(${q(DC)}).ci.sens`), "decharge");
  // le PC repasse : son historique est maintenant la séance du jour, partielle
  b.evaluer(`ctx = { ...ctx, historique: { ...ctx.historique, [${q(DC)}]: { jour: ${q(JOUR)}, series: [[38.5, 6]] } } }; garderHistAvant()`);
  assert.equal(b.json(`derniereFois(${q(DC)}).jour`), "2026-11-05");
  assert.equal(b.json(`lignesDe(${q(DC)}).ci.sens`), "decharge");
  // et après un rechargement dans la journée (carnet:hist-avant)
  const c = await chargerCarnet({ stockage: { ...b.stockage(), "carnet:ctx": b.json("ctx") } });
  assert.equal(c.json(`lignesDe(${q(DC)}).ci.sens`), "decharge");
});

test("la cible tirée de la séance du jour compte ses charges pour le cran (bilan et lendemain d'accord)", async () => {
  const ctx = { ...ctxPush, historique: {} };
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai", "carnet:ctx": ctx,
    ...enCours([[12, 6], [13, 6], [13, 6], [13, 6]].map(([c, r]) => ({ c, r, e: 4, t: "16:00:00" }))) } });
  const ci = b.json(`cible({ jour: ${q(JOUR)}, series: [[12, 6], [13, 6], [13, 6], [13, 6]], rir: [4, 4, 4, 4] }, ${q(DC)})`);
  assert.equal(ci.sens, "monte");
  assert.equal(ci.c, 14);   // cran de 1 kg (12 puis 13), pas le 2,5 par défaut
});
