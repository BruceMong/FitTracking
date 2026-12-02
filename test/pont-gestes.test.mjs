// Les gestes de la montre reçus par le pont de l'APK (prendreMessages, puis acquitter) : appliqués avec les
// fonctions du carnet, à l'heure du geste, une seule fois (n gardé dans carnet:montre-dg), sans écho.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet, deplier } from "./banc.mjs";
import { JOUR, DC, TRI, ELE, avecCtx, enCours, appui } from "./fixtures.mjs";

// Le carnet de ces essais a sa clé (fausse) : sans clé, les gestes de la montre attendent dans la file du pont.
const avecCle = (plus = {}) => avecCtx({ "carnet:cle": "cle-essai", ...plus });
const q = JSON.stringify;
const ID0 = `${JOUR}|${DC}|0`, ID1 = `${JOUR}|${DC}|1`;
const TS = appui(0).ts * 1000;   // 16:58, deux minutes avant l'heure du banc (17:00)
const N = 1794330342;
const geste = (n, g, plus = {}) => ({ type: "geste", n, ts: TS, g, ...plus });
const dernier = (b, cle) => b.pont.envoyes.filter((x) => x.cle === cle).at(-1)?.message;
const series = (b) => b.json(`seanceDuJour().exos.find((e) => e.nom === ${q(DC)})?.series ?? []`);

// Le carnet dans l'APK, montre présente ; l'état de départ est déjà parti (vidé).
async function carnet(plus = {}) {
  const b = await chargerCarnet({ stockage: avecCle(), pont: {}, ...plus });
  await b.attendre(); b.pont.vider();
  return b;
}
const recevoir = async (b, ...ms) => { for (const m of ms) b.pont.recevoir(m); await b.attendre(); await b.attendre(); };
// Toasts espionnés (le #toast du banc ne garde que le dernier).
const espionToasts = (b) => b.evaluer("globalThis.toasts = []; toast = (t) => toasts.push(t)");

test("appui de la montre : série telle que faite, repos calé sur l'heure du geste, réserve demandée", async () => {
  const b = await chargerCarnet({ stockage: avecCle(), pont: {} }); b.pont.vider();
  b.pont.recevoir(geste(N, "appui", { a: appui(0, { c: 45, r: 5 }) })); await b.attendre();
  assert.deepEqual(b.json(`seanceDuJour().exos[0].series`), [{ c: 45, r: 5, t: "16:58:00", m: ID0, mt: appui(0).ts }]);
  assert.deepEqual(b.json(`[minu.fin, minu.debut, minu.appui, minu.appli]`), [TS + 150000, TS, ID0, true]);
  assert.deepEqual(b.json("minu.effort"), { nom: DC, i: 0, vise: 6 });
  const r = b.pont.envoyes.filter((x) => x.cle === "repos").at(-1).message;
  assert.deepEqual([r.dg, r.fait, r.r.id, r.r.fin], [N, ID0, TS, TS + 150000]);
  assert.deepEqual(b.pont.acquis, [1]);
  assert.equal(b.stockage()["carnet:montre-dg"], N);
});

test("geste_rejoue_apres_rechargement : appliqué une fois", async () => {
  const g = geste(N, "appui", { a: appui(0) });
  const b = await carnet();
  await recevoir(b, g);
  assert.equal(series(b).length, 1);
  // La page rechargée avant l'acquittement : le pont rend encore le même geste.
  const b2 = await chargerCarnet({ stockage: b.stockage(), pont: { messages: [g] } }); await b2.attendre();
  assert.equal(series(b2).length, 1);
  assert.deepEqual(b2.pont.acquis, [1]);   // pris quand même : il ne reviendra plus
  assert.equal(b2.json(`appliquerGeste(${q(g)})`), "doublon");
  assert.equal(series(b2).length, 1);
});

test("appui_pont_puis_base : une série, pas de toast « déjà noté »", async () => {
  const etat = { appuis: [] };
  const b = await carnet({ stockage: avecCle(),
    reponses: { carnet_montre_appuis: () => etat.appuis } });
  espionToasts(b);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  etat.appuis = [{ id: 1, appui: appui(0), recu: "2026-11-09T15:58:01Z" }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.equal(series(b).length, 1);
  assert.ok(!b.json("toasts").some((t) => /déjà/.test(t)), b.json("toasts").join(" | "));
});

test("appui_tardif_sans_repos : geste de 16:50, repos fini : série notée, pas de minuteur", async () => {
  const ts = Date.parse("2026-11-09T16:50:00+01:00");
  const b = await carnet();
  await recevoir(b, { ...geste(N, "appui", { a: appui(0, { t: "16:50:00", ts: ts / 1000 }) }), ts });
  assert.deepEqual(series(b).map((s) => s.t), ["16:50:00"]);
  assert.equal(b.json("minu"), null);
});

test("le repos part de l'heure du geste (ts, en ms), pas de celle de l'appui", async () => {
  const b = await carnet();
  await recevoir(b, { ...geste(N, "appui", { a: appui(0) }), ts: TS + 4500 });
  assert.deepEqual(b.json("[minu.debut, minu.fin]"), [TS + 4500, TS + 154500]);
});

test("premier_appui_hors_ligne : lecture du serveur ratée, aucune séance ici : noté quand même", async () => {
  const b = await carnet({ stockage: avecCle(),
    reponses: { carnet_lire: () => { throw { status: 503, message: "indisponible" }; } } });
  assert.equal(b.json("luServeur"), false);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  assert.equal(series(b).length, 1);
  assert.equal(b.json("minu.appui"), ID0);
});

test("annuler : la série de l'appui retirée et son repos arrêté", async () => {
  const b = await carnet(); espionToasts(b);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  await recevoir(b, geste(N + 1, "annuler", { id: ID0 }));
  assert.deepEqual(b.json("seanceDuJour().exos"), []);
  assert.equal(b.json("minu"), null);
  assert.deepEqual(b.json("toasts"), ["Montre : série annulée"]);
  assert.equal(dernier(b, "repos").r, null);
  assert.equal(deplier(dernier(b, "plan"))[0].id, ID0);   // la série est de nouveau à faire
});

test("+15, −15, pause et reprendre à l'heure du geste", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  await recevoir(b, geste(N + 1, "plus15"), geste(N + 2, "plus15"), geste(N + 3, "moins15"));
  assert.equal(b.json("minu.fin"), TS + 165000);
  await recevoir(b, { ...geste(N + 4, "pause"), ts: TS + 65000 });
  assert.equal(b.json("minu.restant"), 100);
  assert.equal(dernier(b, "repos").r.p, 100000);
  await recevoir(b, { ...geste(N + 5, "reprendre"), ts: TS + 75000 });
  assert.deepEqual(b.json("[minu.fin, minu.restant]"), [TS + 175000, null]);
  assert.deepEqual([dernier(b, "repos").dg, dernier(b, "repos").r.fin], [N + 5, TS + 175000]);
});

