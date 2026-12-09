#!/usr/bin/env node
// Les niveaux de force en texte, pour Tony (sante-rapport et coach-tony, dépôt arch-config) : la même règle que le
// carnet (niveaux.js), pour qu'il n'y ait qu'un barème. Lit sur l'entrée standard un JSON :
//   { poids: 80.5, avant: { nom: [[charge, reps], …] }, maintenant: { nom: [[charge, reps], …] }, reps: { nom: 6 } }
// `avant` : les séries d'avant la période (le niveau de départ), `maintenant` : tout jusqu'à la fin de la période
// (hors progression déjà retirée par l'appelant). Écrit une ligne par exercice qui a un barème, puis la moyenne par
// groupe si `groupes` ({ nom: groupe }) est donné.
import { BAREMES, PALIERS, niveauExo, viserSeuil, texteNote, niveauxParGroupe } from "../niveaux.js";

const entree = JSON.parse(await new Promise((ok) => { let t = ""; process.stdin.on("data", (d) => (t += d)); process.stdin.on("end", () => ok(t)); }));
const { poids = 0, avant = {}, maintenant = {}, reps = {}, groupes = null } = entree;
const virgule = (v) => String(v).replace(".", ",");
const lignes = [], notes = {};
for (const nom of Object.keys(maintenant).filter((n) => BAREMES[n]).sort()) {
  const nv = niveauExo(nom, maintenant[nom], poids);
  if (!nv) continue;
  notes[nom] = nv;
  const av = niveauExo(nom, avant[nom] || [], poids);
  let l = `- ${nom} : ${texteNote(nv.note)}`;
  if (nv.suivant != null) {
    const v = viserSeuil(nom, nv.seuils[nv.suivant], reps[nom]);
    l += v.charge != null ? ` · ${PALIERS[nv.suivant]} à ${virgule(v.charge)} kg × ${v.reps}` : ` · ${PALIERS[nv.suivant]} à ${v.reps} répétitions`;
  }
  if (av && nv.palier > av.palier) l += ` · PALIER FRANCHI dans la période : ${PALIERS[av.palier]} → ${PALIERS[nv.palier]}`;
  else if (!av) l += " · premier niveau connu";
  lignes.push(l);
}
if (groupes) {
  const ng = niveauxParGroupe(notes, (n) => groupes[n]);
  const g = Object.entries(ng).sort((a, b) => b[1].note - a[1].note).map(([k, x]) => `${k} ${texteNote(x.note)}`);
  if (g.length) lignes.push(`- par muscle (moyenne des exercices) : ${g.join(" ; ")}`);
}
process.stdout.write((lignes.join("\n") || "aucun exercice avec un barème") + "\n");
