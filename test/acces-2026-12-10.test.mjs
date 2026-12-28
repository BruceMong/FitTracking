// Audit du 2026-12-10 (« je ne peux pas réaccéder à l'exercice pendant ce temps de repos ») : une carte touchée dans la
// Liste ouvre toujours son exercice, quel que soit l'état de la séance, et rien de ce qu'on y fait ne se perd.
// Le cas d'origine (repos de transition) est dans vue.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, avecCtx, avecCtxSansSs } from "./fixtures.mjs";

const q = JSON.stringify, cle = { "carnet:cle": "cle-essai" };
const clicG = (b, g) => b.evaluer(`clicGrand({ target: { closest: (s) => s === "[data-g]" ? { dataset: { g: ${q(g)} } } : null } })`);
const ecran = (b) => b.json("corpsGrand(etatGrand())");
const faites = (html) => (html.match(/class="fait" data-pastille=/g) || []).length;
const toucher = (b, nom) => b.evaluer(`allerListe(); dessiner(); ouvrirCarte(${q(nom)}); dessiner()`);
const seul = async (debut) => { const b = await chargerCarnet({ stockage: avecCtxSansSs(cle) }); b.evaluer(`dessiner(); ${debut}; dessiner()`); return b; };
const paire = async (debut) => { const b = await chargerCarnet({ stockage: avecCtx(cle) }); b.evaluer(`dessiner(); ${debut}; dessiner()`); return b; };
const finir = (nom, n) => `for (let i = 0; i < ${n}; i++) { if (i) passerRepos(); validerSerie(${q(nom)}); }`;

// ----- pendant un repos, la réserve pas encore donnée -----

