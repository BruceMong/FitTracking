// Réunir deux versions de la même journée, écrites chacune de son côté (téléphone, autre navigateur, PC), à partir de la
// dernière version commune : ce qu'un seul côté a changé est pris, ce qu'un seul a ajouté est gardé, ce qu'un seul a
// retiré reste retiré. Changé des deux côtés : la version d'ici l'emporte. Sans version commune (base null), rien ne
// passe pour retiré. Fonctions pures, aucune entrée n'est modifiée.

const copie = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
// Comparaison insensible à l'ordre des clés : jsonb les range à sa façon.
function canon(x) {
  if (Array.isArray(x)) return x.map(canon);
  if (x && typeof x === "object") return Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => [k, canon(x[k])]));
  return x;
}
export const pareil = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const objet = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const vide = (x) => x == null || x === "" || (Array.isArray(x) && !x.length) || (objet(x) && !Object.keys(x).length);

// L'identité d'un élément de liste : un exercice par son nom, un repas par son id (deux peuvent être de la
// même minute), une série par son heure (une correction la garde), sinon sa
// valeur. Deux identiques (deux séries à la même seconde) sont distinguées par leur rang.
function cles(l) {
  const vus = {};
  return l.map((x) => {
    const c = objet(x) ? (x.nom != null ? `n:${x.nom}` : x.id != null ? `i:${x.id}` : x.t != null ? `t:${x.t}` : JSON.stringify(canon(x))) : JSON.stringify(x);
    return `${c}#${vus[c] = (vus[c] || 0) + 1}`;
  });
}

// Les heures d'une même séance, rangeables : commencée le soir (après 18 h), celles d'avant 6 h sont du lendemain.
export function rangHeure(ts) {
  const soir = ts.some((t) => t >= "18");
  return (t) => (soir && t < "06" ? "1" : "0") + t;
}

function listes(b, l, d) {
  const table = (x) => { const k = cles(x); return { k, m: new Map(k.map((c, i) => [c, x[i]])) }; };
  const B = table(b), L = table(l), D = table(d), gardes = new Map();
  for (const c of new Set([...L.k, ...D.k])) {
    const v = reunir(B.m.get(c), L.m.get(c), D.m.get(c));
    if (v !== undefined) gardes.set(c, v);
  }
  // L'ordre : celui du côté qui a tout ; quand chacun a ajouté, celui d'ici, et les séries se rangent par heure.
  const tout = (T) => [...gardes.keys()].every((c) => T.m.has(c));
  if (tout(L)) return L.k.filter((c) => gardes.has(c)).map((c) => gardes.get(c));
  if (tout(D)) return D.k.filter((c) => gardes.has(c)).map((c) => gardes.get(c));
  const r = [...gardes.values()];
  if (!r.every((x) => objet(x) && x.t != null && x.nom == null)) return r;
  const rang = rangHeure(r.map((x) => x.t));
  return r.sort((x, y) => (rang(x.t) < rang(y.t) ? -1 : rang(x.t) > rang(y.t) ? 1 : 0));
}

// b, l, d : la version commune, celle d'ici, celle de la base ; undefined = absent.
function reunir(b, l, d) {
  if (pareil(l, d)) return copie(l);
  if (b !== undefined && pareil(l, b)) return copie(d);
  if (b !== undefined && pareil(d, b)) return copie(l);
  // Un exercice vidé de sa dernière série quitte la séance : c'est une liste vide, pas un refus de ce que l'autre a ajouté.
  if (b !== undefined && Array.isArray(b?.series) && (l === undefined || d === undefined)) {
    const sans = { ...b, series: [], ...(b.ech ? { ech: [] } : {}) }, r = reunir(b, l ?? sans, d ?? sans);
    return r.series?.length || r.ech?.length || r.note ? r : undefined;
  }
  if (l === undefined) return copie(d);   // retiré ici, mais changé là-bas depuis (ou jamais connu) : gardé
  if (d === undefined) return copie(l);
  if (Array.isArray(l) && Array.isArray(d)) return listes(Array.isArray(b) ? b : [], l, d);
  if (objet(l) && objet(d)) {
    const r = {}, B = objet(b) ? b : {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(d)])) { const v = reunir(B[k], l[k], d[k]); if (v !== undefined) r[k] = v; }
    return r;
  }
  return vide(l) && b === undefined ? copie(d) : copie(l);
}

// Deux documents de la même journée. Le type est proposé par la rotation à l'ouverture : tant que rien n'est noté ici,
// celui de la base prime. maj : la plus récente des deux (sauver la fera avancer).
export function reunirSeances(base, ici, distant) {
  const r = reunir(base ?? undefined, ici, distant), series = (d) => d.exos?.some((e) => e.series?.length || e.ech?.length);
  if (!series(ici) && series(distant)) r.type = distant.type;
  r.maj = Date.parse(ici.maj || 0) >= Date.parse(distant.maj || 0) ? ici.maj : distant.maj;
  return r;
}
