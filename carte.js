// La carte de progression façon jeu : une route en zigzag à travers six décors (Prairie, Forêt, Toundra,
// Désert, Volcan, Valhalla), vingt points par décor, cent vingt en tout. Idée prise à l'appli RepLog, règles
// du carnet. Pur à dessein (ni DOM, ni localStorage, ni réseau) : il se teste seul, et app.js lui passe les
// jours en argument.
//
// Les règles :
// - On part du lundi de la semaine du premier jour connu (séance ou jour excusé), au pas 0.
// - Chaque jour avec une séance (muscu ou course) avance d'un pas : un jour = un pas au plus.
// - À la fin de chaque semaine finie (lundi-dimanche, toutes celles d'avant la semaine en cours), on compte
//   les séances plus les jours excusés sans séance. Sous SEMAINE_TENUE (3), on recule de 3 − compte pas.
//   Un jour excusé vaut donc une séance : il n'avance pas, mais ne fait jamais reculer. La semaine en cours
//   ne fait jamais reculer.
// - On ne recule jamais sous le premier pas du décor où l'on est (le décor atteint est acquis), ni sous 0.
//   On s'arrête au pas 119, au bout du Valhalla ; une semaine manquée peut encore y faire reculer (pas sous
//   le pas 100), mais la date où le bout a été atteint la première fois reste (termine).
// - La première semaine (celle du premier jour connu) ne fait jamais reculer : elle est souvent entamée.
// - Les jours après aujourd'hui sont ignorés (un voyage noté d'avance, par exemple).
//
// Les dates sont des chaînes ISO de jour (« AAAA-MM-JJ ») ; les calculs passent par un numéro de jour UTC,
// jamais par l'heure locale : le passage à l'heure d'hiver ne décale aucun lundi.
//
// Les exports :
// - DECORS : [{ id, nom, article, couleurs: { fond: [haut, bas], route, trait, accent, texte } }] × 6.
// - PAS_PAR_DECOR = 20, PAS_TOTAL = 120, SEMAINE_TENUE = 3 (même valeur que dans app.js).
// - lundiDe(iso) → l'ISO du lundi de sa semaine.
// - etatCarte({ jours, excuses, aujourdhui }) → {
//     pas,            0..119, le point global où l'on est
//     decor,          0..5, index dans DECORS
//     pasDansDecor,   0..19, le point dans le décor (affiché pasDansDecor + 1 « sur 20 »)
//     atteints,       { index du décor: ISO du jour où il a été atteint la première fois } (0 : le lundi de départ)
//     termine,        ISO du jour où le pas 119 a été atteint la première fois, sinon null
//     semaines,       les 12 dernières semaines finies, de la plus ancienne à la plus récente :
//                     [{ lundi, seances, excuses (excusés sans séance), compte, avance (pas gagnés),
//                        manque (3 − compte, 0 si tenue), recul (pas reculés pour de bon, après le plancher), pas }]
//     avanceSemaine,  pas gagnés depuis le lundi de la semaine en cours
//     prochainDans,   séances avant le premier point du décor suivant, null dans le Valhalla
//     depart, lundi   ISO du lundi de départ (null sans aucun jour) et du lundi de la semaine en cours
//   }
//   jours : tableau ou Set d'ISO avec une séance ; excuses : { iso: [motif, note] } ; aujourdhui : ISO.
// - svgCarte(etat) → « <svg viewBox="0 0 340 460"> » : le décor courant en entier, l'aperçu du suivant en haut.
// - bandeauDecors(etat) → HTML : les six décors en ligne, atteints en couleur, le courant cerné.
// - texteCarte(etat) → « Forêt · pas 7 sur 20 · la Toundra dans 14 séances ».

export const PAS_PAR_DECOR = 20;
export const PAS_TOTAL = 120;
export const SEMAINE_TENUE = 3;
const DERNIER = PAS_TOTAL - 1;
const JOURNAL = 12;

export const DECORS = [
  { id: "prairie", nom: "Prairie", article: "la",
    couleurs: { fond: ["#24502c", "#143520"], route: "#6b5a3c", trait: "#d8c08a", accent: "#30d158", texte: "#0b1f10" } },
  { id: "foret", nom: "Forêt", article: "la",
    couleurs: { fond: ["#123122", "#0a1d14"], route: "#4d3b2a", trait: "#a88a64", accent: "#5fd3a5", texte: "#06221a" } },
  { id: "toundra", nom: "Toundra", article: "la",
    couleurs: { fond: ["#22344a", "#142130"], route: "#44576b", trait: "#d6e4f0", accent: "#8fd3ff", texte: "#0d2233" } },
  { id: "desert", nom: "Désert", article: "le",
    couleurs: { fond: ["#46301a", "#2a1c0c"], route: "#86643a", trait: "#f0d090", accent: "#ffb340", texte: "#2e1a00" } },
  { id: "volcan", nom: "Volcan", article: "le",
    couleurs: { fond: ["#33140d", "#1a0907"], route: "#5c3c31", trait: "#c89078", accent: "#ff6a3d", texte: "#2a0800" } },
  { id: "valhalla", nom: "Valhalla", article: "le",
    couleurs: { fond: ["#2e2410", "#1a1409"], route: "#5e4a22", trait: "#ffd60a", accent: "#ffd60a", texte: "#2a2000" } },
];

