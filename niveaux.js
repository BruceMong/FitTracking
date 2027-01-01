// Les niveaux de force, d'après l'appli RepLog d'un ami (github.com/Nerumir/RepLog, src/domain/performanceLevel.ts) :
// pour chaque exercice, le 1RM estimé de la meilleure série (ou les répétitions, au poids du corps) comparé à un barème
// par sexe et poids de corps, en cinq paliers. Note continue de 1 (Débutant) à 5 (Élite), interpolée entre les seuils.
//
// Les barèmes viennent du fichier data/seed/performanceStandards.seed.ts de RepLog, barèmes « homme » seulement (profil
// Garmin de Bruce), pour les seuls exercices de force de sante/sport/exercices.md (ni posture, ni mobilité, ni cou).
// L'auteur de RepLog les a pris sur strengthlevel.com pour les mouvements courants ; ceux des machines et des poulies
// rares sont déduits ou estimés : un ordre de grandeur, pas une mesure. `replog` : l'exercice de RepLog retenu.
//
// Fonctions pures, sans DOM : testées dans test/niveaux.test.mjs.

export const PALIERS = ["Débutant", "Novice", "Intermédiaire", "Confirmé", "Élite"];

// La barre du développé couché guidé (Smith), que Bruce ne compte pas : il note les disques d'un seul côté.
// Une barre guidée pèse de 7 à 25 kg selon la machine (contrepoids) ; 15 kg en attendant de la peser.
export const BARRE_GUIDEE = 15;

// Ce que Bruce note → les vrais kilos du barème, et l'inverse (pour dire quelle charge viser).
export const CONVERSIONS = {
  "Développé couché guidé": { vers: (c) => 2 * c + BARRE_GUIDEE, depuis: (k) => (k - BARRE_GUIDEE) / 2, note: "disques d'un côté × 2 + barre" },
};
const sansConv = { vers: (c) => c, depuis: (k) => k };
export const conversion = (nom) => CONVERSIONS[nom] || sansConv;