test("passer : repos arrêté, la suite ouverte ; le repos envoyé à la montre devient null", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.evaluer("ouvert = null");
  await recevoir(b, geste(N + 1, "passer"));
  assert.equal(b.json("minu"), null);
  assert.equal(b.json("ouvert"), DC);
  assert.deepEqual([dernier(b, "repos").dg, dernier(b, "repos").r], [N + 1, null]);
  assert.equal(deplier(dernier(b, "plan"))[0].id, ID1);
});

test("régler : la ligne prévue suit, le plan renvoyé porte la charge", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 45 }));
  const m = dernier(b, "plan");
  assert.equal(m.e[0][2], 45);
  assert.equal(deplier(m)[0].txt, "45 kg × 6");
  assert.equal(m.dg, N);
  assert.deepEqual(series(b), []);   // une ligne prévue : rien de noté
});

test("corriger la dernière série : la série notée change et reste sauvée", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  await recevoir(b, geste(N + 1, "regler", { nom: DC, k: 0, ech: false, champ: "r", v: 5 }));
  await recevoir(b, geste(N + 2, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 40 }));
  assert.deepEqual([series(b)[0].c, series(b)[0].r], [40, 5]);
  assert.deepEqual([b.stockage()["carnet:seance:2026-11-09"].doc.exos[0].series[0].c,
    b.stockage()["carnet:seance:2026-11-09"].doc.exos[0].series[0].r], [40, 5]);   // sauvé
  assert.equal(series(b).length, 1);
});

test("réserve après un appui : @N sur la série, le repos renvoyé le porte", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  await recevoir(b, geste(N + 1, "reserve", { nom: DC, k: 0, e: 2 }));
  assert.equal(series(b)[0].e, 2);
  assert.deepEqual(dernier(b, "repos").r.ef, { nom: DC, k: 0, e: 2 });
  assert.equal(b.stockage()["carnet:seance:2026-11-09"].doc.exos[0].series[0].e, 2);   // sauvé
});

test("+ une série : le plan renvoyé a une étape de plus", async () => {
  const b = await chargerCarnet({ stockage: avecCle(), pont: {} }); await b.attendre();
  const avant = dernier(b, "plan");
  assert.deepEqual([avant.e.length, avant.x[0][1]], [10, 4]);
  b.pont.vider();
  await recevoir(b, geste(N, "plus1", { nom: DC }));
  const apres = dernier(b, "plan");
  assert.deepEqual([apres.e.length, apres.x[0][1]], [11, 5]);
});

test("autre exercice, séance vierge sans repos : le plan renvoyé part de TRI", async () => {
  const b = await carnet();
  assert.equal(b.json("exoGrand()"), DC);
  await recevoir(b, geste(N, "exo", { nom: DC, sens: 1 }));
  assert.equal(deplier(dernier(b, "plan"))[0].nom, TRI);
});

