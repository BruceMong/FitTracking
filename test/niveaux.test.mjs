import { test } from "node:test";
import assert from "node:assert/strict";
import { BAREMES, PALIERS, noter, niveauExo, seuilsDe, valeurSerie, viserSeuil, niveauxParGroupe, texteNote,
  seriesDeSemaines, trophees, conversion } from "../niveaux.js";

test("barèmes : cinq seuils croissants, trois tranches de poids, rien pour la posture", () => {
  for (const [nom, b] of Object.entries(BAREMES)) {
    assert.ok(["kg", "reps"].includes(b.mesure), nom);
    for (const [lo, hi, s] of b.tranches) {
      assert.ok(lo < hi, nom);
      assert.equal(s.length, 5, nom);
      for (let i = 1; i < 5; i++) assert.ok(s[i] >= s[i - 1], `${nom} ${s}`);
    }
  }
  assert.ok(BAREMES["Développé couché guidé"] && BAREMES["Tractions"] && BAREMES["Presse à cuisses"]);
  assert.equal(BAREMES["Superman"], undefined);
  assert.equal(BAREMES["Flexion du cou sur banc"], undefined);
});

test("tranche : celle qui contient le poids, sinon la plus proche", () => {
  assert.deepEqual(seuilsDe("Développé couché guidé", 80.5), [53, 72, 95, 120, 148]);
  assert.deepEqual(seuilsDe("Développé couché guidé", 60), [36, 52, 72, 94, 119]);
  assert.deepEqual(seuilsDe("Développé couché guidé", 90), [68, 89, 115, 143, 173]);
  assert.deepEqual(seuilsDe("Développé couché guidé", 0), seuilsDe("Développé couché guidé", 80));   // poids inconnu : 80
  assert.equal(seuilsDe("Inconnu", 80), null);
});

test("note : interpolée entre les seuils, bornée à 1 et 5", () => {
  const s = [10, 20, 30, 40, 50];
  assert.deepEqual(noter(5, s), { note: 1, palier: 0, progression: 0, suivant: 1 });
  assert.deepEqual(noter(10, s), { note: 1, palier: 0, progression: 0, suivant: 1 });
  assert.equal(noter(15, s).note, 1.5);
  assert.deepEqual(noter(30, s), { note: 3, palier: 2, progression: 0, suivant: 3 });
  assert.deepEqual(noter(50, s), { note: 5, palier: 4, progression: 1, suivant: null });
  assert.deepEqual(noter(80, s), { note: 5, palier: 4, progression: 1, suivant: null });
});

test("couché guidé : disques d'un côté × 2 + la barre, puis Epley", () => {
  assert.equal(conversion("Développé couché guidé").vers(30), 75);
  assert.equal(valeurSerie("Développé couché guidé", 30, 6), 90);
  assert.equal(Math.round(valeurSerie("Développé couché guidé", 30, 13)), 105);   // au-delà de 12, la série compte pour 12
  assert.equal(valeurSerie("Curl biceps", 10, 10), 10 * (1 + 10 / 30));   // haltère : la charge telle quelle
  const n = niveauExo("Développé couché guidé", [[30, 6], [30, 5], [20, 10]], 80.5);
  assert.equal(n.valeur, 90);
  assert.equal(n.palier, 1);
  assert.equal(texteNote(n.note), "Novice 2,8");
});

test("poids du corps : les répétitions de la meilleure série", () => {
  const n = niveauExo("Tractions", [[0, 6], [0, 4], [null, 7]], 80.5);
  assert.equal(n.mesure, "reps");
  assert.equal(n.valeur, 7);
  assert.equal(PALIERS[n.palier], "Novice");
  assert.equal(niveauExo("Tractions", [], 80), null);
  assert.equal(niveauExo("Développé couché guidé", [[0, 8]], 80), null);   // sans charge : rien à noter
});

test("viser le palier suivant : la charge notée comme Bruce la note, au demi-kilo supérieur", () => {
  assert.deepEqual(viserSeuil("Développé couché guidé", 95, 6), { charge: 32.5, reps: 6 });   // (95/1,2 − 15)/2 = 32,08
  assert.deepEqual(viserSeuil("Curl biceps", 22, 12), { charge: 16, reps: 12 });            // 22/1,4 = 15,71 → 16
  assert.deepEqual(viserSeuil("Tractions", 13, 6), { reps: 13 });
});

test("par groupe : moyenne des notes du groupe principal", () => {
  const g = niveauxParGroupe({ a: { note: 2 }, b: { note: 3 }, c: { note: 4 }, d: null }, (n) => ({ a: "pecs", b: "pecs", c: "dos" })[n]);
  assert.deepEqual(g, { pecs: { note: 2.5, n: 2 }, dos: { note: 4, n: 1 } });
});

test("série de semaines : un jour excusé compte, une semaine courte casse la série", () => {
  // Semaines du 2026-11-02, 09, 16 tenues (la 2e avec un jour excusé), 23 à 2 séances, 30 tenue.
  const jours = ["2026-11-02", "2026-11-04", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-16", "2026-11-17", "2026-11-18",
    "2026-11-23", "2026-11-25", "2026-11-30", "2026-12-01", "2026-12-02"];
  const ex = { "2026-11-12": ["malade", ""] };
  const s = seriesDeSemaines(jours, ex, "2026-12-03");
  assert.equal(s.longueur, 3);
  assert.equal(s.dates[3], "2026-11-22");
  assert.equal(s.dates[1], "2026-11-08");
});

test("trophées : séances datées du jour où le cap est passé, muscles et carte", () => {
  const jours = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const t = trophees({ jours, excuses: {}, aujourdhui: "2026-12-01", groupes: { pecs: 2.8, dorsaux: 4.1 },
    atteints: { 0: "2026-11-01", 1: "2026-11-20" }, decors: ["Prairie", "Forêt", "Toundra"] });
  const de = (id) => t.find((x) => x.id === id);
  assert.equal(de("seances-10").obtenu, true);
  assert.equal(de("seances-10").date, "2026-11-10");
  assert.equal(de("seances-50").avance, "12/50");
  assert.equal(de("decor-1").obtenu, true);
  assert.equal(de("decor-2").obtenu, false);
  assert.equal(de("tous-1").obtenu, true);       // tout au moins Novice
  assert.equal(de("tous-2").obtenu, false);
  assert.equal(de("confirme-dorsaux").obtenu, true);
  assert.equal(de("confirme-pecs").avance, "Novice 2,8");
});