// nom exact (exercices.md) → { replog, mesure: "kg" (1RM estimé) | "reps", tranches: [[poids min, poids max, [5 seuils]]] }
export const BAREMES = {
  "Développé couché guidé": { replog: "smith-machine-bench-press", mesure: "kg", tranches: [[0, 70, [36, 52, 72, 94, 119]],[70, 90, [53, 72, 95, 120, 148]],[90, Infinity, [68, 89, 115, 143, 173]]] },   // pecs · push
  "Développé couché haltères": { replog: "dumbbell-bench-press", mesure: "kg", tranches: [[0, 70, [13, 20, 30, 42, 55]],[70, 90, [19, 28, 40, 53, 68]],[90, Infinity, [25, 36, 48, 63, 79]]] },   // pecs · push
  "Développé incliné haltères": { replog: "dumbbell-incline-bench-press", mesure: "kg", tranches: [[0, 70, [14, 21, 29, 39, 49]],[70, 90, [22, 29, 39, 50, 62]],[90, Infinity, [28, 37, 48, 60, 73]]] },   // pecs · push
  "Développé incliné Smith": { replog: "smith-machine-incline-bench-press", mesure: "kg", tranches: [[0, 70, [26, 39, 56, 77, 100]],[70, 90, [41, 57, 79, 102, 128]],[90, Infinity, [54, 74, 97, 124, 152]]] },   // pecs · push
  "Écarté machine": { replog: "machine-pec-fly", mesure: "kg", tranches: [[0, 70, [4, 12, 26, 46, 69]],[70, 90, [8, 19, 36, 58, 84]],[90, Infinity, [13, 26, 45, 69, 98]]] },   // pecs · push
  "Écarté poulie": { replog: "cable-pec-fly", mesure: "kg", tranches: [[0, 70, [4, 12, 26, 46, 69]],[70, 90, [8, 19, 36, 58, 84]],[90, Infinity, [13, 26, 45, 69, 98]]] },   // pecs · push
  "Écarté poulie haute": { replog: "cable-high-to-low-fly", mesure: "kg", tranches: [[0, 70, [4, 12, 26, 46, 69]],[70, 90, [8, 19, 36, 58, 84]],[90, Infinity, [13, 26, 45, 69, 98]]] },   // pecs · push
  "Développé militaire": { replog: "dumbbell-seated-overhead-press", mesure: "kg", tranches: [[0, 70, [12, 17, 25, 34, 43]],[70, 90, [18, 25, 34, 44, 54]],[90, Infinity, [24, 32, 41, 52, 64]]] },   // épaules · push ; aux haltères (sport/README.md), charge d'un haltère
  "Élévations latérales poulie": { replog: "cable-low-single-arm-lateral-raise", mesure: "kg", tranches: [[0, 70, [3, 7, 13, 20, 29]],[70, 90, [5, 10, 16, 25, 34]],[90, Infinity, [7, 12, 19, 28, 39]]] },   // épaules · push
  "Épaule arrière machine": { replog: "reverse-pec-deck", mesure: "kg", tranches: [[0, 70, [8, 15, 26, 40, 58]],[70, 90, [11, 20, 33, 50, 70]],[90, Infinity, [14, 24, 40, 60, 84]]] },   // épaules arrière · push
  "Triceps poulie basse": { replog: "cable-rope-pushdown", mesure: "kg", tranches: [[0, 70, [14, 26, 43, 64, 89]],[70, 90, [22, 36, 56, 80, 107]],[90, Infinity, [29, 46, 67, 93, 122]]] },   // triceps · push
  "Triceps poulie derrière la tête": { replog: "cable-rope-overhead-tricep-extension", mesure: "kg", tranches: [[0, 70, [8, 18, 31, 49, 70]],[70, 90, [14, 26, 43, 64, 87]],[90, Infinity, [21, 35, 53, 76, 101]]] },   // triceps · push
  "Écarté inversé machine": { replog: "reverse-pec-deck", mesure: "kg", tranches: [[0, 70, [8, 15, 26, 40, 58]],[70, 90, [11, 20, 33, 50, 70]],[90, Infinity, [14, 24, 40, 60, 84]]] },   // épaules arrière · pull
  "Tirage vertical": { replog: "lat-pulldown", mesure: "kg", tranches: [[0, 70, [35, 50, 69, 90, 113]],[70, 90, [47, 64, 85, 108, 133]],[90, Infinity, [57, 76, 98, 123, 150]]] },   // dorsaux · pull
  "Tirage horizontal prise serrée": { replog: "machine-seated-cable-row", mesure: "kg", tranches: [[0, 70, [33, 49, 68, 90, 115]],[70, 90, [47, 65, 87, 112, 140]],[90, Infinity, [59, 79, 104, 131, 160]]] },   // haut du dos · pull
  "Tirage horizontal prise moyenne": { replog: "machine-seated-cable-row", mesure: "kg", tranches: [[0, 70, [33, 49, 68, 90, 115]],[70, 90, [47, 65, 87, 112, 140]],[90, Infinity, [59, 79, 104, 131, 160]]] },   // haut du dos · pull
  "Tractions": { replog: "pull-up", mesure: "reps", tranches: [[0, 70, [0, 7, 14, 23, 33]],[70, 90, [1, 7, 13, 21, 29]],[90, Infinity, [0, 6, 11, 18, 25]]] },   // dorsaux · pull
  "Face pull": { replog: "machine-face-pulls", mesure: "kg", tranches: [[0, 70, [10, 21, 37, 57, 80]],[70, 90, [15, 29, 47, 69, 95]],[90, Infinity, [21, 35, 55, 80, 107]]] },   // épaules arrière · pull
  "Curl biceps": { replog: "dumbbell-curl", mesure: "kg", tranches: [[0, 70, [6, 11, 18, 26, 36]],[70, 90, [8, 14, 22, 32, 42]],[90, Infinity, [11, 17, 26, 36, 48]]] },   // biceps · pull
  "Curl marteau": { replog: "dumbbell-hammer-curl", mesure: "kg", tranches: [[0, 70, [7, 12, 18, 26, 34]],[70, 90, [11, 16, 24, 33, 42]],[90, Infinity, [14, 21, 29, 39, 49]]] },   // biceps · pull
  "Leg curl": { replog: "seated-leg-curl", mesure: "kg", tranches: [[0, 70, [29, 45, 67, 94, 123]],[70, 90, [39, 58, 83, 112, 144]],[90, Infinity, [48, 69, 96, 127, 161]]] },   // ischios · legs
  "Leg extension": { replog: "machine-leg-extension", mesure: "kg", tranches: [[0, 70, [36, 57, 85, 119, 156]],[70, 90, [48, 72, 103, 140, 180]],[90, Infinity, [58, 85, 119, 158, 201]]] },   // quadriceps · legs
  "Presse à cuisses": { replog: "machine-leg-press", mesure: "kg", tranches: [[0, 70, [71, 115, 173, 242, 319]],[70, 90, [109, 162, 230, 309, 395]],[90, Infinity, [144, 205, 280, 366, 460]]] },   // quadriceps · legs
  "Adducteurs machine": { replog: "machine-hip-adduction", mesure: "kg", tranches: [[0, 70, [32, 55, 87, 126, 171]],[70, 90, [41, 67, 102, 145, 192]],[90, Infinity, [49, 78, 115, 159, 209]]] },   // adducteurs · legs
  "Abducteurs machine": { replog: "machine-hip-abduction", mesure: "kg", tranches: [[0, 70, [32, 55, 87, 126, 171]],[70, 90, [41, 67, 102, 145, 192]],[90, Infinity, [49, 78, 115, 159, 209]]] },   // fessiers · legs
  "Mollets": { replog: "standing-calf-raise-machine", mesure: "kg", tranches: [[0, 70, [31, 63, 110, 168, 236]],[70, 90, [49, 88, 141, 207, 282]],[90, Infinity, [65, 110, 169, 240, 320]]] },   // mollets · legs
  "Crunch poulie": { replog: "kneeling-cable-crunch", mesure: "kg", tranches: [[0, 70, [19, 34, 56, 83, 113]],[70, 90, [26, 44, 68, 97, 130]],[90, Infinity, [32, 51, 77, 108, 143]]] },   // abdos · push
  "Développé couché barre": { replog: "bench-press", mesure: "kg", tranches: [[0, 70, [42, 59, 79, 102, 128]],[70, 90, [60, 80, 104, 130, 158]],[90, Infinity, [77, 99, 125, 155, 185]]] },   // pecs · push
  "Développé incliné barre": { replog: "barbell-incline-bench-press", mesure: "kg", tranches: [[0, 70, [32, 45, 62, 82, 103]],[70, 90, [50, 66, 87, 109, 134]],[90, Infinity, [66, 86, 108, 134, 160]]] },   // pecs · push
  "Développé épaules haltères": { replog: "dumbbell-seated-overhead-press", mesure: "kg", tranches: [[0, 70, [12, 17, 25, 34, 43]],[70, 90, [18, 25, 34, 44, 54]],[90, Infinity, [24, 32, 41, 52, 64]]] },   // épaules · push
  "Élévations latérales haltères": { replog: "dumbbell-lateral-raise", mesure: "kg", tranches: [[0, 70, [3, 7, 13, 20, 29]],[70, 90, [5, 10, 16, 25, 34]],[90, Infinity, [7, 12, 19, 28, 39]]] },   // épaules · push
  "Dips": { replog: "parralel-bar-dips", mesure: "reps", tranches: [[0, 70, [1, 10, 20, 33, 46]],[70, 90, [3, 10, 20, 31, 42]],[90, Infinity, [4, 10, 19, 28, 38]]] },   // pecs · push
  "Pompes": { replog: "push-up", mesure: "reps", tranches: [[0, 70, [4, 19, 41, 67, 95]],[70, 90, [6, 20, 38, 60, 84]],[90, Infinity, [6, 19, 35, 54, 74]]] },   // pecs · push
  "Pompes piquées": { replog: "pike-push-up", mesure: "reps", tranches: [[0, 70, [0, 6, 17, 31, 45]],[70, 90, [0, 8, 17, 29, 42]],[90, Infinity, [0, 8, 16, 27, 38]]] },   // épaules · push
  "Écarté haltères": { replog: "dumbbell-chest-fly", mesure: "kg", tranches: [[0, 70, [5, 10, 18, 28, 39]],[70, 90, [8, 15, 24, 35, 47]],[90, Infinity, [11, 19, 29, 41, 54]]] },   // pecs · push
  "Kickback triceps": { replog: "dumbbell-tricep-kickback", mesure: "kg", tranches: [[0, 70, [3, 7, 14, 23, 33]],[70, 90, [5, 10, 18, 28, 40]],[90, Infinity, [7, 13, 22, 33, 46]]] },   // triceps · push
  "Curl biceps poulie": { replog: "cable-bar-curl", mesure: "kg", tranches: [[0, 70, [13, 25, 41, 61, 83]],[70, 90, [20, 33, 51, 73, 98]],[90, Infinity, [25, 41, 60, 84, 110]]] },   // biceps · pull
  "Curl incliné haltères": { replog: "dumbbell-incline-curl", mesure: "kg", tranches: [[0, 70, [7, 10, 15, 21, 27]],[70, 90, [10, 14, 20, 26, 33]],[90, Infinity, [12, 17, 23, 30, 38]]] },   // biceps · pull
  "Curl pupitre": { replog: "machine-preacher-curl", mesure: "kg", tranches: [[0, 70, [6, 11, 16, 24, 32]],[70, 90, [9, 15, 21, 30, 39]],[90, Infinity, [12, 18, 26, 35, 44]]] },   // biceps · pull
  "Flexion de poignet": { replog: "dumbbell-wrist-curl", mesure: "kg", tranches: [[0, 70, [5, 11, 21, 34, 50]],[70, 90, [7, 15, 27, 41, 58]],[90, Infinity, [10, 19, 32, 47, 65]]] },   // avant-bras · pull
  "Pullover poulie": { replog: "cable-rope-pullover", mesure: "kg", tranches: [[0, 70, [9, 17, 27, 39, 53]],[70, 90, [15, 24, 35, 49, 65]],[90, Infinity, [20, 30, 43, 58, 75]]] },   // dorsaux · pull
  "Pullover haltère": { replog: "dumbbell-pullover", mesure: "kg", tranches: [[0, 70, [9, 17, 27, 39, 53]],[70, 90, [15, 24, 35, 49, 65]],[90, Infinity, [20, 30, 43, 58, 75]]] },   // dorsaux · pull
  "Oiseau haltères": { replog: "dumbbell-rear-delt-fly", mesure: "kg", tranches: [[0, 70, [2, 6, 13, 23, 35]],[70, 90, [3, 9, 17, 29, 42]],[90, Infinity, [5, 12, 21, 34, 48]]] },   // épaules arrière · pull
  "Haussement d'épaules": { replog: "dumbbell-shrug", mesure: "kg", tranches: [[0, 70, [10, 20, 33, 50, 69]],[70, 90, [17, 28, 44, 63, 84]],[90, Infinity, [23, 36, 54, 74, 97]]] },   // haut du dos · pull
  "Rowing inversé": { replog: "inverted-row", mesure: "reps", tranches: [[0, 70, [0, 7, 19, 34, 50]],[70, 90, [0, 9, 19, 32, 46]],[90, Infinity, [1, 9, 18, 30, 42]]] },   // haut du dos · pull
  "Extension lombaire au banc": { replog: "back-extension", mesure: "reps", tranches: [[0, 70, [1, 13, 30, 48, 69]],[70, 90, [5, 15, 29, 46, 63]],[90, Infinity, [6, 15, 28, 42, 57]]] },   // lombaires · legs
  "Soulevé de terre roumain": { replog: "barbell-romanian-deadlift", mesure: "kg", tranches: [[0, 70, [43, 65, 93, 127, 163]],[70, 90, [65, 92, 125, 163, 203]],[90, Infinity, [85, 115, 152, 194, 238]]] },   // ischios · legs
  "Squat bulgare": { replog: "bulgarian-split-squat", mesure: "kg", tranches: [[0, 70, [10, 25, 47, 77, 112]],[70, 90, [21, 41, 68, 103, 143]],[90, Infinity, [32, 55, 87, 126, 170]]] },   // fessiers · legs
  "Squat au poids du corps": { replog: "bodyweight-squat", mesure: "reps", tranches: [[0, 70, [3, 27, 62, 106, 156]],[70, 90, [3, 23, 53, 88, 128]],[90, Infinity, [2, 20, 45, 75, 108]]] },   // quadriceps · legs
};

