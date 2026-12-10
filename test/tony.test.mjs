// L'onglet Tony : les fonctions pures de tony.js, puis le vrai app.js contre une base factice.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { visageTony, messagesTony, attendTony, erreurTony, marqueTony, seancePourTony } from "../tony.js";
import { chargerCarnet } from "./banc.mjs";

const B = (texte, heure = "14:30") => ({ qui: "bruce", texte, heure }), T = (texte, heure = "14:31") => ({ qui: "tony", texte, heure });
const textes = (M) => M.map((m) => m.texte);

test("visage : une image existante par humeur, neutre pour une humeur inconnue", () => {
  for (const e of ["neutre", "content", "sceptique", "severe", "repos", "toString", undefined])
    assert.ok(existsSync(new URL(`../${visageTony({ expression: e }).image}`, import.meta.url)), String(e));
  assert.equal(visageTony({ expression: "severe", raison: "pas de séance depuis 6 jours" }).raison, "pas de séance depuis 6 jours");
  assert.equal(visageTony(null).image, "tony/neutre.jpg");
});

test("fil : publié, puis en attente, puis pas parti ; le suivi dit où en est chaque message", () => {
  const etat = { doc: { fil: [B("a"), T("b"), { qui: "autre", texte: "x" }, T("  ")] },
    attente: [{ uid: "u1", genre: "dire", texte: "c", pris: "2026-12-10T10:00:00Z" }, { uid: "u2", genre: "dire", texte: "d", pris: null }] };
  const M = messagesTony(etat, [{ uid: "u2", genre: "dire", texte: "d", t: 0 }, { uid: "u3", genre: "dire", texte: "e", t: 0 }]);
  assert.deepEqual(textes(M), ["a", "b", "c", "d", "e"]);   // u2, déjà déposé, n'est pas montré deux fois
  assert.deepEqual(M.map((m) => m.suivi), [undefined, undefined, "ecrit", "depose", "envoi"]);
});

test("fil : le message en cours dans la page Sport est montré, celui du téléphone pas en double", () => {
  const doc = { fil: [], en_attente: { texte: "depuis Herdr", heure: "10:00" } };
  assert.deepEqual(messagesTony({ doc, attente: [] }).map((m) => [m.texte, m.suivi]), [["depuis Herdr", "ecrit"]]);
  assert.equal(messagesTony({ doc, attente: [{ uid: "u", genre: "dire", texte: "depuis Herdr ", pris: "x" }] }).length, 1);
});

test("fil : une discussion neuve vide ce qui précède sans attendre le serveur", () => {
  const etat = { doc: { fil: [B("a"), T("b")] }, attente: [] };
  assert.deepEqual(textes(messagesTony(etat, [{ uid: "n", genre: "nouvelle" }, { uid: "m", genre: "dire", texte: "c", t: 0 }])), ["c"]);
});

test("attente, erreur et marque de lecture", () => {
  const erreur = { texte: "perdu", raison: "délai" };
  assert.equal(attendTony({}), false);
  assert.equal(attendTony({}, [{ uid: "u", refus: "trop long" }]), false);
  assert.equal(attendTony({ attente: [{ uid: "u" }] }), true);
  assert.equal(erreurTony({ doc: { fil: [], erreur }, attente: [] }), erreur);
  assert.equal(erreurTony({ doc: { fil: [], erreur }, attente: [{ uid: "u" }] }), null);
  assert.equal(marqueTony({ doc: { fil: [B("a")] } }), "");
  assert.notEqual(marqueTony({ doc: { jour: "j", fil: [T("a")] } }), marqueTony({ doc: { jour: "j", fil: [T("a"), T("a")] } }));
});

test("séance jointe : rien sans série notée, sinon l'essentiel du jour", () => {
  const o = { format: (xs) => xs.map((x) => `${x.c}×${x.r}`).join(", "), faites: 2, prevues: 10, reste: ["Dips"] };
  assert.equal(seancePourTony({ jour: "2026-12-10", type: "push", exos: [{ nom: "A", series: [] }] }, o), "");
  assert.equal(seancePourTony(null, o), "");
  assert.equal(seancePourTony({ jour: "2026-12-10", type: "push", note: "mal dormi", exos: [{ nom: "A", hp: true, series: [{ c: 30, r: 6 }, { c: 30, r: 5 }] }] }, o),
    "2026-12-10 · push · séance en cours, 2 séries faites sur 10\n- A : 30×6, 30×5 (hors progression)\nEncore à faire : Dips\nNote de la séance : mal dormi");
});

// ── le vrai app.js

const CLE = { "carnet:cle": "cle-de-test-1234567890" };
const fil = (b) => b.evaluer(`$("#t-fil").innerHTML`);
const ouvrir = async (b) => { b.evaluer(`onglet = "tony"; dessiner()`); await b.attendre(); };
function base() {   // la base et le serveur : repondre(texte) joue tony-telephone
  const s = { doc: null, maj: null, attente: [], recus: [], coupee: false };
  s.reponses = {
    carnet_tony_dire: (p) => {
      if (s.coupee) throw new TypeError("réseau");
      if (!s.recus.some((x) => x.p_uid === p.p_uid)) { s.recus.push(p); s.attente.push({ uid: p.p_uid, genre: p.p_genre, texte: p.p_texte, depose: "2026-11-09T16:00:00Z", pris: null }); }
      if (s.accusePerdu) { s.accusePerdu = false; throw new TypeError("réseau"); }
      return 1;
    },
    carnet_tony_lire: (p) => { if (s.coupee) throw new TypeError("réseau"); return { maj: s.maj, doc: p.p_maj === s.maj ? null : s.doc, attente: s.attente }; },
  };
  s.repondre = (texte) => { const m = s.attente.shift(); s.doc = { jour: "2026-11-09", fil: [...(s.doc?.fil || []), B(m.texte), T(texte)] }; s.maj = `maj-${s.doc.fil.length}`; };
  return s;
}