// ───────────────────────────────────────── les dates, sans fuseau

const JOUR_MS = 864e5;
const numero = (iso) => {
  const [a, m, j] = String(iso).slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(a, m - 1, j) / JOUR_MS);
};
const isoDe = (n) => new Date(n * JOUR_MS).toISOString().slice(0, 10);
// Le jour 0 (1970-01-01) est un jeudi : (n + 3) mod 7 vaut 0 le lundi.
const lundiNum = (n) => n - (((n + 3) % 7) + 7) % 7;
export const lundiDe = (iso) => isoDe(lundiNum(numero(iso)));

// ───────────────────────────────────────── l'état

export function etatCarte({ jours = [], excuses = {}, aujourdhui } = {}) {
  const auj = numero(aujourdhui);
  const lundi = lundiNum(auj);
  const seances = new Set(), excuse = new Set();
  for (const d of jours || []) { const n = numero(d); if (Number.isFinite(n) && n <= auj) seances.add(n); }
  for (const [d, v] of Object.entries(excuses || {})) { const n = numero(d); if (v && Number.isFinite(n) && n <= auj) excuse.add(n); }

  let premier = Infinity;
  for (const n of seances) if (n < premier) premier = n;
  for (const n of excuse) if (n < premier) premier = n;
  if (premier === Infinity) {
    return { pas: 0, decor: 0, pasDansDecor: 0, atteints: {}, termine: null, semaines: [], avanceSemaine: 0,
             prochainDans: PAS_PAR_DECOR, depart: null, lundi: isoDe(lundi) };
  }

  const depart = lundiNum(premier);
  const atteints = { 0: isoDe(depart) };
  const journal = [];
  let pas = 0, termine = null, avanceSemaine = 0;
  for (let l = depart; l <= lundi; l += 7) {
    const avant = pas;
    let nS = 0, nE = 0;
    for (let k = 0; k < 7 && l + k <= auj; k++) {
      const n = l + k;
      if (seances.has(n)) {
        nS++;
        if (pas < DERNIER) {
          pas++;
          const d = Math.floor(pas / PAS_PAR_DECOR);
          if (!(d in atteints)) atteints[d] = isoDe(n);
          if (pas === DERNIER && !termine) termine = isoDe(n);
        }
      } else if (excuse.has(n)) nE++;
    }
    if (l === lundi) { avanceSemaine = pas - avant; break; }
    const compte = nS + nE;
    // La première semaine, souvent commencée en route (premier jour un jeudi), ne fait jamais reculer.
    const manque = l === depart ? 0 : Math.max(0, SEMAINE_TENUE - compte);
    const plancher = Math.floor(pas / PAS_PAR_DECOR) * PAS_PAR_DECOR;
    const apres = Math.max(plancher, pas - manque);
    journal.push({ lundi: isoDe(l), seances: nS, excuses: nE, compte, avance: pas - avant, manque, recul: pas - apres, pas: apres });
    pas = apres;
  }

  const decor = Math.floor(pas / PAS_PAR_DECOR);
  return {
    pas, decor, pasDansDecor: pas % PAS_PAR_DECOR, atteints, termine,
    semaines: journal.slice(-JOURNAL), avanceSemaine,
    prochainDans: decor < DECORS.length - 1 ? (decor + 1) * PAS_PAR_DECOR - pas : null,
    depart: isoDe(depart), lundi: isoDe(lundi),
  };
}

// ───────────────────────────────────────── les textes

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const jjmm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

export function texteCarte(etat) {
  const d = DECORS[etat.decor];
  const tete = `${d.nom} · pas ${etat.pasDansDecor + 1} sur ${PAS_PAR_DECOR}`;
  if (etat.prochainDans == null) return etat.pasDansDecor === PAS_PAR_DECOR - 1 ? `${tete} · bout de la carte atteint` : `${tete} · dernier décor`;
  const s = DECORS[etat.decor + 1];
  return `${tete} · ${s.article} ${s.nom} dans ${etat.prochainDans} séance${etat.prochainDans > 1 ? "s" : ""}`;
}

export function bandeauDecors(etat) {
  const cases = DECORS.map((d, i) => {
    const date = etat.atteints?.[i];
    const atteint = date != null || i <= etat.decor;
    const courant = i === etat.decor;
    const c = d.couleurs.accent;
    const style = [
      "flex:1", "min-width:0", "text-align:center", "font-size:11px", "line-height:1.2", "padding:5px 0", "border-radius:7px",
      "white-space:nowrap", "overflow:hidden", "text-overflow:ellipsis",
      atteint ? `background:${c}26;color:${c}` : "background:var(--carte2);color:var(--doux)",
      courant ? `box-shadow:inset 0 0 0 1.5px ${c};font-weight:700` : "",
    ].filter(Boolean).join(";");
    const titre = atteint ? `${d.nom}${date ? ` · atteint le ${jjmm(date)}` : ""}` : `${d.nom} · pas encore atteint`;
    return `<span class="decor${atteint ? " atteint" : ""}${courant ? " courant" : ""}" style="${style}" title="${esc(titre)}">${esc(d.nom)}</span>`;
  }).join("");
  return `<div class="decors-bandeau" style="display:flex;gap:4px">${cases}</div>`;
}