// 1RM estimé (Epley), même règle que le carnet et le panneau : au-delà de 12 répétitions, la série compte pour 12.
export const e1rm = (c, r) => (c > 0 && r > 0 ? c * (1 + Math.min(r, 12) / 30) : 0);

// La tranche de poids de corps : celle qui le contient, sinon la plus proche (comme RepLog).
export function seuilsDe(nom, poidsCorps) {
  const b = BAREMES[nom];
  if (!b) return null;
  const p = poidsCorps > 0 ? poidsCorps : 80;
  const dedans = b.tranches.find(([lo, hi]) => p >= lo && p < hi);
  if (dedans) return dedans[2];
  const dist = ([lo, hi]) => (p < lo ? lo - p : p - hi);
  return [...b.tranches].sort((a, z) => dist(a) - dist(z))[0][2];
}

// La note continue (1 à 5) d'une valeur face aux cinq seuils : palier = index (0 Débutant … 4 Élite), progression
// vers le suivant (0..1), suivant = index du palier suivant (null à l'Élite).
export function noter(valeur, seuils) {
  if (!seuils) return null;
  const n = seuils.length;
  if (valeur >= seuils[n - 1]) return { note: n, palier: n - 1, progression: 1, suivant: null };
  for (let i = n - 1; i >= 1; i--) {
    if (valeur >= seuils[i - 1]) {
      const ecart = seuils[i] - seuils[i - 1];
      const pr = ecart > 0 ? Math.min(1, Math.max(0, (valeur - seuils[i - 1]) / ecart)) : 0;
      return { note: i + pr, palier: i - 1, progression: pr, suivant: i };
    }
  }
  return { note: 1, palier: 0, progression: 0, suivant: 1 };
}

