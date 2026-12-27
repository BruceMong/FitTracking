// Importe les modèles 3D des exercices (modeles.js, MODELES) depuis une copie de TalktoFit 3D Exercises :
//   git clone https://github.com/cihataykas/talktofit-3d-exercises.git <copie> && (cd <copie> && npm ci --ignore-scripts)
//   node outils/modeles-3d.mjs <copie>
// Écrit trois/ : lecteur.js (leur lecteur web et three.js, en un fichier), data/ (corps masculin seulement, compressé),
// catalogue.js (muscles, erreurs et fichiers de chaque modèle) et LICENCES.txt. Met à jour le nom du cache dans sw.js :
// il suit le contenu, donc le téléphone ne retélécharge les modèles que s'ils ont changé.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MODELES, MUSCLES_3D, ERREURS_3D } from "../modeles.js";

const RACINE = fileURLToPath(new URL("../", import.meta.url));
const src = resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("Usage : node outils/modeles-3d.mjs <copie de talktofit-3d-exercises>"); process.exit(1); }
const sortie = join(RACINE, "trois"), data = join(src, "data");
const ecrire = (nom, contenu) => { const f = join(sortie, nom); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, contenu); };

// Le catalogue : seulement nos modèles.
const tout = new Map(JSON.parse(readFileSync(join(data, "catalog.json"), "utf8")).map((x) => [x.id, x]));
const catalogue = {}, fichiers = new Set(), manque = [];
for (const id of [...new Set(Object.values(MODELES))].sort()) {
  const x = tout.get(id);
  if (!x) { manque.push(`modèle inconnu : ${id}`); continue; }
  const b = readFileSync(join(data, `clips/${id}-male.bin`));
  const h = JSON.parse(b.subarray(8, b.readUInt32LE(4)).toString());
  const equip = [...new Set([h.prop, h.stationary, ...(h.pieces || []).map((p) => p[0]), ...(h.rigid || [])].filter(Boolean))];
  const f = [`clips/${id}-male.bin`, ...[`rigs/${h.rig}`, ...equip.map((e) => `equipment/${e}`)].flatMap((e) => [`${e}.json`, `${e}.bin`])];
  f.forEach((y) => fichiers.add(y));
  for (const m of x.muscles) if (!MUSCLES_3D[m.name]) manque.push(`muscle à traduire : ${m.name}`);
  for (const m of x.mistakes) if (!ERREURS_3D[m.label]) manque.push(`erreur à traduire : ${m.label} (${id})`);
  catalogue[id] = { muscles: x.muscles.map((m) => [m.name, m.share]), erreurs: x.mistakes.map((m) => [m.id, m.region, m.label]), fichiers: f };
}
if (manque.length) { console.error([...new Set(manque)].join("\n")); process.exit(1); }
const dejaLa = (() => { try { return readdirSync(join(sortie, "data"), { recursive: true }).filter((f) => /\.\w+$/.test(f)); } catch { return []; } })();
for (const f of fichiers) ecrire(`data/${f}.gz`, gzipSync(readFileSync(join(data, f)), { level: 9 }));
ecrire("data/skins/male.jpg", readFileSync(join(data, "skins/male.jpg")));
const enTrop = dejaLa.filter((f) => f !== "skins/male.jpg" && !fichiers.has(f.replace(/\.gz$/, "")));
if (enTrop.length) console.warn(`À retirer à la main, plus utilisés :\n${enTrop.join("\n")}`);
ecrire("catalogue.js", `// Écrit par outils/modeles-3d.mjs : ne pas corriger à la main.\nexport const CATALOGUE = ${JSON.stringify(catalogue, null, 1)};\n`);

// Le lecteur : le leur, tel quel, sauf la lecture des fichiers (les nôtres sont compressés).
const AVANT = "const response = await fetch(url, { signal })";
const { rolldown } = await import(pathToFileURL(createRequire(join(src, "package.json")).resolve("rolldown")).href);
let remplace = false;
const paquet = await rolldown({
  input: join(src, "web/src/player/index.ts"),
  plugins: [{ name: "gz", transform(code, id) {
    if (!id.endsWith("player/asset.ts")) return null;
    if (!code.includes(AVANT)) throw new Error("asset.ts a changé : adapter la lecture des fichiers compressés");
    remplace = true;
    return { code: code.replace(AVANT, "const brut = await fetch(url + '.gz', { signal })\n  const response = brut.ok ? new Response(brut.body!.pipeThrough(new DecompressionStream('gzip'))) : brut"), moduleType: "ts" };
  } }],
});
const { output } = await paquet.generate({ format: "esm", minify: true });
if (!remplace || output.length !== 1) throw new Error("lecteur mal construit");
ecrire("lecteur.js", `// TalktoFit 3D Exercises et three.js, licences MIT : voir LICENCES.txt. Écrit par outils/modeles-3d.mjs.\n${output[0].code}`);
ecrire("LICENCES.txt", [["TalktoFit 3D Exercises — https://github.com/cihataykas/talktofit-3d-exercises", "LICENSE"],
  ["gym3d (machines, bancs, poulies) — https://github.com/devteamdrew/gym3d", "data/equipment/gym3d-LICENSE.txt"],
  ["three.js — https://github.com/mrdoob/three.js", "node_modules/three/LICENSE"]]
  .map(([t, f]) => `${t}\n\n${readFileSync(join(src, f), "utf8").trim()}\n`).join("\n----------------------------------------\n\n"));

// Le nom du cache suit le contenu de trois/.
export function empreinte(dossier) {
  const h = createHash("sha256");
  for (const f of readdirSync(dossier, { recursive: true }).filter((x) => /\.\w+$/.test(x)).sort()) h.update(f).update(readFileSync(join(dossier, f)));
  return h.digest("hex").slice(0, 10);
}
const sw = join(RACINE, "sw.js"), texte = readFileSync(sw, "utf8"), e = empreinte(sortie);
if (!/^const MODELES = "carnet-3d-\w+";/m.test(texte)) throw new Error("sw.js : constante MODELES introuvable");
writeFileSync(sw, texte.replace(/^const MODELES = "carnet-3d-\w+";/m, `const MODELES = "carnet-3d-${e}";`));
console.log(`${Object.keys(catalogue).length} modèles, ${fichiers.size + 1} fichiers, cache carnet-3d-${e}`);
