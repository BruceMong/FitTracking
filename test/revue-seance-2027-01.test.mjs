// Revue du 2026-12-31, lot séance : type refusé après des séries, répétitions toutes à portée, échauffement sans charge,
// unité de chaque série, valeur illisible ; séance courte, exercice fait après un autre du même muscle, chrono en grand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { DC, TRI, ELE, ctxPush, avecCtxSansSs, enCours } from "./fixtures.mjs";

const q = JSON.stringify;
const INC = "Développé incliné haltères", ECA = "Écarté machine", MIL = "Développé militaire", ETI = "Étirement en prière";
const vueExo = { "carnet:vue": { vue: "exercice", jour: "2026-11-09" } };
const ctxLong = {
  ...ctxPush, supersets: {},
  programme: { push: [DC, MIL, INC, ECA, ELE, TRI], legs: ["Presse", "Leg curl", "Leg extension", "Adducteurs"], posture: [ETI] },
  exercices: [...ctxPush.exercices,
    { nom: MIL, seance: "push", groupe: "épaules", schema: { series: 4, reps: 6 } },
    { nom: INC, seance: "push", groupe: "pecs", schema: { series: 4, reps: 6 } },
    { nom: ECA, seance: "push", groupe: "pecs", schema: { series: 3, reps: 12 } },
    { nom: "Presse", seance: "legs", groupe: "quadriceps", schema: { series: 4, reps: 6 } },
    ...["Leg curl", "Leg extension", "Adducteurs"].map((nom) => ({ nom, seance: "legs", groupe: nom, schema: { series: 3, reps: 12 } })),
    { nom: ETI, seance: "posture", groupe: "mobilité" }],
};
const carnet = (plus = {}, ctx = ctxLong) => chargerCarnet({ stockage: { "carnet:ctx": ctx, "carnet:cle": "cle-essai", ...vueExo, ...plus } });
const prevues = (b) => b.json(`Object.fromEntries(exosAffiches(seanceDuJour()).map((n) => [n, lignesDe(n).L.length]))`);
const liste = (b) => { b.evaluer("allerListe(); dessiner()"); return b.evaluer(`$("#app").innerHTML`); };
const serie = (c, r, t = "16:00:00", plus = {}) => ({ c, r, t, ...plus });

test("type : « posture » ou « autre » après des séries est refusé et dit, les réglages du jour restent", async () => {
  const b = await carnet(enCours([serie(42.5, 6)]));
  b.evaluer(`arreterExercice(${q(MIL)}); regler(${q(INC)}, 0, false, "c", 17.5)`);
  const avant = b.json("saisie");
  for (const t of ["posture", "autre"]) {
    assert.equal(b.json(`changerType(${q(t)}, 1000)`), false);
    assert.equal(b.json(`changerType(${q(t)}, 2000)`), false);
  }
  assert.equal(b.json("seanceDuJour().type"), "push");
  assert.deepEqual(b.json("saisie"), avant);
  assert.match(b.evaluer(`$("#toast").innerHTML`), /Push.*[Aa]jout/);
});
test("type : toucher celui du jour n'efface rien ; une vraie autre séance passe toujours, au second toucher", async () => {
  const b = await carnet(enCours([serie(42.5, 6)]));
  b.evaluer(`arreterExercice(${q(MIL)})`);
  b.json(`changerType("push", 1000)`);
  assert.equal(b.json(`saisie[${q(MIL)}].stop`), true);
  assert.equal(b.json(`changerType("legs", 2000)`), false);
  assert.equal(b.json(`changerType("legs", 3000)`), true);
  const c = await carnet();
  assert.equal(c.json(`changerType("posture", 1000)`), true);   // rien de noté : libre
});

test("« Ta série N » : toutes les répétitions se disent, par « moins » et « plus »", async () => {
  const b = await carnet();
  const nums = () => [...b.json("corpsGrand(etatGrand())").matchAll(/data-dire-r="(\d+)"/g)].map((m) => +m[1]);
  const page = (n) => b.evaluer(`clicGrand({ target: { closest: (s) => s.includes("data-dire-page") ? { dataset: { direPage: "${n}" } } : null } })`);
  b.evaluer(`ouvert = ${q(TRI)}; dessiner(); validerSerie(${q(TRI)}); dessiner()`);
  assert.ok(nums().includes(12) && !nums().includes(3), String(nums()));
  page(-1);
  assert.ok(nums().includes(1) && nums().includes(5), String(nums()));
  assert.doesNotMatch(b.json("corpsGrand(etatGrand())"), /data-dire-page="-1"/);
  page(1);
  assert.ok(nums().includes(20), String(nums()));
  // Toujours douze cases, et la valeur notée dans la première page.
  for (const [r, v] of [[1, 6], [6, 6], [13, 6], [3, 12], [12, 12], [17, 12], [40, 12]]) {
    const f = b.json(`choixReps(${r}, ${v})`);
    assert.ok(f.includes(r), `${r} sur ${v}`);
    assert.equal(f.length, f[0] > 1 ? 10 : 11);
  }
});