// La valeur d'une série pour le barème : 1RM estimé en vrais kilos, ou répétitions au poids du corps (une série lestée
// d'un exercice au poids du corps compte ses répétitions : le barème n'a pas de lest).
export function valeurSerie(nom, c, r) {
  const b = BAREMES[nom];
  if (!b || !(r > 0)) return 0;
  if (b.mesure === "reps") return r;
  return c > 0 ? e1rm(conversion(nom).vers(c), r) : 0;
}

// Le niveau d'un exercice sur des séries [[charge, répétitions]] : la meilleure série compte.
export function niveauExo(nom, series, poidsCorps) {
  const seuils = seuilsDe(nom, poidsCorps);
  if (!seuils || !series?.length) return null;
  const valeur = Math.max(0, ...series.map(([c, r]) => valeurSerie(nom, c, r)));
  if (!valeur) return null;
  return { ...noter(valeur, seuils), valeur, mesure: BAREMES[nom].mesure, seuils };
}

// Ce qu'il faut faire pour atteindre un seuil : la charge (notée comme Bruce la note) pour `reps` répétitions, ou le
// nombre de répétitions au poids du corps. Arrondie au demi-kilo supérieur.
export function viserSeuil(nom, seuil, reps) {
  const b = BAREMES[nom];
  if (!b) return null;
  if (b.mesure === "reps") return { reps: Math.ceil(seuil) };
  const r = Math.min(12, Math.max(1, reps || 6));
  const c = conversion(nom).depuis(seuil / (1 + r / 30));
  return { charge: Math.max(0, Math.ceil(c * 2) / 2), reps: r };
}

