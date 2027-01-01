// Revue du 2026-12-31, onglets Progrès et Santé : dates, unités, échelles, contexte de la veille.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargerCarnet } from "./banc.mjs";
import { ctxPush, DC, TRI, JOUR } from "./fixtures.mjs";
import { texteNote, e1rm as e1rmNiveaux } from "../niveaux.js";

const CIBLES = { sommeil: 480, pas: 8000, seances: 4, intensif: 150 };
const ROUTINE = [{ cle: "seance", titre: "séance", detail: "pull fait aujourd'hui", auto: false }, { cle: "pas", titre: "8 000 pas", detail: "9 000 pour l'instant (montre)", auto: true },
  { cle: "posture", titre: "posture", detail: "tapis", auto: false }];
const ctxSante = { ...ctxPush, aujourdhui: JOUR, jours: [], sante: { jour: JOUR, alertes: [], objectifs: [], routine: ROUTINE, cibles: CIBLES } };
const charger = (ctx, plus = {}, options = {}) => chargerCarnet({ stockage: { "carnet:ctx": ctx, "carnet:cle": "cle-essai", ...plus }, ...options });
const seance = (jour, nom, series) => ({ [`carnet:seance:${jour}`]: { doc: { jour, type: "push", exos: [{ nom, series }], note: "", maj: `${jour}T15:00:00.000Z` }, sale: false } });

test("objectif atteint : la date du PC (JJ/MM/AAAA) se lit", async () => {
  const b = await charger({ ...ctxSante, sante: { ...ctxSante.sante, objectifs: [{ texte: "10 tractions", fait: true, le: "07/12/2026" }, { texte: "Courir", fait: true, le: "2026-12-08" }] } },
    { "carnet:replie": { objectifs: false } });
  const h = b.json("sante()");
  assert.match(h, /atteint le 07\/12</);
  assert.match(h, /atteint le 08\/12</);
});

test("trophées : une course compte comme une séance, comme sur la tuile et la carte", async () => {
  const sem = ["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"], plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
  const b = await charger({ ...ctxSante, muscu_jours: Object.fromEntries(sem.flatMap((l) => [[l, { type: "push", series: 9 }], [plus(l, 2), { type: "pull", series: 9 }]])),
    courses: sem.map((l) => [plus(l, 4), 5, 30]) });
  const t = b.json("listeTrophees()");
  assert.equal(t.find((x) => x.id === "semaines-4").obtenu, true);
  assert.equal(t.find((x) => x.id === "seances-10").obtenu, true);
});

test("trophées : rien n'est noté vu avant le premier contexte, donc pas de pluie ensuite", async () => {
  const b = await chargerCarnet({ stockage: { "carnet:cle": "cle-essai" } });
  b.evaluer("annoncerTrophees(listeTrophees())");
  assert.equal(b.stockage()["carnet:trophees-vus"], undefined);
});

