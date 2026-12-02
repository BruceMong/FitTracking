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
export function verdictAppui(d, a) {
  if (!a?.id || !a.nom || !a.jour || !Number.isInteger(a.k) || a.k < 0) return "invalide";
  if (lignes(d).some((s) => s.m === a.id && (s.mt == null || s.mt === a.ts))) return "doublon";
  const e = d?.exos?.find((x) => x.nom === a.nom);
  return ((a.ech ? e?.ech : e?.series)?.length || 0) >= a.k + 1 ? "deja-note" : "noter";
}

// Ajoute la série de l'appui à la séance `d` (créée au besoin) et la rend. Un jour excusé ne l'est plus.
export function noterAppui(d, a) {
  let e = d.exos.find((x) => x.nom === a.nom);
  if (!e) d.exos.push(e = { nom: a.nom, series: [] });
  const s = { c: a.c, r: a.r };
  if (a.u === "s") s.u = "s";
  s.t = a.t;
  s.m = a.id;
  if (a.ts != null) s.mt = a.ts;   // l'heure de l'appui : avec l'id, ce qui le distingue d'un autre du même rang
  if (a.ech) (e.ech ||= []).push(s); else e.series.push(s);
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