test("repos, réserve attendue : la carte d'un autre exercice l'ouvre ; « Retour au repos » ramène à la question", async () => {
  const b = await seul(`validerSerie(${q(DC)})`);
  toucher(b, TRI);
  assert.equal(b.json("exoDuTitre()"), TRI);
  assert.equal(b.json("exoGrand()"), TRI);                    // et il vient ensuite, comme avant (2026-12-07)
  const html = ecran(b);
  assert.match(html, /data-g="repos"/);
  assert.match(html, /data-g="go"[^>]*>Commencer/);
  clicG(b, "repos");
  assert.equal(b.json("aDire()"), "effort");        // la réserve du développé est toujours demandée
  assert.equal(b.json("exoDuTitre()"), DC);
});
test("repos, réserve attendue : « Commencer » arrête le repos et mène à la série de l'exercice touché", async () => {
  const b = await seul(`validerSerie(${q(DC)})`);
  toucher(b, ELE); clicG(b, "go");
  assert.equal(b.json("minu"), null);
  assert.equal(b.json("exoAffiche()"), ELE);
  assert.match(ecran(b), /J'ai fini la série 1/);
});
test("repos, réserve donnée : la carte d'un exercice à faire mène à l'écran du repos qui l'annonce, pas à un écran de plus", async () => {
  const b = await seul(`validerSerie(${q(DC)}); noterReserve(${q(DC)}, 0, 2)`);
  toucher(b, TRI);
  assert.equal(b.json("consultation()"), null);
  assert.equal(b.json("exoDuTitre()"), TRI);
});

// ----- enchaînement d'un superset -----

test("superset : chaque carte s'ouvre pendant l'enchaînement, et « Retour au superset » y ramène", async () => {
  const b = await paire(`ouvert = ${q(TRI)}; validerSerie(${q(TRI)})`);
  assert.equal(b.json("minu.mode"), "superset");
  for (const [nom, n] of [[TRI, 1], [DC, 0]]) {
    toucher(b, nom);
    assert.equal(b.json("exoDuTitre()"), nom);
    assert.equal(faites(ecran(b)), n);
    assert.match(ecran(b), /data-g="repos"[^>]*>Retour au superset/);
    assert.doesNotMatch(ecran(b), /data-cocher|data-g="go"/);
    assert.equal(b.json("exoGrand()"), ELE);                  // l'enchaînement ne bouge pas
    assert.equal(b.json("choixSuivant()"), null);
  }
  toucher(b, TRI); b.evaluer(`regler(${q(TRI)}, 0, false, "c", 17.5); dessiner()`);
  assert.equal(b.json("doc.exos[0].series[0].c"), 17.5);
  assert.equal(b.json("exoDuTitre()"), TRI);
  clicG(b, "repos");
  assert.equal(b.json("exoAffiche()"), ELE);
  assert.match(ecran(b), /J'ai fini la série 1/);
});
test("superset actif, partenaire arrêté pour aujourd'hui : la série lance son repos et demande sa réserve", async () => {
  const b = await paire(`arreterExercice(${q(ELE)}); ouvert = ${q(TRI)}; validerSerie(${q(TRI)})`);
  assert.equal(b.json("minu?.mode"), "repos");
  assert.equal(b.json("minu.duree"), 90);                     // le repos du triceps seul, pas celui de la paire
  assert.equal(b.json("minu.effort.nom"), TRI);
  assert.equal(b.json("exoGrand()"), TRI);
});

// ----- « + une série » et « + échauffement » -----

test("pendant un repos, « + une série » sur un exercice fini le remet à faire ensuite", async () => {
  const b = await seul(`${finir(ELE, 3)} passerRepos(); ouvrirCarte(${q(DC)}); validerSerie(${q(DC)})`);
  toucher(b, ELE);
  assert.equal(b.json("consultation()"), ELE);
  b.evaluer(`plusDeFini(${q(ELE)}); dessiner()`);
  assert.equal(b.json("exoGrand()"), ELE);
  assert.match(ecran(b), /data-g="go"[^>]*>Commencer/);
});
test("repos de transition : « + une série » passe devant l'exercice choisi pour la suite", async () => {
  const b = await seul(`${finir(DC, 4)} minu.sansReponse = true`);
  toucher(b, ELE);
  assert.equal(b.json("exoGrand()"), ELE);
  clicG(b, "plus");
  assert.equal(b.json("exoGrand()"), DC);
});
test("« + échauffement » n'est proposé que s'il reste une série à échauffer", async () => {
  const b = await seul(finir(DC, 4));
  assert.doesNotMatch(b.json(`menuExo(${q(DC)})`), /data-plus-ech/);
  assert.match(b.json(`menuExo(${q(TRI)})`), /data-plus-ech/);
});

// ----- séance terminée -----

test("séance terminée : un exercice entamé s'ouvre pour être corrigé, sans bouton mort", async () => {
  const b = await seul(`validerSerie(${q(DC)}); terminerSeance()`);
  toucher(b, DC);
  assert.equal(b.json("grandVu"), true);
  assert.equal(b.json("exoDuTitre()"), DC);
  const html = ecran(b);
  assert.equal(faites(html), 1);
  assert.match(html, /data-g="liste"[^>]*>Voir la séance/);
  assert.match(html, /data-reprendre/);
  assert.doesNotMatch(html, /data-cocher|data-g="(suiv|prec|une-de-plus)"/);
  assert.doesNotMatch(b.json(`menuExo(${q(DC)})`), /data-plus-serie|data-plus-ech|data-remplacer/);
  b.evaluer(`regler(${q(DC)}, 0, false, "c", 40); dessiner()`);
  assert.equal(b.json("doc.exos[0].series[0].c"), 40);
  assert.ok(b.json("doc.fin"));                               // toujours terminée
  b.evaluer("reprendreSeance(); dessiner()");
  assert.equal(b.json("exoAffiche()"), DC);
  assert.match(ecran(b), /J'ai fini la série 2/);
});
test("séance terminée : un exercice sans rien de fait garde son message", async () => {
  const b = await seul(`validerSerie(${q(DC)}); terminerSeance()`);
  assert.equal(b.json(`ouvrirCarte(${q(TRI)})`), false);
});
test("un exercice ajouté après « Fin de séance » rouvre la séance et s'affiche", async () => {
  const b = await seul(`validerSerie(${q(DC)}); terminerSeance(); allerListe()`);
  b.evaluer(`ajouterExercice("Dips"); dessiner()`);
  assert.equal(b.json("!!doc.fin"), false);
  assert.equal(b.json("grandVu"), true);
  assert.equal(b.json("exoAffiche()"), "Dips");
});

// ----- rechargement -----

test("appli rechargée entre deux séries : on reste sur l'exercice en cours, pas sur le premier du programme", async () => {
  const a = await seul(`ouvrirCarte(${q(ELE)}); validerSerie(${q(ELE)}); passerRepos()`);
  const b = await chargerCarnet({ stockage: a.stockage() });
  b.evaluer("dessiner()");
  assert.equal(b.json("exoAffiche()"), ELE);
});
test("appli rechargée après « Passer » de la ligne de repos (sans redessin) : l'exercice proposé est gardé aussi", async () => {
  const a = await seul(`ouvrirCarte(${q(ELE)}); dessiner(); ouvrirCarte(${q(TRI)}); validerSerie(${q(TRI)})`);
  a.evaluer("passerRepos()");
  const b = await chargerCarnet({ stockage: a.stockage() });
  assert.equal(b.json("exoGrand()"), TRI);
});
test("l'exercice en cours d'un autre jour est oublié", async () => {
  const b = await chargerCarnet({ stockage: avecCtxSansSs({ ...cle, "carnet:ouvert": { nom: ELE, jour: "2026-11-08" } }) });
  assert.equal(b.json("exoGrand()"), DC);
});

// ----- remplacer un exercice -----

const liste = (b) => b.json("exosAffiches(doc)");
test("remplacer deux fois de suite : seul le dernier remplaçant reste, à la même place", async () => {
  const b = await seul(`ajouterExercice("Pompes", ${q(DC)}); ajouterExercice("Dips", "Pompes")`);
  assert.deepEqual(liste(b), ["Dips", TRI, ELE]);
});
test("remettre l'exercice d'origine : le remplaçant s'en va", async () => {
  const b = await seul(`ajouterExercice("Pompes", ${q(DC)}); ajouterExercice(${q(DC)}, "Pompes")`);
  assert.deepEqual(liste(b), [DC, TRI, ELE]);
  assert.equal(b.json("exoAffiche()"), DC);
});
test("remplacer un exercice entamé : ses séries faites restent, les autres ne reviennent pas", async () => {
  const b = await seul(`validerSerie(${q(DC)}); passerRepos(); ajouterExercice("Pompes", ${q(DC)})`);
  assert.deepEqual(liste(b), [DC, TRI, ELE, "Pompes"]);
  assert.equal(b.json(`resteSeries(${q(DC)})`), false);
  assert.equal(b.json(`seriesNotees(${q(DC)})`), 1);
  // repris : il a de nouveau ses séries
  b.evaluer(`ajouterExercice(${q(DC)}, "Pompes"); dessiner()`);
  assert.deepEqual(liste(b), [DC, TRI, ELE]);
  assert.equal(b.json(`resteSeries(${q(DC)})`), true);
});
test("remplacer un exercice seulement échauffé : il ne revient pas dans ce qui reste à faire", async () => {
  const b = await seul(`lignesDe(${q(DC)}).st.ech = 1; cocherEchauffement(${q(DC)}); passerRepos(); ajouterExercice("Pompes", ${q(DC)})`);
  assert.equal(b.json(`resteSeries(${q(DC)})`), false);
  assert.equal(b.json("exoAffiche()"), "Pompes");
});

// ----- le partenaire qu'on allait enchaîner s'en va -----

for (const [quoi, geste] of [["arrêté", `arreterExercice(${q(ELE)})`], ["remplacé", `ajouterExercice("Oiseau poulie", ${q(ELE)})`]])
  test(`superset, partenaire ${quoi} pendant l'enchaînement : repos normal, et la réserve reste demandée`, async () => {
    const b = await paire(`ouvert = ${q(TRI)}; validerSerie(${q(TRI)})`);
    b.evaluer(`${geste}; dessiner()`);
    assert.equal(b.json("minu?.mode"), "repos");
    assert.equal(b.json("minu.nom"), TRI);
    assert.equal(b.json("minu.effort.nom"), TRI);
  });

// ----- dernier exercice -----

test("écran de fin : un autre exercice fini s'ouvre, et le menu ⋯ porte sur lui", async () => {
  const b = await seul(`for (const [n, k] of [[${q(TRI)}, 3], [${q(ELE)}, 3], [${q(DC)}, 4]]) for (let i = 0; i < k; i++) { passerRepos(); validerSerie(n); }`);
  assert.equal(b.json("minu.mode"), "fin");
  toucher(b, TRI);
  assert.equal(b.json("exoDuTitre()"), TRI);
  b.evaluer(`plusDeFini(${q(TRI)}); dessiner()`);
  clicG(b, "go");
  assert.equal(b.json("exoAffiche()"), TRI);
  assert.match(ecran(b), /J'ai fini la série 4/);
});
test("dernière série faite : un échauffement resté prévu ne bloque pas la fin de l'exercice", async () => {
  const b = await seul(`${finir(DC, 3)} passerRepos(); lignesDe(${q(DC)}).st.ech = 1; validerSerie(${q(DC)})`);
  assert.equal(b.json(`lignesDe(${q(DC)}).W.filter((w) => !w.fait).length`), 0);
});