test("contexte de la veille : repas, séance et pas d'hier ne passent pas pour ceux du jour", async () => {
  const hier = "2026-11-08";   // dimanche : la semaine a changé aussi
  const b = await charger({ ...ctxSante, aujourdhui: hier, sante: { ...ctxSante.sante, jour: hier, seances_semaine: 3, intensif_semaine: 71 },
    repas: { cibles: { kcal: 2600 }, jour: [{ id: "a1", t: "20:30", plats: [{ nom: "raclette", kcal: 2250 }], kcal: 2250, proteines: 90 }], semaine: [] } }, { "carnet:replie": { nuit: false } });
  const h = b.json("sante()");
  assert.doesNotMatch(h, /raclette|2250/);
  assert.doesNotMatch(h, /pull fait|9 000 pour l'instant/);
  assert.match(h, /data-routine="posture"/);           // la routine se coche quand même, sans réseau
  assert.doesNotMatch(h, /data-routine="pas" disabled/);
  assert.match(h, /0 \/ 4</);
  assert.match(h, /0 \/ 150/);
});
test("contexte de la veille, même semaine : les compteurs de la semaine restent", async () => {
  const b = await charger({ ...ctxSante, aujourdhui: JOUR, sante: { ...ctxSante.sante, seances_semaine: 1, intensif_semaine: 71 } }, { "carnet:replie": { nuit: false } },
    { maintenant: "2026-11-10T07:00:00+01:00" });
  assert.match(b.json("sante()"), /71 \/ 150/);
});

test("durées et allures : jamais 60 minutes ni 60 secondes", async () => {
  const b = await charger({ ...ctxSante, courses: [["2026-11-05", 10, 59.97]] }, { "carnet:replie": { "p-course": false } });
  assert.equal(b.json("hm(299.7)"), "5h00");
  assert.equal(b.json("hm(65)"), "1h05");
  assert.match(b.json("progres()"), /dernière 6'00/);
});

test("niveau : le chiffre ne dépasse pas le palier écrit à côté", () => {
  assert.equal(texteNote(1.98), "Débutant 1,9");
  assert.equal(texteNote(2), "Novice 2");
  assert.equal(texteNote(2.3), "Novice 2,3");
});

test("dette de sommeil : le nombre de nuits connues, pas toujours 7", async () => {
  const b = await charger({ ...ctxSante, sante: { ...ctxSante.sante, coucher_conseil: "23:00", dette: 246, nuits: 3 } });
  assert.match(b.json("sante()"), /dette 4h06 sur 3 nuits/);
});

test("plus de 12 répétitions : la série compte pour 12, elle n'efface plus la séance", async () => {
  assert.equal(e1rmNiveaux(25.5, 13), e1rmNiveaux(25.5, 12));
  const b = await charger({ ...ctxSante, progres: { [TRI]: [["2026-11-01", 25.5, 0, [[25.5, 15], [25.5, 15]]]] } }, seance("2026-11-05", TRI, [{ c: 25.5, r: 13 }]));
  const su = b.json("progresExos()")[TRI];
  assert.deepEqual(su.pts.map((p) => p[0]), ["2026-11-01", "2026-11-05"]);
});

test("tenue : des secondes dans Progrès, jamais comparées à des répétitions", async () => {
  const b = await charger(ctxSante, { ...seance("2026-11-03", "Chaise au mur", [{ c: 0, r: 12 }]), ...seance("2026-11-04", "Chaise au mur", [{ c: 0, r: 30, u: "s" }]),
    ...seance("2026-11-06", "Chaise au mur", [{ c: 0, r: 45, u: "s" }, { c: 0, r: 40, u: "s" }]) });
  b.evaluer(`exoGraphe = "Chaise au mur"`);
  const su = b.json("progresExos()")["Chaise au mur"], h = b.json("listeExos(progresExos())");
  assert.equal(su.pts.length, 2);
  assert.match(h, /45 s, 40 s/);
  assert.match(h, /<b>45 s<\/b>/);
  assert.doesNotMatch(h, /reps|pdc/);
});

test("miniatures : l'échelle part du minimum, une variation se voit ; un écart infime reste petit", async () => {
  const b = await charger(ctxSante), n = (v) => b.json(`piles(${JSON.stringify(v)}, "hausse")`).split("</span>").slice(0, v.length).map((x) => x.split("<i>").length - 1);
  assert.deepEqual(n([40, 45, 50]), [3, 7, 12]);
  assert.deepEqual(n([50, 50]), [12, 12]);
  const [a, c] = n([50, 50.5]);
  assert.ok(c - a <= 1);
});

test("courbes de Santé : sous 4 mesures, les valeurs ; au-delà, l'axe va de la première à la dernière", async () => {
  const j = (d, sommeil) => ({ j: d, sommeil });
  const o = { "carnet:replie": { courbes: false } };
  const peu = (await charger({ ...ctxSante, jours: [j("2026-10-12", 400), j("2026-10-13", 430), j("2026-10-14", 445)] }, o)).json("sante()");
  const g = peu.slice(peu.indexOf("<h4>Sommeil"), peu.indexOf("<h4>VFC"));
  assert.doesNotMatch(g, /<svg/);
  assert.match(g, /12\/10.*6h40.*14\/10.*7h25/s);
  const assez = (await charger({ ...ctxSante, jours: [12, 13, 14, 15, 20].map((d) => j(`2026-10-${d}`, 400 + d)) }, o)).json("sante()");
  const s = assez.slice(assez.indexOf("<h4>Sommeil"), assez.indexOf("<h4>VFC"));
  assert.match(s, />12\/10<\/text>.*>20\/10<\/text>/s);
});

test("vidéo : un échec réseau ne la marque pas absente, une réponse vide si", async () => {
  const b = await charger(ctxSante);
  b.evaluer(`var essais = 0; api = async () => { essais++; throw new Error("réseau"); };`);
  await b.evaluer(`videoDe("x1")`);
  assert.equal(b.json(`videosAbsentes.has("x1")`), false);
  b.evaluer(`api = async () => null;`);
  await b.evaluer(`videoDe("x1")`);
  assert.equal(b.json(`videosAbsentes.has("x1")`), true);
});

test("semaine : le lundi est juste même loin de Paris", async () => {
  const b = await charger(ctxSante);
  assert.equal(b.json(`lundiDuJour("2027-01-04")`), "2027-01-04");
  assert.equal(b.json(`lundiDuJour("2027-01-03")`), "2026-12-28");
});