test("échauffement : pas proposé tant que la charge est « ? », ni ajouté par la montre", async () => {
  const b = await carnet();
  assert.doesNotMatch(b.json(`menuExo(${q(ECA)})`), /data-plus-ech/);
  b.evaluer(`regler(${q(ECA)}, 0, false, "c", 30)`);
  assert.match(b.json(`menuExo(${q(ECA)})`), /data-plus-ech/);
  assert.equal(b.json(`plusEchauffement(${q(INC)})`), false);
  assert.equal(b.json(`plusEchauffement(${q(ECA)})`), true);
  assert.equal(b.json(`lignesDe(${q(ECA)}).W.length`), 1);
});

test("compter autrement après des séries : chaque série faite garde son unité", async () => {
  const b = await carnet({ "carnet:seance:2026-11-09": { doc: { jour: "2026-11-09", type: "posture", exos: [{ nom: ETI, series: [serie(0, 30, "16:00:00", { u: "s" })] }], note: "" }, sale: false }, [`carnet:mesure:${ETI}`]: "reps" });
  assert.match(b.json(`pastillesGrand(${q(ETI)})`), />30 s</);
  assert.match(b.json(`feuilleSerie(${q(ETI)}, 0, false)`), /Durée/);
  const c = await carnet({ "carnet:seance:2026-11-09": { doc: { jour: "2026-11-09", type: "posture", exos: [{ nom: ETI, series: [serie(0, 10)] }], note: "" }, sale: false }, [`carnet:mesure:${ETI}`]: "duree" });
  assert.match(c.json(`pastillesGrand(${q(ETI)})`), />10 rép\.</);
});