// ───────────────────────────────────────── le dessin

const W = 340, H = 460;
const HORIZON = 96;                                 // au-dessus : l'aperçu du décor suivant
const XS = [55, 112.5, 170, 227.5, 285];            // cinq points par rangée, quatre rangées par décor
const Y0 = 432, RANG = 92, PENTE = 8, BOUCLE = 52;
const f = (v) => Math.round(v * 10) / 10;

// Le point i de la route (0..19 : le décor courant ; 20.. : l'aperçu du suivant).
function position(i) {
  const r = Math.floor(i / 5), j = i % 5;
  return [r % 2 ? XS[4 - j] : XS[j], Y0 - r * RANG - j * PENTE];
}

// Le tronçon de route du point a au point b, en chemin SVG : droit dans une rangée, en boucle au virage.
function chemin(a, b) {
  let [x, y] = position(a);
  let d = `M${x},${y}`;
  for (let i = a + 1; i <= b; i++) {
    const [x2, y2] = position(i);
    if (i % 5) d += ` L${x2},${y2}`;
    else { const s = x > 170 ? BOUCLE : -BOUCLE; d += ` C${x + s},${y} ${x2 + s},${y2} ${x2},${y2}`; }
    [x, y] = [x2, y2];
  }
  return d;
}

// Des points le long de la route, pour tenir le décor à distance.
function echantillons(a, b) {
  const out = [];
  for (let i = a; i < b; i++) {
    const [x, y] = position(i), [x2, y2] = position(i + 1);
    if ((i + 1) % 5) for (let t = 0; t < 1; t += 0.1) out.push([x + (x2 - x) * t, y + (y2 - y) * t]);
    else {
      const s = x > 170 ? BOUCLE : -BOUCLE;
      for (let t = 0; t < 1; t += 0.08) {
        const u = 1 - t;
        out.push([u * u * u * x + 3 * u * u * t * (x + s) + 3 * u * t * t * (x2 + s) + t * t * t * x2,
                  u * u * u * y + 3 * u * u * t * y + 3 * u * t * t * y2 + t * t * t * y2]);
      }
    }
  }
  out.push(position(b));
  return out;
}

// Pseudo-aléatoire à graine (mulberry32) : le même décor à chaque affichage.
function hasard(graine) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// n emplacements dans la zone, loin de la route, des cartouches et les uns des autres ; triés de haut en bas
// pour que les plus proches (plus bas) passent devant.
function placer(r, n, zone, route, interdits, taille) {
  const out = [];
  for (let essai = 0; out.length < n && essai < n * 40; essai++) {
    const x = zone.x0 + r() * (zone.x1 - zone.x0), y = zone.y0 + r() * (zone.y1 - zone.y0), s = 0.8 + r() * 0.5;
    const R = taille * s, cy = y - R * 0.7;
    if (route.some(([px, py]) => Math.hypot(px - x, py - cy) < R + 14)) continue;
    if (interdits.some((b) => x + R > b.x0 && x - R < b.x1 && y > b.y0 && cy - R < b.y1)) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.y - y) < (R + o.R) * 0.75)) continue;
    out.push({ x, y, s, R, t: r() });
  }
  return out.sort((a, b) => a.y - b.y);
}

