// Audit d'affichage du 2026-12-10. La vue Exercice (#grand) et la barre du repos (#minuteur) portent leur état en classe
// (« pause », « fini »…) : une règle générale du même nom, écrite pour un autre bloc, les déplace. Celle des exercices en
// pause (margin: 14px 4px) rétrécissait l'écran d'un repos en pause, et la Liste dépassait dessous.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../index.html", import.meta.url), "utf8").match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, "");

test("aucune règle générale ne déplace l'écran de l'exercice par sa classe d'état", () => {
  for (const [, selecteurs, corps] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    for (const s of selecteurs.split(",").map((x) => x.trim()))
      if (/^\.(pause|fini|fin|repos|serie|bientot|calme|ouvert)$/.test(s))
        assert.doesNotMatch(corps, /(^|[\s;])(margin|position|inset|top|left|right|bottom|width|height|transform|display)\s*:/, `${s} {${corps}}`);
});
test("la taille du chrono de la vue Exercice passe toujours par --c, bornée par la place restante", () => {
  const tailles = [...css.matchAll(/([^{}]*\.g-chrono[^{}]*)\{([^{}]*)\}/g)].filter(([, , c]) => /font-size/.test(c));
  assert.equal(tailles.length, 1);
  assert.match(tailles[0][2], /100cqh/);
});