test("valeur illisible : le champ reprend la valeur d'avant, et c'est dit", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.champ = { dataset: { champ: "r" }, value: "", defaultValue: "6", closest: () => ({ dataset: { nom: ${q(DC)}, ligne: "0" } }), blur() {} }; champTape(champ)`);
  assert.equal(b.evaluer("champ.value"), "6");
  b.evaluer(`champ.dataset.champ = "c"; champ.value = ","; champ.defaultValue = "42,5"; champTape(champ)`);
  assert.equal(b.evaluer("champ.value"), "42,5");
  b.evaluer(`champ.value = "45"; champTape(champ)`);
  assert.equal(b.json(`lignesDe(${q(DC)}).L[0].c`), 45);
});

test("séance courte : les gros exercices restent, allégés ; le reste tombe ; réversible et gardé", async () => {
  const b = await carnet();
  const entiere = prevues(b);
  assert.match(liste(b), /data-court[^>]*>Peu de temps/);
  b.clic({}, ["data-court"]);
  assert.deepEqual(prevues(b), { [DC]: 3, [MIL]: 3, [INC]: 3, [ECA]: 0, [ELE]: 0, [TRI]: 0 });
  assert.match(liste(b), /Séance courte[\s\S]*pas aujourd'hui/);
  assert.doesNotMatch(liste(b), /Masquer les terminés|>pdc</);   // écartés, pas terminés
  const noms = [...new Set(b.json("planMontre().etapes.map((e) => e.nom)"))];
  assert.deepEqual(noms, [DC, MIL, INC]);
  // Rechargé : toujours courte.
  const c = await carnet({ "carnet:court:2026-11-09": b.json(`lire("carnet:court:" + jour)`) });
  assert.equal(prevues(c)[ECA], 0);
  b.clic({}, ["data-court"]);
  assert.deepEqual(prevues(b), entiere);
  assert.equal(b.json(`lire("carnet:court:" + jour)`), null);
});
test("séance courte, jambes : un seul gros exercice, les autres à deux séries tant que le temps le permet", async () => {
  const b = await carnet();
  b.evaluer(`changerType("legs"); basculerCourt()`);
  assert.deepEqual(prevues(b), { Presse: 3, "Leg curl": 2, "Leg extension": 2, Adducteurs: 2 });
  b.evaluer(`changerType("push")`);   // refait pour l'autre séance
  assert.equal(prevues(b)[DC], 3);
});
test("séance courte en cours de route : rien de fait n'est touché, et il reste toujours un exercice", async () => {
  const b = await carnet(enCours([6, 6, 6, 6].map((r, i) => serie(42.5, r, `16:0${i}:00`))));
  b.evaluer("basculerCourt()");
  assert.equal(b.json(`seanceDuJour().exos[0].series.length`), 4);
  assert.deepEqual(Object.values(prevues(b)).slice(0, 4), [4, 3, 2, 0]);
  const c = await carnet({ "carnet:seance:2026-11-09": { doc: { jour: "2026-11-09", type: "push", note: "", exos: [DC, MIL, INC].map((nom) => ({ nom, series: [6, 6, 6, 6].map((r) => serie(20, r)) })) }, sale: false } });
  c.evaluer("basculerCourt()");
  assert.equal(prevues(c)[ECA], 2);
});
test("séance courte : un exercice écarté se reprend, un remplaçant hérite, « + une série » marche, le bilan compare à nombre égal", async () => {
  const b = await carnet();
  b.evaluer(`basculerCourt(); ajouterExercice("Pompes", ${q(MIL)})`);
  assert.equal(prevues(b).Pompes, 3);
  assert.match(b.json(`menuExo(${q(ECA)})`), /data-reprendre-exo/);
  b.evaluer(`uneSerieDePlus(${q(TRI)})`);
  assert.equal(prevues(b)[TRI], 1);
  b.evaluer(`reprendreExercice(${q(ECA)})`);
  assert.equal(prevues(b)[ECA], 3);
  const c = await carnet(enCours([6, 6, 6].map((r) => serie(42.5, r))));
  c.evaluer(`basculerCourt(); terminerSeance()`);   // la dernière fois : 6, 6, 5, 5
  assert.equal(c.json(`donneesBilan(seanceDuJour())[0].tdc`), 1);
});

test("machine prise : un exercice fait après un autre du même muscle propose de ne pas compter, jusqu'à sa deuxième série", async () => {
  const fait = (nom, n = 3) => ({ nom, series: Array.from({ length: n }, () => serie(30, 12)) });
  const avec = (exos, plus = {}) => carnet({ "carnet:seance:2026-11-09": { doc: { jour: "2026-11-09", type: "push", note: "", exos, ...plus }, sale: false } });
  const b = await avec([fait(ECA)]);
  b.evaluer(`allerExercice(${q(DC)}); dessiner()`);
  assert.equal(b.json(`ordreChange(${q(DC)})`), ECA);
  assert.match(b.json("corpsGrand(etatGrand())"), /class="g-ordre" data-hp/);
  assert.equal(b.json(`ordreChange(${q(MIL)})`), null);      // autre muscle
  b.clic({}, ["data-hp"], DC);
  assert.equal(b.json(`seanceDuJour().exos.find((e) => e.nom === ${q(DC)}).hp`), true);
  assert.equal(b.json(`ordreChange(${q(DC)})`), null);
  // Dans l'ordre du programme, rien ; deux séries déjà faites non plus ; toute la séance hors compte non plus.
  assert.equal((await avec([fait(DC)])).json(`ordreChange(${q(ECA)})`), null);
  assert.equal((await avec([fait(ECA), fait(DC, 2)])).json(`ordreChange(${q(DC)})`), null);
  assert.equal((await avec([fait(ECA)], { hp: true })).json(`ordreChange(${q(DC)})`), null);
  // Commencé avant l'autre : l'ordre n'a pas changé.
  assert.equal((await avec([{ nom: DC, series: [serie(30, 6, "15:50:00")] }, fait(ECA)])).json(`ordreChange(${q(DC)})`), null);
});

test("« Ta série N » : le chrono du repos en grand, à côté du titre de la série", async () => {
  const b = await carnet();
  b.evaluer(`dessiner(); validerSerie(${q(DC)}); dessiner()`);
  const h = b.json("corpsGrand(etatGrand())");
  assert.match(h, /class="d-haut"><b>Ta série 1<\/b><span id="g-chrono" class="d-chrono"/);
  assert.equal(h.split('id="g-chrono"').length, 2);
});