// Les motifs, posés « au pied » en (x, y), à l'échelle s.
const M = {
  herbe: (x, y, s, c) => `<path d="M${f(x - 4 * s)},${f(y)} q${f(s)},${f(-5 * s)} ${f(-1.5 * s)},${f(-9 * s)} M${f(x)},${f(y)} q${f(s)},${f(-6 * s)} 0,${f(-12 * s)} M${f(x + 4 * s)},${f(y)} q${f(-0.5 * s)},${f(-5 * s)} ${f(2 * s)},${f(-9 * s)}" stroke="${c}" stroke-width="1.7" fill="none" stroke-linecap="round"/>`,
  fleur: (x, y, s, c) => {
    const cy = y - 10 * s, p = 2.9 * s;
    let h = `<path d="M${f(x)},${f(y)} L${f(x)},${f(cy)}" stroke="#3f8f4a" stroke-width="1.3"/>`;
    for (let k = 0; k < 5; k++) { const a = k * 1.2566; h += `<circle cx="${f(x + Math.cos(a) * p)}" cy="${f(cy + Math.sin(a) * p)}" r="${f(2.3 * s)}" fill="${c}"/>`; }
    return h + `<circle cx="${f(x)}" cy="${f(cy)}" r="${f(1.6 * s)}" fill="#ffd60a"/>`;
  },
  buisson: (x, y, s, c, c2) => `<circle cx="${f(x - 5 * s)}" cy="${f(y - 5 * s)}" r="${f(5.5 * s)}" fill="${c}"/><circle cx="${f(x + 5 * s)}" cy="${f(y - 5 * s)}" r="${f(5 * s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y - 9 * s)}" r="${f(6 * s)}" fill="${c2}"/>`,
  sapin: (x, y, s, c, c2) => {
    let h = `<rect x="${f(x - 1.8 * s)}" y="${f(y - 6 * s)}" width="${f(3.6 * s)}" height="${f(6 * s)}" fill="#4a3020"/>`;
    for (const [b, l, ht] of [[6, 12, 13], [14, 9.5, 12], [21, 7, 11]])
      h += `<path d="M${f(x - l * s)},${f(y - b * s)} L${f(x)},${f(y - (b + ht) * s)} L${f(x + l * s)},${f(y - b * s)}Z" fill="${c}"/><path d="M${f(x)},${f(y - (b + ht) * s)} L${f(x + l * s)},${f(y - b * s)} L${f(x)},${f(y - b * s)}Z" fill="${c2}"/>`;
    return h;
  },
  champignon: (x, y, s) => `<rect x="${f(x - 1.5 * s)}" y="${f(y - 6 * s)}" width="${f(3 * s)}" height="${f(6 * s)}" rx="1" fill="#e8dcc8"/><path d="M${f(x - 6 * s)},${f(y - 5 * s)} a${f(6 * s)},${f(5 * s)} 0 0 1 ${f(12 * s)},0Z" fill="#e0453a"/><circle cx="${f(x - 2 * s)}" cy="${f(y - 8 * s)}" r="${f(1 * s)}" fill="#fff"/><circle cx="${f(x + 2.5 * s)}" cy="${f(y - 7 * s)}" r="${f(0.8 * s)}" fill="#fff"/>`,
  pinBlanc: (x, y, s) => {
    let h = `<rect x="${f(x - 1.6 * s)}" y="${f(y - 5 * s)}" width="${f(3.2 * s)}" height="${f(5 * s)}" fill="#5a4a3a"/>`;
    for (const [b, l, ht] of [[5, 11, 12], [12, 8.5, 11], [19, 6, 10]])
      h += `<path d="M${f(x - l * s)},${f(y - b * s)} L${f(x)},${f(y - (b + ht) * s)} L${f(x + l * s)},${f(y - b * s)}Z" fill="#e6eef6" stroke="#9fb3c8" stroke-width="0.8"/>`;
    return h;
  },
  rocherNeige: (x, y, s) => `<path d="M${f(x - 10 * s)},${f(y)} L${f(x - 7 * s)},${f(y - 8 * s)} L${f(x - 1 * s)},${f(y - 12 * s)} L${f(x + 6 * s)},${f(y - 9 * s)} L${f(x + 10 * s)},${f(y)}Z" fill="#56677a"/><path d="M${f(x - 7 * s)},${f(y - 8 * s)} L${f(x - 1 * s)},${f(y - 12 * s)} L${f(x + 6 * s)},${f(y - 9 * s)} L${f(x + 2 * s)},${f(y - 7 * s)} L${f(x - 3 * s)},${f(y - 8.5 * s)}Z" fill="#eef4fa"/>`,
  cactus: (x, y, s) => {
    const c = "#4f8a3c";
    return `<path d="M${f(x)},${f(y)} L${f(x)},${f(y - 22 * s)}" stroke="${c}" stroke-width="${f(6 * s)}" stroke-linecap="round"/>`
      + `<path d="M${f(x)},${f(y - 9 * s)} L${f(x - 7 * s)},${f(y - 9 * s)} L${f(x - 7 * s)},${f(y - 16 * s)}" stroke="${c}" stroke-width="${f(4 * s)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<path d="M${f(x)},${f(y - 13 * s)} L${f(x + 6 * s)},${f(y - 13 * s)} L${f(x + 6 * s)},${f(y - 19 * s)}" stroke="${c}" stroke-width="${f(4 * s)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<path d="M${f(x + 1 * s)},${f(y - 2 * s)} L${f(x + 1 * s)},${f(y - 21 * s)}" stroke="#6aa852" stroke-width="${f(1.2 * s)}" stroke-linecap="round"/>`;
  },
  pierre: (x, y, s, c) => `<ellipse cx="${f(x)}" cy="${f(y - 2.5 * s)}" rx="${f(5 * s)}" ry="${f(3 * s)}" fill="${c}"/>`,
  broussaille: (x, y, s) => `<path d="M${f(x - 6 * s)},${f(y)} q${f(3 * s)},${f(-10 * s)} ${f(6 * s)},${f(-3 * s)} q${f(3 * s)},${f(-9 * s)} ${f(6 * s)},${f(3 * s)} M${f(x - 3 * s)},${f(y)} q${f(2 * s)},${f(-8 * s)} ${f(5 * s)},${f(-6 * s)}" stroke="#9a7a48" stroke-width="1.2" fill="none" stroke-linecap="round"/>`,
  roche: (x, y, s) => `<path d="M${f(x - 11 * s)},${f(y)} L${f(x - 8 * s)},${f(y - 9 * s)} L${f(x - 2 * s)},${f(y - 13 * s)} L${f(x + 5 * s)},${f(y - 10 * s)} L${f(x + 11 * s)},${f(y)}Z" fill="#3e2823"/><path d="M${f(x - 8 * s)},${f(y - 9 * s)} L${f(x - 2 * s)},${f(y - 13 * s)} L${f(x + 5 * s)},${f(y - 10 * s)}" stroke="#7a4a3a" stroke-width="1.2" fill="none"/><path d="M${f(x - 3 * s)},${f(y)} L${f(x - 1 * s)},${f(y - 6 * s)} L${f(x + 2 * s)},${f(y - 3 * s)}" stroke="#ff6a3d" stroke-width="1" fill="none" opacity=".8"/>`,
  mare: (x, y, s) => `<ellipse cx="${f(x)}" cy="${f(y - 3 * s)}" rx="${f(11 * s)}" ry="${f(5 * s)}" fill="#ff6a3d" opacity=".22"/><ellipse cx="${f(x)}" cy="${f(y - 3 * s)}" rx="${f(8 * s)}" ry="${f(3.2 * s)}" fill="#ff7a2e"/><ellipse cx="${f(x - 1.5 * s)}" cy="${f(y - 3.6 * s)}" rx="${f(4 * s)}" ry="${f(1.4 * s)}" fill="#ffd060"/>`,
  braise: (x, y, s) => `<circle cx="${f(x)}" cy="${f(y - 4 * s)}" r="${f(1.6 * s)}" fill="#ffb340"/><circle cx="${f(x + 5 * s)}" cy="${f(y - 9 * s)}" r="${f(1.1 * s)}" fill="#ff6a3d"/><circle cx="${f(x - 4 * s)}" cy="${f(y - 12 * s)}" r="${f(0.9 * s)}" fill="#ffd060"/>`,
  bouclier: (x, y, s, t) => {
    const cy = y - 9 * s, R = 8.5 * s;
    const [c1, c2] = t < 0.33 ? ["#b3261e", "#e8d9b0"] : t < 0.66 ? ["#1f4e8c", "#e8d9b0"] : ["#2f6b3a", "#ffd60a"];
    return `<circle cx="${f(x)}" cy="${f(cy)}" r="${f(R)}" fill="${c1}" stroke="#ffd60a" stroke-width="${f(1.6 * s)}"/>`
      + `<path d="M${f(x)},${f(cy - R)} L${f(x)},${f(cy + R)} M${f(x - R)},${f(cy)} L${f(x + R)},${f(cy)}" stroke="${c2}" stroke-width="${f(1.4 * s)}" opacity=".85"/>`
      + `<circle cx="${f(x)}" cy="${f(cy)}" r="${f(2.4 * s)}" fill="#ffd60a"/>`;
  },
  torche: (x, y, s) => `<path d="M${f(x)},${f(y)} L${f(x)},${f(y - 14 * s)}" stroke="#7a5a2a" stroke-width="${f(2.2 * s)}" stroke-linecap="round"/><path d="M${f(x)},${f(y - 25 * s)} q${f(5 * s)},${f(6 * s)} ${f(3 * s)},${f(9 * s)} q${f(-3 * s)},${f(3 * s)} ${f(-6 * s)},0 q${f(-2 * s)},${f(-3 * s)} ${f(3 * s)},${f(-9 * s)}Z" fill="#ff9f0a"/><path d="M${f(x)},${f(y - 21 * s)} q${f(2 * s)},${f(3 * s)} ${f(1.3 * s)},${f(4.5 * s)} q${f(-1.3 * s)},${f(1.4 * s)} ${f(-2.6 * s)},0Z" fill="#ffe680"/><circle cx="${f(x)}" cy="${f(y - 18 * s)}" r="${f(9 * s)}" fill="#ffb340" opacity=".12"/>`,
  rune: (x, y, s) => `<path d="M${f(x - 6 * s)},${f(y)} L${f(x - 6 * s)},${f(y - 12 * s)} Q${f(x)},${f(y - 18 * s)} ${f(x + 6 * s)},${f(y - 12 * s)} L${f(x + 6 * s)},${f(y)}Z" fill="#4a3c22" stroke="#8a7030" stroke-width="1"/><path d="M${f(x - 1.5 * s)},${f(y - 3 * s)} L${f(x - 1.5 * s)},${f(y - 12 * s)} L${f(x + 2.5 * s)},${f(y - 9 * s)} L${f(x - 1.5 * s)},${f(y - 6.5 * s)}" stroke="#ffd60a" stroke-width="${f(1.2 * s)}" fill="none"/>`,
};

