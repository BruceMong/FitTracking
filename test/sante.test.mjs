// L'onglet Santé : la journée d'abord, le reste en sections repliables (état gardé dans carnet:replie).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { ctxPush, JOUR } from "./fixtures.mjs";

// Un contexte avec un bloc santé minimal : sans lui, l'onglet n'affiche qu'un message d'attente.
const RAPPORT = "# Rapport\n\n## En bref\nUne semaine tenue.\n\n## Indicateurs\n| Mesure | Valeur |\n|---|---|\n| Séances | 3 |\n\n## Détail\nTexte.\n";
const ctxSante = {
  ...ctxPush,
  jours: [],
  sante: { alertes: [], objectifs: [{ texte: "Marcher 8000 pas", fait: false }], cibles: { sommeil: 480, pas: 8000, seances: 4, intensif: 150 } },
  rapports: [{ jour: "2026-11-08", md: RAPPORT }],
};
const avecSante = (plus = {}) => ({ "carnet:ctx": ctxSante, ...plus });

test("santé : sections dans l'ordre, courbes repliées par défaut", async () => {
  const b = await chargerCarnet({ stockage: avecSante() });
  const h = b.json("sante()");
  const ids = [...h.matchAll(/data-replie="([\w-]+)"/g)].map((m) => m[1]).filter((x) => x !== "rapport-tableau");
  assert.deepEqual(ids, ["aujourdhui", "repas", "nuit", "rapport", "corps", "objectifs", "courbes"]);
  assert.doesNotMatch(h, /class="carte graphe"/);
});
test("santé : poids et photos dans leur section, qui dit ce qui est dû même repliée ; plus de carte épaule (guérie, 2026-11-12)", async () => {
  const b = await chargerCarnet({ stockage: avecSante() });
  assert.match(b.json("sante()"), /data-replie="corps" aria-expanded="false"/);   // repliée d'office
  b.evaluer(`basculerReplie("corps")`);
  const h = b.json("sante()");
  for (const t of ["<b>Poids</b>", "Photos de suivi"]) assert.match(h, new RegExp(t));
  assert.match(h, /Poids, taille et photos <small class="alerte du">pesée, photos à faire<\/small>/);
  b.evaluer(`basculerReplie("corps")`);
  const r = b.json("sante()");
  assert.match(r, /pesée, photos à faire/);
  assert.doesNotMatch(r, /data-poids-ok|Photos de suivi/);
  const aJour = await chargerCarnet({ stockage: { "carnet:ctx": { ...ctxSante, pesees: [[JOUR, 80]], photo_derniere: JOUR } } });
  assert.doesNotMatch(aJour.json("sante()"), /à faire/);
  assert.doesNotMatch(h, /Épaule droite|data-douleur/);
});
test("santé : une section dépliée le reste", async () => {
  const b = await chargerCarnet({ stockage: avecSante() });
  b.evaluer(`basculerReplie("courbes")`);
  assert.equal(b.stockage()["carnet:replie"].courbes, false);
  assert.match(b.json("sante()"), /class="carte graphe"/);
});
test("santé : une section ouverte se replie, et le tableau du rapport est replié d'office", async () => {
  const b = await chargerCarnet({ stockage: avecSante() });
  assert.doesNotMatch(b.json("sante()"), /Une semaine tenue/);
  b.evaluer(`basculerReplie("rapport")`);
  assert.match(b.json("sante()"), /Une semaine tenue/);
  assert.doesNotMatch(b.json("sante()"), /rp-ind/);
  b.evaluer(`basculerReplie("rapport-tableau")`);
  assert.match(b.json("sante()"), /rp-ind/);
  b.evaluer(`basculerReplie("aujourdhui")`);
  const h = b.json("sante()");
  assert.equal(b.stockage()["carnet:replie"].aujourdhui, true);
  assert.doesNotMatch(h, /data-ressenti/);
});
test("santé : le poids se note depuis l'onglet", async () => {
  const b = await chargerCarnet({ stockage: avecSante({ "carnet:cle": "cle-essai" }) });
  b.evaluer(`onglet = "sante"; dessiner()`);
  b.evaluer(`document.querySelector("#poids").value = "78,4"`);
  b.clic({}, ["data-poids-ok"]);
  assert.equal(b.json("seanceDuJour().poids"), 78.4);
  b.clic({ replie: "aujourdhui" });
  assert.equal(b.stockage()["carnet:replie"].aujourdhui, true);
});
test("santé : la composition de la balance dans la carte Poids et les courbes", async () => {
  const ctx = { ...ctxSante, pesees: [["2026-12-01", 84.25]],
    composition: [["2026-10-27", 27, 35, "07:40", 54, 5.2, 26.5], ["2026-11-15", 26.8, 35.2, "07:30", 54, 5.2, 26.4], ["2026-12-01", 26.3, 35.4, "13:22", 53.8, 5.2, 26.3]] };
  const b = await chargerCarnet({ stockage: { "carnet:ctx": ctx, "carnet:replie": { corps: false } } });
  const h = b.json("sante()");
  for (const t of ["<span>graisse</span><b>26,3 % <small class=\"sous\">−0,7", "<span>muscle</span><b>35,4 kg <small class=\"sous\">\\+0,4",
    "<span>eau</span><b>53,8 %", "<span>os</span><b>5,2 kg", "<span>IMC</span><b>26,3"]) assert.match(h, new RegExp(t));
  assert.match(h, /à 13:22 · <span class="alerte">à refaire le matin à jeun/);
  b.evaluer(`basculerReplie("courbes")`);
  const c = b.json("sante()");
  for (const t of ["Masse grasse", "Muscle squelettique", "Eau", "Masse osseuse", "IMC"]) assert.match(c, new RegExp(`<h4>${t}</h4>`));
});
test("santé : sans balance, ni ligne de composition ni courbes", async () => {
  const b = await chargerCarnet({ stockage: { "carnet:ctx": ctxSante } });
  b.evaluer(`basculerReplie("courbes")`);
  assert.doesNotMatch(b.json("sante()"), /Masse grasse|balance du/);
});

