// La carte de progression façon jeu : l'avance, le recul des semaines manquées, le plancher du décor atteint,
// le plafond, les dates d'atteinte, le passage à l'heure d'hiver, et le dessin (bien formé, déterministe).
import { test } from "node:test";
import assert from "node:assert/strict";
import { etatCarte, svgCarte, bandeauDecors, texteCarte, lundiDe, DECORS, PAS_PAR_DECOR, PAS_TOTAL, SEMAINE_TENUE } from "../carte.js";

// n jours consécutifs à partir de l'ISO donné (en UTC, sans fuseau).
const suite = (debut, n, pas = 1) => Array.from({ length: n }, (_, k) => new Date(Date.parse(debut) + k * pas * 864e5).toISOString().slice(0, 10));
// k séances par semaine (lundi, mardi, mercredi…) pendant n semaines à partir d'un lundi.
const semaines = (lundi, n, k) => Array.from({ length: n }, (_, s) => suite(suite(lundi, 1 + 7 * s).at(-1), k)).flat();

test("les constantes", () => {
  assert.equal(DECORS.length, 6);
  assert.deepEqual(DECORS.map((d) => d.nom), ["Prairie", "Forêt", "Toundra", "Désert", "Volcan", "Valhalla"]);
  assert.equal(PAS_PAR_DECOR, 20);
  assert.equal(PAS_TOTAL, 120);
  assert.equal(SEMAINE_TENUE, 3);
});

test("lundiDe : le lundi de la semaine, sans fuseau", () => {
  assert.equal(lundiDe("2026-12-09"), "2026-12-07");   // mercredi
  assert.equal(lundiDe("2026-12-07"), "2026-12-07");   // lundi
  assert.equal(lundiDe("2026-12-13"), "2026-12-07");   // dimanche
  assert.equal(lundiDe("2026-10-25"), "2026-10-19");   // dimanche du passage à l'heure d'hiver
  assert.equal(lundiDe("2026-03-29"), "2026-03-23");   // dimanche du passage à l'heure d'été
  assert.equal(lundiDe("2027-01-01"), "2026-12-28");
});

test("aucun jour : au départ de la Prairie", () => {
  const e = etatCarte({ jours: [], excuses: {}, aujourdhui: "2026-12-09" });
  assert.equal(e.pas, 0);
  assert.equal(e.decor, 0);
  assert.equal(e.prochainDans, 20);
  assert.equal(e.depart, null);
  assert.deepEqual(e.semaines, []);
});

test("avance simple : un pas par jour de séance, dans la semaine en cours", () => {
  const e = etatCarte({ jours: ["2026-12-07", "2026-12-08", "2026-12-09"], aujourdhui: "2026-12-09" });
  assert.equal(e.pas, 3);
  assert.equal(e.pasDansDecor, 3);
  assert.equal(e.avanceSemaine, 3);
  assert.equal(e.prochainDans, 17);
  assert.equal(e.depart, "2026-12-07");
  assert.equal(e.lundi, "2026-12-07");
});

test("un jour compte une fois, un Set marche comme un tableau, l'avenir est ignoré", () => {
  const e = etatCarte({ jours: new Set(["2026-12-07", "2026-12-08", "2026-12-15"]), aujourdhui: "2026-12-09" });
  assert.equal(e.pas, 2);
  const f = etatCarte({ jours: ["2026-12-07", "2026-12-07T18:00:00", "2026-12-08"], aujourdhui: "2026-12-09" });
  assert.equal(f.pas, 2);
});

test("semaine finie à 1 séance : recul de 2", () => {
  // Semaine du 23/11 tenue (3), semaine du 30/11 à 1 séance, on est le 09/12.
  const jours = [...suite("2026-11-23", 3), "2026-12-01"];
  const e = etatCarte({ jours, aujourdhui: "2026-12-09" });
  assert.equal(e.pas, 4 - 2);
  const s = e.semaines.at(-1);
  assert.equal(s.lundi, "2026-11-30");
  assert.equal(s.seances, 1);
  assert.equal(s.manque, 2);
  assert.equal(s.recul, 2);
  assert.equal(s.pas, 2);
  assert.equal(e.semaines[0].recul, 0);
});

test("semaine à 0 séance mais 2 jours excusés : recul de 1", () => {
  const jours = suite("2026-11-23", 5);           // pas 5
  const excuses = { "2026-12-01": ["malade", ""], "2026-12-02": ["malade", "fièvre"] };
  const e = etatCarte({ jours, excuses, aujourdhui: "2026-12-09" });
  const s = e.semaines.at(-1);
  assert.equal(s.seances, 0);
  assert.equal(s.excuses, 2);
  assert.equal(s.recul, 1);
  assert.equal(e.pas, 4);
});