test("gestes_perimes_ignores : dg avance, l'état complet repart, rien d'autre", async () => {
  // Les verdicts, un par un.
  const b = await carnet();
  const v = (n, g, plus) => b.json(`appliquerGeste(${q(geste(n, g, plus))})`);
  assert.equal(v(N, "passer"), "ignore");                        // sans repos
  assert.equal(v(N + 1, "plus15"), "ignore");
  assert.equal(v(N + 2, "moins15"), "ignore");
  assert.equal(v(N + 3, "pause"), "ignore");
  assert.equal(v(N + 4, "reprendre"), "ignore");
  assert.equal(v(N + 5, "exo", { nom: TRI, sens: 1 }), "ignore");   // la montre affiche TRI, le carnet propose DC
  assert.equal(b.json("exoGrand()"), DC);
  b.evaluer(`validerSerie(${q(DC)})`);
  assert.equal(v(N + 6, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 50 }), "applique");   // ligne faite : corrigée
  assert.equal(series(b)[0].c, 50);
  assert.equal(v(N + 7, "regler", { nom: DC, k: 9, ech: false, champ: "c", v: 50 }), "ignore");   // ligne absente
  assert.equal(v(N + 8, "plus1", { nom: "Inconnu" }), "ignore");
  assert.equal(b.json(`"Inconnu" in saisie`), false);
  assert.equal(v(N + 9, "reserve", { nom: DC, k: 3, e: 1 }), "ignore");   // série pas faite
  assert.equal(v(N + 10, "annuler", { id: "2026-11-09|Inconnu|0" }), "ignore");
  assert.equal(v(N + 11, "appui", { a: appui(0) }), "ignore");   // rang déjà noté au téléphone
  assert.equal(series(b).length, 1);
  assert.equal(b.json(`appliquerGeste(${q({ type: "geste", n: N + 20, ts: TS, g: "voler" })})`), "invalide");
  assert.equal(b.json("appliquerGeste(null)"), "invalide");
  assert.equal(b.json("pontDg"), N + 11);   // un illisible ne touche pas dg
  assert.equal(v(N + 11, "plus15"), "doublon");
  assert.equal(v(N + 12, "regler", { nom: "Inconnu", k: 0, ech: false, champ: "c", v: 50 }), "ignore");
  assert.equal(b.json(`"Inconnu" in saisie`), false);
  // pendant le repos de DC, l'exercice du repos l'emporte : « exo » serait sans effet, il est ignoré
  b.evaluer("ouvert = " + q(DC));
  assert.equal(v(N + 13, "exo", { nom: DC, sens: 1 }), "ignore");
  assert.equal(b.json("ouvert"), DC);
  // repos fini en écran de fin (dernier exercice) : pas de repos à passer
  b.evaluer(`minu = { nom: ${q(DC)}, quoi: "", cible: "", duree: 0, fin: 0, restant: null, mode: "fin", debut: Date.now() }`);
  assert.equal(v(N + 14, "passer"), "ignore");
  assert.equal(b.json("minu.mode"), "fin");
  // enchaînement de superset : pas de flèches au grand format
  b.evaluer(`arreterRepos(); validerSerie(${q(TRI)})`);
  assert.deepEqual(b.json("[minu.mode, exoGrand()]"), ["superset", ELE]);
  assert.equal(v(N + 15, "exo", { nom: ELE, sens: 1 }), "ignore");
  assert.equal(b.json("exoGrand()"), ELE);

  // Par le pont : un lot qui porte un geste ignoré fait repartir l'état complet, une fois, avec le nouveau dg (la
  // montre sait qu'il est pris, et se recale : elle a déjà agi de son côté).
  const p = await carnet();
  await recevoir(p, geste(N, "passer"));
  assert.deepEqual([dernier(p, "repos").dg, dernier(p, "repos").r], [N, null]);
  await recevoir(p, geste(N + 1, "exo", { nom: TRI, sens: 1 }), { type: "geste", n: N + 2, g: "plus15" });   // sans ts : illisible
  assert.equal(dernier(p, "repos").dg, N + 1);
  assert.equal(p.json("pontDg"), N + 1);
  assert.deepEqual(p.pont.envoyes.map((x) => x.cle), ["plan", "repos", "plan", "repos"]);   // un état complet par lot
  assert.deepEqual(p.pont.acquis, [1, 3]);
});

test("bonjour : plan puis repos, forcés", async () => {
  const b = await carnet();
  b.evaluer("dessiner(); garder()");
  assert.equal(b.pont.envoyes.length, 0);   // rien de changé depuis le dernier envoi…
  b.evaluer("pontEtatA -= 6000");           // … parti il y a plus de 5 s (dans les 5 s, ce bonjour est celui de l'ouverture)
  await recevoir(b, { type: "bonjour" });
  // … mais la montre qui s'ouvre a pu perdre ce qui est parti pendant qu'elle était fermée (SUCCESS sans lecture)
  assert.deepEqual(b.pont.envoyes.map((x) => x.cle), ["plan", "repos"]);
  assert.deepEqual(b.pont.acquis, [1]);
});