// Les motifs d'un décor : combien, leur encombrement, et lequel tirer selon t (0..1).
const PEUPLE = [
  { n: 40, taille: 7, motif: (o) => o.t < 0.5 ? M.herbe(o.x, o.y, o.s, o.t < 0.25 ? "#3f8f4a" : "#4fa85a")
      : o.t < 0.82 ? M.fleur(o.x, o.y, o.s, ["#ff8fb1", "#ffd60a", "#f3efff", "#c89bff"][Math.floor(o.t * 97) % 4])
      : M.buisson(o.x, o.y, o.s, "#245c30", "#2f7a3e") },
  { n: 26, taille: 11, motif: (o) => o.t < 0.8 ? M.sapin(o.x, o.y, o.s, o.t < 0.4 ? "#1d6b45" : "#22784d", "#15523a")
      : o.t < 0.9 ? M.champignon(o.x, o.y, o.s) : M.buisson(o.x, o.y, o.s, "#174a32", "#1d5c3c") },
  { n: 24, taille: 10, motif: (o) => o.t < 0.7 ? M.pinBlanc(o.x, o.y, o.s) : M.rocherNeige(o.x, o.y, o.s) },
  { n: 24, taille: 10, motif: (o) => o.t < 0.55 ? M.cactus(o.x, o.y, o.s) : o.t < 0.8 ? M.pierre(o.x, o.y, o.s, "#9a7444") : M.broussaille(o.x, o.y, o.s) },
  { n: 24, taille: 10, motif: (o) => o.t < 0.6 ? M.roche(o.x, o.y, o.s) : o.t < 0.8 ? M.mare(o.x, o.y, o.s) : M.braise(o.x, o.y, o.s) },
  { n: 18, taille: 10, motif: (o) => o.t < 0.5 ? M.bouclier(o.x, o.y, o.s, (o.t * 7) % 1) : o.t < 0.8 ? M.torche(o.x, o.y, o.s) : M.rune(o.x, o.y, o.s) },
];