test("semaine entièrement excusée : aucun recul ; un jour excusé avec séance compte une fois", () => {
  const jours = [...suite("2026-11-23", 5), "2026-12-01"];
  const excuses = Object.fromEntries(suite("2026-11-30", 7).map((d) => [d, ["voyage", ""]]));
  const e = etatCarte({ jours, excuses, aujourdhui: "2026-12-09" });
  const s = e.semaines.at(-1);
  assert.equal(s.seances, 1);
  assert.equal(s.excuses, 6);
  assert.equal(s.compte, 7);
  assert.equal(s.recul, 0);
  assert.equal(e.pas, 6);
});

test("le premier jour connu peut être un jour excusé : on part de son lundi", () => {
  const e = etatCarte({ jours: ["2026-12-08"], excuses: { "2026-11-25": ["blessure", ""] }, aujourdhui: "2026-12-09" });
  assert.equal(e.depart, "2026-11-23");
  assert.equal(e.semaines.length, 2);
  assert.equal(e.pas, 1);                          // les reculs restent bloqués à 0
});

test("plancher : on ne recule jamais sous le premier point du décor atteint", () => {
  // 21 séances en 7 semaines tenues : pas 21, la Forêt atteinte. Puis 2 semaines vides finies (23/11, 30/11).
  const jours = semaines("2026-10-05", 7, 3);
  const e = etatCarte({ jours, aujourdhui: "2026-12-09" });
  assert.equal(e.decor, 1);
  assert.equal(e.pas, 20);
  assert.equal(e.pasDansDecor, 0);
  const vides = e.semaines.slice(-2);
  assert.deepEqual(vides.map((s) => s.manque), [3, 3]);
  assert.deepEqual(vides.map((s) => s.recul), [1, 0]);
});

test("plancher à 0 dans la Prairie", () => {
  const e = etatCarte({ jours: ["2026-10-05"], aujourdhui: "2026-12-09" });
  assert.equal(e.pas, 0);
  assert.equal(e.decor, 0);
});

test("plafond : on s'arrête au pas 119, et la date du bout reste", () => {
  // Tous les jours pendant 130 jours (du 01/06 au 08/10) : 130 séances, mais 119 pas au plus.
  const jours = suite("2026-06-01", 130);
  const e = etatCarte({ jours, aujourdhui: "2026-10-08" });
  assert.equal(e.pas, 119);
  assert.equal(e.decor, 5);
  assert.equal(e.pasDansDecor, 19);
  assert.equal(e.prochainDans, null);
  assert.equal(e.termine, suite("2026-06-01", 119).at(-1));
  assert.match(texteCarte(e), /bout de la carte/);
});

test("au bout, une semaine manquée fait reculer dans le Valhalla, pas en dessous ; termine reste", () => {
  const jours = suite("2026-06-01", 126);          // du lundi 01/06 au dimanche 04/10
  const e = etatCarte({ jours, aujourdhui: "2026-10-14" });
  assert.equal(e.semaines.at(-1).lundi, "2026-10-05");
  assert.equal(e.semaines.at(-1).recul, 3);
  assert.equal(e.pas, 116);
  assert.ok(e.termine);
});

test("la semaine en cours ne fait jamais reculer", () => {
  const jours = suite("2026-11-30", 3);            // semaine du 30/11 tenue
  const e = etatCarte({ jours, aujourdhui: "2026-12-13" });   // dimanche, aucune séance cette semaine
  assert.equal(e.pas, 3);
  assert.equal(e.avanceSemaine, 0);
  assert.equal(e.semaines.length, 1);
  // Le lundi suivant, la semaine du 07/12 est finie : elle fait reculer.
  const f = etatCarte({ jours, aujourdhui: "2026-12-14" });
  assert.equal(f.semaines.at(-1).lundi, "2026-12-07");
  assert.equal(f.pas, 0);
});

test("dates d'atteinte des décors", () => {
  // 3 séances par semaine (lundi, mardi, mercredi) dès le lundi 05/01/2026.
  const jours = semaines("2026-01-05", 30, 3);
  const e = etatCarte({ jours, aujourdhui: "2026-12-09" });
  // Pas 20 : la 20e séance, le mardi de la 7e semaine (17/02) ; pas 40 : la 40e séance, et ainsi de suite.
  assert.equal(e.atteints[0], "2026-01-05");
  assert.equal(e.atteints[1], jours[19]);
  assert.equal(e.atteints[1], "2026-02-17");
  assert.equal(e.atteints[2], jours[39]);
  assert.equal(e.atteints[4], jours[79]);
  assert.equal(e.atteints[5], undefined);
  assert.equal(e.pas, 80);                          // 90 séances, puis des semaines vides jusqu'au plancher du Volcan
  assert.equal(e.decor, 4);
});