test("un geste qui lève : écarté, les suivants appliqués, tout acquitté", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.evaluer(`globalThis.avertis = []; globalThis.console = { ...console, warn: (...a) => avertis.push(a.join(" ")) };
    ajusterRepos = () => { throw new Error("panne d'essai"); };`);
  await recevoir(b, geste(N + 1, "plus15"), { ...geste(N + 2, "pause"), ts: TS + 65000 });
  assert.equal(b.json("minu.restant"), 85);    // la pause est passée ; +15 n'a rien fait
  assert.equal(b.json("minu.fin"), TS + 150000);
  assert.deepEqual(b.pont.acquis, [1, 3]);
  assert.equal(b.json("pontDg"), N + 2);
  assert.equal(b.json("avertis").length, 1);
  assert.match(b.json("avertis")[0], /panne d'essai/);
  // rejoué (page rechargée), il ne lèverait plus : il compte comme pris
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 1, "plus15"))})`), "doublon");
  // le dernier de la file lève : dg (gardé) est le sien quand même
  await recevoir(b, geste(N + 3, "moins15"));
  assert.deepEqual([b.json("pontDg"), b.stockage()["carnet:montre-dg"]], [N + 3, N + 3]);
  assert.deepEqual(b.pont.acquis, [1, 3, 4]);
});

test("une réception à la fois : un appel pendant une réception la relance une fois à la fin", async () => {
  const b = await carnet();
  const prises = () => b.pont.appels.filter((x) => x === "prendreMessages").length;
  const avant = prises();
  b.evaluer("recevoirPont(); recevoirPont(); recevoirPont()");
  await b.attendre(); await b.attendre();
  assert.equal(prises() - avant, 2);
});

test("démarrage : les écouteurs messages et connexion avant etat() et prendreMessages()", async () => {
  const b = await chargerCarnet({ stockage: avecCle(), pont: { messages: [geste(N, "plus1", { nom: DC })] } });
  await b.attendre();
  const a = b.pont.appels;
  assert.ok(a.indexOf("addListener:messages") >= 0);
  assert.ok(a.indexOf("addListener:messages") < a.indexOf("etat"));
  assert.ok(a.indexOf("addListener:messages") < a.indexOf("prendreMessages"));
  assert.equal(b.json("pontDg"), N);   // le geste en attente au démarrage est pris
  assert.deepEqual(b.pont.acquis, [1]);
});

test("la réception attend la lecture du serveur en cours (au plus 3 s)", async () => {
  let rendre;
  const b = await chargerCarnet({ stockage: avecCle(), pont: {},
    reponses: { carnet_lire: () => new Promise((ok) => { rendre = () => ok({ contexte: null, seances: [] }); }) } });
  await b.attendre();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  assert.equal(series(b).length, 0);   // la lecture n'a pas encore répondu
  rendre(); await b.attendre(); await b.attendre();
  assert.equal(series(b).length, 1);
  // une lecture qui ne répond jamais : au bout de 3 s, la réception passe quand même
  b.evaluer(`chargement = new Promise(() => {})`);
  b.pont.recevoir(geste(N + 1, "plus1", { nom: DC })); await b.attendre();
  assert.equal(b.json("pontDg"), N);
  b.lancerMinuteurs(); await b.attendre(); await b.attendre();
  assert.equal(b.json("pontDg"), N + 1);
});

// ── Décisions du contrôleur (relecture de la tâche 4).

test("route de la base : le repos lancé par l'appui porte son id, annulerAppui l'arrête", async () => {
  const b = await chargerCarnet({ stockage: avecCle(),
    reponses: { carnet_montre_appuis: () => [{ id: 7, appui: appui(0), recu: "2026-11-09T15:58:01Z" }] } });
  await b.attendre();
  assert.equal(b.json("minu.appui"), ID0);
  assert.equal(b.json(`annulerAppui(${q(ID0)})`), true);
  assert.equal(b.json("minu"), null);
  assert.deepEqual(b.json("seanceDuJour().exos"), []);
});

test("annuler ne vise que le dernier appui noté de son exercice", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }), { ...geste(N + 1, "appui", { a: appui(1, { t: "16:59:00", ts: appui(1).ts + 60 }) }), ts: TS + 60000 });
  assert.equal(series(b).length, 2);
  assert.equal(b.json(`dernierAppui(${q(ID0)})`), false);
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 2, "annuler", { id: ID0 }))})`), "ignore");
  assert.deepEqual(series(b).map((s) => s.m), [ID0, ID1]);
  assert.equal(b.json("minu.appui"), ID1);
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 3, "annuler", { id: ID1 }))})`), "applique");
  assert.deepEqual(series(b).map((s) => s.m), [ID0]);
  // une série notée au téléphone après l'appui ne l'empêche pas : c'est encore le dernier appui
  b.evaluer(`validerSerie(${q(DC)})`);
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 4, "annuler", { id: ID0 }))})`), "applique");
  assert.deepEqual(series(b).map((s) => s.m ?? null), [null]);
  // échauffement marqué puis série marquée : l'échauffement n'est plus le dernier appui
  b.evaluer(`seanceDuJour().exos[0].ech = [{ c: 20, r: 10, t: "16:50:00", m: "e" }]; seanceDuJour().exos[0].series[0].m = "s"`);
  assert.equal(b.json(`dernierAppui("e")`), false);
  assert.equal(b.json(`dernierAppui("s")`), true);
});