// Le fond d'un décor dans la bande y0..y1 : ce qui passe sous les motifs et sous la route.
function fond(d, r, y0, y1) {
  let h = "";
  const hy = () => y0 + r() * (y1 - y0);
  if (d === 0) {          // collines douces
    for (let k = 0; k < 4; k++) h += `<ellipse cx="${f(r() * W)}" cy="${f(hy())}" rx="${f(60 + r() * 60)}" ry="${f(14 + r() * 12)}" fill="#2a5a34" opacity=".35"/>`;
  } else if (d === 1) {   // sous-bois sombre
    for (let k = 0; k < 5; k++) h += `<ellipse cx="${f(r() * W)}" cy="${f(hy())}" rx="${f(40 + r() * 50)}" ry="${f(12 + r() * 10)}" fill="#06140d" opacity=".55"/>`;
  } else if (d === 2) {   // plaques de neige et flocons
    for (let k = 0; k < 6; k++) h += `<ellipse cx="${f(r() * W)}" cy="${f(hy())}" rx="${f(30 + r() * 50)}" ry="${f(8 + r() * 8)}" fill="#e8f0f8" opacity="${f(0.07 + r() * 0.07)}"/>`;
    for (let k = 0; k < (y1 - y0) / 8; k++) h += `<circle cx="${f(r() * W)}" cy="${f(hy())}" r="${f(0.7 + r() * 1)}" fill="#fff" opacity="${f(0.35 + r() * 0.4)}"/>`;
  } else if (d === 3) {   // dunes
    for (let k = 0; k < 5; k++) {
      const x = r() * W - 60, y = hy() + 10, l = 120 + r() * 100, ht = 14 + r() * 16;
      h += `<path d="M${f(x)},${f(y)} Q${f(x + l * 0.45)},${f(y - ht * 2)} ${f(x + l)},${f(y)}Z" fill="#5a3e1c" opacity=".7"/><path d="M${f(x + l * 0.2)},${f(y - ht * 0.6)} Q${f(x + l * 0.45)},${f(y - ht * 1.5)} ${f(x + l * 0.75)},${f(y - ht * 0.5)}" stroke="#a07840" stroke-width="1" fill="none" opacity=".5"/>`;
    }
  } else if (d === 4) {   // failles de lave
    for (let k = 0; k < 5; k++) {
      let x = r() * W, y = hy(), p = `M${f(x)},${f(y)}`;
      for (let s = 0; s < 5; s++) { x += 10 + r() * 16; y += (r() - 0.5) * 18; p += ` L${f(x)},${f(y)}`; }
      h += `<path d="${p}" stroke="#ff6a3d" stroke-width="6" fill="none" opacity=".15" stroke-linejoin="round"/><path d="${p}" stroke="#ff7a2e" stroke-width="1.6" fill="none" opacity=".8" stroke-linejoin="round"/>`;
    }
    for (let k = 0; k < (y1 - y0) / 14; k++) h += `<circle cx="${f(r() * W)}" cy="${f(hy())}" r="${f(0.6 + r() * 0.9)}" fill="#ffb340" opacity="${f(0.3 + r() * 0.5)}"/>`;
  } else {                // colonnes de la grande salle, éclats d'or
    for (const x of [16, 324]) h += `<rect x="${x - 7}" y="${f(y0)}" width="14" height="${f(y1 - y0)}" fill="#ffd60a" opacity=".07"/><rect x="${x - 9}" y="${f(y0)}" width="18" height="4" fill="#ffd60a" opacity=".12"/>`;
    for (let k = 0; k < (y1 - y0) / 12; k++) h += `<circle cx="${f(r() * W)}" cy="${f(hy())}" r="${f(0.6 + r() * 0.8)}" fill="#ffd60a" opacity="${f(0.2 + r() * 0.4)}"/>`;
  }
  return h;
}

