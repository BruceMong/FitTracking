import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// outils/videos-deposer.mjs lancé pour de vrai (processus à part), contre un faux PostgREST local : jamais la vraie
// base. HOME pointe sur un dossier jetable qui porte une fausse clé (~/.config/carnet/cle).
const SCRIPT = fileURLToPath(new URL("../outils/videos-deposer.mjs", import.meta.url));
const PUBLIQUE = readFileSync(new URL("../app.js", import.meta.url), "utf8").match(/^const PUBLIQUE = "([^"]+)";$/m)[1];
const CLE = "cle-videos-essai-0123456789";

// Un faux serveur : `enBase` (id → base64) tient lieu de table, chaque appel est noté ; `refus` force une erreur
// PostgREST pour une fonction ou un id donnés.
async function fauxServeur({ enBase = {}, refus = {} } = {}) {
  const appels = [];
  const table = new Map(Object.entries(enBase));
  const serveur = createServer((req, res) => {
    let corps = "";
    req.on("data", (c) => (corps += c));
    req.on("end", () => {
      const fonction = req.url.replace(/^\/rest\/v1\/rpc\//, "");
      const params = JSON.parse(corps || "{}");
      appels.push({ fonction, params, apikey: req.headers.apikey, type: req.headers["content-type"], methode: req.method });
      const repondre = (statut, json) => { res.writeHead(statut, { "Content-Type": "application/json" }); res.end(JSON.stringify(json)); };
      const r = refus[fonction] ?? refus[params.p_id];
      if (r) return repondre(r.statut, { code: r.code, message: r.message });
      if (params.p_cle !== CLE) return repondre(401, { code: "28000", message: "clé refusée" });
      if (fonction === "carnet_videos_liste") {
        return repondre(200, [...table].sort().map(([id, d]) => ({ id, maj: "2026-12-09T10:00:00+00:00", taille: d.length })));
      }
      if (fonction === "carnet_video_deposer") {
        table.set(params.p_id, params.p_donnees);
        return repondre(200, "2026-12-09T10:00:01+00:00");
      }
      repondre(404, { code: "PGRST202", message: "fonction inconnue" });
    });
  });
  await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok));   // port libre choisi par le système
  const { port } = serveur.address();
  assert.ok(port !== 9222 && port !== 9333);
  return { url: `http://127.0.0.1:${port}/rest/v1/rpc/`, appels, table, fermer: () => new Promise((ok) => serveur.close(ok)) };
}

// Un HOME jetable avec la clé, et un dossier de vidéos (nom → contenu) ; effacés à la fin des tests.
const jetables = [];
after(() => { for (const d of jetables) rmSync(d, { recursive: true, force: true }); });
function bac(videos, { cle = CLE } = {}) {
  const racine = mkdtempSync(join(tmpdir(), "videos-deposer-"));
  jetables.push(racine);
  if (cle != null) {
    mkdirSync(join(racine, ".config/carnet"), { recursive: true });
    writeFileSync(join(racine, ".config/carnet/cle"), cle + "\n");
  }
  const dossier = join(racine, "videos");
  mkdirSync(dossier);
  for (const [nom, contenu] of Object.entries(videos)) writeFileSync(join(dossier, nom), contenu);
  return { home: racine, dossier };
}

function lancer(args, { home, url }) {
  return new Promise((ok) => {
    execFile(process.execPath, [SCRIPT, ...args], { env: { HOME: home, CARNET_URL_API: url, PATH: process.env.PATH } },
      (erreur, stdout, stderr) => ok({ code: erreur ? erreur.code : 0, stdout, stderr }));
  });
}

const b64 = (s) => Buffer.from(s).toString("base64");

test("videos-deposer : envoie ce qui manque ou a changé de taille, laisse le reste", async () => {
  const s = await fauxServeur({ enBase: { "lat-pulldown": b64("ancienne"), "dumbbell-curl": b64("curl-v1") } });
  try {
    const { home, dossier } = bac({
      "lat-pulldown.mp4": "nouvelle-plus-longue",    // taille changée
      "dumbbell-curl.mp4": "curl-v2",                // même taille : à jour
      "pull-up.mp4": "traction",                     // absente de la base
      "LISEZMOI.md": "pas une vidéo",
    });
    const r = await lancer([dossier], { home, url: s.url });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(s.appels.map((a) => [a.fonction, a.params.p_id]), [
      ["carnet_videos_liste", undefined],
      ["carnet_video_deposer", "lat-pulldown"],
      ["carnet_video_deposer", "pull-up"],
    ]);
    for (const a of s.appels) {
      assert.equal(a.methode, "POST");
      assert.equal(a.apikey, PUBLIQUE, "clé publiable lue dans app.js");
      assert.equal(a.type, "application/json");
      assert.equal(a.params.p_cle, CLE, "clé lue dans ~/.config/carnet/cle, sans le saut de ligne");
    }
    assert.equal(s.table.get("lat-pulldown"), b64("nouvelle-plus-longue"), "le mp4 part en base64");
    assert.equal(s.table.get("pull-up"), b64("traction"));
    assert.equal(s.table.get("dumbbell-curl"), b64("curl-v1"), "vidéo à jour non renvoyée");
    const lignes = r.stdout.trim().split("\n");
    assert.equal(lignes.length, 4, "une ligne par vidéo, puis le total");
    assert.match(lignes[0], /^à jour +dumbbell-curl$/);
    assert.match(lignes[1], /^envoyée +lat-pulldown \(20 octets, taille changée\)$/);
    assert.match(lignes[2], /^envoyée +pull-up \(8 octets, absente de la base\)$/);
    assert.equal(lignes[3], "Total : 3 vidéo(s), 2 envoyée(s), 1 déjà à jour, 0 en échec.");
    assert.ok(!r.stdout.includes(CLE) && !r.stderr.includes(CLE), "la clé n'est jamais écrite");
  } finally { await s.fermer(); }
});

