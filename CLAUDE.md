# FitTracking — instructions Claude

Le carnet de musculation de Bruce : une PWA sans framework ni build (`index.html`, `app.js`,
`sw.js`), servie par GitHub Pages, données dans une base Supabase fermée. Le détail est dans
`README.md`.

## L'onglet « Sport » ne s'ouvre plus ici

Depuis le 2026-11-14, la session de l'onglet Sport (workspace Perso) s'ouvre dans
`~/projects/perso/sante`, à côté des données (séances, programme, récupération) ; son rôle est dans
`~/projects/perso/sante/.claude/onglets/Sport.md`. Une session ouverte ici sert au **code** du carnet.
Les séances ne sont pas dans ce dépôt : `~/projects/perso/sante/sport/seances.md`, remplie par
`carnet-sync`, à ne jamais corriger à la main (cf. `~/projects/perso/sante/suivi/README.md`).