test("appli : message envoyé, pris, répondu ; la réponse est mise en forme et échappée", async () => {
  const s = base(), b = await chargerCarnet({ stockage: CLE, reponses: s.reponses });
  await ouvrir(b);
  assert.match(fil(b), /data-tony-idee/);
  b.evaluer(`direATony("Je monte <b>?")`); await b.attendre();
  assert.equal(s.recus.length, 1);
  assert.equal(s.recus[0].p_seance, null);
  assert.match(fil(b), /Je monte &lt;b&gt;\?.*Envoyé/s);
  s.attente[0].pris = "x"; b.evaluer("passerTony()"); await b.attendre();
  assert.match(fil(b), /Tony écrit/);
  s.repondre("**32,5 kg** <script>"); b.evaluer("passerTony()"); await b.attendre();
  assert.match(fil(b), /<b>32,5 kg<\/b> &lt;script&gt;/);
  assert.doesNotMatch(fil(b), /Tony écrit/);
  assert.equal(b.json("tonyLu"), b.json("marqueTony(tonyEtat)"));
});

test("appli : sans réseau, le message est gardé, survit au rechargement et part une seule fois", async () => {
  const s = base(); s.coupee = true;
  const b = await chargerCarnet({ stockage: CLE, reponses: s.reponses });
  await ouvrir(b); b.evaluer(`direATony("allo")`); await b.attendre();
  assert.match(fil(b), /Pas encore parti/);
  s.coupee = false; s.accusePerdu = true;   // reçu par la base, mais l'accusé se perd
  const b2 = await chargerCarnet({ stockage: b.stockage(), reponses: s.reponses });
  await ouvrir(b2);
  assert.equal(b2.json("tonyEnvois.length"), 1);
  b2.evaluer("passerTony()"); await b2.attendre();
  assert.equal(s.recus.length, 1);
  assert.equal(b2.json("tonyEnvois.length"), 0);
  assert.equal((fil(b2).match(/allo/g) || []).length, 1);
});

test("appli : les séries du jour partent avec le message", async () => {
  const s = base(), doc = { jour: "2026-11-09", type: "push", exos: [{ nom: "Développé couché guidé", series: [{ c: 32.5, r: 6, e: 2, t: "16:50" }] }], note: "" };
  const b = await chargerCarnet({ stockage: { ...CLE, "carnet:seance:2026-11-09": { doc, sale: false } }, reponses: s.reponses });
  b.evaluer(`direATony("et là ?")`); await b.attendre();
  assert.match(s.recus[0].p_seance, /séance en cours.*\n- Développé couché guidé : 32,5×6@2/);
});

test("appli : un refus de la base est dit et ne bloque pas le message suivant", async () => {
  const s = base(), dire = s.reponses.carnet_tony_dire;
  s.reponses.carnet_tony_dire = () => { throw { status: 400, code: "54000", message: "plein" }; };
  const b = await chargerCarnet({ stockage: CLE, reponses: s.reponses });
  await ouvrir(b); b.evaluer(`direATony("un")`); await b.attendre();
  assert.match(fil(b), /Pas envoyé : trop de messages/);
  s.reponses.carnet_tony_dire = dire;
  b.evaluer(`direATony("deux")`); await b.attendre();
  assert.deepEqual(s.recus.map((x) => x.p_texte), ["deux"]);
});

test("appli : hors de l'onglet, la base n'est relue que si une réponse est attendue ; elle reste alors non lue", async () => {
  const s = base(), b = await chargerCarnet({ stockage: CLE, reponses: s.reponses });
  await b.attendre();
  assert.equal(b.appels.filter((a) => a.fonction.startsWith("carnet_tony")).length, 0);
  await ouvrir(b); b.evaluer(`direATony("alors ?")`); await b.attendre();
  b.evaluer(`onglet = "sante"; dessiner()`);
  s.repondre("Voilà."); b.evaluer("passerTony()"); await b.attendre();
  assert.notEqual(b.json("tonyLu"), b.json("marqueTony(tonyEtat)"));
  await ouvrir(b);
  assert.equal(b.json("tonyLu"), b.json("marqueTony(tonyEtat)"));
});

test("appli : « Nouvelle » demande un second toucher", async () => {
  const s = base(), b = await chargerCarnet({ stockage: CLE, reponses: s.reponses });
  await ouvrir(b);
  const bouton = `clicTony({ dataset: {}, hasAttribute: (a) => a === "data-tony-nouvelle" })`;
  b.evaluer(bouton); await b.attendre(); assert.equal(s.recus.length, 0);
  b.evaluer(bouton); await b.attendre(); assert.equal(s.recus[0].p_genre, "nouvelle");
});