test("videos-deposer --essai : dit ce qu'il enverrait, n'envoie rien", async () => {
  const s = await fauxServeur({ enBase: { "pull-up": b64("traction") } });
  try {
    const { home, dossier } = bac({ "pull-up.mp4": "traction", "push-up.mp4": "pompe" });
    const r = await lancer(["--essai", dossier], { home, url: s.url });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(s.appels.map((a) => a.fonction), ["carnet_videos_liste"]);
    assert.match(r.stdout, /^enverrait push-up \(5 octets, absente de la base\)$/m);
    assert.match(r.stdout, /^à jour +pull-up$/m);
    assert.match(r.stdout, /1 à envoyer, 1 déjà à jour, 0 en échec \(essai : rien n'a été envoyé\)\.$/m);
    assert.equal(s.table.has("push-up"), false);
  } finally { await s.fermer(); }
});

test("videos-deposer --tout : renvoie aussi les vidéos à jour", async () => {
  const s = await fauxServeur({ enBase: { "pull-up": b64("traction") } });
  try {
    const { home, dossier } = bac({ "pull-up.mp4": "traction", "push-up.mp4": "pompe" });
    const r = await lancer([dossier, "--tout"], { home, url: s.url });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(s.appels.filter((a) => a.fonction === "carnet_video_deposer").map((a) => a.params.p_id), ["pull-up", "push-up"]);
    assert.match(r.stdout, /^envoyée +pull-up \(8 octets, renvoi demandé\)$/m);
    assert.match(r.stdout, /2 envoyée\(s\), 0 déjà à jour, 0 en échec\.$/m);
  } finally { await s.fermer(); }
});

test("videos-deposer : une vidéo refusée est dite, les autres partent, code non nul", async () => {
  const s = await fauxServeur({ refus: { "machine-leg-press": { statut: 400, code: "23514", message: "violates check constraint" } } });
  try {
    const { home, dossier } = bac({ "machine-leg-press.mp4": "presse", "push-up.mp4": "pompe" });
    const r = await lancer([dossier], { home, url: s.url });
    assert.equal(r.code, 1);
    assert.match(r.stdout, /^échec +machine-leg-press : violates check constraint \(23514\)$/m);
    assert.match(r.stdout, /^envoyée +push-up/m);
    assert.match(r.stdout, /1 envoyée\(s\), 0 déjà à jour, 1 en échec\.$/m);
    assert.equal(s.table.get("push-up"), b64("pompe"));
  } finally { await s.fermer(); }
});

test("videos-deposer : trop lourde pour la base, ou nom hors identifiant RepLog : échec sans envoi", async () => {
  const s = await fauxServeur();
  try {
    const { home, dossier } = bac({ "enorme.mp4": Buffer.alloc(750000), "Mauvais Nom.mp4": "x" });
    const r = await lancer([dossier], { home, url: s.url });
    assert.equal(r.code, 1);
    assert.deepEqual(s.appels.map((a) => a.fonction), ["carnet_videos_liste"]);
    assert.match(r.stdout, /^échec +enorme : 750 000 octets, trop lourde pour la base/m);
    assert.match(r.stdout, /^échec +Mauvais Nom\.mp4 : nom de fichier hors des identifiants RepLog/m);
  } finally { await s.fermer(); }
});

test("videos-deposer : clé refusée par la base : arrêt avant tout envoi, code non nul", async () => {
  const s = await fauxServeur();
  try {
    const { home, dossier } = bac({ "push-up.mp4": "pompe" }, { cle: "une-autre-cle-de-test-000" });
    const r = await lancer([dossier], { home, url: s.url });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /liste des vidéos en base refusée : clé refusée \(28000\)/);
    assert.deepEqual(s.appels.map((a) => a.fonction), ["carnet_videos_liste"]);
  } finally { await s.fermer(); }
});

test("videos-deposer : sans clé, sans vidéo ou option inconnue : rien n'est appelé", async () => {
  const s = await fauxServeur();
  try {
    const sansCle = bac({ "push-up.mp4": "pompe" }, { cle: null });
    let r = await lancer([sansCle.dossier], { home: sansCle.home, url: s.url });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /clé du carnet introuvable ou vide/);
    const vide = bac({ "LISEZMOI.md": "rien" });
    r = await lancer([vide.dossier], { home: vide.home, url: s.url });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /aucune vidéo \(\.mp4\)/);
    r = await lancer(["--vite", vide.dossier], { home: vide.home, url: s.url });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /option inconnue : --vite/);
    assert.equal(s.appels.length, 0);
  } finally { await s.fermer(); }
});
