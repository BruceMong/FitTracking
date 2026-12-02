// Logique pure des appuis venus de la montre : garde anti-doublon, série notée depuis un appui, fin du repos.
// Pur à dessein (ni DOM, ni localStorage, ni réseau) : il se teste seul, et app.js lui passe l'état en argument.

const lignes = (d) => (d?.exos || []).flatMap((e) => [...(e.series || []), ...(e.ech || [])]);

// "invalide" | "doublon" | "deja-note" | "noter"
// Doublon : le même appui reçu deux fois (Bluetooth puis base), reconnu à son id ET à son heure (mt, le ts de
// l'appui gardé sur la ligne). L'id seul ne suffit pas : il vaut le rang (« jour|nom|1 »), et une série retirée au
// téléphone décale les suivantes sans changer leur marque ; l'appui suivant, sur le rang redevenu libre, porte
// alors l'id d'une ligne qui existe encore, et il était refusé indéfiniment. Une ligne d'avant le 2026-12-02,
// sans mt, garde l'ancienne règle (l'id suffit, où qu'elle soit) : son heure n'est pas connue, et le jour de la
// mise à jour la copie de son appui rendue par la base, sur un rang libre, aurait été notée en double.
// Déjà noté : le rang de l'appui est occupé. Sauf par une ligne que la montre a notée, après lui, pour un rang plus
// grand (marque « jour|nom|3 » au rang 2) : l'appui du rang 2, perdu par le Bluetooth (téléphone hors de portée) et rendu
// plus tard par la base, manque encore. Il se note, à sa place (placeAppui) ; jugé « déjà noté », il était perdu.
export function verdictAppui(d, a) {
  if (!a?.id || !a.nom || !a.jour || !Number.isInteger(a.k) || a.k < 0) return "invalide";
  if (lignes(d).some((s) => s.m === a.id && (s.mt == null || s.mt === a.ts))) return "doublon";
  const n = listeDe(d, a)?.length || 0;
  return n >= a.k + 1 && placeAppui(d, a) > a.k ? "deja-note" : "noter";
}

// Les séries (ou les échauffements) de l'exercice de l'appui, et le rang, à la montre, d'une ligne qu'elle a
// notée ce jour-là pour cet exercice (lu dans sa marque), null pour toute autre ligne.
const listeDe = (d, a) => { const e = d?.exos?.find((x) => x.nom === a.nom); return a.ech ? e?.ech : e?.series; };
function rangMarque(s, a) {
  const p = `${a.jour}|${a.nom}|${a.ech ? "e" : ""}`;
  const r = typeof s.m === "string" && s.m.startsWith(p) ? s.m.slice(p.length) : "";
  return /^\d+$/.test(r) ? Number(r) : null;
}
/** Où noter l'appui parmi les lignes de son exercice : avant la première que la montre a notée pour un rang plus
 *  grand ET après lui (son heure, mt), sinon à la fin. L'heure compte : après des séries retirées au téléphone, la
 *  montre refait « la 3e » alors qu'une « 4e » plus ancienne est encore là ; ce nouvel appui est le dernier, il ne
 *  passe pas devant elle (le rang seul le plaçait au milieu, et sa réserve allait à côté). */
export function placeAppui(d, a) {
  const l = listeDe(d, a) || [];
  const i = l.findIndex((s) => { const r = rangMarque(s, a); return r != null && r > a.k && s.mt != null && s.mt > a.ts; });
  return i < 0 ? l.length : i;
}

// Ajoute la série de l'appui à la séance `d` (créée au besoin), à sa place (placeAppui), et la rend. Un jour excusé
// ne l'est plus.
export function noterAppui(d, a) {
  let e = d.exos.find((x) => x.nom === a.nom);
  if (!e) d.exos.push(e = { nom: a.nom, series: [] });
  const s = { c: a.c, r: a.r };
  if (a.u === "s") s.u = "s";
  s.t = a.t;
  s.m = a.id;
  if (a.ts != null) s.mt = a.ts;   // l'heure de l'appui : avec l'id, ce qui le distingue d'un autre du même rang
  const l = a.ech ? (e.ech ||= []) : e.series;
  l.splice(placeAppui(d, a), 0, s);
  if (d.excuse) d.excuse = null;
  return s;
}

// Instant (ms) où le repos de l'étape finit, calé sur l'appui ; null s'il n'y en a pas ou s'il est déjà passé.
export function finReposAppui(a, maintenant) {
  if (!a.repos) return null;
  const fin = (a.ts + a.repos) * 1000;
  return fin > maintenant ? fin : null;
}

// Clé de comparaison d'un plan : ignore `v` (version du document), pas les étapes.
export const clePlan = (plan) => JSON.stringify({ jour: plan.jour, etapes: plan.etapes });