// La crête qui sépare le décor courant de l'aperçu : quelques bosses, propres au décor.
function crete(d) {
  const r = hasard(9001 + d * 131);
  let p = `M0,${HORIZON}`;
  for (let x = 0; x < W; x += 68) p += ` Q${f(x + 34)},${f(HORIZON - 6 + r() * 12)} ${x + 68},${f(HORIZON - 2 + r() * 4)}`;
  return p;
}

// La grande salle au bout de la carte : pignon, colonnes, porte ouverte et lumière.
function salle() {
  const c = "#ffd60a";
  let h = `<path d="M96,${HORIZON} L96,46 L170,14 L244,46 L244,${HORIZON}Z" fill="#3a2c10" stroke="${c}" stroke-width="1.5" opacity=".95"/>`;
  h += `<path d="M86,48 L170,8 L254,48" stroke="${c}" stroke-width="3" fill="none" stroke-linejoin="round"/>`;
  for (const x of [108, 132, 208, 232]) h += `<rect x="${x - 4}" y="52" width="8" height="${HORIZON - 52}" fill="#5e4a22" stroke="${c}" stroke-width=".8"/>`;
  h += `<path d="M154,${HORIZON} L154,66 Q170,52 186,66 L186,${HORIZON}Z" fill="#ffd060"/><path d="M158,${HORIZON} L158,68 Q170,57 182,68 L182,${HORIZON}Z" fill="#fff3b0"/>`;
  for (const [x, t] of [[268, 0.1], [304, 0.5]]) h += M.bouclier(x, 88, 1.1, t);
  return h;
}

// Le point d'un décor : plein (passé), le point courant, ou estompé (à venir). Le 20e est plus grand.
function point(i, etatPoint, c, numeroAffiche) {
  const [x, y] = position(i);
  const grand = numeroAffiche === PAS_PAR_DECOR, R = grand ? 12.5 : 10;
  if (etatPoint === "passe")
    return `<circle cx="${x}" cy="${y}" r="${R}" fill="${c.accent}" stroke="#000" stroke-opacity=".35" stroke-width="2"/>`
      + `<text x="${x}" y="${y + 3.4}" font-size="9.5" font-weight="700" text-anchor="middle" fill="${c.texte}">${numeroAffiche}</text>`;
  if (etatPoint === "courant")
    return `<circle cx="${x}" cy="${y}" r="${R + 8}" fill="${c.accent}" opacity=".22"/>`
      + `<circle cx="${x}" cy="${y}" r="${R + 1.5}" fill="${c.accent}" stroke="#fff" stroke-width="2.5"/>`
      + `<text x="${x}" y="${y + 3.6}" font-size="10" font-weight="800" text-anchor="middle" fill="${c.texte}">${numeroAffiche}</text>`;
  return `<circle cx="${x}" cy="${y}" r="${R}" fill="#000" fill-opacity=".55" stroke="${c.accent}" stroke-opacity=".55" stroke-width="1.5"${grand ? ` stroke-dasharray="3 2"` : ""}/>`
    + `<text x="${x}" y="${y + 3.4}" font-size="9.5" font-weight="600" text-anchor="middle" fill="${c.accent}" fill-opacity=".7">${numeroAffiche}</text>`;
}

// Le pion posé sur le point courant.
function marqueur(i, c) {
  const [x, y] = position(i);
  const t = y - 15, cy = y - 34;
  return `<g class="marqueur"><ellipse cx="${x}" cy="${y + 1}" rx="7" ry="2.5" fill="#000" opacity=".35"/>`
    + `<path d="M${x},${t} C${x - 4},${t - 7} ${x - 10},${cy + 7} ${x - 10},${cy} A10,10 0 1 1 ${x + 10},${cy} C${x + 10},${cy + 7} ${x + 4},${t - 7} ${x},${t}Z" fill="#fff" stroke="#000" stroke-opacity=".4" stroke-width="1.2"/>`
    + `<circle cx="${x}" cy="${cy}" r="4.8" fill="${c.accent}"/></g>`;
}

function cartouche(x, y, texte, c, ancre = "start") {
  const l = texte.length * 6.4 + 16;
  const x0 = ancre === "end" ? x - l : x;
  return `<rect x="${f(x0)}" y="${y}" width="${f(l)}" height="18" rx="9" fill="#000" fill-opacity=".6" stroke="${c.accent}" stroke-opacity=".6"/>`
    + `<text x="${f(x0 + l / 2)}" y="${y + 12.5}" font-size="10.5" font-weight="700" letter-spacing=".6" text-anchor="middle" fill="${c.accent}">${esc(texte)}</text>`;
}

