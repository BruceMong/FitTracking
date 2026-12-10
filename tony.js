// La discussion avec Coach Tony (onglet Tony) : fonctions pures, sans DOM ni réseau.
// `etat` : la dernière lecture de la base, { doc, maj, attente } ; doc = ce que publie le serveur ({ fil, en_attente,
// erreur, humeur, mot }), attente = les messages déposés et sans réponse ({ uid, genre, texte, depose, pris }).
// `envois` : les messages pas encore acceptés par la base, gardés sur le téléphone ({ uid, genre, texte, seance, t, refus }).

const VISAGES = { neutre: "neutre", content: "satisfait", sceptique: "sceptique", severe: "sévère", repos: "au repos" };

/** Le portrait de Tony selon son humeur (les mêmes cinq images que la page Sport de l'appli Herdr). */
export function visageTony(humeur) {
  const e = Object.hasOwn(VISAGES, humeur?.expression) ? humeur.expression : "neutre";
  return { image: `tony/${e}.jpg`, libelle: VISAGES[e], raison: e !== "neutre" && humeur?.raison ? String(humeur.raison) : "" };
}

const estTexte = (s) => typeof s === "string" && s.trim() !== "";
const heureDe = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? "" : d.toTimeString().slice(0, 5); };

/** Les messages à montrer, dans l'ordre : le fil publié, puis ce qui attend en base, puis ce qui n'est pas parti.
 *  `suivi` (messages de Bruce sans réponse) : « envoi », « depose », « ecrit » (Tony l'a pris) ou « refus ». Une
 *  discussion neuve demandée vide tout ce qui la précède, sans attendre le serveur. */
export function messagesTony(etat, envois = []) {
  let out = (Array.isArray(etat?.doc?.fil) ? etat.doc.fil : [])
    .filter((m) => (m?.qui === "bruce" || m?.qui === "tony") && estTexte(m.texte))
    .map((m) => ({ qui: m.qui, texte: m.texte, heure: m.heure || "" }));
  const attente = Array.isArray(etat?.attente) ? etat.attente : [];
  // Un message écrit dans la page Sport, en train de recevoir sa réponse. Celui du téléphone est déjà dans `attente`.
  const ailleurs = etat?.doc?.en_attente;
  if (estTexte(ailleurs?.texte) && !attente.some((m) => m.texte.trim() === ailleurs.texte.trim()))
    out.push({ qui: "bruce", texte: ailleurs.texte, heure: ailleurs.heure || "", suivi: "ecrit" });
  const deposes = new Set(attente.map((m) => m.uid));
  for (const m of attente) {
    if (m.genre === "nouvelle") out = [];
    else out.push({ qui: "bruce", texte: m.texte, heure: heureDe(m.depose), uid: m.uid, suivi: m.pris ? "ecrit" : "depose" });
  }
  for (const m of envois) {
    if (deposes.has(m.uid)) continue;
    if (m.genre === "nouvelle") out = [];
    else out.push({ qui: "bruce", texte: m.texte, heure: heureDe(m.t), uid: m.uid, suivi: m.refus ? "refus" : "envoi", refus: m.refus });
  }
  return out;
}

/** Quelque chose est attendu de la base ou de Tony : la page repasse plus souvent, même sur un autre onglet. */
export const attendTony = (etat, envois = []) =>
  envois.some((m) => !m.refus) || !!etat?.attente?.length || !!etat?.doc?.en_attente;

/** Le dernier échec de Tony, à renvoyer ; tu dès qu'un autre message est parti ou que la discussion est neuve. */
export const erreurTony = (etat, envois = []) =>
  (estTexte(etat?.doc?.erreur?.texte) && !envois.length && !etat.attente?.length && !etat.doc.en_attente ? etat.doc.erreur : null);

/** La marque de la dernière réponse de Tony : change quand une réponse arrive (pastille de l'onglet). "" sans réponse. */
export function marqueTony(etat) {
  const r = (etat?.doc?.fil || []).filter((m) => m?.qui === "tony"), d = r[r.length - 1];
  return d ? `${etat.doc.jour || ""}|${r.length}|${d.heure || ""}` : "";
}

/** La séance du jour en texte, pour Tony : sa copie (seances.md) a jusqu'à dix minutes de retard. "" si rien n'est noté.
 *  `format(series)` : les séries d'un exercice en clair ; `reste` : les exercices qui ont encore des séries prévues. */
export function seancePourTony(doc, { format, faites = 0, prevues = 0, reste = [] }) {
  const exos = (doc?.exos || []).filter((e) => e.series?.length);
  if (!exos.length) return "";
  const L = [`${doc.jour} · ${doc.type} · ${doc.fin ? "séance terminée" : "séance en cours"}, ${faites} séries faites sur ${prevues}`];
  for (const e of exos) L.push(`- ${e.nom} : ${format(e.series)}${doc.hp || e.hp ? " (hors progression)" : ""}${e.note ? ` (note : ${e.note})` : ""}`);
  if (!doc.fin && reste.length) L.push(`Encore à faire : ${reste.join(", ")}`);
  if (doc.note) L.push(`Note de la séance : ${doc.note}`);
  return L.join("\n").slice(0, 3900);
}