test("appui annulé rendu plus tard par la base : pas noté ; la série refaite (même id, autre ts) l'est", async () => {
  const etat = { appuis: [] };
  const b = await carnet({ stockage: avecCle(),
    reponses: { carnet_montre_appuis: () => etat.appuis } });
  await recevoir(b, geste(N, "appui", { a: appui(0) }), geste(N + 1, "annuler", { id: ID0 }));
  assert.deepEqual(series(b), []);
  assert.deepEqual(b.stockage()["carnet:montre-annules:2026-11-09"], [{ id: ID0, ts: appui(0).ts }]);
  etat.appuis = [{ id: 1, appui: appui(0), recu: "2026-11-09T15:58:01Z" }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual(series(b), []);
  assert.equal(b.stockage()["carnet:montre-appui"], 1);   // pris : le curseur avance
  const refaite = appui(0, { t: "16:59:40", ts: appui(0).ts + 100 });
  etat.appuis = [{ id: 2, appui: refaite, recu: "2026-11-09T15:59:41Z" }];
  await b.evaluer("integrerAppuis()"); await b.attendre();
  assert.deepEqual(series(b), [{ c: 42.5, r: 6, t: "16:59:40", m: ID0, mt: refaite.ts }]);
  // annulée à son tour, c'est son ts qui est gardé
  await recevoir(b, geste(N + 2, "annuler", { id: ID0 }));
  assert.deepEqual(b.stockage()["carnet:montre-annules:2026-11-09"],
    [{ id: ID0, ts: appui(0).ts }, { id: ID0, ts: refaite.ts }]);
});

test("les annulations de plus de 7 jours sont effacées (celles de la veille servent encore), les autres clés du jour dès le lendemain", async () => {
  const b = await chargerCarnet({ stockage: avecCle({
    "carnet:montre-annules:2026-11-01": [{ id: `2026-11-01|${DC}|0`, ts: 1 }],
    "carnet:montre-annules:2026-11-08": [{ id: `2026-11-08|${DC}|0`, ts: 1 }],
    "carnet:montre-notes:2026-11-08": { [`2026-11-08|${DC}|0`]: 1 },
    "carnet:montre-annules:2026-11-09": [{ id: ID0, ts: 1 }] }), pont: {} });
  const s = b.stockage();
  assert.equal(s["carnet:montre-annules:2026-11-01"], undefined);
  assert.deepEqual(s["carnet:montre-annules:2026-11-08"], [{ id: `2026-11-08|${DC}|0`, ts: 1 }]);
  assert.equal(s["carnet:montre-notes:2026-11-08"], undefined);
  assert.deepEqual(s["carnet:montre-annules:2026-11-09"], [{ id: ID0, ts: 1 }]);
});

test("après annulerAppui : état complet renvoyé, fait remis à null s'il visait l'appui annulé", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  // un repos qui n'est pas celui de l'appui (il reste), et fait qui vise encore l'appui
  b.evaluer(`minu.appui = "autre"; pontFait = ${q(ID0)}`); b.pont.vider();
  assert.equal(b.json(`annulerAppui(${q(ID0)})`), true);
  assert.deepEqual(b.pont.envoyes.map((x) => x.cle), ["repos", "plan", "repos"]);   // réserve retirée, puis l'état
  assert.ok(b.pont.envoyes.filter((x) => x.cle === "repos").every((x) => x.message.fait === null));
  assert.equal(deplier(dernier(b, "plan"))[0].id, ID0);
  assert.equal(b.json("pontFait"), null);
  // fait qui vise une autre étape : pas touché avant le plan (qui, lui, le remet à null comme toujours)
  await recevoir(b, { ...geste(N + 1, "appui", { a: appui(0, { t: "16:59:00", ts: appui(0).ts + 60 }) }), ts: TS + 60000 });
  b.evaluer(`pontFait = "ailleurs"`); b.pont.vider();
  assert.equal(b.json(`annulerAppui(${q(ID0)})`), true);
  assert.equal(b.pont.envoyes[0].message.fait, "ailleurs");
  assert.deepEqual(b.pont.envoyes.slice(-2).map((x) => [x.cle, x.message.fait ?? null]), [["plan", null], ["repos", null]]);
});

test("sans pont (Chrome) : ni écouteur, ni réception, rien d'écrit pour la montre", async () => {
  const b = await chargerCarnet({ stockage: avecCle(),
    reponses: { carnet_montre_appuis: () => [{ id: 7, appui: appui(0), recu: "2026-11-09T15:58:01Z" }] } });
  await b.attendre();
  assert.equal(series(b).length, 1);
  assert.equal(await b.evaluer("recevoirPont()"), undefined);
  assert.deepEqual(Object.keys(b.stockage()).filter((k) => /montre-(dg|notes|annules)/.test(k)), []);
});

// ── Relecture de la tâche 5, tour 1.

test("gestes en lot au retour à l'écran : le repos fini « à la montre » ne l'est qu'après tout le lot", async () => {
  // déverrouillé à TS + 160 s : appui (repos 150 s) puis quatre +15 faits pendant le repos, reçus ensemble
  const b = await carnet({ maintenant: new Date(TS + 160000).toISOString() });
  await recevoir(b, geste(N, "appui", { a: appui(0) }),
    ...[1, 2, 3, 4].map((i) => ({ ...geste(N + i, "plus15"), ts: TS + 60000 })));
  assert.equal(b.json("minu?.fin"), TS + 210000);
  assert.equal(b.json("minu.appui"), ID0);
  const r = dernier(b, "repos");
  assert.deepEqual([r.dg, r.r?.fin], [N + 4, TS + 210000]);
});

test("gestes en lot : un repos encore fini après le lot est retiré (appui tardif), la suite ouverte", async () => {
  const b = await carnet({ maintenant: new Date(TS + 200000).toISOString() });
  await recevoir(b, geste(N, "appui", { a: appui(0) }), { ...geste(N + 1, "plus15"), ts: TS + 60000 });
  assert.equal(b.json("minu"), null);
  assert.equal(b.json("ouvert"), DC);
  assert.deepEqual([dernier(b, "repos").dg, dernier(b, "repos").r], [N + 1, null]);
  // la dernière série de DC : c'est TRI qui s'ouvre, comme à la fin de ce repos
  const d = await carnet({ maintenant: new Date(TS + 200000).toISOString(),
    stockage: avecCle(enCours([0, 1, 2].map(() => ({ c: 42.5, r: 6, t: "16:50:00" })))) });
  await recevoir(d, geste(N, "appui", { a: appui(3) }));
  assert.deepEqual(d.json("[minu, ouvert]"), [null, TRI]);
  // en pause : gardé (le repos attend la reprise)
  const p = await carnet({ maintenant: new Date(TS + 200000).toISOString() });
  await recevoir(p, geste(N, "appui", { a: appui(0) }), { ...geste(N + 1, "pause"), ts: TS + 60000 });
  assert.equal(p.json("minu.restant"), 90);
});