export function svgCarte(etat) {
  const d = Math.max(0, Math.min(DECORS.length - 1, etat?.decor ?? 0));
  const ici = Math.max(0, Math.min(PAS_PAR_DECOR - 1, etat?.pasDansDecor ?? 0));
  const dec = DECORS[d], c = dec.couleurs;
  const dernier = d === DECORS.length - 1;
  const suivant = dernier ? null : DECORS[d + 1];
  const finApercu = dernier ? PAS_PAR_DECOR - 1 : PAS_PAR_DECOR + 4;
  const route = echantillons(0, finApercu);
  const nomBas = `${dec.nom.toUpperCase()} · ${ici + 1}/${PAS_PAR_DECOR}`;
  const nomHaut = dernier ? "BOUT DE LA CARTE" : `ENSUITE · ${suivant.nom.toUpperCase()}`;
  const interdits = [
    { x0: W - 8 - nomBas.length * 6.4 - 16, x1: W, y0: H - 28, y1: H },
    { x0: 0, x1: 16 + nomHaut.length * 6.4 + 16, y0: 0, y1: 30 },
  ];

  let s = `<svg class="carte-jeu" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(texteCarte({ decor: d, pasDansDecor: ici, prochainDans: dernier ? null : PAS_PAR_DECOR - ici }))}" font-family="system-ui, -apple-system, Roboto, sans-serif">`;
  s += `<defs><linearGradient id="carte-fond-${d}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.fond[0]}"/><stop offset="1" stop-color="${c.fond[1]}"/></linearGradient>`;
  if (suivant) s += `<linearGradient id="carte-fond-${d + 1}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${suivant.couleurs.fond[1]}"/><stop offset="1" stop-color="${suivant.couleurs.fond[0]}"/></linearGradient>`;
  s += `<linearGradient id="carte-fondu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".85"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>`;

  // Le décor courant, en entier.
  s += `<rect width="${W}" height="${H}" rx="14" fill="url(#carte-fond-${d})"/>`;
  s += fond(d, hasard(1000 + d * 97), HORIZON + 10, H - 6);
  for (const o of placer(hasard(5000 + d * 211), PEUPLE[d].n, { x0: 6, x1: W - 6, y0: HORIZON + 22, y1: H - 4 }, route, interdits, PEUPLE[d].taille))
    s += PEUPLE[d].motif(o);

  // L'aperçu du décor suivant (ou la grande salle au bout), au-dessus de la crête.
  const ciel = suivant ? `url(#carte-fond-${d + 1})` : "#3a2a0c";
  s += `<path d="${crete(d)} L${W},0 L0,0Z" fill="${ciel}"/>`;
  if (suivant) {
    s += fond(d + 1, hasard(1000 + (d + 1) * 97), 8, HORIZON - 6);
    for (const o of placer(hasard(5000 + (d + 1) * 211), 7, { x0: 6, x1: W - 6, y0: 26, y1: HORIZON - 4 }, route, interdits, PEUPLE[d + 1].taille))
      s += PEUPLE[d + 1].motif(o);
  } else {
    for (let k = 0; k < 7; k++) s += `<path d="M170,40 L${f(170 + Math.cos(Math.PI * (k + 1) / 8) * 190)},${f(40 - Math.sin(Math.PI * (k + 1) / 8) * 190)}" stroke="#ffd60a" stroke-width="10" opacity=".05"/>`;
    s += salle();
  }
  s += `<path d="${crete(d)}" stroke="${suivant ? suivant.couleurs.accent : "#ffd60a"}" stroke-opacity=".35" stroke-width="1.5" fill="none"/>`;
  s += `<rect width="${W}" height="26" fill="url(#carte-fondu)"/>`;

  // La route : le sol, le trait du milieu, puis le chemin déjà fait en couleur.
  const [xf, yf] = position(PAS_PAR_DECOR - 1);
  const total = chemin(0, PAS_PAR_DECOR - 1) + (dernier ? ` C${xf},${yf - 20} 170,${HORIZON + 14} 170,${HORIZON}` : "");
  s += `<path d="${total}" stroke="${c.route}" stroke-width="15" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  s += `<path d="${total}" stroke="${c.trait}" stroke-width="1.5" stroke-dasharray="5 7" fill="none" opacity=".45"/>`;
  if (suivant) {
    const apres = chemin(PAS_PAR_DECOR - 1, finApercu);
    s += `<path d="${apres}" stroke="${suivant.couleurs.route}" stroke-width="15" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/>`;
    s += `<path d="${apres}" stroke="${suivant.couleurs.trait}" stroke-width="1.5" stroke-dasharray="5 7" fill="none" opacity=".35"/>`;
  }
  if (ici) s += `<path d="${chemin(0, ici)}" stroke="${c.accent}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>`;

  // Les points : l'aperçu (trois, estompés), puis les vingt du décor, puis le pion.
  if (suivant) for (let i = PAS_PAR_DECOR; i < PAS_PAR_DECOR + 3; i++) s += `<g opacity=".7">${point(i, "futur", suivant.couleurs, i - PAS_PAR_DECOR + 1)}</g>`;
  for (let i = 0; i < PAS_PAR_DECOR; i++) s += point(i, i < ici ? "passe" : i === ici ? "courant" : "futur", c, i + 1);
  s += marqueur(ici, c);

  s += cartouche(10, 8, nomHaut, suivant ? suivant.couleurs : c);
  s += cartouche(W - 8, H - 26, nomBas, c, "end");
  return s + `</svg>`;
}