test("la date d'atteinte d'un décor ne bouge plus, même après un recul", () => {
  const jours = [...semaines("2026-10-05", 7, 3), ...suite("2026-12-07", 2)];
  const e = etatCarte({ jours, aujourdhui: "2026-12-09" });
  assert.equal(e.atteints[1], jours[19]);
  assert.equal(e.pas, 22);
});

test("passage à l'heure d'hiver : le dimanche 25/10 compte dans la semaine du 19/10", () => {
  const jours = ["2026-10-19", "2026-10-21", "2026-10-25", "2026-10-26"];
  const e = etatCarte({ jours, aujourdhui: "2026-11-02" });
  assert.deepEqual(e.semaines.map((s) => [s.lundi, s.seances, s.recul]), [["2026-10-19", 3, 0], ["2026-10-26", 1, 2]]);
  assert.equal(e.pas, 2);
  assert.equal(e.lundi, "2026-11-02");
  // Et à l'heure d'été (dimanche 29/03).
  const f = etatCarte({ jours: ["2026-03-23", "2026-03-25", "2026-03-29"], aujourdhui: "2026-03-30" });
  assert.deepEqual(f.semaines.map((s) => [s.lundi, s.seances, s.recul]), [["2026-03-23", 3, 0]]);
});

test("le journal ne garde que les 12 dernières semaines finies", () => {
  const e = etatCarte({ jours: semaines("2026-01-05", 40, 3), aujourdhui: "2026-12-09" });
  assert.equal(e.semaines.length, 12);
  assert.equal(e.semaines.at(-1).lundi, "2026-11-30");
});

test("texteCarte", () => {
  assert.equal(texteCarte({ decor: 1, pasDansDecor: 6, prochainDans: 14 }), "Forêt · pas 7 sur 20 · la Toundra dans 14 séances");
  assert.equal(texteCarte({ decor: 2, pasDansDecor: 19, prochainDans: 1 }), "Toundra · pas 20 sur 20 · le Désert dans 1 séance");
  assert.equal(texteCarte({ decor: 5, pasDansDecor: 3, prochainDans: null }), "Valhalla · pas 4 sur 20 · dernier décor");
});

test("bandeauDecors : six cases, les atteintes marquées, la courante cernée", () => {
  const e = etatCarte({ jours: semaines("2026-01-05", 30, 3), aujourdhui: "2026-12-09" });
  const h = bandeauDecors(e);
  assert.equal((h.match(/class="decor[ "]/g) || []).length, 6);
  assert.equal((h.match(/class="decor atteint/g) || []).length, 5);
  assert.equal((h.match(/ courant"/g) || []).length, 1);
  assert.match(h, /Volcan · atteint le \d\d\/\d\d/);
});

test("svgCarte : bien formé, avec le pion, pour chaque décor et chaque point", () => {
  for (let d = 0; d < 6; d++) for (const p of [0, 7, 19]) {
    const s = svgCarte({ decor: d, pasDansDecor: p, prochainDans: d < 5 ? 20 - p : null });
    assert.match(s, /^<svg [^>]*viewBox="0 0 340 4\d\d"/);
    assert.ok(s.endsWith("</svg>"));
    assert.equal((s.match(/<svg/g) || []).length, 1);
    assert.equal((s.match(/class="marqueur"/g) || []).length, 1);
    assert.doesNotMatch(s, /NaN|undefined|Infinity/);
    assert.doesNotMatch(s, /<image|href=|@import/);
    // Les <g> s'ouvrent et se ferment autant.
    assert.equal((s.match(/<g[ >]/g) || []).length, (s.match(/<\/g>/g) || []).length);
    assert.match(s, new RegExp(DECORS[d].nom.toUpperCase()));
  }
});

test("svgCarte : déterministe, et propre à chaque décor", () => {
  const e = etatCarte({ jours: semaines("2026-01-05", 9, 3), aujourdhui: "2026-12-09" });
  assert.equal(svgCarte(e), svgCarte(structuredClone(e)));
  assert.notEqual(svgCarte({ decor: 0, pasDansDecor: 3 }), svgCarte({ decor: 1, pasDansDecor: 3 }));
  // Le pion bouge avec le pas.
  assert.notEqual(svgCarte({ decor: 2, pasDansDecor: 3 }), svgCarte({ decor: 2, pasDansDecor: 4 }));
});

test("la première semaine, entamée un jeudi, ne fait pas reculer ; la suivante oui", () => {
  // Jeudi 2026-11-05 : une séance, puis une seule la semaine d'après.
  const e = etatCarte({ jours: ["2026-11-05", "2026-11-10"], excuses: {}, aujourdhui: "2026-11-20" });
  assert.equal(e.semaines[0].recul, 0);
  assert.equal(e.semaines[0].manque, 0);
  assert.equal(e.semaines[1].manque, 2);
  assert.equal(e.pas, 0);   // 1 + 1 − 2, plancher de la Prairie
});