test("exo, repos fini au carnet (il attend « Go ») : passer puis changer d'exercice, comme au téléphone", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.evaluer("minu.fin = Date.now() - 1000; garder()");
  assert.deepEqual(b.json("[etatGrand(), exoGrand()]"), ["fini", DC]);
  await recevoir(b, geste(N + 1, "exo", { nom: DC, sens: 1 }));
  assert.equal(b.json("minu"), null);
  assert.equal(b.json("exoGrand()"), TRI);
  assert.equal(deplier(dernier(b, "plan"))[0].nom, TRI);
  assert.deepEqual([dernier(b, "repos").dg, dernier(b, "repos").r], [N + 1, null]);
});

test("exo pendant un repos qui court : ignoré, l'état complet repart", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.pont.vider();
  assert.equal(b.json(`appliquerGeste(${q(geste(N + 1, "exo", { nom: DC, sens: 1 }))})`), "ignore");
  assert.deepEqual(b.pont.envoyes.map((x) => x.cle), ["plan", "repos"]);
  assert.equal(b.json("minu.fin"), TS + 150000);
  assert.equal(b.json("exoGrand()"), DC);
});

test("appui d'un autre jour en attente : averti, acquitté (la base le rattrapera)", async () => {
  // lecture du serveur ratée : l'autre jour n'est pas sûr ici
  const b = await carnet({ reponses: { carnet_lire: () => { throw { status: 503, message: "indisponible" }; } } });
  b.evaluer(`globalThis.avertis = []; globalThis.console = { ...console, warn: (...a) => avertis.push(a.join(" ")) };`);
  const hier = appui(0, { id: `2026-11-08|${DC}|0`, jour: "2026-11-08", ts: Date.parse("2026-11-08T18:00:00+01:00") / 1000 });
  await recevoir(b, geste(N, "appui", { a: hier }));
  assert.equal(b.stockage()["carnet:seance:2026-11-08"], undefined);
  assert.deepEqual(b.pont.acquis, [1]);
  assert.equal(b.json("avertis").length, 1);
  assert.match(b.json("avertis")[0], /2026-11-08/);
});