// Le niveau moyen par groupe musculaire (groupe principal seulement, comme RepLog) : { groupe: { note, n } }.
export function niveauxParGroupe(niveaux, groupeDe) {
  const acc = {};
  for (const [nom, nv] of Object.entries(niveaux)) {
    if (!nv) continue;
    const g = groupeDe(nom);
    if (!g) continue;
    (acc[g] ||= []).push(nv.note);
  }
  return Object.fromEntries(Object.entries(acc).map(([g, l]) => [g, { note: l.reduce((a, x) => a + x, 0) / l.length, n: l.length }]));
}

export const palierDeNote = (note) => Math.min(PALIERS.length - 1, Math.max(0, Math.floor(note) - 1));
// Arrondie sans passer au palier suivant : 1,98 est encore Débutant, « Débutant 2 » se contredisait.
export const texteNote = (note) => `${PALIERS[palierDeNote(note)]} ${String(Math.min(Math.round(note * 10), Math.floor(note) * 10 + 9) / 10).replace(".", ",")}`;

// ───────────────────────────────────────── les trophées (version réduite de ceux de RepLog)

const lundiDe = (iso) => {
  const [a, m, j] = iso.split("-").map(Number), t = Date.UTC(a, m - 1, j);
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
};
const plusJours = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// La plus longue série de semaines tenues (`tenue` séances ou jours excusés), et la date où chaque longueur a été
// atteinte pour la première fois : { longueur, dates: { n: dimanche de la n-ième semaine } }. La semaine en cours
// compte dès qu'elle est tenue.
export function seriesDeSemaines(jours, excuses, aujourdhui, tenue = 3) {
  const compte = {};
  for (const d of new Set([...jours, ...Object.keys(excuses || {})])) if (d <= aujourdhui) { const l = lundiDe(d); compte[l] = (compte[l] || 0) + 1; }
  const lundis = Object.keys(compte).sort();
  let longueur = 0, cour = 0, prec = null;
  const dates = {};
  for (const l of lundis) {
    if (compte[l] < tenue) { cour = 0; prec = l; continue; }
    cour = prec && plusJours(prec, 7) === l && cour > 0 ? cour + 1 : 1;
    prec = l;
    if (cour > longueur) { longueur = cour; dates[cour] ||= plusJours(l, 6) < aujourdhui ? plusJours(l, 6) : aujourdhui; }
  }
  return { longueur, dates };
}

