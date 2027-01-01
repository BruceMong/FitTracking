// La charge dessinée (vue Exercice) : une pile de plaques à goupille pour une machine, un râtelier pour les haltères,
// une échelle de répétitions au poids du corps. Fonctions pures, sans DOM : app.js branche data-cran (charge) et
// data-barreau (répétitions) sur les mêmes gestes que les − / +.

export const CRANS = 9;   // assez pour voir autour de la charge, assez peu pour que chaque cran reste une cible du pouce

const quart = (x) => Math.round(x * 4) / 4;
const txt = (x) => String(x).replace(".", ",");

/** Les charges montrées, de la plus légère à la plus lourde. `ref` (la dernière fois) tient la fenêtre en place quand on
 *  touche un cran ; elle ne se recentre que si la charge en sort. `max` : la plus lourde de la salle. */
export function crans({ c, pas, ref = null, max = Infinity, n = CRANS }) {
  if (!(c > 0) || !(pas > 0)) return [];
  const demi = (n - 1) / 2;
  let centre = ref > 0 && Math.abs(c - ref) <= demi * pas ? ref : c;
  // La grille part de la charge : une charge hors cran (réglée au champ) reste montrée exactement.
  centre = quart(c + Math.round((centre - c) / pas) * pas);
  let bas = quart(centre - demi * pas);
  while (bas + (n - 1) * pas > max + 1e-9 && bas - pas > 0) bas = quart(bas - pas);
  while (bas <= 0) bas = quart(bas + pas);
  const out = [];
  for (let i = 0; i < n; i++) { const v = quart(bas + i * pas); if (v <= max + 1e-9 || v === c) out.push(v); }
  return out;
}

const cran = (v, classe, repere, dessin = "") => `<button data-cran="${v}" class="${classe}" aria-pressed="${classe.includes("choisi")}" aria-label="${txt(v)} kg${repere ? `, le ${repere}` : ""}"><b>${txt(v)}</b>${
  dessin}${repere ? `<small>${repere}</small>` : ""}</button>`;

/** La pile (ou le râtelier, `halteres`). `ref` et `repere` : la charge et la date de la dernière fois. */
export function pile({ c, pas, ref = null, repere = "", max = Infinity, halteres = false, n = CRANS }) {
  const vs = crans({ c, pas, ref, max, n });
  if (vs.length < 2) return "";
  return `<div class="g-pile ${halteres ? "ratelier" : "plaques"}" role="group" aria-label="Charge">${vs.map((v, i) => {
    const classe = v === c ? "choisi" : v === ref ? "avant" : v < c ? "prise" : "";
    // Un haltère grossit avec sa place dans le râtelier.
    const k = i / (vs.length - 1);
    return cran(v, classe, v === ref ? repere : "", halteres ? `<i style="--w:${Math.round(16 + 22 * k)}px;--h:${Math.round(18 + 20 * k)}px"></i>` : "");
  }).join("")}</div>`;
}

/** L'échelle : un barreau par répétition, de haut en bas. */
export function echelle({ r, ref = null, repere = "", n = CRANS }) {
  const haut = Math.max(n, r + 2, (ref || 0) + 2), bas = Math.max(1, haut - n + 1);
  let h = "";
  for (let v = haut; v >= bas; v--) h += `<button data-barreau="${v}" class="${v === r ? "choisi" : v < r ? "prise" : ""}" aria-pressed="${v === r}" aria-label="${v} répétition${v > 1 ? "s" : ""}"><b>${v}</b>${
    v === ref ? `<small>${repere}</small>` : ""}</button>`;
  return `<div class="g-pile echelle-reps" role="group" aria-label="Répétitions">${h}</div>`;
}

/** Une colonne de n plaques dont `k` pleines (historique, jauges). */
export const colonne = (k, n, classe = "") => `<span class="colonne ${classe}">${Array.from({ length: n }, (_, i) => `<i class="${i < k ? "on" : ""}"></i>`).join("")}</span>`;