test("un geste qui lève après avoir noté sa série : la série est sauvée quand même", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.console = { ...console, warn() {} }; journaliserMontre = () => { throw new Error("panne d'essai"); };`);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  assert.equal(b.stockage()["carnet:seance:2026-11-09"]?.doc.exos[0].series.length, 1);
});

// ── Relecture de la tâche 5, tour 2 : un repos né à la montre ne sonne pas au téléphone pour une fin que la
// montre a déjà vibrée.
const espionSonnerie = (b) => b.evaluer(`globalThis.sonneries = [];
  navigator.vibrate = (x) => sonneries.push(["vibre", x]); bip = () => sonneries.push(["bip"]);`);

test("appui reçu après la fin de son repos : ni vibration ni bip au téléphone", async () => {
  const b = await carnet({ maintenant: new Date(TS + 200000).toISOString() });
  espionSonnerie(b);
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.evaluer("majRepos()");
  assert.deepEqual(b.json("sonneries"), []);
  assert.equal(b.json("minu"), null);
  // même hors d'un lot (appliquerGeste seul) : le repos né fini est marqué comme ayant sonné
  b.evaluer(`appliquerGeste(${q(geste(N + 1, "appui", { a: appui(1) }))}); majRepos()`);
  assert.deepEqual(b.json("[minu?.appui, sonne]"), [ID1, true]);
  assert.deepEqual(b.json("sonneries"), []);
});

test("appui + 4 × +15 reçus à TS + 160 s : pas de sonnerie à la réception, elle vient à la fin prolongée", async () => {
  const b = await carnet({ maintenant: new Date(TS + 160000).toISOString() });
  espionSonnerie(b);
  await recevoir(b, geste(N, "appui", { a: appui(0) }),
    ...[1, 2, 3, 4].map((i) => ({ ...geste(N + i, "plus15"), ts: TS + 60000 })));
  b.evaluer("majRepos()");
  assert.deepEqual(b.json("sonneries"), []);
  // Tâche 6 : montre présente, c'est elle qui vibre à la fin ; le téléphone sonne quand elle est partie.
  b.pont.connexion(false);
  b.evaluer(`Date.now = () => ${TS + 211000}; majRepos(); majRepos()`);   // la fin réelle passe : une sonnerie
  assert.deepEqual(b.json("sonneries.map((x) => x[0])"), ["vibre", "bip"]);
});

test("moins15 dans le lot qui ramène la fin dans le passé : pas de sonnerie pendant le lot", async () => {
  const b = await carnet({ maintenant: new Date(TS + 160000).toISOString() });
  espionSonnerie(b);
  await recevoir(b, geste(N, "appui", { a: appui(0) }), { ...geste(N + 1, "plus15"), ts: TS + 60000 },
    { ...geste(N + 2, "moins15"), ts: TS + 61000 });
  assert.deepEqual(b.json("sonneries"), []);
  assert.equal(b.json("minu"), null);   // fini après le lot : retiré
});

test("un geste qui lève puis un sauver() qui lève : le lot continue, acquitté et redessiné", async () => {
  const b = await carnet();
  b.evaluer(`globalThis.avertis = []; globalThis.console = { ...console, warn: (...a) => avertis.push(a.join(" ")) };
    journaliserMontre = () => { throw new Error("panne d'essai"); }; sauver = () => { throw new Error("panne de sauver"); };`);
  await recevoir(b, geste(N, "appui", { a: appui(0) }), geste(N + 1, "plus1", { nom: DC }));
  // en un seul passage : la réception n'a pas été interrompue (sinon la relance la rejouerait et masquerait tout)
  assert.ok(!b.json("avertis").some((x) => /réception de la montre/.test(x)), b.json("avertis").join(" | "));
  assert.equal(b.json("avertis").filter((x) => /panne de sauver/.test(x)).length, 1);
  assert.equal(b.json("pontDg"), N + 1);
  assert.deepEqual(b.pont.acquis, [2]);
  assert.equal(dernier(b, "plan").x[0][1], 5);   // plus1 appliqué, plan redessiné et renvoyé
});

// ── Relecture finale de la branche.

test("sans clé : les gestes attendent dans la file du pont ; la clé collée, ils sont appliqués et acquittés", async () => {
  const b = await chargerCarnet({ stockage: avecCtx(), pont: {} }); await b.attendre();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  assert.equal(series(b).length, 0);
  assert.deepEqual(b.pont.acquis, []);
  assert.ok(!b.pont.appels.includes("prendreMessages"));
  assert.equal(b.json(`collerCle("abcdefghijklmnopqrstu")`), true);
  await b.attendre(); await b.attendre();
  assert.equal(series(b).length, 1);
  assert.deepEqual(b.pont.acquis, [1]);
});

test("annuler un échauffement de la montre : il revient dans le plan", async () => {
  const IDE = `${JOUR}|${DC}|e0`;
  const b = await carnet({ stockage: avecCle({ "carnet:saisie:2026-11-09": { [DC]: { edits: {}, extra: 0, ech: 1, echEdits: {} } } }) });
  await recevoir(b, geste(N, "appui", { a: appui(0, { id: IDE, ech: true, c: 20, r: 10, quand: "échauffement", repos: 60 }) }));
  assert.equal(b.json(`saisie[${q(DC)}].ech`), 0);
  await recevoir(b, geste(N + 1, "annuler", { id: IDE }));
  assert.equal(b.json(`saisie[${q(DC)}].ech`), 1);
  assert.equal(b.json(`lignesDe(${q(DC)}).W.filter((x) => !x.fait).length`), 1);
  assert.equal(deplier(dernier(b, "plan"))[0].id, IDE);
});

test("annuler la série d'un « + une série » : la ligne en plus revient", async () => {
  const quatre = [0, 1, 2, 3].map(() => ({ c: 42.5, r: 6, t: "16:50:00" }));
  const b = await carnet({ stockage: avecCle(enCours(quatre)) });
  await recevoir(b, geste(N, "plus1", { nom: DC }), geste(N + 1, "appui", { a: appui(4, { quand: "série 5/4" }) }));
  assert.equal(series(b).length, 5);
  assert.equal(b.json(`saisie[${q(DC)}].extra`), 0);
  await recevoir(b, geste(N + 2, "annuler", { id: `${JOUR}|${DC}|4` }));
  assert.equal(series(b).length, 4);
  assert.deepEqual(b.json(`lignesDe(${q(DC)}).L.filter((x) => !x.fait).map((x) => x.k)`), [4]);
});

test("charge réglée à la montre, série faite puis annulée : la ligne prévue garde cette charge", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "regler", { nom: DC, k: 0, ech: false, champ: "c", v: 45 }),
    geste(N + 1, "appui", { a: appui(0, { c: 45 }) }));
  assert.deepEqual(series(b).map((s) => s.c), [45]);
  await recevoir(b, geste(N + 2, "annuler", { id: ID0 }));
  assert.deepEqual(b.json(`lignesDe(${q(DC)}).L.filter((x) => !x.fait).map((x) => [x.k, x.c])`),
    [[0, 45], [1, 45], [2, 45], [3, 45]]);
  assert.deepEqual(deplier(dernier(b, "plan"))[0].c, 45);
});

test("pause (ts à virgule) puis reprise à la montre : la fin reste un nombre entier de millisecondes", async () => {
  const b = await carnet();
  // lireGeste admet un ts fini quelconque : 148 999,25 ms, le restant vaut 1,00075 s
  await recevoir(b, geste(N, "appui", { a: appui(0) }),
    { ...geste(N + 1, "pause"), ts: TS + 148999.25 }, { ...geste(N + 2, "reprendre"), ts: TS + 150000 });
  assert.equal(b.json("minu.restant"), null);
  assert.ok(Number.isInteger(b.json("minu.fin")), String(b.json("minu.fin")));
  assert.equal(b.json("minu.fin"), TS + 151001);
  assert.ok(Number.isInteger(dernier(b, "repos").r.fin));
});

test("exo sur l'écran de fin d'exercice (mode fin) : passer puis changer d'exercice, comme « fini »", async () => {
  const b = await carnet();
  // L'écran de fin d'exercice n'existe qu'en vue Liste : la vue Exercice enchaîne le repos de transition.
  b.evaluer(`allerListe(); dessiner(); finExercice(${q(DC)})`);
  assert.deepEqual(b.json("[etatGrand(), exoGrand()]"), ["fin", DC]);
  assert.equal(b.json(`appliquerGeste(${q(geste(N, "exo", { nom: DC, sens: 1 }))})`), "applique");
  assert.equal(b.json("minu"), null);
  assert.equal(b.json("exoGrand()"), TRI);
});

test("choisir pendant le repos : l'exercice choisi vient ensuite, oublié dès qu'une de ses séries est notée", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));          // repos de DC
  b.pont.vider();
  await recevoir(b, geste(N + 1, "choisir", { nom: ELE }));
  assert.equal(b.json("minu.mode"), "repos");                     // le repos continue
  assert.equal(b.json("exoGrand()"), ELE);
  assert.equal(deplier(dernier(b, "plan"))[0].nom, ELE);
  assert.equal(b.stockage()["carnet:suivant:2026-11-09"].nom, ELE);
  b.evaluer("passerRepos()");
  assert.equal(b.json("ouvert"), ELE);
  b.evaluer(`validerSerie(${q(ELE)})`);
  assert.equal(b.json("choixSuivant()"), null);
});

test("choisir ignoré : exercice fini, inconnu, ou pendant un enchaînement de superset", async () => {
  const b = await carnet();
  const v = (n, plus) => b.json(`appliquerGeste(${q(geste(n, "choisir", plus))})`);
  assert.equal(v(N, { nom: "Inconnu" }), "ignore");
  b.evaluer(`for (let i = 0; i < 6; i++) validerSerie(${q(DC)})`);
  b.evaluer("arreterRepos()");
  assert.equal(b.json(`resteSeries(${q(DC)})`), false);
  assert.equal(v(N + 1, { nom: DC }), "ignore");
  b.evaluer(`minu = { nom: ${q(TRI)}, mode: "superset" }`);
  assert.equal(v(N + 2, { nom: ELE }), "ignore");
  assert.equal(b.json("choixSuivant()"), null);
});

test("fin de séance par la montre : repos arrêté, séance close et sauvée, plan vide avec fin ; Reprendre", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  b.pont.vider();
  await recevoir(b, geste(N + 1, "fin"));
  assert.equal(b.json("minu"), null);
  assert.equal(typeof b.json("seanceDuJour().fin"), "number");
  assert.equal(typeof b.stockage()["carnet:seance:2026-11-09"].doc.fin, "number");
  assert.equal(b.json("exoGrand()"), null);
  assert.deepEqual(b.json("planMontre().etapes"), []);
  const p = dernier(b, "plan");
  assert.deepEqual([p.e, p.fin], [[], 1]);
  assert.equal(series(b).length, 1);                                // la série faite reste
  b.pont.vider();
  b.evaluer("reprendreSeance(); dessiner()"); await b.attendre();
  assert.equal(b.json(`"fin" in seanceDuJour()`), false);
  const r = dernier(b, "plan");
  assert.equal("fin" in r, false);
  assert.ok(r.e.length > 0);
});

test("le plan Bluetooth porte la séance entière : faites et prévues par exercice", async () => {
  const b = await carnet();
  await recevoir(b, geste(N, "appui", { a: appui(0) }));
  const s = dernier(b, "plan").s;
  assert.deepEqual(s.map((x) => x[0]), [DC, TRI, ELE]);
  assert.deepEqual(s[0].slice(1), [1, b.json(`lignesDe(${q(DC)}).L.length`)]);
  assert.ok(s.every((x) => x.length === 3));      // une montre d'avant le 2026-12-01 refuse toute autre longueur
  assert.equal(s[1][1], 0);
  assert.deepEqual(dernier(b, "plan").p, [[TRI, 1, ELE], [ELE, 1, TRI]]);   // paire active (avecCtx), pas DC
});

test("echauf : un échauffement de plus, en tête du plan de la montre ; ignoré sur un exercice fini ou inconnu", async () => {
  const b = await carnet();
  b.pont.vider();
  await recevoir(b, geste(N, "echauf", { nom: DC }));
  assert.equal(b.json(`saisie[${q(DC)}].ech`), 1);
  const e = deplier(dernier(b, "plan"))[0];
  assert.deepEqual([e.nom, e.ech], [DC, true]);
  const v = (n, plus) => b.json(`appliquerGeste(${q(geste(n, "echauf", plus))})`);
  assert.equal(v(N + 1, { nom: "Inconnu" }), "ignore");
  b.evaluer(`for (let i = 0; i < 8; i++) validerSerie(${q(DC)}); arreterRepos()`);
  assert.equal(b.json(`resteSeries(${q(DC)})`), false);
  assert.equal(v(N + 2, { nom: DC }), "ignore");
});

test("superset : la montre coupe puis réactive la paire, le plan renvoyé le dit ; sans effet sans partenaire ou déjà fait", async () => {
  const b = await carnet();
  b.pont.vider();
  await recevoir(b, geste(N, "superset", { nom: TRI, on: false }));
  assert.equal(b.json(`ssActif(${q(TRI)})`), false);
  assert.deepEqual(dernier(b, "plan").p[0], [TRI, 0, ELE]);
  const v = (n, plus) => b.json(`appliquerGeste(${q(geste(n, "superset", plus))})`);
  assert.equal(v(N + 1, { nom: TRI, on: false }), "ignore");     // déjà coupée
  assert.equal(v(N + 2, { nom: DC, on: true }), "ignore");       // pas de partenaire
  b.pont.vider();
  await recevoir(b, geste(N + 3, "superset", { nom: ELE, on: true }));
  assert.equal(b.json(`ssActif(${q(TRI)})`), true);
  assert.deepEqual(dernier(b, "plan").p[0], [TRI, 1, ELE]);
});
