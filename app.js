// Carnet de musculation — saisie des séances au téléphone.
//
// Les données vivent dans une base Supabase, derrière quatre fonctions qui vérifient une clé
// secrète (posée une fois par le lien « #cle=… » que montre `carnet-sync --lien` sur le PC).
// Le PC y pousse un « contexte » (séance du jour, programme, dernière fois de chaque exercice,
// conseil d'intensité tiré de la montre) et récupère les séances pour les écrire dans
// sante/sport/seances.md.
//
// Hors ligne d'abord : chaque série est gardée sur le téléphone avant d'être envoyée, et renvoyée
// dès que le réseau revient. Une séance = un document par jour, réécrit en entier.

import { FICHES, SOINS, DEMOS } from "./fiches.js";
import { MODELES, NOTES_3D, MUSCLES_3D, ERREURS_3D } from "./modeles.js";
import { pictosDe } from "./pictos.js";
import { CORPS } from "./corps.js";
import { pile, echelle, colonne, CRANS } from "./plaques.js";
import { BAREMES, PALIERS, CONVERSIONS, BARRE_GUIDEE, niveauExo, viserSeuil, niveauxParGroupe, texteNote, palierDeNote, trophees } from "./niveaux.js";
import { DECORS, etatCarte, svgCarte, bandeauDecors, texteCarte } from "./carte.js";
import { visageTony, messagesTony, attendTony, erreurTony, marqueTony, seancePourTony } from "./tony.js";
import { verdictAppui, placeAppui, noterAppui, finReposAppui, clePlan } from "./montre.js";
import { reunirSeances, pareil, rangHeure } from "./fusion.js";
import { lireGeste, messageRepos, messagePlan, versionSuivante, etatBulle } from "./pont.js";

const URL_API = "https://vesdcipjplvgdwfsvefq.supabase.co/rest/v1/rpc/";
const PUBLIQUE = "sb_publishable_6sYHfOdCG9m-xAkfm8Zcwg_7F4ZKu2c";
// « posture » : hors rotation, pour les jours de repos ou en fin de séance (exercices tirés des reels).
const TYPES = ["push", "pull", "legs", "posture", "autre"];
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

// Données de site bloquées dans le navigateur : tout accès à localStorage lève, et la page restait blanche. Un stockage en
// mémoire vive le remplace, perdu à la fermeture ; l'accueil et un message le disent.
let sansStockage = false;
try { localStorage.getItem("carnet:cle"); } catch {
  sansStockage = true;
  const proto = { getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; },
    key(i) { return Object.keys(this)[i] ?? null; } };
  const vif = Object.create(Object.defineProperty(proto, "length", { get() { return Object.keys(this).length; } }));
  Object.defineProperty(window, "localStorage", { value: vif, configurable: true });
}

const $ = (s) => document.querySelector(s);
const lire = (k, defaut = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? defaut; } catch { return defaut; } };
// Rend false quand l'écriture n'a pas tenu (mémoire du navigateur pleine) : une séance qui ne s'écrit pas est dite
// (memoirePleine, lue par synchroniser), jamais annoncée « enregistrée ». Seul sauver() pose ou lève memoirePleine :
// c'est « la séance du jour, telle qu'elle est en mémoire, n'est pas écrite ». Une autre écriture de séance qui tient
// (l'ancienne copie réécrite après son envoi, la séance d'un autre jour) ne dit rien de celle-là.
let memoirePleine = false, seancesLues = null;
const ecrire = (k, v) => {
  if (k.startsWith("carnet:seance")) seancesLues = null;
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
};
// Le jour (à l'heure du téléphone) d'un instant en ms.
const jourDeTs = (ms) => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const aujourdhui = () => jourDeTs(Date.now());
const kg = (c) => (c === 0 ? "pdc" : c == null ? "?" : String(c).replace(".", ","));
const chargeTxt = (c) => (c === 0 ? "pdc" : `${kg(c)} kg`);   // « pdc », jamais « pdc kg »
const jj = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
// Une séance venue de la base : ses champs numériques sont des nombres (ils vont tels quels dans la page), ses heures des heures.
// Une séance normale ressort inchangée.
function seancePropre(d) {
  if (!d || typeof d !== "object") return null;
  const nombre = (o, k, defaut) => {
    if (!(k in o) || o[k] == null || typeof o[k] === "number") return;
    const n = typeof o[k] === "string" && o[k].trim() ? Number(o[k]) : NaN;
    if (Number.isFinite(n)) o[k] = n; else if (defaut === undefined) delete o[k]; else o[k] = defaut;
  };
  nombre(d, "poids"); nombre(d, "taille"); nombre(d, "fin");
  d.exos = Array.isArray(d.exos) ? d.exos.filter((e) => e && typeof e === "object") : [];
  for (const e of d.exos) {
    nombre(e, "cran");
    for (const l of ["series", "ech"]) {
      if (!(l in e)) continue;
      e[l] = Array.isArray(e[l]) ? e[l].filter((x) => x && typeof x === "object") : [];
      for (const x of e[l]) {
        nombre(x, "c", null); nombre(x, "r", 0); nombre(x, "e"); nombre(x, "mt");
        for (const h of ["t", "go"]) if (x[h] != null && !/^[\d:.]+$/.test(x[h])) delete x[h];
      }
    }
  }
  return d;
}
// Le lundi de la semaine d'un jour. Un jour ISO se lit en UTC : son rang dans la semaine aussi, sinon le lundi devient
// un mardi dans un fuseau à l'ouest de Londres.
const lundiDuJour = (iso) => { const d = new Date(iso); return new Date(d - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ───────────────────────────────────────── journal des erreurs
// Une panne au téléphone ne laissait aucune trace : les 30 dernières erreurs sont gardées ici et partent avec la séance
// (champ err), lisibles du PC par `carnet-sync --erreurs`. Rien ne va à un service extérieur, et la clé n'y est jamais.
const ERREURS = "carnet:erreurs";
function noterErreur(e, ou = "") {
  const m = String(e?.message || e || "").replace(/cle=[^\s&"]+/g, "cle=…").slice(0, 300);
  if (!m || /^Script error|ResizeObserver loop/.test(m)) return;
  const l = lire(ERREURS, []), pile = ou || (String(e?.stack || "").match(/[\w.-]+\.js:\d+:\d+/) || [""])[0];
  const deja = l.find((x) => x.m === m && x.o === pile && x.v === (versionVue || "?"));
  if (deja) { deja.n = (deja.n || 1) + 1; deja.der = new Date().toISOString(); delete deja.j; }
  else l.push({ t: new Date().toISOString(), v: versionVue || "?", m, o: pile });
  ecrire(ERREURS, l.slice(-30));
}
let versionVue = "";
window.addEventListener("error", (ev) => noterErreur(ev.error || ev.message, ev.filename ? `${ev.filename.split("/").pop()}:${ev.lineno}:${ev.colno}` : ""));
window.addEventListener("unhandledrejection", (ev) => noterErreur(ev.reason));
// Celles des 7 derniers jours à joindre à la séance (sauver). Chacune ne va qu'à un jour (j), sauf si elle se reproduit :
// recopiées dans chaque séance, elles y restaient pour toujours, dans la base comme au téléphone.
function erreursRecentes() {
  const l = lire(ERREURS, []), siennes = l.filter((x) => (x.j ?? jour) === jour && Date.now() - Date.parse(x.der || x.t) < 7 * 864e5);
  if (siennes.some((x) => !x.j)) { for (const x of siennes) x.j = jour; ecrire(ERREURS, l); }
  return siennes.map(({ j, ...x }) => x);
}

// ───────────────────────────────────────── la clé

let cle = lire("carnet:cle");
const formeCle = (t) => t.length >= 16 && !/\s/.test(t);
if (location.hash.startsWith("#cle=")) {
  let neuve = "";
  try { neuve = decodeURIComponent(location.hash.slice(5)).trim(); } catch {}   // adresse abîmée : ignorée, l'appli démarre
  history.replaceState(null, "", location.pathname);   // la clé ne reste pas dans l'adresse
  // Une clé en place n'est remplacée qu'avec accord : un lien touché par erreur coupait le carnet de sa base.
  if (formeCle(neuve) && (!cle || neuve === cle || confirm("Ce lien remplace la clé déjà enregistrée sur ce téléphone. La remplacer ?"))) {
    cle = neuve;
    ecrire("carnet:cle", cle);
  }
}

// Dans l'APK, pas de lien « #cle=… » à scanner : le champ « coller la clé » la reçoit. Le format exact n'est pas
// vérifié ici (le serveur juge) : ni vide, ni espace dedans, ni moins de 16 caractères. cleRefusee : le serveur
// a rejeté la clé (28000), l'accueil le dit ; cleInvalide : le texte collé n'a pas la forme d'une clé, l'accueil le
// dit aussi. La clé n'est jamais écrite dans la console. Acceptée : les gestes de la montre restés dans la file du
// pont faute de clé sont reçus (recevoirPont).
let cleRefusee = false, cleInvalide = false;
function collerCle(texte) {
  const t = String(texte ?? "").trim();
  if (!formeCle(t)) { cleInvalide = true; dessiner(); return false; }
  cle = t; cleRefusee = false; cleInvalide = false;
  ecrire("carnet:cle", cle);
  dessiner(); charger(); recevoirPont();
  return true;
}
function accueilSansCle() {
  const sans = sansStockage ? `<p class="erreur">Le navigateur bloque le stockage de ce site : rien ne sera gardé à la fermeture. Autorise les données du site dans ses réglages.</p>` : "";
  const refus = cleRefusee ? `<p class="erreur">Clé refusée par le serveur</p>` : "";
  const tete = `<div class="accueil">${sans}<h2>Relier ce téléphone</h2><p>Pas encore de clé. Elle ouvre tes séances, et ne se pose qu'une fois.</p>${refus}`;
  const commande = `<p>Sur le PC, lance :</p><code>carnet-sync --lien</code>`;
  if (!pont) return `${tete}${commande}<p>Puis scanne le QR code avec ce téléphone.</p></div>`;
  return `${tete}${cleInvalide ? `<p class="erreur">Clé invalide : 16 caractères au moins, sans espace</p>` : ""}
    ${commande}<p>Puis colle ici la clé :</p>
    <input id="cle-collee" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Clé du carnet" aria-label="Clé du carnet">
    <button data-cle-coller>Enregistrer la clé</button></div>`;
}

// Un appel qui pend (réseau de la salle) est abandonné au bout de `delai` ms : sans cela il bloquait tous les envois
// suivants (un seul à la fois) pendant des minutes.
// Un appel au réseau abandonné après ms (sans limite si le navigateur ne sait pas le faire).
const auPlus = (ms) => (typeof AbortSignal === "function" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);
async function api(fonction, params = {}, delai = 15000) {
  const r = await fetch(URL_API + fonction, {
    method: "POST", signal: auPlus(delai),
    headers: { apikey: PUBLIQUE, "Content-Type": "application/json" },
    body: JSON.stringify({ p_cle: cle, ...params }),
  });
  const texte = await r.text();
  const corps = texte ? JSON.parse(texte) : null;
  if (!r.ok) throw Object.assign(new Error(corps?.message || r.statusText), { code: corps?.code, details: corps?.details });
  return corps;
}

// ───────────────────────────────────────── l'état

let ctx = lire("carnet:ctx");                  // contexte poussé par le PC
// grandVu dit si la vue Exercice est à l'écran (recalculé à chaque dessiner()) ; la vue choisie (vue) est plus bas.
let grandVu = false, grandEtat = "";
// L'ancienne préférence du grand format facultatif : la vue Exercice l'a remplacé, on la retire.
try { localStorage.removeItem("carnet:grand"); } catch {}
// Montre : à la fin de chaque repos, une notification « Série faite » que la montre (Garmin) relaie.
const montre = false;   // carte « Valider depuis la montre » retirée le 2026-11-12 : plus de notification relayée
// Pont de l'APK (plugin Capacitor « Montre ») : absent dans Chrome, et alors rien du pont ne tourne. pontPresente :
// l'appli montre est ouverte (etat() puis l'événement connexion) ; pontDg : dernier geste appliqué ; pontV :
// dernière version d'état envoyée ; pontFait : l'id de la dernière étape notée depuis le dernier plan envoyé.
const pont = window.Capacitor?.Plugins?.Montre || null;
let pontPresente, pontDg = lire("carnet:montre-dg", 0), pontV = lire("carnet:montre-v", 0), pontFait = null;
// La bulle flottante de l'APK (envoyerBulle) : bulleDg, son dernier geste appliqué ; bulleReglage, { permise, active }
// rendu par le plugin (null : pas d'APK, ou une APK d'avant la bulle).
let bulleDg = lire("carnet:bulle-dg", 0), bulleVue = null, bulleDue = false, bulleReglage = null;
let pontReposVu = null, pontPlanVu = null;   // derniers repos (hors v) et plan (clePlan) envoyés
// Pendant un lot de gestes de la montre (recevoirUneFois), rien ne part : pontDiffere note ce qui est dû (plan,
// repos, état complet, « bonjour », fin de repos à programmer), envoyé une fois à la fin du lot.
let pontEtatA = 0, pontDiffere = null;
// L'exercice choisi à la montre pour venir ensuite (machine prise), même pendant un repos : { nom, n }, n = ses séries
// faites (échauffement compris) au moment du choix. Il cède dès qu'une série de cet exercice est notée.
// Lu au premier usage (jour n'est pas encore défini ici).
let suivantChoisi;
const cleSuivant = () => `carnet:suivant:${jour}`;
// Fin de repos native (programmerFin) : pontVisibleA, heure du dernier retour de la page à l'écran, celle du
// chargement d'abord (page rechargée après la notification touchée : la fin d'avant a déjà été notifiée) ;
// pontFinOk, la dernière réponse de programmerFin (false : service arrêté, rien ne sera notifié) ; pontNotifs,
// etat().notifications (false : notifications du Carnet refusées, dit une fois par pontNotifsDit) ; pontTu, le
// repos dont la fin passée page cachée a été laissée au natif (la page sonne si le service se révèle arrêté).
let pontVisibleA = pont ? Date.now() : 0, pontFinOk = true, pontNotifs = true, pontNotifsDit = false, pontTu = null;
let distantes = lire("carnet:seances", []);    // séances des 90 derniers jours, vues du serveur
// Une séance commencée le soir garde son jour après minuit, tant qu'elle n'est pas terminée et que sa dernière série a moins de
// deux heures (la règle de la montre, jourAttendu) : rechargée sur le nouveau jour, elle était coupée en deux, le repos perdu
// et la rotation décalée. Pas de « journée à partir de 4 h » : la montre, la bulle et le contexte du PC comptent en jours civils.
const SEANCE_VIVE = 2 * 3600e3;
function seanceEnCours(d, maintenant = Date.now()) {
  if (!d?.jour || d.fin) return false;
  const ts = (d.exos || []).flatMap((e) => [...(e.series || []), ...(e.ech || [])].map((x) => x.t)).filter(Boolean);
  const soir = ts.some((t) => t >= "18");
  return ts.some((t) => { const quand = Date.parse(`${d.jour}T${t}`) + (soir && t < "06" ? 864e5 : 0); return quand <= maintenant && maintenant - quand < SEANCE_VIVE; });
}
const jour = (() => {
  const d = lire(`carnet:seance:${jourDeTs(Date.now() - 864e5)}`)?.doc;
  return seanceEnCours(d) ? d.jour : aujourdhui();
})();
// L'onglet Séance a deux vues (voir « Vue Exercice » plus bas) : « exercice », un exercice à la fois en plein écran,
// et « liste », les cartes de la séance. La vue choisie est gardée pour la journée : chaque séance s'ouvre sur la
// vue Exercice. exoChoisi : l'exercice touché dans la Liste, montré même s'il est fini (pour le corriger).
let vue = lire("carnet:vue")?.jour === jour && lire("carnet:vue").vue === "liste" ? "liste" : "exercice", exoChoisi = null;
let doc = lire(`carnet:seance:${jour}`)?.doc || null;
// Rien de noté aujourd'hui, pas de repos en cours, aucune vue choisie : la Liste d'abord (conseil du jour,
// récupération, type de séance), on y touche l'exercice par lequel commencer. Dès qu'une série est notée, la vue
// Exercice s'ouvre d'elle-même.
// vueAuto : cette Liste n'est pas un choix ; au premier repos ou à la première série notée (au téléphone comme à
// la montre), dessiner() passe à la vue Exercice.
let vueAuto = false;
if (lire("carnet:vue")?.jour !== jour && !doc?.exos?.some((e) => e.series?.length || e.ech?.length)) { vue = "liste"; vueAuto = true; }
// L'exercice en cours. Gardé pour la journée (garderOuvert) : Android ferme souvent l'appli entre deux séries, et elle se
// rouvrait sur le premier exercice du programme (audit du 2026-12-10).
let ouvert = lire("carnet:ouvert")?.jour === jour ? lire("carnet:ouvert").nom : null, ouvertVu = ouvert;
function garderOuvert() { if (ouvert !== ouvertVu) { ouvertVu = ouvert; ecrire("carnet:ouvert", { nom: ouvert, jour }); } }
let saisie = lire(`carnet:saisie:${jour}`, {});  // nom → {edits: {ligne: {c, r}}, extra} : lignes prévues réglées à la main
let typeTouche = null;                        // { t, quand } : dernier toucher sur un type de séance (le second confirme)
let choisie = null;                           // [nom, ligne] sélectionnée (sinon : la prochaine série)
let feuilleOuverte = null, feuilleHtml = "";  // la feuille du bas ouverte : { quoi: "serie" | "menu" | "memo" | "note" | "bilan", nom, k, ech }
let onglet = "seance";                        // « seance », « sante », « progres », « tony » ou « musique »
let exoGraphe = lire("carnet:exo-graphe");    // exercice tracé dans Progrès

// Ce que le PC savait de chaque exercice avant aujourd'hui (dernière séance, prescription, décharge). Dès qu'il passe
// pendant la séance, son « historique » devient celui du jour : la consigne tirée de la dernière fois perdait alors sa
// prescription (la décharge « 3 séances sans progrès », que lui seul sait calculer) en plein exercice. Gardé pour la
// journée (carnet:hist-avant), relu au chargement et à chaque lecture du serveur.
let histAvant = lire("carnet:hist-avant");
if (histAvant?.jour !== jour) histAvant = { jour, h: {} };
function garderHistAvant() {
  let change = false;
  for (const [nom, e] of Object.entries(ctx?.historique || {})) if (e?.jour < jour && histAvant.h[nom]?.jour !== e.jour) { histAvant.h[nom] = e; change = true; }
  if (change) ecrire("carnet:hist-avant", histAvant);
}
garderHistAvant();
// L'entrée du PC pour cet exercice : celle de la séance du jour j, ou (sans j) la dernière d'avant aujourd'hui.
const histDe = (nom, j = null) => [ctx?.historique?.[nom], histAvant.h[nom]].find((e) => e && (j == null ? e.jour < jour : e.jour === j)) || null;

// a est une version plus récente que b. Les heures du PC et du téléphone ne s'écrivent pas pareil : comparées en instants.
const plusRecente = (a, b) => (Date.parse(a?.maj) || 0) > (Date.parse(b?.maj) || 0);
function toutesSeances() {
  // Les séances connues, la plus récente d'abord : serveur, plus celles du téléphone pas encore envoyées.
  // Lue une fois puis gardée (seancesLues) tant que rien n'est écrit : relire et décoder tout le téléphone à chaque
  // appel (des dizaines par affichage) ralentissait l'appli à mesure que les séances s'accumulaient.
  if (seancesLues && seancesLues.distantes === distantes && seancesLues.n === localStorage.length) return seancesLues.liste;
  const parJour = {};
  for (const s of distantes) if (s?.jour) parJour[s.jour] = s;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith("carnet:seance:")) { const x = lire(k); if (x?.doc && (x.sale || !plusRecente(parJour[x.doc.jour], x.doc))) parJour[x.doc.jour] = x.doc; }
  }
  const liste = Object.values(parJour).sort((a, b) => b.jour.localeCompare(a.jour));
  seancesLues = { distantes, n: localStorage.length, liste };
  return liste;
}

// « Hors progression » (jour de douleur, sans forme) : la séance compte pour le volume et la
// récupération, pas pour la cible ni les courbes. Toute la séance (s.hp) ou un exercice (e.hp).
const horsProg = (s, e) => !!(s?.hp || e?.hp);

// Les séries notées sans aucune réponse à « Ta série N » (champ nc : ni répétitions, ni réserve, ni « Continuer ») : elles valent
// l'objectif, pas une mesure. nc d'une séance = leurs rangs. Ni « schéma tenu », ni capacité, ni record ; les séries d'avant le
// 2027-01-01 n'ont pas cette marque et gardent leur sens.
const rangsNc = (series) => series.flatMap((x, i) => (x.nc && x.e == null ? [i] : []));

function derniereFois(nom) {
  // La dernière fois avant aujourd'hui : séances du téléphone, ou historique calculé par le PC
  // (qui connaît aussi les séances racontées à Claude) — la plus récente des deux.
  let mieux = null;
  for (const s of toutesSeances()) {
    if (s.jour >= jour) continue;
    const e = s.exos?.find((x) => x.nom === nom && x.series?.length && !horsProg(s, x));
    if (e) { mieux = { jour: s.jour, series: e.series.map((x) => [x.c, x.r]), rir: e.series.map((x) => x.e ?? null), cran: e.cran, nc: rangsNc(e.series) }; break; }
  }
  const h = histDe(nom);
  if (h && (!mieux || h.jour > mieux.jour)) mieux = { jour: h.jour, series: h.series, rir: h.rir || null, cran: null, nc: h.nc || [] };
  // Le PC est passé pendant la séance : son « historique » est celui d'aujourd'hui. La séance d'avant, s'il est seul
  // à la connaître (racontée, ou vieille de plus de 90 jours), reste dans ses courbes (ctx.progres).
  { const p = (ctx?.progres?.[nom] || []).filter((x) => x[0] < jour && x[3]?.length).sort((a, b) => a[0].localeCompare(b[0])).at(-1);
    if (p && (!mieux || p[0] > mieux.jour)) mieux = { jour: p[0], series: p[3], rir: null, cran: null }; }
  // vu : la dernière fois qu'il a vraiment été fait, « pas comptée » comprise (la pause se compte depuis ce jour-là).
  if (mieux) {
    const faite = toutesSeances().find((s) => s.jour < jour && s.exos?.some((x) => x.nom === nom && x.series?.length))?.jour;
    mieux.vu = [mieux.jour, faite, h?.vu].filter((j) => j && j < jour).sort().at(-1);
  }
  return mieux;
}
// La séance comptée d'avant celle du jour j, pour savoir si celle-ci était déjà une reprise : { jour, haut }, ou null.
function seanceAvant(nom, j) {
  let m = null;
  const voir = (k, series) => { if (k < j && series?.length && (!m || k > m.jour)) m = { jour: k, haut: Math.max(0, ...series.map((x) => x[0] ?? 0)) }; };
  for (const s of toutesSeances()) for (const e of s.exos || []) if (e.nom === nom && !horsProg(s, e)) voir(s.jour, (e.series || []).map((x) => [x.c, x.r]));
  for (const p of ctx?.progres?.[nom] || []) voir(p[0], p[3]);
  return m;
}

// Le mémo d'un exercice : son réglage permanent (cran, siège, prise…), pas une donnée de séance.
// Celui du téléphone d'abord (pas encore repassé par le PC), sinon la colonne Réglage d'exercices.md.
function memo(nom) {
  const local = lire(`carnet:memo:${nom}`);
  if (local != null) return local;
  return ctx?.exercices?.find((x) => x.nom === nom)?.reglage || "";
}

// Le schéma de séries×répétitions visé pour un exercice : le sien (colonne Schéma d'exercices.md,
// poussé par carnet-sync : composés 4×6, isolation 3×12), sinon le défaut global du programme (4×8).
// Un exercice de posture ou de mobilité sans schéma prend le dosage de sa fiche (« 2 × 15 », « 3 × 30 s ») : le
// défaut du programme (4×8) lui faisait proposer 4 séries de 10 pour un geste dosé 2 × 15.
function schemaFiche(nom) {
  const x = ctx?.exercices?.find((y) => y.nom === nom);
  if (x?.schema || (x?.seance !== "posture" && x?.groupe !== "mobilité")) return null;
  const m = (FICHES[nom]?.dosage || "").match(/^(\d+)\s*×\s*(\d+)/);
  return m ? { series: Number(m[1]), reps: Number(m[2]) } : null;
}
function schemaDe(nom) {
  return ctx?.exercices?.find((x) => x.nom === nom)?.schema || schemaFiche(nom) || ctx?.schema || { series: 4, reps: 8 };
}
// Superset : le partenaire d'un exercice (programme.md « *(superset avec X)* », poussé par le PC).
// On enchaîne une série de chacun, puis un seul repos (120 s). Clé stable d'une paire = les deux noms triés.
// Un partenaire remplacé aujourd'hui (machine prise) n'est plus dans la séance : plus de paire, sinon l'enchaînement
// partait sur l'exercice remplacé et le faisait réapparaître.
const partenaireSuperset = (nom) => {
  const p = ctx?.supersets?.[nom];
  return p && doc?.remplace?.[p] && !doc.exos?.find((x) => x.nom === p)?.series?.length ? undefined : p;
};
const clefSuperset = (a, b) => [a, b].sort().join(" + ");
// Paires enchaînées pour la journée : le superset du programme est désactivé par défaut, on l'active au besoin
// (case « Superset avec X » du menu ⋯, ou « Couper le superset » pendant l'enchaînement). Gardé par jour dans le
// téléphone : un rafraîchissement ne le débranche pas.
const SS_ON = `carnet:ss-on:${jour}`;
const ssOn = new Set(lire(SS_ON, []));
// Ancienne clé (superset actif par défaut, paires coupées) : sans objet, on la retire.
try { localStorage.removeItem(`carnet:ss-off:${jour}`); } catch {}
// Séance courte (« Peu de temps ? », Liste) : au plus tant de séries par exercice, décidé quand on la choisit (basculerCourt),
// lu par lignesDe ; la montre et la bulle suivent par le plan. Gardée par jour ; rien d'autre n'est modifié, elle se retire
// donc sans trace. null : séance entière.
const COURT = `carnet:court:${jour}`;
let court = lire(COURT, null);
// Le plafond de l'exercice ; un remplaçant hérite de celui qu'il remplace. null : pas de plafond.
function quotaCourt(nom) {
  const q = court?.q;
  if (!q) return null;
  return q[nom] ?? q[Object.entries(doc?.remplace || {}).find(([, n]) => n === nom)?.[0]] ?? null;
}
// Valeurs vues au dernier dessiner() : la saisie et les paires activées changent le plan de la montre.
const reglagesDuJour = () => JSON.stringify([[...ssOn], court]);
let saisieVue = JSON.stringify(saisie), ssOnVu = reglagesDuJour(), exoGrandVu;
// Les clés « du jour » (paires activées, saisie, appuis de la montre notés) : celles des jours passés partent.
// Les appuis annulés restent 7 jours : la copie d'un appui annulé peut revenir par la base un autre jour que le
// sien (lot de gestes lu le lendemain), et doit encore y trouver son annulation (appuiAnnule).
const PAR_JOUR = ["carnet:ss-on:", "carnet:ss-off:", "carnet:saisie:", "carnet:montre-notes:", "carnet:sans-ech:", "carnet:base-devant:", "carnet:court:"], ANNULES_DE = "carnet:montre-annules:";
try {
  const limite = new Date(Date.parse(jour) - 7 * 864e5).toISOString().slice(0, 10);
  for (const k of Object.keys(localStorage))
    if (PAR_JOUR.some((p) => k.startsWith(p) && k !== p + jour) || (k.startsWith(ANNULES_DE) && k.slice(ANNULES_DE.length) < limite)) localStorage.removeItem(k);
} catch {}
// Les séances de plus de 120 jours déjà envoyées quittent le téléphone : la base les garde, le PC en tire
// l'historique (ctx.historique, ctx.progres). Une séance « à envoyer » reste, quel que soit son âge.
try {
  const limite = new Date(new Date(jour) - 120 * 864e5).toISOString().slice(0, 10);
  for (const k of Object.keys(localStorage)) if (k.startsWith("carnet:seance:") && k.slice(14) < limite && lire(k)?.sale === false) localStorage.removeItem(k);
  // La version commune d'un jour passé ne sert plus une fois ce jour envoyé.
  for (const k of Object.keys(localStorage)) if (k.startsWith("carnet:commun:") && !k.endsWith(jour) && !lire(`carnet:seance:${k.slice(14)}`)?.sale) localStorage.removeItem(k);
} catch {}
const ssActif = (nom) => { const p = partenaireSuperset(nom); return !!p && ssOn.has(clefSuperset(nom, p)); };
function couperSuperset(a, b, off) {
  const k = clefSuperset(a, b);
  if (off) ssOn.delete(k); else ssOn.add(k);
  ecrire(SS_ON, [...ssOn]);
  // Rien fait encore sur la paire : elle n'est plus marquée superset dans seances.md.
  const s = seanceDuJour(), ea = s.exos.find((x) => x.nom === a), eb = s.exos.find((x) => x.nom === b);
  if (off && !ea?.series?.length && !eb?.series?.length) { if (ea) delete ea.ss; if (eb) delete eb.ss; }
}
// Active ou coupe la paire de `nom` pour la journée ; rend l'état après bascule (faux sans partenaire).
// Coupée en plein enchaînement (une série de l'un faite, celle de l'autre pas encore) : celui qui a une série d'avance
// prend son repos, que la série ait été notée ici (minu « superset ») ou à la montre (pas de minuteur ici : avant le
// 2026-12-01, aucun repos ne partait alors, sur aucun appareil). La question de la réserve en cours suit le repos.
// signaler: false (geste de la montre) : pas de toast, comme pour les autres gestes ; ts : l'heure de ce geste, d'où
// part le repos (lancerRepos).
function basculerSuperset(nom, { signaler = true, ts = null } = {}) {
  const a = nom, b = partenaireSuperset(a);
  if (!b) return false;
  const off = ssActif(a);
  const n = (x) => doc?.exos?.find((e) => e.nom === x)?.series?.length || 0;
  const enchaine = minu?.mode === "superset" && [a, b].includes(minu.nom);
  const avance = enchaine ? (minu.ssFrom || minu.nom) : !minu && n(a) !== n(b) ? (n(a) > n(b) ? a : b) : null;
  couperSuperset(a, b, off);
  // Paire activée : les échauffements seulement prévus de ses deux exercices partent (voir saisieNeuve).
  if (!off) for (const x of [a, b]) { const st = saisie[x]; if (st?.ech) { st.ech = 0; st.echEdits = {}; } }
  if (off && avance && resteSeries(avance)) {
    const effort = minu?.effort;
    lancerRepos(avance, `${avance} · repos`, "", null, ts);
    if (effort) { minu.effort = effort; garder(); }
  }
  // Depuis le menu ⋯, sa case cochée le dit déjà : le message cachait le haut de la vue Exercice (audit du 2026-12-08).
  if (signaler && feuilleOuverte?.quoi !== "menu") toast(off ? `Superset coupé pour aujourd'hui : chaque exercice se fait seul` : `Superset aujourd'hui : ${a} ↔ ${b}`);
  return !off;
}

// La règle de la cible, port fidèle de herdr-sante (prescription, capacite, pas_de, reserve_visee, plafond) :
// mêmes constantes, mêmes textes (sans les balises de couleur). Décrite dans sport/README.md du dépôt perso,
// « Progression : la charge calée sur la réserve ».
// Le carnet note la réserve de 0 à 4 : « 4 » veut dire « 4 ou plus », un minimum et non une mesure.
const RESERVE_MAX = 4;
// Charge la plus lourde disponible, par mot du nom d'exercice : les haltères de la salle s'arrêtent à 28 kg.
const PLAFONDS = { "haltères": 28 };
// Le cran des haltères (2 kg), quel que soit l'historique ; le militaire se fait aux haltères.
const PAS_HALTERES = 2;
const HALTERES = new Set(["Développé militaire"]);
// Réserve visée à la première série : 2 sur un schéma lourd (8 ou moins), 1 en isolation.
const reserveVisee = (reps) => (reps <= 8 ? 2 : 1);
// Le moins de répétitions visées après une hausse : 75 % du schéma, arrondi (4×6 → 5, 3×12 → 9).
const reprise = (reps) => Math.max(1, Math.trunc(reps * 0.75 + 0.5));
// Plus de 14 jours sans cet exercice : on reprend 10 % plus bas (un cran au moins) et une série de moins. Même règle au PC
// (herdr-sante, PAUSE_JOURS) ; au-delà de 14 jours, une prescription de Tony ne vaut plus non plus.
const PAUSE_JOURS = 14;
// Un cran est « gros » au-delà de 15 % de la charge (5 → 7,5 kg) : schéma tenu, on ne monte que si la force estimée permet au moins
// le bas de la fourchette à la nouvelle charge ; sinon des répétitions de plus, jusqu'à 1,5 fois le schéma, puis le cran. Même
// règle au PC (herdr-sante, GROS_CRAN).
const GROS_CRAN = 0.15;
const repsMax = (reps) => Math.ceil(reps * 1.5);
const joursDepuis = (j) => Math.round((Date.parse(jour) - Date.parse(j)) / 864e5);
function plafondDe(nom) {
  const n = nom.toLowerCase() + (HALTERES.has(nom) ? " haltères" : "");   // même règle que le PC (herdr-sante, plafond)
  for (const [mot, c] of Object.entries(PLAFONDS)) if (n.includes(mot)) return c;
  return null;
}
// (max estimé, trop facile, [répétitions, réserve] de la série qui le donne) à la charge la plus haute : Epley
// sur répétitions + réserve, la meilleure série comptant (la première en cas d'égalité). Une série sans réserve
// notée compte avec 0, un minimum (12, 12, 9@0 ne se lit pas sur la seule série ratée). « Trop facile » : toutes
// les réserves notées à 4. Aucune réserve notée : { cap: null, facile: false, meilleure: null }.
function capacite(series, rir, haut, nc = []) {
  const aHaut = series.map(([c, n], i) => [c, n, rir?.[i] ?? null]).filter(([c, n], i) => c === haut && n && !nc.includes(i));
  const notes = aHaut.map(([, , x]) => x).filter((x) => x != null);
  if (!notes.length) return { cap: null, facile: false, meilleure: null };
  let m = aHaut[0];
  for (const y of aHaut) if (y[1] + (y[2] ?? 0) > m[1] + (m[2] ?? 0)) m = y;
  return { cap: haut * (1 + (m[1] + (m[2] ?? 0)) / 30), facile: notes.every((x) => x >= RESERVE_MAX), meilleure: [m[1], m[2]] };
}

function cible(der, nom) {
  // La prochaine fois, d'après la dernière : { sens, texte, c (charge à pré-remplir), rs (répétitions par série) }.
  // sens : monte, garde, baisse, decharge, pdc. Le PC d'abord : carnet-sync pousse la prescription de herdr-sante
  // pour la dernière séance qu'il connaît (ctx.historique[nom].prescription) ; une séance plus récente, faite ici
  // et pas encore repassée par le PC, est calculée sur place par la même règle.
  const series = der.series;
  const { series: S = 4, reps: R = 8 } = schemaDe(nom);
  const charges = series.map((s) => s[0]).filter((c) => c != null);
  if (!charges.length) return null;
  const rendu = (sens, c, rs, texte) => ({ sens, texte, c, rs, r: Math.min(...rs),
    monte: sens === "monte", decharge: ["decharge", "baisse", "reprise"].includes(sens) });
  const h = histDe(nom, der.jour);
  // La prescription du PC ne vaut que pour les séries qu'il a jugées : passé en cours de séance, il n'en a vu qu'une
  // partie (« vise 4 séries (2 la dernière fois) » après une séance finie à 4).
  const duPC = h?.jour === der.jour && JSON.stringify(h.series) === JSON.stringify(der.series);
  const arret = joursDepuis(der.vu && der.vu > der.jour ? der.vu : der.jour), pause = arret > PAUSE_JOURS;
  // Celle de Tony vaut 14 jours à partir du jour où il l'a écrite (`le`), même pour un exercice arrêté depuis plus longtemps : il
  // connaissait la pause. Celle qui est calculée avant que la pause soit longue ne vaut plus.
  const vaut = h?.source === "tony" ? !h.prescription?.le || joursDepuis(h.prescription.le) <= PAUSE_JOURS : !pause || h?.prescription?.sens === "reprise";
  const p = duPC && vaut ? h.prescription : null;
  if (p?.rs?.length && p.c != null) return rendu(p.sens, p.c, p.rs, h.cible || "");
  const haut = Math.max(...charges);
  const aHaut = series.filter((s) => s[0] === haut).map((s) => s[1]);
  const fois = (r) => Array(S).fill(r);
  // Le schéma n'est tenu que sur S séries dites ; sansRep : celles sans réponse, quand elles seules en empêchent.
  const nc = der.nc || [], dites = series.filter((x, i) => x[0] === haut && !nc.includes(i)).map((x) => x[1]);
  const complet = aHaut.length >= S && Math.min(...aHaut) >= R, tenu = complet && dites.length >= S;
  const sansRep = complet && !tenu ? aHaut.length - dites.length : 0;
  const relance = `reste à ${kg(haut)} : ${sansRep} série${sansRep > 1 ? "s" : ""} sans réponse, dis tes répétitions après chacune : vise `;
  const meilleures = [...aHaut].sort((a, b) => b - a).slice(0, S), bas = meilleures.at(-1);
  if (haut === 0) {
    // Au poids du corps, le schéma vaut pour toutes les séries : s'arrêter à R garde des forces pour les
    // suivantes (11, 6, 4, 2 → 6, 6, 6, 6) ; tenu partout, une répétition de plus par série.
    // Une de plus que ce qui a été tenu (4×8 après un schéma 4×6 : 4×9), pas que le schéma.
    if (tenu) return rendu("pdc", 0, fois(bas + 1), `${S}×${bas} tenu au poids du corps : vise ${S}×${bas + 1}, ou du lest`);
    if (sansRep) return rendu("pdc", 0, fois(bas), `${relance}${S}×${bas}`);
    // Une seule série sous le schéma : ce qui est acquis reste (7, 7, 6, 5 → 7, 7, 6, 6, et non 4×6), le surplus de la première
    // va à la plus faible, qui gagne une répétition.
    if (S > 2 && aHaut.length >= S && Math.max(...aHaut) > R && meilleures.at(-2) >= R) {
      const n = Math.max(R, meilleures[1]), t = meilleures.map((x) => Math.min(n, x));
      t[S - 1] = Math.min(t[S - 2], t[S - 1] + Math.max(0, meilleures[0] - n) + 1);
      return rendu("pdc", 0, t, `vise ${t.join(", ")}, chaque série arrêtée à ${n}`);
    }
    if (Math.max(...aHaut) > R) return rendu("pdc", 0, fois(R), `vise ${S}×${R}, chaque série arrêtée à ${R}`);
    const t = aHaut.map((x) => Math.min(R, x)).sort((a, b) => b - a).slice(0, S);
    while (t.length < S) t.push(t[t.length - 1]);
    t[t.indexOf(Math.min(...t))] += 1;   // la série la plus faible gagne une répétition
    t.sort((a, b) => b - a);
    return rendu("pdc", 0, t, `vise ${t.join(", ")}, chaque série arrêtée à ${R} au plus`);
  }
  // Trois séances sans progrès : décharge à −10 %, signalée par le PC (il voit tout l'historique), tant
  // qu'aucune séance plus récente ne l'a suivie.
  if (h?.stagne && h.decharge && duPC && !pause)
    return rendu("decharge", h.decharge, fois(R), `rien de gagné en 3 séances → décharge : ${kg(h.decharge)} kg, ${S}×${R} sans forcer, puis on remonte`);
  const T = reserveVisee(R), pas = pasDe(nom, der.jour >= jour), maxi = plafondDe(nom);
  const { cap, facile, meilleure } = capacite(series, der.rir, haut, nc);
  const ideal = cap ? cap / (1 + (R + T) / 30) : null;
  let k = cap ? Math.trunc((ideal - haut) / pas + (ideal >= haut ? 0.5 : -0.5)) : 0;   // crans, au plus proche
  if (pause) {
    // Pas de nouvelle baisse si la dernière séance était facile (tout à 4+), ou déjà une reprise tenue (revenue de plus de
    // PAUSE_JOURS jours à une charge plus basse) : un exercice fait tous les quinze jours descendait sans fin.
    const avant = seanceAvant(nom, der.jour);
    const repriseTenue = avant && joursDepuis(avant.jour) - joursDepuis(der.jour) > PAUSE_JOURS && haut < avant.haut
      && dites.length >= Math.max(1, S - 1) && Math.min(...aHaut) >= reprise(R);
    if (facile || repriseTenue) {
      const n = Math.max(1, S - 1);
      return rendu("garde", haut, Array(n).fill(R), `${arret} jours sans cet exercice, mais ${facile ? "la dernière séance était facile" : "la reprise a tenu"} : reste à ${kg(haut)}, ${n}×${R}`);
    }
    const c = Math.max(pas, haut - Math.max(1, Math.round(haut * 0.1 / pas), -k) * pas), series = Math.max(1, S - 1);
    const n = cap ? Math.max(reprise(R), Math.min(R, Math.trunc(30 * (cap / c - 1) - T))) : R;
    if (c < haut) return rendu("reprise", c, Array(series).fill(n), `${arret} jours sans cet exercice → reprise en douceur : ${kg(c)} kg, ${series}×${n}`);
  }
  const gros = pas / haut > GROS_CRAN + 1e-9;
  if (tenu && gros && !facile) {
    const c = haut + pas, force = cap || haut * (1 + Math.max(...dites) / 30);   // sans réserve notée : au moins ce qui a été fait
    if ((maxi == null || c <= maxi) && bas < repsMax(R) && Math.trunc(30 * (force / c - 1) + 1e-9) < reprise(R))
      return rendu("garde", haut, fois(bas + 1), `${S}×${bas} tenu, mais ${kg(c)} kg ferait trop d'un coup : reste à ${kg(haut)}, vise ${S}×${bas + 1}`);
  }
  const allegee = series.slice(series.findIndex((x) => x[0] === haut)).some((x) => x[0] != null && x[0] < haut);
  let pourquoi = "";
  if (tenu || facile) {
    k = Math.max(k, 1);
    pourquoi = tenu ? `${S}×${R} tenu` : `${Math.max(...aHaut)} faites avec ${RESERVE_MAX}+ en réserve`;
  } else if (k >= 1) pourquoi = "de la marge en réserve";
  else if (k <= -1 && meilleure[1] == null) k = 0;   // meilleure série sans réserve notée : 0 n'est qu'un minimum, on garde
  // Toutes les séries à cette charge tiennent le bas de la fourchette (ce que la hausse d'avant demandait, « vise
  // 3×11-12 ») : on ne baisse pas, la série la plus faible gagne une répétition. Sans cela, suivre la consigne à la
  // lettre (11, 11, 11 à 1 en réserve après un cran) faisait redescendre, puis remonter, sans fin. Même règle au PC.
  // Sauf si la charge a été allégée en cours d'exercice (une série plus légère après la charge haute : 20×9 puis
  // 17,5×12) avant d'avoir fait les séries du schéma : là elle était trop lourde, et elle baisse. Les séries du
  // schéma faites à la charge haute, une série légère de plus à la fin n'y change rien. Une charge montée en cours
  // d'exercice (l'autorégulation après une première série facile) ou une séance écourtée gardent la garde.
  else if (k <= -1 && (aHaut.length >= S || !allegee) && Math.min(...aHaut) >= reprise(R)) k = 0;
  else if (k <= -1) { const mini = Math.min(...aHaut);
    pourquoi = mini >= meilleure[0] ? `${meilleure[0]} faites à ${meilleure[1]} en réserve pour ${R} visées`
      : `${meilleure[0]} faites à ${meilleure[1]} en réserve puis ${mini} : ${S}×${R} hors de portée`; }
  // Gros cran monté trop tôt (7,5 kg × 6 pour 12 visées) : l'arrondi au demi-cran gardait la charge sans fin.
  if (k === 0 && gros && haut > pas && meilleure && meilleure[1] != null && meilleure[0] + meilleure[1] < reprise(R)) {
    k = -1; pourquoi = `${meilleure[0]} faites à ${meilleure[1]} en réserve pour ${R} visées`;
  }
  if (k >= 1) {
    k = Math.min(k, 2);
    let c = haut + k * pas;
    if (maxi != null && c > maxi) c = maxi;
    if (c <= haut)
      return rendu("garde", haut, fois(R), `reste à ${kg(haut)}, les haltères les plus lourds : ajoute des répétitions, ou passe à la variante guidée`);
    // Trop facile (4+ en réserve) : la capacité n'est qu'un minimum, le schéma entier reste visé.
    const n = facile ? R : Math.max(reprise(R), Math.min(R, cap ? Math.trunc(30 * (cap / c - 1) - T) : reprise(R)));
    return rendu("monte", c, fois(n), `${pourquoi} → ${k === 2 ? "deux crans" : "un cran"} : ${kg(c)} kg, vise ${S}×${n}${n < R ? `-${n + 1}` : ""}`);
  }
  if (k <= -1) {
    const c = Math.max(pas, haut + k * pas);
    const n = Math.max(reprise(R), Math.min(R, Math.trunc(30 * (cap / c - 1) - T)));
    return rendu("baisse", c, fois(n), `${pourquoi} → trop lourd : ${kg(c)} kg, vise ${S}×${n}`);
  }
  if (sansRep) return rendu("garde", haut, fois(R), `${relance}${S}×${R}`);
  if (aHaut.length < S) return rendu("garde", haut, fois(R), `reste à ${kg(haut)} : vise ${S} séries (${aHaut.length} la dernière fois)`);
  const vise = [...aHaut].sort((a, b) => b - a).slice(0, S);
  vise[vise.length - 1] = Math.min(R, vise[vise.length - 1] + 1);   // la série la plus faible gagne une répétition
  const rs = vise.map((x) => Math.min(R, x)).sort((a, b) => b - a);   // 6, 6, 5, 5 → 6, 6, 6, 5 (et non 6, 6, 5, 6)
  return rendu("garde", haut, rs, `reste à ${kg(haut)} : vise ${rs.join(", ")}`);
}

// Autorégulation pendant la séance : la première série faite d'un exercice à charge dit si la charge du jour
// est la bonne. 4+ en réserve : un cran au-dessus (pas au-delà du plafond) ; 0 en réserve et deux répétitions
// ou plus sous la cible : un cran en dessous. Un seul cran, militaire compris. Rend la charge des séries
// suivantes, ou null si rien ne change. sansHausse : une décharge prescrite (Tony ou la règle) ne remonte pas en
// cours de séance, même à 4+ en réserve : c'est le but de la décharge (audit d'ergonomie du 2026-12-08) ; la baisse
// sur un échec reste.
function autoregulation(nom, f, vise, pas, sansHausse = false) {
  if (!(f?.c > 0) || f.e == null) return null;
  if (f.e >= RESERVE_MAX) {
    if (sansHausse) return null;
    const maxi = plafondDe(nom);
    let c = f.c + pas;
    if (maxi != null && c > maxi) c = maxi;
    return c > f.c ? c : null;
  }
  if (f.e === 0 && f.r < vise - 1) {
    const c = Math.max(pas, f.c - pas);
    return c < f.c ? c : null;
  }
  return null;
}

// ───────────────────────────────────────── les lignes de séries

// Chaque exercice se lit en lignes, comme dans openGym : les séries faites, puis les séries prévues,
// pré-remplies. Une ligne prévue reprend la ligne d'avant (la dernière série faite, ou la cible),
// sauf si on l'a réglée : régler la charge d'une ligne la fait suivre aux suivantes. Une ligne faite
// se corrige directement (charge, répétitions, réserve) au lieu d'être retirée puis refaite.
// Ce qu'on note pour un exercice : « charge » (kg × répétitions), ou, pour la posture et la mobilité,
// « reps » (des répétitions, sans kilos) ou « duree » (une tenue en secondes : étirements). Déduit de
// la séance et de la fiche ; le bouton « en secondes / en répétitions » de la carte le change pour de bon.
function mesureDe(nom) {
  const choix = lire(`carnet:mesure:${nom}`);
  if (choix) return choix;
  const x = ctx?.exercices?.find((y) => y.nom === nom);
  if (x?.seance !== "posture" && x?.groupe !== "mobilité") return "charge";
  const dosage = FICHES[nom]?.dosage || "";
  return /^Étirement/i.test(nom) || /^\d+\s*s\b|×\s*\d+\s*s\b/.test(dosage) ? "duree" : "reps";
}
// La mesure d'une série de l'exercice. Faite, elle garde la sienne (u: "s", une tenue), même si l'exercice se compte
// autrement depuis : « 30 s » devenait « 30 rép. ».
const mesureSerie = (nom, x) => { const m = mesureDe(nom); return m === "charge" || !x?.t && !x?.fait ? m : x.u === "s" ? "duree" : "reps"; };
// Une série en texte, selon la mesure : « 22×8 », « 10 rép. », « 45 s ». x : la série faite, s'il y en a une.
const serieTxt = (nom, c, r, x = null) => ({ reps: `${r} rép.`, duree: `${r} s` })[mesureSerie(nom, x)] || `${kg(c)}×${r}`;

// La saisie d'un exercice à sa première lecture du jour. Rien encore de fait : les échauffements de la dernière
// séance (mêmes charges, mêmes répétitions) sont prévus d'office, comme si « + échauffement » avait été touché ;
// chacun se retire par sa pastille (« Retirer cet échauffement prévu »).
const SANS_ECH = `carnet:sans-ech:${jour}`, sansEch = new Set(lire(SANS_ECH, []));
function saisieNeuve(nom, commence) {
  const st = { edits: {}, extra: 0, ech: 0, echEdits: {} };
  // Ni pour une paire de superset active (l'échauffement du partenaire, avec son repos, casserait l'enchaînement),
  // ni pour un exercice dont l'échauffement prévu a été retiré aujourd'hui (sansEch : un changement de type vide la
  // saisie, il ne doit pas le faire revenir).
  if (commence || mesureDe(nom) !== "charge" || ssActif(nom) || sansEch.has(nom)) return st;
  for (const s of toutesSeances()) {
    if (s.jour >= jour) continue;
    const e = s.exos?.find((x) => x.nom === nom && x.series?.length);
    if (!e) continue;
    (e.ech || []).slice(0, 2).forEach((x, k) => { st.echEdits[k] = { c: x.c, r: x.r }; st.ech++; });
    break;
  }
  return st;
}
function lignesDe(nom) {
  const e = seanceDuJour().exos.find((x) => x.nom === nom);
  const faites = e?.series || [];
  const der = derniereFois(nom);
  const st = (saisie[nom] ||= saisieNeuve(nom, faites.length || e?.ech?.length));
  st.echEdits ||= {}; st.ech ||= 0;
  const mode = mesureDe(nom);
  const sc = schemaDe(nom);
  // Sans historique, aucune charge proposée (c: null, « ? ») : elle est à choisir avant la première série.
  const ci = der ? cible(der, nom) : mode === "charge" ? { sens: "premiere", c: null, r: sc.reps, rs: Array(sc.series).fill(sc.reps),
    texte: `première fois : prends une charge pour ~${sc.reps} répétitions à 2-3 en réserve` } : null;
  // Le nombre de séries de la consigne : celui de Tony (3×6 quand le schéma en dit 4), une de moins après une longue pause.
  // Séance courte : au plus son plafond, sans jamais descendre sous ce qui est fait.
  const entier = ci?.rs?.length || sc.series, quota = quotaCourt(nom);
  const n = quota == null ? entier : Math.min(entier, Math.max(quota, faites.length)), ecarte = n < entier;
  const pas = pasDe(nom);
  // Après la première série faite (sa réserve notée), les suivantes prennent la charge de l'autorégulation.
  const auto = mode === "charge" && faites.length === 1 ? autoregulation(nom, faites[0], ci?.rs?.[0] ?? sc.reps, pas, ["decharge", "reprise"].includes(ci?.sens)) : null;
  // Une ligne prévue reprend la charge travaillée, mais vise toujours les répétitions de la cible
  // pour son rang (ci.rs[k] : « vise 8, 8, 6 » donne 8, 8, 6 ; sc.reps sans cible), jamais celles
  // d'une série ratée : rater 6 au lieu de 8 ne doit pas faire proposer 6 aux séries suivantes, et la
  // prochaine séance repart de la cible, sans re-réglage. Régler une ligne fait suivre sa charge, pas
  // ses répétitions, qui restent celles de la cible de chaque rang.
  const dose = schemaFiche(nom)?.reps;
  let prec = mode === "duree" ? { c: 0, r: der?.series?.[0]?.[1] || dose || 30 }
    : mode === "reps" ? { c: 0, r: der?.series?.[0]?.[1] || dose || 10 }
    : { c: auto ?? (faites.length ? faites[faites.length - 1].c : (ci?.c ?? der?.series?.[0]?.[0] ?? null)),
        r: ci?.r ?? sc.reps };
  const L = faites.map((x, k) => ({ k, c: x.c, r: x.r, e: x.e, u: x.u, fait: true }));
  // « Arrêter cet exercice ici » (st.stop, menu ⋯) : les séries du programme pas encore faites tombent pour la journée ;
  // « + une série » en rajoute une (st.extra).
  for (let j = 0; j < (st.stop ? 0 : Math.max(0, n - faites.length)) + st.extra; j++) {
    const k = faites.length + j;
    const ed = st.edits[k];
    prec = { ...prec, ...(ed || {}) };
    const r = mode === "charge" && !ed?.r && ci?.rs ? (ci.rs[k] ?? ci.rs[ci.rs.length - 1]) : prec.r;
    L.push({ k, c: prec.c, r, fait: false });
  }
  const k0 = faites.length;   // la prochaine série
  // L'échauffement : à part (e.ech), hors séries, volume, récupération et cible. Une ligne prévue
  // part de la moitié de la charge de travail × 10, puis des trois quarts × 5, au pas de l'exercice.
  const travail = L[0]?.c || 0;
  const faitsE = e?.ech || [];
  const W = faitsE.map((x, k) => ({ k, c: x.c, r: x.r, fait: true }));
  for (let j = 0; j < (n || st.extra ? st.ech : 0); j++) {
    const k = faitsE.length + j, base = [[0.5, 10], [0.75, 5]][Math.min(k, 1)];
    const auto = { c: travail ? Math.max(0, Math.round(travail * base[0] / pas) * pas) : 0, r: base[1] };
    W.push({ k, ...auto, ...(st.echEdits[k] || {}), fait: false });
  }
  const ks = choisie?.[0] === nom && L.some((l) => l.k === choisie[1] && l.fait) ? choisie[1] : null;
  // Arrêté ici : le compte prévu (« 2/4 », avancement, carte « fait », plan de la montre) est celui des séries faites.
  return { e, L, W, k0, ks, der, ci: mode === "charge" ? ci : null, n: st.stop ? faites.length : n, st, pas, mode, auto, ecarte };
}

// Le pas des boutons − / + d'un exercice (et le cran de la cible) : 2 kg aux haltères et au militaire (même règle
// que pas_de de herdr-sante : l'historique qui saute des paires, 22 puis 28, donnerait un cran faux) ; ailleurs le
// plus petit écart entre deux charges déjà notées (un cran de machine, 32 → 39), 2,5 kg sans historique. Le champ
// prend le reste.
// avecJour : les charges du jour comptent (pour la cible tirée de la séance du jour elle-même, le bilan) ; sinon non,
// ni par les séances du téléphone ni par le contexte du PC, qui peut déjà connaître la séance en cours.
function pasDe(nom, avecJour = false) {
  if (nom.toLowerCase().includes("haltères") || HALTERES.has(nom)) return PAS_HALTERES;
  const cs = new Set();
  // Sans la séance du jour : une charge inédite notée aujourd'hui changeait le cran, donc la consigne tirée de la
  // dernière fois, en plein exercice (les séries prévues passaient de 9×9 à 9×12).
  const avant = (j) => avecJour || j < jour;
  for (const s of toutesSeances()) if (avant(s.jour)) for (const e of s.exos || []) if (e.nom === nom) for (const x of e.series || []) if (x.c > 0) cs.add(x.c);
  const h = ctx?.historique?.[nom];
  if (h && avant(h.jour)) for (const [c] of h.series || []) if (c > 0) cs.add(c);
  for (const p of ctx?.progres?.[nom] || []) if (avant(p[0])) for (const [c] of p[3] || []) if (c > 0) cs.add(c);
  const v = [...cs].sort((a, b) => a - b);
  let pas = Infinity;
  for (let i = 1; i < v.length; i++) pas = Math.min(pas, v[i] - v[i - 1]);
  return pas >= 0.5 && pas <= 10 ? Math.round(pas * 4) / 4 : 2.5;
}

// Une série faite retirée ou ajoutée décale les lignes prévues qui suivent, et leurs réglages.
function decaler(nom, depuis, d) {
  const st = saisie[nom];
  if (!st) return;
  st.edits = Object.fromEntries(Object.entries(st.edits).map(([k, v]) => [Number(k) > depuis ? Number(k) + d : Number(k), v]));
}

// Une ligne notée par un appui de la montre (marque m) et retirée au téléphone : l'appui rejoint les annulés du
// jour, sinon sa copie passée par la base renoterait la série à la relève suivante.
// L'heure gardée est celle de la ligne (mt) : deux lignes peuvent porter le même id (verdictAppui), NOTES n'a
// que la dernière.
function oublierAppuiMontre(ligne) {
  if (!pont || !ligne?.m) return;
  ecrireOuDire(ANNULES, [...lire(ANNULES, []), { id: ligne.m, ts: ligne.mt ?? lire(NOTES, {})[ligne.m] ?? null }]);
}

// Un échauffement fait retiré (d = -1) : les réglages des échauffements prévus suivent leur rang.
function decalerEch(nom, d) {
  const st = saisie[nom];
  if (st) st.echEdits = Object.fromEntries(Object.entries(st.echEdits || {}).map(([k, v]) => [Number(k) + d, v]).filter(([k]) => k >= 0));
}
// Une série retirée : les questions de réserve en cours (la série qui vient d'être faite, celle en attente d'une paire
// de superset) suivent leur série ; celle de la série retirée tombe.
function recalerEfforts(nom, i) {
  for (const cle of ["effort", "effortAvant"]) {
    const ef = minu?.[cle];
    if (ef?.nom !== nom || ef.i < i) continue;
    if (ef.i === i) delete minu[cle]; else ef.i--;
  }
}
function retirerSerie(nom, i) {
  const s = seanceDuJour(), e = s.exos.find((z) => z.nom === nom);
  if (!e?.series?.[i]) return;
  const [serie] = e.series.splice(i, 1);
  oublierAppuiMontre(serie);
  const ordre = s.exos.indexOf(e);
  if (!e.series.length && !e.ech?.length && !e.note && !e.hp) s.exos = s.exos.filter((z) => z !== e);
  decaler(nom, i, -1);
  // Les questions de réserve telles qu'avant le retrait : « Annuler » les remet (sinon la question, décalée d'un
  // rang, visait la série d'avant et écrasait sa réserve).
  const efforts = minu ? { minu, effort: minu.effort && { ...minu.effort }, effortAvant: minu.effortAvant && { ...minu.effortAvant } } : null;
  // La réserve demandée pendant le repos suit sa série (un rang plus haut), ou tombe avec elle, comme dans
  // annulerAppui : sans cela la réponse, au téléphone ou au poignet, allait à la série d'après. garder() : le
  // minuteur est réécrit et la montre prévenue.
  const avantEf = JSON.stringify([minu?.effort, minu?.effortAvant]);
  recalerEfforts(nom, i);
  if (minu && JSON.stringify([minu.effort, minu.effortAvant]) !== avantEf) garder();
  annulation = { nom, i, serie, ordre, efforts, ss: e.ss };
  toast(`Série ${serieTxt(nom, serie.c, serie.r, serie)} retirée`, true);
  choisie = null; sauver();
}

// ───────────────────────────────────────── récupération, volume, équilibre

// Même calcul que le panneau (herdr-sante, recuperation) : 8 séries difficiles font une dose, une
// série avec beaucoup de répétitions en réserve compte moins, la dose s'efface de moitié en 24 à 48 h
// selon le muscle. Le PC envoie les doses des 7 derniers jours ; les séances du téléphone plus
// récentes que sa dernière synchro remplacent les siennes, pour que la séance du jour compte déjà.
const poidsReserve = (e) => (e == null || e <= 2 ? 1 : Math.max(0.3, 1 - 0.7 * (e - 2) / 4));
const groupeDe = (nom) => ctx?.exercices?.find((x) => x.nom === nom)?.groupe;
// Les muscles d'un exercice et ce qu'y vaut une série : 1 pour le groupe principal, ½ pour chaque
// secondaire (colonne « Secondaires » d'exercices.md), comme sur le PC.
function musclesDe(nom) {
  const x = ctx?.exercices?.find((y) => y.nom === nom);
  if (!x?.groupe) return [];
  return [[x.groupe, 1], ...(x.secondaires || []).filter((g) => g !== x.groupe).map((g) => [g, 0.5])];
}
const nSeries = (n) => String(Math.round(n * 10) / 10).replace(".", ",");
const seancesRecentes = () => toutesSeances().filter((s) => s.jour >= (ctx?.genere?.slice(0, 10) || "")
  && s.exos?.some((e) => e.series?.length));

function doses() {
  const out = { ...(ctx?.doses || {}) };
  for (const s of seancesRecentes()) {
    for (const k of Object.keys(out)) if (k.startsWith(s.jour)) delete out[k];
    const ts = s.exos.flatMap((e) => (e.series || []).map((x) => x.t)).filter(Boolean), rang = rangHeure(ts);
    const debut = ts.sort((a, b) => (rang(a) < rang(b) ? -1 : 1))[0];   // commencée le soir : 0 h 05 vient après 23 h 50
    const k = `${s.jour}T${(debut || "18:00").slice(0, 5)}`;
    for (const e of s.exos) {
      if (!e.series?.length) continue;
      const v = e.series.reduce((a, x) => a + poidsReserve(x.e), 0) / 8;
      for (const [g, w] of musclesDe(e.nom)) if (ctx?.demi_vie?.[g]) (out[k] ||= {})[g] = (out[k][g] || 0) + v * w;
    }
  }
  return out;
}

function recup() {
  // groupe → fatigue de 0 à 1 ; sous 0,25 prêt, sous 0,5 presque, au-delà fatigué.
  const hl = ctx?.demi_vie || {}, maintenant = Date.now(), reste = {};
  for (const [k, gs] of Object.entries(doses())) {
    const age = (maintenant - new Date(k).getTime()) / 36e5;   // « AAAA-MM-JJTHH:MM » : heure locale
    if (age > 7 * 24) continue;
    for (const [g, v] of Object.entries(gs)) if (hl[g]) reste[g] = (reste[g] || 0) + v * 0.5 ** (Math.max(0, age) / hl[g]);
  }
  return Object.fromEntries(Object.entries(reste).map(([g, v]) => [g, 1 - Math.exp(-v)]));
}
const etatRecup = (f) => (f >= 0.5 ? "rouge" : f >= 0.25 ? "jaune" : "vert");

function seriesGroupes() {
  // jour → {groupe: séries} sur 4 semaines : celles du PC, plus les séances récentes du téléphone.
  const out = { ...(ctx?.series_groupes || {}) };
  for (const s of seancesRecentes()) {
    const j = (out[s.jour] = {});
    for (const e of s.exos) {
      // Cardio et mobilité ne chargent pas un muscle : hors silhouette, comme sur le PC.
      if (e.series?.length) for (const [g, w] of musclesDe(e.nom)) if (g !== "cardio" && g !== "mobilité") j[g] = (j[g] || 0) + e.series.length * w;
    }
  }
  return out;
}

function volume(depuis) {
  const v = {};
  for (const [j, gs] of Object.entries(seriesGroupes())) if (j >= depuis) for (const [g, n] of Object.entries(gs)) v[g] = (v[g] || 0) + n;
  return v;
}

function prochaine() {
  // La séance du jour selon la rotation, reprise après la dernière séance connue.
  const rot = ctx?.rotation || ["push", "pull", "legs", "repos"];
  const der = toutesSeances().find((s) => s.jour < jour && rot.includes(s.type) && s.exos?.some((e) => e.series?.length));
  let d = der ? { jour: der.jour, type: der.type } : null;
  if (ctx?.derniere && ctx.derniere.jour < jour && (!d || ctx.derniere.jour > d.jour)) d = ctx.derniere;
  if (!d) return rot.find((x) => x !== "repos") || "push";
  const i = rot.indexOf(d.type);
  let n = rot[(i + 1) % rot.length];
  const ecart = (new Date(jour) - new Date(d.jour)) / 864e5;
  if (n === "repos" && ecart >= 2) n = rot[(i + 2) % rot.length];
  return n;
}

// ───────────────────────────────────────── enregistrement

let envoi = null;
// Une séance notée « autre » ou « posture » dont tous les exercices faits sont d'une même séance de la
// rotation (des jambes un soir de repos…) prend ce type : sinon la rotation repartait de travers.
function typeReel(d) {
  if (!["autre", "posture"].includes(d.type)) return d.type;
  const faits = d.exos.filter((e) => e.series?.length).map((e) => (ctx?.exercices || []).find((x) => x.nom === e.nom)?.seance);
  const types = new Set(faits);
  return faits.length && types.size === 1 && ["push", "pull", "legs"].includes(faits[0]) ? faits[0] : d.type;
}

// L'heure de modification d'une séance, strictement croissante : deux écritures dans la même milliseconde (un lot
// de gestes de la montre) ne portent jamais le même maj, que le PC et envoyerEnMemoire comparent.
function horodater(d) { d.maj = new Date(Math.max(Date.now(), (Date.parse(d.maj) || 0) + 1)).toISOString(); }
// ───── La version commune avec la base, par jour (« carnet:commun:<jour> ») : { doc, essais }. doc : la dernière séance que la
// base a rendue ou acceptée (null : elle n'en a pas) ; essais : les envois partis sans réponse, peut-être arrivés. Chaque
// envoi dit de quelle version il part (p_base) : si la base en a une autre (carnet ouvert ailleurs, correction du PC), elle
// refuse, et les deux sont réunies (fusion.js) au lieu que la dernière écrite efface l'autre (audit du 2026-12-28 : une
// case de Santé cochée sur un second appareil vidait la séance). Sans version connue (copie d'avant la v85), pas de garde.
const COMMUN = "carnet:commun:";
const communVif = {};   // la même, en mémoire vive : seule à rester quand la mémoire du téléphone est pleine
const lireCommun = (j) => lire(COMMUN + j) || communVif[j] || null;
const poserCommun = (j, d, essais = []) => {
  communVif[j] = JSON.parse(JSON.stringify({ doc: d ?? null, essais }));
  if (!ecrire(COMMUN + j, communVif[j])) { try { localStorage.removeItem(COMMUN + j); } catch {} }
};
// Avant la première écriture d'un jour : ce que le téléphone en a déjà, s'il est à jour de la base.
function retenirCommun(j, dist = null) {
  if (lireCommun(j)) return;
  const local = lire(`carnet:seance:${j}`);
  if (local?.sale) return;
  poserCommun(j, local?.doc && (local.doc.maj || "") >= (dist?.maj || "") ? local.doc : dist);
}
let baseSansGarde = false;   // la base n'a pas encore la fonction qui compare (migration 2026-12-28) : envoi comme avant
// Envoie la journée d. Rend null si la base l'a prise, sinon la version de la base, à réunir ; lève si l'envoi a raté.
async function envoyerSeance(d) {
  const envoye = JSON.parse(JSON.stringify(d)), j = envoye.jour, commun = lireCommun(j);
  const params = { p_jour: j, p_doc: envoye };
  // Le même document réessayé ne compte qu'une fois : sinon quelques échecs de réseau chassaient l'envoi réellement arrivé, et
  // une série retirée depuis revenait.
  if (commun && !commun.essais.some((x) => x.maj === envoye.maj)) poserCommun(j, commun.doc, [...commun.essais, envoye].slice(-12));
  try {
    if (commun && !baseSansGarde) {
      try { await api("carnet_ecrire", { ...params, p_base: commun.doc?.maj ?? "" }); }
      catch (e) { if (e.code !== "PGRST202") throw e; baseSansGarde = true; await api("carnet_ecrire", params); }
    } else await api("carnet_ecrire", params);
  } catch (e) {
    if (e.code !== "CA409") throw e;
    const autre = seancePropre(JSON.parse(e.details));
    if (!autre) throw e;   // refusée sans dire sa version : pas envoyée
    return autre;
  }
  poserCommun(j, envoye);
  return null;
}
// La base avait une autre version de la journée : les deux réunies. Rend la séance à garder et à renvoyer.
function reunirAvec(ici, distant) {
  const j = ici.jour, commun = lireCommun(j);
  // Un envoi d'ici arrivé sans que sa réponse le soit : c'est lui, la version commune.
  const arrive = commun?.essais?.find((x) => pareil(x, distant));
  const d = reunirSeances(arrive || commun?.doc, ici, distant);
  poserCommun(j, distant);
  horodater(d);
  return d;
}
// Remplace la séance du jour en mémoire : les questions en cours (réserve, « Ta série N ») suivent leur série.
function changerDoc(neuf) {
  const series = ["effort", "effortAvant"].map((cle) => [cle, minu?.[cle], serieDEffort(minu?.[cle])]);
  doc = neuf;
  for (const [cle, ef, x] of series) {
    if (!x) continue;
    const i = doc.exos.find((e) => e.nom === ef.nom)?.series?.findIndex((y) => y.t === x.t && pareil(y, x)) ?? -1;
    if (i >= 0) ef.i = i; else delete minu[cle];
  }
  if (minu && series.some(([, , x]) => x)) garder();
  choisie = null;
}
function reprendreReunie(distant) {
  changerDoc(reunirAvec(doc, distant));
  memoirePleine = !ecrireSeance(`carnet:seance:${jour}`, { doc, sale: true });
  retenirVu();
  dessiner(true);
}
// Deux onglets du même navigateur partagent le stockage, pas la séance en mémoire : l'onglet resté en arrière écrivait sa
// vieille copie par-dessus celle de l'autre, et l'envoyait en annonçant la version de l'autre (second audit du 2026-12-28).
// docVu : la séance telle que cet onglet l'a lue ou écrite en dernier. Si le stockage en a une autre, elle est réunie à
// celle d'ici : au retour à l'écran, dès que l'autre onglet écrit (« storage »), et avant toute écriture (sauver).
let docVu = doc && JSON.parse(JSON.stringify(doc));
function retenirVu() { docVu = JSON.parse(JSON.stringify(doc)); }
function rattraperOnglet() {
  const ecrit = memoirePleine ? null : lire(`carnet:seance:${jour}`)?.doc;
  // Plus ancienne que ce que cet onglet a vu : ce n'est pas une écriture de l'autre onglet, c'est une copie restée en arrière.
  if (!ecrit || ecrit.maj === docVu?.maj || ecrit.maj === doc?.maj || plusRecente(docVu, ecrit)) return false;
  changerDoc(doc && !pareil(doc, docVu) ? reunirSeances(docVu, doc, ecrit) : ecrit);
  docVu = JSON.parse(JSON.stringify(ecrit));
  return true;
}
window.addEventListener("storage", (ev) => { if (ev.key === `carnet:seance:${jour}` && rattraperOnglet()) dessiner(true); });
function sauver() {
  rattraperOnglet();
  retenirCommun(jour);
  { const err = erreursRecentes(); if (err.length) doc.err = err; }
  doc.type = typeReel(doc);
  horodater(doc);
  memoirePleine = !ecrireSeance(`carnet:seance:${jour}`, { doc, sale: true });
  retenirVu();
  clearTimeout(envoi);
  envoi = setTimeout(synchroniser, 800);
  if (memoirePleine) direMemoirePleine(); else etat("attente", "à envoyer");
}
// La séance n'a pas pu être écrite sur le téléphone : elle part quand même à la base (envoyerEnMemoire), et c'est dit.
let pleinDit = false;
function direMemoirePleine() {
  etat("erreur", "mémoire pleine");
  if (!pleinDit) { pleinDit = true; toast("Mémoire du téléphone pleine : la séance n'est gardée que tant que l'appli reste ouverte. Capte du réseau pour l'envoyer."); }
}
// Une écriture qui compte hors de la séance du jour (séance d'un autre jour, appuis annulés, dernier geste de la
// montre) : rend false et le dit si elle n'a pas tenu, pour que l'appelant ne tienne rien pour noté.
const ecrireOuDire = (k, v) => ecrire(k, v) || (direMemoirePleine(), false);
// Mémoire pleine : la séance du jour, qui n'existe qu'en mémoire, est envoyée telle quelle, une fois par version
// (majEnvoyee : son doc.maj). Rend false si l'envoi a raté.
let majEnvoyee = null;
// La séance du jour s'écrit coûte que coûte : si la place manque, ce que le serveur redonnera à la prochaine lecture
// part d'abord (son cache des séances, les vieilles séances déjà envoyées, l'historique du matin, le contexte du PC :
// plus de 250 ko pour une séance de 2 ko). Ce qui est en mémoire (ctx, distantes) reste jusqu'au rechargement. La
// « mémoire pleine » ne reste donc possible que si même cela ne suffit pas.
function ecrireSeance(k, v) {
  if (ecrire(k, v)) return true;
  const retirer = (x) => { try { localStorage.removeItem(x); } catch {} return ecrire(k, v); };
  if (retirer("carnet:seances")) return true;
  try { for (const x of Object.keys(localStorage)) if (x.startsWith("carnet:seance:") && x !== k && lire(x)?.sale === false) localStorage.removeItem(x); } catch {}
  seancesLues = null;
  return ecrire(k, v) || retirer("carnet:hist-avant") || retirer("carnet:ctx");
}
// La base a plus de séries du jour que le téléphone (sa copie, restée en arrière faute de place, a dû être retirée) :
// marqué pour la journée. Si l'appli est rechargée et qu'une série est notée avant d'avoir relu la base, la séance
// repartie de zéro est réunie à celle de la base à la lecture suivante, au lieu de l'écraser (lireServeur).
const BASE_DEVANT = `carnet:base-devant:${jour}`;
function reunirAvecBase(serveur) {
  const cle1 = (x) => `${x.t}|${x.c}|${x.r}`;
  for (const e of serveur.exos || []) {
    const l = doc.exos.find((x) => x.nom === e.nom);
    if (!l) { doc.exos.push(JSON.parse(JSON.stringify(e))); continue; }
    for (const champ of ["series", "ech"]) {
      const vus = new Set((e[champ] || []).map(cle1)), neuves = (l[champ] || []).filter((x) => !vus.has(cle1(x)));
      if (e[champ]?.length || neuves.length) l[champ] = [...JSON.parse(JSON.stringify(e[champ] || [])), ...neuves];
    }
  }
  for (const k of ["note", "poids", "fin", "hp"]) if (doc[k] == null || doc[k] === "") if (serveur[k] != null) doc[k] = serveur[k];
}
async function envoyerEnMemoire() {
  const maj = doc.maj;
  if (maj === majEnvoyee) return true;
  try {
    const autre = await envoyerSeance(doc);
    if (autre) { reprendreReunie(autre); return false; }   // réunie : elle repart au prochain passage
  } catch { return false; }
  majEnvoyee = maj;
  // La base a la séance entière. La copie du téléphone, plus ancienne et encore « à envoyer », ne doit pas lui
  // survivre : au rechargement (nouvelle version, appli tuée), c'est elle qui repartait et écrasait la base. On tente
  // de l'écrire à jour (la place a pu revenir) ; sinon on la retire : le rechargement reprendra celle de la base.
  if (doc.maj === maj) {
    const k = `carnet:seance:${doc.jour}`;
    if (ecrireSeance(k, { doc, sale: false })) { memoirePleine = false; try { localStorage.removeItem(BASE_DEVANT); } catch {} }
    else { try { localStorage.removeItem(k); } catch {} seancesLues = null; ecrire(BASE_DEVANT, true); }
  }
  return true;
}

// La séance du jour est en lieu sûr : écrite sur le téléphone, ou sinon (mémoire pleine) partie à la base. Tant
// qu'elle ne l'est pas, ce que la montre a envoyé n'est pas tenu pour acquis (recevoirUneFois, integrerAppuis).
async function seanceGardee() { return !memoirePleine || !doc || await envoyerEnMemoire(); }

let enCours = false, relancer = false, reessai = 0, reunions = 0;
async function synchroniser() {
  if (!cle) return;
  if (enCours) { relancer = true; return; }   // un envoi à la fois ; celui-ci repartira à la fin
  enCours = true;
  let reste = 0, change = false, renvoyer = false;
  // La liste d'abord : une clé retirée ou ajoutée pendant un envoi décalait les rangs, et une journée était sautée.
  for (const k of Object.keys(localStorage).filter((x) => x.startsWith("carnet:seance:"))) {
    const x = lire(k);
    if (!x?.sale) continue;
    // Mémoire pleine : la séance du jour en mémoire est plus récente que sa copie écrite, c'est elle qui part
    // (envoyerEnMemoire, plus bas). La copie, renvoyée après, l'écraserait dans la base.
    if (memoirePleine && doc && x.doc?.jour === doc.jour) continue;
    try {
      const autre = await envoyerSeance(x.doc);
      if (autre) {   // la base a une autre version : réunies, puis renvoyées (trois fois de suite au plus, sinon plus tard)
        console.warn("séance réunie avec celle de la base", x.doc.jour);
        if (doc?.jour === x.doc.jour) reprendreReunie(autre);
        else {
          const j = x.doc.jour, commun = lireCommun(j), v = { doc: reunirAvec(lire(k)?.doc || x.doc, autre), sale: true };
          // Pas écrite : la version commune d'avant revient, sinon la copie non réunie partirait avec la bonne version et effacerait la base.
          if (!ecrire(k, v) && !(localStorage.removeItem("carnet:seances"), ecrire(k, v))) { poserCommun(j, commun?.doc, commun?.essais); reste++; continue; }
        }
        if (++reunions <= 3) change = true; else reste++;
        continue;
      }
      reunions = 0;
      // Partie avant que la mémoire se remplisse, arrivée après : la séance en mémoire repartira derrière elle.
      if (majEnvoyee && x.doc.jour === doc?.jour && x.doc.maj !== doc.maj) { majEnvoyee = null; renvoyer = true; }
      // Une série ajoutée pendant l'envoi garde la séance « à envoyer ». Le document entier est comparé, pas son
      // maj : à la même milliseconde (lot de la montre), la copie envoyée, plus ancienne, écrasait la séance.
      const actuel = lire(k);
      if (JSON.stringify(actuel?.doc) === JSON.stringify(x.doc)) ecrire(k, { doc: x.doc, sale: false });
      else change = true;   // modifiée pendant l'envoi : on renvoie tout de suite, pas dans 30 s
    } catch (e) {
      reste++;
      console.warn("envoi impossible", x.doc.jour, e.message);
      if (e.code === "28000") { etat("erreur", "clé refusée"); enCours = false; return; }
    }
  }
  // Après les copies écrites : la séance du jour restée en mémoire part en dernier, elle est la plus récente.
  if (doc && (memoirePleine || renvoyer) && !(await envoyerEnMemoire())) reste++;
  enCours = false;
  if (change || relancer) { relancer = false; return synchroniser(); }
  if (nPhotos) envoyerPhotos();
  // Un seul réessai en attente à la fois (chaque appel en empilait un de plus).
  clearTimeout(reessai);
  if (!reste && pontSuspendu) recevoirPont();   // la séance est partie : le lot de la montre resté en suspens s'acquitte
  if (reste) { etat(memoirePleine ? "erreur" : "attente", memoirePleine ? "mémoire pleine, pas envoyé" : navigator.onLine ? "gardé ici, nouvel essai…" : "hors ligne · gardé ici"); reessai = setTimeout(synchroniser, 30000); }
  else if (memoirePleine) { etat("attente", "envoyé, mais mémoire pleine"); publierPlan(); }
  else { etat("ok", doc?.maj ? "enregistré ✓" : ""); publierPlan(); }   // rien en attente : le plan suit la séance
}

// La lecture du serveur en cours (ou la dernière, résolue) : integrerAppuis l'attend avant de toucher une
// séance. luServeur : la dernière lecture a réussi (distantes est à jour).
// leger (retour à l'écran) : pas de nouvelle lecture si la dernière a moins d'une minute : entre deux séries on
// passe d'une appli à l'autre, et chaque retour retéléchargeait tout le contexte (~200 ko) sur le réseau de la salle.
let chargement = Promise.resolve(), luServeur = false, luA = 0;
async function charger(leger = false) {
  if (rattraperOnglet()) dessiner(true);
  if (!(leger && luServeur && Date.now() - luA < 60000)) await (chargement = lireServeur());
  reveil++;
  synchroniser(); dessiner(true);
  // Les appuis de l'appli montre d'abord : le plan publié (forcé) les a déjà retirés.
  integrerAppuis().then(() => publierPlan(true));
}
async function lireServeur() {
  try {
    const r = await api("carnet_lire", {}, 45000);   // ~200 ko : plus long à lire qu'un envoi
    if (r?.contexte) { ctx = r.contexte; ecrire("carnet:ctx", ctx); garderHistAvant(); }
    distantes = (r?.seances || []).map(seancePropre).filter(Boolean);
    ecrire("carnet:seances", distantes);
    // Une séance passée corrigée au PC ou sur un autre appareil : la copie d'ici, déjà envoyée, la suit.
    for (const d of distantes) {
      const k = `carnet:seance:${d.jour}`, x = d.jour !== jour && lire(k);
      if (x && !x.sale && plusRecente(d, x.doc) && !ecrire(k, { doc: d, sale: false })) { localStorage.removeItem(k); seancesLues = null; }
    }
    const serveur = distantes.find((s) => s.jour === jour);
    const local = lire(`carnet:seance:${jour}`);
    // La base avait plus que le téléphone (BASE_DEVANT) et une séance est repartie ici entre-temps : réunies.
    if (serveur && lire(BASE_DEVANT) && doc && doc !== serveur && doc.exos.some((e) => e.series?.length || e.ech?.length) && (doc.maj || "") > (serveur.maj || "")) {
      reunirAvecBase(serveur);
      try { localStorage.removeItem(BASE_DEVANT); } catch {}
      sauver();
    } else if (serveur && lire(BASE_DEVANT) && !local) { try { localStorage.removeItem(BASE_DEVANT); } catch {} }
    // La séance du jour saisie ailleurs (autre téléphone, navigateur) et rien d'en attente ici.
    if (serveur && !local?.sale && (!doc || (serveur.maj || "") > (doc.maj || ""))) {
      doc = serveur;
      // Pas écrite : la copie du téléphone, en arrière, est retirée (comme envoyerEnMemoire). Gardée, le geste suivant la prenait
      // pour l'écriture d'un autre onglet, et ce que l'autre appareil avait ajouté passait pour retiré.
      if (!ecrireSeance(`carnet:seance:${jour}`, { doc, sale: false })) { localStorage.removeItem(`carnet:seance:${jour}`); seancesLues = null; ecrire(BASE_DEVANT, true); }
      retenirVu();
    }
    // La version commune : celle que la base vient de rendre, sauf si un envoi d'ici, plus récent, l'a déjà dépassée.
    if (!lire(`carnet:seance:${jour}`)?.sale && (serveur?.maj || "") >= (lireCommun(jour)?.doc?.maj || "")) poserCommun(jour, serveur);
    // Le type proposé à l'ouverture venait du cache du téléphone : tant que rien n'est noté ni choisi, il suit
    // la rotation telle que le serveur la connaît (séance racontée au PC, premier lancement).
    if (typeAuto && doc && !doc.exos.length && !local && !serveur) { typeDeLaRotation(); }
    luServeur = true; luA = Date.now();
    setTimeout(prechargerVideos, 5000);   // les vidéos du programme, après la lecture et l'envoi du jour
    etat("ok", ctx?.genere ? `PC vu ${ctx.genere.slice(8, 10)}/${ctx.genere.slice(5, 7)} ${ctx.genere.slice(11, 16)}` : "");
  } catch (e) {
    luServeur = false;
    console.warn("lecture impossible", e.message);
    if (e.code === "28000") { cle = null; cleRefusee = true; localStorage.removeItem("carnet:cle"); dessiner(); }
    etat("attente", "hors ligne");
  }
}

let etatVu = { classe: "", texte: "" };
function etat(classe, texte) {
  const e = $("#etat");
  e.className = `etat ${classe}`;
  e.textContent = texte;
  etatVu = { classe, texte };
  // La vue Exercice cache l'en-tête de la page : son sous-titre le répète tant que tout n'est pas enregistré.
  const g = document.getElementById("g-etat");
  if (g?.dataset) { g.className = etatTon(); g.textContent = etatCourt(!!g.dataset.seul); }
}
// En attente d'envoi (« à envoyer », « gardé ici, nouvel essai… ») : en retrait, la série est gardée sur le téléphone ; une erreur en rouge.
const etatTon = () => (etatVu.classe === "erreur" ? "rouge" : "gris");
// seul : l'état est le seul texte de sa ligne (aucune série encore), sans « · » devant.
const etatCourt = (seul = false) => (etatVu.classe === "attente" || etatVu.classe === "erreur" ? `${seul ? "" : " · "}${etatVu.texte}` : "");
// La fin du sous-titre de la vue Exercice : où en est la séance, et ce qui n'est pas encore enregistré.
// En série, l'en-tête porte aussi ‹ › ☰ ⋯ et son sous-titre est coupé à deux lignes : le suivi y serait tronqué
// (« 1/23… »), il passe en première ligne des infos (ligne : true), celle qui reste quand la fenêtre rétrécit.
function suiviGrand(s, ligne = false) {
  const { faites, prevues, duree } = avancement(s);
  const txt = faites ? `${faites}/${prevues} séries${duree ? ` · ${duree}` : ""}` : "";
  const seul = ligne && !txt;
  const et = `<span id="g-etat" class="${etatTon()}"${seul ? ' data-seul="1"' : ""}>${esc(etatCourt(seul))}</span>`;
  return ligne ? `<div class="g-suivi">${txt ? `séance : ${txt}` : ""}${et}</div>` : `${txt ? ` · ${txt}` : ""}${et}`;
}

// ───────────────────────────────────────── l'écran

let typeAuto = false;   // le type de la séance du jour vient de la rotation, pas d'un choix (voir lireServeur)
function seanceDuJour() {
  if (!doc) { doc = { jour, type: prochaine(), exos: [], note: "" }; typeAuto = true; }
  if (doc.type === "repos") doc.type = "autre";
  return doc;
}

// Le filtre de la Liste : « Masquer les terminés » cache les exercices dont toutes les séries prévues sont faites
// (la carte grisée « fait »). Retenu d'une ouverture à l'autre. La montre et la vue Exercice ne changent pas.
let masquerFinis = lire("carnet:masquer-finis", false);
function exosTermines(d) {
  return exosAffiches(d).filter((nom) => { const { n, L, ecarte } = lignesDe(nom); return (L.length || !ecarte) && (d.exos.find((x) => x.nom === nom)?.series?.length || 0) >= Math.max(n, L.length); });
}
function exosDeLaListe(d) {
  if (!masquerFinis) return exosAffiches(d);
  const finis = exosTermines(d);
  return exosAffiches(d).filter((nom) => !finis.includes(nom));
}
function basculerFinis() { masquerFinis = !masquerFinis; ecrire("carnet:masquer-finis", masquerFinis); }

// Rien de noté aujourd'hui (ni série ni échauffement) : il n'y a pas de séance à terminer.
const rienNote = (s) => !s.exos.some((e) => e.series?.length || e.ech?.length);

function exosAffiches(d) {
  // Un exercice remplacé (machine prise) cède sa place au remplaçant, tant qu'il n'a pas de série.
  const rempl = d.remplace || {};
  const prevus = [...new Set((ctx?.programme?.[d.type] || []).map((n) =>
    rempl[n] && !d.exos.find((x) => x.nom === n)?.series?.length ? rempl[n] : n))];
  for (const e of d.exos) if (!prevus.includes(e.nom)) prevus.push(e.nom);
  return prevus;
}

// La séance courte : les gros exercices (6 répétitions au plus au schéma) d'abord, à 3 séries, puis les autres à 2 dans
// l'ordre du programme, tant que 30 minutes y suffisent. Une série et son repos : 3,2 min pour un gros exercice, 2,25 pour
// les autres (séance du 2026-12-27 : 10 séries en 28 min). Ce qui est déjà fait compte dans les 30 minutes et reste ; il
// reste toujours au moins un exercice à faire.
const MIN_COURT = 30;
function quotasCourts(s) {
  const noms = exosAffiches(s), gros = (nom) => schemaDe(nom).reps <= 6, duree = (nom) => (gros(nom) ? 3.2 : 2.25);
  const faites = (nom) => s.exos.find((e) => e.nom === nom)?.series?.length || 0;
  let reste = MIN_COURT - noms.reduce((t, nom) => t + faites(nom) * duree(nom), 0), choisi = false;
  const q = {};
  for (const nom of [...noms.filter(gros), ...noms.filter((x) => !gros(x))]) {
    const f = faites(nom);
    if (resteSeriesStop(nom)) { q[nom] = f; continue; }   // arrêté ou sauté : il ne prend plus de temps
    const voulu = Math.max(0, Math.min(gros(nom) ? 3 : 2, schemaDe(nom).series) - f);
    let plus = Math.min(voulu, Math.floor(Math.max(0, reste) / duree(nom) + 1e-9));
    if (voulu && !choisi) { plus = voulu; choisi = true; }
    else if (plus < 2 && !f) plus = 0;   // une seule série d'un exercice pas commencé ne vaut pas l'installation
    q[nom] = f + plus; reste -= plus * duree(nom);
  }
  return q;
}
const resteSeriesStop = (nom) => !!saisie[nom]?.stop;   // arrêté pour aujourd'hui : ce n'est pas lui qui reste à faire
function basculerCourt() {
  court = court ? null : { q: quotasCourts(seanceDuJour()) };
  garderCourt();
}
// Le type proposé par la rotation. Inchangé, il ne touche pas à la séance courte (un exercice repris en entier le reste).
function typeDeLaRotation() {
  const t = prochaine(), neuf = t === "repos" ? "autre" : t;
  if (doc.type !== neuf) { doc.type = neuf; recalerCourt(); }
}
// Le type du jour a changé : les plafonds sont ceux de la nouvelle séance.
function recalerCourt() { if (court) { court = { q: quotasCourts(seanceDuJour()) }; garderCourt(); } }
function garderCourt() { if (court) ecrire(COURT, court); else try { localStorage.removeItem(COURT); } catch {} }
// Un exercice arrêté, ou écarté par la séance courte, repris en entier.
function reprendreExercice(nom) {
  delete lignesDe(nom).st.stop;
  if (court) { court.q[nom] = 99; garderCourt(); }
  if (resteSeries(nom)) refaireEnsuite(nom);
}
// Machine prise : un exercice qu'on s'apprête à faire alors qu'un autre du même muscle, placé après lui au programme, est
// déjà fait. Le muscle est fatigué, la charge s'en ressentira : rend le nom de cet autre (l'écran propose alors de ne pas
// compter l'exercice), ou null. Une seule proposition : elle s'en va à la deuxième série, ou dès qu'on y a répondu.
function ordreChange(nom) {
  const s = seanceDuJour(), e = s.exos.find((x) => x.nom === nom), series = e?.series || [], g = groupeDe(nom);
  if (!g || s.fin || horsProg(s, e) || series.length > 1 || mesureDe(nom) !== "charge") return null;
  const prog = (ctx?.programme?.[s.type] || []).map((x) => s.remplace?.[x] || x), rang = prog.indexOf(nom);
  if (rang < 0) return null;
  return prog.slice(rang + 1).find((x) => {
    const t = s.exos.find((y) => y.nom === x)?.series?.[0]?.t;
    return t != null && groupeDe(x) === g && (!series.length || t < (series[0].t ?? ""));
  }) || null;
}

// fond : un réaffichage qui ne vient pas d'un geste (lecture du serveur, photo envoyée). Lui seul attend qu'un champ
// en cours de saisie soit quitté ; un geste (bouton, série glissée, montre) redessine toujours, sinon la Liste restait
// périmée sous un champ gardé actif clavier fermé, et un second glissement visait la mauvaise série.
function dessiner(fond = false) {
  arreterEnchainementFini();
  // Point commun à tous les gestes : la saisie du jour est gardée, et un changement (saisie, paire de
  // superset activée, exercice proposé ensuite : « suiv », « go », une carte ouverte) republie le plan pour
  // la montre 1,5 s plus tard.
  // La saisie est écrite avant exoGrand(), dont les lignesDe y ajoutent les entrées par défaut.
  const s = JSON.stringify(saisie), o = reglagesDuJour();
  if (s !== saisieVue) ecrire(`carnet:saisie:${jour}`, saisie);
  garderOuvert();
  const g = exoGrand();
  if (s !== saisieVue || o !== ssOnVu || g !== exoGrandVu) {
    saisieVue = s; ssOnVu = o; exoGrandVu = g;
    programmerPublication();
  }
  if (vueAuto && (minu || doc?.exos?.some((e) => e.series?.length || e.ech?.length))) { vueAuto = false; vue = "exercice"; }
  grandVu = vueExercice();
  if (grandVu) { ecranAllume(); if (!history.state?.exercice) history.pushState({ exercice: 1 }, ""); }
  else if (verrou && !minu && (onglet !== "seance" || doc?.fin)) verrou.release?.().catch?.(() => {});   // hors séance, l'écran peut s'éteindre
  dessinerPage(fond === true); majGrand(true); majRepos(); majFeuille(); majTony();
  if (defileVers != null) { window.scrollTo(0, defileVers); defileVers = null; }
  envoyerPlanPont(); envoyerBulle();
}

// Un champ de la page en cours de saisie (note, poids, précision d'un repas) : la page n'est pas réécrite sous le
// doigt (le clavier se fermait, le texte pas encore validé était perdu) ; elle le sera en quittant le champ.
let conseilOuvert = false;   // le mot de Tony déplié en entier (Séance)
let pageEnAttente = false, pageOnglet = null, pageTard = 0;
// Avancement de la séance : séries faites sur séries prévues, et durée depuis la première (figée 20 min après la
// dernière). Pour la Liste et pour le sous-titre de la vue Exercice.
function avancement(s) {
  const faites = s.exos.reduce((a, e) => a + (e.series?.length || 0), 0);
  if (!faites) return { faites: 0, prevues: 0, duree: "" };
  const prevues = Math.max(faites, exosAffiches(s).reduce((t, nom) => { const { n, L } = lignesDe(nom); return t + Math.max(n, L.length); }, 0));
  const ts = s.exos.flatMap((e) => [...(e.series || []), ...(e.ech || [])].map((x) => x.t)).filter(Boolean);
  let duree = "";
  if (ts.length) {
    // Passé minuit : les heures d'avant 6 h d'une séance commencée le soir (après 18 h) sont du lendemain.
    const soir = ts.some((t) => t >= "18");
    const enMin = (t) => { const [a, b] = t.split(":").map(Number); return a * 60 + b + (soir && a < 6 ? 1440 : 0); };
    const n = new Date(s.fin ?? Date.now()), maint = enMin(n.toTimeString()), ms = ts.map(enMin);   // terminée : la durée ne bouge plus
    const der = Math.max(...ms), fin = (s.fin || jour === aujourdhui() || soir) && maint >= der && maint - der < 20 ? maint : der;
    duree = `${fin - Math.min(...ms)} min`;
  }
  return { faites, prevues, duree };
}

// La police agrandie dans les réglages d'Android grossit tout le texte de l'APK : mesurée ici, pour que les très grands
// chiffres de la vue Exercice ne grossissent pas en plus (index.html, --zoom).
let police = 1;
function mesurerPolice() {
  const e = document.createElement("i");
  e.className = "sonde-police"; document.body.append(e);
  // La taille calculée, elle, suit l'agrandissement ; la hauteur en « em » suit la taille demandée (Chromium) et ne voyait rien.
  const z = Math.max(e.offsetHeight, parseFloat(getComputedStyle(e).fontSize) || 0) / 100;
  e.remove();
  police = z > 1 && z < 4 ? z : 1;
  document.documentElement.style.setProperty("--zoom", police.toFixed(2));
  document.documentElement.classList.toggle("grande-police", z >= 1.12);
}
try { mesurerPolice(); } catch {}
document.addEventListener("visibilitychange", () => { if (!document.hidden) try { mesurerPolice(); } catch {} });

const SANS_CLE = ["seance", "musique"];   // les onglets qui marchent sans la clé du carnet
const TITRES = { sante: "Santé", progres: "Progrès", musique: "Musique", tony: "Tony" };
const majuscule = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");

function dessinerPage(fond = false) {
  const app = $("#app");
  const actif = document.activeElement;
  if (fond && cle && pageOnglet === onglet && (actif?.tagName === "INPUT" || actif?.tagName === "TEXTAREA") && app.contains(actif) === true) {
    pageEnAttente = true; return;
  }
  pageEnAttente = false; pageOnglet = onglet; clearTimeout(pageTard);
  const d = new Date();
  // Le grand titre dit où l'on est : le type de séance, ou l'onglet ; la date passe en petit, à côté de l'état d'envoi.
  $("#titre").textContent = !cle && onglet !== "musique" ? "FitTracking" : onglet === "seance" ? majuscule(seanceDuJour().type) : TITRES[onglet] || "FitTracking";
  $("#date").textContent = `${JOURS[d.getDay()]} ${jj(jour)}`;
  document.body.dataset.onglet = onglet;
  if (reglMus.ecarte || !pisteChargee) majMini();   // barre de son écartée ou rien de chargé : elle ne se montre que dans l'onglet Musique
  document.querySelectorAll("[data-onglet]").forEach((b) => {
    const ici = b.dataset.onglet === onglet;
    b.classList.toggle("choisi", ici);
    if (ici) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    b.disabled = !cle && !SANS_CLE.includes(b.dataset.onglet);   // sans clé, rien à y montrer : grisés au lieu de ne pas répondre
  });
  delete document.body.dataset.entamee;
  if (!cle && onglet !== "musique") {
    app.innerHTML = accueilSansCle();
    return;
  }
  if (onglet === "progres") { app.innerHTML = progres(); return; }
  if (onglet === "sante") { app.innerHTML = sante(); return; }
  if (onglet === "musique") { app.innerHTML = musique(); return; }
  if (onglet === "tony") { app.innerHTML = ""; return; }   // le panneau #tony (majTony)
  const s = seanceDuJour();
  const p = prochaine();
  const c = ctx?.conseil;
  let h = "", mots = "";   // mots : Tony, la récupération ; avant les exercices, puis dessous une fois la séance commencée
  if (c && ctx.aujourdhui === jour) {
    const long = String(c.texte ?? "").length > 220, v = visageTony(tonyEtat.doc?.humeur);
    mots += `<div class="carte conseil ${esc(c.niveau)}">${c.titre === "Tony" ? `<div class="mot-tete"><img src="${esc(v.image)}" alt="" width="36" height="36"><b>Tony</b></div>` : `<b>${esc(c.titre)}</b>`}`
      + `<div class="mot-texte ${long && !conseilOuvert ? "court" : ""}">${esc(c.texte)}</div>`
      + (long ? `<button class="mot-suite" data-conseil aria-expanded="${conseilOuvert}">${conseilOuvert ? "Réduire" : "Lire la suite"}</button>` : "")
      + (c.fatigue?.length ? `<div class="sous">↓ ${esc(c.fatigue.join(" · "))}</div>` : "")
      + (c.forme?.length ? `<div class="sous">↑ ${esc(c.forme.join(" · "))}</div>` : "")
      + (c.fond?.length ? `<div class="sous">≈ en fond : ${esc(c.fond.join(" · "))}</div>` : "") + `</div>`;
  } else if (p === "repos") {
    mots += `<div class="carte conseil"><b>Repos selon la rotation</b>Posture et étirements sur le tapis.</div>`;
  }
  // Séance terminée : dit en haut de la Liste (la carte du bas, sous tous les exercices, ne se voyait qu'en défilant).
  if (s.fin) h += `<div class="carte fin-seance"><b>Séance terminée</b> <span class="sous">à ${new Date(s.fin).toTimeString().slice(0, 5)} </span>
    <div class="actions"><button data-reprendre>Reprendre</button>${s.exos.some((e) => e.series?.length) ? `<button data-voir-bilan>Voir le bilan</button>` : ""}</div></div>`;
  if (s.excuse) h += `<div class="carte conseil"><b>Jour excusé : ${esc(s.excuse.tag)}</b>Ne compte pas comme un jour manqué.</div>`;
  const { faites: faitesTot, prevues, duree } = avancement(s), enCours = s.fin ? null : exoGrand();
  if (faitesTot) document.body.dataset.entamee = "1";   // séance commencée : l'en-tête se réduit à une bande
  // En tête, avant les messages : la planche (le muscle de l'exercice à faire), l'avancement, le choix du type.
  h = `<section class="hero">${buste(enCours, exosAffiches(s))}<div class="hero-texte">${faitesTot ? `<span><b>${faitesTot}</b> / ${prevues} séries</span>${duree ? `<span>${duree}</span>` : ""}` : ""}${
      groupeDe(enCours) && ZONES[groupeDe(enCours)] ? `<span class="hero-muscle">${esc(groupeDe(enCours))}</span>` : ""}</div></section>
    <div class="types">${TYPES.map((t) => `<div class="type"><button data-type="${t}" class="${t === s.type ? "choisi" : ""}" aria-pressed="${t === s.type}">${t}</button>${t === p ? `<span class="type-du-jour">du jour</span>` : ""}</div>`).join("")}</div>` + h;
  const rc = recup();
  if (Object.keys(rc).length) {
    const pasPrets = Object.entries(rc).filter(([, f]) => f >= 0.25).sort((a, b) => b[1] - a[1]);
    mots += `<div class="sous recup">${pasPrets.length ? "Encore fatigués : " + pasPrets.map(([g, f]) => `<span class="${etatRecup(f)}">${esc(g)} ${Math.round(f * 100)} %</span>`).join(" · ")
      + " · le reste est récupéré" : "Muscles récupérés"}</div>`;
  }
  if (ctx?.jambes_depuis != null && s.type !== "legs" && ctx.jambes_depuis > 5)
    mots += `<div class="sous alerte">Jambes : dernière séance il y a ${ctx.jambes_depuis} jours.</div>`;

  const sansProgramme = !ctx && !exosDeLaListe(s).length;
  if (sansProgramme) h += `<div class="carte conseil"><b>Ton programme n'est pas encore arrivé</b>Le PC l'enverra à sa prochaine synchro. En attendant, ajoute toi-même tes exercices.</div>`;
  // Le premier geste, en toutes lettres : toucher une ligne ouvre l'exercice, mais rien ne le disait (audit du 2026-12-28).
  if (enCours && !s.excuse && !minu) h += `<button class="gros" data-aller="${esc(enCours)}">${faitesTot ? "Continuer la séance" : "Commencer la séance"}</button>`;
  if (!s.fin && !s.excuse && (court || (enCours && ROTATION_COURTE.includes(s.type) && (ctx?.programme?.[s.type] || []).length > 2)))
    h += `<button class="lien court" data-court aria-pressed="${!!court}">${court ? "Séance courte · revenir à l'entière" : "Peu de temps ? Séance de 30 minutes"}</button>`;
  if (!faitesTot) h += mots;
  if (!sansProgramme) h += `<div class="l-tete"><span>Exercice</span><span>kg</span><span>répétitions par série</span></div>`;
  const termines = exosTermines(s).length;
  if (termines) h += `<button class="filtre-finis${masquerFinis ? " actif" : ""}" data-masquer-finis>${masquerFinis
    ? `Afficher les terminés (${termines})` : `Masquer les terminés (${termines})`}</button>`;
  for (const nom of exosDeLaListe(s)) {
    const e = s.exos.find((x) => x.nom === nom);
    const faites = e?.series || [];
    const { L, W, der, ci, n, ecarte } = lignesDe(nom);
    const hp = horsProg(s, e);
    // Toute la carte ouvre la vue Exercice (data-aller) ; les corrections se font là-bas.
    // « fait » quand plus rien n'est prévu, série en plus comprise (comme la vue Exercice et la montre).
    const prevuesN = Math.max(n, L.length);
    const partN = partenaireSuperset(nom), tg = [];
    if (partN && ssActif(nom)) tg.push(`<span class="tag ss">superset avec ${esc(partN)}</span>`);
    if (ecarte && !L.length) tg.push(`<span class="tag">pas aujourd'hui, séance courte</span>`);
    if (hp) tg.push(`<span class="tag jaune">pas compté aujourd'hui</span>`);
    if (!hp && ci?.decharge) tg.push(`<span class="tag jaune">${esc(ci.texte)}</span>`);
    const mm = memo(nom), premier = nom === enCours;
    // La charge en grand : celle de la série à faire, sinon la plus lourde faite. Les plaques ne portent que les
    // répétitions ; une série à une autre charge la dit en petit.
    const mode = mesureDe(nom), aVenir = L.find((l) => !l.fait), charge = mode !== "charge" || !L.length ? null : aVenir ? aVenir.c : Math.max(0, ...L.map((l) => l.c ?? 0));
    const plaque = (l) => `${l.r}${mesureSerie(nom, l) === "duree" ? "s" : ""}${mode === "charge" && l.c !== charge ? `<small>${kg(l.c)}</small>` : ""}`;
    const dit = (l) => `title="${esc(serieTxt(nom, l.c, l.r, l))}${l.e != null ? `, réserve ${l.e === 4 ? "4 ou plus" : l.e}` : ""}"`;
    h += `<div class="carte exo ${faites.length >= prevuesN ? "fait" : ""} ${premier ? "en-cours" : ""}" ${premier ? 'aria-current="step" ' : ""}data-exo="${esc(nom)}" data-aller="${esc(nom)}">
      <div class="e-nom"><h3><span class="nom">${esc(nom)}</span></h3><div class="sous">${der ? `${jj(der.jour)} : ${esc(formatSeries(der.series))}` : "pas encore d'historique"}</div></div>
      <div class="e-charge ${!hp && ci?.monte ? "monte" : ""}">${charge == null ? "" : kg(charge)}</div>`;
    // Les plaques : échauffement, faites (pleines), la prochaine (jaune), prévues. Glisser une faite vers la gauche la retire.
    // Les échauffements prévus aussi, comme dans la vue Exercice : ajoutés au menu ⋯ ou à la montre.
    const echF = (e?.ech || []).map((x) => `<span class="serie ech" data-ligne="0" data-nom="${esc(nom)}">éch. ${kg(x.c)}×${x.r}</span>`).join("")
      + W.filter((x) => !x.fait).map((x) => `<span class="prevue ech" data-ligne="0" data-nom="${esc(nom)}">éch. ${kg(x.c)}×${x.r}</span>`).join("");
    if (L.length || echF) h += `<div class="series" aria-label="${faites.length} séries faites sur ${prevuesN}">${L.map((l) => l.fait
      ? `<span class="serie" data-ligne="${l.k}" data-nom="${esc(nom)}" ${dit(l)}>${plaque(l)}</span>`
      : `<span class="prevue ${premier && faitesTot && l === aVenir ? "prochaine" : ""}" data-ligne="${l.k}" data-nom="${esc(nom)}" ${dit(l)}>${plaque(l)}</span>`).join("")}${echF}</div>`;
    if (tg.length || mm || e?.note) h += `<div class="e-plus">${tg.join("")}${mm ? `<div class="memo">Réglage : ${esc(mm)}</div>` : ""}${e?.note ? `<div class="remarque">Note : ${esc(e.note)}</div>` : ""}</div>`;
    h += `</div>`;
  }
  h += `<button class="lien" id="ajouter">+ Ajouter un exercice</button>`;
  // Sous le dernier exercice, là où l'on est en finissant ; en jaune quand il ne reste rien à faire.
  if (s.fin) h += "";   // dit en haut de la Liste
  else if (finAConfirmer) h += `<div class="carte fin-seance"><b>Fin de séance ?</b><div class="sous">Les séries pas faites ne seront pas notées.</div>
    <div class="actions"><button data-fin-non>Annuler</button><button data-fin-oui>Terminer</button></div></div>`;
  else if (!rienNote(s)) h += `<button class="fin-seance-bouton${enCours ? "" : " prete"}" data-fin-seance>Fin de séance</button>`;   // rien de noté : rien à terminer
  if (exosDeLaListe(s).some((nom) => lignesDe(nom).ci?.monte)) h += `<p class="sous astuce">Charge en jaune : plus lourd que la dernière fois.</p>`;
  if (faitesTot) h += `<p class="sous astuce">Glisser une série faite : vers la gauche pour la retirer, vers la droite pour la recopier.</p>`;
  if (faitesTot) h += mots;
  h += carteBulle();
  h += bilan(s, duree);
  // La note générale (seances.md, ligne « > ») se demande une fois, au bilan de fin (feuilleBilan) ; ici, elle se relit.
  if (s.note) h += `<div class="carte"><b>Note de séance</b><div>${esc(s.note)}</div></div>`;
  if (faitesTot) h += `<button class="lien petit" data-hp-seance>${s.hp ? "✓ Séance pas comptée dans tes progrès · annuler"
    : "Douleur, fatigue ? Ne pas compter cette séance dans tes progrès"}</button>`;
  else {
    // Un jour sans séance pour une raison valable : noté, il ne compte pas comme manqué.
    const ex = s.excuse;
    h += `<div class="carte"><b>${ex ? "Jour excusé" : "Pas de séance aujourd'hui ?"}</b>
      <span class="sous">${ex ? "ne compte pas comme un jour manqué" : "note pourquoi : le jour ne comptera pas comme manqué"}</span>
      <div class="motifs">${MOTIFS.map((m) => `<button data-excuse="${m}" class="${ex?.tag === m ? "choisi" : ""}">${m}</button>`).join("")}</div>
      ${ex ? `<input id="excuse-texte" value="${esc(ex.texte || "")}" placeholder="Un mot (facultatif) : grippe, déplacement…">` : ""}</div>`;
  }
  // Les exercices en pause et leur raison (longue, et la même chaque jour) : une ligne, dépliée d'un toucher.
  if (ctx?.pause?.length) h += `<details class="pause"><summary>En pause : ${ctx.pause.map((x) => esc(x.nom)).join(", ")}</summary>
    ${ctx.pause.map((x) => `<p><b>${esc(x.nom)}</b> : ${esc(x.raison)}</p>`).join("")}</details>`;
  app.innerHTML = h;
}

// rir (facultatif) : la réserve notée de chaque série, écrite « @2 » comme dans seances.md.
function formatSeries(series, rir = null) {
  let prec, out = [];
  series.forEach(([c, r], i) => {
    const e = rir?.[i];
    out.push((c !== prec ? `${kg(c)}×${r}` : String(r)) + (e != null ? `@${e === 4 ? "4+" : e}` : "")); prec = c;
  });
  return out.join(", ");
}

// 1RM estimé (Epley), comme le panneau : au-delà de 12 répétitions, la série compte pour 12 ; rien au poids du corps.
const e1rm = (c, r) => (c > 0 && r > 0 ? c * (1 + Math.min(r, 12) / 30) : 0);
const ROTATION_COURTE = ["push", "pull", "legs"];
const MOTIFS = ["malade", "voyage", "blessure", "fatigue", "autre"];

// Aujourd'hui face à la dernière fois : la charge la plus haute d'abord, puis les répétitions.
// À charge égale, ne comptent que les séries faites à cette charge, les S meilleures, chacune plafonnée au schéma :
// 6, 6, 6, 6 vaut mieux que 6, 8, 6, 5 (le schéma est tenu, la répétition au-delà de la cible n'est pas demandée),
// et trois séries à 5 kg mieux que deux à 5 kg et une à 2,5.
function tendance(auj, avant, S = 99, R = 999) {
  const haut = (ss) => Math.max(0, ...ss.map((x) => x[0] ?? 0));
  const reps = (ss, h, plafond) => ss.filter((x) => (x[0] ?? 0) === h).map((x) => Math.min(plafond, x[1])).sort((a, b) => b - a).slice(0, S).reduce((a, x) => a + x, 0);
  const d = haut(auj) - haut(avant);
  if (Math.abs(d) > 1e-9) return Math.sign(d);
  // Plafonnées au schéma d'abord ; à égalité, les répétitions entières départagent (au plafond des haltères ou au
  // poids du corps, dépasser le schéma est le progrès : 10, 10, 10 après 8, 8, 8).
  return Math.sign(reps(auj, haut(auj), R) - reps(avant, haut(avant), R)) || Math.sign(reps(auj, haut(auj), 1e9) - reps(avant, haut(avant), 1e9));
}

// Le bilan, sous les exercices dès la première série (comme le résumé de fin d'openGym) : pour chaque
// exercice, aujourd'hui face à la dernière fois, et ce que la prochaine séance visera, tiré de la même
// règle que la cible affichée au début. Un record : mieux que toutes les séances d'avant.
// donneesBilan : les faits, par exercice ; bilan (carte de la Liste) et feuilleBilan (écran de fin) les montrent.
function donneesBilan(s) {
  const exos = s.exos.filter((e) => e.series?.length);
  // Le niveau d'avant aujourd'hui (niveaux.js) : un palier franchi se fête comme un record (« Novice → Intermédiaire »).
  const nvAvant = exos.some((e) => BAREMES[e.nom]) ? niveauxExos(progresExos(), jour) : {}, pc = poidsCorps();
  return exos.map((e) => {
    const auj = e.series.map((x) => [x.c, x.r]), hp = horsProg(s, e), der = derniereFois(e.nom);
    const nc = rangsNc(e.series), sures = auj.filter((_, i) => !nc.includes(i));   // un record, un palier : sur les séries dites
    let top = 0, b1 = 0, connu = false;
    for (const p of ctx?.progres?.[e.nom] || []) if (p[0] < jour) { top = Math.max(top, p[1]); b1 = Math.max(b1, p[2] || 0, ...(p[3] || []).map(([c, r]) => e1rm(c, r))); connu = true; }
    for (const x of toutesSeances()) if (x.jour < jour) for (const y of x.exos || []) if (y.nom === e.nom && y.series?.length && !horsProg(x, y)) {
      connu = true;
      for (const z of y.series) if (!z.nc) { top = Math.max(top, z.c ?? 0); b1 = Math.max(b1, e1rm(z.c, z.r)); }
    }
    const tAuj = Math.max(0, ...sures.map((x) => x[0] ?? 0)), bAuj = Math.max(0, ...sures.map((x) => e1rm(x[0], x[1])));
    const rec = !hp && connu && (tAuj > top + 1e-9 || bAuj > b1 + 0.05);
    // Le plafond du schéma ne vaut que pour un exercice à charge ou qui a un schéma à lui (le sien, ou le dosage de
    // sa fiche) : une tenue sans dosage lisible retomberait sur le 4×8 du programme, et 3×20 s « battrait » 2×45 s.
    const sc = schemaDe(e.nom), borne = mesureDe(e.nom) === "charge" || !!ctx?.exercices?.find((x) => x.nom === e.nom)?.schema || !!schemaFiche(e.nom);
    // Un record n'est jamais « moins que la dernière fois » (schéma passé de 4 à 3 séries, par exemple).
    const tdc = der ? Math.max(rec ? 0 : -1, (borne ? tendance(auj, der.series, Math.min(sc.series, quotaCourt(e.nom) || 99), sc.reps) : tendance(auj, der.series))) : null;
    // Plus léger parce que c'était demandé (reprise, décharge, charge baissée), et fait comme demandé : ni flèche, ni « moins ».
    const dem = !hp && tdc < 0 && mesureDe(e.nom) === "charge" ? cible(der, e.nom) : null;
    const demRs = dem?.rs?.slice(0, quotaCourt(e.nom) || 99);   // séance de 30 minutes : les séries qu'elle permet
    const suivi = dem?.decharge && auj.length >= demRs.length && auj.every((x) => x[0] >= dem.c - 1e-9)
      && demRs.every((n, i) => auj[i][1] >= n) ? { reprise: "reprise faite", decharge: "séance légère faite" }[dem.sens] || "charge baissée, séries faites" : null;
    // La cible de la prochaine fois : pour un exercice à charge seulement (un étirement n'a ni cran ni lest).
    const ci = hp || mesureDe(e.nom) !== "charge" ? null : cible({ jour, series: auj, rir: e.series.map((x) => x.e ?? null), nc }, e.nom);
    // Tant qu'il reste des séries prévues, ni tendance ni cible : une série sur quatre n'est pas « moins que » la
    // séance entière d'avant. Séance terminée : ce qui est fait est comparé tel quel.
    const enCoursExo = !s.fin && exosAffiches(s).includes(e.nom) && resteSeries(e.nom);
    // Le palier : seulement une fois l'exercice fini, hors « hors progression », et s'il y avait un niveau avant (la première
    // fois n'est pas une montée).
    const nvA = !hp && !enCoursExo && sures.length && nvAvant[e.nom] ? niveauExo(e.nom, sures, pc) : null;
    const monte = nvA && nvA.palier > nvAvant[e.nom].palier;
    // Ce que le record a battu : la charge si elle monte, sinon le 1RM estimé.
    const gain = !rec ? "" : tAuj > top + 1e-9 ? (top ? `${kg(top)} → ${kg(tAuj)} kg` : `${kg(tAuj)} kg`) : `force estimée ${virgule(b1)} → ${virgule(bAuj)} kg`;
    return { e, auj, hp, der, rec, gain, tdc, suivi, ci, enCoursExo, palier: monte ? [nvAvant[e.nom].palier, nvA.palier] : null };
  });
}
const tagPalier = (p) => (p ? `<span class="tag palier-monte">${esc(PALIERS[p[0]])} → ${esc(PALIERS[p[1]])}</span>` : "");
function bilan(s, duree) {
  const faits = donneesBilan(s);
  if (!faits.length) return "";
  const nRec = faits.filter((x) => x.rec).length, nPal = faits.filter((x) => x.palier).length;
  let lignes = "";
  for (const { e, auj, hp, der, rec, tdc, suivi, ci, enCoursExo, palier } of faits) {
    const fl = suivi ? `<span class="sous">${suivi}</span>` : tdc == null ? `<span class="sous">première fois</span>` : tdc > 0 ? `<span class="vert">↑ mieux que le ${jj(der.jour)}</span>`
      : tdc < 0 ? `<span class="jaune">↓ moins que le ${jj(der.jour)}</span>` : `<span class="sous">= comme le ${jj(der.jour)}</span>`;
    lignes += `<div class="b-exo"><div class="j-haut"><b>${esc(e.nom)}</b><span>${tagPalier(palier)}${rec ? `<span class="tag vert">record</span>` : ""}</span></div>
      <div>${esc(mesureDe(e.nom) === "charge" ? formatSeries(auj) : e.series.map((x) => serieTxt(e.nom, x.c, x.r, x)).join(", "))} · ${enCoursExo ? `<span class="sous">en cours</span>` : fl}</div>
      <div class="sous">${enCoursExo ? "" : hp ? "pas compté : la prochaine fois reprend l'objectif d'avant" : ci ? `prochaine fois : ${esc(ci.texte)}` : ""}</div></div>`;
  }
  const n = faits.reduce((a, x) => a + x.e.series.length, 0);
  return `<div class="carte bilan"><div class="c-tete"><b>Bilan de la séance</b>
    <span class="sous">${n} série${n > 1 ? "s" : ""}${duree ? ` · ${duree}` : ""}${nRec ? ` · ${nRec} record${nRec > 1 ? "s" : ""}` : ""}${nPal ? ` · ${nPal} palier${nPal > 1 ? "s" : ""} franchi${nPal > 1 ? "s" : ""}` : ""}</span></div>${lignes}</div>`;
}

// L'écran de fin : une feuille ouverte quand la séance est terminée au téléphone (et par « Voir le bilan »). L'essentiel :
// trois chiffres, ce qui est battu, chaque exercice d'une flèche, le pas fait sur la carte, la note. Le détail reste dans la
// Liste. Vide (donc fermée, majFeuille) dès que la séance est rouverte.
function feuilleBilan() {
  const s = seanceDuJour(), faits = s.fin ? donneesBilan(s) : [];
  if (!faits.length) return "";
  const { faites, prevues, duree } = avancement(s), compares = faits.filter((x) => !x.hp && !x.suivi && x.tdc != null);
  const mieux = compares.filter((x) => x.tdc > 0).length, battus = faits.filter((x) => x.rec || x.palier);
  const neufs = lire("carnet:trophees-jour", null), tr = neufs?.jour === jour ? neufs.titres : [];
  const chiffre = (v, plus, lib) => `<div><b>${v}${plus ? `<small>${plus}</small>` : ""}</b><span>${lib}</span></div>`;
  const etat = ({ hp, tdc, suivi }) => hp ? `<span class="sous">pas compté</span>` : suivi ? `<span class="sous">${suivi}</span>` : tdc == null ? `<span class="sous">première fois</span>`
    : tdc > 0 ? `<span class="vert">↑ mieux</span>` : tdc < 0 ? `<span class="jaune">↓ moins</span>` : `<span class="sous">= pareil</span>`;
  // autofocus sur le bloc : sans lui, le dialogue donne le focus à la note, ouvre le clavier et défile jusqu'à elle.
  return `<div class="fb" tabindex="-1" autofocus><div class="f-tete"><b>Séance ${esc(s.type)} terminée</b><span>à ${new Date(s.fin).toTimeString().slice(0, 5)}</span></div>
    <div class="fb-chiffres">${chiffre(faites, ` / ${prevues}`, "séries")}${duree ? chiffre(parseInt(duree, 10), " min", "durée") : ""}${
      compares.length ? chiffre(mieux, ` / ${compares.length}`, "mieux que la dernière fois") : ""}</div>
    ${battus.map((x) => `<div class="fb-record"><b>${esc(x.e.nom)}</b><span>${x.rec ? `<span class="tag vert">record</span> ${esc(x.gain)}` : ""} ${tagPalier(x.palier)}</span></div>`).join("")}
    ${tr.map((t) => `<div class="fb-record"><b>${esc(t)}</b><span><span class="tag vert">trophée</span></span></div>`).join("")}
    <div class="fb-exos">${faits.filter((x) => !battus.includes(x)).map((x) => `<div><span>${esc(x.e.nom)}</span>${etat(x)}</div>`).join("")}</div>
    <div class="sous fb-carte">Ta carte, dans Progrès : ${esc(texteCarte(etatDeLaCarte()))}</div>
    <textarea id="note-bilan" aria-label="Note de séance" placeholder="Comment ça s'est passé ? Forme, sensations, ce qui a coincé…">${esc(s.note)}</textarea>
    <div class="fb-actions"><button data-fb-detail>Voir le détail</button><button class="fb-ok" data-fb-ok>Fermer</button></div></div>`;
}
function ouvrirBilan() {
  const html = feuilleBilan();
  if (!html) return;
  ouvrirFeuille(html, { quoi: "bilan" });
  $("#feuille").scrollTop = 0;
  // Les chiffres puis les records arrivent l'un après l'autre, une seule fois (pas à chaque réécriture de la feuille).
  if (!calme()) document.querySelectorAll(".fb-chiffres > div, .fb-record").forEach((el, i) => el.animate(
    [{ opacity: 0, transform: "translateY(12px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 120 + i * 70, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "backwards" }));
}

// ───────────────────────────────────────── l'onglet Progrès

// Courbe en SVG, sans bibliothèque : marche hors ligne. points : [[date ISO, valeur]].
function courbe(titre, points, { fmt = (v) => String(Math.round(v)), refs = [], bande = null, couleur = "var(--accent)",
                                 jours = 90, relier = 4, bas = null, haut = null, legende = "", ajuster = false, caler = false } = {}) {
  let fin = new Date(jour);
  let debut = new Date(fin - (jours - 1) * 864e5);
  const pts = points.filter(([d, v]) => v != null && new Date(d) >= debut).sort((a, b) => a[0].localeCompare(b[0]));
  // Historique court sur une fenêtre longue : l'axe part du premier point, sinon tout se tasse à droite.
  if (ajuster && pts.length) debut = new Date(Math.max(debut, new Date(pts[0][0]) - 3 * 864e5));
  if (!pts.length) return `<div class="carte graphe"><h4>${esc(titre)}</h4><div class="sous">pas encore de mesure sur ${jours} jours</div></div>`;
  // caler (Santé) : l'axe va de la première à la dernière mesure (montre pas portée : trois points tassés dans un coin),
  // et sous quatre mesures, qui ne font pas une tendance, les valeurs se lisent sans courbe.
  if (caler && pts.length < 4) return `<div class="carte graphe"><h4>${esc(titre)}</h4><div class="lignes">${pts.map(([d, v]) => `<div><span>${jj(d)}</span><b>${esc(fmt(v))}</b></div>`).join("")}</div>
    <div class="sous">La courbe viendra à la quatrième mesure.</div></div>`;
  if (caler) { debut = new Date(pts[0][0]); fin = new Date(pts.at(-1)[0]); }
  const vs = pts.map((p) => p[1]).concat(refs, bande || []).filter((v) => v != null);
  let lo = bas ?? Math.min(...vs), hi = haut ?? Math.max(...vs);
  if (hi === lo) { hi += 1; lo -= 1; }
  const m = (hi - lo) * 0.08; lo -= bas == null ? m : 0; hi += haut == null ? m : 0;
  const W = 340, H = 130, G = 46;
  const X = (d) => G + (new Date(d) - debut) / ((fin - debut) || 1) * (W - G - 6);
  const Y = (v) => 6 + (hi - v) / (hi - lo) * (H - 22);
  let svg = `<svg viewBox="0 0 ${W} ${H}">`;
  if (bande) svg += `<rect x="${G}" y="${Y(bande[1])}" width="${W - G - 6}" height="${Y(bande[0]) - Y(bande[1])}" fill="rgba(213,217,210,.1)"/>`;
  for (const r of refs) svg += `<line x1="${G}" x2="${W - 6}" y1="${Y(r)}" y2="${Y(r)}" stroke="var(--jaune)" stroke-dasharray="4 4" stroke-width="1"/>`;
  for (const v of [hi - m, (hi + lo) / 2, lo + m])
    svg += `<text x="${G - 4}" y="${Y(v) + 4}" fill="var(--doux)" font-size="12" text-anchor="end">${esc(fmt(v))}</text>`;
  svg += `<line x1="${G}" x2="${G}" y1="4" y2="${H - 16}" stroke="var(--ligne)"/>`;
  let chemin = "", prec = null;
  for (const [d, v] of pts) {
    const ecart = prec ? (new Date(d) - new Date(prec)) / 864e5 : 0;
    chemin += `${!prec || ecart > relier ? "M" : "L"}${X(d).toFixed(1)},${Y(v).toFixed(1)} `;
    prec = d;
  }
  svg += `<path d="${chemin}" fill="none" stroke="${couleur}" stroke-width="2" stroke-linejoin="round"/>`;
  for (const [d, v] of pts) svg += `<circle cx="${X(d).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="${pts.length > 40 ? 1.5 : 2.5}" fill="${couleur}"/>`;
  svg += `<text x="${G}" y="${H - 3}" fill="var(--doux)" font-size="12">${jj(debut.toISOString())}</text>`;
  svg += `<text x="${W - 6}" y="${H - 3}" fill="var(--doux)" font-size="12" text-anchor="end">${jj(fin.toISOString())}</text></svg>`;
  const vals = pts.map((p) => p[1]);
  const moy = vals.reduce((a, b) => a + b, 0) / vals.length;
  return `<div class="carte graphe"><h4>${esc(titre)}</h4>${svg}<div class="chiffres">dernière ${esc(fmt(vals[vals.length - 1]))}
    · moyenne ${esc(fmt(moy))} · ${vals.length} mesure${vals.length > 1 ? "s" : ""}${legende ? ` · ${esc(legende)}` : ""}</div></div>`;
}

// Une ligne par numéro de série (1 à 5), d'après openGym : la série où l'on décroche se voit, ce
// que la charge la plus haute ou le 1RM de la meilleure série cachent. En 1RM estimé de la série
// (à charge égale, la répétition perdue fait baisser la ligne), en répétitions au poids du corps.
function courbeParSerie(nom, seances) {
  const COUL = ["var(--accent)", "var(--ciel)", "var(--vert)", "var(--jaune)", "var(--rouge)"];
  const ss = seances.filter((p) => p[3]?.length).slice(-20);
  if (ss.length < 2) return "";
  const pdc = ss.every((p) => p[3].every(([c]) => !c));
  const val = ([c, r]) => (pdc ? r : e1rm(c, r) || null);
  const lignes = COUL.map((coul, i) => ({ coul, n: i + 1, pts: ss.map((p) => [p[0], p[3][i] ? val(p[3][i]) : null]).filter(([, v]) => v) }))
    .filter((l) => l.pts.length);
  const vs = lignes.flatMap((l) => l.pts.map((x) => x[1]));
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi === lo) { hi += 1; lo -= 1; }
  const m = (hi - lo) * 0.1; lo -= m; hi += m;
  const W = 340, H = 140, G = 40, n = ss.length;
  const X = (i) => G + (n > 1 ? i / (n - 1) : 0.5) * (W - G - 8);   // une séance par cran : les écarts de dates n'y font rien
  const Y = (v) => 6 + (hi - v) / (hi - lo) * (H - 24);
  const iDe = Object.fromEntries(ss.map((p, i) => [p[0], i]));
  let svg = `<svg viewBox="0 0 ${W} ${H}">`;
  for (const v of [hi - m, lo + m]) svg += `<text x="${G - 4}" y="${Y(v) + 4}" fill="var(--doux)" font-size="12" text-anchor="end">${Math.round(v)}</text>`;
  for (const l of lignes) {
    svg += `<path d="${l.pts.map(([d, v], k) => `${k ? "L" : "M"}${X(iDe[d]).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="${l.coul}" stroke-width="2" stroke-linejoin="round"/>`;
    for (const [d, v] of l.pts) svg += `<circle cx="${X(iDe[d]).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="2.5" fill="${l.coul}"/>`;
  }
  svg += `<text x="${G}" y="${H - 3}" fill="var(--doux)" font-size="12">${jj(ss[0][0])}</text>`;
  svg += `<text x="${W - 8}" y="${H - 3}" fill="var(--doux)" font-size="12" text-anchor="end">${jj(ss[n - 1][0])}</text></svg>`;
  const der = ss[n - 1][3];
  return `<div class="carte graphe"><h4>${esc(nom)} — série par série</h4>${svg}
    <div class="legende">${lignes.map((l) => `<span><i style="background:${l.coul}"></i>série ${l.n}</span>`).join("")}</div>
    <div class="chiffres">${ss.at(-1)[4] === "s" ? "secondes tenues" : pdc ? "répétitions" : "force estimée à chaque série, en kg"} · une séance par point · dernière : ${esc(seriesExo(ss[n - 1]))}</div></div>`;
}

function barresSemaines(semaines) {
  const W = 340, H = 110, hi = Math.max(1, ...semaines.map((s) => s[1])), lb = (W - 10) / semaines.length;
  let svg = `<svg viewBox="0 0 ${W} ${H}">`;
  semaines.forEach(([d, n], i) => {
    const h = n / hi * (H - 30);
    svg += `<rect x="${(5 + i * lb + 2).toFixed(1)}" y="${(H - 18 - h).toFixed(1)}" width="${(lb - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="var(--accent)"/>`;
    if (n) svg += `<text x="${(5 + i * lb + lb / 2).toFixed(1)}" y="${(H - 21 - h).toFixed(1)}" fill="var(--texte)" font-size="12" text-anchor="middle">${n}</text>`;
    if (i % 2 === semaines.length % 2 || semaines.length < 8)
      svg += `<text x="${(5 + i * lb + lb / 2).toFixed(1)}" y="${H - 4}" fill="var(--doux)" font-size="11" text-anchor="middle">${jj(d)}</text>`;
  });
  return svg + "</svg>";
}

function muscuParJour() {
  // Le calendrier du PC, plus les séances du téléphone (plus récentes que sa dernière synchro).
  const out = { ...(ctx?.muscu_jours || {}) };
  for (const s of toutesSeances()) {
    const n = (s.exos || []).reduce((a, e) => a + (e.series?.length || 0), 0);
    if (n) out[s.jour] = { type: s.type, series: n };
  }
  return out;
}

// Les jours excusés : ceux du PC (excuses.md), recouverts par ceux du téléphone. jour → [motif, note].
function excuses() {
  const out = { ...(ctx?.excuses || {}) };
  for (const s of toutesSeances()) if ("excuse" in s) { if (s.excuse) out[s.jour] = [s.excuse.tag, s.excuse.texte || ""]; else delete out[s.jour]; }
  return out;
}

// Une semaine tenue : 3 séances (muscu ou course), un jour excusé valant une séance. La semaine en
// cours ne casse pas la série tant qu'elle n'est pas finie.
const SEMAINE_TENUE = 3;
function serieSemaines(mj, courses, ex, lundi) {
  const compte = (de) => {
    let n = 0;
    for (let k = 0; k < 7; k++) { const iso = new Date(de.getTime() + k * 864e5).toISOString().slice(0, 10); if (mj[iso] || courses.has(iso) || ex[iso]) n++; }
    return n;
  };
  const cette = compte(lundi);
  let n = cette >= SEMAINE_TENUE ? 1 : 0;
  for (let k = 1; k < 104 && compte(new Date(lundi - k * 7 * 864e5)) >= SEMAINE_TENUE; k++) n++;
  return { n, cette };
}

// Un exercice dans Progrès : la valeur suivie de séance en séance (1RM estimé de la meilleure série, ou
// répétitions de la meilleure série au poids du corps) et son écart avec la séance d'il y a 4 semaines au moins
// (la première, quand l'historique est plus court). « Stagne » est le verdict du PC (trois séances sans progrès,
// même règle que le panneau), tant qu'aucune séance plus récente n'est connue du téléphone.
function suiviExo(nom, seances) {
  let ss = seances.filter((p) => p[3]?.length).sort((x, y) => x[0].localeCompare(y[0]));
  // Le PC n'envoie pas l'unité : ses séances d'un exercice tenu sont des secondes.
  if (mesureDe(nom) === "duree") ss = ss.map((p) => (p[4] == null ? [p[0], p[1], p[2], p[3], "s"] : p));
  // Une tenue (p[4] = "s") se suit en secondes : les séances comptées en répétitions ne s'y comparent pas, ni l'inverse.
  const tenue = ss.at(-1)?.[4] === "s";
  ss = ss.filter((p) => (p[4] === "s") === tenue);
  const pdc = ss.every((p) => p[3].every(([c]) => !c));
  const val = (p) => (pdc ? Math.max(...p[3].map(([, r]) => r || 0)) : p[2] || Math.max(...p[3].map(([c, r]) => e1rm(c, r))));
  const pts = ss.map((p) => [p[0], val(p)]).filter(([, v]) => v > 0);
  if (!pts.length) return null;
  const der = pts[pts.length - 1];
  const ref = pts.filter(([d]) => (new Date(der[0]) - new Date(d)) / 864e5 >= 28).at(-1) || (pts.length > 1 ? pts[0] : null);
  const d = ref ? der[1] - ref[1] : null, seuil = pdc ? 0.5 : der[1] * 0.02;   // sous 2 %, une répétition de plus ou de moins : pas une tendance
  const hist = ctx?.historique?.[nom], aJour = !!hist && hist.jour >= ss[ss.length - 1][0];
  const stagne = aJour && !!hist.stagne;
  const sens = stagne ? "stagne" : d == null ? "" : d > seuil ? "hausse" : d < -seuil ? "baisse" : "stable";
  return { pdc, tenue, pts, der, ref, d, sens, seances: ss, cible: aJour ? hist.cible || "" : "" };
}
const COUL_SENS = { hausse: "var(--accent)", baisse: "var(--rouge)", stagne: "var(--jaune)" };
const valExo = (su, v) => (su.pdc ? `${Math.round(v)} ${su.tenue ? "s" : "reps"}` : `${virgule(v)} kg`);
// Les séries d'une séance suivie : « 45 s, 40 s » pour une tenue.
const seriesExo = (p) => (p[4] === "s" ? p[3].map(([c, r]) => `${c ? `${kg(c)} kg × ` : ""}${r} s`).join(", ") : formatSeries(p[3]));

// Les sept dernières séances en piles de plaques, la plus haute pleine ; la dernière en jaune si l'exercice monte. La plus
// basse en a trois : partir de zéro donnait sept piles égales. Sous 10 % d'écart, l'échelle ne grossit pas davantage.
function piles(vals, sens) {
  const v = vals.slice(-7), max = Math.max(...v), ecart = Math.max(max - Math.min(...v), max * 0.1);
  if (v.length < 2 || !(max > 0)) return `<span class="piles"></span>`;
  return `<span class="piles" aria-hidden="true">${v.map((x, i) => `<span class="${i === v.length - 1 ? `der ${sens}` : ""}">${"<i></i>".repeat(12 - Math.round(9 * (max - x) / ecart))}</span>`).join("")}</span>`;
}

// Les courbes de chaque exercice, complétées par les séances du téléphone (plus récentes que la dernière synchro du PC).
function progresExos() {
  const prog = { ...(ctx?.progres || {}) };
  for (const s of toutesSeances()) for (const e of s.exos || []) {
    if (!e.series?.length) continue;
    const l = (prog[e.nom] = (prog[e.nom] || []).filter((p) => p[0] !== s.jour));
    if (horsProg(s, e)) continue;   // hors progression : hors courbes, comme sur le PC
    const top = Math.max(...e.series.map((x) => x.c ?? 0));
    const best = Math.max(...e.series.map((x) => e1rm(x.c, x.r)));
    l.push([s.jour, top, Math.round(best * 10) / 10, e.series.map((x) => [x.c, x.r]), ...(e.series.every((x) => x.u === "s") ? ["s"] : [])]);
  }
  const suivis = {};
  for (const [nom, l] of Object.entries(prog)) { const su = suiviExo(nom, l); if (su) suivis[nom] = su; }
  return suivis;
}

// L'exercice ouvert : ses repères (dernière séance, prochaine fois, record, écart) puis ses courbes.
function detailExo(nom, su, nv) {
  const rec = ctx?.records?.[nom], der = su.seances[su.seances.length - 1];
  const signe = (d) => `${d > 0 ? "+" : d < 0 ? "−" : "±"}${su.pdc ? Math.abs(Math.round(d)) : virgule(Math.abs(d))}`;
  const lignes = [
    `<div><span>Dernière séance · ${jj(der[0])}</span><b>${esc(seriesExo(der))}</b></div>`,
    rec?.charge ? `<div><span>Record</span><b>${kg(rec.charge)} kg${rec.e1rm ? ` <small class="sous">force estimée ${virgule(rec.e1rm)}</small>` : ""}</b></div>`
      : rec?.reps ? `<div><span>Record</span><b>${rec.reps} reps</b></div>` : "",
    su.ref ? `<div><span>Depuis le ${jj(su.ref[0])}</span><b class="${su.d > 0 ? "vert" : su.d < 0 ? "rouge" : ""}">${signe(su.d)} ${su.tenue ? "s" : su.pdc ? "reps" : "kg de force estimée"}</b></div>` : "",
    `<div><span>Séances suivies</span><b>${su.seances.length}</b></div>`,
    nv ? `<div><span>Niveau</span><b>${notePalier(nv)}</b></div>` : "",
  ].join("");
  let h = `<div class="carte"><div class="lignes">${lignes}</div>${nv ? blocNiveau(nom, nv) : ""}${su.cible ? `<div class="sous" style="margin-top:6px">Prochaine fois → ${esc(su.cible)}</div>` : ""}
    ${su.sens === "stagne" && !su.cible ? `<div class="sous jaune" style="margin-top:6px">Rien de gagné en 3 séances.</div>` : ""}</div>`;
  if (!su.pdc) h += courbe(`${nom} — force estimée`, su.seances.map((p) => [p[0], p[2] || Math.max(...p[3].map(([c, r]) => e1rm(c, r))) || null]), { jours: 365, relier: 30, couleur: "var(--accent)", ajuster: true,
    fmt: (v) => `${Math.round(v)} kg`, legende: "d'après la meilleure série" });
  h += courbeParSerie(nom, su.seances);
  if (!su.pdc) h += courbe(`${nom} — charge la plus haute`, su.seances.map((p) => [p[0], p[1]]), { jours: 365, relier: 30, ajuster: true,
    fmt: (v) => `${String(Math.round(v * 2) / 2).replace(".", ",")} kg` });
  return `<div class="exo-detail">${h}</div>`;
}

// ───── Les niveaux de force (niveaux.js, d'après l'appli RepLog) : la meilleure série de tout l'historique suivi (hors
// progression exclue, comme les courbes), face au barème de l'exercice pour le poids du jour.
// Couleurs des paliers : du gris acier au jaune (ce qui monte), en clarté croissante. Celles de RepLog (bronze, or, ciel, rubis)
// disaient autre chose ici : l'orangé « à surveiller », le rouge les muscles.
const COUL_PALIER = ["#869089", "#b9c0b8", "#ece5c0", "#f6d768", "#ffc91f"];
function poidsCorps() { const p = pesees(); return p.length ? p[p.length - 1][1] : 0; }
function niveauxExos(suivis, avant = null) {
  const pc = poidsCorps(), out = {};
  for (const [nom, su] of Object.entries(suivis)) {
    if (!BAREMES[nom]) continue;
    const nv = niveauExo(nom, su.seances.filter((p) => !avant || p[0] < avant).flatMap((p) => p[3] || []), pc);
    if (nv) out[nom] = nv;
  }
  return out;
}
// Le niveau de chaque muscle : les exercices du programme seulement (un ancien exercice hors programme ne tire pas la
// moyenne), groupe principal ; même calcul pour la silhouette et les trophées. { groupe: { note, n } }
function niveauxGroupes(suivis = progresExos()) {
  const auProg = new Set(Object.values(ctx?.programme || {}).flat());
  const nvs = Object.entries(niveauxExos(suivis)).filter(([n]) => !auProg.size || auProg.has(n));
  return niveauxParGroupe(Object.fromEntries(nvs), groupeDe);
}
const notePalier = (nv) => `<span class="palier" style="color:${COUL_PALIER[nv.palier]}">${esc(texteNote(nv.note))}</span>`;

// Le niveau dans le détail d'un exercice : l'échelle des cinq paliers, puis ce qu'il faut faire pour le suivant.
function blocNiveau(nom, nv) {
  const reps = schemaDe(nom).reps, pc = poidsCorps();
  // Cinq cases égales : la note 2,8 (Novice) tombe dans la deuxième. 5, la note la plus haute, au milieu d'Élite.
  const pos = nv.note >= 5 ? 90 : Math.min(100, Math.max(0, (nv.note - 1) / 5 * 100));
  const echelle = `<div class="echelle">${PALIERS.map((p, i) => `<i style="background:${COUL_PALIER[i]}"></i>`).join("")}<b style="left:${pos.toFixed(1)}%"></b></div>
    <div class="echelle-noms">${PALIERS.map((p) => `<span>${p}</span>`).join("")}</div>`;
  let suite = "";
  if (nv.suivant != null) {
    const v = viserSeuil(nom, nv.seuils[nv.suivant], reps);
    suite = v.charge != null ? `${PALIERS[nv.suivant]} : <b>${kg(v.charge)} kg × ${v.reps}</b> <span class="sous">(force estimée ${Math.round(nv.seuils[nv.suivant])} kg, tu es à ${Math.round(nv.valeur)})</span>`
      : `${PALIERS[nv.suivant]} : <b>${v.reps} répétitions</b> d'affilée <span class="sous">(tu es à ${nv.valeur})</span>`;
  } else suite = `Palier le plus haut du barème.`;
  const conv = CONVERSIONS[nom] ? ` Charge comptée ${CONVERSIONS[nom].note} (${BARRE_GUIDEE} kg).` : "";
  return `<div class="niveau">${echelle}<div style="margin-top:8px">${suite}</div>
    <div class="sous" style="margin-top:4px">Barème homme ${pc ? `de ${virgule(pc)} kg` : "de 80 kg"} (RepLog, d'après strengthlevel.com ; estimé pour les machines rares) : un ordre de grandeur.${conv}</div></div>`;
}

// La liste des exercices : ceux du programme, séance par séance, puis les autres (en pause, remplacés) du plus
// récent au plus ancien. Toucher une ligne ouvre ses courbes juste dessous, la retoucher les referme.
function listeExos(suivis) {
  const noms = Object.keys(suivis);
  if (!noms.length) return `<div class="carte sous">Les courbes de chaque exercice apparaîtront après tes premières séances.</div>`;
  const pause = new Set((ctx?.pause || []).map((x) => x.nom)), vus = new Set(), nvs = niveauxExos(suivis);
  const ligne = (nom) => {
    const su = suivis[nom], ouvert = nom === exoGraphe, der = su.seances[su.seances.length - 1];
    const ecart = su.sens === "stagne" ? `<small class="jaune">stagne</small>`
      : su.d == null ? `<small class="sous">1re séance</small>`
      : `<small class="${{ hausse: "vert", baisse: "rouge" }[su.sens] || "sous"}">${su.sens === "hausse" ? "↑ +" : su.sens === "baisse" ? "↓ −" : "= "}${
          su.sens === "stable" ? "" : su.pdc ? Math.abs(Math.round(su.d)) : virgule(Math.abs(su.d))}</small>`;
    return `<button class="exo-l${ouvert ? " ouvert" : ""}" data-exo-graphe="${esc(nom)}" aria-expanded="${ouvert}">
        <span class="exo-nom"><b>${esc(nom)}</b><small>${nvs[nom] ? `${notePalier(nvs[nom])} · ` : ""}${esc(seriesExo(der))} · ${jj(der[0])}${pause.has(nom) ? " · en pause" : ""}</small></span>
        ${piles(su.pts.map((p) => p[1]), su.sens)}
        <span class="exo-val"><b>${esc(valExo(su, su.der[1]))}</b>${ecart}</span></button>`
      + (ouvert ? detailExo(nom, su, nvs[nom]) : "");
  };
  // Une séance repliée dit déjà l'essentiel : combien d'exercices montent, stagnent, baissent.
  const groupe = (titre, liste) => {
    const n = (sens) => liste.filter((x) => suivis[x].sens === sens).length;
    const resume = [["hausse", "vert", "↑"], ["stagne", "jaune", "="], ["baisse", "rouge", "↓"]].filter(([s]) => n(s)).map(([s, c, f]) => `<i class="${c}">${f} ${n(s)}</i>`).join("");
    return section(`p-g-${titre}`, `<b class="exo-groupe">${esc(titre)}</b> <small class="du">${liste.length} exercice${liste.length > 1 ? "s" : ""}</small><small class="exo-sens">${resume}</small>`,
      () => liste.map(ligne).join(""), "groupe");
  };
  let h = `<div class="sous exo-aide">Ta force sur chaque exercice : le poids que tu pourrais soulever une seule fois, estimé d'après ta meilleure série (ou tes répétitions, au poids du corps). La flèche compare à il y a 4 semaines. Touche un exercice pour ses courbes.</div>`;
  for (const [seance, liste] of Object.entries(ctx?.programme || {})) {
    const ici = [...new Set(liste)].filter((n) => suivis[n] && !vus.has(n));
    if (!ici.length) continue;
    ici.forEach((n) => vus.add(n));
    h += groupe(seance, ici);
  }
  const reste = noms.filter((n) => !vus.has(n)).sort((a, b) => suivis[b].der[0].localeCompare(suivis[a].der[0]));
  if (reste.length) h += vus.size ? groupe("hors programme", reste) : reste.map(ligne).join("");
  return h;
}

// ───── La carte de progression (carte.js, d'après RepLog) et les trophées (niveaux.js) : tout se recalcule depuis
// l'historique (séances du PC et du téléphone, courses, jours excusés), rien n'est gardé à part que les trophées déjà
// annoncés (`carnet:trophees-vus`).
function joursEntraines() {
  return [...new Set([...Object.keys(muscuParJour()), ...(ctx?.courses || []).map((c) => c[0])])].sort();
}
function etatDeLaCarte() { return etatCarte({ jours: joursEntraines(), excuses: excuses(), aujourdhui: jour }); }
function listeTrophees(carte = etatDeLaCarte(), suivis = progresExos()) {
  // Les muscles suivis : ceux des exercices du programme qui ont un barème (un muscle sans exercice de force au
  // programme ne bloque pas « Tout Novice »).
  const groupes = Object.fromEntries(Object.entries(niveauxGroupes(suivis)).map(([g, x]) => [g, x.note]));
  return trophees({ jours: joursEntraines(), excuses: excuses(), aujourdhui: jour, groupes,
    atteints: carte.atteints, decors: DECORS.map((d) => d.nom) });
}
// Un trophée obtenu depuis la dernière fois s'annonce une fois (toast). Au tout premier passage, tout ce qui est déjà
// obtenu est noté vu sans rien dire : pas de pluie de trophées le jour de la mise à jour.
function annoncerTrophees(liste) {
  if (!ctx) return;   // premier lancement, rien reçu du PC : une liste vide notée « vue » ferait tout annoncer d'un coup ensuite
  const vus = lire("carnet:trophees-vus", null), obtenus = liste.filter((t) => t.obtenu).map((t) => t.id);
  if (!vus) { ecrire("carnet:trophees-vus", obtenus); ecrire("carnet:trophees-v88", true); return; }
  // v88 : les courses comptent et le barème du militaire a changé. Un cap passé depuis longtemps par ce seul calcul est noté vu
  // sans rien dire, la première fois ; celui d'aujourd'hui s'annonce.
  const recalcul = !lire("carnet:trophees-v88", false);
  if (recalcul) ecrire("carnet:trophees-v88", true);
  const nouveaux = liste.filter((t) => t.obtenu && !vus.includes(t.id)), neufs = nouveaux.filter((t) => !recalcul || t.date === jour);
  if (!nouveaux.length) return;
  ecrire("carnet:trophees-vus", [...new Set([...vus, ...obtenus])]);
  if (!neufs.length) return;
  // Gardés pour l'écran de fin de séance, qui couvre le toast.
  const deja = lire("carnet:trophees-jour", null);
  ecrire("carnet:trophees-jour", { jour, titres: [...new Set([...(deja?.jour === jour ? deja.titres : []), ...neufs.map((t) => t.titre)])] });
  navigator.vibrate?.([60, 60, 120]);
  setTimeout(() => toast(`Trophée : ${neufs.map((t) => t.titre).join(", ")}`), 400);
}
// Le rang d'un trophée dans sa famille donne sa couleur, du bronze au rubis comme dans RepLog (« Tout Novice » est
// d'argent, un muscle « confirmé » de ciel).
function rangTrophee(t, liste) {
  const m = /^tous-(\d)$/.exec(t.id);
  if (m) return Math.min(4, Number(m[1]));
  if (t.id.startsWith("confirme-")) return 3;
  return Math.min(4, liste.filter((x) => x.famille === t.famille).indexOf(t));
}
function medaille(t, liste) {
  const c = t.obtenu ? COUL_PALIER[rangTrophee(t, liste)] || "var(--doux)" : "var(--repos)";
  return `<svg viewBox="0 0 34 34" aria-hidden="true"><path d="M10 2h5l3 9h-5zM24 2h-5l-3 9h5z" fill="${c}" opacity=".6"/>
    <circle cx="17" cy="21" r="11" fill="${c}"/><circle cx="17" cy="21" r="7.5" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1.5"/></svg>`;
}
// D'office : les trophées obtenus et le prochain de chaque famille ; « Voir les N trophées » montre tout, par famille.
function carteTrophees(liste) {
  const n = liste.filter((t) => t.obtenu).length, court = estReplie("p-tous-trophees");
  const familles = [...new Set(liste.map((t) => t.famille))];
  const groupes = court ? [["Obtenus", liste.filter((t) => t.obtenu)], ["Les prochains", familles.map((f) => liste.find((t) => t.famille === f && !t.obtenu)).filter(Boolean)]]
    : familles.map((f) => [f, liste.filter((t) => t.famille === f)]);
  return `<div class="carte"><div class="sous">${n} obtenu${n > 1 ? "s" : ""} sur ${liste.length} · touche un trophée pour sa règle</div>
    ${groupes.filter(([, l]) => l.length).map(([f, l]) => `<div class="t-famille">${esc(f)}</div><div class="trophees">${l.map((t) =>
      `<button class="trophee${t.obtenu ? "" : " non"}" style="--t:${COUL_PALIER[rangTrophee(t, liste)]}" data-trophee="${esc(`${t.titre} : ${t.texte}`)}">${medaille(t, liste)}<b>${esc(t.titre)}</b>${
        t.obtenu ? (t.date ? jj(t.date) : "obtenu") : esc(t.avance || "à venir")}</button>`).join("")}</div>`).join("")}
    <button class="lien" data-replie="p-tous-trophees">${court ? `Voir les ${liste.length} trophées` : "Réduire"}</button></div>`;
}
function cartePlan(carte) {
  const sem = carte.semaines.slice(-4).reverse().map((w) => `<div><span>semaine du ${jj(w.lundi)}</span><b class="${w.recul ? "jaune" : w.manque ? "" : "vert"}">${
    w.compte}/${SEMAINE_TENUE}${w.excuses ? ` (${w.excuses} excusé${w.excuses > 1 ? "s" : ""})` : ""} · ${w.recul ? `−${w.recul} pas` : `+${w.avance} pas`}</b></div>`).join("");
  return `<div class="carte">${bandeauDecors(carte)}<div class="sous" style="margin:6px 0">${esc(texteCarte(carte))}</div>
    <div class="carte-svg">${svgCarte(carte)}</div>
    <div class="sous" style="margin-top:6px">Une séance (muscu ou course) = un pas. Une semaine finie sous ${SEMAINE_TENUE} fait reculer d'autant de pas
      qu'il en manque ; un jour excusé compte comme une séance, et un décor atteint est acquis.</div>
    ${sem ? `<div class="lignes" style="margin-top:6px">${sem}</div>` : ""}</div>`;
}

function progres() {
  const mj = muscuParJour();
  const courses = new Set((ctx?.courses || []).map((c) => c[0]));
  // Calendrier : 26 semaines, du lundi au dimanche, une colonne par semaine. Un jour excusé (malade,
  // voyage…) est hachuré : il ne compte pas comme manqué.
  const ex = excuses();
  const fin = new Date(jour);
  const lundi = new Date(lundiDuJour(jour));
  const n30 = Object.keys(mj).filter((d) => (fin - new Date(d)) / 864e5 < 30).length;
  const legs = Object.entries(mj).filter(([, x]) => x.type === "legs").map(([d]) => d).sort();
  const jl = legs.length ? Math.round((fin - new Date(legs[legs.length - 1])) / 864e5) - Object.keys(ex).filter((d) => d > legs[legs.length - 1] && d <= jour).length : null;
  const sr = serieSemaines(mj, courses, ex, lundi);
  // Séries par semaine, 12 semaines.
  const sem = [];
  for (let k = 11; k >= 0; k--) {
    const de = new Date(lundi - k * 7 * 864e5), a = new Date(de.getTime() + 7 * 864e5);
    const n = Object.entries(mj).filter(([d]) => new Date(d) >= de && new Date(d) < a).reduce((s, [, x]) => s + x.series, 0);
    sem.push([de.toISOString().slice(0, 10), n]);
  }
  const suivis = progresExos();
  if (exoGraphe && !suivis[exoGraphe]) exoGraphe = "";

  // En tête, l'essentiel d'un coup d'œil : la régularité, le volume, et combien d'exercices montent.
  const auProgramme = new Set(Object.values(ctx?.programme || {}).flat());
  const comptes = { hausse: 0, baisse: 0, stagne: 0, stable: 0, "": 0 };
  const retenus = Object.keys(suivis).filter((n) => !auProgramme.size || auProgramme.has(n));
  for (const n of retenus) comptes[suivis[n].sens]++;
  const moy4 = sem.slice(-5, -1).reduce((a, x) => a + x[1], 0) / 4;
  let h = plancheMois() + `<div class="tuiles">`
    + tuile("Semaines d'affilée", sr.n, "", `cette semaine ${sr.cette}/${SEMAINE_TENUE}`, sr.cette >= SEMAINE_TENUE ? "vert" : "")
    + tuile("Séances sur 30 jours", n30, "", jl != null ? `jambes il y a ${jl} j` : "")
    + tuile("Séries cette semaine", sem[sem.length - 1][1], "", `moyenne des 4 d'avant : ${Math.round(moy4)}`)
    + (retenus.length ? tuile("Exercices en hausse", comptes.hausse, ` / ${retenus.length}`,
        [comptes.stagne ? `${comptes.stagne} stagne${comptes.stagne > 1 ? "nt" : ""}` : "", comptes.baisse ? `${comptes.baisse} en baisse` : ""].filter(Boolean).join(" · ") || "sur 4 semaines",
        comptes.stagne || comptes.baisse ? "jaune" : "vert") : "")
    + `</div>`;

  const carte = etatDeLaCarte(), tr = listeTrophees(carte, suivis);
  annoncerTrophees(tr);
  h += section("p-exos", "Exercices", () => listeExos(suivis));

  h += section("p-regul", "Régularité", () => {
    // Du premier jour connu à cette semaine : 12 semaines au moins (cases assez grandes pour le doigt), 26 au plus.
    const premier = [...Object.keys(mj), ...courses, ...Object.keys(ex)].sort()[0];
    const nSem = Math.max(12, Math.min(26, premier ? Math.ceil((lundi - new Date(premier)) / (7 * 864e5)) + 1 : 12));
    const debut = new Date(lundi - (nSem - 1) * 7 * 864e5);
    let cases = "";
    for (let d = new Date(debut); d <= new Date(lundi.getTime() + 6 * 864e5); d = new Date(d.getTime() + 864e5)) {
      const iso = d.toISOString().slice(0, 10);
      const t = mj[iso]?.type || (courses.has(iso) ? "course" : ex[iso] ? "excuse" : "");
      cases += `<span class="${t} ${iso === jour ? "auj" : ""}" ${t ? `data-cal="${iso}"` : ""} title="${iso}${ex[iso] ? ` · ${esc(ex[iso][0])}` : ""}"></span>`;
    }
    return `<div class="carte"><div class="cal" style="margin-top:0">${cases}</div>
      <div class="legende"><span><i style="background:var(--accent)"></i>push</span><span><i style="background:var(--ciel)"></i>pull</span>
        <span><i style="background:var(--vert)"></i>legs</span><span><i style="background:var(--jaune)"></i>course</span><span><i style="background:var(--doux)"></i>autre</span>
        <span><i class="excuse"></i>excusé</span></div>
      <div class="sous" style="margin-top:6px">Touche un jour coloré pour revoir sa séance.</div></div>
      <div class="carte graphe"><h4>Séries par semaine</h4>${barresSemaines(sem)}</div>`;
  });

  h += section("p-muscles", "Muscles en détail", () => carteCorps(lundi.toISOString().slice(0, 10)) + carteEquilibre());
  h += section("p-carte", "Carte", () => cartePlan(carte));
  h += section("p-trophees", "Trophées", () => carteTrophees(tr));

  // Le poids et la balance sont aussi dans Santé (Courbes) : repliés ici, comme la course.
  if (ctx?.composition?.length) h += section("p-corps", "Poids et balance", () => carteBalance());
  const cr = (ctx?.courses || []).map((c) => [c[0], c[2] / c[1]]);
  if (cr.length) h += section("p-course", "Course", () => courbe("Course — allure", cr, { jours: 365, relier: 30, couleur: "var(--accent)", ajuster: true,
    fmt: (v) => { const s = Math.round(v * 60); return `${Math.floor(s / 60)}'${String(s % 60).padStart(2, "0")}`; }, legende: "min/km, plus bas = plus rapide" }));
  if (ctx?.genere) h += `<p class="sous">Données du PC du ${jj(ctx.genere)} à ${ctx.genere.slice(11, 16)}.</p>`;
  return h;
}

// La silhouette : séries de la semaine par muscle, ou récupération (même calcul que le panneau).
// Chaque groupe d'exercices.md correspond à une ou plusieurs zones du dessin, de face ou de dos.
const ZONES = {
  pecs: [["face", "chest"]], dorsaux: [["dos", "upperBack"]], "haut du dos": [["dos", "trapezius"], ["dos", "rotatorCuff"], ["face", "trapezius"]],
  lombaires: [["dos", "lowerBack"]],
  "épaules": [["face", "deltoids"]], "épaules arrière": [["dos", "deltoids"]], triceps: [["face", "triceps"], ["dos", "triceps"]],
  biceps: [["face", "biceps"]], "avant-bras": [["face", "forearm"], ["dos", "forearm"]],
  quadriceps: [["face", "quadriceps"], ["face", "hipFlexors"]], ischios: [["dos", "hamstring"]], fessiers: [["dos", "gluteal"]],
  adducteurs: [["face", "adductors"], ["dos", "adductors"]], mollets: [["face", "calves"], ["dos", "calves"]],
  abdos: [["face", "abs"], ["face", "obliques"], ["face", "serratus"]],
  cou: [["face", "neck"], ["dos", "neck"]],
};
const ZONE_GROUPE = Object.fromEntries(Object.entries(ZONES).flatMap(([g, zs]) => zs.map(([v, m]) => [`${v}:${m}`, g])));
let modeCorps = lire("carnet:corps", "volume");

// Le dos du dessin n'a pas de crâne (les oreilles seules) : celui de face, décalé d'une vue à l'autre, le remplace.
// `sans` : les parties laissées de côté (les mains et avant-bras d'un cadrage sur les jambes).
const muscles = (v, couleur, sans = []) => Object.entries(CORPS[v].m).filter(([m]) => (v === "face" || m !== "head") && !sans.includes(m)).map(([m, d]) => `<path d="${d}" fill="${couleur(ZONE_GROUPE[`${v}:${m}`])}"/>`).join("")
  + (v === "dos" ? `<path transform="translate(718 0)" d="${CORPS.face.m.head}" fill="var(--chair)"/>` : "");
function silhouette(couleurs) {
  return `<div class="corps">${["face", "dos"].map((v) => `<svg viewBox="${CORPS[v].vb}" role="img" aria-label="${v === "face" ? "de face" : "de dos"}">${muscles(v, (g) => couleurs[g] || "var(--chair)")}</svg>`).join("")}</div>`;
}
// Le haut de la Séance : le corps cadré sur le muscle de l'exercice à faire (rouge), les autres muscles de la séance en
// plus sombre. De dos si le muscle ne se voit que là ; sur les jambes pour une séance de jambes.
const BAS = new Set(["quadriceps", "ischios", "fessiers", "adducteurs", "mollets"]);
function buste(nom, exos) {
  const g = groupeDe(nom), gs = new Set(exos.map(groupeDe)), repere = ZONES[g] ? g : [...gs].find((x) => ZONES[x]);
  const v = repere && ZONES[repere].every(([vue]) => vue === "dos") ? "dos" : "face", x = v === "dos" ? 778 : 60;
  return `<svg class="buste" viewBox="${BAS.has(repere) ? `${x - 40} 600 760 680` : `${x} 100 610 546`}" role="img" aria-label="${repere ? `muscle : ${esc(repere)}` : "corps"}">${
    muscles(v, (z) => (z && z === g ? "var(--muscle)" : gs.has(z) ? "color-mix(in srgb, var(--muscle) 32%, var(--chair))" : "var(--chair)"), BAS.has(repere) ? ["hands", "forearm"] : [])}</svg>`;
}
// Trois teintes de muscle selon les séries : un peu, assez, beaucoup.
const TEINTES = ["color-mix(in srgb, var(--muscle) 26%, var(--chair))", "color-mix(in srgb, var(--muscle) 64%, var(--chair))", "var(--muscle)"];
// En tête de Progrès : les quatre dernières semaines sur le corps, et ce qui n'a rien reçu.
function plancheMois() {
  const v = volume(new Date(new Date(jour) - 27 * 864e5).toISOString().slice(0, 10));
  const couleurs = Object.fromEntries(Object.entries(v).filter(([, n]) => n > 0).map(([g, n]) => [g, TEINTES[n >= 20 ? 2 : n >= 10 ? 1 : 0]]));
  const suivis = [...new Set((ctx?.exercices || []).map((x) => x.groupe))].filter((g) => ZONES[g] && !v[g]);
  return `<section class="planche">${silhouette(couleurs)}<div class="legende">${["1 à 9 séries", "10 à 19", "20 et plus"].map((t, i) => `<span><i style="background:${TEINTES[i]}"></i>${t}</span>`).join("")}</div>
    <div class="planche-dit">Quatre dernières semaines.${suivis.length ? ` Aucune série : ${esc(suivis.join(", "))}.` : ""}</div></section>`;
}

function carteCorps(lundi) {
  let couleurs = {}, detail = "", legende = "";
  if (modeCorps === "recup") {
    const rc = recup();
    for (const [g, f] of Object.entries(rc)) couleurs[g] = `var(--${etatRecup(f)})`;
    const tri = Object.entries(rc).sort((a, b) => b[1] - a[1]);
    detail = tri.length ? tri.map(([g, f]) => `<span class="${etatRecup(f)}">${esc(g)} ${Math.round(f * 100)} %</span>`).join(" · ")
      : "rien de travaillé ces 7 derniers jours";
    legende = `<span><i style="background:var(--rouge)"></i>fatigué</span><span><i style="background:var(--jaune)"></i>presque</span>
      <span><i style="background:var(--vert)"></i>prêt</span><span><i style="background:var(--repos)"></i>pas travaillé</span>`;
  } else if (modeCorps === "niveau") {
    // Le niveau moyen des exercices de chaque muscle (groupe principal), comme la carte des muscles de RepLog.
    const ng = niveauxGroupes();
    for (const [g, x] of Object.entries(ng)) couleurs[g] = COUL_PALIER[palierDeNote(x.note)];
    const tri = Object.entries(ng).sort((a, b) => b[1].note - a[1].note);
    detail = tri.length ? tri.map(([g, x]) => `<span style="color:${COUL_PALIER[palierDeNote(x.note)]}">${esc(g)} ${esc(texteNote(x.note))}</span>`).join(" · ")
      : "pas encore d'exercice avec un barème";
    legende = PALIERS.map((p, i) => `<span><i style="background:${COUL_PALIER[i]}"></i>${p}</span>`).join("") + `<span><i style="background:var(--repos)"></i>sans barème</span>`;
  } else if (modeCorps === "neglige") {
    // Les muscles laissés de côté (troisième mode d'openGym) : jours depuis la dernière série, sur
    // 4 semaines. En rotation push / pull / legs, chaque muscle revient au moins une fois par semaine.
    const der = {};
    for (const [j, gs] of Object.entries(seriesGroupes())) for (const g of Object.keys(gs)) if (!der[g] || j > der[g]) der[g] = j;
    const groupes = [...new Set((ctx?.exercices || []).map((x) => x.groupe).filter((g) => ZONES[g]))];
    const ecart = Object.fromEntries(groupes.map((g) => [g, der[g] ? Math.round((new Date(jour) - new Date(der[g])) / 864e5) : null]));
    for (const [g, d] of Object.entries(ecart)) couleurs[g] = d == null || d > 13 ? "var(--rouge)" : d > 7 ? "var(--jaune)" : "var(--vert)";
    const tri = Object.entries(ecart).filter(([, d]) => d == null || d > 7).sort((a, b) => (b[1] ?? 99) - (a[1] ?? 99));
    detail = tri.length ? tri.map(([g, d]) => `<span class="${d == null || d > 13 ? "rouge" : "jaune"}">${esc(g)} ${d == null ? "plus de 4 semaines" : `${d} j`}</span>`).join(" · ")
      : "tout a été travaillé cette semaine";
    legende = `<span><i style="background:var(--vert)"></i>7 j ou moins</span><span><i style="background:var(--jaune)"></i>8-13 j</span>
      <span><i style="background:var(--rouge)"></i>2 semaines et plus</span>`;
  } else {
    const v = volume(lundi);
    // 10 séries par muscle et par semaine : le bas de la fourchette conseillée pour progresser.
    for (const [g, n] of Object.entries(v)) couleurs[g] = TEINTES[n >= 10 ? 2 : n >= 6 ? 1 : 0];
    const tri = Object.entries(v).sort((a, b) => b[1] - a[1]);
    detail = tri.length ? tri.map(([g, n]) => `${esc(g)} ${nSeries(n)}`).join(" · ") + " · ½ par muscle secondaire" : "aucune série cette semaine";
    legende = `<span><i style="background:${TEINTES[0]}"></i>1-5</span><span><i style="background:${TEINTES[1]}"></i>6-9</span>
      <span><i style="background:${TEINTES[2]}"></i>10 et plus</span><span><i style="background:var(--chair)"></i>0</span>`;
  }
  const titre = { recup: "Récupération", neglige: "Muscles négligés", niveau: "Niveau de force" }[modeCorps] || "Séries de la semaine";
  return `<div class="carte"><div class="c-tete"><b>${titre}</b>
      <span class="sous">par muscle</span></div>
    <div class="periode">${[["volume", "Volume"], ["recup", "Récup."], ["neglige", "Négligés"], ["niveau", "Niveau"]].map(([m, nom]) =>
      `<button data-corps="${m}" class="${(modeCorps === m || (m === "volume" && !["recup", "neglige", "niveau"].includes(modeCorps))) ? "choisi" : ""}">${nom}</button>`).join("")}</div>
    ${silhouette(couleurs)}<div class="legende">${legende}</div><div class="sous" style="margin-top:6px">${detail}</div></div>`;
}

function carteEquilibre() {
  // Tirer / pousser sur 4 semaines : pour la posture et l'épaule droite, au moins autant de tirage.
  const tp = ctx?.tirer_pousser;
  if (!tp) return "";
  // Le groupe principal seulement (pas les demi-séries des secondaires), comme sur le PC.
  const debut = new Date(new Date(jour) - 27 * 864e5).toISOString().slice(0, 10);
  let t = 0, p = 0;
  for (const s of toutesSeances()) if (s.jour >= debut) for (const e of s.exos || []) {
    const g = groupeDe(e.nom), n = e.series?.length || 0;
    if (tp.tirer.includes(g)) t += n; else if (tp.pousser.includes(g)) p += n;
  }
  if (!t && !p) return "";
  const r = p ? Math.round(t / p * 10) / 10 : null, ton = r == null || r >= 1 ? "vert" : r >= 0.8 ? "jaune" : "rouge";   // arrondi comme affiché
  return `<div class="carte"><div class="c-tete"><b>Tirer / pousser</b><span class="sous">séries sur 4 semaines</span></div>
    <div class="eq"><i style="flex:${t || 0.01};background:var(--ciel)"></i><i style="flex:${p || 0.01};background:var(--accent)"></i></div>
    <div class="j-haut" style="margin-top:6px"><span>tirer <b>${t}</b></span><span class="${ton}">${r == null ? "" : `rapport ${virgule(r)}`}</span><span>pousser <b>${p}</b></span></div>
    <div class="sous" style="margin-top:6px">${ton === "vert" ? "Équilibré. " : "Trop de poussée. "}Pour la posture (épaules enroulées) et l'épaule droite, vise au moins autant de séries de tirage (dorsaux, haut du dos, épaules arrière, biceps) que de poussée (pecs, épaules, triceps).</div></div>`;
}

// ───────────────────────────────────────── l'onglet Santé

// Les données de la montre (résumés par jour) et les calculs du panneau Santé, poussés par le PC.
// Mêmes seuils que le panneau : des repères tirés d'une montre, pas un diagnostic.
const hm = (mn) => { const t = Math.round(mn); return `${Math.floor(t / 60)}h${String(t % 60).padStart(2, "0")}`; };   // arrondi d'abord : 4 h 59,7 n'est pas « 4h60 »
const virgule = (v, n = 1) => String(Math.round(v * 10 ** n) / 10 ** n).replace(".", ",");
const quand = (iso) => (iso === jour ? "aujourd'hui" : (new Date(jour) - new Date(iso)) / 864e5 === 1 ? "hier" : `le ${jj(iso)}`);
let periode = lire("carnet:periode", 30);

function pesees() {
  // Celles du PC (poids.md et Garmin), plus celles du téléphone pas encore repassées par lui.
  const p = (ctx?.pesees || []).slice();
  for (const s of toutesSeances()) if (s.poids) { const i = p.findIndex((x) => x[0] === s.jour); if (i >= 0) p.splice(i, 1); p.push([s.jour, s.poids]); }
  return p.sort((a, b) => a[0].localeCompare(b[0]));
}

// Le poids semaine par semaine (d'après openGym) : d'un matin à l'autre il bouge avec l'eau, le sel
// et le dernier repas plus qu'en un mois ; la moyenne de la semaine est le chiffre à suivre.
function poidsSemaines(pes) {
  const sem = {}, depuis = new Date(new Date(jour) - 84 * 864e5).toISOString().slice(0, 10);
  for (const [d, v] of pes) {
    if (d < depuis) continue;   // 12 semaines : au-delà, l'écart d'une « semaine d'avant » ne veut plus rien dire
    const l = lundiDuJour(d);
    (sem[l] ||= []).push(v);
  }
  const cles = Object.keys(sem).sort().slice(-6);
  if (cles.length < 2) return "";
  const moy = (k) => sem[k].reduce((a, b) => a + b, 0) / sem[k].length;
  const lignes = cles.map((k, i) => {
    const suite = i && (new Date(k) - new Date(cles[i - 1])) / 864e5 <= 7;   // écart avec la semaine juste avant seulement
    const d = suite ? moy(k) - moy(cles[i - 1]) : null;
    return `<div><span>semaine du ${jj(k)} <small class="sous">${sem[k].length} pesée${sem[k].length > 1 ? "s" : ""}</small></span>
      <b>${virgule(moy(k))} kg${d != null ? ` <small class="${Math.abs(d) < 0.25 ? "sous" : ""}">${d > 0 ? "+" : d < 0 ? "−" : "±"}${virgule(Math.abs(d))}</small>` : ""}</b></div>`;
  }).reverse().join("");
  return `<div class="carte"><b>Poids par semaine</b> <span class="sous">moyenne, et écart avec la semaine d'avant</span>
    <div class="lignes">${lignes}</div></div>`;
}

// Un point de couleur seul ne disait pas ce qu'il voulait dire : il porte ses mots.
const ALERTES = { jaune: "à surveiller", rouge: "à surveiller de près" };
// part (0 à 1, facultatif) : la valeur en plaques sous le chiffre, douze pour la cible.
function tuile(titre, valeur, unite, sous, ton, part = null) {
  return `<div class="tuile"><div class="t-titre">${esc(titre)}</div>
    <div class="t-val">${valeur ?? "–"}<small>${valeur != null ? esc(unite) : ""}</small></div>${part != null ? colonne(Math.round(12 * Math.max(0, Math.min(1, part))), 12) : ""}<div class="t-sous">${sous || "&nbsp;"}</div>${ALERTES[ton] ? `<div class="t-alerte ${ton}"><i class="pastille ${ton}"></i>${ALERTES[ton]}</div>` : ""}</div>`;
}

function jauge(titre, fait, cible, texte) {
  const k = cible ? Math.min(1, (fait || 0) / cible) : 0;
  return `<div class="jauge-l"><div class="j-haut"><span>${esc(titre)}</span><span>${texte}</span></div>
    <div class="j-barre"><i style="width:${(k * 100).toFixed(0)}%;background:${k >= 1 ? "var(--accent)" : "var(--plaque)"}"></i></div></div>`;
}

// Les gestes du téléphone (ressenti, routine, note du jour, objectifs) partent avec la séance du jour,
// datés : le PC les écrit dans journal.md et objectifs.md comme le panneau, une fois chacun. Ici, un
// geste prime sur l'état du PC tant que celui-ci ne l'a pas appliqué (ctx.sante.gestes).
const maintenant = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 23); };

function geste(champ, cle, v) {
  const s = seanceDuJour();
  s[champ] = { ...(s[champ] || {}), [cle]: { v, t: maintenant() } };
  sauver();
}

function etatGeste(champ, cle, base) {
  const g = doc?.[champ]?.[cle];
  const vu = ctx?.sante?.jour === jour ? ctx.sante.gestes?.[champ === "objectifs" ? `objectif:${cle}` : cle] : null;
  return g && (!vu || g.t > vu) ? g.v : base;
}

function journalDuJour() {
  // Ce que le PC sait de la ligne du jour de journal.md, recouvert par les gestes pas encore appliqués.
  const S = ctx?.sante, base = S?.jour === jour ? S.journal : {};
  const j = { Fait: {} };
  for (const k of ["Énergie", "Humeur", "Peau"]) j[k] = etatGeste("journal", k, base?.[k] ?? null);
  j.Note = etatGeste("journal", "Note", base?.Note || "");
  for (const r of S?.routine || []) j.Fait[r.cle] = etatGeste("journal", `Fait:${r.cle}`, (base?.Fait || []).includes(r.cle));
  j.Fait.alcool = etatGeste("journal", "Fait:alcool", (base?.Fait || []).includes("alcool"));   // hors routine
  return j;
}

// ───────────────────────────────────────── sections repliables

// Un intertitre à toucher (chevron) suivi du corps, sauf quand la section est repliée. L'état de chaque
// section est gardé dans carnet:replie ({ id: true|false }) ; sans choix, celui par défaut ci-dessous.
// Le corps peut être une fonction : une section repliée ne construit pas ce qu'elle ne montre pas.
// Les exercices de Progrès sont groupés par séance (`p-g-push`…) : seule celle du jour est ouverte d'office.
const REPLIE_PAR_DEFAUT = { courbes: true, nuit: true, "rapport-tableau": true, "p-corps": true, "p-course": true, "p-muscles": true, rapport: true, corps: true, objectifs: true, "p-tous-trophees": true };
const replieDOffice = (id) => id.startsWith("p-g-") ? id !== `p-g-${seanceDuJour().type}` : REPLIE_PAR_DEFAUT[id] === true;
const estReplie = (id, defaut = replieDOffice(id)) => lire("carnet:replie", {})[id] ?? defaut;
function basculerReplie(id) {
  ecrire("carnet:replie", { ...lire("carnet:replie", {}), [id]: !estReplie(id) });
}
function section(id, titre, corps, classe = "") {
  const ferme = estReplie(id);
  return `<button class="section-tete${classe && ` ${classe}`}" data-replie="${esc(id)}" aria-expanded="${!ferme}"><span>${titre}</span><i class="chevron">${ferme ? "▸" : "▾"}</i></button>`
    + (ferme ? "" : typeof corps === "function" ? corps() : corps);
}

// La composition de la balance Index S2 (impédancemétrie) : un ordre de grandeur, dont seule la
// tendance entre pesées faites dans les mêmes conditions (matin, à jeun) veut dire quelque chose.
// ctx.composition : [jour, graisse %, muscle kg, heure, eau %, os kg, IMC] (les trois derniers depuis le 2026-12-01).
const MESURES_BALANCE = [["graisse", 1, "%"], ["muscle", 2, "kg"], ["eau", 4, "%"], ["os", 5, "kg"], ["IMC", 6, ""]];
function ligneComposition() {
  const comp = ctx?.composition || [], c = comp.length ? comp[comp.length - 1] : null;
  if (!c) return "";
  const heure = c[3], tard = heure && heure >= "11:00";
  // L'écart avec la pesée de 3 à 6 semaines avant : la tendance, seule lisible sur une balance à impédance.
  const avant = comp.filter((x) => { const d = (new Date(c[0]) - new Date(x[0])) / 864e5; return d >= 21 && d <= 42; }).at(-1);
  const lignes = MESURES_BALANCE.filter(([, i]) => c[i] != null).map(([nom, i, u]) => {
    const d = avant?.[i] != null ? c[i] - avant[i] : null;
    return `<div><span>${nom}</span><b>${virgule(c[i])}${u ? ` ${u}` : ""}${d != null ? ` <small class="sous">${Math.abs(d) < 0.05 ? "±" : d > 0 ? "+" : "−"}${virgule(Math.abs(d))}</small>` : ""}</b></div>`;
  }).join("");
  return `<div class="sous">balance du ${jj(c[0])}${heure ? ` à ${heure}` : ""}${tard ? ' · <span class="alerte">à refaire le matin à jeun</span>' : ""}${avant ? ` · écarts avec la pesée du ${jj(avant[0])}` : ""}</div>
    <div class="lignes">${lignes}</div>`;
}

// Les courbes de la balance (Index S2), sur un an : onglets Santé (Courbes) et Progrès.
function courbesBalance() {
  const comp = ctx?.composition || [];
  if (!comp.length) return "";
  // Une courbe par mesure qui a au moins trois pesées : deux points ne disent rien d'une tendance.
  const serie = (i) => comp.filter((c) => c[i] != null).map((c) => [c[0], c[i]]);
  const o = (plus) => ({ relier: 60, jours: 365, ajuster: true, fmt: (v) => virgule(v), ...plus });
  const cs = [["Masse grasse", 1, { couleur: "var(--plaque)", legende: "%, balance : la pente compte, pas le chiffre" }],
    ["Muscle squelettique", 2, { couleur: "var(--plaque)", legende: "kg, balance" }],
    ["Eau", 4, { couleur: "var(--plaque)", legende: "% du poids, balance : bouge avec les repas, le sport, la créatine" }],
    ["Masse osseuse", 5, { couleur: "var(--plaque)", legende: "kg, balance" }],
    ["IMC", 6, { legende: "suit le poids ; ne distingue pas le muscle du gras" }]];
  const h = cs.filter(([, i]) => serie(i).length >= 3).map(([titre, i, plus]) => courbe(titre, serie(i), o(plus))).join("");
  return h || `<div class="carte sous">Les courbes de la balance (graisse, muscle, eau…) apparaîtront à la troisième pesée.</div>`;
}
// Progrès : les résultats de la balance, dernière pesée (poids et composition, écarts) puis les courbes.
function carteBalance() {
  const comp = ctx?.composition || [];
  if (!comp.length) return "";
  const pes = pesees(), c = comp[comp.length - 1], p = pes.find((x) => x[0] === c[0]) || pes.at(-1);
  return `<div class="carte"><b>Balance</b> <span class="sous">${p ? `${virgule(p[1], 2)} kg` : ""}</span>${ligneComposition()}
      <div class="sous">Mesure par impédance : la tendance de pesées faites le matin à jeun compte, pas le chiffre du jour.</div></div>`
    + courbe("Poids", pes, { relier: 60, jours: 365, ajuster: true, fmt: (v) => virgule(v), legende: "kg" })
    + courbesBalance();
}

// Le poids tapé, pas encore validé : il survit à un réaffichage. « OK » (ou Entrée) : entre 30 et 250 kg il est
// noté ; vide, la pesée du jour est effacée ; autre chose est refusé et dit, sans rien effacer.
let poidsTape = null;
function noterPoids() {
  const s = seanceDuJour(), brut = (poidsTape ?? $("#poids").value ?? "").trim(), v = parseFloat(brut.replace(",", "."));
  if (!brut) { if (s.poids != null) { s.poids = null; sauver(); toast("Pesée du jour effacée"); } poidsTape = null; return; }
  if (!(v > 30 && v < 250)) { toast("Poids illisible : un nombre entre 30 et 250 kg"); return; }
  s.poids = v; poidsTape = null; sauver(); toast(`Poids noté : ${virgule(v, 2)} kg`);
}
// Le tour de taille (cm), même geste que le poids : le PC l'écrit dans tour-de-taille.md, que Tony lit.
let tailleTapee = null;
function noterTaille() {
  const s = seanceDuJour(), brut = (tailleTapee ?? $("#taille").value ?? "").trim(), v = Math.round(parseFloat(brut.replace(",", ".")) * 10) / 10;
  if (!brut) { if (s.taille != null) { s.taille = null; sauver(); toast("Tour de taille du jour effacé"); } tailleTapee = null; return; }
  if (!(v >= 50 && v <= 180)) { toast("Tour de taille illisible : un nombre entre 50 et 180 cm"); return; }
  s.taille = v; tailleTapee = null; sauver(); toast(`Tour de taille noté : ${virgule(v)} cm`);
}
function carteTaille(s) {
  const der = toutesSeances().find((x) => x.jour < jour && x.taille), pc = ctx?.taille_derniere;
  const t = der && (!pc || der.jour > pc[0]) ? [der.jour, der.taille] : pc;
  return `<div class="carte"><b>Tour de taille</b> <span class="sous">${t ? `dernier : ${virgule(t[1])} cm le ${jj(t[0])}` : "aucune mesure"}</span>
    <div class="sous" style="margin-top:6px">Mètre à hauteur du nombril, debout, ventre relâché, après avoir soufflé.</div>
    <div class="ligne2"><input id="taille" inputmode="decimal" placeholder="cm, le matin à jeun" enterkeyhint="done" aria-label="Tour de taille en cm" value="${esc(tailleTapee ?? (s.taille ? virgule(s.taille) : ""))}">
      <button data-taille-ok>OK</button></div></div>`;
}
function cartePoids(s) {
  const pes = pesees().at(-1) ?? null;
  const vieille = !pes || (new Date(jour) - new Date(pes[0])) / 864e5 > 7;
  return `<div class="carte"><b>Poids</b> <span class="sous">${pes ? `dernier : ${String(pes[1]).replace(".", ",")} kg le ${jj(pes[0])}` : "aucune pesée"}
      ${vieille && !s.poids ? ' · <span class="alerte">pesée de la semaine</span>' : ""}</span>${ligneComposition()}
    <div class="ligne2"><input id="poids" inputmode="decimal" placeholder="kg, le matin à jeun" enterkeyhint="done" value="${esc(poidsTape ?? (s.poids ? String(s.poids).replace(".", ",") : ""))}">
      <button data-poids-ok>OK</button></div></div>`;
}
function cartePhotos() {
  const dp = ctx?.photo_derniere;
  const aRefaire = !dp || (new Date(jour) - new Date(dp)) / 864e5 >= 28;
  return `<div class="carte"><b>Photos de suivi</b> <span class="sous">${dp ? `dernières le ${jj(dp)}` : "aucune encore"}${aRefaire ? ' · <span class="alerte">à faire</span>' : ""}
      ${nPhotos ? ` · ${nPhotos} en attente d'envoi` : ""}</span>
    <div class="sous" style="margin-top:6px">Lumière naturelle, même endroit, toutes les 4 semaines.</div>
    <div class="ligne2"><button data-photo="posture-profil">Posture de profil</button><button data-photo="peau">Peau</button>
      <button data-photo="autre">Autre</button></div></div>`;
}

// Le contexte reçu date d'un autre jour (après minuit, ou matin sans réseau) : ce qu'il dit « du jour » est d'hier.
const ctxPerime = () => !!ctx?.aujourdhui && ctx.aujourdhui !== jour;
// La routine du jour : ce que le PC attend (ctx.sante.routine), ses cases faites (geste du téléphone ou constat du PC).
// D'un contexte d'hier, les cases restent (elles se cochent sans réseau), sans ce qui ne valait que pour hier.
function routineDuJour(j = journalDuJour()) {
  const perime = ctxPerime();
  const routine = (ctx?.sante?.routine || []).map((r) => (!perime ? r
    : { ...r, auto: false, ...(["seance", "pas", "soin-soir"].includes(r.cle) ? { detail: "" } : {}), ...(r.cle === "soin-soir" ? { titre: "soin du soir" } : {}) }));
  return { routine, faites: routine.filter((r) => j.Fait[r.cle] || r.auto).length };
}

// La journée : la routine d'abord (elle se coche au fil de la journée), puis le ressenti (noté une fois).
function aujourdhuiSante() {
  const j = journalDuJour(), { routine, faites } = routineDuJour(j);
  let h = "";
  if (routine.length) {
    h += `<div class="carte"><b>Routine du jour</b> <span class="sous">${faites}/${routine.length}</span>`
      + routine.map((r) => { const ok = j.Fait[r.cle] || r.auto;
        const c = `<button class="case ${ok ? "faite" : ""}" data-routine="${esc(r.cle)}" ${r.auto ? "disabled" : ""}><i>${ok ? "✓" : ""}</i>
          <span><b>${esc(r.titre)}</b>${r.detail ? `<span class="sous">${esc(r.detail)}</span>` : ""}</span></button>`;
        // Les soins de peau ont leur « i » : le geste en détail (fiches.js, SOINS).
        return SOINS[r.cle] ? `<div class="case-ligne">${c}<button class="info" data-soin="${esc(r.cle)}" aria-label="Comment faire">i</button></div>` : c; }).join("")
      + `</div>`;
  }
  h += `<div class="carte"><b>Ressenti du jour</b> <span class="sous">de 1 à 5, 5 = au mieux</span><div class="notes">`;
  for (const k of ["Énergie", "Humeur", "Peau"])
    h += `<span class="r-nom">${k}</span><span class="cinq">${[1, 2, 3, 4, 5].map((n) => `<button data-ressenti="${k}" data-n="${n}"
      class="${j[k] === n ? "choisi" : ""}" aria-pressed="${j[k] === n}">${n}</button>`).join("")}</span>`;
  h += `</div><textarea id="note-jour" placeholder="Note du jour : sommeil, forme, ce qui a compté…">${esc(j.Note)}</textarea>`;
  // Hors routine : lu par le conseil du jour du PC (signaux de herdr-sante), compté dans le rapport du dimanche.
  h += `<button class="case ${j.Fait.alcool ? "faite" : ""}" data-routine="alcool"><i>${j.Fait.alcool ? "✓" : ""}</i>
    <span><b>Alcool hier soir</b><span class="sous">${j.Fait.alcool ? "compté dans le conseil du jour (à la prochaine synchro du PC)" : "à cocher si tu as bu : le conseil du jour en tient compte"}</span></span></button></div>`;
  return h;
}

// ───────────────────────────────────────── repas photographiés

// Une photo de repas part au PC comme les photos de suivi (genre « repas-<id> ») ; la journée garde
// l'heure et la note (doc.repas). Le PC la fait estimer par Claude à sa synchro suivante et renvoie
// les repas du jour, les 7 derniers jours et les cibles (ctx.repas). Estimation à ±20-30 %.
let repasOuvert = null, repasNote = "";   // la note tapée survit à un réaffichage, effacée après la photo
const nouvelId = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, "x").padEnd(6, "x");

function carteRepas() {
  const R = { ...(ctx?.repas || {}), ...(ctxPerime() ? { jour: [] } : {}) }, C = R.cibles || {};
  const locaux = (doc?.repas || []).filter((r) => !r.retire);
  const vus = Object.fromEntries((R.jour || []).map((x) => [x.id, x]));
  // Les repas du téléphone d'abord (même pas encore analysés), complétés par ce que le PC en sait.
  const liste = [...locaux.map((r) => ({ ...r, ...(vus[r.id] || {}) })),
    ...(R.jour || []).filter((x) => !locaux.some((r) => r.id === x.id) && !(doc?.repas || []).some((r) => r.id === x.id && r.retire))]
    .sort((a, b) => (a.t || "").localeCompare(b.t || ""));
  const kcal = liste.reduce((a, x) => a + (x.kcal || 0), 0), prot = liste.reduce((a, x) => a + (x.proteines || 0), 0);
  const barre = (v, c, coul) => `<div class="j-barre"><i style="width:${c ? Math.min(100, Math.round(100 * v / c)) : 0}%;background:${coul}"></i></div>`;
  let h = `<div class="carte repas"><div class="sous">Estimés sur photo, ±25 %</div>
    <div class="r-totaux"><div><div class="j-haut"><span><b>${kcal}</b> kcal</span><span class="sous">${C.kcal ? `cible ${C.kcal}` : ""}</span></div>${barre(kcal, C.kcal, kcal > (C.kcal || 1e9) * 1.1 ? "var(--jaune)" : "var(--vert)")}</div>
      <div><div class="j-haut"><span><b>${prot}</b> g de protéines</span><span class="sous">${C.proteines ? `cible ${C.proteines}` : ""}</span></div>${barre(prot, C.proteines, "var(--plaque)")}</div></div>`;
  for (const x of liste) {
    const attente = x.plats == null;
    const titre = attente ? (x.echec ? (x.texte ? "analyse impossible" : "analyse impossible, photo gardée sur le PC") : "analyse au prochain passage du PC…")
      : (x.plats.map((p) => p.nom).join(", ") || "rien de reconnu");
    h += `<button class="r-repas ${attente ? "attente" : ""}" data-repas="${esc(x.id)}"><span class="r-t">${esc(x.t || "")}</span>
      <span class="r-nom">${esc(titre)}${x.note ? `<span class="sous">« ${esc(x.note)} »</span>` : ""}</span>
      <span class="r-k">${attente ? "" : `<b>${x.kcal}</b> kcal<br><span class="sous">${x.proteines} g prot.</span>`}</span></button>`;
    if (repasOuvert === x.id) {
      h += `<div class="r-detail">${(x.plats || []).map((p) => `<div class="r-plat"><span>${esc(p.nom)} <span class="sous">${esc(p.portion || "")}</span></span>
          <span>${p.kcal} kcal · ${p.proteines} P · ${p.glucides} G · ${p.lipides} L</span></div>`).join("")}
        ${x.remarque ? `<div class="sous">${esc(x.remarque)}${x.confiance ? ` Confiance : ${esc(x.confiance)}.` : ""}</div>` : ""}
        <button class="lien petit" data-repas-retirer="${esc(x.id)}">Retirer ce repas</button></div>`;
    }
  }
  h += `<input id="repas-note" value="${esc(repasNote)}" placeholder="Précision, ou le repas lui-même : shaker whey, 2 œufs…" autocomplete="off">
    <div class="r-boutons"><button class="gros r-photo" data-repas-photo>Photo du repas</button><button class="gros secondaire r-photo" data-repas-texte>Sans photo</button></div>`;
  const sem = R.semaine || [], notes = sem.filter((x) => x[3]);
  if (notes.length) {
    const max = Math.max(C.kcal || 0, ...sem.map((x) => x[1])) || 1;
    h += `<div class="r-semaine">${sem.map(([j, k, , n]) => `<div><i style="height:${n ? Math.max(3, Math.round(56 * k / max)) : 2}px" class="${n ? "" : "vide"}"></i><span>${"lmmjvsd"[(new Date(j).getUTCDay() + 6) % 7]}</span></div>`).join("")}
      ${C.kcal ? `<b style="bottom:${Math.round(56 * C.kcal / max) + 16}px"></b>` : ""}</div>
      <div class="sous">7 jours : ${Math.round(notes.reduce((a, x) => a + x[1], 0) / notes.length)} kcal et ${Math.round(notes.reduce((a, x) => a + x[2], 0) / notes.length)} g de protéines en moyenne, sur les jours notés. Un jour avec un repas oublié tire la moyenne vers le bas.</div>`;
  }
  return h + depenseMontre(sem) + `</div>`;
}
// La dépense estimée par la montre (ctx.jours[].kcal : repos + activité), sur les jours complets : aujourd'hui n'y
// est pas, la montre ne donne le total qu'en fin de journée. Face aux repas notés, le bilan du jour (mangé − dépensé).
// Une montre au poignet se trompe de 10 à 20 % sur la dépense, et les repas sur photo de 25 % : un ordre de grandeur.
function depenseMontre(sem) {
  const J = (ctx?.jours || []).filter((x) => x.kcal && x.j < jour).slice(-7);
  if (!J.length) return "";
  const moy = Math.round(J.reduce((a, x) => a + x.kcal, 0) / J.length), d = J[J.length - 1];
  const mange = Object.fromEntries((sem || []).filter((x) => x[3]).map((x) => [x[0], x[1]]));
  const bilan = mange[d.j] != null ? mange[d.j] - d.kcal : null;
  const C = ctx?.repas?.cibles?.kcal;
  return `<div class="lignes" style="margin-top:10px">
      <div><span>Dépensé le ${jj(d.j)} <small class="sous">montre${d.kcal_actif ? `, dont ${d.kcal_actif} en bougeant` : ""}</small></span><b>${d.kcal} kcal</b></div>
      <div><span>Dépense moyenne <small class="sous">${J.length} derniers jours</small></span><b>${moy} kcal</b></div>
      ${bilan != null ? `<div><span>Bilan du ${jj(d.j)} <small class="sous">mangé − dépensé</small></span><b>${bilan > 0 ? "+" : "−"}${Math.abs(bilan)} kcal</b></div>` : ""}
      ${C ? `<div><span>Ta cible <small class="sous">face à la dépense moyenne</small></span><b>${C - moy > 0 ? "+" : "−"}${Math.abs(C - moy)} kcal</b></div>` : ""}
    </div><div class="sous">Ordre de grandeur : la montre se trompe de 10 à 20 % sur la dépense, les photos de 25 % sur les repas.</div>`;
}

// ───────────────────────────────────────── le rapport sport

// Écrit par Claude chaque dimanche (sante-rapport, sur le PC), poussé dans ctx.rapports, le plus
// récent d'abord, en markdown. La carte montre « En bref » et les indicateurs face au rapport
// d'avant ; « Lire le rapport » déplie le reste ; les dates en dessous ouvrent les précédents.
let rapportChoisi = 0, rapportOuvert = false;

// Un markdown restreint, celui que la consigne impose : titres, paragraphes, listes et cases,
// tableaux, **gras**, *italique*, `code`. Tout est échappé avant.
function mdEnLigne(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s.,;:)]|$)/g, "$1<i>$2</i>");
}
function md(texte) {
  const L = texte.split("\n"), out = [];
  const cellules = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (!l.trim()) continue;
    let m;
    if ((m = l.match(/^(#{1,3})\s+(.*)/))) { out.push(`<h${m[1].length + 3} class="md-t">${mdEnLigne(m[2])}</h${m[1].length + 3}>`); continue; }
    if (l.trim().startsWith("|")) {
      const rangs = [];
      while (i < L.length && L[i].trim().startsWith("|")) { if (!/^\s*\|[\s|:-]+\|\s*$/.test(L[i])) rangs.push(cellules(L[i])); i++; }
      i--;
      const [tete, ...corps] = rangs;
      if (!tete) continue;   // une ligne de séparation seule : rien à montrer (elle faisait lever tout l'onglet)
      out.push(`<div class="md-tab"><table><thead><tr>${tete.map((c) => `<th>${mdEnLigne(c)}</th>`).join("")}</tr></thead>
        <tbody>${corps.map((r) => `<tr>${r.map((c) => `<td>${mdEnLigne(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*- /.test(l)) {
      const items = [];
      while (i < L.length && /^\s*(- |\s{2,}\S)/.test(L[i])) {
        if (/^\s*- /.test(L[i])) items.push(L[i].replace(/^\s*- /, "")); else items[items.length - 1] += " " + L[i].trim();
        i++;
      }
      i--;
      out.push(`<ul class="md-l">${items.map((x) => {
        const c = x.match(/^\[( |x)\]\s*(.*)/i);
        return c ? `<li class="md-case"><i>${c[1].trim() ? "✓" : ""}</i>${mdEnLigne(c[2])}</li>` : `<li>${mdEnLigne(x)}</li>`;
      }).join("")}</ul>`);
      continue;
    }
    const para = [l.trim()];
    while (i + 1 < L.length && L[i + 1].trim() && !/^(#|\s*\||\s*- )/.test(L[i + 1])) para.push(L[++i].trim());
    out.push(`<p>${mdEnLigne(para.join(" "))}</p>`);
  }
  return out.join("");
}

// Une section « ## Titre » du rapport, sans son titre.
const sectionMd = (texte, titre) => {
  const m = texte.match(new RegExp(`^## ${titre}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m"));
  return m ? m[1].trim() : "";
};
// Le tableau des indicateurs : mesure → valeur.
const indicateurs = (texte) => Object.fromEntries(sectionMd(texte, "Indicateurs").split("\n")
  .filter((l) => l.trim().startsWith("|") && !/^\s*\|[\s|:-]+\|\s*$/.test(l))
  .slice(1).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim())).map(([k, v, c]) => [k, { v, c }]));

function carteRapport() {
  const R = ctx?.rapports || [];
  if (!R.length) return "";
  const i = Math.min(rapportChoisi, R.length - 1), r = R[i], avant = R[i + 1];
  const age = Math.round((new Date(jour) - new Date(r.jour)) / 864e5);
  const ind = indicateurs(r.md), ind0 = avant ? indicateurs(avant.md) : {};
  let h = `<div class="carte rapport"><div class="c-tete"><b>${i ? "Rapport précédent" : "Dernier rapport"}</b>
    <span class="sous">${quand(r.jour)}${age > 1 ? ` · il y a ${age} j` : ""}</span></div>`;
  const bref = sectionMd(r.md, "En bref");
  if (bref) h += `<div class="md">${md(bref)}</div>`;
  const lignes = Object.entries(ind);
  if (lignes.length) {
    h += section("rapport-tableau", "Tableau comparatif", `<div class="md-tab"><table class="rp-ind"><thead><tr><th></th><th>${jj(r.jour)}</th>${avant ? `<th>${jj(avant.jour)}</th>` : ""}</tr></thead><tbody>`
      + lignes.map(([k, x]) => `<tr><td>${mdEnLigne(k)}${x.c ? `<span class="sous">cible ${mdEnLigne(x.c)}</span>` : ""}</td>
        <td>${mdEnLigne(x.v)}</td>${avant ? `<td class="sous">${mdEnLigne(ind0[k]?.v ?? "–")}</td>` : ""}</tr>`).join("")
      + `</tbody></table></div>`);
  }
  if (rapportOuvert) {
    const reste = r.md.replace(/^# .*\n/, "").replace(/^## (En bref|Indicateurs)\s*\n[\s\S]*?(?=^## )/gm, "");
    h += `<div class="md">${md(reste)}</div>`;
  }
  h += `<button class="lien" data-rapport-ouvrir>${rapportOuvert ? "Replier" : "Lire le rapport"}</button>`;
  if (R.length > 1)
    h += `<div class="periode rp-dates">${R.map((x, k) => `<button data-rapport="${k}" class="${k === i ? "choisi" : ""}">${jj(x.jour)}</button>`).join("")}</div>`;
  return h + `<p class="sous">Écrit par Claude chaque dimanche soir, d'après tes séances, ta montre et ton journal. Pas un avis médical.</p></div>`;
}

function sante() {
  const S = ctx?.sante;
  if (!S) return `<div class="carte sous">Le PC n'a pas encore envoyé tes données de santé : il le fera à sa prochaine synchro.</div>`;
  const J = ctx.jours || [], C = { pas: 0, seances: 0, intensif: 0, sommeil: 0, ...(S.cibles || {}) };   // une cible absente ne fait pas tomber l'onglet
  const dernier = (cle) => { for (let i = J.length - 1; i >= 0; i--) if (J[i][cle] != null) return J[i]; return null; };
  let h = "";

  for (const a of S.alertes || []) h += `<div class="carte alerte-carte">${esc(a)}</div>`;

  // En tête, la journée d'un coup d'œil : la dernière nuit, la forme, l'heure du coucher, ce qu'il reste à cocher.
  { const n = dernier("sommeil"), bb = dernier("bb"), { routine, faites } = routineDuJour();
    const pas = J.find((x) => x.j === jour)?.pas;
    h += `<div class="tuiles">`
      + tuile("Nuit", n ? hm(n.sommeil) : null, "", n ? `${quand(n.j)}${n.score ? ` · score ${n.score}` : ""}${C.sommeil ? ` · cible ${hm(C.sommeil)}` : ""}` : "pas de nuit récente",
          !n ? "" : n.sommeil >= C.sommeil ? "vert" : n.sommeil < C.sommeil - 60 ? "rouge" : "jaune", n && C.sommeil ? n.sommeil / C.sommeil : null)
      + tuile("Body Battery", bb?.bb, "", [bb?.bb_min != null ? `min ${bb.bb_min}` : "", bb ? quand(bb.j) : ""].filter(Boolean).join(" · "), !bb ? "" : bb.bb < 40 ? "rouge" : bb.bb < 70 ? "jaune" : "vert", bb ? bb.bb / 100 : null)
      + (S.coucher_conseil ? tuile("Au lit ce soir", esc(S.coucher_conseil), "", S.nuits ? `dette ${hm(S.dette)} sur ${S.nuits} nuit${S.nuits > 1 ? "s" : ""}` : "", !S.nuits ? "" : S.dette > 240 ? "rouge" : S.dette > 120 ? "jaune" : "vert") : "")
      + (routine.length ? tuile("Routine du jour", faites, ` / ${routine.length}`, pas != null && C.pas ? `${pas.toLocaleString("fr-FR")} / ${C.pas.toLocaleString("fr-FR")} pas` : "", faites >= routine.length ? "vert" : "") : "")
      + `</div>`; }

  h += section("aujourdhui", "Aujourd'hui", () => aujourdhuiSante());
  h += section("repas", "Repas", () => carteRepas());
  h += section("nuit", "Nuit et indicateurs", () => {
    let h = "";
    // La dernière nuit connue : horaires, phases, puis les habitudes. La durée, le score, la dette et l'heure du coucher sont
    // dans les tuiles du haut, la Body Battery aussi : rien n'est dit deux fois.
    const r = S.regularite;
    const habitudes = `<div class="lignes" style="margin-top:8px"><div><span>Durée visée</span><b>${hm(C.sommeil)}</b></div>
      ${S.coucher_conseil ? "" : `<div><span>Dette${S.nuits ? ` sur ${S.nuits} nuit${S.nuits > 1 ? "s" : ""}` : " de sommeil"}</span><b>${S.nuits ? hm(S.dette) : "–"}</b></div>`}
      <div><span>Coucher moyen</span><b>${r ? `${r.heure} <small class="sous">± ${r.ecart} min</small>` : "–"}</b></div></div>
      ${r ? `<div class="sous">${r.ecart <= 30 ? "Horaires réguliers" : "Horaires irréguliers : vise la même heure chaque soir"} (${r.nuits} nuits).</div>` : ""}`;
    const n = dernier("sommeil");
    if (n) {
      const ph = [["profond", "Profond", "#5f8893"], ["leger", "Léger", "#8fb3bd"], ["paradoxal", "Paradoxal", "#c9dde2"], ["eveil", "Éveil", "#f3a35c"]]
        .filter(([k]) => n[k]);
      const tot = ph.reduce((s, [k]) => s + n[k], 0) || 1;
      h += `<div class="carte"><div class="c-tete"><b>Nuit</b><span class="sous">${quand(n.j)}${n.couche ? ` · ${n.couche} → ${n.leve}` : ""}</span></div>
        <div class="phases">${ph.map(([k, , c]) => `<i style="width:${(n[k] / tot * 100).toFixed(1)}%;background:${c}"></i>`).join("")}</div>
        <div class="legende">${ph.map(([k, nom, c]) => `<span><i style="background:${c}"></i>${nom} ${hm(n[k])}</span>`).join("")}</div>${habitudes}</div>`;
    } else h += `<div class="carte sous">Aucune nuit enregistrée récemment : porte la montre la nuit, puis ouvre Garmin Connect pour la synchroniser.${habitudes}</div>`;

    // Les mesures du matin, chacune à sa dernière valeur connue.
    const v = dernier("vfc"), fc = dernier("fc"), st = dernier("stress"), sp = dernier("spo2"), rs = dernier("resp");
    const tonVfc = !v ? "" : v.vfc_bas && v.vfc < v.vfc_bas ? "jaune" : "vert";
    const tonFc = !fc || !S.fc30 ? "" : fc.fc >= S.fc30 + 5 ? "rouge" : fc.fc > S.fc30 + 2 ? "jaune" : "vert";
    const tonSt = !st ? "" : st.stress > 50 ? "rouge" : st.stress > 25 ? "jaune" : "vert";
    // Une mesure que la montre ne donne pas (SpO2 coupée, par exemple) n'a pas de tuile.
    const tuiles = [
      v && tuile("VFC (récupération)", v.vfc, " ms", v.vfc_bas ? `habituel ${v.vfc_bas}–${v.vfc_haut}${v.j < jour ? ` · ${quand(v.j)}` : ""}` : quand(v.j), tonVfc),
      fc && tuile("FC au repos", fc.fc, " bpm", S.fc30 ? `moyenne ${S.fc30} · ${quand(fc.j)}` : quand(fc.j), tonFc),
      st && tuile("Stress", st.stress, "", `moyenne · ${quand(st.j)}`, tonSt),
      sp && tuile("SpO2", Math.round(sp.spo2), " %", `nuit · ${quand(sp.j)}`, sp.spo2 < 92 ? "rouge" : "vert"),
      rs && tuile("Respiration", Math.round(rs.resp), " /min", `éveil · ${quand(rs.j)}`, ""),
    ].filter(Boolean);
    if (tuiles.length) h += `<div class="tuiles">${tuiles.join("")}</div>`;

    // La semaine en cours.
    const auj = J.find((x) => x.j === jour);
    const lundi = lundiDuJour(jour);
    const memeSemaine = !ctxPerime() || ctx.aujourdhui >= lundi;   // lundi matin, les compteurs du PC sont ceux de la semaine finie
    const nSeances = Math.max((memeSemaine && S.seances_semaine) || 0, Object.keys(muscuParJour()).filter((d) => d >= lundi && d <= jour).length);
    h += `<div class="carte"><b>Cette semaine</b>`
      + jauge("Pas aujourd'hui", auj?.pas, C.pas, `${(auj?.pas || 0).toLocaleString("fr-FR")} / ${C.pas.toLocaleString("fr-FR")}`)
      + jauge("Séances", nSeances, C.seances, `${nSeances} / ${C.seances}`)
      + jauge("Minutes intensives", memeSemaine ? S.intensif_semaine : 0, C.intensif, `${(memeSemaine && S.intensif_semaine) || 0} / ${C.intensif}`)
      + `</div>`;

    // Le ressenti noté dans le panneau, 14 derniers jours.
    const res = Object.fromEntries((S.ressenti || []).map((x) => [x[0], x]));
    const jours14 = Array.from({ length: 14 }, (_, k) => new Date(new Date(jour) - (13 - k) * 864e5).toISOString().slice(0, 10));
    const coul = (x) => (x == null ? "" : `background:${["#ff7a63", "#f3a35c", "#a9afa8", "#d5d9d2", "#ffc91f"][x - 1]}`);
    if (jours14.some((d) => res[d]?.slice(1, 4).some((x) => x != null))) h += `<div class="carte"><b>Ressenti</b> <span class="sous">14 jours, noté ici ou dans le panneau du PC</span><div class="ressenti">`
      + [["Énergie", 1], ["Humeur", 2], ["Peau", 3]].map(([nom, i]) => {
        const vals = jours14.map((d) => res[d]?.[i] ?? null), notes = vals.filter((x) => x != null);
        return `<span class="r-nom">${nom}</span><span class="points">${vals.map((x) => `<i style="${coul(x)}"></i>`).join("")}</span>
          <span class="r-moy">${notes.length ? virgule(notes.reduce((a, b) => a + b, 0) / notes.length) : "–"}</span>`;
      }).join("") + `</div></div>`;
    return h;
  });

  const rapport = carteRapport();
  if (rapport) h += section("rapport", `Rapport sport <small class="du">${quand(ctx.rapports[0].jour)}</small>`, rapport);

  // Le corps : la pesée (une par semaine) et les photos de suivi (toutes les 4 semaines). L'intertitre dit ce qui est dû,
  // pour le voir section repliée.
  { const pes = pesees().at(-1), dp = ctx.photo_derniere, du = [];
    if (!seanceDuJour().poids && (!pes || (new Date(jour) - new Date(pes[0])) / 864e5 > 7)) du.push("pesée");
    if (!dp || (new Date(jour) - new Date(dp)) / 864e5 >= 28) du.push("photos");
    h += section("corps", `Poids, taille et photos${du.length ? ` <small class="alerte du">${du.join(", ")} à faire</small>` : ""}`, () => cartePoids(seanceDuJour()) + carteTaille(seanceDuJour()) + cartePhotos()); }

  if (S.objectifs?.length) {
    const obj = S.objectifs.map((x) => ({ ...x, ok: etatGeste("objectifs", x.texte, x.fait) }));
    h += section("objectifs", `Objectifs <small class="du">${obj.filter((x) => x.ok).length}/${obj.length}</small>`, () => `<div class="carte">`
      + obj.map((x) => `<button class="case ${x.ok ? "faite" : ""}" data-objectif="${esc(x.texte)}"><i>${x.ok ? "✓" : ""}</i>
        <span><b>${esc(x.texte)}</b>${x.ok && x.le ? `<span class="sous">atteint le ${/^\d{4}-/.test(x.le) ? jj(x.le) : esc(x.le.slice(0, 5))}</span>` : ""}</span></button>`).join("") + `</div>`);
  }

  // Les tendances, sur la période choisie.
  h += section("courbes", "Courbes", () => {
    let h = "";
    const pt = (cle) => J.map((x) => [x.j, x[cle]]);
    const o = { jours: periode, relier: periode > 30 ? 4 : 2, caler: true };
    const v = dernier("vfc");
    const pes = pesees();
    h += courbe("Poids", pes, { relier: 60, jours: 365, ajuster: true, fmt: (v) => virgule(v), legende: "kg" });
    h += poidsSemaines(pes);
    h += courbesBalance();
    // Le choix de la période après le poids et la balance (toujours sur un an, pesées trop rares pour 30 jours) : il
    // n'agit que sur les courbes de la montre, placées dessous.
    h += `<div class="periode">${[30, 90].map((p) => `<button data-periode="${p}" class="${p === periode ? "choisi" : ""}">${p} jours</button>`).join("")}</div>`;
    h += courbe("Sommeil", pt("sommeil"), { ...o, refs: [C.sommeil], fmt: hm, couleur: "var(--plaque)", legende: "pointillés : ta cible" });
    h += courbe("VFC (nuit)", pt("vfc"), { ...o, bande: v?.vfc_bas ? [v.vfc_bas, v.vfc_haut] : null, couleur: "var(--plaque)", legende: "ms, bande claire : ton habituel" });
    h += courbe("FC au repos", pt("fc"), { ...o, couleur: "var(--plaque)", legende: "bpm" });
    h += courbe("Body Battery", pt("bb"), { ...o, bas: 0, haut: 100, couleur: "var(--plaque)", legende: "maximum du jour" });
    h += courbe("Stress", pt("stress"), { ...o, bas: 0, couleur: "var(--plaque)", legende: "moyenne du jour" });
    h += courbe("Pas", pt("pas"), { ...o, refs: [C.pas], bas: 0, fmt: (v) => (v >= 1000 ? `${virgule(v / 1000)}k` : String(Math.round(v))), couleur: "var(--plaque)" });
    h += courbe("Heure de coucher", pt("coucher"), { ...o, fmt: (v) => { const t = Math.round(v) + 1080; return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; },
      couleur: "var(--plaque)", legende: "plus c'est plat, plus c'est régulier" });
    return h;
  });
  h += `<p class="sous">Montre synchronisée jusqu'au ${S.montre ? jj(S.montre) : "–"}${ctx.genere ? ` · PC vu le ${jj(ctx.genere)} à ${ctx.genere.slice(11, 16)}` : ""}.
    Repères tirés d'une montre de sport, pas un avis médical.</p>`;
  return h;
}

// ───────────────────────────────────────── les gestes

// Un geste se fait en trois temps : noter (l'état de la séance et de la saisie), décider la suite (sans
// effet), puis les effets (vibration, enregistrement, repos). Scindés pour que le plan publié pour la
// montre rejoue exactement la même décision que la vue Exercice, sur une copie de l'état, sans rien
// lancer ni enregistrer.

// L'échauffement à faire de l'exercice, noté fait à l'heure t : { l } (la ligne notée), ou null s'il
// n'en reste aucun. Rien d'autre : ni vibration, ni enregistrement, ni repos.
function noterEchauffement(nom, t = new Date().toTimeString().slice(0, 8)) {
  const s = seanceDuJour();
  const { W, st } = lignesDe(nom), l = W.find((x) => !x.fait);
  if (!l) return null;
  let e = s.exos.find((x) => x.nom === nom);
  if (!e) { e = { nom, series: [] }; s.exos.push(e); }
  (e.ech ||= []).push({ c: l.c, r: l.r, t });
  st.ech = Math.max(0, st.ech - 1); delete st.echEdits[l.k];
  if (s.excuse) s.excuse = null;
  return { l };
}

// « + échauffement » : une ligne prévue de plus, tant qu'il reste une série à charge et que cette charge est connue. Sur un
// « ? » (première fois), l'échauffement, tiré de la charge de travail, était noté « pdc × 10 ».
const echauffementPossible = (nom) => { const { mode, L } = lignesDe(nom), l = L.find((x) => !x.fait); return mode === "charge" && !!l && l.c !== null; };
function plusEchauffement(nom) {
  if (!echauffementPossible(nom)) return false;
  lignesDe(nom).st.ech++;
  return true;
}

// Un échauffement fait (bouton de la carte, vue Exercice ou montre) : repos court, sans réserve.
function cocherEchauffement(nom) {
  const note = noterEchauffement(nom);
  if (!note) return;
  exoChoisi = null;
  pontFait = `${jour}|${nom}|e${note.l.k}`;
  // Un échauffement fait : un repos court (1 min), sans réserve à noter.
  navigator.vibrate?.(30);
  sauver();
  const suiv = lignesDe(nom).W.find((x) => !x.fait) || lignesDe(nom).L.find((x) => !x.fait);
  lancerRepos(nom, `${nom} · échauffement fait`, suiv ? `${chargeTxt(suiv.c)} × ${suiv.r}` : "", 60);
  minu.ech = true; garder();   // repos d'échauffement : la série du même exercice suit, pas le partenaire du superset
}

// La prochaine série de l'exercice, notée faite à l'heure t : { e, L, k0, n, mode, ci } (L et k0 tels
// qu'avant la série), ou null s'il n'en reste aucune. Le marquage du superset actif (e.ss, et celui du
// partenaire) en fait partie : il part ainsi au même enregistrement que la série.
function noterSerie(nom, t = new Date().toTimeString().slice(0, 8)) {
  const s = seanceDuJour();
  const { L, k0, n, st, ci } = lignesDe(nom), l = L.find((x) => x.k === k0);
  if (!l) return null;
  let e = s.exos.find((x) => x.nom === nom);
  if (!e) { e = { nom, series: [] }; s.exos.push(e); }
  if (e.series.length >= n) st.extra = Math.max(0, st.extra - 1);   // une série ajoutée en plus est faite
  const mode = mesureDe(nom);
  // Sans charge : c = 0 ; une tenue porte u = "s" (le PC l'écrit « 45 s » dans seances.md).
  e.series.push({ c: mode === "charge" ? l.c ?? 0 : 0, r: l.r, ...(mode === "duree" ? { u: "s" } : {}), t });
  delete st.edits[k0];
  // Dernière série faite : un échauffement encore prévu n'a plus d'objet (il n'avait plus aucun bouton pour être fait).
  if (st.ech && !resteSeries(nom)) { st.ech = 0; st.echEdits = {}; }
  if (s.excuse) s.excuse = null;   // finalement, séance : le jour n'est plus excusé
  choisie = null; ouvert = nom;
  if (ssActif(nom)) {
    const part = partenaireSuperset(nom), pExo = s.exos.find((x) => x.nom === part);
    e.ss = clefSuperset(nom, part); if (pExo) pExo.ss = e.ss;
  }
  return { e, L, k0, n, mode, ci };
}

// Superset actif : le partenaire de `nom`, s'il a une série de retard sur lui et n'est pas fini (il s'enchaîne sans
// repos), sinon null. Jugé sur la séance telle qu'elle est, la série de `nom` déjà notée.
function partenaireEnRetard(nom) {
  if (!ssActif(nom)) return null;
  const s = seanceDuJour(), part = partenaireSuperset(nom), n = (x) => s.exos.find((e) => e.nom === x)?.series?.length || 0;
  return !partenaireFini(part) && n(part) < n(nom) ? part : null;
}
// Le partenaire n'a plus rien à enchaîner : ses séries sont faites, ou il est arrêté pour aujourd'hui (menu ⋯). Arrêté, il
// était encore enchaîné : l'enchaînement tombait aussitôt, sans repos et sans demander la réserve (audit du 2026-12-10).
const partenaireFini = (part) => (doc?.exos?.find((x) => x.nom === part)?.series?.length || 0) >= lignesDe(part).n || !resteSeries(part);
// Ce qui suit la série que noterSerie vient de noter, sans aucun effet :
// - { quoi: "superset", part } : le partenaire est encore en retard, on l'enchaîne sans repos ;
// - { quoi: "fin", autre } : l'exercice est fini ; autre : un autre exercice affiché a encore des séries ;
// - { quoi: "repos", duree: 120, ss: true } : repos après la paire du superset ;
// - { quoi: "repos", duree } : le repos de l'exercice.
// « Couper le superset » coupe la paire activée pour la séance (machine occupée) : chacun se fait seul.
function suiteApres(nom, { e, L, k0, n }) {
  const s = seanceDuJour();
  const part = partenaireSuperset(nom), ssOn = ssActif(nom);
  const selfFini = e.series.length >= n && !L.some((x) => x.k > k0);
  const partFini = !!part && partenaireFini(part);
  if (partenaireEnRetard(nom)) return { quoi: "superset", part };
  if (selfFini && (!ssOn || partFini)) return { quoi: "fin", autre: exosAffiches(s).some((x) => x !== nom && resteSeries(x)) };
  if (ssOn && !partFini) return { quoi: "repos", duree: 120, ss: true };
  return { quoi: "repos", duree: reposDe(nom) };   // partenaire fini : l'exercice se finit seul, à son repos
}

// La série k de l'exercice se note avec une charge, et celle-ci n'est pas encore choisie (« ? », première fois).
// La garde de « Série faite », et celle d'un appui de la montre arrivé à 0 kg (appliquerAppui).
function chargeInconnue(nom, k) {
  const { mode, L } = lignesDe(nom);
  return mode === "charge" && L.find((x) => x.k === k)?.c === null;
}
// La prochaine série de l'exercice, faite : depuis la carte, la vue Exercice ou la montre.
function validerSerie(nom) {
  // Première fois, charge pas encore choisie (« ? ») : rien n'est noté, la charge d'abord (vide = poids du corps).
  if (chargeInconnue(nom, lignesDe(nom).k0)) {
    // Dans la vue Exercice, le « ? » ressort : un message cachait la consigne qui dit quelle charge choisir.
    // Après le réaffichage qui suit le geste : il effaçait l'effet du premier appui.
    if (grandVu) { navigator.vibrate?.(60); setTimeout(() => {
      const el = document.querySelector("#grand .g-val [data-champ=c]");
      if (el?.classList) { el.classList.remove("a-choisir"); void el.offsetWidth; el.classList.add("a-choisir"); }
    }, 0); } else toast("Choisis d'abord la charge (0 pour le poids du corps)");
    return;
  }
  // En superset, la série du premier exercice vient d'être faite « sans repos » : sa réserve n'a pas eu le temps
  // d'être notée. Elle est gardée (effortAvant) et redemandée au repos de la paire, à côté de celle-ci.
  const enAttente = minu?.mode === "superset" ? minu.effort : null;
  const note = noterSerie(nom);
  if (!note) return;
  // nc : pas encore dite (« Ta série N ») ; une réponse, une correction ou « Continuer » l'enlève. La montre et la bulle règlent les
  // répétitions avant de valider : leurs séries n'ont pas cette marque.
  Object.assign(note.e.series.at(-1), heureDeGo(), note.mode === "charge" ? { nc: 1 } : {});
  exoChoisi = null;
  pontFait = `${jour}|${nom}|${note.k0}`;
  const { e, L, k0, n, mode, ci } = note;
  navigator.vibrate?.(30);
  sauver();
  // Superset : si le partenaire est encore en retard, on enchaîne sans repos ; sinon repos de 120 s
  // après la paire.
  const suite = suiteApres(nom, note);
  if (suite.quoi === "superset") {
    enchainerSuperset(suite.part, nom);
  } else if (suite.quoi === "fin") {
    finExercice(nom);
  } else if (suite.ss) {
    lancerRepos(nom, "Superset · repos", `${nom} ↔ ${partenaireSuperset(nom)}`, suite.duree);
  } else {
    const suiv = L.find((x) => x.k === k0 + 1);
    lancerRepos(nom, `Série ${e.series.length + 1}/${Math.max(n, L.length)} ensuite · ${nom}`, suiv ? (mode === "charge" ? `${chargeTxt(suiv.c)} × ${suiv.r}` : serieTxt(nom, suiv.c, suiv.r)) : "");
  }
  // La réserve se note pendant le repos, pour les séries avec charge seulement : une tenue ou un
  // exercice de posture n'ont pas d'« échec » à approcher.
  // `vise` : les répétitions de la cible, pour que la question dise « 4 sur 6 » quand la série est ratée.
  if (mode === "charge") { minu.effort = { nom, i: e.series.length - 1, vise: ci?.rs?.[e.series.length - 1] ?? ci?.r ?? schemaDe(nom).reps }; garder(); }
  if (enAttente && enAttente.nom !== nom && serieDEffort(enAttente)?.e == null) { minu.effortAvant = enAttente; garder(); }
}
// La série visée par une question de réserve ({ nom, i }), ou null.
const serieDEffort = (ef) => (ef ? doc?.exos?.find((x) => x.nom === ef.nom)?.series?.[ef.i] ?? null : null);

// Changer le type de la séance. Quand des séries (ou des échauffements) sont déjà notées, le changement les sépare
// de leur séance : il faut toucher deux fois le même type, à moins de 3 s d'écart. Rend true si le type a changé.
function changerType(t, maintenant = Date.now()) {
  const s = seanceDuJour();
  if (t === s.type) { typeTouche = null; typeAuto = false; sauver(); return true; }   // déjà le sien : rien à vider
  // « posture » ou « autre » après des séries d'une même séance : sauver() remettrait aussitôt push, pull ou legs (typeReel,
  // pour la rotation), les réglages du jour vidés pour rien. Dit, et rien ne change.
  const reel = typeReel({ ...s, type: t });
  if (reel !== t) { typeTouche = null; toast(`La séance reste ${majuscule(reel)} : « Ajouter un exercice », en bas de la liste`, false); return false; }
  if (s.exos.some((e) => e.series?.length || e.ech?.length)) {
    if (!(typeTouche?.t === t && maintenant - typeTouche.quand <= 3000)) {
      typeTouche = { t, quand: maintenant };
      toast(`Toucher encore pour passer en ${t.charAt(0).toUpperCase() + t.slice(1)}`, false);
      return false;
    }
  }
  typeTouche = null; typeAuto = false;
  s.type = t; ouvert = null; choisie = null; saisie = {}; sauver();
  recalerCourt();
  return true;
}

let sansClic = 0;   // après un glissement sur une série, le clic qui suit ne la sélectionne pas
document.addEventListener("click", (ev) => {
  if (ev.target.closest("[data-cle-coller]")) { collerCle($("#cle-collee").value); return; }
  if (Date.now() - sansClic < 450) return;
  if (ev.target.closest("#tony")) { clicTony(ev.target.closest("button")); return; }
  if (ev.target.closest("input, textarea, select")) return;   // un champ garde la main (et le clavier)
  const cal = ev.target.closest("[data-cal]");
  if (cal) { ouvrirJour(cal.dataset.cal); return; }
  const t = ev.target.closest("button, [data-ligne]");
  if (!t) {
    // Un toucher dans la carte, hors de ses boutons : la vue Exercice sur cet exercice.
    const nm = ev.target.closest("[data-aller]")?.dataset.aller;
    if (nm && ouvrirCarte(nm)) { choisie = null; dessiner(); }
    return;
  }
  // Un bouton de la page touché pendant qu'un de ses champs a le clavier : le champ est quitté, pour que la page
  // (qui ne se réécrit pas sous un champ en cours, dessinerPage) montre l'effet du bouton.
  { const a = document.activeElement; if ((a?.tagName === "INPUT" || a?.tagName === "TEXTAREA") && $("#app").contains(a) === true) a.blur(); }
  const carte = t.closest("[data-exo]");
  const nom = carte?.dataset.exo;
  const s = seanceDuJour();
  if (t.closest("#feuille") && (!t.matches("button") || clicFeuille(t, nom))) return;   // sinon le geste est celui des cartes
  if (t.dataset.fiche) {
    ouvrirFiche(t.dataset.fiche); return;
  } else if (t.dataset.soin) {
    ouvrirSoin(t.dataset.soin); return;
  } else if (t.hasAttribute("data-conseil")) {
    conseilOuvert = !conseilOuvert;
  } else if (t.dataset.onglet) {
    allerOnglet(t.dataset.onglet);
  } else if (t.dataset.ressenti) {
    const k = t.dataset.ressenti, n = Number(t.dataset.n);
    geste("journal", k, journalDuJour()[k] === n ? null : n);   // retoucher la même note l'efface, comme au panneau
  } else if (t.hasAttribute("data-repas-photo")) {
    // Le repas se photographie sur le moment : l'appareil photo s'ouvre directement.
    genrePhoto = `repas-${nouvelId()}`; $("#fichier-photo").setAttribute("capture", "environment"); $("#fichier-photo").click(); return;
  } else if (t.hasAttribute("data-repas-texte")) {
    // Repas sans photo : sa description seule, que le PC fait estimer comme une photo (texte: true).
    const note = repasNote.trim();
    if (!note) { toast("Décris d'abord le repas dans le champ : « shaker whey, 2 œufs »"); return; }
    (s.repas ||= []).push({ id: nouvelId(), t: new Date().toTimeString().slice(0, 5), note, texte: true });
    repasNote = ""; sauver();
  } else if (t.dataset.repasRetirer) {
    const s2 = seanceDuJour(), id = t.dataset.repasRetirer;
    s2.repas ||= [];
    const r = s2.repas.find((x) => x.id === id);
    if (r) r.retire = true; else s2.repas.push({ id, retire: true });
    repasOuvert = null; sauver();
    annulation = { fn: () => { const x = seanceDuJour().repas?.find((y) => y.id === id); if (x) x.retire = false; } };
    toast("Repas retiré", true);
  } else if (t.dataset.repas) {
    repasOuvert = repasOuvert === t.dataset.repas ? null : t.dataset.repas;
  } else if (t.hasAttribute("data-rapport-ouvrir")) {
    rapportOuvert = !rapportOuvert;
  } else if (t.dataset.rapport != null) {
    rapportChoisi = Number(t.dataset.rapport); rapportOuvert = false;
  } else if (t.dataset.routine) {
    geste("journal", `Fait:${t.dataset.routine}`, !journalDuJour().Fait[t.dataset.routine]);
  } else if (t.dataset.objectif) {
    const x = ctx?.sante?.objectifs?.find((o) => o.texte === t.dataset.objectif);
    if (x) geste("objectifs", x.texte, !etatGeste("objectifs", x.texte, x.fait));
  } else if (t.dataset.corps) {
    modeCorps = t.dataset.corps; ecrire("carnet:corps", modeCorps);
  } else if (t.dataset.periode) {
    periode = Number(t.dataset.periode); ecrire("carnet:periode", periode);
  } else if (t.dataset.replie) {
    basculerReplie(t.dataset.replie);
  } else if (t.hasAttribute("data-taille-ok")) {
    noterTaille();
  } else if (t.hasAttribute("data-poids-ok")) {
    noterPoids();
  } else if (t.dataset.photo) {
    // Photo de suivi : sans « capture », le téléphone propose l'appareil photo ou la galerie (une posture de profil
    // se prend au retardateur, puis se choisit ici).
    genrePhoto = t.dataset.photo; $("#fichier-photo").removeAttribute("capture"); $("#fichier-photo").click(); return;
  } else if (t.dataset.trophee) {
    toast(t.dataset.trophee); return;   // la règle du trophée, sans redessiner
  } else if (t.dataset.exoGraphe != null) {
    // Progrès : un exercice de la liste ouvre ses courbes, le même les referme.
    exoGraphe = exoGraphe === t.dataset.exoGraphe ? "" : t.dataset.exoGraphe; ecrire("carnet:exo-graphe", exoGraphe);
  } else if (t.dataset.type) {
    if (!changerType(t.dataset.type)) return;
  } else if (t.dataset.mesure) {
    ecrire(`carnet:mesure:${nom}`, t.dataset.mesure); delete saisie[nom];
  } else if (t.dataset.pm) {
    // Les − / + d'une ligne : la charge au pas de l'exercice, les répétitions une par une.
    const row = t.closest(".ls"), k = Number(row.dataset.ligne), ech = !!row.dataset.ech;
    const { L, W, pas } = lignesDe(nom), l = (ech ? W : L).find((x) => x.k === k);
    if (!l) return;
    const d = Number(t.dataset.d);
    if (t.dataset.pm === "c") regler(nom, k, ech, "c", Math.max(0, (l.c || 0) + d * pas));
    else regler(nom, k, ech, "r", l.r + d * (mesureSerie(nom, l) === "duree" ? 5 : 1));
    navigator.vibrate?.(8);
  } else if (t.hasAttribute("data-cocher-ech")) {
    cocherEchauffement(nom);
  } else if (t.hasAttribute("data-plus-ech")) {
    plusEchauffement(nom);
  } else if (t.hasAttribute("data-remplacer")) {
    ouvrirAjout(nom); return;
  } else if (t.hasAttribute("data-hp")) {
    let e = s.exos.find((x) => x.nom === nom);
    if (!e) { e = { nom, series: [] }; s.exos.push(e); }
    if (e.hp) delete e.hp; else e.hp = true;
    sauver();
  } else if (t.hasAttribute("data-court")) {
    basculerCourt();
  } else if (t.hasAttribute("data-masquer-finis")) {
    basculerFinis();
  } else if (t.dataset.bulle) {
    reglerBulle(t.dataset.bulle === "oui" ? { active: true, demander: true } : { active: false });
  } else if (t.hasAttribute("data-fin-seance")) {
    finAConfirmer = true;   // la question remplace le bouton, plus haute que lui : amenée à l'écran
    setTimeout(() => { if (finAConfirmer) document.querySelector(".fin-seance")?.scrollIntoView?.({ block: "center" }); }, 0);
  } else if (t.hasAttribute("data-fin-non")) {
    finAConfirmer = false;
  } else if (t.hasAttribute("data-fin-oui")) {
    finAConfirmer = false; terminerSeance(); setTimeout(ouvrirBilan, 0);
  } else if (t.hasAttribute("data-voir-bilan")) {
    ouvrirBilan(); return;
  } else if (t.hasAttribute("data-reprendre")) {
    reprendreSeance();
  } else if (t.hasAttribute("data-hp-seance")) {
    if (s.hp) delete s.hp; else s.hp = true;
    sauver();
  } else if (t.dataset.excuse) {
    s.excuse = s.excuse?.tag === t.dataset.excuse ? null : { tag: t.dataset.excuse, texte: s.excuse?.texte || "" };
    sauver();
  } else if (t.hasAttribute("data-valider") || t.hasAttribute("data-cocher")) {
    validerSerie(nom);
  } else if (t.dataset.aller) {
    // « Commencer / Continuer la séance » : le gros bouton de la Liste.
    if (!ouvrirCarte(t.dataset.aller)) return;
    choisie = null;
  } else if (t.dataset.ligne != null) {
    // Une puce de la Liste est un coin de sa carte : elle ouvre la vue Exercice.
    const nm = t.closest("[data-aller]")?.dataset.aller;
    if (!nm || !ouvrirCarte(nm)) return;
    choisie = null;
  } else if (t.hasAttribute("data-plus-serie")) {
    if (!plusDeFini(nom)) lignesDe(nom).st.extra++;
  } else if (t.id === "ajouter") {
    ouvrirAjout(); return;
  } else return;
  dessiner();
  animerGeste(t);
});

// Un champ de charge ou de répétitions touché est sélectionné en entier : taper 40 remplace 32,5 (cela donnait 3240,5). Au
// « click » du toucher qui donne le doigt au champ, après que le navigateur a posé son curseur.
let champNeuf = null;
document.addEventListener("focusin", (ev) => { champNeuf = ev.target.dataset?.champ ? ev.target : null; if (champNeuf) ev.target.select?.(); });
document.addEventListener("click", (ev) => { if (champNeuf && ev.target === champNeuf) { champNeuf.select?.(); champNeuf = null; } });
document.addEventListener("change", (ev) => { if (ev.target.dataset.champ) champTape(ev.target); });
// La charge ou les répétitions tapées (vue Exercice, feuille d'une série), validées par « OK » du clavier ou en quittant le
// champ. Le champ est quitté (le clavier se ferme) ; le redessin attend la fin du geste en cours : le − / + ou « Série
// faite » touché pour quitter le champ reçoit son clic avant que l'écran soit réécrit.
function champTape(el) {
  const row = el.closest(".ls"), nom = row.dataset.nom, champ = el.dataset.champ;
  const brut = el.value.trim().replace(",", ".").toLowerCase();
  const v = champ === "c" && (brut === "" || brut === "pdc") ? 0 : parseFloat(brut);
  const max = champ === "c" ? 500 : mesureDe(nom) === "duree" ? 900 : 100;
  // Illisible ou hors bornes : la valeur d'avant revient. Une valeur illisible restait affichée, et l'ancienne était notée.
  if (!Number.isFinite(v) || v < (champ === "c" ? 0 : 1) || v > max) { el.value = el.defaultValue; toast(champ === "c" ? "Charge refusée : entre 0 et 500 kg" : `Refusé : entre 1 et ${max}`); }
  else regler(nom, Number(row.dataset.ligne), !!row.dataset.ech, champ, v);
  el.blur();
  setTimeout(dessiner, 0);
}

// Régler une ligne : une série faite est corrigée en place, une prévue est notée dans les réglages
// (les lignes prévues qui suivent prennent sa charge).
// Une charge (au quart de kilo, 0 à 500) ou des répétitions (ou secondes) réglées, ramenées dans leurs bornes.
const valeurReglee = (nom, champ, v) => (champ === "c" ? Math.max(0, Math.min(500, Math.round(v * 4) / 4))
  : Math.max(1, Math.min(mesureDe(nom) === "duree" ? 900 : 100, Math.round(v))));
function regler(nom, k, ech, champ, v) {
  const { e, L, W, st } = lignesDe(nom), l = (ech ? W : L).find((x) => x.k === k);
  if (!l) return;
  const nv = { c: l.c, r: l.r };
  nv[champ === "c" ? "c" : "r"] = valeurReglee(nom, champ, v);
  if (l.fait) { const x = (ech ? e.ech : e.series)[k]; Object.assign(x, nv); delete x.nc; sauver(); }
  else (ech ? st.echEdits : st.edits)[k] = nv;
}

// ───────────────────────────────────────── photos de suivi

// Redimensionnées sur le téléphone (1280 px, JPEG) : une photo de 4 Mo en fait ~200 ko. Gardées
// ici jusqu'à l'envoi ; la base n'est qu'un transit, le PC les range puis les efface.
let genrePhoto = "autre";
$("#fichier-photo").addEventListener("change", async (ev) => {
  const fichier = ev.target.files?.[0];
  ev.target.value = "";
  if (!fichier) return;
  try {
    const img = await createImageBitmap(fichier);
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    img.close?.();   // ~48 Mo par photo de 12 Mpx, sans attendre le ramasse-miettes
    const donnees = cv.toDataURL("image/jpeg", 0.82);
    await photoAjouter({ jour, genre: genrePhoto, donnees });   // lève si la photo n'a pas pu être gardée
    if (genrePhoto.startsWith("repas-")) {
      // Le repas existe tout de suite au téléphone (« analyse au prochain passage du PC »), avec sa note.
      const s2 = seanceDuJour();
      (s2.repas ||= []).push({ id: genrePhoto.slice(6), t: new Date().toTimeString().slice(0, 5), note: repasNote.trim() });
      repasNote = "";
      sauver();
    }
    etat("attente", "photo à envoyer");
    dessiner();
    envoyerPhotos();
  } catch (e) {
    etat("erreur", `photo : ${e.message}`);
  }
});

// La file des photos à envoyer. Dans IndexedDB (comme la musique) : dans le localStorage, quelques photos prises
// hors ligne (~250 ko chacune) le remplissaient, et les séries ne s'y écrivaient plus. Sans IndexedDB : l'ancienne
// file du localStorage. nPhotos : le nombre en attente, tenu à jour pour l'affichage.
const PHOTOS_IDB = typeof indexedDB !== "undefined";
let nPhotos = lire("carnet:photos", []).length, pdb = null;
function photosReq(mode, action) {
  const ouvrir = pdb ? Promise.resolve(pdb) : new Promise((ok, ko) => {
    const r = indexedDB.open("carnet-photos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("file", { keyPath: "id", autoIncrement: true });
    r.onsuccess = () => ok((pdb = r.result)); r.onerror = () => ko(r.error);
  });
  // Résolue à la fin de la transaction, pas au succès de la requête : un refus à la validation (quota) doit lever,
  // sinon la photo était comptée sans être gardée.
  return ouvrir.then((db) => new Promise((ok, ko) => {
    db.onclose = () => { pdb = null; };
    const tx = db.transaction("file", mode), req = action(tx.objectStore("file"));
    tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => ko(tx.error || req.error);
  }));
}
async function photoAjouter(p) {
  if (PHOTOS_IDB) { await photosReq("readwrite", (st) => st.add(p)); nPhotos++; return; }
  const file = [...lire("carnet:photos", []), p];
  if (!ecrire("carnet:photos", file)) throw new Error("mémoire du navigateur pleine");
  nPhotos = file.length;
}
async function photoPremiere() {
  if (PHOTOS_IDB) return (await photosReq("readonly", (st) => st.getAll(null, 1)))[0] ?? null;
  return lire("carnet:photos", [])[0] ?? null;
}
async function photoRetirer(p) {
  if (PHOTOS_IDB) await photosReq("readwrite", (st) => st.delete(p.id));
  else ecrire("carnet:photos", lire("carnet:photos", []).slice(1));
  nPhotos = Math.max(0, nPhotos - 1);
}
// Au démarrage : les photos restées dans l'ancienne file passent dans la nouvelle, puis le compte.
async function reprendrePhotos() {
  if (!PHOTOS_IDB) return;
  try {
    // Une par une, l'ancienne file raccourcie à mesure : interrompue, la reprise ne double aucune photo.
    for (let vieilles = lire("carnet:photos", []); vieilles.length; vieilles = vieilles.slice(1)) {
      await photosReq("readwrite", (st) => st.add(vieilles[0]));
      if (vieilles.length > 1) ecrire("carnet:photos", vieilles.slice(1)); else localStorage.removeItem("carnet:photos");
    }
    nPhotos = await photosReq("readonly", (st) => st.count());
    if (nPhotos) { dessiner(true); envoyerPhotos(); }
  } catch (e) { console.warn("file des photos illisible", e?.message); }
}

let envoiPhotos = false;
async function envoyerPhotos() {
  if (envoiPhotos || !cle) return;
  envoiPhotos = true;
  try {
    for (let p; (p = await photoPremiere());) {
      try {
        await api("carnet_photo_deposer", { p_jour: p.jour, p_genre: p.genre, p_donnees: p.donnees }, 60000);
      } catch (e) {
        etat("attente", "photo gardée ici, envoi plus tard");
        return;
      }
      await photoRetirer(p);
    }
  } catch (e) { console.warn("envoi des photos", e?.message); }
  finally { envoiPhotos = false; }
  dessiner(true);
}

document.addEventListener("focusout", (ev) => {
  // 300 ms : le bouton touché pour quitter le champ reçoit son clic (et redessine lui-même) avant.
  if (pageEnAttente) { clearTimeout(pageTard); pageTard = setTimeout(() => { if (pageEnAttente) dessiner(true); }, 300); }
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && ev.target?.id === "taille") { ev.target.blur(); noterTaille(); dessiner(); }
  if (ev.key === "Enter" && ev.target?.id === "poids") { ev.target.blur(); noterPoids(); dessiner(); }
});
document.addEventListener("input", (ev) => {
  if (ev.target.id === "poids") poidsTape = ev.target.value;
  if (ev.target.id === "taille") tailleTapee = ev.target.value;
  if (ev.target.id === "note-bilan") { seanceDuJour().note = ev.target.value; sauver(); }
  if (ev.target.id === "repas-note") repasNote = ev.target.value;
  if (ev.target.id === "note-jour") geste("journal", "Note", ev.target.value);
  if (ev.target.id === "excuse-texte" && seanceDuJour().excuse) { seanceDuJour().excuse.texte = ev.target.value; sauver(); }

});

// ───── Les vidéos de démonstration (fiches.js, DEMOS) : dans la base fermée, pas dans le dépôt public. Lues une fois
// avec la clé, gardées dans le cache « carnet-videos » (que le service worker ne vide jamais), servies en blob: pour
// marcher sans réseau. Celles du programme sont préchargées après chaque lecture du serveur.
const CACHE_VIDEOS = "carnet-videos", urlsVideos = {}, videosAbsentes = new Set();
const cleVideo = (id) => `videos/${id}.mp4`;
async function videoEnCache(id) {
  try { const r = await (await caches.open(CACHE_VIDEOS)).match(cleVideo(id)); return r ? await r.blob() : null; } catch { return null; }
}
async function videoDe(id, reseau = true) {
  if (urlsVideos[id]) return urlsVideos[id];
  let blob = await videoEnCache(id);
  if (!blob && reseau && cle && !videosAbsentes.has(id)) {
    // Un échec du réseau ne dit rien de la vidéo : on réessaiera. Seule une réponse vide la marque absente.
    let b64;
    try { b64 = await api("carnet_video", { p_id: id }, 30000); } catch { return null; }
    if (!b64) { videosAbsentes.add(id); return null; }
    const bin = atob(b64), oct = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) oct[i] = bin.charCodeAt(i);
    blob = new Blob([oct], { type: "video/mp4" });
    try { await (await caches.open(CACHE_VIDEOS)).put(cleVideo(id), new Response(blob, { headers: { "Content-Type": "video/mp4" } })); } catch {}
  }
  if (!blob) return null;
  return (urlsVideos[id] = URL.createObjectURL(blob));
}
// Les vidéos des exercices du programme, une à une, une fois par ouverture de l'appli : prêtes à la salle.
let videosPrechargees = false;
async function prechargerVideos() {
  if (videosPrechargees || !cle || typeof caches === "undefined") return;
  videosPrechargees = true;
  const noms = [...new Set(Object.values(ctx?.programme || {}).flat())];
  await precharger3d(noms);
  // La vidéo ne sert plus que de secours : préchargée seulement pour un exercice sans modèle 3D.
  const ids = [...new Set(noms.filter((n) => !MODELES[n] || !peut3d()).map((n) => DEMOS[n]).filter(Boolean))];
  for (const id of ids) if (!(await videoEnCache(id))) { if (!(await videoDe(id)) && !videosAbsentes.has(id)) { videosPrechargees = false; break; }   // réseau perdu : reprise à la prochaine lecture
  }
}
// La fiche ouverte : sa vidéo à la place des photos, dès qu'elle est là ; sinon les photos restent.
async function montrerDemo(nom) {
  const id = DEMOS[nom];
  if (!id || typeof caches === "undefined") return;
  const url = await videoDe(id);
  const fc = $("#fiche-contenu");
  if (!url || fc?.dataset.nom !== nom || fc.querySelector(".f-demo")) return;
  const place = fc.querySelector(".f-images, .f-pictos");
  const v = document.createElement("video");
  Object.assign(v, { className: "f-demo", src: url, muted: true, loop: true, autoplay: true, playsInline: true });
  v.setAttribute("aria-label", `Démonstration : ${nom}`);
  if (place) place.replaceWith(v); else fc.prepend(v);
  v.play?.()?.catch?.(() => {});
}

// ───── Le modèle 3D de la fiche (modeles.js, trois/) : le geste animé, qu'on tourne au doigt, les muscles colorés, les
// erreurs fréquentes montrées sur le corps. Il remplace photos et vidéo dès qu'il est prêt ; sans WebGL ou sans réseau la
// première fois, la vidéo puis les photos restent. Le lecteur (three.js) ne se charge qu'à la première fiche ouverte.
let lecteur3d = null, demande3d = 0;
const peut3d = () => typeof WebGL2RenderingContext !== "undefined" && typeof DecompressionStream !== "undefined";
function arreter3d() {
  demande3d++;
  const l = lecteur3d;
  lecteur3d = null;
  if (!l) return;
  l.dispose();
  l.renderer?.forceContextLoss?.();   // rendre tout de suite la carte graphique : les contextes WebGL sont comptés
}
function html3d(nom, m) {
  const note = NOTES_3D[nom];
  return `<div class="f-scene"><canvas aria-label="Modèle 3D : ${esc(nom)}. Glisser pour tourner."></canvas>
      <div class="f-lecture"><button data-3d-vitesse aria-pressed="false">Ralenti</button><button data-3d-pause>Pause</button></div></div>
    <div class="f-puces" role="group" aria-label="Muscles">${m.muscles.map(([x, part], i) => `<button data-3d-muscle="${i + 1}" aria-pressed="false"><i style="opacity:${Math.max(.3, part)}"></i>${esc(MUSCLES_3D[x] || x)}</button>`).join("")}</div>
    <div class="f-titre">Voir une erreur</div>
    <div class="f-puces" role="group" aria-label="Erreurs fréquentes">${m.erreurs.map(([, , x], i) => `<button data-3d-erreur="${i}" aria-pressed="false">${esc(ERREURS_3D[x] || x)}</button>`).join("")}</div>
    <div class="f-onglets f-compare" hidden><button data-3d-faux="1" class="choisi">L'erreur</button><button data-3d-faux="0">Le bon geste</button></div>
    ${note ? `<div class="sous">${esc(note)}</div>` : ""}`;
}
async function montrer3d(nom) {
  const id = MODELES[nom];
  if (!id || !peut3d()) return false;
  const moi = demande3d;
  let l = null;
  try {
    const [{ CATALOGUE }, { ExercisePlayer }] = await Promise.all([import("./trois/catalogue.js"), import("./trois/lecteur.js")]);
    const m = CATALOGUE[id], bloc = document.createElement("div");
    if (moi !== demande3d) return true;   // la fiche a été fermée ou changée entre-temps
    bloc.className = "f-3d";
    bloc.innerHTML = html3d(nom, m);
    const toile = bloc.querySelector("canvas");
    l = new ExercisePlayer(toile, { data: "trois/data", accent: "#ff5a40" });
    toile.style.touchAction = "pan-y";   // glisser à l'horizontale tourne le corps, à la verticale fait défiler la fiche
    await l.load(id, "male", m.muscles.map((x) => x[1]));
    if (moi !== demande3d) { l.dispose(); l.renderer?.forceContextLoss?.(); return true; }
    const fc = $("#fiche-contenu"), place = fc.querySelector(".f-images, .f-pictos, .f-demo");
    if (place) place.replaceWith(bloc); else fc.prepend(bloc);
    fc.prepend(...fc.querySelectorAll("h2, .f-en"));   // le nom au-dessus : le modèle et ses boutons le repousseraient hors de l'écran
    lecteur3d = l;
    bloc.addEventListener("click", (ev) => clic3d(ev, bloc, m));
    return true;
  } catch (err) {
    console.warn("modèle 3D indisponible", err);
    try { l?.dispose(); l?.renderer?.forceContextLoss?.(); } catch {}
    return moi !== demande3d;
  }
}
function clic3d(ev, bloc, m) {
  const b = ev.target.closest("button"), l = lecteur3d;
  if (!b || !l) return;
  const d = b.dataset, enfonce = b.getAttribute("aria-pressed") === "true";
  const presser = (sel, x) => bloc.querySelectorAll(sel).forEach((y) => y.setAttribute("aria-pressed", String(y === x)));
  const comparer = (faux) => bloc.querySelectorAll("[data-3d-faux]").forEach((y) => y.classList.toggle("choisi", y.dataset["3dFaux"] === (faux ? "1" : "0")));
  const erreur = (i) => { const [e, region] = m.erreurs[i]; return { id: e, region }; };
  if ("3dPause" in d) {
    if (l.playing) l.pause(); else l.play();
    b.textContent = l.playing ? "Pause" : "Lecture";
  } else if ("3dVitesse" in d) {
    l.speed = enfonce ? 1 : 0.4;
    b.setAttribute("aria-pressed", String(!enfonce));
  } else if (d["3dMuscle"]) {   // un muscle seul ; le retoucher les remontre tous
    presser("[data-3d-erreur]", null);
    bloc.querySelector(".f-compare").hidden = true;
    l.compare(null);
    presser("[data-3d-muscle]", enfonce ? null : b);
    l.select(enfonce ? 0 : Number(d["3dMuscle"]));
  } else if (d["3dErreur"]) {
    presser("[data-3d-muscle]", null);
    l.select(0);
    presser("[data-3d-erreur]", enfonce ? null : b);
    bloc.querySelector(".f-compare").hidden = enfonce;
    comparer(true);
    l.compare(enfonce ? null : erreur(Number(d["3dErreur"])));
  } else if (d["3dFaux"]) {
    const choisie = bloc.querySelector('[data-3d-erreur][aria-pressed="true"]');
    if (!choisie) return;
    comparer(d["3dFaux"] === "1");
    l.compare(erreur(Number(choisie.dataset["3dErreur"])), d["3dFaux"] === "1");
  }
}
// Les modèles du programme, un fichier à la fois, par le service worker qui les garde : prêts à la salle.
async function precharger3d(noms) {
  if (!peut3d() || !navigator.serviceWorker?.controller || navigator.connection?.saveData) return;
  try {
    const { CATALOGUE } = await import("./trois/catalogue.js");
    const ids = [...new Set(noms.map((n) => MODELES[n]).filter(Boolean))];
    const f = new Set(ids.length ? ["trois/lecteur.js", "trois/data/skins/male.jpg"] : []);
    for (const id of ids) for (const x of CATALOGUE[id].fichiers) f.add(`trois/data/${x}.gz`);
    for (const u of f) if (!(await caches.match(u))) await (await fetch(u)).arrayBuffer();
  } catch {}   // réseau coupé : la suite à la prochaine ouverture
}

// Fiche d'un exercice : la machine en photo (départ, arrivée), son nom anglais pour la reconnaître
// ou demander à la salle, les muscles, trois consignes, l'erreur à éviter, et le mémo de réglage.
// Les exercices de posture viennent de reels : `dosage` (séries, durée tenue) et `reels` (la vidéo
// d'origine, la meilleure démonstration du geste) ; `img` manque quand free-exercise-db n'a pas l'exercice.
function ouvrirFiche(nom) {
  arreter3d();
  const f = FICHES[nom], mm = memo(nom);
  // Les photos de free-exercise-db, ou à défaut les schémas dessinés (pictos.js) : un rappel d'un coup d'œil.
  const images = f.img ? `<div class="f-images">${[0, 1].map((i) => `<figure><img src="fiches/${f.img}-${i}.jpg" alt="" loading="lazy"><figcaption>${i ? "arrivée" : "départ"}</figcaption></figure>`).join("")}</div>` : pictosDe(nom);
  // Les démos des reels se lisent dans la fiche, par le lecteur intégré officiel d'Instagram (réseau
  // nécessaire) ; un onglet par démo, la première chargée d'office, le lien direct en secours.
  const ids = (f.reels || []).map((u) => [u, (u.match(/instagram\.com\/(?:p|reel)\/([\w-]+)/) || [])[1]]).filter((x) => x[1]);
  const reels = ids.length ? `<button class="gros secondaire f-voir" data-voir>▶ Voir la démo en vidéo</button><div class="f-video" hidden>
      ${ids.length > 1 ? `<div class="f-onglets">${ids.map((_, i) => `<button data-demo="${i}" class="${i ? "" : "choisi"}">Démo ${i + 1}</button>`).join("")}</div>` : ""}
      <div class="f-cadre"><iframe data-src="https://www.instagram.com/p/${ids[0][1]}/embed/" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="Démo de l'exercice"></iframe></div>
      <a class="f-reel" href="${esc(ids[0][0])}" target="_blank" rel="noopener">Ouvrir dans Instagram</a></div>` : "";
  $("#fiche-contenu").innerHTML = `${images}
    <h2>${esc(nom)}</h2><div class="f-en">${esc(f.en)}</div>
    <div class="sous">${esc(f.muscles)}</div>
    ${f.dosage ? `<div class="f-dosage">${esc(f.dosage)}</div>` : ""}
    ${mm ? `<div class="memo">Réglage : ${esc(mm)}</div>` : ""}
    <ol>${f.consignes.map((c) => `<li>${esc(c)}</li>`).join("")}</ol>
    ${f.astuces ? `<div class="f-titre">Astuces</div><ul class="f-astuces">${f.astuces.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}
    <div class="f-titre">À éviter</div><ul class="f-eviter">${[f.erreur, ...(f.eviter || [])].map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    ${reels}`;
  $("#fiche-contenu").dataset.demos = JSON.stringify(ids);
  $("#fiche-contenu").dataset.nom = nom;
  $("#fiche").showModal();
  $("#fiche").scrollTop = 0;   // une fiche s'ouvre toujours en haut, sur les images
  montrer3d(nom).then((ok) => { if (!ok) montrerDemo(nom); });
}
$("#fiche").addEventListener("close", arreter3d);
// Un jour du calendrier (Progrès) : sa séance, en lecture seule. Le détail vient des séances connues du téléphone
// (90 jours côté serveur) ; plus ancien, il ne reste que le type et le nombre de séries (calendrier du PC).
function ouvrirJour(iso) {
  $("#fiche-contenu").innerHTML = htmlJour(iso);
  $("#fiche-contenu").dataset.demos = "[]";
  $("#fiche-contenu").dataset.nom = "";
  if ($("#fiche").open !== true) $("#fiche").showModal();
  $("#fiche").scrollTop = 0;
}
// Des séries en toutes lettres : « 30 kg : 6 (2 en réserve), 6 (1), 6 (à fond) ».
function seriesEnClair(series) {
  const blocs = [];
  let dit = false;
  for (const x of series) {
    if (blocs.at(-1)?.c !== x.c) blocs.push({ c: x.c, l: [] });
    blocs.at(-1).l.push(`${x.r}${x.e == null ? "" : x.e === 0 ? " (à fond)" : ` (${x.e === 4 ? "4 ou plus" : x.e}${dit ? "" : " en réserve"})`}`);
    if (x.e > 0) dit = true;
  }
  return blocs.map((b) => `${b.c === 0 ? "poids du corps" : `${kg(b.c)} kg`} : ${b.l.join(", ")}`).join(" · ");
}
function htmlJour(iso) {
  const s = toutesSeances().find((x) => x.jour === iso), mj = muscuParJour()[iso], ex = excuses()[iso];
  const course = (ctx?.courses || []).find((c) => c[0] === iso);
  const exos = (s?.exos || []).filter((e) => e.series?.length);
  let h = `<h2>${JOURS[new Date(iso).getUTCDay()]} ${jj(iso)}/${iso.slice(0, 4)}</h2>`;
  if (ex) h += `<div class="f-dosage">Jour excusé : ${esc(ex[0])}${ex[1] ? ` · ${esc(ex[1])}` : ""}</div>`;
  if (exos.length) {
    const n = exos.reduce((a, e) => a + e.series.length, 0);
    h += `<div class="f-dosage">${esc(s.type)} · ${n} séries${s.hp ? " · pas comptée dans les progrès" : ""}</div><div class="bilan">`
      + exos.map((e) => `<div class="b-exo"><b>${esc(e.nom)}</b>${e.hp ? ` <span class="tag jaune">pas compté</span>` : ""}
          <div>${esc(e.series.some((x) => x.u === "s") ? e.series.map((x) => `${x.r} s`).join(", ") : seriesEnClair(e.series))}</div>
          ${e.ech?.length ? `<div class="sous">échauffement : ${esc(formatSeries(e.ech.map((x) => [x.c, x.r])))}</div>` : ""}
          ${e.note ? `<div class="remarque">Note : ${esc(e.note)}</div>` : ""}</div>`).join("") + `</div>`;
    if (s.note) h += `<div class="f-titre">Note de séance</div><div>${esc(s.note)}</div>`;
  } else if (mj) h += `<div class="f-dosage">${esc(mj.type)} · ${mj.series} séries</div><div class="sous">Le détail de cette séance n'est plus sur le téléphone, il est gardé sur le PC.</div>`;
  if (course) h += `<div class="f-titre">Course</div><div>${virgule(course[1])} km en ${Math.round(course[2])} min</div>`;
  if (!ex && !exos.length && !mj && !course) h += `<div class="sous">Rien de noté ce jour-là.</div>`;
  // Les cases du calendrier sont petites : le jour d'à côté s'atteint d'ici.
  const voisin = (n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10), apres = voisin(1);
  return h + `<div class="j-voisins"><button data-cal="${voisin(-1)}">‹ jour d'avant</button>${apres <= jour ? `<button data-cal="${apres}">jour d'après ›</button>` : ""}</div>`;
}
// Fiche de soin (le « i » d'une case de peau de la routine) : les étapes en détail, dans la même bulle.
// Tant que le gel nettoyant est à acheter (une ligne « à acheter » de la routine), l'étape 1 dit eau tiède.
function ouvrirSoin(cle) {
  const f = SOINS[cle];
  const sansGel = f.sansGel && (ctx?.sante?.routine || []).some((r) => r.cle.startsWith("achat:") && /nettoyant/i.test(r.detail));
  const etapes = f.etapes.map(([t, x], i) => [t, i === 0 && sansGel ? f.sansGel : x]);
  $("#fiche-contenu").innerHTML = `<h2>${esc(f.titre)}</h2><div class="f-dosage">${esc(f.duree)}</div>
    <ol class="f-etapes">${etapes.map(([t, x]) => `<li><b>${esc(t)}</b> ${esc(x)}</li>`).join("")}</ol>
    <div class="f-titre">Astuces</div><ul class="f-astuces">${f.astuces.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    <div class="f-titre">À éviter</div><ul class="f-eviter">${f.eviter.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`;
  $("#fiche-contenu").dataset.demos = "[]";
  $("#fiche").showModal();
  $("#fiche").scrollTop = 0;
}
$("#fiche").addEventListener("click", (ev) => {
  if (ev.target.closest("[data-voir]")) {
    // La vidéo ne se charge qu'à la demande : la fiche s'ouvre tout de suite, même sans réseau.
    const fr = $("#fiche-contenu iframe"); fr.src = fr.dataset.src;
    $("#fiche-contenu .f-video").hidden = false; ev.target.closest("[data-voir]").remove();
    return;
  }
  const d = ev.target.closest("[data-demo]");
  if (d) {
    const ids = JSON.parse($("#fiche-contenu").dataset.demos || "[]"), [u, id] = ids[Number(d.dataset.demo)] || [];
    if (!id) return;
    $("#fiche-contenu").querySelectorAll("[data-demo]").forEach((b) => b.classList.toggle("choisi", b === d));
    $("#fiche-contenu iframe").src = `https://www.instagram.com/p/${id}/embed/`;
    $("#fiche-contenu .f-reel").href = u;
    return;
  }
  if (ev.target.id === "fiche" || ev.target.id === "fermer-fiche") {
    // Fermer arrête la vidéo : l'iframe vidée ne continue pas à jouer en fond.
    const fr = $("#fiche-contenu iframe"); if (fr) fr.src = "about:blank";
    $("#fiche").close();
  }
});

// Ajouter un exercice hors programme : la liste du PC, ou un nom libre (le PC le signalera).
// Pour remplacer un exercice (machine prise, d'après openGym) : ceux du même muscle d'abord.
let remplace = null;
// La liste du dialogue : nom, alias (« pec fly » → Écarté machine) ou groupe, sans tenir compte des accents ; les alias
// servent à chercher mais ne s'affichent pas. Groupée par muscle ; en remplacement, le muscle de l'origine d'abord
// (sans elle), puis les autres dans l'ordre du PC.
function listeAjout(q, origine) {
  const plat = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const qp = plat((q || "").trim());
  const groupes = [];
  for (const x of ctx?.exercices || []) {
    if (x.nom === origine) continue;
    if (qp && !(plat(x.nom).includes(qp) || plat(x.alias).includes(qp) || plat(x.groupe).includes(qp))) continue;
    const g = x.groupe || "autres";
    let e = groupes.find((y) => y.groupe === g);
    if (!e) groupes.push(e = { groupe: g, noms: [] });
    e.noms.push(x.nom);
  }
  const g0 = origine ? groupeDe(origine) : null;
  const i = groupes.findIndex((y) => y.groupe === g0);
  if (i > 0) groupes.unshift(...groupes.splice(i, 1));
  return groupes;
}
function ouvrirAjout(origine = null) {
  const dlg = $("#ajout"), champ = $("#cherche");
  remplace = origine;
  $("#ajout-titre").textContent = origine ? `Remplacer ${origine}` : "Ajouter un exercice";
  const rendu = () => {
    const saisie = champ.value.trim(), liste = listeAjout(saisie, origine);
    $("#choix").innerHTML = liste.map((g) => `<div class="choix-groupe">${esc(g.groupe)}</div>`
      + g.noms.map((n) => `<button data-choix="${esc(n)}">${esc(n)}</button>`).join("")).join("")
      + (saisie && !liste.some((g) => g.noms.some((n) => n.toLowerCase() === saisie.toLowerCase()))
        ? `<button data-choix="${esc(saisie)}">+ « ${esc(saisie)} »</button>` : "");
  };
  champ.value = ""; rendu(); champ.oninput = rendu;
  dlg.showModal(); if (!origine) champ.focus();   // pour remplacer, la liste d'abord, sans clavier
}
$("#choix").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-choix]");
  if (!b) return;
  const origine = remplace;
  remplace = null;
  $("#ajout").close(); ajouterExercice(b.dataset.choix, origine); dessiner();
});
// L'exercice nom entre dans la séance, à la place d'origine s'il la remplace (machine prise), et s'ouvre.
function ajouterExercice(nom, origine = null) {
  const s = seanceDuJour();
  if (!s.exos.find((x) => x.nom === nom)) s.exos.push({ nom, series: [] });
  if (lignesDe(nom).st.stop) delete lignesDe(nom).st.stop;   // arrêté ou remplacé plus tôt, puis repris
  if (origine && origine !== nom) {
    if (minu?.mode === "superset" && minu.nom === origine) reposDuPremier();
    // Le remplaçant prend la place d'origine, y compris celle qu'elle tenait déjà d'un autre (A → B → C : C à la place de
    // A) ; un exercice remis (A → B → A) reprend la sienne. Avant le 2026-12-10, l'un et l'autre s'ajoutaient en bas.
    const r = { ...(s.remplace || {}), [origine]: nom };
    for (const k of Object.keys(r)) if (r[k] === origine) r[k] = nom;
    delete r[nom];
    s.remplace = r;
    // Le remplacé quitte la séance s'il n'a encore rien de fait ; entamé, il garde ses séries faites, et les autres tombent.
    const o = s.exos.find((x) => x.nom === origine);
    if (o?.series?.length || o?.ech?.length) arreterExercice(origine);
    else s.exos = s.exos.filter((x) => x !== o);
  }
  if (s.fin && resteSeries(nom)) reprendreSeance();   // un exercice de plus après « Fin de séance » : elle reprend
  sauver();
  return ouvrirCarte(nom);
}
$("#ajout").addEventListener("click", (ev) => { 
  const dlg = $("#ajout");
  // La marge de la liste appartient à la fenêtre : seuls le fond et la poignée (en haut) la ferment.
  if (ev.target.id === "fermer-ajout" || (ev.target === dlg && ev.clientY < dlg.getBoundingClientRect().top + 24)) dlg.close();
});

// ───────────────────────────────────────── glisser une série

// Vers la gauche : retirée (Annuler pendant 5 s). Vers la droite : recopiée (même charge, mêmes
// répétitions), pour la série identique qu'on vient de refaire.
let glisse = null, annulation = null;
document.addEventListener("touchstart", (ev) => {
  // Dans les cartes seulement : la vue Exercice porte elle-même la classe « serie » (son état). Les puces
  // d'échauffement (data-ligne="0", sans rang de série) ne se glissent pas.
  const el = ev.target.closest("#app .serie:not(.ech)");
  glisse = el ? { el, x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null;
}, { passive: true });
document.addEventListener("touchmove", (ev) => {
  if (!glisse) return;
  const dx = ev.touches[0].clientX - glisse.x;
  if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(ev.touches[0].clientY - glisse.y)) {
    glisse.el.style.transform = `translateX(${dx}px)`;
    glisse.el.style.background = dx < -60 ? "var(--rouge)" : dx > 60 ? "var(--vert)" : "";
  }
}, { passive: true });
document.addEventListener("touchend", (ev) => {
  if (!glisse) return;
  const { el, x, y } = glisse;
  glisse = null;
  const dx = ev.changedTouches[0].clientX - x, dy = ev.changedTouches[0].clientY - y;
  el.style.transform = ""; el.style.background = "";
  if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx)) return;
  sansClic = Date.now();
  const nom = el.dataset.nom, i = Number(el.dataset.ligne), e = seanceDuJour().exos.find((z) => z.nom === nom);
  if (!e?.series?.[i]) return;
  if (dx < 0) retirerSerie(nom, i);
  else {
    // Sans la marque de l'appui de la montre (m) : la copie est une série du téléphone, et deux lignes au même
    // appui empêchaient ensuite « Annuler la série » à la montre.
    const { m, go, nc, ...copie } = e.series[i];   // ni l'heure de son « Go » : la copie n'a pas été chronométrée
    e.series.splice(i + 1, 0, { ...copie, t: new Date().toTimeString().slice(0, 8) });
    decaler(nom, i, 1);
    // Les questions sur les séries d'après suivent leur série, comme quand une série est retirée (recalerEfforts).
    let recale = false;
    for (const cle of ["effort", "effortAvant"]) if (minu?.[cle]?.nom === nom && minu[cle].i > i) { minu[cle].i++; recale = true; }
    if (recale) garder();
    toast(`Série ${serieTxt(nom, e.series[i].c, e.series[i].r, e.series[i])} recopiée`, false);
  }
  navigator.vibrate?.(25);
  choisie = null; sauver(); dessiner();
});

// ───────────────────────────────────────── glisser d'un onglet à l'autre

// Un doigt glissé à l'horizontale passe à l'onglet voisin, dans l'ordre de la barre (vers la gauche : le suivant) ; au
// bout, rien. Les glissements plus précis gardent la main : une série (ci-dessus), l'en-tête de la vue Exercice
// (exercice suivant), une rangée qui défile encore de ce côté, un champ, une fenêtre ouverte.
const ONGLETS = ["seance", "sante", "progres", "tony", "musique"];
// Chaque onglet garde sa place : on le retrouve où on l'avait laissé (dessiner() y défile, la page une fois écrite).
// L'onglet déjà ouvert, touché dans la barre, remonte en haut.
const places = {};
let defileVers = null;
function allerOnglet(nom) {
  if (!cle && !SANS_CLE.includes(nom)) return;
  finAConfirmer = false;
  if (nom === onglet) { defileVers = 0; return; }
  places[onglet] = window.scrollY || 0;
  onglet = nom; defileVers = places[nom] || 0;
}
function ongletVoisin(dx, dy) {
  if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy)) return null;
  return ONGLETS[ONGLETS.indexOf(onglet) + (dx < 0 ? 1 : -1)] ?? null;
}
let glisseOnglet = null;
const calme = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// Ce qui bouge sous le doigt : la page, le contenu de la vue Exercice (son fond, la jauge du repos, reste) ou Tony.
const surfaceOnglet = () => $(onglet === "tony" ? "#tony" : grandVu ? "#g-corps" : "#app");
// Geste abandonné (trop court, au bout, interrompu) : la page revient en place.
function lacherOnglet(g) {
  if (!g?.el) return;
  const de = g.el.style.transform;
  g.el.style.transform = "";
  if (de) g.el.animate([{ transform: de }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" });
}
document.addEventListener("touchstart", (ev) => {
  glisseOnglet = null;
  const el = ev.target;
  if (!cle || ev.touches.length !== 1 || (onglet !== "musique" && el.closest("#miniplayer")) || el.closest("dialog, input, textarea, select, #toast, #app .serie:not(.ech)")) return;
  if (el.closest(".g-tete")?.querySelector("[data-g=suiv]") || document.body.classList.contains("t-clavier")) return;
  // La place qui reste à défiler se lit au départ du doigt : arrivée au bout pendant le geste, la rangée l'a encore pris.
  let gauche = false, droite = false;
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth <= n.clientWidth + 2 || !/auto|scroll/.test(getComputedStyle(n).overflowX)) continue;
    gauche ||= n.scrollLeft > 1; droite ||= n.scrollLeft + n.clientWidth < n.scrollWidth - 1;
  }
  glisseOnglet = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, sens: false, gauche, droite };
}, { passive: true });
document.addEventListener("touchmove", (ev) => {
  const g = glisseOnglet;
  if (!g) return;
  const d = ev.touches[0].clientX - g.x, dx = Math.abs(d), dy = Math.abs(ev.touches[0].clientY - g.y);
  if (ev.touches.length > 1) { lacherOnglet(g); glisseOnglet = null; return; }
  // Le sens se décide aux premiers pixels : un défilement vertical qui dévie ensuite ne change pas d'onglet.
  if (!g.sens) {
    if (dy > 10 && dy >= dx) { glisseOnglet = null; return; }
    if (dx <= 10) return;
    g.sens = true;
    if (!calme() && !(d < 0 ? g.droite : g.gauche)) g.el = surfaceOnglet();
  }
  // Au bout de la barre, la page résiste.
  if (g.el) g.el.style.transform = `translateX(${Math.round(d * (ONGLETS[ONGLETS.indexOf(onglet) + (d < 0 ? 1 : -1)] ? 0.6 : 0.15))}px)`;
}, { passive: true });
document.addEventListener("touchcancel", () => { lacherOnglet(glisseOnglet); glisseOnglet = null; }, { passive: true });
document.addEventListener("touchend", (ev) => {
  const g = glisseOnglet;
  glisseOnglet = null;
  if (!g?.sens) return;
  const dx = ev.changedTouches[0].clientX - g.x, nom = ongletVoisin(dx, ev.changedTouches[0].clientY - g.y);
  if (!nom || (dx < 0 ? g.droite : g.gauche) || String(getSelection() ?? "")) { lacherOnglet(g); return; }   // un texte qu'on sélectionne
  if (g.el) g.el.style.transform = "";
  sansClic = Date.now();
  { const a = document.activeElement; if (a?.tagName === "INPUT" || a?.tagName === "TEXTAREA") a.blur(); }   // son texte est validé
  allerOnglet(nom); dessiner();
  // La nouvelle page arrive du côté d'où vient le doigt.
  if (!calme()) surfaceOnglet().animate([{ transform: `translateX(${dx < 0 ? 45 : -45}%)`, opacity: 0.3 }, { transform: "none", opacity: 1 }],
    { duration: 240, easing: "cubic-bezier(.2, .8, .2, 1)" });
});

// La page est réécrite à chaque geste : une transition CSS n'y joue jamais. Ce qu'on vient de toucher est donc animé une
// fois redessiné : la case ou la note rebondit, la section dépliée descend en place.
function animerGeste(t) {
  const { routine, ressenti, n, objectif, replie } = t.dataset;
  if (!(routine || ressenti || objectif || replie) || calme()) return;
  const el = [...document.querySelectorAll("#app button")].find((b) => b.dataset.routine === routine && b.dataset.ressenti === ressenti
    && b.dataset.n === n && b.dataset.objectif === objectif && b.dataset.replie === replie);
  if (!el) return;
  if (!replie) {
    (el.querySelector("i") ?? el).animate([{ transform: "scale(.8)" }, { transform: "scale(1.14)" }, { transform: "none" }], { duration: 240, easing: "ease-out" });
    navigator.vibrate?.(8);
  } else if (el.getAttribute("aria-expanded") === "true") {
    for (let s = el.nextElementSibling; s && !s.matches(".section-tete"); s = s.nextElementSibling)
      s.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
  }
}

let toastFin = null;
function toast(texte, annulable) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(texte)}</span>${annulable ? `<button id="annuler">Annuler</button>` : ""}`;
  t.classList.add("vu");
  clearTimeout(toastFin);
  toastFin = setTimeout(() => { t.classList.remove("vu"); annulation = null; }, 5000);
}
$("#toast").addEventListener("click", (ev) => {
  // Hors « Annuler », un toucher le referme : il ne reste pas 5 s devant ce qu'on veut toucher.
  if (ev.target.id !== "annuler" || !annulation) { clearTimeout(toastFin); $("#toast").classList.remove("vu"); annulation = null; return; }
  if (annulation.fn) { annulation.fn(); annulation = null; $("#toast").classList.remove("vu"); sauver(); dessiner(); return; }
  annulerRetrait();
  $("#toast").classList.remove("vu"); sauver(); dessiner();
});
// « Annuler » d'une série retirée : elle revient à son rang, avec les questions de réserve d'avant le retrait.
function annulerRetrait() {
  if (!annulation) return;
  const s = seanceDuJour(), { nom, i, serie, ordre, efforts, ss } = annulation;
  if (efforts && efforts.minu === minu) {
    for (const cle of ["effort", "effortAvant"]) if (efforts[cle]) minu[cle] = efforts[cle]; else delete minu[cle];
    garder();   // minuteur réécrit, montre prévenue
  } else if (minu) {
    // Un autre repos depuis le retrait (une série notée entre-temps) : ses questions visent des rangs d'après la
    // réinsertion, elles avancent d'un rang avec leur série.
    for (const cle of ["effort", "effortAvant"]) if (minu[cle]?.nom === nom && minu[cle].i >= i) minu[cle].i++;
    garder();   // minuteur réécrit, montre prévenue
  }
  let e = s.exos.find((z) => z.nom === nom);
  if (!e) { e = { nom, series: [], ...(ss ? { ss } : {}) }; s.exos.splice(Math.min(ordre, s.exos.length), 0, e); }
  e.series.splice(Math.min(i, e.series.length), 0, serie);
  decaler(nom, i - 1, 1);
  annulation = null;
}


// ───────────────────────────────────────── repos entre les séries

// Durée fixée par la session (sante/sport/programme.md), NON modifiable au carnet : dérivée du schéma
// d'exercices.md — composé (4×6) 2 min 30, isolation (3×12) 1 min 30, posture/mobilité 30 s. Le ±15 s
// pendant le repos ne sert qu'à rattraper le chrono en cours (timer lancé en retard) et n'est jamais
// mémorisé : la fois suivante reprend toujours la valeur fixée.
// Après la dernière série d'un exercice, pas de compte à rebours : le changement de machine fait le
// repos ; un bouton en propose un si besoin.
const REPOS_TRANSITION = 120;   // entre deux exercices : le temps de changer de machine
const reposDe = (nom) => {
  const ex = ctx?.exercices?.find((x) => x.nom === nom);
  if (mesureDe(nom) === "duree" || ex?.seance === "posture") return 30;
  return (schemaDe(nom).reps ?? 8) <= 6 ? 150 : 90;
};
let minu = lire("carnet:minuteur");   // {nom, quoi, cible, duree, fin, restant (si en pause), mode, debut}
// Un repos (ou une fin d'exercice) d'un autre jour n'a plus de sens : la vue Exercice montrerait la séance d'hier.
{
  const t = minu ? minu.debut ?? (minu.fin ? minu.fin - (minu.duree || 0) * 1000 : null) : null;
  if (minu && (t == null || (jourDeTs(t) !== jour && jour === aujourdhui())
    || (!doc?.exos?.length && Date.now() - t > SEANCE_VIVE))) {   // celui d'une séance de la veille, lancé après minuit
    minu = null; try { localStorage.removeItem("carnet:minuteur"); } catch {}
  }
}
let tic = null, sonne = false;
// Les boutons ne sont réécrits que s'ils changent : réécrits à chaque tic (4 fois par seconde),
// un appui tombant entre deux réécritures se perdait.
function boutons(html) { const b = $("#min-boutons"); if (b.dataset.html !== html) { b.innerHTML = html; b.dataset.html = html; } }

// depuis (ms) : l'heure d'un geste de la montre, qui fait le début du repos au lieu de maintenant (geste lu plus
// tard, page cachée). Comme pour un appui (reposDepuisAppli), une fin déjà passée ne sonne pas ici, et le repos
// encore fini une fois tout le lot de gestes appliqué est retiré (reposDuLot, recevoirUneFois).
function lancerRepos(nom, quoi, cible, impose = null, depuis = null) {
  const duree = impose ?? reposDe(nom), debut = depuis ?? Date.now();
  minu = { nom, quoi, cible, duree, fin: debut + duree * 1000, restant: null, mode: "repos", impose: impose != null, debut };
  try { localStorage.removeItem(GO); } catch {}   // un repos commence : le « Go » d'avant a servi
  if (depuis != null) reposDuLot = minu;
  sonne = depuis != null && minu.fin <= Date.now(); garder(); gesteVu();
  if (window.Notification?.permission === "default") Notification.requestPermission();   // une fois, au premier repos
}
function finExercice(nom) {
  // En vue Exercice, pas d'arrêt entre deux exercices : le repos de transition part tout seul et
  // l'écran montre déjà le suivant (exoGrand). Le dernier de la séance garde son écran de fin.
  if ((grandVu || montre) && exosAffiches(seanceDuJour()).some((n) => n !== nom && resteSeries(n)))
    return lancerRepos(nom, `${nom} : terminé ✓`, "", REPOS_TRANSITION);
  minu = { nom, quoi: `${nom} : terminé ✓`, cible: "Repos libre le temps de changer de machine", duree: 0, fin: 0, restant: null, mode: "fin", debut: Date.now() };
  garder();
  // En vue Exercice, l'écran attend : il pose la question de la réserve et propose la suite.
  setTimeout(() => { if (minu?.mode === "fin" && minu.nom === nom && !grandVu) arreterRepos(); }, 12000);
}
// Superset : pas de repos, on ouvre le partenaire et on enchaîne sa série. Le repos (120 s) viendra
// après la série du partenaire. « Repos seul » débranche la paire pour la séance.
function enchainerSuperset(partner, selfNom) {
  try { localStorage.removeItem(GO); } catch {}
  minu = { nom: partner, quoi: `Superset — enchaîne : ${partner}`, cible: "sans repos", duree: 0, fin: 0, restant: null, mode: "superset", ssFrom: selfNom, debut: Date.now() };
  ouvert = partner; sonne = false;
  garder();
}
function garder() {
  if (minu) exoChoisi = null;   // un repos ou un enchaînement impose l'exercice suivant
  ecrire("carnet:minuteur", minu); rythmer();
  majRepos(); majGrand(true); prevenirSW();
}
// Le chrono bouge 4 fois par seconde tant que le repos court ; une fois par seconde en pause, fini, en superset ou en fin
// d'exercice, et plus du tout page cachée (le retour à l'écran relance garder) : il tournait des heures pour rien.
// Un repos qui court continue page cachée : c'est lui qui sonne la fin hors de l'APK.
let ticMs = 0;
function rythmeTic() {
  if (!minu) return 0;
  if (minu.mode === "repos" && minu.restant == null && (minu.fin > Date.now() || !sonne)) return 250;
  return document.hidden ? 0 : 1000;
}
function rythmer() {
  clearInterval(tic); ticMs = rythmeTic();
  if (ticMs) tic = setInterval(() => { majRepos(); majGrand(); if (rythmeTic() !== ticMs) rythmer(); }, ticMs);
}
// Le plan aussi : exoGrand dépend de minu (« OK », « Passer », arrêt de fin d'exercice ne passent pas par dessiner).
function arreterRepos() { minu = null; garderOuvert(); localStorage.removeItem("carnet:minuteur"); clearInterval(tic); $("#minuteur").className = "minuteur"; prevenirSW(); majGrand(true); envoyerPlanPont(); }
// La fin du repos en notification, pour qui passe sur une autre appli entre deux séries : la page en
// arrière-plan ne sonne plus, le service worker si (Chrome le garde en vie jusqu'à 5 min). Sans serveur.
// Chaque changement du minuteur (pause, ±15 s, Passer) remplace ou annule la fin annoncée.
// Un repos lancé par l'appli montre (minu.appli) n'en annonce aucune : la montre a déjà vibré à la fin.
function prevenirSW() {
  const repos = minu?.mode === "repos" && !minu.appli && minu.restant == null && minu.fin > Date.now();
  // Montre : la notification porte la série à faire et un bouton « Série faite ». En superset, pas de
  // repos entre les deux : elle part tout de suite, pour enchaîner le partenaire depuis la montre.
  const ss = montre && minu?.mode === "superset";
  const nom = montre && (repos || ss) ? exoGrand() : null;
  const serie = nom ? { nom, jour, id: idSerie(nom), ech: aFaire(nom).ech, txt: cibleTxt(nom), quand: quandSerie(nom) } : null;
  navigator.serviceWorker?.controller?.postMessage({ repos: repos ? minu.fin : ss && serie ? Date.now() : null,
    quoi: [minu?.quoi, minu?.cible].filter(Boolean).join(" · "), serie, toujours: montre });
  envoyerReposPont(); programmerFinPont(); envoyerBulle();
}
// Dans l'APK, la fin du repos est une notification native du pont (programmerFin, « Contrat commun ») : à
// l'échéance, le pont la montre si l'appli montre est absente et la page cachée. Repos de la montre compris (le
// pont juge sa présence à l'échéance). En pause, fini ou sans repos : null, l'ancienne fin est annulée. La fin
// programmée meurt avec le service : redonnée au démarrage et à chaque retour à l'écran.
// APK plus ancienne, sans programmerFin : aucune fin native, la page sonne comme en v1 (pontFinOk à false). Un
// rejet de même : rien ne sera notifié.
function programmerFinPont() {
  if (!pont) return;
  if (pontDiffere) { pontDiffere.fin = true; return; }
  if (typeof pont.programmerFin !== "function") { pontFinOk = false; return; }
  const fin = minu?.mode === "repos" && minu.restant == null && minu.fin > Date.now() ? minu.fin : null;
  pont.programmerFin({ fin, titre: "Repos terminé", texte: [minu?.quoi, minu?.cible].filter(Boolean).join(" · ") })
    .then((x) => {
      pontFinOk = x?.ok !== false;
      // Service en marche : la fin laissée au natif a été notifiée, ce repos ne sonnera plus ici.
      if (pontFinOk) pontTu = null;
      // Service arrêté page cachée (« Arrêter » de sa notification) : la réponse du retour à l'écran le dit, après
      // le majRepos qui avait laissé la fin au natif. Rien n'a été notifié : la page sonne, comme en v1.
      if (!pontFinOk && pontTu && pontTu === minu && !document.hidden) { pontTu = null; sonnerFin(); }
    }, (e) => { pontFinOk = false; console.warn("fin de repos non programmée", e?.message); });
}
// etat().notifications, au démarrage et à chaque retour à l'écran.
function lireNotifsPont(x) {
  if (typeof x?.notifications !== "boolean") return;
  pontNotifs = x.notifications;
  if (!pontNotifs && !pontNotifsDit) {
    pontNotifsDit = true;
    toast("notifications du Carnet refusées : pas d'alerte de fin de repos écran éteint");
  }
}
// Ce qui identifie la prochaine série d'un exercice : si elle a déjà été notée au téléphone, le bouton
// de la montre, venu trop tard, ne la note pas une seconde fois.
function idSerie(nom) {
  const { e, k0 } = lignesDe(nom);
  return `${jour}|${nom}|${aFaire(nom).ech ? `e${e?.ech?.length || 0}` : k0}`;
}
function quandSerie(nom) {
  const { L, n, k0 } = lignesDe(nom);
  return aFaire(nom).ech ? "échauffement" : `série ${k0 + 1}/${Math.max(n, L.length)}`;
}
// « Série faite » touché sur la montre : la notification passe par le service worker, qui le transmet ici.
// Il arrive aussi par la file d'attente du service worker (carnet endormi pendant l'appui) : chaque appui
// porte l'id de la série visée, une série déjà notée ne l'est pas deux fois.
const appuisTraites = new Set();
function depuisMontre(d) {
  if (!d?.nom || !d.id || appuisTraites.has(d.id)) return;   // reçu par message ET par la file : une fois
  appuisTraites.add(d.id);
  const accuser = (ok, texte) => navigator.serviceWorker?.controller?.postMessage({ accuse: d.id, ok, texte });
  if (d.jour !== jour || idSerie(d.nom) !== d.id) { accuser(false, `déjà noté : ${d.nom}, ${d.quand}`); return; }
  ouvert = d.nom; choisie = null;
  if (aFaire(d.nom).ech) cocherEchauffement(d.nom); else validerSerie(d.nom);
  dessiner();
  toast(`Montre : ${d.nom}, série notée`);
  const suite = minu?.mode === "repos" ? `repos ${Math.floor(minu.duree / 60)}:${String(minu.duree % 60).padStart(2, "0")}, la montre vibrera à la fin` : "enchaîne";
  accuser(true, `${d.nom}, ${d.quand} notée · ${suite}`);
}
// Les appuis reçus pendant que le carnet dormait, et le journal des échanges (carte « Valider depuis la montre »).
let journalMontre = [];
async function relireMontre() {
  try {
    const c = await caches.open("carnet-montre"), r = await c.match("attente");
    const attente = r ? await r.json() : [];
    if (attente.length) { await c.put("attente", new Response("[]")); attente.forEach(depuisMontre); }
    const j = await c.match("journal"), avant = JSON.stringify(journalMontre);
    journalMontre = j ? await j.json() : [];
    if (montre && JSON.stringify(journalMontre) !== avant && onglet === "seance") dessiner();
  } catch {}
}

// ───────────────────────────────────────── appli montre

// Le plan du jour pour l'appli de la montre : les séries qui restent, dans l'ordre exact où la vue Exercice
// les enchaînerait, avec le repos qui suit chacune. Calculé en « faisant » chaque série sur une copie de
// l'état (noterSerie + suiteApres, les mêmes décisions que validerSerie), puis l'état est remis tel quel :
// ni enregistrement, ni repos, ni vibration, ni message.
// { jour, v, etapes: [{ id, nom, quoi, txt, repos, ech, k, c, r, u }] } ; v = doc.maj de la séance (ou null).
// Charge inconnue (première fois, « ? » au carnet) : les séries de l'exercice portent `inc: true`, c restant 0 ;
// sans cela la montre affichait « pdc » et un appui notait 0 kg, ce que « Série faite » refuse au téléphone
// (chargeInconnue). Toutes ses séries, pas la première seule : la copie les « fait » à 0 kg l'une après l'autre.
function planMontre() {
  const garde = { doc, saisie, minu, ouvert, choisie }, copie = (x) => JSON.parse(JSON.stringify(x ?? null));
  try {
    // La copie d'abord : seanceDuJour() crée la séance ou change son type (« repos ») en place.
    doc = copie(doc); seanceDuJour(); saisie = copie(saisie) || {}; minu = copie(minu); choisie = null;
    const etapes = [], inconnues = new Set();
    for (let nom = exoGrand(), i = 0; nom && i < 100; nom = exoGrand(), i++) {
      const { l, ech, mode, pas } = aFaire(nom);
      if (!l) break;   // un exercice proposé sans ligne à faire : le plan s'arrête là plutôt que de lever
      if (!ech && chargeInconnue(nom, l.k)) inconnues.add(nom);
      const inc = !ech && inconnues.has(nom);
      const etape = { id: idSerie(nom), nom, quoi: quandSerie(nom) + (!ech && ssActif(nom) ? " · superset" : ""),
                      txt: inc ? `${chargeTxt(null)} × ${l.r}` : cibleTxt(nom), repos: 0, ech,
                      k: ech ? (doc.exos.find((x) => x.nom === nom)?.ech?.length || 0) : l.k,
                      c: mode === "charge" ? l.c ?? 0 : 0, r: l.r, u: mode === "duree" ? "s" : null,
                      pas: mode === "charge" ? pas : 0 };
      if (inc) etape.inc = true;
      // Après chaque geste, le type que sauver() recalculerait : une séance « autre » devient push dès sa
      // première série d'un exercice push, et exosAffiches (donc la suite) en dépend.
      if (ech) { noterEchauffement(nom); doc.type = typeReel(doc); etape.repos = 60; minu = { nom, mode: "repos", ech: true }; }
      else {
        const note = noterSerie(nom);
        if (!note) break;
        doc.type = typeReel(doc);
        const s = suiteApres(nom, note);
        if (s.quoi === "superset") { minu = { nom: s.part, mode: "superset" }; ouvert = s.part; }
        else { etape.repos = s.quoi === "fin" ? (s.autre ? REPOS_TRANSITION : 0) : s.duree; minu = { nom, mode: "repos" }; }
      }
      etapes.push(etape);
    }
    if (etapes.length) etapes.at(-1).repos = 0;
    return { jour, v: garde.doc?.maj ?? null, etapes };
  } finally { ({ doc, saisie, minu, ouvert, choisie } = garde); }
}

// ───────────────────────────────────────── pont de l'APK

// L'état pour l'appli montre, par le Bluetooth du pont (formes : plan v2, « Messages ») : le repos à heure de fin
// absolue à chaque changement du minuteur (prevenirSW), le plan compact à chaque changement du plan (dessiner),
// et les deux, forcés, quand la montre se connecte. Rien ne part sans pont ni montre présente. Les appels au
// plugin attendent d'eux-mêmes le retour de la page à l'écran : aucun minuteur ici.
function versionPont() { pontV = versionSuivante(pontV, Date.now()); ecrire("carnet:montre-v", pontV); return pontV; }
// `envoyer` ne rejette que PAGE_REFUSEE (page hors de l'APK) et rend { ok, statut } : SUCCESS (passé à la montre, ce
// qui ne dit pas « lu »), REMPLACE (un message plus récent de la même clé a pris sa place avant son départ : rien à
// refaire), ou un échec (FAILURE_… du kit Garmin, DELAI_DEPASSE, FILE_PLEINE). Un échec : ce qui était tenu pour vu
// ne l'est plus (sans cela « rien de changé, rien de renvoyé » laissait la montre sur un état jamais reçu), et l'état
// de cette clé, tel qu'il est maintenant, repart une fois (`essai`) ; encore en échec, on s'arrête là : le
// prochain changement, ou le prochain dessin, le renverra. APK plus ancienne, sans statut : comme un succès.
// L'échec d'un message qui n'est plus le dernier envoyé pour sa clé (pontDernier, sa version v) est ignoré : il
// arrive parfois tard (DELAI_DEPASSE), un plus récent est déjà parti, et l'oublier ferait partir un troisième plan.
const pontDernier = {};
function envoyerPont(message, cleEnvoi, essai = false) {
  pontDernier[cleEnvoi] = message.v;
  pont.envoyer({ message, cle: cleEnvoi }).then((x) => {
    if (x?.ok !== false || x.statut === "REMPLACE" || pontDernier[cleEnvoi] !== message.v) return;
    console.warn(`envoi du ${cleEnvoi} à la montre en échec (${x.statut})${essai ? "" : " : renvoyé une fois"}`);
    if (cleEnvoi === "plan") pontPlanVu = null; else pontReposVu = null;
    if (!essai) (cleEnvoi === "plan" ? envoyerPlanPont : envoyerReposPont)(true, true);
  }).catch(() => {});
}
function envoyerReposPont(force = false, essai = false) {
  if (!pont || !pontPresente) return;
  if (pontDiffere) { pontDiffere.repos = true; return; }
  // La réserve déjà notée de la série demandée (doc, pas seanceDuJour() : aucun effet de bord ici).
  const ef = minu?.mode === "repos" ? minu.effort : null;
  const e = ef ? doc?.exos?.find((x) => x.nom === ef.nom)?.series?.[ef.i]?.e : null;
  const m = messageRepos(minu, { v: 0, dg: pontDg, fait: pontFait, e }), vu = JSON.stringify(m);
  if (!force && vu === pontReposVu) return;
  pontReposVu = vu; m.v = versionPont();
  envoyerPont(m, "repos", essai);
}
// La bulle flottante (APK) : hors de l'appli, elle montre le chrono et la série à faire, et note « Série faite ».
// La page dort alors : la bulle déroule seule le dernier état confié ici, et range ses gestes dans la file du pont,
// avec ceux de la montre (recevoirUneFois les applique au retour, à leur heure). Confié à chaque changement, une
// fois par geste du doigt : la page peut être quittée juste après, donc sans minuteur.
function envoyerBulle() {
  if (typeof pont?.bulle !== "function" || bulleDue) return;
  bulleDue = true;
  Promise.resolve().then(() => {
    bulleDue = false;
    if (pontDiffere) { pontDiffere.bulle = true; return; }
    const ef = minu?.effort, e = ef ? serieDEffort(ef)?.e ?? null : null;
    const actif = !doc?.fin && (!!minu || !!doc?.exos?.some((x) => x.series?.length || x.ech?.length));
    const etat = etatBulle(actif ? planMontre() : { jour, etapes: [] }, minu, { actif, dg: pontDg, bdg: bulleDg, e });
    const vu = JSON.stringify(etat);
    if (vu === bulleVue) return;
    bulleVue = vu;
    return pont.bulle({ etat }).catch((err) => { bulleVue = null; throw err; });
  }).catch((err) => console.warn("bulle non mise à jour", err?.message));
}
// Le réglage de la bulle : permise (Android : « Afficher par-dessus les autres applis ») et active (son interrupteur).
async function reglerBulle(demande = {}) {
  if (typeof pont?.bulleReglage !== "function") return;
  try { bulleReglage = await pont.bulleReglage(demande); } catch (e) { console.warn("réglage de la bulle", e?.message); return; }
  const b = $("#bulle");
  b.hidden = false;
  b.textContent = bulleReglage.permise && bulleReglage.active ? "Bulle : activée" : "Bulle : désactivée";
  if (onglet === "seance") dessiner(true);
}
// Tant qu'Android ne l'a pas permise, la Liste la propose ; « Non merci » ne la redemande plus (bouton en bas de page).
function carteBulle() {
  if (!bulleReglage || bulleReglage.permise || !bulleReglage.active) return "";
  return `<div class="carte fin-seance"><b>Le chrono hors de l'appli</b><div class="sous">Une bulle flottante : le repos qui défile, et « Série faite » sans rouvrir le carnet. Android demande de l'autoriser une fois.</div>
    <div class="actions"><button data-bulle="non">Non merci</button><button data-bulle="oui">Autoriser</button></div></div>`;
}
// Pour chaque exercice du plan : nombre de séries (le N de quandSerie), superset actif, mesure.
function exosPlan(plan) {
  const exos = {};
  for (const { nom } of plan.etapes) {
    if (exos[nom]) continue;
    const { n, L } = lignesDe(nom);
    exos[nom] = { n: Math.max(n, L.length), ss: ssActif(nom), mode: mesureDe(nom) };
  }
  return exos;
}
function envoyerPlanPont(force = false, essai = false) {
  if (!pont || !pontPresente) return;
  if (pontDiffere) { pontDiffere.plan = true; return; }
  const plan = planMontre(), s = seancePont(), p = pairesPont(), t = ciblesPont(), fin = !!doc?.fin;
  const k = clePlan(plan) + JSON.stringify([s, p, fin, t]);
  if (!force && k === pontPlanVu) return;
  pontPlanVu = k;
  envoyerPont(messagePlan(plan, exosPlan(plan), { v: versionPont(), dg: pontDg, s, p, fin, t }), "plan", essai);
  pontFait = null;
}
// La séance entière pour la liste de la montre : chaque exercice du jour, séries faites et prévues.
function seancePont() {
  return exosAffiches(seanceDuJour()).map((nom) => { const { L } = lignesDe(nom); return [nom, L.filter((l) => l.fait).length, L.length]; });
}
// La prochaine cible de chaque exercice du jour (« 42,5 kg × 6 », "" s'il est fini), dans l'ordre de seancePont :
// la liste de la montre la montre sous le nom, sans avoir à ouvrir l'exercice.
function ciblesPont() { return exosAffiches(seanceDuJour()).map((nom) => cibleTxt(nom)); }
// Les paires de superset des exercices du jour, pour le menu de la montre : [nom, active 0|1, partenaire].
function pairesPont() {
  return exosAffiches(seanceDuJour()).filter((nom) => partenaireSuperset(nom))
    .map((nom) => [nom, ssActif(nom) ? 1 : 0, partenaireSuperset(nom)]);
}
// L'état complet : le plan d'abord (la montre y cale ses étapes), puis le repos. pontEtatA : l'heure du dernier parti.
function envoyerEtatPont() {
  if (pontDiffere) { pontDiffere.etat = true; return; }
  envoyerPlanPont(true); envoyerReposPont(true);
  if (pont && pontPresente) pontEtatA = Date.now();
}
// L'appli montre qui s'ouvre s'annonce deux fois : son « bonjour » rend la montre présente (événement `connexion`
// du pont) et arrive aussi comme message ; au retour à l'écran, le lot qui le porte est suivi de l'état complet du
// retour. Un seul état complet (≈ 1 Ko à 450 o/s) : dans les 5 s qui suivent le dernier, seulement ce qui a changé
// depuis, ou dont l'envoi a échoué (envoyerPont). Une montre partie entre-temps (connexion à faux) remet tout à zéro.
function etatPontOuverture() {
  if (pontDiffere) { pontDiffere.salut = true; return; }
  if (Date.now() - pontEtatA < 5000) { envoyerReposPont(); envoyerPlanPont(); } else envoyerEtatPont();
}

// Les appuis de la montre notés aujourd'hui (id → ts de l'appui, en s) et ceux qu'elle a annulés ([{ id, ts }]),
// gardés au jour de l'appui. `avant` (annulation d'un appui d'un autre jour, heure du geste en ms) : l'appui de cet
// id fait avant elle est annulé même si son ts n'est pas connu ici (jamais reçu par le Bluetooth).
const NOTES = `carnet:montre-notes:${jour}`, ANNULES = ANNULES_DE + jour;
const appuiAnnule = (a) => lire(ANNULES_DE + a.jour, []).some((x) => x.id === a.id && (x.ts === a.ts || (x.avant != null && a.ts * 1000 <= x.avant)));

// Un geste de la montre (forme : plan v2, « Messages »), appliqué avec les fonctions des boutons du téléphone, à
// l'heure du geste (ts). "invalide" : illisible (dg n'en sait rien) ; "doublon" : n déjà pris (le pont le rend
// encore après un rechargement d'avant l'acquittement) ; "ignore" : sans objet (périmé, nom inconnu, ligne déjà
// faite…) ; "applique". dg est gardé avant d'agir : un geste qui lève ne sera pas rejoué. Pas de toast, sauf
// pour une annulation et pour un appui refusé faute de charge choisie.
// La boîte noire de la montre (geste « journal », envoyé à la première liaison de chaque ouverture de l'appli, depuis
// le 2026-12-07) : les cinq dernières gardées dans le téléphone (« carnet:montre-journaux »), et la dernière rangée
// avec la séance du jour quand elle a des exercices (champ « jm » du document : lisible du PC par carnet-sync --doc,
// sans brancher la montre). Raison : le 2026-12-06, l'appli de la montre a planté sans laisser de trace.
function rangerJournalMontre(m) {
  const j = { ts: m.ts, l: m.l };
  ecrire("carnet:montre-journaux", [...lire("carnet:montre-journaux", []), j].slice(-5));
  const s = seanceDuJour();
  if (s.exos?.length) { s.jm = j; sauver(); }
}
function appliquerGeste(brut) {
  const m = lireGeste(brut);
  if (!m) return "invalide";
  const bulle = m.src === "bulle";
  if (m.n <= (bulle ? bulleDg : pontDg)) return "doublon";
  gesteA = Date.now();
  // Gardé tout de suite ; si l'écriture ne tient pas, c'est dit. Le lot n'est acquitté, et ce numéro laissé sur
  // le téléphone, que si la séance est en lieu sûr (recevoirUneFois) : sinon tout sera rejoué après un rechargement.
  if (bulle) { bulleDg = m.n; ecrireOuDire("carnet:bulle-dg", bulleDg); }
  else { pontDg = m.n; ecrireOuDire("carnet:montre-dg", pontDg); }
  // La boîte noire de la montre : rangée quel que soit son jour (elle raconte souvent la veille, un plantage).
  if (m.g === "journal") { rangerJournalMontre(m); return "applique"; }
  // Un geste d'un jour passé (lot lu le lendemain, la page rechargée sur le nouveau jour) ne s'applique pas à la
  // séance d'aujourd'hui : écarté, et acquitté avec le lot. Sauf l'appui, qui porte son jour et s'y range, et son
  // annulation, rangée au jour de l'appui. Le jour du geste est celui du plan de la montre (j) quand elle le
  // donne : un geste de 00:05 fait sur le plan de la veille, lu par une page rechargée à 00:06, a l'heure
  // d'aujourd'hui mais vise la séance d'hier (« fin » créait une séance vide « terminée »). Sans j (montre
  // ancienne), son heure : un geste « en avance » (page pas encore rechargée après minuit) est celui de la séance
  // en cours, il s'applique.
  const jg = m.j ?? jourDeTs(m.ts);
  if (m.g !== "appui" && m.g !== "annuler" && (m.j ? jg !== jour : jg < jour)) {
    // Sauf la correction (charge, répétitions) et la réserve d'une série faite ce jour-là : elles la suivent.
    if ((m.g === "regler" || m.g === "reserve") && corrigerAutreJour(m, jg)) return "applique";
    console.warn(`geste « ${m.g} » de la montre du ${jg} écarté : il n'est pas du jour`);
    return "ignore";
  }
  const connu = (nom) => exosAffiches(seanceDuJour()).includes(nom);   // avant lignesDe, qui créerait sa saisie
  let fait = false;
  switch (m.g) {
    case "appui": {
      const v = appliquerAppui(m.a, pontDiffere?.autres ?? new Map(), { duJourSur: true });
      // Un autre jour pas sûr ici (lecture du serveur ratée) : pris quand même, la route de la base le rattrapera.
      if (v === "attente") console.warn(`appui de la montre du ${m.a.jour} en attente : la base le rattrapera`);
      // Charge à choisir : dit comme au téléphone, et l'état complet repart (la montre a déjà lancé son repos).
      if (v === "charge") { toast(`${m.a.nom} : choisis d'abord la charge (0 pour le poids du corps)`); envoyerEtatPont(); }
      if (v !== "noter") break;
      if (m.a.jour === jour) { sauver(); pontFait = m.a.id; reposDepuisAppli(m.a, { ts: m.ts, effort: true, bulle }); }
      else synchroniserApresLot();
      fait = true; break;
    }
    case "annuler": {
      // Le jour de l'appui annulé est dans son id (« jour|nom|rang ») ; à défaut, celui du geste.
      const j = /^(\d{4}-\d{2}-\d{2})\|/.exec(m.id)?.[1] ?? jourDeTs(m.ts);
      if (j !== jour) { fait = annulerAppuiAutreJour(m.id, j, m.ts); break; }
      // L'appui annulé n'est pas (encore) ici : son geste s'est perdu, sa copie attend dans la base. L'annulation
      // est gardée (`avant` : tout appui de cet id fait avant elle), sinon la relève notait la série annulée.
      if (!ligneDAppui(m.id)) { ecrireOuDire(ANNULES, [...lire(ANNULES, []), { id: m.id, avant: m.ts }]); break; }
      fait = dernierAppui(m.id) && annulerAppui(m.id);
      if (fait) toast(`${bulle ? "Bulle" : "Montre"} : série annulée`);
      break;
    }
    case "plus15": case "moins15": fait = ajusterRepos(m.g === "plus15" ? 15 : -15); break;
    case "pause": fait = pauseRepos(m.ts); break;
    case "reprendre": fait = reprendreRepos(m.ts); break;
    case "passer": ecrire(GO, m.ts); fait = minu?.mode === "repos" && passerRepos(); break;
    case "regler": {
      if (!connu(m.nom)) break;
      const { L, W } = lignesDe(m.nom), k = rangDuGeste(m, m.ech);
      // Une ligne faite aussi : la montre corrige la série qu'elle vient de noter (page « Dernière série »).
      if (k == null || !(m.ech ? W : L).some((x) => x.k === k)) break;
      regler(m.nom, k, m.ech, m.champ, m.v);
      fait = true; break;
    }
    case "reserve": { const k = rangDuGeste(m, false); fait = k != null && noterReserve(m.nom, k, m.e, { signaler: false }); break; }
    case "plus1": fait = !doc?.fin && uneSerieDePlus(m.nom); break;
    case "choisir":
      if (doc?.fin || minu?.mode === "superset" || !connu(m.nom) || !resteSeries(m.nom)) break;
      choisirSuivant(m.nom); suivreChoixMontre(); fait = true; break;
    case "fin": fait = terminerSeance(m.ts); break;
    // Comme « Reprendre » en bas de la Liste, depuis l'écran de fin de la montre ; sans objet si la séance n'est
    // pas terminée.
    case "rouvrir": if (doc?.fin) { reprendreSeance(); fait = true; } break;
    case "echauf":
      // Comme « + échauffement » de la feuille : une ligne prévue de plus, faite avant la série suivante.
      // Pas pour un exercice sans charge (répétitions, secondes) : le menu ⋯ ne le propose pas non plus.
      if (doc?.fin || !connu(m.nom)) break;
      fait = plusEchauffement(m.nom); break;
    case "superset":
      // Comme la case « Superset » du menu ⋯ : seulement si la paire n'est pas déjà dans l'état demandé.
      if (doc?.fin || !connu(m.nom) || !partenaireSuperset(m.nom) || ssActif(m.nom) === m.on) break;
      basculerSuperset(m.nom, { signaler: false, ts: m.ts }); fait = true; break;
    case "exo": {
      // Seulement si le carnet propose le même exercice que la montre, et hors enchaînement de superset (pas de
      // flèches de la vue Exercice). Un repos qui court encore ici : la montre, qui n'en a plus, est recalée (état
      // complet). Repos fini qui attend « Go », ou écran de fin d'exercice (mode "fin") : « Go » puis la flèche,
      // comme au téléphone. Sans effet visible : ignoré.
      if (minu?.mode === "superset") break;
      const etat = etatGrand();
      if (etat === "repos") { envoyerEtatPont(); break; }
      const avant = exoGrand();
      if (avant !== m.nom) break;
      if (etat === "fini" || etat === "fin") { passerRepos(); changerExo(m.sens); fait = true; break; }
      const garde = [ouvert, choisie];
      if (changerExo(m.sens) && exoGrand() !== avant) fait = true;
      else [ouvert, choisie] = garde;
      break;
    }
  }
  return fait ? "applique" : "ignore";
}

// « regler » ou « reserve » d'un autre jour j (lot lu le lendemain) : appliqué à la série (ou à l'échauffement)
// faite ce jour-là, retrouvée par la marque de son appui dans la séance de ce jour (comme annulerAppuiAutreJour) ;
// écartés, la charge corrigée au poignet et toutes les réserves de la séance étaient perdues. Jamais une ligne
// prévue, ni un rang sans marque. Rend true si la séance a été corrigée (réécrite « à envoyer »).
function corrigerAutreJour(m, j) {
  const autres = pontDiffere?.autres ?? new Map(), d = seancePourAppui(j, autres), ech = m.g === "regler" && m.ech;
  const x = d ? ligneDAppui(`${j}|${m.nom}|${ech ? "e" : ""}${m.k}`, d) : null;
  if (!x || x.e.nom !== m.nom || x.ech !== !!ech) return false;
  const ligne = x.l[x.i], avant = { ...ligne };
  if (m.g === "reserve") ligne.e = m.e; else ligne[m.champ] = valeurReglee(m.nom, m.champ, m.v);
  horodater(d);
  if (!ecrireOuDire(`carnet:seance:${j}`, { doc: d, sale: true })) { Object.assign(ligne, avant); if (!("e" in avant)) delete ligne.e; return false; }
  autres.set(j, d);
  synchroniserApresLot();
  return true;
}
// Des séries d'un autre jour viennent d'être notées (lot ou relève de la veille) : la rotation a avancé. Tant que
// rien n'est noté ni choisi aujourd'hui, le type proposé la suit (comme lireServeur) ; sans cela la séance du jour
// et le plan de la montre restaient sur le type d'avant le lot (push deux jours de suite).
function retyperSeanceVide() {
  if (!typeAuto || !doc || doc.exos.length || doc.fin) return;
  typeDeLaRotation();
}
// La séance d'un autre jour changée par un geste de la montre part à la base : une fois, à la fin du lot (un
// synchroniser() par appui envoyait une copie par série, chacune pouvant écraser la suivante), tout de suite hors lot.
function synchroniserApresLot() { if (pontDiffere) pontDiffere.sync = true; else synchroniser(); }
// Le rang, au carnet, de la ligne que vise un geste « regler » ou « reserve » ({ nom, k }), null si le carnet ne l'a pas.
// k vient de deux numérotations, sans que le geste dise laquelle : le rang qu'avait l'étape quand la montre l'a faite (la
// marque de son appui, « jour|nom|k »), ou le rang au carnet (l'étape à faire du dernier plan, la question de réserve).
// Elles divergent après une série retirée au téléphone ou un appui perdu. x : la ligne que la montre a faite sous ce k ; y :
// celle qui est au rang k ici.
// - « reserve » : la montre ne juge que la dernière série faite. De x et y, la plus récente déjà faite à l'heure du geste.
// - « regler » : une ligne faite se corrige au repos (page « Dernière série »), la ligne prévue se règle hors du repos (la
//   bulle ne règle qu'elle). La montre corrige aussi une série faite une fois le repos fini ; les deux sont alors
//   indiscernables, et la série à faire, son écran principal, l'emporte.
// Sans x, un rang tenu par une série que la montre a notée pour un autre : son appui s'est perdu, le geste ne va sur
// aucune autre (sauf la réserve donnée après cette série : c'est celle que le carnet demandait).
function rangDuGeste(m, ech, d = seanceDuJour()) {
  const trouve = ligneDAppui(`${d.jour}|${m.nom}|${ech ? "e" : ""}${m.k}`, d);
  const x = trouve && trouve.e.nom === m.nom && trouve.ech === !!ech ? trouve : null;
  const e = d.exos.find((z) => z.nom === m.nom), y = (ech ? e?.ech : e?.series)?.[m.k];
  const heure = (s) => (s.mt != null ? s.mt * 1000 : Date.parse(`${d.jour}T${s.t}`) || 0);
  const dejaFaite = !!y && heure(y) <= m.ts;
  if (!x) return y?.m && !(m.g === "reserve" && dejaFaite) ? null : m.k;
  if (y) return m.k > x.i && dejaFaite && (m.g === "reserve" || !y.m) ? m.k : x.i;
  if (m.g !== "regler") return x.i;
  const auRepos = minu?.mode === "repos" && (minu.restant != null || minu.fin > m.ts);
  const prevue = (ech ? lignesDe(m.nom).W : lignesDe(m.nom).L).some((l) => l.k === m.k);
  return prevue && (m.src === "bulle" || (!auRepos && exoGrand() === m.nom)) ? m.k : x.i;
}

// Les messages de la montre gardés par le pont (prendreMessages, sans les retirer), appliqués dans l'ordre puis
// acquittés jusqu'au dernier seq rendu. Sans clé, rien n'est pris : ils attendent dans la file du pont que la clé
// soit collée (collerCle relance la réception). Une réception à la fois : un appel pendant une réception la relance une
// fois à la fin. La lecture du serveur en cours (charger) est attendue au plus 3 s : un appui s'ajoute à la
// séance accordée au serveur, mais sans réseau la salle n'attend pas. `bonjour` (appli montre ouverte) : l'état
// complet repart, même inchangé (envoyé appli fermée, il a pu se perdre ; une fois, etatPontOuverture). Un geste
// qui lève est écarté (il compte comme pris : rejoué, il lèverait encore et bloquerait la file). dg changé : le
// repos repart, la montre apprend que son geste est pris ; un geste ignoré fait repartir l'état complet (avant le
// 2026-12-02 le repos seul repartait, et la montre gardait ce qu'elle avait fait seule). Pendant le lot rien ne
// part vers la montre ni vers le pont (pontDiffere) : dix gestes recalculaient et renvoyaient le plan, et
// reprogrammaient la fin de repos, jusqu'à dix fois ; tout part une fois à la fin. Un repos lancé par un appui du
// lot est créé même si son heure de fin est passée (les +15 / pause qui le suivent dans le lot le prolongent) :
// « déjà fini, pas de repos » ne se décide qu'après le lot (reposDuLot). Appelée par l'événement `messages`, au
// démarrage et au retour à l'écran.
let reception = null, rerecevoir = false, reposDuLot = null, enLot = false;
// pontDgSur : le dernier geste d'un lot acquitté (séance en lieu sûr) ; pontSuspendu : un lot attend de l'être.
let pontDgSur = pontDg, bulleDgSur = bulleDg, pontSuspendu = false;
function recevoirPont() {
  if (!pont) return Promise.resolve();
  if (reception) { rerecevoir = true; return reception; }
  return reception = (async () => {
    try {
      do {
        rerecevoir = false;
        try { await recevoirUneFois(); } catch (e) { console.warn("réception de la montre", e?.message); }
      } while (rerecevoir);
    } finally { reception = null; }
  })();
}
async function recevoirUneFois() {
  let delai;
  await Promise.race([apresLecture(), new Promise((ok) => { delai = setTimeout(ok, 3000); })]);
  clearTimeout(delai);
  if (!cle) return;
  let messages;
  try { messages = (await pont.prendreMessages())?.messages || []; }
  catch (e) { console.warn("messages de la montre non lus", e?.message); return; }
  if (!messages.length) return;
  // autres : les séances d'autres jours touchées par le lot (jour → séance), la même copie pour tous ses gestes.
  const dg = pontDg, du = pontDiffere = { plan: false, repos: false, etat: false, salut: false, fin: false, sync: false, bulle: false, autres: new Map() };
  let agi = false;
  reposDuLot = null; enLot = true;
  try {
    try {
      for (const { message } of messages) {
        try {
          if (message?.type === "bonjour") etatPontOuverture();
          else if (message?.type === "geste") {
            // Ignoré (appui déjà intégré ou déjà noté, geste sans objet ou d'un jour passé) : la montre, elle, a
            // déjà agi de son côté (série comptée, repos lancé, réglage affiché). L'état complet la recale, une
            // fois pour tout le lot. Pas pour un « doublon » (numéro déjà pris) : ce geste-là a eu sa réponse, et
            // une APK sans acquitter les rend tous à chaque lecture.
            const v = appliquerGeste(message);
            if (v === "applique") agi = true; else if (v === "ignore") du.etat = true;
          }
        } catch (e) {
          agi = true;   // il a pu agir à moitié : on redessine, et une série déjà notée ne reste pas qu'en mémoire
          console.warn("geste de la montre écarté", e?.message);
          try { if (doc) sauver(); } catch (e2) { console.warn("séance non sauvée", e2?.message); }
        }
      }
    } finally { enLot = false; }
    // Le repos d'un appui du lot, fini une fois tout le lot appliqué (et pas en pause) : pas de repos, comme par la
    // base (appui tardif) ; l'exercice ouvert est celui que proposerait la fin de ce repos.
    if (reposDuLot && minu === reposDuLot && minu.restant == null && minu.fin <= Date.now()) { ouvert = exoGrand(); arreterRepos(); }
    reposDuLot = null;
    if (du.autres.size) retyperSeanceVide();
    if (agi) dessiner();   // envois encore différés : le plan est dû (du.plan), pas calculé ici
  } finally {
    pontDiffere = null;
    try {
      // Tout ce que le lot doit à la montre, une fois. L'état complet s'il a été demandé (geste « exo » pendant un
      // repos, annulation, « bonjour » hors des 5 s d'etatPontOuverture). Sinon le repos avant le plan : le plan
      // remet `fait` à null (fait vaut « depuis le dernier plan ») ; dg changé, le repos repart, la montre apprend
      // que son geste est pris.
      if (du.etat) envoyerEtatPont();
      else if (du.salut) etatPontOuverture();
      else { if (pontDg !== dg || du.repos) envoyerReposPont(); if (du.plan) envoyerPlanPont(); }
      if (du.fin) programmerFinPont();
      envoyerBulle();   // toujours : un geste sans effet ici doit aussi être tenu pour vu (dg, bdg)
      if (du.sync) synchroniser();
    } finally {
      // Mémoire pleine, séance ni écrite ni partie à la base : elle n'existe qu'en mémoire vive. Le lot reste dans
      // la file du pont et le dernier geste gardé revient à celui d'avant : l'appli tuée, tout est rejoué (ici, la
      // garde de dg en mémoire les écarte). Acquitté à une réception suivante, ou dès que la séance part (synchroniser).
      if (await seanceGardee()) {
        if (pontSuspendu) { pontSuspendu = false; ecrire("carnet:montre-dg", pontDg); ecrire("carnet:bulle-dg", bulleDg); }
        pontDgSur = pontDg; bulleDgSur = bulleDg;
        // acquitter absent (APK plus ancienne) : rien d'acquitté, la garde de dg écarte les gestes rendus de nouveau.
        await pont.acquitter?.({ jusqua: messages.at(-1).seq }).catch((e) => console.warn("acquittement refusé", e?.message));
      } else {
        pontSuspendu = true; ecrire("carnet:montre-dg", pontDgSur); ecrire("carnet:bulle-dg", bulleDgSur);
        console.warn("gestes de la montre non acquittés : la séance n'est ni écrite ni envoyée (mémoire pleine)");
      }
    }
  }
}

// Publie le plan pour la montre (base : carnet_montre_publier). Seulement s'il a changé depuis la dernière
// publication réussie (clePlan ignore v), sauf `force` : après charger(), le dernier appareil réveillé fait
// foi, et le plan part au moins une fois par réveil (`reveil`, compté par charger) ; s'il vient de partir
// depuis ce réveil (par synchroniser), la comparaison suffit. Une publication à la fois : un appel pendant un
// envoi est rejoué une fois à la fin (forcé si l'un des appels l'était). Un échec ne retient rien : on
// réessaiera au prochain appel.
let publication = false, republier = false, reforcer = false, minuPublication = 0, reveil = 0, publieAuReveil = -1;
function programmerPublication() {
  clearTimeout(minuPublication);
  minuPublication = setTimeout(publierPlan, 1500);
}
async function publierPlan(force = false) {
  if (!cle) return;
  if (publication) { republier = true; reforcer ||= force; return; }
  publication = true;
  try {
    const plan = planMontre(), k = clePlan(plan), r = reveil;
    if ((force && publieAuReveil !== r) || k !== lire("carnet:montre-publie")) {
      await api("carnet_montre_publier", { p_plan: plan });
      ecrire("carnet:montre-publie", k); publieAuReveil = r;
    }
  } catch (e) {
    console.warn("plan montre non publié", e.message);
  } finally { publication = false; }
  if (republier) { const f = reforcer; republier = reforcer = false; return publierPlan(f); }
}

// Les appuis de l'appli montre (base : carnet_montre_appuis), relus depuis le dernier id lu
// (carnet:montre-appui, simple raccourci : la garde est dans la séance) et appliqués dans l'ordre. La série
// notée est celle de l'appui (c, r, u, à l'heure t), pas celle que le carnet recalculerait : c'est ce qui a été
// fait. Une intégration à la fois : un appel pendant une intégration rend celle en cours, sans rien relancer.
// Rien n'est appliqué avant la fin de la lecture du serveur en cours (charger), y compris une lecture partie
// pendant la relève des appuis (focus et visibilitychange arrivent presque ensemble) : une séance périmée,
// marquée « à envoyer », écraserait celle du serveur. Un appui en « attente » (séance pas sûre, voir
// seancePourAppui) arrête le curseur : il sera relu, et la garde m écarte ceux qui l'avaient suivi. Pont présent,
// la relève passe derrière la réception des gestes en cours (recevoirPont).
let integration = null;
async function apresLecture() { for (let c; c !== chargement;) await (c = chargement); }
function integrerAppuis() {
  if (!cle) return Promise.resolve();
  return integration ||= (async () => {
    try {
      const xs = await api("carnet_montre_appuis", { p_depuis: lire("carnet:montre-appui", 0) }) || [];
      if (!xs.length) return;
      // Dans l'APK, le lot Bluetooth d'abord (au plus 5 s) : le même appui y est un geste, noté à son heure avec
      // sa question de réserve ; passée avant lui, la relève notait la série sans question et faisait du geste un
      // doublon.
      if (pont) { let delai; await Promise.race([recevoirPont(), new Promise((ok) => { delai = setTimeout(ok, 5000); })]); clearTimeout(delai); }
      await apresLecture();   // une lecture partie avant ou pendant la relève : on l'attend
      const autres = new Map();   // jour → séance d'un autre jour qui a reçu une série
      const curseur = lire("carnet:montre-appui", 0);
      let notees = 0, deja = 0, illisibles = 0, sansCharge = 0, duJour = null, arret = false;
      // Une panne au milieu (appliquerAppui qui lève) ne perd rien : ce qui a été appliqué est sauvé (et
      // envoyé), et le curseur, écrit après chaque appui appliqué, s'arrête au dernier.
      try {
        for (const x of xs) {
          const v = appliquerAppui(x.appui, autres);
          if (v === "attente") arret = true;
          if (!arret) ecrire("carnet:montre-appui", x.id);
          if (v === "noter") { notees++; if (x.appui.jour === jour) duJour = x.appui; }
          if (v === "deja-note") deja++;
          if (v === "invalide") illisibles++;
          if (v === "charge") sansCharge++;
        }
      } finally {
        if (duJour) sauver();
        if (autres.size) synchroniser();
        // Mémoire pleine, séance ni écrite ni partie : le curseur revient où il était, les appuis seront relus
        // (ici la garde m les écarte ; l'appli tuée, ils sont notés de nouveau).
        if (!(await seanceGardee())) ecrire("carnet:montre-appui", curseur);
      }
      if (duJour) reposDepuisAppli(duJour);
      if (autres.size) retyperSeanceVide();
      if (notees || deja || illisibles || sansCharge) toast(`Montre : ${notees ? `${notees} ${notees > 1 ? "séries notées" : "série notée"}` : "aucune série notée"}`
        + (deja ? ` · ${deja} déjà ${deja > 1 ? "notées" : "notée"} au téléphone` : "")
        + (illisibles ? ` · ${illisibles} ${illisibles > 1 ? "appuis illisibles" : "appui illisible"}` : "")
        + (sansCharge ? ` · ${sansCharge} sans charge choisie : choisis-la d'abord (« pdc » pour le poids du corps)` : ""));
      dessiner();
      if (sansCharge) envoyerEtatPont();   // la montre, qui a compté la série, est recalée (pont présent)
    } catch (e) {
      console.warn("appuis montre non lus", e.message);
    } finally { integration = null; }
  })();
}

// La séance du jour `j` à laquelle ajouter un appui, ou null si elle n'est pas sûre : la dernière lecture du
// serveur a raté et le jour n'est connu ni du téléphone ni du cache `distantes` (en créer une l'écraserait au
// serveur). Le jour même : la séance en mémoire, déjà accordée au serveur par charger. Un autre jour : la copie
// du téléphone si elle est à envoyer, sinon la plus récente (maj) du téléphone et du serveur, sinon une neuve.
// duJourSur (appui reçu par le pont) : le jour même, la séance est sûre quand même (seanceDuJour) : le plan que
// la montre a reçu du pont vient de ce téléphone, il fait foi ; sans réseau à la salle, l'appui est noté.
function seancePourAppui(j, autres, duJourSur = false) {
  const local = lire(`carnet:seance:${j}`), dist = distantes.find((s) => s.jour === j);
  const connu = luServeur || !!local?.doc || !!dist;
  if (j === jour) return connu || duJourSur ? seanceDuJour() : null;
  if (autres.has(j)) return autres.get(j);
  if (!connu) return null;
  const copie = (x) => JSON.parse(JSON.stringify(x));
  retenirCommun(j, dist);
  const d = local?.sale ? local.doc
    : local?.doc && dist ? ((dist.maj || "") > (local.doc.maj || "") ? copie(dist) : local.doc)
    : local?.doc || (dist ? copie(dist) : { jour: j, type: "autre", exos: [], note: "" });
  if (d.type === "repos") d.type = "autre";   // comme seanceDuJour : une série notée en fait une séance
  return d;
}

// Un appui appliqué à la séance de son jour (seancePourAppui) ; rend le verdict de la garde ("noter" s'il a
// été noté), ou "attente" si cette séance n'est pas sûre (rien n'est fait, ni journalisé : il sera relu). La
// séance d'un autre jour est gardée dans `autres` le temps de l'intégration et écrite « à envoyer ». Pas de
// repos pour elle (si elle ne s'écrit pas, mémoire pleine : "attente" aussi, et c'est dit). "annule" : l'appui a été annulé par la montre (même id et même ts), il ne revient pas.
// "charge" : appui à 0 kg sur une charge pas encore choisie, pas noté (à l'appelant de le dire et de recaler la montre).
function appliquerAppui(a, autres = new Map(), { duJourSur = false } = {}) {
  const quoi = `${a?.nom}, ${a?.quand}`;
  // Illisible : sans id, nom ou rang ; ou un jour, une charge, des répétitions qui ne se notent pas.
  if (verdictAppui(null, a) === "invalide" || !/^\d{4}-\d{2}-\d{2}$/.test(a.jour) || !Number.isFinite(a.c) || !Number.isFinite(a.r)) {
    journaliserMontre("appli montre : appui illisible"); return "invalide";
  }
  const auJour = a.jour === jour, k = `carnet:seance:${a.jour}`;
  if (appuiAnnule(a)) { journaliserMontre(`appli montre : annulé : ${quoi}`); return "annule"; }
  const d = seancePourAppui(a.jour, autres, duJourSur);
  if (!d) return "attente";
  const v = verdictAppui(d, a);
  if (v === "doublon") journaliserMontre(`appli montre : déjà intégré : ${quoi}`);
  if (v === "deja-note") journaliserMontre(`appli montre : déjà noté : ${quoi}`);
  if (v !== "noter") return v;
  // Charge encore inconnue au carnet et appui à 0 kg (montre d'avant `inc`, ou plan reçu avant le réglage) : pas
  // une série au poids du corps, mais une charge jamais choisie. Refusé comme « Série faite » au téléphone. Une
  // charge donnée par la montre, ou « pdc » choisi d'un côté ou de l'autre (la ligne n'est plus « ? »), se note.
  // Une montre d'après le 2026-12-02 (`vm` ≥ 2) ne note jamais une charge inconnue : son appui à 0 kg est un « pdc »
  // choisi au poignet, noté même si son geste « regler » s'est perdu (hors liaison : la série serait perdue).
  if (auJour && !a.ech && a.c === 0 && !(a.vm >= 2) && chargeInconnue(a.nom, a.k)) {
    journaliserMontre(`appli montre : charge à choisir : ${quoi}`); return "charge";
  }
  if (auJour) {
    // La saisie suit, comme après validerSerie / cocherEchauffement : la ligne prévue est consommée.
    const { e, n, st } = lignesDe(a.nom), faites = e?.series.length || 0, place = placeAppui(d, a);
    if (a.ech) {
      // Les échauffements prévus qui restent gardent leur charge, recalés après celui-ci (un appui d'avant perdu
      // par le Bluetooth laissait sinon une ligne recalculée, « 32,5 × 5 » inventé).
      const { W } = lignesDe(a.nom), n0 = e?.ech?.length || 0, prevus = W.filter((w) => !w.fait), reste = prevus.filter((w) => w.k !== a.k);
      if (reste.length < prevus.length) { st.ech = reste.length; st.echEdits = Object.fromEntries(reste.map((w, j) => [n0 + 1 + j, { c: w.c, r: w.r }])); }
      else { st.ech = Math.max(0, st.ech - 1); delete st.echEdits[a.k]; }
    } else {
      if (faites >= n) st.extra = Math.max(0, st.extra - 1);   // une série en plus est faite
      delete st.edits[a.k];
      // Notée au milieu (appui perdu par le Bluetooth, rendu par la base) : la ligne prévue qu'elle consomme est
      // la prochaine du carnet, et la réserve demandée pour une série d'après suit sa série, décalée d'un rang.
      if (place < faites) {
        delete st.edits[faites];
        for (const cle of ["effort", "effortAvant"]) if (minu?.[cle]?.nom === a.nom && minu[cle].i >= place) { minu[cle].i++; ecrire("carnet:minuteur", minu); }
      }
    }
  }
  const ligne = noterAppui(d, a);
  if (auJour) { if (!a.ech && a.ts != null) Object.assign(ligne, heureDeGo(a.ts * 1000)); try { localStorage.removeItem(GO); } catch {} }
  if (auJour && !a.ech && ssActif(a.nom)) {
    const part = partenaireSuperset(a.nom), e = d.exos.find((x) => x.nom === a.nom), pExo = d.exos.find((x) => x.nom === part);
    e.ss = clefSuperset(a.nom, part); if (pExo) pExo.ss = e.ss;
  }
  if (!auJour) {
    d.type = typeReel(d); horodater(d);
    // Mémoire pleine : la séance de ce jour-là n'existe qu'ici, le temps de l'intégration. La série est retirée et
    // l'appui attend (curseur arrêté, rien de journalisé « notée ») : il sera relu quand l'écriture tiendra.
    if (!ecrireOuDire(k, { doc: d, sale: true })) {
      const e = d.exos.find((x) => x.nom === a.nom);
      for (const l of [e.series, e.ech]) if (l?.includes(ligne)) l.splice(l.indexOf(ligne), 1);
      if (e.ech && !e.ech.length) delete e.ech;
      if (!e.series.length && !e.ech && !e.note && !e.hp) d.exos = d.exos.filter((x) => x !== e);
      return "attente";
    }
    autres.set(a.jour, d);
  }
  if (auJour && pont) ecrire(NOTES, { ...lire(NOTES, {}), [a.id]: a.ts });   // le ts, pour une annulation
  journaliserMontre(`appli montre : ${quoi} notée`);
  return v;
}

// Le repos du téléphone calé sur celui de la montre (fin = ts + repos) ; déjà passé, ou sans repos : aucun.
// minu.appli : pas de fin annoncée au service worker (prevenirSW), la montre vibre elle-même.
// Un minuteur lancé au téléphone après l'appui (debut, ou fin − durée pour un minuteur gardé d'avant) est plus
// récent : il reste tel quel, avec sa notification. Sans repos en cours, l'exercice ouvert est celui que la
// vue Exercice proposerait à la fin du repos de l'appui (le partenaire d'un superset, comme le bouton « go »).
// minu.appui : l'id de l'appui, pour qu'annulerAppui arrête ce repos-là. Par le pont : `ts`, l'heure du geste
// (ms), fait le début et la fin du repos ; `effort` pose la question de la réserve (comme validerSerie). Après un
// échauffement (a.ech), le repos est marqué ech, et sans repos la suite ouverte est jugée de même.
function reposDepuisAppli(a, { ts, effort = false, bulle = false } = {}) {
  const enAttente = minu?.mode === "superset" ? minu.effort : null;   // comme validerSerie : la réserve de la première série de la paire
  const t = ts ?? a.ts * 1000;
  if (minu && !minu.appli && (minu.debut ?? minu.fin - minu.duree * 1000) > t) return;
  ouvert = a.nom; exoChoisi = null;
  // Par le pont, la fin déjà passée n'est jugée qu'après le lot de gestes (recevoirUneFois, reposDuLot).
  const fin = ts == null ? finReposAppui(a, Date.now()) : a.repos ? ts + a.repos * 1000 : null;
  // Première série d'une paire en superset validée au poignet (pas de repos, le partenaire s'enchaîne) : le même
  // écran d'enchaînement qu'après « Série faite » au téléphone, daté du geste, et la question de la réserve avec
  // lui (sans minuteur, elle n'était jamais posée ici pour cette série).
  const part = !fin && effort && !a.ech && a.jour === jour ? partenaireEnRetard(a.nom) : null;
  if (part) {
    enchainerSuperset(part, a.nom);
    minu.debut = ts; minu.appui = a.id;
    poserEffort(a); garder();
    return;
  }
  if (!fin) {
    const avant = minu;
    minu = { nom: a.nom, mode: "repos", ech: !!a.ech }; ouvert = exoGrand(); minu = avant;
    if (minu) arreterRepos();
    return;
  }
  minu = { nom: a.nom, quoi: `${bulle ? "Bulle" : "Montre"} · ${a.nom}`, cible: `repos lancé ${bulle ? "depuis la bulle" : "par la montre"}`, duree: a.repos, fin, restant: null,
           mode: "repos", impose: true, appli: true, appui: a.id };
  // Repos d'échauffement, comme cocherEchauffement : la série du même exercice suit, pas le partenaire du superset
  // (sans cela le plan renvoyé à la montre repartait du partenaire).
  if (a.ech) minu.ech = true;
  if (ts != null) { minu.debut = ts; reposDuLot = minu; }
  // Une fin déjà passée a sonné à la montre : pas une seconde fois ici (prolongé par +15, il sonnera à sa fin).
  if (effort && !a.ech && a.jour === jour) poserEffort(a);
  if (enAttente && enAttente.nom !== a.nom && serieDEffort(enAttente)?.e == null) minu.effortAvant = enAttente;
  sonne = fin <= Date.now(); garder();
}
// La question de la réserve de la série notée par l'appui a, sur le minuteur en cours (séries avec charge seulement).
function poserEffort(a) {
  const { e, mode, ci } = lignesDe(a.nom), i = e?.series?.findLastIndex((x) => x.m === a.id) ?? -1;
  if (mode === "charge" && i >= 0) minu.effort = { nom: a.nom, i, vise: ci?.rs?.[i] ?? ci?.r ?? schemaDe(a.nom).reps };
}

// Une ligne du journal de la carte « Valider depuis la montre » (même format que sw.js : 12 dernières). Les
// écritures passent l'une après l'autre : plusieurs appuis d'une intégration ne s'écrasent pas.
let fileJournal = Promise.resolve();
function journaliserMontre(quoi) {
  return fileJournal = fileJournal.then(async () => {
    try {
      const c = await caches.open("carnet-montre"), j = await c.match("journal");
      const l = j ? await j.json() : [];
      await c.put("journal", new Response(JSON.stringify([...l, { t: Date.now(), quoi }].slice(-12))));
    } catch {}
    return relireMontre();
  });
}

function majRepos() {
  // Vue Exercice à l'écran : le repos s'y vit en plein, le panneau du bas reste caché (mais la fin sonne d'ici).
  const el = $("#minuteur"), classe = (c) => { el.className = grandVu ? "minuteur" : c; };
  if (!minu) { el.className = "minuteur"; return; }
  $("#min-quoi").textContent = minu.quoi;
  majEffort();
  $("#min-cible").textContent = minu.cible || "";
  if (minu.mode === "superset") {
    classe("minuteur actif");
    $("#chrono").textContent = "sans repos";
    $("#min-jauge").style.width = "0";
    boutons(`<button data-min="repos-seul">Couper le superset</button><span></span><button data-min="stop" class="fort">OK</button>`);
    return;
  }
  if (minu.mode === "fin") {
    classe("minuteur actif");
    $("#chrono").textContent = "";
    $("#min-jauge").style.width = "0";
    boutons(`<button data-min="repos2" class="fort">Repos 2:00</button><button data-min="repos1">1:30</button><span></span><button data-min="stop">OK</button>`);
    return;
  }
  const reste = minu.restant ?? (minu.fin - Date.now()) / 1000;
  const v = Math.round(Math.abs(reste));
  $("#chrono").textContent = `${reste < 0 ? "+" : ""}${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
  $("#min-jauge").style.width = `${Math.max(0, Math.min(100, 100 * (1 - reste / minu.duree)))}%`;
  // En vue Liste, le repos tient sur une ligne (compact) : l'exercice, le chrono, Passer ; le toucher mène à l'exercice.
  classe(`minuteur actif compact ${reste <= 0 ? "fini" : ""} ${minu.restant != null ? "pause" : ""}`);
  boutons(`<button data-min="pause">${minu.restant != null ? "Reprendre" : "Pause"}</button>`
    + `<button data-min="-15">−15 s</button><button data-min="15">+15 s</button>`
    + `<button data-min="stop" class="${reste <= 0 ? "fort" : ""}">${reste <= 0 ? "Go" : "Passer"}</button>`);
  // Pendant un lot de gestes de la montre (enLot), la sonnerie attend la fin du lot : une fin passée y est déjà
  // vibrée par la montre, et le repos du lot fini est retiré après (recevoirUneFois).
  // Dans l'APK, une fin tombée page cachée (constatée page cachée, ou avant le dernier retour à l'écran ou le
  // chargement) appartient au natif : la notification du pont, ou la vibration de la montre. Elle compte comme
  // sonnée, sans sonner : le téléphone ne sonne pas une seconde fois au déverrouillage. Sauf si le natif n'a pas pu
  // notifier : service arrêté (pontFinOk), ou notifications refusées et montre absente : la page sonne, comme en v1.
  // Page à l'écran, montre présente : le pont dit si elle l'est pour la fin (sonnerSiMontreAbsente). En pause, la
  // fin est figée (restant) : rien n'a été programmé, comme en v1, et la montre ne finit jamais un repos en pause
  // (un −15 s qui épuise la pause) : le téléphone sonne toujours.
  if (reste <= 0 && !sonne && !enLot) {
    sonne = true;
    const cachee = pont && minu.restant == null && (document.hidden || minu.fin < pontVisibleA);
    if (cachee && pontFinOk && (pontNotifs || pontPresente)) pontTu = minu;
    else if (pont && pontPresente && !cachee && minu.restant == null) sonnerSiMontreAbsente();
    else sonnerFin();
    // L'écran clignote aussi : en salle, le bip se perd dans la musique.
    const f = $("#flash"); f.classList.remove("on"); void f.offsetWidth; f.classList.add("on");
  }
}

// Les cinq boutons de la réserve (0 à 4+), le chiffre en gros et un repère sous les deux bouts.
const boutonsReserve = (attr, choisi, rate = false) => [0, 1, 2, 3, 4].map((k) =>
  `<button ${attr}="${k}" class="${choisi === k ? "choisi" : ""}" aria-label="${k === 4 ? "4 ou plus" : k} en réserve"><b>${k === 4 ? "4+" : k}</b>${
    k === 0 ? `<small>${rate ? "échec" : "à fond"}</small>` : k === 4 ? "<small>facile</small>" : "<small>&nbsp;</small>"}</button>`).join("");
// La question de la réserve. Sous la cible, elle le dit : « 4 sur 6 », et 0 devient « échec ». Une série
// ratée n'est jamais lue comme un choix : sous la cible, la charge reste et la série la plus faible vise +1
// (cible, ici et au PC) ; la réserve dit en plus si c'était l'échec (0) ou un arrêt avant (1 et plus).
function questionReserve(x, ef) {
  const rate = ef?.vise && x.r < ef.vise;
  return { rate, texte: rate ? `${x.r} sur ${ef.vise} : tu étais à l'échec, ou il en restait ?` : "Combien tu aurais pu en faire de plus ?" };
}

function majEffort() {
  // « Combien tu aurais pu en faire de plus ? » (la réserve) sous le minuteur, pour la série qui vient d'être faite. Facultatif :
  // la réserve affine la cible et la récupération ; sans réponse, la série compte comme difficile.
  const el = $("#min-effort"), ef = minu?.effort;
  const x = ef ? seanceDuJour().exos.find((e) => e.nom === ef.nom)?.series?.[ef.i] : null;
  const qr = x ? questionReserve(x, ef) : null;
  const html = x ? `<span class="q">${qr.rate ? qr.texte : `Série faite : ${qr.texte.charAt(0).toLowerCase() + qr.texte.slice(1)}`}</span>
    <div class="choix">${boutonsReserve("data-effort", x.e, qr.rate)}</div>` : "";
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

function sonnerFin() {
  navigator.vibrate?.([300, 150, 300, 150, 300]);
  bip();
}
// Page à l'écran, montre présente : elle vibre seule à la fin, et le téléphone se tait, si le pont la juge présente
// pour la fin (presence().presenteFin : un message de moins de 95 s, comme pour sa notification ; pontPresente
// tient 150 s). presence() absente (APK d'avant), rejetée ou muette 2 s : le téléphone sonne, mieux deux alertes
// qu'aucune.
function sonnerSiMontreAbsente() {
  let decide = false, t = null;
  const decider = (sonner) => { if (decide) return; decide = true; clearTimeout(t); if (sonner) sonnerFin(); };
  if (typeof pont.presence !== "function") return decider(true);
  t = setTimeout(() => decider(true), 2000);
  try { pont.presence().then((x) => decider(x?.presenteFin !== true), () => decider(true)); } catch { decider(true); }
}
let acBip = null;
function bip() {
  // Trois bips courts, si le téléphone n'est pas en silencieux (la vibration, elle, passe toujours).
  try {
    const ac = (acBip ||= new (window.AudioContext || window.webkitAudioContext)());   // un seul, gardé : un par bip n'était jamais fermé
    ac.resume?.();
    [[0, 880], [0.25, 880], [0.5, 1320]].forEach(([debut, freq]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = freq;
      o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.25, ac.currentTime + debut);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + debut + 0.2);
      o.start(ac.currentTime + debut); o.stop(ac.currentTime + debut + 0.22);
    });
  } catch {}
}

// Les gestes du repos et de la vue Exercice, nommés : les boutons du téléphone et les gestes de la montre
// passent par les mêmes fonctions. Chacune rend true si elle a agi (false : geste sans objet, rien n'est fait)
// et garde le minuteur (garder) quand elle le touche. ±15 s et pause ne servent qu'au repos (mode "repos").

// ±d secondes sur le repos en cours (rattrapage du chrono uniquement : jamais mémorisé, voir reposDe).
function ajusterRepos(d) {
  if (minu?.mode !== "repos" || !Number.isFinite(d)) return false;
  if (minu.restant != null) minu.restant += d; else minu.fin += d * 1000;
  minu.duree = Math.max(15, minu.duree + d);
  if ((minu.restant ?? (minu.fin - Date.now()) / 1000) > 0) sonne = false;
  garder(); return true;
}
// Pause à l'instant t (l'heure du geste) : le restant est figé.
function pauseRepos(t = Date.now()) {
  if (minu?.mode !== "repos" || minu.restant != null) return false;
  minu.restant = (minu.fin - t) / 1000;
  garder(); return true;
}
function reprendreRepos(t = Date.now()) {
  if (minu?.mode !== "repos" || minu.restant == null) return false;
  minu.fin = Math.round(t + minu.restant * 1000); minu.restant = null;   // en ms entières (le restant est à virgule)
  garder(); return true;
}
// « Go » / « Passer » / « Sans repos » de la vue Exercice : le repos s'arrête, l'exercice proposé s'ouvre.
// L'heure de « Go » (ou « Passer ») touché au téléphone : le début de la série suivante, notée avec elle (champ go). Sans elle,
// le rapport comptait la durée de la série dans le repos. La montre et la bulle l'envoient aussi (geste « passer », à son heure).
const GO = "carnet:go";
const partir = () => ecrire(GO, Date.now());
function heureDeGo(t = Date.now()) {
  const a = lire(GO);
  return a && a <= t && t - a < 15 * 60000 && (jourDeTs(a) === jour || jour < aujourdhui()) ? { go: new Date(a).toTimeString().slice(0, 8) } : {};
}
function passerRepos() {
  if (minu?.mode !== "repos" && minu?.mode !== "fin") return false;
  ouvert = exoGrand(); choisie = null; exoChoisi = null; arreterRepos();
  return true;
}
// Les flèches de la vue Exercice : l'exercice suivant (1) ou précédent (-1) de ceux qui ont encore des séries,
// depuis `depuis` (l'exercice proposé, celui de la montre ; au téléphone, celui affiché, qui peut être fini : alors
// le premier après lui, ou avant lui, dans l'ordre de la séance). Le choix fait dans la Liste est oublié.
function changerExo(sens, depuis = exoGrand()) {
  if (sens !== 1 && sens !== -1) return false;
  const tous = exosAffiches(seanceDuJour()), suite = tous.filter(resteSeries), i = suite.indexOf(depuis);
  if (!suite.length) return false;
  exoChoisi = null; oublierChoixSuivant();
  if (i >= 0 || !tous.includes(depuis)) ouvert = suite[(i + (sens === 1 ? 1 : suite.length - 1)) % suite.length];
  else {
    const j = tous.indexOf(depuis), apres = suite.filter((n) => tous.indexOf(n) > j), avant = suite.filter((n) => tous.indexOf(n) < j);
    ouvert = sens === 1 ? apres[0] ?? suite[0] : avant.at(-1) ?? suite.at(-1);
  }
  choisie = null;
  return true;
}
// « + une série » : une ligne prévue de plus pour l'exercice (le repos continue).
function uneSerieDePlus(nom) {
  if (!nom || !exosAffiches(seanceDuJour()).includes(nom)) return false;
  lignesDe(nom).st.extra++;
  return true;
}
// « + une série » sur un exercice fini montré pour être corrigé (vue Exercice, ou son menu ⋯) : hors repos, il repart
// et devient l'exercice à faire ; pendant un repos, il vient ensuite, devant l'exercice choisi pour la suite (avant le
// 2026-12-10, la série ajoutée n'avait aucun bouton pour être faite).
function plusDeFini(nom) {
  const fini = !!nom && !resteSeries(nom);
  if (!uneSerieDePlus(nom)) return false;
  if (fini) refaireEnsuite(nom);
  return true;
}
// Un exercice fini ou arrêté a de nouveau des séries : c'est lui qu'on fait, tout de suite ou après le repos en cours.
function refaireEnsuite(nom) {
  if (!minu) ouvert = nom;
  else if (minu.mode !== "superset") choisirSuivant(nom);
}
// La réserve (0 à 4+) de la série i de l'exercice.
function noterReserve(nom, i, e, { signaler = true } = {}) {
  const x = seanceDuJour().exos.find((z) => z.nom === nom)?.series?.[i];
  if (!x || !Number.isInteger(e) || e < 0 || e > 4) return false;
  // La charge de la prochaine série prévue, telle qu'elle sera proposée : une ligne réglée à la main garde la sienne,
  // et l'autorégulation ne s'y applique pas (le toast annonçait alors une hausse qui n'avait pas lieu).
  const suite = () => (i === 0 ? lignesDe(nom).L.find((l) => !l.fait)?.c ?? null : null);
  const avant = suite();
  x.e = e; delete x.nc; sauver();
  if (minu) garder();
  // La réserve de la première série recale les suivantes (autoregulation) : dit discrètement.
  const apres = suite();
  if (signaler && apres != null && avant != null && apres !== avant)
    toast(`${nom} : ${apres > x.c ? `${e === 4 ? "4+" : e} en réserve, un cran de plus` : "échec sous la cible, un cran de moins"} → ${kg(apres)} kg pour la suite`);
  return true;
}
// La ligne (série ou échauffement) de la séance d (celle du jour, sauf autre) notée par l'appui id (marque
// m === id), ou null. La dernière qui le porte : après une série retirée au téléphone, une ligne décalée garde l'id d'un rang que la
// montre a refait depuis (verdictAppui), et c'est ce dernier appui que la montre annule ou corrige.
function ligneDAppui(id, d = seanceDuJour()) {
  for (const e of d.exos) {
    const ech = !e.series?.some((x) => x.m === id), l = ech ? e.ech : e.series, i = l?.findLastIndex((x) => x.m === id) ?? -1;
    if (i >= 0) return { e, ech, l, i };
  }
  return null;
}
// L'appui id est le dernier noté de son exercice : aucune ligne marquée après lui (après un échauffement, aucune
// série marquée). Une série notée ensuite au téléphone ne compte pas. La montre n'annule que son dernier geste ;
// un appui plus ancien décalerait les rangs (et les id) de ceux qui l'ont suivi.
function dernierAppui(id, d = seanceDuJour()) {
  const x = ligneDAppui(id, d);
  return !!x && !(x.ech ? [...x.l.slice(x.i + 1), ...(x.e.series || [])] : x.l.slice(x.i + 1)).some((y) => y.m);
}
// L'annulation d'un appui d'un autre jour j (lot de gestes lu le lendemain), faite à l'heure `quand` (ms) : elle
// est gardée dans les annulés de ce jour-là, pour que la copie de l'appui rendue par la base n'y soit pas notée ;
// et la série, si l'appui du même lot l'a déjà notée dans la séance de ce jour, en est retirée (séance réécrite « à
// envoyer »). Même règle qu'aujourd'hui : seulement le dernier appui de son exercice. Rien ne touche la séance du
// jour, ni son repos. Rend true si une série a été retirée.
function annulerAppuiAutreJour(id, j, quand) {
  const autres = pontDiffere?.autres ?? new Map(), d = seancePourAppui(j, autres), x = d ? ligneDAppui(id, d) : null;
  if (x && !dernierAppui(id, d)) return false;
  ecrireOuDire(ANNULES_DE + j, [...lire(ANNULES_DE + j, []), { id, ts: x ? x.l[x.i].mt ?? null : null, avant: quand }]);
  if (!x) return false;
  x.l.splice(x.i, 1);
  if (x.ech && !x.e.ech.length) delete x.e.ech;
  if (!x.e.series.length && !x.e.ech?.length && !x.e.note && !x.e.hp) d.exos = d.exos.filter((z) => z !== x.e);
  d.type = typeReel(d); horodater(d);
  if (!ecrireOuDire(`carnet:seance:${j}`, { doc: d, sale: true })) return false;   // pas réécrite : rien d'annulé, et c'est dit
  autres.set(j, d);
  journaliserMontre(`appli montre : ${x.e.nom} annulée (${j})`);
  synchroniserApresLot();
  return true;
}
// Un appui de l'appli montre annulé : la série (ou l'échauffement) qu'il a notée est retirée de la séance du
// jour, les réglages des lignes suivantes décalés comme retirerSerie, l'exercice resté vide retiré, et le repos
// lancé par cet appui arrêté. La ligne prévue que l'appui avait consommée (appliquerAppui) revient au plan :
// l'échauffement prévu (st.ech), la série en plus (st.extra) et la charge réglée (st.edits, la série retirée
// telle qu'elle était, si c'était la dernière de l'exercice : les lignes prévues gardent alors leur rang, sans
// décalage). L'appui annulé (id et ts) est gardé pour la journée : rendu plus tard par la base,
// il n'est pas noté ; la série refaite (même id, autre ts) l'est. Puis l'état complet repart à la montre (plan
// forcé), `fait` remis à null avant tout envoi s'il visait cet appui. Le geste « annuler » de la montre n'y
// arrive que pour le dernier appui noté de l'exercice (dernierAppui).
function annulerAppui(id) {
  const x = ligneDAppui(id);
  if (!x) return false;
  const s = seanceDuJour(), { e, ech, l, i } = x;
  if (pontFait === id) pontFait = null;
  const [ligne] = l.splice(i, 1);
  if (pont) ecrireOuDire(ANNULES, [...lire(ANNULES, []), { id, ts: ligne.mt ?? lire(NOTES, {})[id] ?? null }]);
  let effort = false;
  const { st, n } = lignesDe(e.nom);
  // L'échauffement annulé redevient prévu, à son rang, tel qu'il était ; ceux prévus après lui gardent leurs valeurs.
  if (ech) { st.echEdits[e.ech.length] = { c: ligne.c, r: ligne.r }; st.ech++; if (!e.ech.length) delete e.ech; }
  else {
    if (e.series.length >= n) st.extra++;   // la série en plus qu'il avait faite est de nouveau à faire
    // Une série notée ensuite au téléphone : décalé comme retirerSerie. Sinon, la ligne prévue de son rang revient.
    if (i < e.series.length) decaler(e.nom, i, -1); else st.edits[i] = { c: ligne.c, r: ligne.r };
    // La réserve demandée suit sa série ; si c'est celle-ci, la question tombe.
    const ef = minu?.effort;
    const avantEf = JSON.stringify([minu?.effort, minu?.effortAvant]);
    recalerEfforts(e.nom, i);
    if (JSON.stringify([minu?.effort, minu?.effortAvant]) !== avantEf) effort = true;
  }
  if (!e.series.length && !e.ech?.length && !e.note && !e.hp) s.exos = s.exos.filter((z) => z !== e);
  choisie = null;
  if (minu?.appui === id) arreterRepos(); else if (effort) garder();
  sauver();
  journaliserMontre(`appli montre : ${e.nom} annulée`);
  envoyerEtatPont();
  return true;
}

function clicMinuteur(ev) {
  const efA = ev.target.closest("[data-effort-avant]");
  if (efA && minu?.effortAvant) {
    delete minu.corrige;
    const fait = noterReserve(minu.effortAvant.nom, minu.effortAvant.i, Number(efA.dataset.effortAvant));
    navigator.vibrate?.(20);
    return dessiner();
  }
  const ef = ev.target.closest("[data-effort]");
  if (ef && minu?.effort) {
    delete minu.corrige;
    const fait = noterReserve(minu.effort.nom, minu.effort.i, Number(ef.dataset.effort));   // garde le minuteur
    if (fait) dessiner();
    navigator.vibrate?.(20);
    return fait || garder();
  }
  const b = ev.target.closest("[data-min]");
  if (!b && minu && $("#minuteur").classList.contains("compact")) { allerAuRepos(); dessiner(); return; }
  if (!b || !minu) return;
  const a = b.dataset.min;
  // Comme « Go / Passer » de la vue Exercice : l'exercice proposé s'ouvre (après une paire de superset, la ligne
  // compacte laissait sinon l'autre exercice de la paire, et l'ordre s'inversait).
  if (a === "stop") {
    const repos = minu.mode === "repos";
    if (repos) partir();
    const fait = passerRepos() || arreterRepos();
    // « Go » (ou « Passer ») depuis la Liste ou un autre onglet : l'écran de la série, pour la faire puis la valider. La ligne
    // disparaissait sans rien ouvrir (2026-12-27).
    if (repos && !grandVu && exoGrand()) { allerAuRepos(); dessiner(); }
    return fait;
  }
  if (a === "repos-seul") {   // débrancher le superset pour la séance et faire un repos normal
    const from = minu.ssFrom, partner = minu.nom;
    if (from && partner) couperSuperset(from, partner, true);
    reposDuPremier();   // la série qui vient d'être faite reste à dire (« Ta série N »)
    return envoyerPlanPont();   // ssOn a changé : bit superset et ordre des étapes (pas de dessiner() ici)
  }
  if (a === "repos2" || a === "repos1") {
    minu = { ...minu, mode: "repos", quoi: `Repos avant l'exercice suivant`, cible: "", duree: a === "repos2" ? 120 : 90, debut: Date.now() };
    minu.fin = Date.now() + minu.duree * 1000; sonne = false;
    return garder();
  }
  if (a === "pause") return minu.restant != null ? reprendreRepos() : pauseRepos();
  ajusterRepos(Number(a));
}
$("#minuteur").addEventListener("click", clicMinuteur);

// ═══════════════════════════════════════════ Vue Exercice

// L'écran principal de la séance : un exercice à la fois, toute la page au-dessus de la barre d'onglets. Elle
// s'affiche dès qu'il reste une série à faire (ou qu'un repos est en cours) et que la vue choisie est « exercice » ;
// le bouton ☰ mène à la Liste des cartes, toucher une carte en revient. Pensée aussi pour une fenêtre réduite :
// toute la page sert de jauge, elle se remplit pendant le repos et clignote en vert à la fin, visible du coin de
// l'œil. Les boutons sont ceux de l'appli (data-pm, data-cocher, data-effort, data-min) : une série notée ici est
// une série comme une autre. Quatre états : repos, fini (le repos est écoulé), serie (à faire, réglage et
// validation), fin (dernier exercice de la séance). Entre deux exercices, pas d'arrêt : finExercice lance le
// repos et l'écran passe au suivant.

// La vue Exercice est à l'écran : onglet Séance, vue « exercice », une clé posée (sinon l'accueil la demande), et
// quelque chose à y faire : une série, ou un repos (ou une fin d'exercice) en cours. Un jour excusé montre la Liste.
function vueExercice() {
  if (onglet !== "seance" || vue !== "exercice" || !cle) return false;
  if (minu) return true;
  return !seanceDuJour().excuse && !!exoAffiche();
}
// L'exercice montré : celui touché dans la Liste pendant le repos (consultation) ; sinon celui touché dans la Liste
// s'il est fini (on vient le revoir ou le corriger) et que rien n'en impose un autre (repos, enchaînement de
// superset) ; sinon celui à faire (exoGrand, que suit aussi la montre).
function exoAffiche() {
  const vu = consultation();
  if (vu) return vu;
  if (exoChoisi && !minu && exosAffiches(seanceDuJour()).includes(exoChoisi) && (doc?.fin || !resteSeries(exoChoisi))) return exoChoisi;
  return exoGrand();
}
// Pendant un repos, la fin d'un exercice ou l'enchaînement d'un superset, l'exercice touché dans la Liste s'ouvre toujours,
// le repos courant toujours : « Retour au repos » (ou « au superset ») y ramène. Il n'a son écran à part que si l'écran en
// cours ne le montre pas déjà. Le choix tient à ce minuteur-là, le même objet minu (pause et ±15 s le modifient en
// place) : « Go », la fin du repos ou un nouveau repos ramènent à l'exercice à faire.
let consulte = null;
function consultation() {
  if (!consulte || !minu || consulte.minu !== minu) return null;
  return exosAffiches(seanceDuJour()).includes(consulte.nom) ? consulte.nom : null;
}
// Une carte de la Liste touchée. Séance terminée : un exercice avec des séries faites s'ouvre pour être corrigé. Sans
// rien de fait, ou un jour excusé, il n'y a rien à montrer : plutôt que rien, on dit quoi faire.
function ouvrirCarte(nom) {
  const s = seanceDuJour();
  if ((s.excuse || (s.fin && !seriesNotees(nom))) && resteSeries(nom)) {
    toast(s.fin ? "Séance terminée : « Reprendre » pour rouvrir cet exercice" : "Jour excusé : décoche le motif pour noter une série", false);
    return false;
  }
  allerExercice(nom);
  return true;
}
// Un exercice touché (carte de la Liste, ajout) : il devient l'exercice à faire seulement s'il lui reste des séries ;
// fini, il est montré pour être corrigé sans déplacer l'exercice à faire (ni le plan de la montre).
function allerExercice(nom) {
  finAConfirmer = false;   // la question « Fin de séance ? » ne reste pas en attente derrière un autre écran
  // Pendant un repos, un exercice auquel il reste des séries est choisi pour la suite, comme « Exercices » à la
  // montre : le plan le met en tête, la montre l'annonce pendant le repos puis passe dessus (demande de Bruce du
  // 2026-12-07 : « quand je rentre dans un nouvel exo sur mon app mobile je voudrais que ma montre affiche aussi cet
  // exo »). Un exercice fini ne change rien à la suite, ni aucun exercice pendant un enchaînement de superset.
  if (minu && minu.mode !== "superset" && resteSeries(nom) && !seanceDuJour().fin) choisirSuivant(nom);
  // Son écran à part, sauf si l'écran en cours est déjà le sien (une paire de superset y pose deux questions, sans
  // montrer de séries). Avant le 2026-12-10, la carte de l'exercice qui venait de finir ramenait au suivant, et toutes les
  // cartes ramenaient à la question de la réserve tant qu'on n'y avait pas répondu.
  consulte = null;
  const dejaMontre = exoDuTitre() === nom;
  if (minu && !dejaMontre) consulte = { nom, minu };
  exoChoisi = minu ? null : nom;   // avec un minuteur, il ressortirait après « Go »
  if (!minu && resteSeries(nom)) { ouvert = nom; oublierChoixSuivant(); }
  vueAuto = false; vue = "exercice"; ecrire("carnet:vue", { vue, jour });
  ecranChangeA = Date.now();   // un second appui sur la carte tomberait dans la vue qui vient de s'ouvrir
}
// L'exercice choisi à la montre (« Exercices ») : le téléphone se place dessus, comme si on l'avait touché ici (demande
// de Bruce du 2026-12-07 : « si je sélectionne un autre exo sur ma montre, même si je ne l'ai pas commencé, l'app
// mobile se place dessus »). Une consultation ou un exercice fini ouvert au téléphone lui cèdent, et la Liste passe à
// la vue Exercice ; un autre onglet (Santé, Progrès, Musique) n'est pas quitté : on n'arrache pas l'écran qu'on lit.
function suivreChoixMontre() {
  consulte = null; exoChoisi = null; finAConfirmer = false;
  if (onglet === "seance" && vue !== "exercice") { vueAuto = false; vue = "exercice"; ecrire("carnet:vue", { vue, jour }); }
}
// La ligne de repos des autres onglets (et de la Liste) : l'écran du repos, dans l'onglet Séance.
function allerAuRepos() {
  if (onglet !== "seance") { onglet = "seance"; window.scrollTo(0, 0); }
  // Revenir au repos ne choisit rien : allerExercice(minu.nom) ferait de l'exercice du repos le suivant, devant le
  // partenaire d'un superset ou le choix fait à la montre.
  finAConfirmer = false; consulte = null; exoChoisi = null;
  vueAuto = false; vue = "exercice"; ecrire("carnet:vue", { vue, jour });
  ecranChangeA = Date.now();
}
function allerListe() { vueAuto = false; vue = "liste"; exoChoisi = null; ecrire("carnet:vue", { vue, jour }); }
// ☰ et « Voir la séance » : l'entrée d'historique de la vue Exercice est retirée (history.back), et c'est son popstate
// qui mène à la Liste ; sans elle, directement.
function quitterExercice() {
  if (history.state?.exercice) history.back();
  else { allerListe(); dessiner(); }
}
// Le geste « retour » du téléphone ramène de la vue Exercice à la Liste au lieu de quitter l'appli : dessiner()
// pose une entrée { exercice: 1 } dès que la vue est à l'écran. Sur un autre onglet, le retour ne change pas la vue.
function retourHistorique() {
  if (onglet === "seance" && grandVu && !history.state?.exercice) { allerListe(); dessiner(); }
}
addEventListener("popstate", retourHistorique);

const resteSeries = (nom) => lignesDe(nom).L.some((l) => !l.fait);
const seriesNotees = (nom) => { const e = doc?.exos?.find((x) => x.nom === nom); return (e?.series?.length || 0) + (e?.ech?.length || 0); };
// Le choix de la montre tant qu'il tient (aucune série de l'exercice notée depuis), sinon null.
function choixSuivant() {
  if (suivantChoisi === undefined) suivantChoisi = lire(cleSuivant(), null);
  return suivantChoisi && seriesNotees(suivantChoisi.nom) === suivantChoisi.n ? suivantChoisi.nom : null;
}
function choisirSuivant(nom) { suivantChoisi = { nom, n: seriesNotees(nom) }; ecrire(cleSuivant(), suivantChoisi); }
// Un choix fait au téléphone (flèches, carte touchée) remplace celui de la montre : sans cela il primait sur tout,
// et ni ‹ › ni les cartes ne répondaient tant qu'aucune série de l'exercice choisi n'était notée.
function oublierChoixSuivant() { if (choixSuivant()) { suivantChoisi = null; ecrire(cleSuivant(), null); } }
// « Fin de séance » (Liste, ou la montre) : on s'arrête là pour aujourd'hui. Le repos s'arrête, la séance est marquée
// terminée (heure gardée, sauvée) : plus rien n'est proposé, ni au téléphone ni à la montre (plan vide, fin: 1). Les
// séries prévues non faites ne sont pas notées ; rien d'autre ne change. « Reprendre » annule. quand : l'heure de fin
// (celle du geste de la montre, qui peut être lu bien après).
function terminerSeance(quand = Date.now()) {
  const s = seanceDuJour();
  if (s.fin) return false;
  s.fin = quand; suivantChoisi = null; ecrire(cleSuivant(), null);
  if (minu) arreterRepos();
  sauver();
  try { annoncerTrophees(listeTrophees()); } catch (e) { console.warn("trophées", e); }
  return true;
}
// « Voir le détail » de l'écran de fin : le bilan (sous les cartes des exercices) est amené à l'écran.
function versBilan() { setTimeout(() => document.querySelector(".bilan")?.scrollIntoView?.({ block: "start" }), 50); }
function reprendreSeance() { delete seanceDuJour().fin; finAConfirmer = false; sauver(); }
let finAConfirmer = false;   // « Fin de séance » touché une fois : la Liste demande confirmation
// L'exercice à faire ensuite : le partenaire d'un superset après le repos de la paire, sinon celui en
// cours tant qu'il lui reste des séries, sinon le suivant de la séance. null : tout est fait.
function exoGrand() {
  if (doc?.fin) return null;                       // séance terminée : plus rien à proposer
  // L'enchaînement d'un superset, tant qu'il reste une série au partenaire : sa dernière série a pu arriver d'ailleurs
  // (appui de la montre relevé de la base après « Série faite » ici), et le suivre encore ne proposait plus rien.
  if (minu?.mode === "superset" && resteSeries(minu.nom)) return minu.nom;
  const liste = exosAffiches(seanceDuJour()), base = minu?.nom || ouvert;
  const choix = choixSuivant();
  if (choix && liste.includes(choix) && resteSeries(choix)) return choix;
  const part = base && ssActif(base) ? partenaireSuperset(base) : null;
  if (minu?.mode === "repos" && !minu.ech && part && liste.includes(part) && resteSeries(part)) return part;
  if (base && liste.includes(base) && resteSeries(base)) return base;
  if (part && liste.includes(part) && resteSeries(part)) return part;
  // L'exercice en cours est fini : le premier du programme auquel il reste des séries. Un exercice sauté (machine
  // prise, ›) revient donc tout de suite, et non après tous les autres, où il se faisait oublier.
  return liste.find(resteSeries) || null;
}
// Un enchaînement de superset vers un partenaire qui n'a plus de série n'a plus d'objet : arrêté, la suite ouverte
// (dessiner ; sans cela l'écran restait sur « enchaîne » et, avant le 2026-12-02, planMontre levait à chaque dessin :
// plus aucun plan ne partait vers la montre).
function arreterEnchainementFini() {
  if (minu?.mode !== "superset" || resteSeries(minu.nom)) return;
  ouvert = exoGrand(); arreterRepos();
}
// Le partenaire qu'on allait enchaîner est arrêté ou remplacé : le premier de la paire prend son repos normal, et la
// réserve de sa série reste demandée.
function reposDuPremier() {
  const de = minu.ssFrom || minu.nom, ef = minu.effort;
  lancerRepos(de, `${de} · repos`, "");
  if (ef) { minu.effort = ef; garder(); }
}
function etatGrand() {
  if (!minu || minu.mode === "superset") return "serie";
  if (minu.mode === "fin") return "fin";
  return (minu.restant ?? (minu.fin - Date.now()) / 1000) > 0 ? "repos" : "fini";
}
// La prochaine série de l'exercice, échauffement d'abord.
function aFaire(nom) {
  const { L, W, k0, mode, pas } = lignesDe(nom), w = W.find((x) => !x.fait);
  return { l: w || L.find((x) => x.k === k0), ech: !!w, mode, pas };
}
const cibleTxt = (nom) => { const { l, mode } = aFaire(nom); return !l ? "" : mode === "charge" ? `${chargeTxt(l.c)} × ${l.r}` : serieTxt(nom, l.c, l.r); };

// La valeur d'un réglage, à taper au clavier entre ses − / + : data-champ la branche sur l'écouteur « change » (la
// ligne .ls donne l'exercice et la série). Charge vide = poids du corps.
const champValeur = (champ, l, mode) => champ === "c"
  ? `<input data-champ="c"${kg(l.c).length > 4 ? ` class="long"` : ""} inputmode="decimal" enterkeyhint="done" value="${l.c ? kg(l.c) : ""}" placeholder="${l.c == null ? "?" : "pdc"}" aria-label="charge en kg">`
  : `<input data-champ="r" inputmode="numeric" enterkeyhint="done" value="${l.r}" aria-label="${mode === "duree" ? "secondes" : "répétitions"}">`;
// Un champ data-champ dans el a le doigt (clavier ouvert) : el n'est pas réécrit, la saisie serait perdue.
const saisieDans = (el) => { const a = document.activeElement; return !!(a?.dataset?.champ || a?.id === "note-bilan") && !!el.contains(a); };

// Les − / + de la prochaine série : .ls et data-ligne les branchent sur les mêmes gestes que la carte.
function reglageGrand(nom) {
  const { l, ech, mode, pas } = aFaire(nom);
  if (!l) return "";
  const pm = (champ, unite, pasTxt) => `<div class="g-pm"><button data-pm="${champ}" data-d="-1" aria-label="moins ${pasTxt}">−</button>
    <span class="g-val">${champValeur(champ, l, mode)}<small>${unite}</small></span><button data-pm="${champ}" data-d="1" aria-label="plus ${pasTxt}">+</button></div>`;
  // Une série avec charge : la charge se règle, les répétitions sont un objectif (elles se diront après, ecranDire). Un
  // échauffement, une tenue ou un exercice sans charge n'ont pas cet écran : ce qui est affiché est noté, donc se règle.
  const apres = mode === "charge" && !ech;
  return `<div class="ls g-ligne${apres ? " g-avant" : ""}" data-ligne="${l.k}" data-nom="${esc(nom)}" ${ech ? 'data-ech="1"' : ""}>
    ${apres ? `<div class="g-mets"><small class="g-mot">${l.c === 0 ? "Lest" : "Mets"}</small>${pm("c", "kg", `${kg(pas)} kg`).replace('placeholder="pdc"', 'placeholder="0"')}</div>
      <div class="g-vise"><small class="g-mot">Vise</small><b>${l.r}</b><small>répétition${l.r > 1 ? "s" : ""}</small></div></div>` : `${mode === "charge" ? pm("c", l.c === 0 ? "" : "kg", `${kg(pas)} kg`) : ""}${pm("r", mode === "duree" ? "s" : "rép.", mode === "duree" ? "5 secondes" : "une répétition")}</div>`}`;
}

// La charge dessinée à côté du réglage : pile de plaques, râtelier d'haltères, ou échelle de répétitions au poids du corps.
// Seulement sur un écran assez haut (720 px, index.html) : en fenêtre réduite, les − / + suffisent.
function pileGrand(nom) {
  // Police agrandie et pas assez de hauteur : les − / + seuls, comme sur un écran court (index.html, 720 px).
  if (police > 1.1 && window.innerHeight < 720 * police) return "";
  const n = window.innerHeight < 860 ? 7 : CRANS;   // sept crans de 44 px plutôt que neuf de 33 sur un téléphone moyen
  const { l, mode, pas } = aFaire(nom), { der } = lignesDe(nom);
  if (!l || mode !== "charge" || l.c == null) return "";
  const repere = der ? jj(der.jour) : "", haut = der ? Math.max(0, ...der.series.map((x) => x[0] ?? 0)) : null;
  if (l.c === 0) return echelle({ r: l.r, ref: haut === 0 ? Math.max(...der.series.map((x) => x[1])) : null, repere, n });
  const halteres = nom.toLowerCase().includes("haltères") || HALTERES.has(nom);
  return pile({ c: l.c, pas, ref: haut || null, repere, max: halteres ? PLAFONDS["haltères"] : Infinity, halteres, n });
}
// Un cran (charge) ou un barreau (répétitions) touché : la série à faire, comme au champ.
function reglerCran({ cran, barreau }) {
  const nom = exoAffiche(), { l, ech } = nom ? aFaire(nom) : {}, v = Number(cran ?? barreau);
  if (l && v > 0) regler(nom, l.k, ech, cran != null ? "c" : "r", v);
  dessiner();
}

// Les pastilles des séries de l'exercice, échauffements d'abord : faite (fond vert, « 52×6 », « @2 » si la réserve
// est notée), prochaine (entourée), prévue (pointillés). La tâche qui suit les branche (data-pastille).
function pastillesGrand(nom, compact = false) {
  const { L, W, k0 } = lignesDe(nom), k0e = W.findIndex((w) => !w.fait), ech = k0e >= 0;
  const p = (l, e) => {
    const cls = l.fait ? "fait" : (e ? l.k === k0e : !ech && l.k === k0) ? "prochaine" : "prevue";
    return `<button class="${cls}" data-pastille="${l.k}" data-pn="${esc(nom)}" ${e ? 'data-ech="1"' : ""} aria-label="${e ? "Échauffement" : `Série ${l.k + 1}`}">${e ? "éch. " : ""}${serieTxt(nom, l.c, l.r, l)}</button>`;
  };
  return `<div class="g-pastilles${compact ? " compact" : ""}">${W.map((l) => p(l, true)).join("")}${L.map((l) => p(l, false)).join("")}</div>`;
}

// Les infos d'un exercice sous son titre : la dernière fois, la cible (ou « ne compte pas »), le record, le mémo.
// La consigne de l'exercice en une phrase. Les chiffres sont juste dessous (Mets, Vise) : « 4×6 tenu → un cran : 32,5 kg,
// vise 4×5-6 » les répétait dans un langage à apprendre. Les cas qui demandent plus qu'un chiffre gardent leur texte.
// nom : pour dire la charge recalée après la première série (autorégulation), qui contredisait « même charge que la dernière fois ».
function consigne(ci, der, sc, nom = null) {
  const haut = der ? Math.max(0, ...der.series.map((x) => x[0] ?? 0)) : 0;
  const a = nom && chargeRecalee(nom), nb = Math.min(ci.rs?.length ?? sc.series, (nom && quotaCourt(nom)) || 99);
  if (a) return a.c > a.de ? `${kg(a.c)} kg pour la suite, un cran de plus : la première série était facile` : `${kg(a.c)} kg pour la suite, un cran de moins : la première série était trop lourde`;
  if (/trop d'un coup/.test(ci.texte)) return `même charge, ${ci.rs[0]} répétitions par série : le cran suivant serait trop gros d'un coup`;
  const nr = der?.nc?.length;
  if (nr && /sans réponse/.test(ci.texte)) return `même charge : ${nr} série${nr > 1 ? "s" : ""} sans réponse la dernière fois, dis tes répétitions après chacune`;
  if (ci.sens === "monte") return `${kg(ci.c)} kg au lieu de ${kg(haut)} : tu as réussi la dernière fois`;
  if (ci.sens === "baisse") return `${kg(ci.c)} kg au lieu de ${kg(haut)} : c'était trop lourd la dernière fois`;
  if (ci.sens === "decharge") return `séance légère à ${kg(ci.c)} kg, sans forcer : pas de progrès sur les 3 dernières`;
  if (ci.sens === "reprise") return `${kg(ci.c)} kg au lieu de ${kg(haut)}, ${nb} série${nb > 1 ? "s" : ""} : ${joursDepuis(der.vu ?? der.jour)} jours sans cet exercice, on reprend en douceur`;
  if (ci.sens === "premiere") return `première fois : choisis une charge que tu pourrais soulever ${sc.reps + 2} ou ${sc.reps + 3} fois, et arrête-toi à ${sc.reps}`;
  if (ci.sens === "garde" && !/haltères les plus lourds/.test(ci.texte)) return der.series.length < nb ? `même charge que la dernière fois, en faisant les ${nb} séries` : "même charge que la dernière fois";
  return ci.texte;
}
// La charge que l'autorégulation propose encore pour la série à faire : { de, c }, ou null (rien de recalé, ou réglée à la main).
function chargeRecalee(nom) {
  const { L, ci, pas, mode } = lignesDe(nom), f = L[0], l = L.find((x) => !x.fait);
  if (mode !== "charge" || !f?.fait || !l) return null;
  const c = autoregulation(nom, f, ci?.rs?.[0] ?? schemaDe(nom).reps, pas, ["decharge", "reprise"].includes(ci?.sens));
  return c != null && c === l.c ? { de: f.c, c } : null;
}
function infosGrand(nom, s) {
  const { der, ci } = lignesDe(nom), rec = ctx?.records?.[nom], mm = memo(nom);
  const hp = horsProg(s, s.exos.find((e) => e.nom === nom));
  return [
    `<div class="g-der">${der ? `la dernière fois : ${esc(formatSeries(der.series))} · ${jj(der.jour)}` : "pas encore d'historique"}${
      ordreChange(nom) ? "" : rec?.charge ? `<span class="g-sep"> · </span><span class="g-record">record ${kg(rec.charge)} kg</span>` : rec?.reps ? `<span class="g-sep"> · </span><span class="g-record">record ${rec.reps} reps</span>` : ""}</div>`,
    hp ? `<div class="g-info">→ pas compté aujourd'hui : l'objectif ne bougera pas</div>`
      : ci ? `<div class="g-info ${ci.decharge ? "decharge" : ""}">→ ${esc(consigne(ci, der, schemaDe(nom), nom))}</div>` : "",
    ordreChange(nom) ? `<button class="g-ordre" data-hp>Après ${esc(ordreChange(nom))}, même muscle : ne pas compter dans mes progrès ?</button>` : "",
    mm ? `<div class="g-memo">Réglage : ${esc(mm)}</div>` : "",
  ].join("");
}

// L'écran du repos parle d'un seul exercice à la fois (audit d'ergonomie du 2026-12-08 : le titre annonçait déjà le
// suivant pendant que les pastilles, la question de la réserve et « + une série » parlaient de celui qui venait de
// finir, et la réserve de la dernière série se perdait à la première série du suivant). Deux temps :
// 1. la réserve d'une série d'un autre exercice que celui à faire reste à donner (dernière série d'un exercice, paire
//    de superset) : l'écran est celui de la série jugée, la question en grand, « Ensuite » en une ligne. Répondre, ou
//    « Sans réponse », passe au temps 2 ;
// 2. sinon : l'écran de l'exercice à faire (titre, pastilles, cible et mémo s'il change, réglage, « Série N faite »).
// Une série se dit après l'avoir faite (2026-12-28, demande de Bruce : « si je dois mettre les poids que j'ai faits, ou c'est
// pour la prochaine »). La charge se choisit avant, les répétitions et la réserve se disent après, et chaque écran ne
// parle que d'une série. « J'ai fini » la note tout de suite avec l'objectif (la montre et la bulle n'y voient aucune
// différence) ; cet écran la corrige. aDire : le champ de minu (« effortAvant », la première d'une paire de superset,
// puis « effort ») dont la série attend ; null une fois la réserve donnée, ou « Continuer » (ef.dit).
function aDire() {
  if ((minu?.mode !== "repos" && minu?.mode !== "fin") || consultation()) return null;
  if (minu.corrige && serieDEffort(minu[minu.corrige])) return minu.corrige;
  return ["effortAvant", "effort"].find((cle) => { const x = serieDEffort(minu[cle]); return x && x.e == null && !minu[cle].dit; }) || null;
}
function dite() { const cle = aDire(); if (!cle) return; const x = serieDEffort(minu[cle]); if (x?.nc) { delete x.nc; sauver(); } minu[cle].dit = true; delete minu.corrige; garder(); }
// Les répétitions proposées : douze cases, l'objectif vers le milieu (on en fait plus souvent moins que plus). « moins » et
// « plus », aux deux bouts, montrent les suivantes : avant, une série arrêtée à 3 sur 12 ne pouvait pas se dire. de : la
// première montrée (page choisie), sinon celle qui laisse voir la série notée.
function choixReps(r, vise, de = null) {
  if (de == null) { de = Math.max(1, (vise ?? r) - 7); if (r < de) de = r - 5; else if (r > de + 9) de = r - 9; }
  if (de <= 2) return Array.from({ length: 11 }, (_, i) => i + 1);   // rien en dessous : pas de « moins »
  return Array.from({ length: 10 }, (_, i) => de + i);
}
function boutonsReps(x, ef) {
  const l = choixReps(x.r, ef.vise, ef.de), page = (sens, mot, dit) => `<button class="d-page" data-dire-page="${sens}" aria-label="${dit}">${mot}</button>`;
  return (l[0] > 1 ? page(-1, "moins", `moins de ${l[0]} répétitions`) : "") + l.map((n) =>
    `<button data-dire-r="${n}" class="${n === x.r ? "choisi" : ""}" aria-pressed="${n === x.r}">${n}</button>`).join("") + page(1, "plus", `plus de ${l.at(-1)} répétitions`);
}
function ecranDire(cle, etat, s) {
  const ef = minu[cle], x = serieDEffort(ef), qr = questionReserve(x, ef), pas = kg(lignesDe(ef.nom).pas);
  const quand = etat === "fin" ? "exercice terminé" : `${etat === "fini" ? "repos terminé" : minu.restant != null ? "repos en pause" : "repos"}`;
  // Le repos court pendant qu'on répond : son chrono en grand, à côté de la série.
  const chrono = etat === "fin" ? "" : `<span id="g-chrono" class="d-chrono"></span>`;
  // Paire de superset : deux écrans de suite, presque pareils. Le nom de l'exercice y est en grand, avec « 1 sur 2 ».
  const paire = serieDEffort(minu.effortAvant) && serieDEffort(minu.effort) && minu.effortAvant.nom !== minu.effort.nom;
  return `<div class="g-tete"><div class="g-titre"><b>${paire ? `Superset : ${cle === "effortAvant" ? 1 : 2} sur 2` : esc(ef.nom)}</b><span>${quand}${suiviGrand(s)}</span></div>${OUTILS}</div>
    <div class="g-dire${paire ? " paire" : ""}"><div class="d-serie"><div class="d-haut">${paire ? `<div><b>${esc(ef.nom)}</b><span class="d-rang">Ta série ${ef.i + 1}</span></div>` : `<b>Ta série ${ef.i + 1}</b>`}${chrono}</div><div class="d-charge"><span>${x.c ? `à ${kg(x.c)} kg` : "au poids du corps"}</span>
        <button data-dire-c="-1" aria-label="c'était ${pas} kg de moins">−</button><button data-dire-c="1" aria-label="c'était ${pas} kg de plus">+</button></div></div>
      <div class="d-reps"><span>Combien de répétitions as-tu faites ?</span><div>${boutonsReps(x, ef)}</div></div>
      <div class="g-reserve"><span>${qr.texte}</span><div class="choix">${boutonsReserve(cle === "effort" ? "data-effort" : "data-effort-avant", x.e, qr.rate)}</div></div></div>
    <div class="g-actions">${etat === "fini" ? `<button class="g-go" data-g="go">Go</button>` : `<button class="g-second" data-g="dit">Continuer</button>`}</div>`;
}
// Pendant le repos, ce qui vient d'être noté, à corriger d'un appui.
const notees = (titre) => ["effortAvant", "effort"].filter((cle) => serieDEffort(minu?.[cle])).map((cle) => {
  const ef = minu[cle], x = serieDEffort(ef);
  return `<div class="g-notee"><div><small>Série ${ef.i + 1} notée${ef.nom !== titre ? ` · ${esc(ef.nom)}` : ""}</small><b>${chargeTxt(x.c)} × ${x.r}${
    x.e == null ? "" : x.e === 0 ? ", à fond" : `, ${x.e === 4 ? "4 ou plus" : x.e} en réserve`}</b></div><button data-corriger="${cle}">Corriger</button></div>`;
}).join("");
// L'exercice que l'écran montre en titre : c'est sur lui que porte le menu ⋯.
function exoDuTitre() {
  if (minu?.mode === "fin" && !aDire()) return consultation() || minu.nom;
  const q = aDire();
  return q ? minu[q].nom : exoAffiche() || minu?.nom || null;
}

// La coche dessinée : celle des polices du téléphone est calligraphiée.
const COCHE = `<svg viewBox="0 0 24 24" role="img" aria-label="terminé"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg>`;
const de = (nom) => (/^[aeiouyhàâéèêëîïôöûü]/i.test(nom) ? `d'${nom}` : `de ${nom}`);
// Le partenaire d'un superset en cours aujourd'hui : il lui reste des séries, l'enchaînement aura lieu. null sinon.
const paireDe = (nom) => { const p = nom && ssActif(nom) ? partenaireSuperset(nom) : null; return p && resteSeries(p) ? p : null; };
// « Liste » : les exercices de la séance ; « Plus » : les actions de l'exercice (au repos, de celui annoncé ensuite).
const OUTILS = `<div class="g-outils"><button data-g="liste" aria-label="Liste des exercices">Liste</button><button data-g="menu" aria-label="Plus d'actions sur l'exercice">Plus</button></div>`;
function corpsGrand(etat) {
  const nom = exoAffiche(), s = seanceDuJour(), outils = OUTILS, dire = etat === "serie" ? null : aDire();
  if (dire) return ecranDire(dire, etat, s);
  // Un exercice consulté pendant le repos : ses séries à corriger (pastilles), et le retour au repos, chrono dedans.
  if (consultation()) {
    const tous = exosAffiches(s), groupe = groupeDe(nom), fini = !resteSeries(nom);
    const retour = minu.mode === "repos" ? `Retour au repos <span id="g-chrono"></span>` : minu.mode === "superset" ? "Retour au superset" : "Retour";
    // Il lui reste des séries et il vient ensuite : on peut s'y mettre sans attendre la fin du repos.
    const commencer = minu.mode !== "superset" && !fini && exoGrand() === nom;
    return `<div class="g-tete"><div class="g-titre"><b>${esc(nom)}</b>
        <span>exercice ${tous.indexOf(nom) + 1} sur ${tous.length}${groupe ? ` · ${esc(groupe)}` : ""}${fini ? " · terminé ✓" : ""}${suiviGrand(s)}</span></div>${outils}</div>
      <div class="g-infos">${infosGrand(nom, s)}<div class="g-info">touche une série pour la ${fini ? "corriger" : "régler"}</div></div>
      ${pastillesGrand(nom)}
      <div class="g-milieu"></div>
      <div class="g-actions">${commencer ? `<button class="g-second" data-g="go">Commencer</button>` : ""}
        <button class="g-principal" data-g="repos">${retour}</button></div>`;
  }
  if (etat === "serie") {
    if (!nom) return `<div class="g-tete"><div class="g-titre"><b>Séance terminée</b></div></div>
      <div class="g-milieu"><div class="g-bravo">${COCHE}</div></div>
      <div class="g-actions"><button class="g-principal" data-g="liste">Voir la séance</button></div>`;
    const { k0 } = lignesDe(nom), { ech } = aFaire(nom);
    const tous = exosAffiches(s), suite = tous.filter(resteSeries);
    const ss = minu?.mode === "superset";
    // Fini : l'exercice touché dans la Liste pour être revu ou corrigé (exoAffiche) ; il n'est plus dans la suite.
    const fini = !suite.includes(nom), autre = suite.some((n) => n !== nom);
    const fl = (g, c) => (autre && !ss && !s.fin ? `<button class="g-fleche" data-g="${g}" aria-label="${g === "prec" ? "Exercice précédent" : "Exercice suivant"}">${c}</button>` : "");
    const infos = infosGrand(nom, s);
    return `<div class="g-tete"><div class="g-titre"><b>${esc(nom)}</b>
        <span>${ss ? "superset, sans repos · " : ""}${ech ? "échauffement" : fini ? "" : `série ${k0 + 1} sur ${lignesDe(nom).L.length}`}${!fini ? "" : lignesDe(nom).L.length ? "terminé ✓" : "pas prévu aujourd'hui"}${!ss && !fini && paireDe(nom) ? ` · superset avec ${esc(paireDe(nom))}` : ""}</span></div>${outils}
        <div class="g-nav">${fl("prec", "‹")}<div>exercice ${tous.indexOf(nom) + 1} sur ${tous.length}${suiviGrand(s, true)}</div>${fl("suiv", "›")}</div></div>
      <div class="g-infos">${infos}</div>
      ${pastillesGrand(nom)}
      ${s.fin ? `<div class="g-milieu"></div>
      <div class="g-actions"><button class="g-second" data-reprendre>Reprendre la séance</button>
        <button class="g-principal" data-g="liste">Voir la séance</button></div>` : fini ? `<div class="g-milieu"></div>
      <div class="g-actions">${autre ? `<button class="g-second" data-g="suiv">Exercice suivant ›</button>` : ""}
        <button class="g-principal" data-g="une-de-plus">+ une série</button></div>` : `<div class="g-milieu">${pileGrand(nom)}${reglageGrand(nom)}${
        aFaire(nom).mode === "charge" && aFaire(nom).l?.c === null ? `<button class="g-lien" data-g="pdc">Sans charge : au poids du corps</button>` : ""}</div>
      <div class="g-actions">${ss ? `<button class="g-second" data-min="repos-seul">Couper le superset</button>` : ""}
        <button class="g-principal" ${ech ? "data-cocher-ech" : "data-cocher"}>${ech ? "Échauffement fait" : `J'ai fini la série ${k0 + 1}`}</button></div>`}`;
  }
  if (etat === "fin" && !nom) {
    return `<div class="g-tete"><div class="g-titre"><b>${esc(minu.nom)}</b><span>dernier exercice de la séance</span></div>${outils}</div>
      ${pastillesGrand(minu.nom, true)}
      <div class="g-milieu"><div class="g-bravo">${COCHE}</div><button class="g-lien" data-g="plus">+ une série ${esc(de(minu.nom))}</button></div>
      ${notees(minu.nom)}
      <div class="g-actions"><button class="g-principal" data-g="terminer">Terminer la séance</button></div>`;
  }
  if (etat === "fin") {
    return `<div class="g-tete"><div class="g-titre"><b>${esc(minu.nom)}</b><span>exercice terminé</span></div>${outils}</div>
      ${pastillesGrand(minu.nom, true)}
      <div class="g-milieu"><div class="g-bravo">${COCHE}</div><div class="g-ensuite">Ensuite : <b>${esc(nom)}</b></div></div>
      ${notees(minu.nom)}
      <div class="g-actions g-trois"><button class="g-principal" data-min="repos2">Repos 2:00</button><button class="g-second" data-min="repos1">1:30</button>
        <button class="g-second" data-g="go">Passer</button></div>`;
  }
  const etatRepos = etat === "fini" ? "repos terminé" : minu.restant != null ? "repos en pause" : "repos";
  // Le repos : ce qui vient d'être noté, et la série suivante, chacune nommée. Changé (le précédent est fini) : sa cible et son mémo de réglage, pour aller à la
  // machine ; « + une série » de celui qui vient de finir reste à portée.
  const titre = nom || minu.nom, change = !!nom && nom !== minu.nom && !resteSeries(minu.nom);
  const sous = `${change ? "exercice suivant · " : ""}${etatRepos}`;
  const ci = change ? lignesDe(nom).ci : null, mm = change ? memo(nom) : "";
  const avec = paireDe(nom);   // le repos d'une paire : le second exercice est annoncé aussi
  const infos = ci || mm || avec ? `<div class="g-infos">${avec ? `<div class="g-info g-paire">Superset : puis ${esc(avec)}, sans repos</div>` : ""}${ci ? `<div class="g-info ${ci.decharge ? "decharge" : ""}">→ ${esc(consigne(ci, lignesDe(nom).der, schemaDe(nom), nom))}</div>` : ""}${mm ? `<div class="g-memo">Réglage : ${esc(mm)}</div>` : ""}</div>` : "";
  const { l: suivante, ech: echSuit } = nom ? aFaire(nom) : {};
  const ensuite = nom ? `Ensuite, ${echSuit ? "échauffement" : `série ${suivante.k + 1}`} : <b>${esc(cibleTxt(nom))}</b>` : "Dernière série faite";
  const tete = `<div class="g-tete"><div class="g-titre"><b>${esc(titre)}</b><span>${esc(sous)}${suiviGrand(s)}</span></div>${outils}</div>
    ${infos}${pastillesGrand(titre, true)}
    <div class="g-milieu"><div class="g-chrono" id="g-chrono"></div><div class="g-ensuite">${ensuite}</div>
      ${change ? `<button class="g-lien" data-g="plus">+ une série ${esc(de(minu.nom))}</button>` : ""}</div>${musiqueRepos()}`;
  // Repos fini : « Go », je commence ; « Série N faite » vient sur l'écran suivant, comme à la montre (demande de Bruce du
  // 2026-12-27 : sans montre, « quand le temps est écoulé, je peux juste valider la série »). Retiré le 2026-12-08, il
  // manquait : rien ne disait qu'on était en train de faire la série, et un appui de trop la notait.
  if (etat === "fini") return `${tete}<div class="g-actions"><button class="g-go" data-g="go">${nom ? "Go" : "Continuer"}</button></div>`;
  return `${tete}${notees(titre)}<div class="g-actions g-quatre">
    <button class="g-second g-ajuste" data-min="-15">−15 s</button><button class="g-second" data-min="pause">${minu.restant != null ? "Reprendre" : "Pause"}</button>
    <button class="g-second g-ajuste" data-min="15">+15 s</button><button class="g-second" data-g="go">Passer</button></div>`;
}

// Le chrono et la jauge bougent à chaque tic ; le reste n'est réécrit que s'il change (complet, ou
// changement d'état) : réécrit quatre fois par seconde, un appui tombant entre deux se perdrait.
let niveauDe = null;   // le repos dont la jauge montre l'avancée
function majGrand(complet = false) {
  const el = $("#grand");
  if (!grandVu) { if (el.className) { el.className = ""; grandEtat = ""; } return; }
  const etat = etatGrand(), enRepos = minu?.mode === "repos";
  const reste = enRepos ? minu.restant ?? (minu.fin - Date.now()) / 1000 : null;
  const pause = minu?.restant != null;
  const signe = `${etat} ${pause ? "pause" : ""}`;
  // Un nouvel état ou un nouveau repos : la jauge part de là où elle doit, sans glisser depuis l'ancienne valeur (pleine
  // et verte à la fin du repos d'avant, elle couvrait tout l'écran un instant à la série suivante).
  const saut = signe !== grandEtat || minu !== niveauDe;
  niveauDe = minu;
  if (complet || signe !== grandEtat) {
    const autreEtat = signe !== grandEtat;
    grandEtat = signe;
    const html = corpsGrand(etat), c = $("#g-corps"), nom = exoAffiche();
    // Une valeur en cours de saisie n'est pas effacée par un redessin venu d'ailleurs (la montre, la base) ; un
    // changement d'état (série notée, repos fini) réécrit quand même.
    if (c.dataset.html !== html && (autreEtat || !saisieDans(c))) {
      c.innerHTML = html; c.dataset.html = html;
      // Pastilles sur une ligne qui défile (fenêtre basse) : la prochaine série (ou la dernière faite) à l'écran.
      const p = c.querySelector(".g-pastilles"), x = p && (p.querySelector(".prochaine") || [...p.querySelectorAll(".fait")].at(-1));
      if (x && p.scrollWidth > p.clientWidth) p.scrollLeft = Math.max(0, x.offsetLeft - p.offsetLeft - 48);
    }
    if (nom) c.dataset.exo = nom; else delete c.dataset.exo;
  }
  el.className = `ouvert ${signe} ${reste != null && reste > 0 && reste <= 10 ? "bientot" : ""} ${reste != null && reste < -90 ? "calme" : ""} ${etat !== "serie" && aDire() ? "dire" : ""}`;
  const v = Math.round(Math.abs(reste ?? 0)), ch = $("#g-chrono");
  if (ch) ch.textContent = `${(reste ?? 0) < 0 ? "+" : ""}${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
  const niv = $("#g-niveau");
  niv.style.transition = enRepos && !saut ? "" : "none";
  niv.style.transform = `${etat !== "serie" && aDire() ? "scaleX" : "scaleY"}(${enRepos && minu.duree ? Math.max(0, Math.min(1, 1 - reste / minu.duree)) : 0})`;
}

function clicGrand(ev) {
  const g = ev.target.closest("[data-g]")?.dataset.g;
  if (g === "liste") return quitterExercice();
  if (g === "repos") { consulte = null; return dessiner(); }
  if (g === "une-de-plus") { plusDeFini(exoAffiche()); return dessiner(); }
  // ⋯ : l'exercice du titre (exoDuTitre) : au repos, celui dont on donne la réserve, puis celui à faire.
  if (g === "menu") { const nom = exoDuTitre(); if (nom) ouvrirFeuille(menuExo(nom), { quoi: "menu", nom }); return; }
  // « Continuer » : la réserve reste vide (à corriger par « Corriger » ou sa pastille) ; l'écran passe à la suite.
  if (g === "dit") { dite(); return dessiner(); }
  const cor = ev.target.closest("[data-corriger]")?.dataset.corriger;
  if (cor && minu) { minu.corrige = cor; garder(); return dessiner(); }
  const page = ev.target.closest("[data-dire-page]")?.dataset.direPage;
  if (page && aDire()) {
    const ef = minu[aDire()], l = choixReps(serieDEffort(ef).r, ef.vise, ef.de);
    ef.de = page > 0 ? l.at(-1) + 1 : Math.max(1, l[0] - 10);
    return dessiner();
  }
  const dire = ev.target.closest("[data-dire-r], [data-dire-c]")?.dataset, cle = dire && aDire();
  if (cle && (dire.direR != null || dire.direC != null)) {
    const ef = minu[cle], x = serieDEffort(ef);
    if (dire.direR != null) regler(ef.nom, ef.i, false, "r", Number(dire.direR));
    else regler(ef.nom, ef.i, false, "c", (x.c || 0) + Number(dire.direC) * lignesDe(ef.nom).pas);
    return dessiner();
  }
  const pastille = ev.target.closest("[data-pastille]");
  if (pastille?.dataset.pastille != null) {
    const nom = pastille.dataset.pn || exoAffiche(), k = Number(pastille.dataset.pastille), ech = !!pastille.dataset.ech;
    if (nom) ouvrirFeuille(feuilleSerie(nom, k, ech), { quoi: "serie", nom, k, ech });
    return;
  }
  const cran = ev.target.closest("[data-cran], [data-barreau]")?.dataset;
  if (cran?.cran != null || cran?.barreau != null) return reglerCran(cran);
  if (g === "pdc") { const nom = exoAffiche(), { l, ech } = nom ? aFaire(nom) : {}; if (l) regler(nom, l.k, ech, "c", 0); return dessiner(); }
  if (g === "go") { if (minu?.mode === "repos" || minu?.mode === "fin") partir(); passerRepos(); return dessiner(); }
  // Dernier exercice fini : « Terminer la séance » la clôt pour de bon, comme « Fin de séance » de la Liste (heure
  // gardée, montre prévenue) ; avant, le bouton fermait seulement l'écran et la Liste proposait encore la fin.
  if (g === "terminer") { passerRepos(); terminerSeance(); allerListe(); dessiner(); return ouvrirBilan(); }
  // On reste sur l'exercice, le repos continue. Après le dernier exercice de la séance (écran de fin), la série en
  // plus devient un repos normal de l'exercice, sa réserve encore demandée.
  if (g === "plus") {
    const n = minu?.nom;
    if (plusDeFini(n) && minu?.mode === "fin") { const ef = minu.effort; lancerRepos(n, `${n} · repos`, ""); if (ef) { minu.effort = ef; garder(); } }
    return dessiner();
  }
  if (g === "prec" || g === "suiv") { changerExo(g === "suiv" ? 1 : -1, exoAffiche()); return dessiner(); }
  // Une ligne d'information coupée (mémo de réglage, cible, dernière fois) : la toucher la déplie.
  const info = g ? null : ev.target.closest(".g-infos > div");
  if (info?.classList?.toggle) { info.classList.toggle("deplie"); return; }
  clicMinuteur(ev);
}
$("#grand").addEventListener("click", clicGrand);
// Un bouton du bas change l'écran, et le suivant arrive sous le doigt : un double appui notait la série après « Go »,
// mettait le repos en pause après « Série faite », et terminait la séance après la dernière série (2026-12-27). Rien ne
// répond pendant 0,7 s après un tel appui, ni après l'ouverture de la vue. « −15 / +15 » se touchent à la suite : libres.
const REBOND = 700;
let ecranChangeA = -Infinity;
// Une horloge reculée (remise à l'heure) ne bloque rien : l'écart est alors négatif.
const rebond = (t) => t >= ecranChangeA && t - ecranChangeA < REBOND;
function filtrerRebond(ev, t = Date.now()) {
  if (rebond(t)) { ev.stopPropagation(); ev.preventDefault(); return true; }
  const b = ev.target.closest(".g-actions button");
  if ((b && !["-15", "15", "pause"].includes(b.dataset.min)) || ev.target.closest("[data-effort], [data-effort-avant]")) ecranChangeA = t;
  return false;
}
$("#grand").addEventListener("click", (ev) => { filtrerRebond(ev); }, true);

// ───────────────────────────────────────── Feuilles du bas
// Une pastille de la vue Exercice ouvre sa série pour la corriger (feuille « série »), « ⋯ » les actions de
// l'exercice (feuille « menu »). C'est un <dialog> modal : au-dessus de la barre d'onglets et de la vue Exercice,
// le fond touché la ferme. Les boutons gardent les attributs des cartes (data-pm, data-plus-serie…) : le gestionnaire
// de clics global les traite, la racine data-exo lui donne l'exercice.
const nomDeSerie = (k, ech) => (ech ? `Échauffement ${k + 1}` : `Série ${k + 1}`);

function feuilleSerie(nom, k, ech) {
  const { L, W, pas } = lignesDe(nom), l = (ech ? W : L).find((x) => x.k === k);
  if (!l) return "";
  const mode = mesureSerie(nom, l);
  const pm = (champ, lib, unite, pasTxt) => `<div class="f-reglage"><span class="f-lib">${lib}</span><div class="f-pm">
    <button data-pm="${champ}" data-d="-1" aria-label="moins ${pasTxt}">−</button><span class="f-val">${champValeur(champ, l, mode)}<small>${unite}</small></span>
    <button data-pm="${champ}" data-d="1" aria-label="plus ${pasTxt}">+</button></div></div>`;
  const reglages = (mode === "charge" ? pm("c", "Charge", l.c === 0 ? "" : "kg", `${kg(pas)} kg`) : "")
    + pm("r", mode === "duree" ? "Durée" : "Répétitions", mode === "duree" ? "s" : "rép.", mode === "duree" ? "5 secondes" : "une répétition");
  // La réserve et le retrait n'ont de sens que pour une série déjà faite (l'échauffement n'a pas de réserve).
  const reserve = l.fait && !ech && mode === "charge"
    ? `<div class="f-reglage"><span class="f-lib">Combien tu aurais pu en faire de plus ?</span><div class="choix">${boutonsReserve("data-f-reserve", l.e)}</div></div>` : "";
  // Une ligne prévue se retire aussi quand elle a été ajoutée à la main (« + échauffement », « + une série », ou la
  // montre) : sans cela, un ajout par erreur ne partait qu'en le validant d'abord.
  const st = saisie[nom], enPlus = !l.fait && (ech ? st?.ech > 0 : st?.extra > 0 && k === L.at(-1)?.k);
  const retirer = l.fait ? `<button class="f-ligne danger" data-f-retirer>${ech ? "Retirer l'échauffement" : "Retirer la série"}</button>`
    : enPlus ? `<button class="f-ligne danger" data-f-retirer-prevue>${ech ? "Retirer cet échauffement prévu" : "Retirer cette série en plus"}</button>` : "";
  return `<div data-exo="${esc(nom)}"><div class="f-tete"><b>${nomDeSerie(k, ech)}</b><span>${esc(nom)} · ${l.fait ? "faite" : "prévue"}</span></div>
    <div class="ls f-ls" data-ligne="${k}" data-nom="${esc(nom)}" ${ech ? 'data-ech="1"' : ""}>${reglages}</div>${reserve}${retirer}</div>`;
}

// « Arrêter cet exercice ici » (« Sauter cet exercice aujourd'hui » si rien n'est fait) : les séries prévues tombent pour
// la journée, et l'exercice ne revient plus après le suivant comme un exercice passé à ›. Avant (audit du 2026-12-08),
// une série du programme ne pouvait pas être retirée : l'incliné arrêté après une série revenait sans fin. Arrêté, le
// menu propose de le reprendre.
function arretExo(nom) {
  const s = seanceDuJour(), ligne = (attr, texte) => `<button class="f-ligne" ${attr}>${texte}</button>`;
  if (s.fin) return "";
  if (resteSeries(nom)) return ligne("data-arreter", s.exos.find((x) => x.nom === nom)?.series?.length ? "Arrêter cet exercice ici" : "Sauter cet exercice aujourd'hui");
  const { st, ecarte } = lignesDe(nom);
  return st.stop || ecarte ? ligne("data-reprendre-exo", "Reprendre cet exercice") : "";
}
function arreterExercice(nom) {
  if (!resteSeries(nom)) return false;
  const st = lignesDe(nom).st;
  st.stop = true; st.extra = 0; st.ech = 0; st.echEdits = {};
  if (ouvert === nom) ouvert = null;
  if (choixSuivant() === nom) oublierChoixSuivant();
  if (minu?.mode === "superset" && minu.nom === nom) reposDuPremier();
  return true;
}
function menuExo(nom) {
  const e = seanceDuJour().exos.find((x) => x.nom === nom), part = partenaireSuperset(nom), { mode } = lignesDe(nom);
  // Séance terminée : on corrige, on n'ajoute rien (« Reprendre » d'abord). Un échauffement n'a de sens qu'avant une série.
  const enCours = !seanceDuJour().fin;
  const ligne = (attr, texte, plus = "", on = null) => `<button class="f-ligne" ${attr}${on == null ? "" : ` aria-pressed="${on}"`}>${texte}${plus}</button>`;
  const groupe = (titre, lignes) => (lignes ? `<div class="f-groupe">${titre}</div>${lignes}` : "");
  const caseA = (on) => `<span class="f-case ${on ? "on" : ""}" aria-hidden="true">${on ? COCHE : ""}</span>`;
  return `<div data-exo="${esc(nom)}"><div class="f-tete"><b>${esc(nom)}</b><span>actions de l'exercice</span></div>
    ${groupe("Ses séries", (enCours ? `<div class="f-deux">${ligne("data-plus-serie", "+ une série")}${echauffementPossible(nom) ? ligne("data-plus-ech", "+ échauffement") : ""}</div>` : "")
      + (enCours && part ? ligne(`data-superset="${esc(nom)}"`, `Superset avec ${esc(part)}`, caseA(ssActif(nom)), ssActif(nom)) : "")
      + (enCours ? ligne("data-remplacer", "Remplacer l'exercice") : "")
      + arretExo(nom))}
    ${groupe("À savoir, à noter", (FICHES[nom] ? ligne(`data-fiche="${esc(nom)}"`, "Fiche de l'exercice") : "")
      + ligne(`data-memo="${esc(nom)}"`, "Réglage de la machine")
      + ligne("data-f-note", "Note pour aujourd'hui")
      + (mode !== "charge" ? ligne(`data-mesure="${mode === "duree" ? "reps" : "duree"}"`, mode === "duree" ? "Compter en répétitions" : "Compter en secondes") : "")
      + (seanceDuJour().hp ? "" : ligne("data-hp", "Ne pas compter dans mes progrès", caseA(!!e?.hp), !!e?.hp)))}
    ${seanceDuJour().fin || rienNote(seanceDuJour()) ? "" : groupe("La séance", `<button class="f-ligne" data-f-fin>Terminer toute la séance</button>`)}</div>`;
}

// Mémo et note : un champ dans la feuille, « OK » enregistre et revient au menu.
function feuilleChamp(quoi, nom) {
  const memoQ = quoi === "memo", e = seanceDuJour().exos.find((x) => x.nom === nom);
  return `<div data-exo="${esc(nom)}"><div class="f-tete"><b>${memoQ ? "Réglage de la machine, gardé d'une séance à l'autre" : "Note pour aujourd'hui"}</b><span>${esc(nom)}</span></div>
    <div class="f-champ"><input id="${memoQ ? "memo-champ" : "note-champ"}" value="${esc(memoQ ? memo(nom) : e?.note || "")}"
      placeholder="${memoQ ? "cran 15 · siège 3 · prise large…" : "une remarque pour aujourd'hui"}" enterkeyhint="done">
      <button class="f-ok" ${memoQ ? "data-memo-ok" : "data-note-ok"}>OK</button></div></div>`;
}

const htmlFeuille = (f) => f.quoi === "bilan" ? feuilleBilan() : f.quoi === "serie" ? feuilleSerie(f.nom, f.k, f.ech) : f.quoi === "menu" ? menuExo(f.nom) : feuilleChamp(f.quoi, f.nom);

// Le nom de la feuille (lecteur d'écran) et son bouton du pied. Il est hors du corps : un champ quitté réécrit le corps, et
// un bouton réécrit sous le doigt perdrait son appui. Le bilan, le réglage et la note ont leurs propres boutons.
const PIED_FEUILLE = { serie: "OK", menu: "Fermer" };
const NOM_FEUILLE = { bilan: "Bilan de la séance", serie: "Série", menu: "Actions", memo: "Réglage de la machine", note: "Note pour aujourd'hui" };
function habillerFeuille() {
  const { quoi, nom } = feuilleOuverte || {}, pied = PIED_FEUILLE[quoi];
  $("#feuille").setAttribute("aria-label", `${NOM_FEUILLE[quoi] || "Feuille"}${nom ? `, ${nom}` : ""}`);
  $("#feuille-pied").hidden = !pied;
  if (pied) { $("#feuille-ok").textContent = pied; $("#feuille-ok").classList.toggle("secondaire", quoi === "menu"); }
}
function ouvrirFeuille(html, sujet = feuilleOuverte) {
  feuilleOuverte = sujet;
  $("#feuille-corps").innerHTML = feuilleHtml = html;
  habillerFeuille();
  const dlg = $("#feuille");
  if (!dlg.open) dlg.showModal();
}
function fermerFeuille() {
  feuilleOuverte = null; feuilleHtml = "";
  const dlg = $("#feuille");
  if (dlg.open) dlg.close();
}
// Après chaque geste : la feuille ouverte se redessine sur son sujet (une valeur changée, une case cochée) ; si son
// sujet a disparu (série retirée, exercice remplacé), elle se ferme. Un champ en cours de saisie n'est pas réécrit.
function majFeuille() {
  if (!feuilleOuverte) return;
  const html = htmlFeuille(feuilleOuverte);
  if (!html) return fermerFeuille();
  habillerFeuille();
  if (html !== feuilleHtml && !saisieDans($("#feuille-corps"))) $("#feuille-corps").innerHTML = feuilleHtml = html;
}
$("#feuille").addEventListener("click", (ev) => { if (ev.target.id === "feuille") fermerFeuille(); });
$("#feuille").addEventListener("close", () => { if ($("#feuille").open) return; feuilleOuverte = null; feuilleHtml = ""; });   // Échap, retour

// Le geste « retour » d'Android, dans l'APK : MainActivity appelle carnetRetour() avant toute chose. Un niveau à la
// fois, et le geste s'arrête là (true) : un sous-menu ouvert (feuille d'une série, menu ⋯, fiche « i », ajout d'un
// exercice) se referme ; puis la vue Exercice, sous-menu de la Liste, ramène à la Liste. Sinon (false : la Liste ou
// un autre onglet), l'appli passe en arrière-plan, comme un retour au menu des applis, sans se fermer : on la
// retrouve sur le même écran. Dans Chrome, le retour reste celui du navigateur (historique de la vue Exercice).
window.carnetRetour = () => {
  if (feuilleOuverte) { fermerFeuille(); return true; }
  for (const id of ["#fiche", "#ajout"]) if ($(id).open) { $(id).close(); return true; }
  if (onglet === "seance" && grandVu) { quitterExercice(); return true; }
  return false;
};

// Clavier ouvert dans une feuille : elle se pose dessus (Chrome ne rétrécit pas la fenêtre, le bas passait dessous).
function placerFeuilles() {
  const vv = window.visualViewport;
  if (!vv) return;
  const champ = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || "") && document.activeElement.closest?.("dialog");
  const dessous = champ && vv.scale < 1.05 ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  document.documentElement.style.setProperty("--clavier", `${dessous > 100 ? dessous : 0}px`);
}
window.visualViewport?.addEventListener("resize", placerFeuilles);
window.visualViewport?.addEventListener("scroll", placerFeuilles);
document.addEventListener("focusout", () => setTimeout(placerFeuilles, 0));

// Les gestes propres aux feuilles. Rend true quand le geste est fini (la feuille est redessinée), false pour laisser
// le gestionnaire des cartes le traiter (− / +, + une série, hors progression…).
function clicFeuille(t, nom) {
  const f = feuilleOuverte, s = seanceDuJour();
  if (t.hasAttribute("data-fb-ok")) fermerFeuille();
  else if (t.hasAttribute("data-fb-detail")) { fermerFeuille(); allerListe(); dessiner(); versBilan(); return true; }
  else if (t.hasAttribute("data-f-reserve")) {
    const x = s.exos.find((z) => z.nom === nom)?.series?.[f?.k], i = Number(t.dataset.fReserve);
    if (x && x.e === i) { delete x.e; sauver(); } else noterReserve(nom, f?.k, i);   // retoucher la même réserve l'efface
  } else if (t.hasAttribute("data-f-retirer-prevue")) {
    const st = lignesDe(nom).st;
    if (f?.ech) {
      // Celui de la pastille touchée ; les autres gardent leur charge et leurs répétitions, recalés à leur rang.
      const { W, e } = lignesDe(nom), n0 = e?.ech?.length || 0, reste = W.filter((w) => !w.fait && w.k !== f.k);
      st.ech = reste.length; st.echEdits = Object.fromEntries(reste.map((w, j) => [n0 + j, { c: w.c, r: w.r }]));
      if (!st.ech) { sansEch.add(nom); ecrire(SANS_ECH, [...sansEch]); }
    }
    else if (st.extra > 0) { st.extra--; delete st.edits[f?.k]; }
    sauver(); fermerFeuille();
  } else if (t.hasAttribute("data-f-retirer")) {
    if (f?.ech) {
      const e = s.exos.find((x) => x.nom === nom);
      if (e?.ech?.[f.k]) { oublierAppuiMontre(e.ech.splice(f.k, 1)[0]); decalerEch(nom, -1); if (!e.ech.length) delete e.ech; sauver(); }
    } else retirerSerie(nom, f?.k);
    fermerFeuille();
  } else if (t.hasAttribute("data-f-fin")) {
    // Comme « Fin de séance » de la Liste, sans avoir à la faire défiler : sa confirmation, amenée à l'écran.
    fermerFeuille(); finAConfirmer = true; quitterExercice();
    setTimeout(() => { if (finAConfirmer) document.querySelector(".fin-seance")?.scrollIntoView?.({ block: "center" }); }, 200);
    return true;
  } else if (t.hasAttribute("data-memo")) {
    feuilleOuverte = { quoi: "memo", nom }; majFeuille();
    setTimeout(() => $("#memo-champ")?.focus(), 0); return true;
  } else if (t.hasAttribute("data-f-note")) {
    feuilleOuverte = { quoi: "note", nom }; majFeuille();
    setTimeout(() => $("#note-champ")?.focus(), 0); return true;
  } else if (t.hasAttribute("data-memo-ok")) {
    const v = $("#memo-champ").value.trim().replace(/\|/g, "/");
    ecrire(`carnet:memo:${nom}`, v);
    s.memos = { ...(s.memos || {}), [nom]: v };   // part au PC avec la séance du jour
    feuilleOuverte = { quoi: "menu", nom }; sauver();
  } else if (t.hasAttribute("data-note-ok")) {
    const v = $("#note-champ").value.trim();
    let e = s.exos.find((x) => x.nom === nom);
    if (!e && v) { e = { nom, series: [] }; s.exos.push(e); }
    if (e) { if (v) e.note = v; else delete e.note; }
    feuilleOuverte = { quoi: "menu", nom }; sauver();
  } else if (t.hasAttribute("data-arreter")) {
    if (arreterExercice(nom)) toast(`${nom} : arrêté pour aujourd'hui`);
    fermerFeuille();
  } else if (t.hasAttribute("data-reprendre-exo")) {
    reprendreExercice(nom); fermerFeuille();
  } else if (t.dataset.superset) {
    basculerSuperset(t.dataset.superset);   // la case du menu suit : la feuille se redessine sur son sujet
  } else if (t.dataset.mesure) {
    ecrire(`carnet:mesure:${nom}`, t.dataset.mesure); delete saisie[nom];
  } else if (t.hasAttribute("data-plus-serie") || t.hasAttribute("data-plus-ech") || t.hasAttribute("data-remplacer") || t.dataset.fiche) {
    fermerFeuille(); return false;   // l'action a lieu sur l'écran (ou dans son propre dialogue)
  } else return false;
  dessiner(); return true;
}
// Glisser horizontalement sur le haut de la vue (au moins 60 px, comme une série) : l'exercice suivant (vers la
// gauche) ou précédent, comme ‹ ›, et seulement quand ils sont là.
let glisseTete = null;
$("#grand").addEventListener("touchstart", (ev) => {
  const tete = ev.target.closest(".g-tete");
  glisseTete = tete?.querySelector("[data-g=suiv]") ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null;
}, { passive: true });
$("#grand").addEventListener("touchend", (ev) => {
  if (!glisseTete) return;
  const dx = ev.changedTouches[0].clientX - glisseTete.x, dy = ev.changedTouches[0].clientY - glisseTete.y;
  glisseTete = null;
  if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx)) return;
  sansClic = Date.now();
  if (changerExo(dx < 0 ? 1 : -1, exoAffiche())) dessiner();
});

// L'écran reste allumé pendant la séance (sinon il se verrouille entre deux séries).
// Une demande à la fois : deux appels rapprochés prenaient deux verrous, et le premier, perdu, gardait l'écran allumé
// après la séance.
// Sans geste pendant 15 min (ni ici, ni à la montre, ni repos lancé), l'écran peut s'éteindre : un téléphone oublié carnet
// ouvert restait allumé jusqu'à vider la batterie. Le premier toucher le garde allumé de nouveau.
const VEILLE_MS = 15 * 60000;
let verrou = null, verrouDemande = false, gesteA = Date.now(), veille = 0;
const inactif = () => Date.now() - gesteA >= VEILLE_MS;
function gesteVu() { gesteA = Date.now(); if (grandVu || minu) ecranAllume(); }
function surveillerVeille() {
  clearTimeout(veille);
  veille = setTimeout(() => { if (!verrou) return; if (inactif()) verrou.release?.().catch?.(() => {}); else surveillerVeille(); }, Math.max(1000, VEILLE_MS - (Date.now() - gesteA)));
}
document.addEventListener("pointerdown", gesteVu, { passive: true, capture: true });
async function ecranAllume() {
  if (verrou || verrouDemande || inactif() || !("wakeLock" in navigator)) return;
  verrouDemande = true; surveillerVeille();
  try { const v = verrou = await navigator.wakeLock.request("screen"); v.addEventListener("release", () => { if (verrou === v) verrou = null; }); } catch {}
  verrouDemande = false;
}

// ═══════════════════════════════════════════ Musique (lecteur privé, mp3 dans IndexedDB)
// Les musiques de séance restent dans le navigateur du téléphone (jamais sur GitHub) : ajoutées une fois
// par sélection de fichiers, stockées en IndexedDB (blobs), jouées hors-ligne. La liste entière (l'ordre), les playlists et
// les réglages (aléatoire, piste en cours) sont dans localStorage. MediaSession = commandes sur l'écran
// verrouillé et boutons casque. Rien n'est envoyé à un serveur.
let mdb = null;
function musiqueDB() {
  if (mdb) return Promise.resolve(mdb);
  return new Promise((ok, ko) => {
    const r = indexedDB.open("carnet-musique", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("pistes", { keyPath: "nom" });
    r.onsuccess = () => { mdb = r.result; mdb.onclose = () => { mdb = null; }; ok(mdb); };
    r.onerror = () => ko(r.error);
  });
}
// Comme photosReq : résolue à la fin de la transaction (un refus de place à la validation doit lever : la piste était dite
// ajoutée, sans fichier). Une connexion fermée par le navigateur est rouverte, une fois.
async function mdbReq(mode, action, encore = true) {
  const db = await musiqueDB();
  let tx;
  try { tx = db.transaction("pistes", mode); }
  catch (e) { mdb = null; if (encore) return mdbReq(mode, action, false); throw e; }
  return new Promise((ok, ko) => {
    const req = action(tx.objectStore("pistes"));
    tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => ko(tx.error || req.error);
  });
}
const pisteAjouter = (nom, blob) => mdbReq("readwrite", (st) => st.put({ nom, blob }));
const pisteBlob = (nom) => mdbReq("readonly", (st) => st.get(nom)).then((x) => x?.blob || null);
const pisteSupprimer = (nom) => mdbReq("readwrite", (st) => st.delete(nom));

const playlist = () => lire("carnet:playlist", []);
const setPlaylist = (l) => ecrire("carnet:playlist", l);
let reglMus = lire("carnet:musique", { alea: false, i: -1 });
const sauverMus = () => ecrire("carnet:musique", reglMus);
let musSupprConfirm = null, musSupprT = null;   // confirmation en deux temps avant de supprimer une piste
const audioEl = () => document.getElementById("audio");
// Les icônes du lecteur : dessinées, car ⏸ ou ⏮ sortent en emoji de couleur sur Android.
const svgMus = (d, plein = true) => `<svg viewBox="0 0 24 24" class="${plein ? "plein" : ""}" aria-hidden="true">${d}</svg>`;
const ICO_MUS = {
  lecture: svgMus(`<path d="M8 5.5v13l10.5-6.5z"/>`),
  pause: svgMus(`<rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/>`),
  prec: svgMus(`<path d="M19 6v12l-9.5-6z"/><rect x="5" y="5.5" width="2.6" height="13" rx="1"/>`),
  suiv: svgMus(`<path d="M5 6v12l9.5-6z"/><rect x="16.4" y="5.5" width="2.6" height="13" rx="1"/>`),
  liste: svgMus(`<path d="M4 7h16M4 12h16M4 17h10"/>`, false),
  motivation: svgMus(`<path d="M12 3c.6 3.4 5.5 5.6 5.5 10.6A5.5 5.5 0 0 1 12 20.5a5.5 5.5 0 0 1-5.5-5.7c0-2 1-3.5 2.200-4.6.3 1.5 1 2.3 1.9 2.7C10.200 9.300 10.600 5.600 12 3z"/>`, false),
  sport: svgMus(`<path d="M3 10v4M6 7v10M18 7v10M21 10v4M6 12h12"/>`, false),
  running: svgMus(`<circle cx="13.5" cy="4.200" r="1.6"/><path d="M4 17l5 1 .75-1.5M15 21v-4l-4-3 1-6M7 12V9l5-1 3 3 3 1"/>`, false),
};
// Les playlists : des noms de pistes, dans l'ordre de la liste entière. Une piste peut être dans plusieurs.
// reglMus.vue = celle affichée, reglMus.file = celle qui joue ("" : toutes) : ranger ses musiques ne change pas ce qui joue.
const LISTES_MUS = { motivation: "Motivation", sport: "Sport", running: "Running" };
const listesMus = () => ({ motivation: [], sport: [], running: [], ...lire("carnet:listes-musique", {}) });
function pistesDe(id) {
  const l = playlist();
  if (!LISTES_MUS[id]) return l;
  const dedans = new Set(listesMus()[id]);
  return l.filter((nom) => dedans.has(nom));
}
function rangerPiste(nom, id) {   // dedans : retirée ; dehors : ajoutée
  const t = listesMus();
  t[id] = t[id].includes(nom) ? t[id].filter((x) => x !== nom) : [...t[id], nom];
  ecrire("carnet:listes-musique", t);
}
const sansExt = (nom) => nom.replace(/\.[^.]+$/, "");
// pisteChargee : le nom de la piste dans le lecteur (en lecture ou en pause), null si rien n'y est.
let urlPiste = null, pisteChargee = null, pistesRatees = 0;

// Rend true si la piste est dans le lecteur. Introuvable, elle devient quand même la piste en cours : « Suivant » passe
// à celle d'après au lieu de redemander la même.
async function jouerPiste(nom) {
  const l = playlist(), idx = l.indexOf(nom);
  if (idx < 0) return false;
  let blob = null;
  try { blob = await pisteBlob(nom); } catch (e) { console.warn("musique non lue", e?.message); }
  reglMus.i = idx; sauverMus();
  if (!blob) { toast(`« ${sansExt(nom)} » introuvable`); majMini(); return false; }
  const a = audioEl();
  if (urlPiste) URL.revokeObjectURL(urlPiste);
  urlPiste = URL.createObjectURL(blob); pisteChargee = nom;
  a.src = urlPiste;
  try { await a.play(); } catch {}
  majMedia(nom); majLecteurs();
  if (onglet === "musique") dessiner();
  return true;
}
function viderLecteur() {
  const a = audioEl();
  a.pause();
  if (urlPiste) URL.revokeObjectURL(urlPiste);
  urlPiste = pisteChargee = null;
  a.removeAttribute("src"); a.load();
}
// La barre de son et, au repos de la vue Exercice, ses deux boutons.
function majLecteurs() { majMini(); majGrand(true); }
function basculerMus() {
  const a = audioEl();
  if (!pisteChargee) {   // rien de chargé : la playlist affichée, ou celle de la dernière fois hors de l'onglet
    if (onglet === "musique") reglMus.file = reglMus.vue || "";
    const tout = playlist(), l = pistesDe(reglMus.file).length ? pistesDe(reglMus.file) : tout, nom = tout[reglMus.i];
    if (l.length) jouerPiste(l.includes(nom) ? nom : l[0]);
    return;
  }
  if (a.paused) a.play().catch(() => {}); else a.pause();
  majLecteurs();
}
// La piste d'après (d = 1) ou d'avant (-1) dans la playlist qui joue ; vidée entre-temps, toutes les pistes.
function nomVoisin(d) {
  const tout = playlist(), file = pistesDe(reglMus.file), l = file.length ? file : tout, nom = tout[reglMus.i];
  if (reglMus.alea) {
    const autres = l.filter((x) => x !== nom);
    if (autres.length) return autres[Math.floor(Math.random() * autres.length)];
  }
  const rang = (x) => tout.indexOf(x);
  return (d > 0 ? l.find((x) => rang(x) > reglMus.i) ?? l[0] : l.filter((x) => rang(x) < reglMus.i).at(-1) ?? l.at(-1)) ?? null;
}
// Une piste introuvable est passée ; un tour de liste au plus.
async function pisteVoisine(d) {
  for (let n = playlist().length; n > 0; n--) {
    const nom = nomVoisin(d);
    if (!nom || await jouerPiste(nom)) return;
  }
}
async function ajouterMusiques(files) {
  const l = playlist(), vue = LISTES_MUS[reglMus.vue] ? reglMus.vue : "";   // ajoutées depuis une playlist : rangées dedans
  let n = 0;
  for (const f of files) {
    if (!/\.mp3$/i.test(f.name) && !/audio|mpeg/i.test(f.type)) continue;
    try { await pisteAjouter(f.name, f); } catch { continue; }
    if (!l.includes(f.name)) l.push(f.name);
    if (vue && !listesMus()[vue].includes(f.name)) rangerPiste(f.name, vue);
    n++;
  }
  setPlaylist(l);
  toast(`${n} musique${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}${vue ? ` à « ${LISTES_MUS[vue]} »` : ""}`);
  majMini();
  if (onglet === "musique") dessiner();
}
function demanderSuppr(nom) {   // 1er appui sur ✕ : demande confirmation (bouton « Supprimer ? »), auto-annulé après 4 s
  musSupprConfirm = nom;
  clearTimeout(musSupprT);
  musSupprT = setTimeout(() => { musSupprConfirm = null; if (onglet === "musique") dessiner(); }, 4000);
  if (onglet === "musique") dessiner();
}
function annulerSuppr() {
  if (!musSupprConfirm) return;
  musSupprConfirm = null; clearTimeout(musSupprT);
  if (onglet === "musique") dessiner();
}
async function supprimerMusique(nom) {
  try { await pisteSupprimer(nom); } catch {}
  // Celle du lecteur : le son continuait sans plus aucun bouton pause. En lecture, on passe à la suivante.
  const chargee = pisteChargee === nom, suite = chargee && !audioEl().paused ? nomVoisin(1) : null;
  if (chargee) viderLecteur();
  oublierPiste(nom);
  if (suite && suite !== nom) await jouerPiste(suite);
  majLecteurs();
  if (onglet === "musique") dessiner();
}
function oublierPiste(nom) {
  const avant = playlist(), courante = avant[reglMus.i], l = avant.filter((x) => x !== nom);
  setPlaylist(l);
  for (const id in LISTES_MUS) if (listesMus()[id].includes(nom)) rangerPiste(nom, id);
  // La piste en cours garde son titre : son rang baisse quand une piste d'avant elle disparaît.
  reglMus.i = l.includes(courante) ? l.indexOf(courante) : Math.min(reglMus.i, l.length - 1);
  sauverMus();
}
function majMedia(nom) {
  if (!("mediaSession" in navigator)) return;
  try { navigator.mediaSession.metadata = new MediaMetadata({ title: sansExt(nom), artist: "FitTracking" }); } catch {}
  const set = (ev, fn) => { try { navigator.mediaSession.setActionHandler(ev, fn); } catch {} };
  set("play", basculerMus); set("pause", basculerMus);
  set("previoustrack", () => pisteVoisine(-1)); set("nexttrack", () => pisteVoisine(1));
}
function majMini() {
  const el = document.getElementById("miniplayer");
  if (!el || glisseMini) return;   // sous le doigt : redessinée au lâcher
  const l = playlist(), a = audioEl();
  // Hors de l'onglet Musique, seulement si une piste est dans le lecteur : une barre « Choisis une musique » ne servait à rien.
  if (!l.length || (onglet !== "musique" && (reglMus.ecarte || !pisteChargee))) { el.className = "miniplayer"; el.innerHTML = ""; return; }
  const nom = l[reglMus.i] || null, joue = pisteChargee && !a.paused;
  el.className = "miniplayer actif";
  el.innerHTML = `<button data-mus="prec" aria-label="Précédent">${ICO_MUS.prec}</button>`
    + `<button data-mus="play" class="play" aria-label="${joue ? "Pause" : "Lecture"}">${joue ? ICO_MUS.pause : ICO_MUS.lecture}</button>`
    + `<button data-mus="suiv" aria-label="Suivant">${ICO_MUS.suiv}</button>`
    + `<div class="titre">${nom ? esc(sansExt(nom)) : "Choisis une musique"}</div>`
    + (onglet === "musique" && pisteChargee ? `<div class="mus-temps"><span id="mus-pos"></span><input type="range" id="mus-avance" min="0" max="100" step="1" value="0" aria-label="Position dans la musique"><span id="mus-duree"></span></div>` : "")
    + `<button data-onglet="musique" class="liste" aria-label="Playlist">${ICO_MUS.liste}</button>`;
  majTemps();
}
// Où en est la piste (onglet Musique) ; le curseur n'est pas repris sous le doigt qui le tient.
const minSec = (t) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "–:–");
let avanceTenue = false;
function majTemps() {
  const a = audioEl(), c = document.getElementById("mus-avance");
  if (!c || onglet !== "musique" || !pisteChargee) return;
  const d = Number.isFinite(a.duration) ? a.duration : 0;
  c.disabled = !d; c.max = String(Math.max(1, Math.floor(d)));
  if (!avanceTenue) c.value = String(Math.floor(a.currentTime || 0));
  c.setAttribute("aria-valuetext", `${minSec(Number(c.value))} sur ${minSec(a.duration)}`);
  document.getElementById("mus-pos").textContent = minSec(Number(c.value));
  document.getElementById("mus-duree").textContent = minSec(a.duration);
}
// Glissée d'un côté ou de l'autre, la barre de son s'en va ; la musique en cours continue. L'onglet Musique montre toujours le
// lecteur, et y lancer une musique ramène la barre partout.
let glisseMini = null;
// Les deux boutons du repos (vue Exercice) : la barre de son n'y est pas.
function musiqueRepos() {
  if (!pisteChargee) return "";
  const joue = !audioEl().paused;
  return `<div class="g-musique"><button data-mus="play" aria-label="${joue ? "Mettre la musique en pause" : "Reprendre la musique"}">${joue ? ICO_MUS.pause : ICO_MUS.lecture}</button>
    <span>${esc(sansExt(pisteChargee))}</span><button data-mus="suiv" aria-label="Musique suivante">${ICO_MUS.suiv}</button></div>`;
}
document.addEventListener("touchstart", (ev) => {
  if (glisseMini) lacherMini(0);   // un second doigt : la barre revient à sa place (elle restait décalée et pâle)
  const el = onglet !== "musique" && ev.touches.length === 1 ? ev.target.closest("#miniplayer") : null;
  glisseMini = el ? { el, x: ev.touches[0].clientX, y: ev.touches[0].clientY, sens: false } : null;
}, { passive: true });
document.addEventListener("touchmove", (ev) => {
  const g = glisseMini;
  if (!g) return;
  const dx = ev.touches[0].clientX - g.x;
  if (!g.sens && (Math.abs(dx) <= 8 || Math.abs(dx) <= Math.abs(ev.touches[0].clientY - g.y))) return;
  g.sens = true;
  g.el.style.transform = `translateX(${Math.round(dx)}px)`;
  g.el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 300));
}, { passive: true });
function lacherMini(dx) {
  const g = glisseMini;
  glisseMini = null;
  if (!g) return;
  const { transform, opacity } = g.el.style;
  g.el.style.transform = g.el.style.opacity = "";
  if (!g.sens) return majMini();
  sansClic = Date.now();
  const part = Math.abs(dx) >= 80;
  const fin = () => { if (part) { reglMus.ecarte = true; sauverMus(); } majMini(); };
  if (part) navigator.vibrate?.(25);
  if (calme()) return fin();
  const anim = g.el.animate([{ transform, opacity }, part ? { transform: `translateX(${dx < 0 ? -110 : 110}%)`, opacity: 0 } : { transform: "none", opacity: 1 }],
    { duration: 180, easing: "ease-out" });
  if (part) anim.onfinish = fin; else fin();
}
document.addEventListener("touchend", (ev) => lacherMini(glisseMini ? ev.changedTouches[0].clientX - glisseMini.x : 0));
document.addEventListener("touchcancel", () => lacherMini(0), { passive: true });
let musModif = false;   // « Modifier » : les ✕ d'effacement, cachés sinon (un appui à côté du titre effaçait presque)
function musique() {
  const l = playlist(), a = audioEl();
  let h = `<div class="mus-haut">`
    + `<button class="mus-ajouter${l.length ? "" : " vide"}" id="mus-ajouter">+ Ajouter des musiques</button>`
    + (!l.length ? "</div>" : `<button class="mus-alea ${reglMus.alea ? "on" : ""}" data-mus="alea" aria-pressed="${!!reglMus.alea}">Aléatoire</button></div>`);
  if (!l.length)
    return h + `<p class="mus-vide">Aucune musique pour l'instant. « Ajouter des musiques » puis choisis tes mp3 depuis le téléphone : ils restent dans l'appli, se lisent hors-ligne et ne sont envoyés nulle part.</p>`;
  const vue = LISTES_MUS[reglMus.vue] ? reglMus.vue : "", t = listesMus(), vues = pistesDe(vue);
  // L'icône et son nom : c'est aussi la légende des icônes de chaque ligne.
  const filtre = (id, nom, n) => `<button class="${vue === id ? "choisi" : ""}" data-mus="vue" data-liste="${id}" aria-pressed="${vue === id}" aria-label="${nom}, ${n}">${ICO_MUS[id || "liste"]}${!id || vue === id ? `<b>${nom}</b>` : ""}<span>${n}</span></button>`;
  h += `<div class="mus-listes">${filtre("", "Toutes", l.length)}${Object.entries(LISTES_MUS).map(([id, nom]) => filtre(id, nom, pistesDe(id).length)).join("")}</div>`;
  if (!vues.length)
    return h + `<p class="mus-vide">Aucune musique dans « ${LISTES_MUS[vue]} ». Dans « Toutes », touche ${ICO_MUS[vue]} à droite d'une musique pour la ranger ici.</p>`;
  const courante = l[reglMus.i];
  h += `<div class="mus-liste">` + vues.map((nom, i) =>
    `<div class="mus-piste ${nom === courante ? "courant" : ""}" data-mus="jouer" data-nom="${esc(nom)}">`
    + `<span class="mus-i">${nom === courante && pisteChargee && !a.paused ? ICO_MUS.lecture : i + 1}</span>`
    + `<span class="mus-nom">${esc(sansExt(nom))}</span>`
    + Object.entries(LISTES_MUS).map(([id, titre]) => { const dedans = t[id].includes(nom);
      return `<button class="mus-ranger ${dedans ? "on" : ""}" data-mus="ranger" data-liste="${id}" data-nom="${esc(nom)}" aria-pressed="${dedans}" aria-label="${titre}">${ICO_MUS[id]}</button>`; }).join("")
    // ✕ efface la piste du téléphone : pas dans une playlist, où il se lirait « retirer d'ici » (l'icône allumée le fait).
    + (vue || !musModif ? "" : `<button class="mus-suppr ${musSupprConfirm === nom ? "confirm" : ""}" data-mus="suppr" data-nom="${esc(nom)}" aria-label="Supprimer">${musSupprConfirm === nom ? "Supprimer ?" : "✕"}</button>`)
    + `</div>`).join("")
    + `</div><p class="mus-pied">${vues.length} musique${vues.length > 1 ? "s" : ""} · stockées dans le téléphone</p>${vue ? "" : `<button class="lien mus-modif" data-mus="modif" aria-pressed="${musModif}">${musModif ? "Terminé" : "Modifier la liste"}</button>`}`;
  return h;
}
function musiqueClic(ev) {
  if (ev.target.id === "mus-ajouter") return document.getElementById("fichier-musique").click();
  const b = ev.target.closest("[data-mus]");
  if (b && b.closest("#miniplayer") && Date.now() - sansClic < 450) return;   // la barre vient d'être glissée
  if (!b) return annulerSuppr();   // un clic ailleurs annule une suppression en attente
  const a = b.dataset.mus;
  if (a === "suppr") {   // 1er appui : demande confirmation ; 2e appui sur la même piste : supprime
    ev.stopPropagation();
    if (musSupprConfirm === b.dataset.nom) { musSupprConfirm = null; clearTimeout(musSupprT); supprimerMusique(b.dataset.nom); }
    else demanderSuppr(b.dataset.nom);
    return;
  }
  annulerSuppr();
  if (reglMus.ecarte && !b.closest("#grand") && (["jouer", "suiv", "prec"].includes(a) || (a === "play" && audioEl().paused))) { reglMus.ecarte = false; sauverMus(); }
  if (a === "play") basculerMus();
  else if (a === "suiv") pisteVoisine(1);
  else if (a === "prec") pisteVoisine(-1);
  else if (a === "modif") { musModif = !musModif; dessiner(); }
  else if (a === "alea") { reglMus.alea = !reglMus.alea; sauverMus(); if (onglet === "musique") dessiner(); }
  else if (a === "vue") { reglMus.vue = b.dataset.liste; sauverMus(); dessiner(); }
  else if (a === "ranger") { rangerPiste(b.dataset.nom, b.dataset.liste); dessiner(); }
  else if (a === "jouer") { reglMus.file = reglMus.vue || ""; jouerPiste(b.dataset.nom); }
}
for (const ev of ["timeupdate", "durationchange", "seeked"]) audioEl().addEventListener(ev, majTemps);
document.addEventListener("input", (ev) => { if (ev.target.id === "mus-avance") { avanceTenue = true; majTemps(); } });
document.addEventListener("change", (ev) => { if (ev.target.id === "mus-avance") { avanceTenue = false; audioEl().currentTime = Number(ev.target.value); majTemps(); } });
audioEl().addEventListener("ended", () => pisteVoisine(1));
audioEl().addEventListener("play", majLecteurs);
// « play » part aussi pour un fichier illisible, avant son erreur : seul un son qui joue vraiment remet le compte à zéro.
audioEl().addEventListener("playing", () => { pistesRatees = 0; });
audioEl().addEventListener("pause", majLecteurs);
// Un fichier illisible : la suivante, sans tourner sans fin si aucune ne se lit.
audioEl().addEventListener("error", () => { if (pisteChargee && pistesRatees++ < playlist().length) { toast(`« ${sansExt(pisteChargee)} » illisible`); pisteVoisine(1); } });
document.getElementById("fichier-musique").addEventListener("change", (ev) => {
  // Copie : vider le champ, juste après, vide aussi ev.target.files, et seule la première piste était ajoutée.
  if (ev.target.files?.length) ajouterMusiques([...ev.target.files]);
  ev.target.value = "";
});
document.addEventListener("click", musiqueClic);
majMini();

// ───────────────────────────────────────── la discussion avec Coach Tony (onglet Tony, 2026-12-10)

// Le téléphone dépose son message dans la base ; le service tony-telephone du serveur le donne à Tony, puis publie le fil
// du jour, le même que celui de la page Sport de l'appli Herdr (remis à zéro à 4 h). La page est un panneau à part de
// #app : une réponse qui arrive ne réécrit jamais le champ en cours de saisie.
// tonyEnvois : ce que la base n'a pas encore accepté (pas de réseau à la salle), gardé et renvoyé avec le même uid, que
// la base reconnaît : jamais posé deux fois. Un seul passage à la fois (passerTony).
let tonyEtat = lire("carnet:tony", {}), tonyEnvois = lire("carnet:tony-envois", []), tonyLu = lire("carnet:tony-lu", "");
let tonyPasse = false, tonyRelancer = false, tonyMinuteur = 0, tonyPanne = "", tonyHtml = null, tonyOuvert = false, tonyConfirme = 0;
const tonyVuA = {};   // uid → première fois vu déposé (l'horloge du téléphone, pas celle de la base)
const TONY_REFUS = { "54000": "trop de messages en attente", "22023": "message vide", "23514": "message trop long" };
const TONY_IDEES = ["Je fais quoi aujourd'hui ?", "Je monte les charges ?", "Peu d'énergie : j'allège ?"];

function seanceDeTony() {
  if (!doc) return "";
  const { faites, prevues } = avancement(doc);
  return seancePourTony(doc, { faites, prevues, reste: exosAffiches(doc).filter(resteSeries),
    format: (xs) => (xs.some((x) => x.u === "s") ? xs.map((x) => `${x.r} s`).join(", ") : formatSeries(xs.map((x) => [x.c, x.r]), xs.map((x) => x.e ?? null))) });
}
function direATony(texte, genre = "dire") {
  texte = String(texte ?? "").trim().slice(0, 4000);
  if (genre === "dire" && !texte) return false;
  const uid = `${Date.now().toString(36)}-${nouvelId()}${nouvelId()}`;
  // Un message refusé par la base est remplacé par le suivant.
  tonyEnvois = [...tonyEnvois.filter((m) => !m.refus), { uid, genre, texte, seance: genre === "dire" ? seanceDeTony() : "", t: Date.now() }];
  ecrire("carnet:tony-envois", tonyEnvois);
  majTony(true); passerTony();
  return true;
}
async function passerTony() {
  if (!cle) return;
  if (tonyPasse) { tonyRelancer = true; return; }
  tonyPasse = true; clearTimeout(tonyMinuteur);
  try {
    for (const m of tonyEnvois.filter((x) => !x.refus)) {
      try {
        await api("carnet_tony_dire", { p_uid: m.uid, p_genre: m.genre, p_texte: m.texte, p_seance: m.seance || null });
      } catch (e) {
        if (!TONY_REFUS[e.code]) throw e;
        tonyEnvois = tonyEnvois.map((x) => (x.uid === m.uid ? { ...x, refus: TONY_REFUS[e.code] } : x));
        ecrire("carnet:tony-envois", tonyEnvois);
        continue;
      }
      tonyEnvois = tonyEnvois.filter((x) => x.uid !== m.uid);
      tonyEtat = { ...tonyEtat, attente: [...(tonyEtat.attente || []), { uid: m.uid, genre: m.genre, texte: m.texte, depose: new Date().toISOString(), pris: null }] };
      ecrire("carnet:tony", tonyEtat); ecrire("carnet:tony-envois", tonyEnvois);
      majTony();
    }
    const r = await api("carnet_tony_lire", { p_maj: tonyEtat.doc ? tonyEtat.maj ?? null : null });
    if (r) { tonyEtat = { doc: r.doc ?? (r.maj ? tonyEtat.doc : null) ?? null, maj: r.maj ?? null, attente: r.attente || [] }; ecrire("carnet:tony", tonyEtat); }
    tonyPanne = "";
  } catch (e) {
    // Un délai dépassé (AbortSignal.timeout) est une DOMException, dont le code est un nombre : pas un refus.
    tonyPanne = typeof e.code === "string" ? "la base a refusé l'échange" : "pas de réseau";
    console.warn("Tony injoignable", e.message);
  }
  tonyPasse = false;
  majTony();
  if (tonyRelancer) { tonyRelancer = false; passerTony(); } else programmerTony();
}
// Toutes les 3 s tant qu'une réponse est attendue (même sur un autre onglet : la pastille la signale), 15 s onglet
// ouvert ; rien sinon, ni page cachée (visibilitychange relance). L'attente s'espace : 15 s après une minute, 30 s après
// cinq (service de Tony arrêté : 1 200 appels par heure pendant la séance) ; un message ou un changement d'état
// reconnu par la base repart à 3 s. Hors ligne, rien : « online » et le retour à l'écran relancent.
let tonyAttente = null;   // { quoi, depuis } : ce qu'on attend, et depuis quand
function delaiTony(attend) {
  if (!attend) { tonyAttente = null; return 15000; }
  const quoi = JSON.stringify([tonyEnvois.map((m) => m.uid), (tonyEtat.attente || []).map((m) => [m.uid, m.pris]), tonyEtat.maj]);
  if (tonyAttente?.quoi !== quoi) tonyAttente = { quoi, depuis: Date.now() };
  const t = Date.now() - tonyAttente.depuis;
  return Math.max(tonyPanne ? 8000 : 0, t < 60000 ? 3000 : t < 300000 ? 15000 : 30000);
}
function programmerTony() {
  clearTimeout(tonyMinuteur);
  const attend = attendTony(tonyEtat, tonyEnvois);
  if (!cle || document.hidden || (onglet !== "tony" && !attend)) return;
  const delai = delaiTony(attend);
  if (navigator.onLine === false) return;
  tonyMinuteur = setTimeout(passerTony, delai);
}
function suiviTony(m) {
  if (m.suivi === "refus") return `Pas envoyé : ${esc(m.refus)}`;
  if (m.suivi === "envoi") return tonyPanne ? `Pas encore parti : ${tonyPanne}. Il partira tout seul.` : "Envoi…";
  if (m.suivi !== "depose") return "";
  tonyVuA[m.uid] ||= Date.now();
  return Date.now() - tonyVuA[m.uid] > 30000 ? "Envoyé. Le serveur de Tony ne répond pas encore, il le lira à son retour." : "Envoyé";
}
function filTony() {
  const M = messagesTony(tonyEtat, tonyEnvois), v = visageTony(tonyEtat.doc?.humeur), mot = tonyEtat.doc?.mot, err = erreurTony(tonyEtat, tonyEnvois);
  const tete = `<img src="${v.image}" alt="" width="32" height="32">`;
  // Espace insécable devant : ; ? ! » (la ponctuation ne passe pas seule à la ligne).
  // Une réponse que md() ne saurait pas lire s'affiche telle quelle : l'onglet et la relecture ne tombent pas avec elle.
  const lisible = (texte) => { try { return md(texte); } catch (e) { console.warn("réponse de Tony illisible", e?.message); return esc(texte).replace(/\n/g, "<br>"); } };
  const bulle = (html, pied) => `<div class="t-msg tony">${tete}<div><div class="t-bulle">${html.replace(/ ([:;?!»])/g, "&nbsp;$1")}</div>${pied ? `<small>${pied}</small>` : ""}</div></div>`;
  const deBruce = (m, pied) => `<div class="t-msg moi"><div><div class="t-bulle">${esc(m.texte).replace(/\n/g, "<br>")}</div>${pied ? `<small>${pied}</small>` : ""}</div></div>`;
  // Rien de dit aujourd'hui : Tony en grand, son mot du jour, trois questions toutes prêtes.
  const vide = !M.length && !err;
  let h = vide ? `<div class="t-portrait"><img src="${v.image}" alt="" width="148" height="148"></div>` : "";
  if (mot?.texte) h += bulle(lisible(mot.texte), mot.source === "matin" ? "Son mot du matin" : mot.date ? `Après ta séance du ${jj(mot.date)}` : "");
  if (vide) h += `<div class="t-vide">${mot?.texte ? "" : "<p>Pose ta question, Tony connaît tes séances.</p>"}
    <div class="t-idees">${TONY_IDEES.map((x) => `<button type="button" data-tony-idee="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>`;
  for (const m of M) h += m.qui === "tony" ? bulle(lisible(m.texte), esc(m.heure)) : deBruce(m, [esc(m.heure), suiviTony(m)].filter(Boolean).join(" · "));
  if (err) h += deBruce(err, `<span class="rouge">Tony n'a pas pu répondre${err.raison ? ` (${esc(err.raison)})` : ""}</span>`)
    + `<div class="t-renvoi"><button type="button" data-tony-renvoyer>Renvoyer</button></div>`;
  if (M.some((m) => m.suivi === "ecrit")) h += `<div class="t-msg tony">${tete}<div class="t-bulle t-points" role="status" aria-label="Tony écrit"><i></i><i></i><i></i></div></div>`;
  return h;
}
// enBas : un geste de Bruce (message envoyé, onglet ouvert) ramène en bas ; une réponse n'y ramène que s'il y était.
function majTony(enBas = false) {
  const ouvert = onglet === "tony" && !!cle, el = $("#tony");
  el.classList.toggle("ouvert", ouvert);
  if (ouvert !== tonyOuvert) { tonyOuvert = ouvert; if (ouvert) { enBas = true; passerTony(); } else $("#t-texte").blur(); tailleTony(); }
  const marque = marqueTony(tonyEtat);
  if (ouvert && !document.hidden && marque !== tonyLu) { tonyLu = marque; ecrire("carnet:tony-lu", tonyLu); }
  $("#o-tony").classList.toggle("neuf", !!marque && marque !== tonyLu);
  if (!ouvert) return;
  const v = visageTony(tonyEtat.doc?.humeur), ecrit = messagesTony(tonyEtat, tonyEnvois).some((m) => m.suivi === "ecrit");
  if ($("#t-visage").dataset.image !== v.image) { $("#t-visage").dataset.image = v.image; $("#t-visage").src = v.image; $("#t-visage").alt = `Tony, ${v.libelle}`; }
  el.classList.toggle("ecrit", ecrit);
  $("#t-etat").textContent = ecrit ? "lit tes données et te répond…" : tonyPanne ? `hors ligne : ${tonyPanne}` : v.raison || "ton coach";
  $("#t-nouvelle").textContent = tonyConfirme ? "Tout effacer ?" : "Nouvelle discussion";
  $("#t-nouvelle").hidden = !messagesTony(tonyEtat, tonyEnvois).length;
  const fil = $("#t-fil"), h = filTony(), bas = enBas || fil.scrollHeight - fil.scrollTop - fil.clientHeight < 80;
  if (h !== tonyHtml) { tonyHtml = h; fil.innerHTML = h; }
  if (bas) fil.scrollTop = fil.scrollHeight;
}
// Clavier ouvert : le panneau prend exactement la place qui reste (visualViewport), sans la barre d'onglets ; le champ
// reste au-dessus du clavier, que la fenêtre rétrécisse (APK) ou non (Chrome).
let tonyHauteur = 0, tonyLargeur = 0;
function tailleTony() {
  const vv = window.visualViewport;
  if (!vv) return;
  if (tonyLargeur !== vv.width) { tonyLargeur = vv.width; tonyHauteur = 0; }   // téléphone tourné
  tonyHauteur = Math.max(tonyHauteur, vv.height, window.innerHeight);
  const clavier = tonyOuvert && document.activeElement === $("#t-texte") && vv.height < tonyHauteur - 120;
  document.body.classList.toggle("t-clavier", clavier);
  $("#tony").style.top = clavier ? `${vv.offsetTop}px` : "";
  $("#tony").style.height = clavier ? `${vv.height}px` : "";
  if (clavier) $("#t-fil").scrollTop = $("#t-fil").scrollHeight;
}
window.visualViewport?.addEventListener("resize", tailleTony);
window.visualViewport?.addEventListener("scroll", tailleTony);
function envoyerSaisieTony() {
  const c = $("#t-texte");
  if (direATony(c.value)) { c.value = ""; ecrire("carnet:tony-brouillon", ""); }
}
function clicTony(t) {
  if (!t) return;
  if (t.dataset.tonyIdee) direATony(t.dataset.tonyIdee);
  else if (t.hasAttribute("data-tony-renvoyer")) direATony(erreurTony(tonyEtat, tonyEnvois)?.texte);
  else if (t.hasAttribute("data-tony-envoyer")) envoyerSaisieTony();
  else if (t.hasAttribute("data-tony-nouvelle")) {
    clearTimeout(tonyConfirme);
    if (tonyConfirme) { tonyConfirme = 0; direATony("", "nouvelle"); }
    else { tonyConfirme = setTimeout(() => { tonyConfirme = 0; majTony(); }, 3000); majTony(); }
  }
}
// Le bouton d'envoi ne prend pas le focus : le clavier reste ouvert pour la suite.
$("#t-envoyer").addEventListener("pointerdown", (ev) => ev.preventDefault());
$("#t-texte").addEventListener("input", () => ecrire("carnet:tony-brouillon", $("#t-texte").value));
$("#t-texte").addEventListener("focus", () => setTimeout(tailleTony, 50));
$("#t-texte").addEventListener("blur", () => setTimeout(tailleTony, 50));
// Au clavier d'un ordinateur, Entrée envoie (Maj+Entrée va à la ligne) ; au téléphone, Entrée va à la ligne.
$("#t-texte").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && window.matchMedia?.("(pointer: fine)").matches) { ev.preventDefault(); envoyerSaisieTony(); }
});
$("#t-texte").value = lire("carnet:tony-brouillon", "");   // un message commencé survit à un rechargement
window.addEventListener("online", passerTony);
document.addEventListener("visibilitychange", () => { if (!document.hidden && (onglet === "tony" || attendTony(tonyEtat, tonyEnvois))) passerTony(); });

// ───────────────────────────────────────── démarrage

window.addEventListener("online", synchroniser);
// Au retour à l'écran, dans l'APK : l'heure du retour d'abord (une fin passée avant appartient au natif, majRepos),
// la fin du repos redonnée au pont (garder, sinon programmerFinPont : elle meurt avec le service), puis les gestes
// faits page cachée (repos calé sur leur ts), puis l'état complet (les appels au pont restaient en attente).
document.addEventListener("visibilitychange", () => { if (!document.hidden) {
  // La page a passé minuit (appli restée ouverte en arrière-plan) : `jour` est figé au chargement, tout ce qui
  // suivrait partirait sur la veille (séance, rotation, plan de la montre). On recharge sur le nouveau jour, sauf
  // pendant une séance commencée la veille : elle se finit d'abord.
  if (aujourdhui() !== jour && !seanceEnCours(doc)) { location.reload(); return; }
  pontVisibleA = Date.now();
  charger(true); relireMontre(); if (minu) { garder(); ecranAllume(); } else programmerFinPont();
  if (pont) { pont.etat().then(lireNotifsPont).catch((e) => console.warn("état du pont non lu", e?.message));
    recevoirPont().then(etatPontOuverture); reglerBulle(); } } });
if (minu) garder(); else programmerFinPont();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js");
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.montre) depuisMontre(e.data.montre); if (e.data?.montre || e.data?.journal) relireMontre(); });
  relireMontre(); addEventListener("focus", () => { relireMontre(); integrerAppuis(); });
  // Une nouvelle version prend la main : la page se recharge pour l'afficher tout de suite (tout est déjà
  // enregistré sur le téléphone, minuteur compris). Pas au premier lancement, où il n'y avait rien avant.
  const avait = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (avait) location.reload(); });
}
if (sansStockage) toast("Le navigateur bloque le stockage de ce site : rien n'est gardé à la fermeture.");
// Pont de l'APK (avec ou sans clé) : les écouteurs d'abord, puis etat() et la première réception (« Contrat
// commun » du pont : un message ou un changement de présence arrivé entre les deux ne se perd pas). etat() peut
// prendre ~8 s : rien ne l'attend, et la présence apprise entre-temps par l'événement, plus récente, l'emporte.
if (pont) {
  pont.addListener("messages", () => recevoirPont());
  pont.addListener("connexion", ({ presente }) => { pontPresente = !!presente; if (pontPresente) etatPontOuverture(); else pontEtatA = 0; });
  pont.etat().then((x) => {
    lireNotifsPont(x);
    if (pontPresente !== undefined) return;
    pontPresente = !!x?.presente;
    if (pontPresente) etatPontOuverture();
  }).catch(() => {});
}
// Le numéro de version, en bas de page : pour vérifier que le téléphone a bien la dernière.
const lireVersion = () => caches?.keys?.().then((ks) => {
  const v = ks.find((k) => k.startsWith("fittracking-"));
  if (v) versionVue = v.slice(11);
  const t = [v ? `FitTracking ${v.slice(12)}` : "", apkInstallee?.code ? `APK ${apkInstallee.code}` : ""].filter(Boolean).join(" · ");
  if (t) $("#version").textContent = t;
}).catch(() => {});
lireVersion();
navigator.serviceWorker?.ready?.then?.(() => setTimeout(lireVersion, 2000));   // premier lancement : le cache n'existait pas encore
// Forcer la mise à jour : le carnet resté ouvert en fond garde la version chargée à son ouverture. On
// demande la dernière au serveur puis on recharge (tout est déjà enregistré sur le téléphone, minuteur
// compris) ; une nouvelle version recharge d'elle-même par controllerchange. Hors ligne : le cache.
// Dans l'APK : la partie native (pont de la montre, service) se met à jour depuis l'appli, comme le carnet. La
// dernière APK publiée est décrite par apk.json (GitHub Pages) : { code, url } ; plus récente que celle installée
// (versionApk), le plugin la télécharge et la confie à l'installeur d'Android, qui demande confirmation (majApk).
// Une APK d'avant le 2026-12-03 n'a pas ces méthodes : elle se met à jour une dernière fois par l'USB.
// Les écrans, eux, sont téléchargés par l'APK (MiseAJourCarnet.kt) à chaque retour à l'écran. Prêts, elle prévient
// (« carnet ») et le bandeau du haut les propose : un appui les sert et recharge la page, sans fermer l'appli (APK 4,
// majCarnet et appliquerCarnet ; avant elle, ils n'arrivaient qu'au lancement suivant). Jamais d'office : un
// rechargement en pleine saisie surprendrait. Dans Chrome, le service worker recharge de lui-même.
const proposerMaj = () => { $("#maj-dispo").hidden = false; };
pont?.addListener?.("carnet", proposerMaj);
// Le service worker sert son cache d'abord : l'ancienne version s'affichait encore plusieurs secondes après l'appui. Dans
// l'APK, tous les fichiers sont sur le téléphone : rien à perdre à l'oublier. Vidéos, modèles 3D et montre restent.
async function oublierEcrans() {
  try {
    await (await navigator.serviceWorker?.getRegistration())?.unregister();
    for (const k of await caches.keys()) if (k.startsWith("fittracking-")) await caches.delete(k);
  } catch (e) { console.warn("cache des écrans non vidé", e?.message); }
}
// Rend « rechargee » (la page repart), « a-jour », ou la raison de l'échec ; null hors de l'APK 4.
async function majEcrans() {
  if (typeof pont?.majCarnet !== "function" || typeof pont.appliquerCarnet !== "function") return null;
  const b = await pont.majCarnet().catch((e) => ({ etat: "echec", raison: e?.message }));
  if (b?.etat === "a-jour") return "a-jour";
  if (b?.etat !== "prete") return b?.raison || "raison inconnue";
  await oublierEcrans();
  const r = await pont.appliquerCarnet().catch((e) => ({ ok: false, raison: e?.message }));
  return r?.ok ? "rechargee" : r?.raison || "version introuvable";
}
const APK_JSON = "https://brucemong.github.io/FitTracking/apk.json";
let apkInstallee = null, apkPubliee = null;
async function lireApk() {
  if (typeof pont?.versionApk !== "function") return;
  try {
    apkInstallee = await pont.versionApk();
    lireVersion();
    const r = await fetch(APK_JSON, { cache: "no-store", signal: auPlus(8000) });
    if (r.ok) apkPubliee = await r.json();
    if (apkAJour() === false) proposerMaj();
  } catch (e) { console.warn("version de l'APK non lue", e?.message); }
}
// true : à jour ; false : une plus récente est publiée ; null : inconnu (hors APK, hors ligne).
const apkAJour = () => (apkInstallee?.code && apkPubliee?.code ? !(apkPubliee.code > apkInstallee.code) : null);
// Lance l'installation de l'APK publiée ; rend true si Android a pris la main.
async function majApk() {
  if (apkAJour() !== false || typeof pont?.majApk !== "function") return false;
  toast("Téléchargement de l'appli Android… Android demandera de confirmer l'installation.");
  const r = await pont.majApk({ url: apkPubliee.url }).catch((e) => ({ ok: false, raison: e?.message }));
  if (!r?.ok) toast(`Mise à jour de l'appli impossible : ${r?.raison || "raison inconnue"}`);
  return !!r?.ok;
}
// Sans la permission d'Android, « désactivée » mène à son réglage ; sinon le bouton allume ou éteint la bulle.
$("#bulle").addEventListener("click", () => {
  const on = !(bulleReglage?.permise && bulleReglage?.active);
  reglerBulle({ active: on, demander: on && !bulleReglage?.permise });
});
reglerBulle();
async function mettreAJour(ev) {
  const bouton = ev.currentTarget, avant = bouton.textContent;
  const rendre = () => { bouton.textContent = avant; bouton.disabled = false; };
  bouton.textContent = "Mise à jour…"; bouton.disabled = true;
  // L'APK d'abord : une fois installée, l'appli se relance d'elle-même avec le carnet à jour.
  if (apkAJour() === null) await lireApk();
  if (await majApk()) { bouton.textContent = "Confirme l'installation"; setTimeout(rendre, 20000); return; }
  const ecrans = await majEcrans();
  if (ecrans === "rechargee") return;
  if (ecrans === "a-jour") { $("#maj-dispo").hidden = true; rendre(); return toast("Tu as déjà la dernière version", false); }
  if (ecrans) { rendre(); return toast(`Mise à jour impossible : ${ecrans}`, false); }
  // Le service worker sert le cache d'abord : si aucune nouvelle version ne s'annonce (sw.js inchangé), il reprend
  // lui-même chaque fichier de l'appli au serveur et ne remplace son cache que si tous sont arrivés (rafraichir, sw.js).
  // Le cache n'est jamais vidé : réseau qui flanche, l'appli se rouvre comme avant.
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    const sw = navigator.serviceWorker?.controller;
    if (sw && reg && !reg.installing && !reg.waiting) await new Promise((ok) => {
      const fini = (e) => { if (e.data && "rafraichi" in e.data) { navigator.serviceWorker.removeEventListener("message", fini); ok(); } };
      navigator.serviceWorker.addEventListener("message", fini);
      setTimeout(ok, 15000);
      sw.postMessage({ rafraichir: true });
    });
  } catch {}
  location.reload();
}
$("#maj").addEventListener("click", mettreAJour);
$("#maj-dispo").addEventListener("click", mettreAJour);
dessiner();
reprendrePhotos();
if (cle) charger();
recevoirPont();   // après charger : la réception attend sa lecture du serveur
lireApk();