test("progrès : les résultats de la balance (dernière pesée, écarts, courbes) ; rien sans balance", async () => {
  const ctx = { ...ctxSante, pesees: [["2026-12-01", 84.25]],
    composition: [["2026-10-27", 27, 35, "07:40", 54, 5.2, 26.5], ["2026-11-15", 26.8, 35.2, "07:30", 54, 5.2, 26.4], ["2026-12-01", 26.3, 35.4, "07:22", 53.8, 5.2, 26.3]] };
  const b = await chargerCarnet({ stockage: { "carnet:ctx": ctx } });
  // Repliée par défaut (les mêmes courbes sont dans Santé) : l'intertitre seul, puis la section ouverte.
  assert.match(b.json("progres()"), /data-replie="p-corps" aria-expanded="false"/);
  assert.doesNotMatch(b.json("progres()"), /<b>Balance<\/b>/);
  b.evaluer(`basculerReplie("p-corps")`);
  const h = b.json("progres()");
  assert.match(h, /<b>Balance<\/b> <span class="sous">84,25 kg/);
  for (const t of ["<span>graisse</span><b>26,3 %", "<span>muscle</span><b>35,4 kg", "<h4>Masse grasse</h4>", "<h4>Muscle squelettique</h4>", "<h4>Poids</h4>"])
    assert.match(h, new RegExp(t));
  const sans = await chargerCarnet({ stockage: { "carnet:ctx": ctxSante } });
  assert.doesNotMatch(sans.json("progres()"), /<b>Balance<\/b>|p-corps/);
});

test("repas : la dépense de la montre (dernier jour complet, moyenne, écart de la cible, bilan si le jour est noté)", async () => {
  const ctx = { ...ctxSante, jours: [{ j: "2026-11-07", kcal: 2600, kcal_actif: 300 }, { j: "2026-11-08", kcal: 3000, kcal_actif: 700 }, { j: JOUR, kcal: 900 }],
    repas: { cibles: { kcal: 2600, proteines: 145 }, jour: [], semaine: [["2026-11-08", 2500, 140, 3]] } };
  const b = await chargerCarnet({ stockage: { "carnet:ctx": ctx } });
  const h = b.json("carteRepas()");
  assert.match(h, /Dépensé le 08\/11 <small class="sous">montre, dont 700 en bougeant<\/small><\/span><b>3000 kcal/);
  assert.match(h, /Dépense moyenne <small class="sous">2 derniers jours<\/small><\/span><b>2800 kcal/);   // sans aujourd'hui
  assert.match(h, /Bilan du 08\/11[^]*?<b>−500 kcal/);
  assert.match(h, /Ta cible[^]*?<b>−200 kcal/);
  const sans = await chargerCarnet({ stockage: { "carnet:ctx": ctxSante } });
  assert.doesNotMatch(sans.json("carteRepas()"), /Dépense moyenne/);
});

test("santé : le résumé en tête (nuit, forme, coucher, routine), la routine avant le ressenti, pas de tuile sans mesure", async () => {
  const ctx = { ...ctxSante,
    jours: [{ j: "2026-11-08", sommeil: 400, score: 70, vfc: 45, vfc_bas: 40, vfc_haut: 49, bb: 62, bb_min: 12, fc: 55 }, { j: JOUR, pas: 3200 }],
    sante: { ...ctxSante.sante, jour: JOUR, journal: { Fait: ["posture"] }, coucher_conseil: "22:45", dette: 300, nuits: 5, fc30: 54,
      routine: [{ cle: "posture", titre: "posture" }, { cle: "pas", titre: "8 000 pas" }], ressenti: [] } };
  const b = await chargerCarnet({ stockage: { "carnet:ctx": ctx } });
  assert.match(b.json("sante()"), /data-replie="nuit" aria-expanded="false"/);   // résumée dans les tuiles : repliée d'office
  b.evaluer(`basculerReplie("nuit")`);
  const h = b.json("sante()");
  const tete = h.slice(0, h.indexOf("data-replie"));
  for (const t of ["Nuit</div>\\s*<div class=\"t-val\">6h40", "hier · score 70 · cible 8h00<", "Body Battery</div>\\s*<div class=\"t-val\">62", "min 12 · hier",
    "Au lit ce soir</div>\\s*<div class=\"t-val\">22:45", "dette 5h00 sur 5 nuits</div><div class=\"t-alerte rouge\"><i class=\"pastille rouge\"></i>à surveiller de près", "Routine du jour</div>\\s*<div class=\"t-val\">1<small> / 2", "3[\\s\\u202f]200 / 8[\\s\\u202f]000 pas"])
    assert.match(tete, new RegExp(t));
  assert.ok(h.indexOf("<b>Routine du jour</b>") < h.indexOf("<b>Ressenti du jour</b>"));
  assert.match(h, /FC au repos/);
  assert.match(h, /VFC \(récupération\)<\/div>\s*<div class="t-val">45/);
  // Rien n'est dit deux fois : la Body Battery, la dette et l'heure du coucher sont dans les tuiles du haut.
  for (const t of ["Body Battery</div>", "22:45", "5h00"]) assert.equal(h.split(t).length - 1, 1, t);
  assert.doesNotMatch(h, /SpO2|Respiration|Stress|14 jours, noté ici/);
});
