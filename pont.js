// Pont carnet ↔ montre (via le plugin de l'APK) : fonctions pures, sans DOM ni localStorage.
// Le contrat des messages est dans le plan v2 (« Messages ») ; ici, la lecture des gestes reçus de la montre et
// la fabrication des messages `plan` (compact) et `repos`.

export const GESTES = ["appui", "annuler", "plus15", "moins15", "pause", "reprendre", "passer", "regler",
  "reserve", "plus1", "exo", "choisir", "fin", "echauf", "superset", "rouvrir", "journal"];

const chaine = (s) => typeof s === "string" && s !== "";
const entier = (n, min) => Number.isInteger(n) && n >= min;
const fini = (n) => typeof n === "number" && Number.isFinite(n);
const objet = (o) => o !== null && typeof o === "object" && !Array.isArray(o);

// Pour chaque geste : les champs propres et leur contrôle (champs inconnus retirés).
const CHAMPS = {
  appui: { a: objet },
  annuler: { id: chaine },
  plus15: {}, moins15: {}, pause: {}, reprendre: {}, passer: {},
  regler: { nom: chaine, k: (k) => entier(k, 0), ech: (b) => typeof b === "boolean", champ: (c) => c === "c" || c === "r", v: fini },
  reserve: { nom: chaine, k: (k) => entier(k, 0), e: (e) => Number.isInteger(e) && e >= 0 && e <= 4 },
  plus1: { nom: chaine },
  exo: { nom: chaine, sens: (s) => s === 1 || s === -1 },
  choisir: { nom: chaine },
  fin: {},
  rouvrir: {},                                               // « Reprendre » après une fin de séance
  echauf: { nom: chaine },                                   // un échauffement de plus, à faire avant la série suivante
  superset: { nom: chaine, on: (b) => typeof b === "boolean" },   // activer (on) ou couper la paire de nom, pour la journée
  // la boîte noire de la montre (depuis le 2026-12-07) : ses dernières lignes « HH:MM:SS événement », 60 au plus
  journal: { l: (l) => Array.isArray(l) && l.length <= 60 && l.every((x) => typeof x === "string" && x.length <= 200) },
};

/** Le geste lisible `{ n, ts, g, …champs de g }`, ou null s'il est illisible. `j` (facultatif, montre d'après le
 *  2026-12-02) : le jour du plan sur lequel le geste a été fait (« AAAA-MM-JJ »), gardé s'il en a la forme, retiré
 *  sinon (le geste reste lisible : une montre ancienne ne l'envoie pas). */
export function lireGeste(m) {
  if (!objet(m) || m.type !== "geste" || !entier(m.n, 1) || !fini(m.ts) || !GESTES.includes(m.g)) return null;
  const sortie = { n: m.n, ts: m.ts, g: m.g };
  for (const [champ, ok] of Object.entries(CHAMPS[m.g])) {
    if (!ok(m[champ])) return null;
    sortie[champ] = m[champ];
  }
  if (typeof m.j === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.j)) sortie.j = m.j;
  if (m.src === "bulle") sortie.src = "bulle";   // geste de la bulle du téléphone : sa propre numérotation
  return sortie;
}

/** L'état confié à la bulle flottante de l'APK (hors de l'appli, la page dort : la bulle déroule seule ce plan).
 *  `etapes` : celles de planMontre, `charge` disant si la série porte une charge (la réserve se demande alors) ;
 *  `repos` : comme messageRepos, sans la réserve ; `ef` : la série dont la réserve est demandée ; `dg` et `bdg` : les
 *  derniers gestes de la montre et de la bulle déjà appliqués ici, pour que la bulle ne rejoue que les suivants. */
export function etatBulle(plan, minu, { actif, dg, bdg, e }) {
  const r = messageRepos(minu, { v: 0, dg, fait: null, e: null }).r;
  return {
    jour: plan.jour, actif: !!actif, dg, bdg,
    etapes: plan.etapes.map(({ id, nom, quoi, txt, repos, ech, k, c, r, u, pas, inc }) =>
      ({ id, nom, quoi, txt, repos, ech: !!ech, k, c, r, u: u ?? null, charge: pas > 0, inc: !!inc })),
    repos: r && { fin: r.fin, duree: r.duree, restant: r.p, nom: r.nom },
    ef: minu?.effort ? { nom: minu.effort.nom, k: minu.effort.i, e: e ?? null } : null,
  };
}

/** Version d'état strictement croissante, même si l'horloge est figée ou reculée. */
export const versionSuivante = (derniere, maintenant) => Math.max(maintenant, (derniere || 0) + 1);

/** Le message `repos` ; `r` est null hors d'un repos. `p`, le restant figé en pause (ms), jamais négatif : un −15 s
 *  qui épuise la pause part à 0 (illisible à la montre sinon). */
export function messageRepos(minu, { v, dg, fait, e }) {
  let r = null;
  if (minu?.mode === "repos") {
    const ef = minu.effort ? { nom: minu.effort.nom, k: minu.effort.i, e: e ?? null } : null;
    r = { id: minu.debut ?? minu.fin - minu.duree * 1000, fin: minu.fin, duree: minu.duree,
      p: minu.restant == null ? null : Math.max(0, Math.round(minu.restant * 1000)), nom: minu.nom, ef };
  }
  return { type: "repos", v, dg, fait, r };
}

const MODES = { charge: 0, reps: 1, duree: 2 };

/** Le message `plan` compact : exercices dans `x` (ordre de première apparition), étapes dans `e` ; `s`, la séance
 *  entière ([[nom, faites, prévues]], liste des exercices de la montre), `p`, les paires de superset du jour
 *  ([[nom, active 0|1, partenaire]], menu de la montre ; à part de `s`, dont une montre d'avant le 2026-12-01 refuse
 *  toute ligne qui n'a pas trois éléments), et `fin: 1` (séance terminée), s'ils sont donnés. `t` : le texte de la
 *  prochaine cible de chaque exercice de `s` (même ordre, même longueur, "" s'il est fini), à part de `s` pour la
 *  même raison et seulement avec elle. `q` : les indices (dans `e`) des étapes à charge inconnue (`inc` de
 *  planMontre : première fois, c vaut 0 mais n'est pas « pdc »), seulement s'il y en a : ni `e` ni `x` ne changent
 *  de forme, une montre plus ancienne ignore le champ. */
export function messagePlan(plan, exos, { v, dg, s, p, fin, t }) {
  const x = [], rang = new Map(), e = [], q = [];
  for (const et of plan.etapes) {
    if (!rang.has(et.nom)) {
      const ex = exos[et.nom];
      if (!ex) throw new Error(`messagePlan : l'exercice « ${et.nom} » manque à exos`);
      rang.set(et.nom, x.length);
      x.push([et.nom, ex.n, et.pas ?? 0, ex.ss ? 1 : 0, MODES[ex.mode] ?? 0]);
    }
    if (et.inc) q.push(e.length);
    e.push([rang.get(et.nom), et.k, et.c, et.r, et.repos, (et.ech ? 1 : 0) | (et.u === "s" ? 2 : 0)]);
  }
  const m = { type: "plan", v, dg, j: plan.jour, x, e };
  if (q.length) m.q = q;
  if (s) m.s = s;
  if (s && t) m.t = t;
  if (p?.length) m.p = p;
  if (fin) m.fin = 1;
  return m;
}
