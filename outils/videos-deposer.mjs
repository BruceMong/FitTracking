#!/usr/bin/env node
// Dépose dans la base du carnet les vidéos de démonstration des fiches (un mp4 par identifiant RepLog).
//
// Les vidéos ne sont pas dans ce dépôt (public) : elles viennent de movekit.com via l'appli RepLog, licence non dite.
// Elles vivent dans le dépôt perso (privé), ~/projects/perso/sante/sport/videos/<id RepLog>.mp4, et dans la table
// fermée `videos`, que le téléphone lit avec la clé du carnet (`carnet_video`).
//
// Usage : node outils/videos-deposer.mjs [--essai] [--tout] [dossier]
//   --essai : dit ce qui serait envoyé, n'envoie rien
//   --tout  : renvoie toutes les vidéos, même celles déjà en base à la bonne taille
//   dossier : par défaut ~/projects/perso/sante/sport/videos
// Sans --tout, n'envoie que ce qui manque en base ou dont la taille (du base64) a changé.
//
// La clé est lue dans ~/.config/carnet/cle, l'URL de l'API et la clé publiable dans app.js (constantes en tête).
// CARNET_URL_API remplace l'URL de l'API (tests, contre un faux serveur). Code de sortie : 0 si tout est passé,
// 1 si la clé, le dossier ou la liste en base manquent ou si une vidéo est en échec (les autres sont tout de même
// envoyées), 2 sur une option inconnue.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename } from "node:path";

const DOSSIER_PAR_DEFAUT = join(homedir(), "projects/perso/sante/sport/videos");
const BORNE = 1000000;   // la table refuse un base64 d'un million de caractères ou plus (check de public.videos)
const DELAI = 60000;     // ms par appel
const ID = /^[a-z0-9][a-z0-9-]*$/;   // identifiants RepLog : « lat-pulldown », « parralel-bar-dips »

// Milliers séparés par une espace simple (fr-FR en met une insécable fine, illisible dans certains terminaux).
const octets = (n) => `${n.toLocaleString("fr-FR").replace(/\s/g, " ")} octets`;

function sortir(message, code = 1) {
  console.error(message);
  process.exit(code);
}

// L'URL de l'API et la clé publiable, telles qu'app.js les déclare (une seule source).
function constantesApp() {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const lire = (nom) => app.match(new RegExp(`^const ${nom} = "([^"]+)";$`, "m"))?.[1];
  const url = process.env.CARNET_URL_API || lire("URL_API");
  const publique = lire("PUBLIQUE");
  if (!url || !publique) sortir("URL_API ou PUBLIQUE introuvable en tête d'app.js");
  return { url: url.endsWith("/") ? url : url + "/", publique };
}

function lireCle() {
  const chemin = join(homedir(), ".config/carnet/cle");
  try {
    const cle = readFileSync(chemin, "utf8").trim();
    if (cle) return cle;
  } catch {}
  sortir(`clé du carnet introuvable ou vide : ${chemin}`);
}

// Appel d'une fonction de la base, comme api() d'app.js ; une erreur porte le message et le code de la base.
async function appeler({ url, publique, cle }, fonction, params = {}) {
  const r = await fetch(url + fonction, {
    method: "POST", signal: AbortSignal.timeout(DELAI),
    headers: { apikey: publique, "Content-Type": "application/json" },
    body: JSON.stringify({ p_cle: cle, ...params }),
  });
  const texte = await r.text();
  let corps = null;
  try { corps = texte ? JSON.parse(texte) : null; } catch { corps = null; }
  if (!r.ok) {
    const code = corps?.code ? ` (${corps.code})` : "";
    throw new Error(`${corps?.message || r.statusText || `HTTP ${r.status}`}${code}`);
  }
  return corps;
}

async function principal(args) {
  const options = new Set(args.filter((a) => a.startsWith("--")));
  for (const o of options) if (o !== "--essai" && o !== "--tout") sortir(`option inconnue : ${o}`, 2);
  const restes = args.filter((a) => !a.startsWith("--"));
  if (restes.length > 1) sortir("un seul dossier à la fois", 2);
  const essai = options.has("--essai"), tout = options.has("--tout");
  const dossier = restes[0] || DOSSIER_PAR_DEFAUT;

  let fichiers;
  try {
    fichiers = readdirSync(dossier).filter((f) => f.endsWith(".mp4")).sort();
  } catch (e) {
    sortir(`dossier illisible : ${dossier} (${e.code || e.message})`);
  }
  if (!fichiers.length) sortir(`aucune vidéo (.mp4) dans ${dossier}`);

  const acces = { ...constantesApp(), cle: lireCle() };
  let liste;
  try {
    liste = await appeler(acces, "carnet_videos_liste");
  } catch (e) {
    sortir(`liste des vidéos en base refusée : ${e.message}`);
  }
  const enBase = new Map((Array.isArray(liste) ? liste : []).map((v) => [v.id, v.taille]));

  const compte = { envoyees: 0, aJour: 0, echecs: 0 };
  for (const f of fichiers) {
    const id = basename(f, ".mp4");
    const chemin = join(dossier, f);
    if (!ID.test(id)) {
      console.log(`échec    ${f} : nom de fichier hors des identifiants RepLog (minuscules, chiffres, tirets)`);
      compte.echecs++;
      continue;
    }
    const donnees = readFileSync(chemin).toString("base64");
    const poids = statSync(chemin).size;
    const connue = enBase.get(id);
    if (!tout && connue === donnees.length) {
      console.log(`à jour   ${id}`);
      compte.aJour++;
      continue;
    }
    const pourquoi = connue == null ? "absente de la base" : connue === donnees.length ? "renvoi demandé" : "taille changée";
    if (donnees.length >= BORNE) {
      console.log(`échec    ${id} : ${octets(poids)}, trop lourde pour la base (base64 de ${octets(donnees.length)})`);
      compte.echecs++;
      continue;
    }
    if (essai) {
      console.log(`enverrait ${id} (${octets(poids)}, ${pourquoi})`);
      compte.envoyees++;
      continue;
    }
    try {
      await appeler(acces, "carnet_video_deposer", { p_id: id, p_donnees: donnees });
      console.log(`envoyée  ${id} (${octets(poids)}, ${pourquoi})`);
      compte.envoyees++;
    } catch (e) {
      console.log(`échec    ${id} : ${e.message}`);
      compte.echecs++;
    }
  }

  const verbe = essai ? "à envoyer" : "envoyée(s)";
  console.log(`Total : ${fichiers.length} vidéo(s), ${compte.envoyees} ${verbe}, ${compte.aJour} déjà à jour, ` +
              `${compte.echecs} en échec${essai ? " (essai : rien n'a été envoyé)" : ""}.`);
  process.exitCode = compte.echecs ? 1 : 0;
}

principal(process.argv.slice(2));