const SEANCES = [10, 50, 100, 250, 500];
const SEMAINES = [4, 12, 26, 52];

// La liste des trophées, obtenus ou non. stats : { jours (dates de séance triées), excuses, aujourdhui,
// groupes : { groupe: note moyenne } (les groupes suivis du programme), atteints : { index de décor: date } et
// decors : [noms] (carte.js) }. Chaque trophée : { id, famille, titre, texte, obtenu, date?, avance? }.
export function trophees({ jours = [], excuses = {}, aujourdhui, groupes = {}, atteints = {}, decors = [] }) {
  const out = [];
  const js = [...new Set(jours)].filter((d) => d <= aujourdhui).sort();
  for (const n of SEANCES)
    out.push({ id: `seances-${n}`, famille: "Séances", titre: `${n} séances`, texte: `${n} jours d'entraînement notés`,
      obtenu: js.length >= n, date: js[n - 1], avance: `${Math.min(js.length, n)}/${n}` });
  const sem = seriesDeSemaines(js, excuses, aujourdhui);
  for (const n of SEMAINES)
    out.push({ id: `semaines-${n}`, famille: "Régularité", titre: `${n} semaines d'affilée`, texte: `${n} semaines de suite à 3 séances ou plus (un jour excusé compte)`,
      obtenu: sem.longueur >= n, date: sem.dates[n], avance: `${Math.min(sem.longueur, n)}/${n}` });
  for (let i = 1; i < decors.length; i++)
    out.push({ id: `decor-${i}`, famille: "Carte", titre: decors[i], texte: `atteindre le décor « ${decors[i]} » sur la carte`,
      obtenu: !!atteints[i], date: atteints[i] });
  const notes = Object.values(groupes);
  if (notes.length) {
    const min = Math.min(...notes);
    for (const p of [1, 2, 3, 4])
      out.push({ id: `tous-${p}`, famille: "Muscles", titre: `Tout ${PALIERS[p]}`, texte: `chaque muscle suivi au moins ${PALIERS[p]}`,
        obtenu: palierDeNote(min) >= p, avance: `${notes.filter((x) => palierDeNote(x) >= p).length}/${notes.length}` });
    for (const [g, note] of Object.entries(groupes).sort())
      out.push({ id: `confirme-${g}`, famille: "Muscles", titre: `${g[0].toUpperCase()}${g.slice(1)} confirmé`, texte: `${g} au palier Confirmé`,
        obtenu: palierDeNote(note) >= 3, avance: texteNote(note) });
  }
  return out;
}
