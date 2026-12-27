import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FICHES } from "../fiches.js";
import { MODELES, NOTES_3D, MUSCLES_3D, ERREURS_3D } from "../modeles.js";
import { CATALOGUE } from "../trois/catalogue.js";

const RACINE = fileURLToPath(new URL("../", import.meta.url)), TROIS = join(RACINE, "trois");

test("chaque modèle 3D vise une fiche existante et un modèle importé, muscles et erreurs traduits", () => {
  for (const [nom, id] of Object.entries(MODELES)) {
    assert.ok(FICHES[nom], `fiche inconnue : ${nom}`);
    assert.ok(CATALOGUE[id], `modèle non importé : ${id}`);
    for (const [m] of CATALOGUE[id].muscles) assert.ok(MUSCLES_3D[m], m);
    for (const [, , e] of CATALOGUE[id].erreurs) assert.ok(ERREURS_3D[e], e);
  }
  for (const nom of Object.keys(NOTES_3D)) assert.ok(MODELES[nom], `note sans modèle : ${nom}`);
});

test("chaque fichier de modèle est dans le dépôt et se décompresse, aucun n'est en trop", () => {
  const voulus = new Set(["skins/male.jpg"]);
  for (const [id, m] of Object.entries(CATALOGUE)) for (const f of m.fichiers) voulus.add(`${f}.gz`), assert.ok(existsSync(join(TROIS, "data", `${f}.gz`)), `${id} : ${f}`);
  for (const f of voulus) if (f.endsWith("-male.bin.gz") && f.startsWith("clips/")) assert.equal(gunzipSync(readFileSync(join(TROIS, "data", f))).subarray(0, 4).toString(), "TTF1", f);
  const la = readdirSync(join(TROIS, "data"), { recursive: true }).filter((f) => /\.\w+$/.test(f));
  assert.deepEqual(la.filter((f) => !voulus.has(f)), []);
});

test("sw.js : le cache des modèles suit le contenu de trois/ et survit aux versions", () => {
  const h = createHash("sha256");
  for (const f of readdirSync(TROIS, { recursive: true }).filter((x) => /\.\w+$/.test(x)).sort()) h.update(f).update(readFileSync(join(TROIS, f)));
  const sw = readFileSync(join(RACINE, "sw.js"), "utf8");
  assert.equal(sw.match(/^const MODELES = "carnet-3d-(\w+)";/m)?.[1], h.digest("hex").slice(0, 10), "relancer outils/modeles-3d.mjs");
  assert.match(sw, /k !== MODELES/);
});

test("les licences des modèles, des machines et de three.js accompagnent les fichiers", () => {
  const t = readFileSync(join(TROIS, "LICENCES.txt"), "utf8");
  for (const x of ["Mustafa Cihat Aykaş", "devteamdrew", "three.js authors"]) assert.ok(t.includes(x), x);
});
