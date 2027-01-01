# FitTracking

Carnet de musculation personnel (anciennement « carnet ») : une PWA sans framework ni build (une page, un script, un
service worker) pour noter ses séries au téléphone, à la salle, même sans réseau.

- **Données** : une base Supabase, fermée. Des fonctions SQL (`carnet_lire`, `carnet_ecrire`,
  `carnet_depuis`, `carnet_contexte`, `carnet_photo_deposer`, `carnet_photos_prendre`,
  `carnet_photos_effacer`, `carnet_montre_publier`, `carnet_montre_appuis`) vérifient une clé secrète
  dont la base ne garde que l'empreinte. La clé publiable inscrite dans `app.js` ne donne accès à rien
  sans elle. Deux autres fonctions (`carnet_montre_plan`, `carnet_montre_appui`) sont réservées à
  l'appli de la montre, qui a sa propre clé, distincte de celle du carnet : elle ne lit que le plan du
  jour et n'écrit que ses appuis (tests : `supabase/tests/lancer.sh`).
- **Clé** : posée une fois sur le téléphone par un lien `…/#cle=…` (QR code affiché par
  `carnet-sync --lien` sur le PC), gardée dans le `localStorage`, retirée de l'adresse.
- **Hors ligne** : chaque série est enregistrée sur le téléphone d'abord, envoyée ensuite,
  renvoyée au retour du réseau.
- **Le PC** (`carnet-sync`, dépôt arch-config) récupère les séances pour son suivi et pousse le
  « contexte » : séance du jour selon la rotation push / pull / legs, dernière fois et cible de
  chaque exercice (double progression), conseil d'intensité tiré de la montre.

- **Santé** (réordonné en v65, 2026-12-03 : quatre tuiles en tête — dernière nuit, Body Battery et VFC, heure du coucher et dette, routine du jour — puis les sections repliables dans l'ordre d'usage : Aujourd'hui (routine, puis ressenti), Repas, Nuit et indicateurs (une mesure absente n'a pas de tuile, le ressenti sur 14 jours n'apparaît que noté), Rapport sport, Poids et photos (l'intertitre dit « pesée, photos à faire » quand c'est dû, même replié), Objectifs, Courbes repliées par défaut ; la carte épaule droite est retirée depuis le 2026-11-12, guérie) : les données de la montre et les calculs du panneau Santé du PC — alertes, dernière nuit
  (durée, horaires, phases, score), VFC, FC au repos, Body Battery, stress, SpO2, respiration, semaine en
  cours (pas, séances, minutes intensives), dette et régularité du sommeil, ressenti noté, objectifs, et
  les courbes sur 30 ou 90 jours (poids, sommeil, VFC, FC, Body Battery, stress, pas, coucher).
- **Ce que le panneau Santé permet de noter, au téléphone aussi** (onglet Santé) : ressenti du jour
  (énergie, humeur, peau), note du jour, routine du jour, objectifs sportifs. Chaque geste part daté avec
  la séance du jour ; le PC l'écrit dans journal.md ou objectifs.md comme le panneau, une seule fois, et
  un geste plus ancien que le dernier appliqué pour la même case est ignoré.
- **Repas** (onglet Santé) : « Photo du repas », avec une précision facultative. La photo part au PC comme les photos
  de suivi ; `carnet-sync` la fait estimer par Claude (calories, protéines, glucides, lipides, plat par plat) et renvoie
  le total du jour face aux cibles d'objectifs.md, le détail de chaque repas et les 7 derniers jours. ±20-30 %.
- **Fiches d'exercice** : « Fiche de l'exercice » (menu ⋯ de la vue Exercice) ouvre la machine en photo (départ, arrivée), son nom
  anglais, les muscles, trois consignes, l'erreur à éviter et le mémo de réglage. Textes dans `fiches.js`
  (clé = nom exact de `sante/sport/exercices.md`), photos de free-exercise-db (domaine public) dans
  `fiches/`, mises en cache à l'installation pour marcher sans réseau.
- **Modèles 3D des fiches** (depuis le 2026-12-27) : 81 exercices sur 134 montrent le geste en 3D, à la place de la vidéo et
  des photos : on tourne le corps au doigt, on isole un muscle, on compare une erreur fréquente au bon geste, ralenti et
  pause. Tirés de [TalktoFit 3D Exercises](https://github.com/cihataykas/talktofit-3d-exercises) et de gym3d (licences MIT,
  `trois/LICENCES.txt`), donc publiables ici. `modeles.js` : nom exact → modèle, notes et traductions ; `trois/` (18 Mo) est
  écrit par `node outils/modeles-3d.mjs <copie du dépôt>`, jamais à la main. Le lecteur ne se charge qu'à la première fiche ;
  les modèles du programme sont préchargés dans un cache qui survit aux versions. Sans WebGL ou sans réseau la première
  fois : la vidéo, sinon les photos. Tests : `test/modeles-3d.test.mjs`.
- **Vidéos des fiches** (depuis le 2026-12-09) : une courte vidéo de démonstration par exercice (mp4 en boucle, 30 à
  160 Ko), à la place des photos dans la fiche dès qu'elle est là. Tirées de l'appli RepLog (github.com/Nerumir/RepLog),
  qui les tient de movekit.com sans licence dite : elles ne sont donc **jamais dans ce dépôt** (public). Elles vivent dans
  le dépôt perso (`sante/sport/videos/<id RepLog>.mp4`) et dans la table fermée `videos` (base64), lue par `carnet_video`
  avec la clé du carnet ; la clé de la montre n'y ouvre rien. `DEMOS` (`fiches.js`) : nom exact → identifiant RepLog.
  Le téléphone garde chaque vidéo lue dans le cache `carnet-videos`, que le service worker ne vide jamais, et précharge
  celles du programme 5 s après chaque lecture du serveur : elles marchent à la salle sans réseau. `node
  outils/videos-deposer.mjs` les dépose depuis le PC : il compare à `carnet_videos_liste` et n'envoie que ce qui manque
  ou a changé de taille (`--essai` pour voir, `--tout` pour tout renvoyer). Migration `2026-12-09-videos.sql` (écrite et
  testée au banc, appliquée en production le 2026-12-10, 56 vidéos déposées).
- **Fiches de soin** : le « i » à côté des cases de peau de la routine du jour (soin du matin, du soir ; le sérum
  A.H.A. fait partie du soin du soir, sans case à lui depuis le 2026-11-11) ouvre le geste en détail : étapes, quantités, temps, astuces, à éviter. Textes dans `fiches.js` (`SOINS`, clé = clé de
  la case envoyée par `carnet-sync`), tirés de `sante/peau/README.md`. Tant que le gel nettoyant est à acheter, l'étape 1
  dit eau tiède.
- **Tony** (onglet, depuis le 2026-12-10) : la discussion avec Coach Tony, le même fil que la page Sport de l'appli Herdr
  (remis à zéro à 4 h), avec son portrait (`tony/`, cinq humeurs) et son mot du jour. Le téléphone dépose le message
  (`carnet_tony_dire`) avec les séries du jour qu'il connaît (`seancePourTony` : la copie de Tony a jusqu'à 10 min de
  retard) ; le service `tony-telephone` du serveur (dépôt arch-config) le prend, fait répondre Tony et publie le fil, relu
  par `carnet_tony_lire` (3 s tant qu'une réponse est attendue, 15 s onglet ouvert, rien sinon). Sans réseau, le message
  est gardé (`carnet:tony-envois`) et part seul ; un renvoi porte le même uid, la base ne le pose jamais deux fois. Une
  réponse arrivée sur un autre onglet met un point sur « Tony ». Le panneau `#tony` est à part de `#app` : une réponse
  ne réécrit pas le champ en cours. Logique pure dans `tony.js`, tests `test/tony.test.mjs` et `supabase/tests/tony.sql`.
  Migration `2026-12-10-tony.sql` : appliquée en production le 2026-12-10.
- **Habillage « Fonte et planche » (v81, 2026-12-27)**, à la place du thème violet repris de RepLog : gris acier, sans carte
  empilée, dégradé, lueur ni ombre, un seul rayon (`--r`). Un rôle par couleur : jaune (`--accent`) = l'action et ce qui
  monte, gris clair (`--plaque`) = fait ou la dernière fois, rouge (`--muscle`) = les muscles, orangé (`--jaune`) = à
  surveiller. Sofia Sans et Sofia Sans Extra Condensed (`polices/`, OFL). Séance : la silhouette en tête s'allume sur le
  muscle de l'exercice à faire, une ligne par exercice (charge en grand, une plaque par série). Vue Exercice : la charge se
  touche sur une pile de plaques (`plaques.js`), un râtelier pour les haltères (28 kg au plus), une échelle de répétitions au
  poids du corps ; sous 720 px de haut, les − / + seuls. Les crans viennent de `pasDe`. Repos : quinze plaques qui se vident.
  Progrès : quatre semaines sur le corps en tête, carte et trophées en bas. Musique : les ✕ derrière « Modifier la liste ».
- **Revue complète (v88, 2027-01-01)** ; tests `charges`, `donnees`, `revue`, `progres-sante` de 2027 dans `test/` :
  - *Charges* (même règle dans `herdr-sante`, `test/cas-charges.json`) : un cran de plus de 15 % (5 → 7,5) attend que la force estimée le
    permette ; d'ici là une répétition de plus par série, jusqu'à 1,5 fois le schéma. Poids du corps : ce qui a été tenu, plus une. Reprise :
    pas de seconde baisse après une séance facile ou une reprise tenue ; la pause compte depuis la dernière séance réelle. Série passée par
    « Go » sans réponse : marque `nc`, hors du schéma tenu, des records et des paliers. Militaire : barème et fiche des haltères.
  - *Minuit* : une séance non terminée, dernière série de moins de 2 h, garde son jour (règle de la montre). Une journée qui commence à 4 h
    a été écartée : la montre, la bulle et `carnet-sync` comptent en jours civils.
  - *Données* : mémoire presque pleine sans perte, séance corrigée au PC reprise par le téléphone, repas distingués par `id`, champs de la
    base forcés en nombres, stockage interdit et clé refusée dits. Entrée `#montre=` retirée. Migration `2027-01-01-limites.sql` (tailles,
    purge des appuis, droits) : testée au banc, pas appliquée en production ; le carnet marche avec ou sans.
  - *Montre et bulle* : une réserve va à la dernière série faite, un réglage à la série faite pendant le repos puis à celle à faire.
  - *Séance* : « Séance de 30 minutes » (`carnet:court:<jour>`, `quotaCourt`), proposition de ne pas compter un exercice fait après un
    autre du même muscle (`ordreChange`), chrono en grand sur « Ta série N », répétitions « moins » et « plus », changement de type refusé
    après des séries.
  - *Musique* : pause et suivante au repos, barre de son seulement si une piste est chargée. *Tony* : relecture espacée (3, 15 puis 30 s).
  - *Design* : consigne en premier et en blanc, sept crans sous 860 px, en-tête de Liste réduit et exercice en cours marqué dès la première
    série, superset annoncé, une seule famille de feuilles du bas (titre et bouton plein en vue), jaune = choisi, rose = retirer, niveaux
    du gris au jaune, menu « Plus » en trois groupes, icônes et `aria-current` aux onglets, durée et curseur dans Musique.
  - *Progrès et Santé* : courses comptées dans les trophées, historique depuis le 2025-11-27 (plus 400 jours glissants), contexte de la
    veille reconnu, séries de plus de 12 répétitions comptées pour 12, courbes calées sur les mesures.
- **Barre de son et icônes (v87, 2026-12-29, demande de Bruce)** : glissée d'un côté ou de l'autre, la barre de son s'en va et le reste
  (`reglMus.ecarte`), sans couper la musique. L'onglet Musique montre toujours le lecteur ; y lancer une musique ramène la barre
  partout. Troisième playlist « Running » ; flamme, haltère et coureur à la place des mots, sur fond clair quand la piste y est.
- **Second audit, sur la v85 (v86, 2026-12-28)** :
  - *Deux onglets du même navigateur* : ils partagent le stockage, pas la séance en mémoire ; celui en retard reprend celle de l'autre avant
    d'écrire (`rattraperOnglet`, `docVu`). Une série retirée ne revient plus après une réponse perdue et une longue coupure ; la version
    commune est aussi gardée en mémoire vive (mémoire du téléphone pleine).
  - *Tony* : son nombre de séries est celui de l'exercice (3×6 prescrit, 3 préparées). Sa charge vaut 14 jours à partir du jour où il l'a
    écrite (`prescription.le`), même après une longue pause : la règle de reprise ne la remplace plus.
  - *Vrai repos* : « Go » de la montre et de la bulle noté aussi, à l'heure du geste ; en superset, le repos part de la série du partenaire.
  - *Police agrandie* : la sonde de la v85 ne voyait rien ; elle lit la taille calculée. Simulée par `text-size-adjust`, pas encore vue
    sur le téléphone.
  - *Saisie* : un champ de charge ou de répétitions touché est sélectionné en entier (taper 40 donnait 3240,5) ; hors bornes, refusé et dit.
  - *Finitions* : « ? » qui ressort dès le premier appui, séance d'un autre jour en toutes lettres avec jour d'avant et d'après,
    chiffres des courbes à 12 px, Musique vide avec son bouton en jaune.
  - *Tour de taille* (Santé, à côté du poids) : champ `taille` de la séance, écrit par `carnet-sync` dans `tour-de-taille.md`, que Tony lit.
  - *Rapports* : `carnet-sync` n'envoie plus que les trois derniers de chaque sorte (contexte deux fois plus léger).
  - *Alertes du serveur* : `carnet-sync` notifie une fois chaque erreur nouvelle du téléphone, et une sauvegarde de plus de 36 h.
- **Audit bugs, ergonomie, améliorations (v85, 2026-12-28)** ; tests `test/audit-v85.test.mjs`, `test/deux-appareils.test.mjs`, `test/fusion.test.mjs` :
  - *Deux appareils sur la même journée* : une case de Santé cochée sur un carnet resté ouvert ailleurs vidait la séance. Chaque envoi dit
    la version dont il part (`p_base`) ; si la base en a une autre, elle refuse (`CA409`) et le carnet réunit les deux (`fusion.js`, à partir
    de la dernière version commune, `carnet:commun:<jour>`) puis renvoie. Migration `2026-12-28-ecrire-sans-effacer.sql`, appliquée en
    production le 2026-12-28 (un carnet d'avant la v85 écrit encore sans comparer).
  - *Séance* : « Commencer / Continuer la séance » ouvre l'exercice (il ne faisait rien) ; « Couper le superset » garde « Ta série N » ; une
    série recopiée ne déplace plus la question ; la note du bilan garde le clavier ; un seul verrou d'écran ; durée juste passé minuit ;
    horloge reculée sans blocage.
  - *Écrans* : le bouton jaune avant le mot de Tony, et Tony et la récupération sous les exercices une fois la séance commencée ; « Encore
    fatigués : quadriceps 57 % » ; en superset, le nom de l'exercice en grand et « 1 sur 2 » ; « 122,5 » entier ; repère de niveau dans la
    bonne case ; « force estimée » au lieu de « 1RM » ; le « ? » ressort au lieu d'un message quand la charge manque.
  - *Police du téléphone agrandie* : mesurée par une sonde (`mesurerPolice`, `--zoom`, `.grande-police`) ; les très grands chiffres ne
    grossissent pas en plus, et la pile laisse la place aux − / + quand la hauteur manque.
  - *Reprise* : plus de 14 jours sans un exercice (`PAUSE_JOURS`), 10 % de moins (un cran au moins) et une série de moins, ici et dans
    `herdr-sante`. Les deux versions de la règle se comparent sur `test/cas-charges.json`, calculé par le serveur ; le militaire plafonne
    à 28 kg et peut monter de deux crans, comme au serveur.
  - *Vrai repos* : l'heure de « Go » (ou « Passer ») au téléphone est notée avec la série suivante (champ `go`) ; `sante-rapport` en tire le
    repos sans la durée de la série. Montre et bulle : depuis la v86.
  - *Journal des erreurs* : les 30 dernières (`carnet:erreurs`), jointes à la séance (champ `err`), lues par `carnet-sync --erreurs`.
  - *Avant de publier* : `outils/hooks/pre-push` lance les tests et refuse un fichier préchargé changé sans nouvelle `VERSION`
    (`git config core.hooksPath outils/hooks`, une fois par copie).
- **Audit d'ergonomie « utilisateur qui découvre » (v84, 2026-12-28)** : bouton « Commencer / Continuer la séance » et en-tête de
  colonnes dans la Liste ; consigne en une phrase (`consigne` : « 32,5 kg au lieu de 30 : tu as réussi la dernière fois ») au
  lieu de « 4×6 tenu → un cran… » (le texte complet reste celui du PC, dans le bilan) ; plus de « @2 » ni de « é » dans les
  pastilles ; « hors progression » devient « ne pas compter dans mes progrès », « mémo » « réglage de la machine » ; la question
  de fin de séance est amenée à l'écran ; Progrès explique la force estimée sans « 1RM », « Muscles en détail » replié ; la
  tuile Nuit dit sa cible. « Liste » et « Plus » au lieu de ☰ et ⋯, les flèches ‹ › sous le titre avec « exercice 1 sur 6 » ;
  « Nuit et indicateurs » replié d'office ; la note de séance se demande au seul bilan de fin.
- **Une série se dit après l'avoir faite (v84, 2026-12-28, demande de Bruce)** : on ne savait plus si les chiffres parlaient de la
  série finie ou de la suivante. La charge se choisit avant (« Mets 32,5 kg, vise 5 »), les répétitions et la réserve se
  disent après, et chaque écran ne parle que d'une série. « J'ai fini la série 3 » la note tout de suite avec l'objectif
  (rien ne change pour la montre et la bulle), lance le repos et ouvre « Ta série 3 » (`ecranDire`) : répétitions, charge,
  réserve. La réserve ou « Continuer » (`ef.dit`) mène au repos : « Série 3 notée · Corriger », puis « Ensuite, série 4 ». Repos
  fini sans réponse : « Go » est sur le même écran. Superset : on enchaîne sans question, les deux séries se disent au repos
  de la paire, l'une après l'autre. Échauffement, tenue, exercice sans charge : réglés avant, comme avant.
- **« Go » à la fin du repos (v83, 2026-12-27, demande de Bruce)** : repos fini, un seul bouton, « Go » (je commence) ; « Série N
  faite » vient sur l'écran suivant, avec la pile, comme à la montre. Revient sur l'audit du 2026-12-08, qui l'avait retiré.
  Depuis la Liste ou un autre onglet, « Go » et « Passer » ouvrent l'écran de la série. Un second appui dans les 0,7 s après un
  bouton du bas ne compte pas (`filtrerRebond`) : il notait la série après « Go », mettait le repos en pause après « Série
  faite » et terminait la séance après la dernière. La bulle fait de même depuis l'APK 5 (2026-12-28).
- **Barre d'onglets** : Séance, Santé, Progrès, Tony, Musique, fixe en bas de l'écran (56 px, cible tactile pleine).
  Un doigt glissé à l'horizontale passe aussi à l'onglet voisin (v74, 2026-12-10), sauf sur une série (retirer, recopier),
  l'en-tête de la vue Exercice (exercice suivant), une rangée qui défile encore, un champ ou une fenêtre ouverte. Tests :
  `test/onglets.test.mjs`.
- **Audit d'agrément du 2026-12-10 (v75)**, mesuré dans le vrai carnet (processeur bridé à un quart : 20 à 80 ms par geste, la
  vitesse n'était pas en cause) : la page suit le doigt d'un onglet à l'autre ; chaque onglet garde sa place, retouché il
  remonte en haut ; les fenêtres montent et repartent (`@starting-style`), sans prendre de toucher en repartant ; le mot de
  Tony tient en trois lignes (« Lire la suite ») ; icônes dans la barre ; case, note et section animées après le
  réaffichage (`animerGeste` : la page réécrite ne joue aucune transition) ; cibles tactiles de 40 px au moins pour les
  motifs, les dates et les filtres ; « OK » du poids ne sort plus de sa carte.
- **Progrès et Santé allégés (v76, 2026-12-10)** : exercices de Progrès groupés par séance, seule celle du jour dépliée d'office,
  les autres résumées (↑ = ↓) ; trophées obtenus et prochain de chaque famille, tous à la demande. Dans Santé, rapport, poids et
  photos, objectifs repliés d'office (l'intertitre dit la date, ce qui est dû, le compte) ; durée, score, dette, coucher et Body
  Battery dans les seules tuiles du haut ; « Ressenti » sur 14 jours absent sans aucune note. Un choix déjà fait est gardé.
- **Écran de fin de séance (v77, 2026-12-10)** : terminer au téléphone ouvre une feuille (`feuilleBilan`) : séries, durée, exercices
  mieux que la dernière fois, records avec ce qu'ils battent, paliers, trophées du jour, pas sur la carte, note. « Voir le bilan »
  la rouvre ; une fin venue de la montre ne l'ouvre pas d'elle-même. La durée d'une séance terminée ne bouge plus.
- **Playlists (2026-12-19, en ligne depuis la v80)** : dans Musique, « Motivation », « Sport » et « Running » (v87) (`carnet:listes-musique`, des noms de pistes). Dans
  chaque ligne, la flamme, l'haltère et le coureur rangent ou retirent la piste, qui peut être dans plusieurs. Une piste lancée depuis une
  playlist y enchaîne les suivantes ; regarder l'autre ne change pas ce qui joue. Des mp3 ajoutés depuis une playlist y sont
  rangés. ✕ (effacer du téléphone) n'est que dans « Toutes ». Icônes du lecteur dessinées (⏸ sortait en emoji sur Android).
  Tests : `test/musique.test.mjs`.
- **Bulle flottante (v80, 2026-12-27, APK 3 seulement)** : séance en cours et carnet hors de l'écran, une bulle par-dessus les
  autres applis montre le repos qui défile (vert et « +0:12 » une fois dépassé) ou la série à faire (« 3/4 »). Touchée : pause,
  passer, ±15 s, réserve de la dernière série, répétitions − / +, « Série faite », annuler, ouvrir l'appli. Glissée sur la croix :
  écartée jusqu'au prochain passage dans l'appli. La page dort alors : elle confie à la bulle le plan restant (`envoyerBulle`,
  `etatBulle` de `pont.js`) à chaque changement, la bulle le déroule seule et range ses gestes (`src: "bulle"`, numérotés à part :
  `carnet:bulle-dg`) dans la file de la montre, appliqués à leur heure au retour (`recevoirUneFois`). Limites tant que le carnet
  n'est pas rouvert : la montre n'apprend pas les séries notées dans la bulle, et la charge ne se réajuste pas d'après la réserve.
  Permission d'Android « par-dessus les autres applis » proposée dans la Liste ; bouton « Bulle » en bas de page. Android la masque
  sur ses Réglages et ses demandes d'autorisation. Tests : `test/bulle.test.mjs`.
- **Séance, deux vues** : l'onglet s'ouvre sur la vue **Exercice** (voir plus bas), ☰ bascule sur la **Liste** (une carte
  allégée par exercice : nom, dernière fois, mémo, cible, pastilles de séries ; un toucher sur la carte ouvre l'exercice).
  « Ajouter un exercice » est en bas de la Liste.
- **Pastilles et feuille de série** : chaque série est une pastille (faite, prévue, échauffement). La toucher ouvre une
  feuille collée en bas : charge et répétitions en − / + (ou tapées), réserve 0 à 4+, « Retirer la série ». Une série
  faite se corrige donc en place, même pendant le repos (la pastille passe sur une ligne sous le titre).
- **Menu ⋯ de l'exercice** : fiche, remplacer, + une série, arrêter cet exercice ici (« sauter » si rien n'est fait ;
  ses séries prévues tombent pour la journée, il ne revient plus après le suivant ; « Reprendre cet exercice » les rend), + échauffement, superset avec le partenaire, compter en
  secondes ou en répétitions (sans charge), hors progression (sauf si toute la séance l'est), mémo, note. Le ⋯ porte
  toujours sur l'exercice du titre de l'écran : au repos, celui dont la réserve est demandée, puis celui à faire.
- **Échauffement** : « + échauffement » ajoute une ligne `é` (la moitié de la charge × 10, puis les trois quarts × 5),
  repos d'une minute. Gardé à part (`ech`), écrit entre parenthèses dans seances.md : hors volume, récupération et cible.
- **Hors progression** : un exercice, ou toute la séance, un jour de douleur ou sans forme. Compté pour le volume et la
  récupération, pas pour la cible, les records ni les courbes (`(hors progression)` dans seances.md, lu par le panneau).
- **Superset** : désactivé par défaut. Pour un exercice qui a un partenaire dans `programme.md`, « Superset avec X » (menu ⋯,
  aussi pendant le repos) l'active pour la journée : une série de chacun, puis 120 s de repos.
  « Sans superset » pendant l'enchaînement, ou la même case décochée, coupe la paire. Gardé par jour sur le téléphone.
- **Remplacer** (machine prise) : les exercices du même muscle d'abord ; le remplaçant prend la place dans la séance.
- **Bilan de la séance** (sous les exercices) : chaque exercice face à la dernière fois (↑ = ↓), la cible de la
  prochaine séance tirée de la même règle, les records battus, séries et durée.
- **Jour excusé** : sans séance, « malade · voyage · blessure · fatigue · autre » et un mot ; `carnet-sync` l'écrit dans
  `sante/sport/excuses.md`. Le jour ne compte pas comme manqué (jambes il y a N jours, série de semaines), hachuré au calendrier.
- **Pendant la séance** : avancement (séries faites sur prévues, durée), séries restantes en pointillé à la
  charge prévue ; le muscle et le record sont dans la vue Exercice. Sous le minuteur de repos, « Combien tu aurais
  pu en faire de plus ? » (0 à 4+, facultatif) : la réserve est écrite `@N` dans seances.md. L'écran clignote à la fin du
  repos ; carnet en arrière-plan, une notification la signale (service worker, sans serveur, repos de 5 min au plus).
  Dans la Liste, le repos tient sur une ligne (exercice, chrono, Passer) au-dessus de la barre d'onglets. Glisser une série
  vers la gauche la retire (Annuler), vers la droite la recopie. Changer le type du jour (Push, Pull, Legs) après des
  séries notées demande un second toucher (3 s).
- **Cible** (depuis le 2026-11-14) : la charge calée sur la réserve, même règle que le panneau (`prescription` de
  `herdr-sante`, décrite dans `sport/README.md` du dépôt perso). Capacité estimée sur la dernière séance (Epley sur
  répétitions + réserve), charge idéale pour le schéma avec 2 en réserve (1 en isolation), arrondie au cran ; schéma
  tenu ou tout à 4+ en réserve : un cran au moins, deux au plus (un au militaire), et le schéma entier visé si tout
  était à 4+ ; trop lourd : on baisse (jamais sur une série sans réserve notée, comptée à 0, un minimum) ; sinon la
  série la plus faible vise +1. Poids du corps : chaque série arrêtée au schéma, une de plus partout quand il est tenu. Haltères : cran de 2 kg, plafond 28 kg. Trois séances sans progrès : décharge à −10 %.
  La charge pré-remplie est la **nouvelle** : celle que pousse le PC (`ctx.historique[nom].prescription`) pour la séance
  qu'il connaît, sinon calculée sur place (séance du téléphone pas encore synchronisée). **Première fois** : aucune charge
  proposée (« ? »), la série attend qu'on la choisisse. **Autorégulation** : après la première série d'un exercice, 4+ en
  réserve fait monter les séries suivantes d'un cran (plafond compris), 0 en réserve avec 2 répétitions de moins que la
  cible les fait descendre d'un cran (toast) ; une ligne réglée à la main n'est jamais touchée. Une **décharge** prescrite
  (`sens: "decharge"`) ne remonte pas, même à 4+ (depuis le 2026-12-08) ; la baisse sur un échec reste.
- **Récupération par muscle** : 8 séries difficiles font une dose, effacée de moitié en 24 h (bras, épaules),
  30 h (pecs, dos) ou 48 h (jambes) ; sous 25 % prêt, sous 50 % presque. Même calcul que le panneau
  (`herdr-sante`, `recuperation`), d'après le modèle d'openGym. Le PC envoie les doses des 7 derniers jours,
  le téléphone y ajoute sa séance du jour.
- **Silhouette** (Progrès) : séries de la semaine par muscle ou récupération, sur les tracés de
  [MuscleMap](https://github.com/melihcolpan/MuscleMap) (licence MIT, reproduite en tête de `corps.js`). Et
  l'équilibre tirer / pousser sur 4 semaines (posture, épaule droite).
- **Progrès** (réorganisé en v64, 2026-12-03 : c'était une seule longue page, les courbes d'exercice tout en bas derrière un menu déroulant) :
  quatre tuiles en tête (semaines d'affilée, séances sur 30 jours, séries de la semaine face à la moyenne des 4 d'avant,
  exercices en hausse), puis des sections repliables comme dans Santé (`section`, état gardé dans `carnet:replie`).
  **Exercices** : une ligne par exercice, rangés par séance du programme puis « hors programme » : dernière séance, tendance
  en miniature (10 séances), 1RM estimé de la meilleure série (répétitions au poids du corps) et écart avec la séance
  d'il y a 4 semaines au moins (`suiviExo` ; sous 2 % : « = » ; « stagne » est le verdict du PC, `historique[nom].stagne`,
  tant que le téléphone n'a pas de séance plus récente). Toucher une ligne ouvre dessous ses repères (dernière séance,
  record, écart, cible de la prochaine fois) et ses courbes (1RM estimé, série par série : une ligne par numéro de série
  pour voir celle où l'on décroche, charge la plus haute ; au poids du corps, la seule courbe série par série).
  **Régularité** : calendrier des séances sur 26 semaines, série de semaines tenues (3 séances, un jour excusé compte),
  séries par semaine. **Muscles** : silhouette en trois modes (volume, récupération, muscles négligés : jours depuis la
  dernière série) et équilibre tirer / pousser. **Poids et balance**, **Course** (allure) : repliées par défaut, le poids
  étant aussi dans Santé (la courbe de douleur à l'épaule est retirée depuis le 2026-11-12). Santé : le poids en moyenne par semaine.
- **Niveaux de force** (depuis le 2026-12-09, d'après l'appli [RepLog](https://github.com/Nerumir/RepLog) d'un ami) :
  `niveaux.js` compare la meilleure série de tout l'historique suivi (1RM estimé, Epley jusqu'à 12 répétitions ; les
  répétitions au poids du corps) au barème de l'exercice, homme, pour le poids de la dernière pesée (80 kg sans pesée), en
  cinq paliers : Débutant, Novice, Intermédiaire, Confirmé, Élite, avec une note continue de 1 à 5 (« Novice 2,8 »).
  Barèmes de RepLog (`data/seed/performanceStandards.seed.ts`, tirés de strengthlevel.com pour les mouvements courants,
  estimés pour les machines rares : un ordre de grandeur), copiés pour les 49 exercices de force d'`exercices.md` (ni
  posture, ni mobilité, ni cou). **Charge comptée en vrais kilos** : le couché guidé se note par côté, il compte
  `2 × charge + 15 kg` de barre (`BARRE_GUIDEE`, à peser) ; les autres exercices comptent la charge notée. Progrès ›
  Exercices : le niveau sur chaque ligne, et dans le détail l'échelle des cinq paliers et ce qu'il faut pour le suivant,
  en charge notée comme Bruce la note pour le schéma de l'exercice (« Intermédiaire : 32,5 kg × 6 »). Silhouette : un
  quatrième mode « Niveau » (moyenne des exercices de chaque muscle, groupe principal). **Bilan** : un exercice fini dont
  le palier monte face à tout l'historique d'avant aujourd'hui porte « Novice → Intermédiaire » (pas la première fois,
  pas hors progression). **Tony** : `outils/niveaux-texte.mjs` rend la même chose en texte pour `sante-rapport` (bilan
  de la semaine) et `coach-tony` (rapport de séance, « PALIER FRANCHI »), dépôt arch-config, section omise si ce dépôt
  ou node manque. Tests : `test/niveaux.test.mjs`, `tests/tony/test_niveaux.py` (arch-config).
- **Carte** (Progrès, depuis le 2026-12-09, idée de RepLog, règles du carnet) : `carte.js` (pur, testé dans
  `test/carte.test.mjs`) refait le chemin depuis le premier jour connu : une route en zigzag à travers six décors (Prairie,
  Forêt, Toundra, Désert, Volcan, Valhalla), 20 pas chacun. Chaque jour avec une séance (muscu ou course) avance d'un
  pas ; une semaine finie sous 3 (la semaine tenue de la série de semaines) fait reculer d'autant de pas qu'il en manque,
  un jour excusé comptant comme une séance ; la semaine en cours ne fait jamais reculer, et un décor atteint est acquis
  (pas de recul sous son premier pas). Rien n'est gardé : tout se recalcule (séances du PC et du téléphone, courses,
  `excuses()`). Sous la carte, les quatre dernières semaines (compte, pas gagnés ou perdus).
- **Trophées** (Progrès, version réduite de ceux de RepLog, `trophees()` de `niveaux.js`) : séances (10 à 500, datées du
  jour du cap), plus longue série de semaines tenues (4 à 52), décors de la carte, muscles (tous au moins Novice …
  Élite, et chaque muscle Confirmé ; muscles des exercices du programme qui ont un barème). Un trophée nouveau s'annonce
  une fois (toast et vibration) à l'ouverture de Progrès ou à la fin de la séance ; au premier passage, ceux déjà
  obtenus sont notés vus sans rien dire (`carnet:trophees-vus`). Toucher un trophée dit sa règle.
- Les courbes sont en SVG écrit à la main, sans bibliothèque, pour marcher hors ligne.
- **Vue Exercice** (vue d'ouverture de la Séance ; c'était le « grand format » facultatif du 2026-11-06) : tout le menu de série en plein écran, pour le lire et le toucher dans
  une fenêtre réduite, à côté d'une autre appli. Reste active de repos en repos ; ☰ passe à la Liste, un toucher sur une carte
  en revient, comme la ligne de repos des autres onglets. **Même exercice au téléphone et à la montre** (depuis le
  2026-12-07) : une carte touchée dont il reste des séries devient l'exercice suivant, pendant un repos aussi (le repos
  continue ; la montre l'annonce, puis passe dessus) ; un exercice choisi à la montre (« Exercices ») place la vue
  Exercice dessus, depuis la Liste aussi (un autre onglet n'est pas quitté). Une carte touchée ouvre
  **toujours** son exercice (depuis le 2026-12-10) : pendant un repos, même si la réserve n'est pas encore donnée, pendant
  un superset, et pour celui qu'on vient de finir. Ses pastilles ouvrent chaque série (charge, répétitions, réserve), le repos
  continuant ; « Retour au repos » (le chrono dedans) ou « Retour au superset » ramène, « Commencer » s'y met sans attendre, et
  le choix s'oublie avec ce repos (`consulte`). Quatre états : `repos` (toute la fenêtre
  sert de jauge, verte dans les 10 dernières secondes), `fini` (un cadre vert clignote à 1 Hz, fixe après 90 s ou si l'animation est
  réduite), `serie` (− / + et « Série faite »), `fin` (dernier exercice de la séance). Entre deux exercices, pas d'arrêt : à la dernière série, le
  repos de transition (2:00) part tout seul ; l'écran pose d'abord la réserve de cette série, puis montre le suivant, dans l'ordre du
  programme (deux temps, voir l'audit v69 plus bas) ; « + une série » reste sur
  l'exercice, et ‹ › en choisit un autre si la machine est prise. Une série
  notée ici est une série comme une autre. Les tailles suivent la fenêtre, et les paliers de hauteur (620, 430, 340, 300, 240 px)
  retirent le secondaire. Tester : jamais sur le port 9333 (ZapZap) ni 9222 (Chrome de Bruce).
- **Montre** (**retiré le 2026-11-12** : la carte « Valider depuis la montre » n'existe plus et la notification relayée est coupée, `montre = false` ; l'appli montre ci-dessous la remplace. Ce qui suit décrit l'ancien réglage, onglet Séance, depuis le 2026-11-07) : à la fin de chaque repos, la
  notification devient « Go · exercice », la série prévue et un bouton **Série faite**, envoyée même carnet à l'écran. La
  montre (Garmin, Android) la relaie ; le bouton passe par le service worker (`notificationclick`), qui prévient la page
  (`depuisMontre`) ou la rouvre (`#montre=`). Une série déjà notée au téléphone n'est pas notée deux fois (`idSerie`). En
  superset, la notification part tout de suite pour le partenaire ; la dernière série d'un exercice enchaîne sur le suivant.
  Le carnet endormi (téléphone en veille) ne reçoit le message qu'au réveil : l'appui est gardé en file (cache `carnet-montre`), relu
  à chaque retour au premier plan ; sans accusé de réception sous 2 s, le service worker ramène le carnet au premier plan. Une
  notification « ✓ Série notée » confirme sur la montre, et le journal des échanges s'affiche sous le réglage.
- **Appli montre** (Connect IQ, Venu 3) : le carnet calcule le plan restant du jour (exercices, charges, séries, repos,
  supersets) et le publie (`carnet_montre_publier`, republié à chaque changement, échauffement compris). L'appli le déroule
  seule, lance le repos, vibre à la fin, et envoie chaque appui (`carnet_montre_appui`, avec sa propre clé). Au réveil, le
  carnet intègre les appuis (`carnet_montre_appuis`, curseur `carnet:montre-appui`) : garde `m` = id de l'appui (jamais deux
  fois), garde de rang (« déjà noté » si la série existe), heure de la série = heure de l'appui. Depuis le 2026-12-02
  la garde `m` va avec l'heure de l'appui, gardée sur la ligne (`mt`) : un appui est un doublon s'il a le même id **et**
  la même heure ; une série retirée au téléphone avant la dernière ne bloque plus le rang suivant de la montre (les
  lignes d'avant, sans `mt`, gardent l'ancienne règle : l'id seul). **Charge inconnue** (première
  fois, « ? » au carnet) : les étapes de l'exercice portent `inc: true` dans le plan publié (`c` reste 0), et un appui
  arrivé à 0 kg sur une ligne encore « ? » est refusé comme « Série faite » au téléphone (dit par un toast, journalisé
  « charge à choisir ») ; une charge donnée par la montre, ou « pdc » choisi, se note. Le repos du téléphone
  s'aligne sur celui de la montre, sans notification de fin. La saisie du jour est gardée par jour (`carnet:saisie:<jour>`),
  pour survivre au rechargement. Le chemin par notification ci-dessus reste valable.
- **Retour (APK)** : le geste retour d'Android remonte d'un niveau à la fois : un sous-menu ouvert (feuille d'une
  série, menu ⋯, fiche, ajout d'un exercice) se referme ; la vue Exercice, sous-menu de la Liste, ramène à la Liste ;
  de la Liste (ou d'un autre onglet), l'appli passe en arrière-plan, comme un retour au menu des applis, sans se
  fermer (`carnetRetour`, appelé par `MainActivity`). Dans Chrome, le retour reste celui du navigateur.
- **Dans l'APK : la montre en direct** (Chrome inchangé : tout passe par le plugin `Montre`, `pont.js`, refusé hors de
  l'APK ; sans pont ni montre présente, rien ne part). **Envoyé** par le Bluetooth, un message par clé (le plus récent
  remplace l'ancien) : le `repos` avec son heure de fin **absolue** (la montre compte seule, rien à renvoyer à chaque
  seconde) et le `plan` **compact** (≈ 950 o pour 30 étapes contre 6 Ko au format verbeux : le Bluetooth Garmin passe ~450
  o/s ; la montre rebâtit `id`, `quoi` et le texte), republiés à chaque changement et, forcés, quand la montre dit
  « bonjour » ou se reconnecte. **Reçu** : les gestes de la montre (appui, annuler, ±15 s, pause, passer, réglage de
  charge ou de reps, réserve, + une série, changement d'exercice), gardés dans une file que le carnet relit à chaque
  message et au retour à l'écran, puis acquitte. Garde par numéro de geste (`carnet:montre-dg`) : jamais deux fois ; un
  geste s'applique **à l'heure du geste** (`ts`), pas à celle de la lecture. **Fin de repos** : le pont programme la
  notification native (`programmerFin`) seulement si la montre est absente (aucun message depuis 95 s ; 75 s avant le 2026-12-02) et la page cachée ;
  montre présente, c'est elle qui vibre. **Depuis le 2026-12-02** (audit du dialogue) : le plan compact porte
  `q` (indices, dans `e`, des étapes à charge inconnue, seulement s'il y en a) et `t` (la prochaine cible de chaque
  exercice de `s`, même ordre, "" s'il est fini : la liste de la montre) ; ni `e`, ni `x`, ni `s` ne changent de forme.
  Un geste d'un jour passé (lot lu le lendemain) est écarté, sauf l'appui, rangé à son jour, et son annulation, gardée
  au jour de l'appui (`carnet:montre-annules:<jour>`, 7 jours). Un geste ignoré (déjà noté, sans objet) fait repartir
  l'état complet à la fin du lot, pour recaler la montre qui a agi seule. Pendant un lot, rien ne part : le repos, le
  plan et la fin de repos partent une fois à la fin ; à l'ouverture de la montre (événement `connexion` puis
  `bonjour`), un seul état complet (5 s). Un envoi en échec (statut autre que `SUCCESS` ou `REMPLACE`) n'est plus tenu
  pour vu et repart une fois. Superset coupé et fin de séance venus de la montre sont datés du geste (un repos déjà
  fini n'est pas lancé) ; en superset, la première série de la paire validée au poignet pose la question de la
  réserve, et le repos d'un échauffement validé à la montre ramène à la série du même exercice. Au retour à l'écran,
  la relève par la base (`carnet_montre_appuis`) passe derrière le lot Bluetooth (5 s au plus). Chaque geste peut porter `j`,
  le jour du plan de la montre : la garde de jour juge sur lui (minuit), sur l'heure du geste sinon. Un appui perdu par
  le Bluetooth puis rendu par la base se note à son rang (avant les séries que la montre a notées pour un rang plus
  grand) ; `regler` et `reserve` retrouvent une série faite par la marque de son appui, et ceux d'un lot lu le
  lendemain vont à la séance de leur jour. Un lot d'un autre jour part à la base en un envoi, à la fin. Mémoire
  pleine : le lot n'est acquitté, et le curseur de la base avancé, que si la séance est écrite ou partie au serveur.
  Geste `rouvrir`
  (sans champ) : le « Reprendre » de la Liste depuis l'écran de fin de la montre, ignoré si la séance n'est pas terminée.
  **Coller la clé** : sans lien `#cle=` à scanner, l'accueil de l'APK a un champ
  « Clé du carnet » (`collerCle`, 16 caractères au moins, le serveur juge). La route v1 (`carnet_montre_publier` au
  format verbeux, `carnet_montre_appuis`) reste : c'est elle qui sert hors APK et quand le pont est absent.
- Tests : `TZ=Europe/Paris node --test test/*.test.mjs`
- **Relecture d'ergonomie de l'onglet Séance (v66, 2026-12-03)**, le vrai carnet piloté dans Chromium (base coupée) de 320×625 à
  430×932 : « Fin de séance » (Liste et menu ⋯) n'est proposée qu'une fois une série ou un échauffement noté (`rienNote`) ; entre
  621 et 860 px de haut, le chrono, la question de la réserve et le réglage se tassent pour tenir ensemble (le chrono passait
  sur les pastilles et « + une série de X » sur la question, dès 800 px de haut) ; la cible de la vue Exercice tient sur deux
  lignes avant d'être coupée (« décharge : 45 kg, 4×6 sans forcer ») ; l'état d'envoi seul sur sa ligne n'a plus de « · »
  devant ; « pdc » n'a plus « kg » dessous ; les exercices en pause tiennent sur une ligne dépliable au bas de la Liste.
- **Deuxième passe (v67, 2026-12-03)** : six états de la vue Exercice (série, repos avec question, repos répondu, exercice
  terminé avec ou sans réponse, repos terminé) mesurés à 17 tailles de 320×625 à 430×932 et jusqu'à 320 px de haut, plus
  l'enchaînement et le repos d'un superset : 33 chevauchements sur 84 avant la v66, 1 sur 102 après (4 px à 412×320). En
  fenêtre courte (620 px et moins), le chrono rétrécit dès que le réglage de la série suivante est à l'écran, « + une série
  de X » s'efface, charge et répétitions passent côte à côte sous 430 px ; deux questions de réserve (paire de superset)
  tiennent sur une ligne chacune, sans « Ensuite » ; pendant l'enchaînement sous 520 px, la question prend la place des
  rappels ; un message (toast) passe sur le titre au lieu du réglage. « Ensuite : **24,5 kg × 11** · Triceps poulie basse » :
  la charge et les répétitions avant le nom, pour que la coupure tombe sur le nom.
- **Audit d'ergonomie de la séance (v69, 2026-12-08)**, une séance push entière jouée dans le vrai carnet (Chrome sans écran,
  base coupée, horloge avancée à la main), après une séance au téléphone seul où l'enchaînement coinçait :
  - **un écran = un exercice**. Le repos qui suit la dernière série d'un exercice avait le titre du suivant, mais les pastilles,
    « ✓ X terminé », « + une série de X » et la question de la réserve de l'autre ; « Série 1 faite » validait le suivant. Il se
    joue maintenant en deux temps (`bilanAvantSuite`) : tant qu'une réserve d'un autre exercice que celui à faire reste à
    donner (dernière série, paire de superset), l'écran est celui de la série jugée, la question en grand et « Ensuite : … »
    en une ligne ; répondre, ou « Sans réponse › » (`minu.sansReponse`), montre l'exercice à faire seul : titre, pastilles,
    cible et mémo s'il change, réglage, « Série N faite ». Le titre a donc toujours le même sens, superset compris (au repos
    de la paire, « Série 2 faite » validait les élévations sous le titre et les pastilles du triceps) ;
  - **la réserve de la dernière série ne se perd plus** : elle disparaissait à la première série du suivant (5 manquantes
    sur la séance jambes du 2026-12-07). Elle ne s'écarte plus que par « Sans réponse », et se corrige par sa pastille ;
  - pendant le repos, le réglage de la série suivante attend la réponse à la question (13 boutons à l'écran avant) ; il
    est là quand même une fois le repos fini ;
  - repos fini : un cadre vert épais clignote autour de l'écran (calque `::before`) et le chrono passe au vert, au lieu de
    toute la fenêtre en vert où « Série N faite » ne ressemblait plus à un bouton ; « Go » est retiré (« Série N faite »
    seul), « Sans repos » devient « Passer » ; la jauge repart à zéro sans glisser à chaque nouvel état ;
  - « Arrêter cet exercice ici » (menu ⋯, ci-dessus) ; la décharge qui ne remonte pas (Cible, ci-dessus) ; « + une série »
    sur l'écran de fin de séance ; le message « Superset aujourd'hui » n'est plus affiché quand la case du menu le dit ;
    l'état d'envoi (« à envoyer », « réessai… ») en retrait, l'erreur seule en rouge. Tests : `test/ergonomie-2026-12-08.test.mjs`.
- **Mise à jour en un appui (v82, APK 4, 2026-12-27)** : dans l'APK, une nouvelle version des écrans téléchargée en fond
  affiche une bande jaune « Nouvelle version : mettre à jour » ; un appui la sert et recharge la page, sans fermer l'appli.
  « Mettre à jour », en bas de page, cherche tout de suite et dit « déjà la dernière version » sinon. Avant l'APK 4, ce
  bouton ne touchait pas aux écrans et il fallait fermer et rouvrir l'appli. Une APK plus récente passe par la même bande.
- **Mise à jour de l'APK depuis l'appli (v63, 2026-12-03)** : `apk.json` ({ code, url }, servi par GitHub Pages) décrit la
  dernière APK publiée dans les releases du dépôt ; dans l'APK, « Mettre à jour » la compare à celle installée
  (`pont.versionApk()`) et, si elle est plus récente, la fait télécharger et installer par le plugin (`pont.majApk`, Android
  demande confirmation). Le numéro de l'APK s'affiche à côté de la version. Publier une APK : `outils/apk-publier.sh`
  du dépôt montre-carnet (construit, crée la release, met `apk.json` à jour ici).
- **Correctif v62 (2026-12-02)** : la séance du jour s'écrit coûte que coûte (`ecrireSeance` : si la place manque, le cache des
  séances du serveur, les vieilles séances déjà envoyées, l'historique du matin puis le contexte du PC partent d'abord ; le
  serveur les redonne). Si même cela ne suffit pas et que la copie doit être retirée, le jour est marqué (`carnet:base-devant`) :
  une séance repartie de zéro après un rechargement hors ligne est réunie à celle de la base (`reunirAvecBase`), pas écrasée.
  Une copie ancienne arrivée à la base après la séance en mémoire fait repartir celle-ci, mémoire pleine ou non.
- **Correctif v61 (2026-12-02, relecture de la v60 publiée)** : mémoire pleine, une fois la séance en mémoire partie à la base,
  sa copie plus ancienne du téléphone est réécrite à jour ou retirée (restée « à envoyer », elle écrasait la base au
  rechargement) ; ce que le PC savait avant aujourd'hui est gardé pour la journée (`carnet:hist-avant`, `histDe`) : son
  passage pendant la séance ne fait plus perdre la décharge ni la dernière fois ; numéro de version affiché dès le premier lancement.
- **Séance jouée de bout en bout le 2026-12-02** (ce qui était illogique à l'usage, tests en fin de `test/audit-2026-12.test.mjs`) :
  - *Règle* : une charge ne baisse plus quand toutes les séries tiennent le bas de la fourchette (75 % du schéma, `reprise`) :
    suivre « vise 3×11-12 » à la lettre faisait redescendre puis remonter sans fin. Même règle dans `herdr-sante`. Le motif
    d'une baisse dit la série qui décroche (« 12 faites à 0 en réserve puis 6 : 3×12 hors de portée »).
  - *Bilan* : à charge égale, seules comptent les séries à cette charge, les S meilleures, plafonnées au schéma ; un record
    n'est jamais « moins que » ; pas de cible pour un exercice sans charge.
  - *Parcours* : sans série notée, l'appli s'ouvre sur la Liste, et passe à la vue Exercice à la première série ou au premier repos (`vueAuto`, montre comprise) ; l'échauffement de la dernière séance est prévu d'office
    (`saisieNeuve`), sauf dans une paire de superset active ou s'il a été retiré aujourd'hui ; un exercice sauté revient dès que celui en cours est fini (`exoGrand` : le premier du programme auquel il
    reste des séries) ; repos fini, « Série N faite » se touche tout de suite (« Go » reste à côté) ; « Terminer » amène au bilan.
  - *Réserve* : la question nomme l'exercice quand ce n'est pas celui du titre ; en superset, la réserve de la première série
    de la paire est redemandée au repos (`effortAvant`).
  - *Posture* : un exercice sans schéma prend le dosage de sa fiche (« 2 × 15 », `schemaFiche`).
- **Audit des accès du 2026-12-10 (v72)**, parti d'un exercice impossible à rouvrir pendant le repos ; régressions dans
  `test/acces-2026-12-10.test.mjs` : séance terminée, un exercice entamé s'ouvre pour être corrigé (sans bouton d'ajout ;
  « Reprendre la séance ») ; « + une série » et « Reprendre cet exercice » pendant un repos le font venir ensuite ; un partenaire de
  superset arrêté ou remplacé n'est plus enchaîné (repos normal, réserve demandée) ; l'exercice en cours survit au rechargement
  (`carnet:ouvert`) ; remplacer deux fois, remettre l'exercice d'origine ou remplacer un exercice entamé ne laisse plus de
  doublon à faire (`ajouterExercice`) ; un exercice ajouté après « Fin de séance » la rouvre ; pas d'échauffement sans série à faire.
- **Audit d'affichage du 2026-12-10 (v72)**, séances jouées au hasard dans le vrai carnet (base coupée), chaque geste contrôlé à huit
  tailles, de 320×625 à 412×915, jusqu'à 412×320 et en paysage (boutons couverts ou hors écran, textes superposés ou tranchés) ;
  régressions dans `test/affichage.test.mjs` : repos en pause, l'écran se décalait et la Liste dépassait (classe `pause` partagée avec
  les exercices en pause) ; le chrono ne dépasse plus la place qui lui reste (`--c`, sa taille voulue, bornée en `cqh`) ; une ligne d'info
  est entière ou absente ; en fenêtre courte, la consigne et le mémo passent d'abord, deux réserves se demandent l'une après l'autre sous
  430 px, et sous 360 px le chrono prend la place des pastilles ; trophées à obtenir lisibles.
- **Audit du 2026-12-02 (v59)**, régressions dans `test/audit-2026-12.test.mjs` :
  - *Cache d'abord* : le service worker sert l'appli depuis son cache (ouverture immédiate quand la salle capte mal) ; une
    nouvelle version arrive par `sw.js`, installée en entier (`cache: "reload"`) puis rechargée. **Chaque publication change
    `VERSION`**, sinon elle n'arrive pas ; « Mettre à jour », si rien de neuf ne s'annonce, fait reprendre les fichiers de l'appli par le
    service worker (`rafraichir`), sans jamais vider le cache. Les photos des fiches sont reprises de l'ancien cache à
    l'installation : une photo changée change de nom.
  - *Mémoire du téléphone* : les séances lues une fois par écriture (`seancesLues`), celles de plus de 120 jours déjà envoyées
    purgées au démarrage, les photos en attente dans IndexedDB (`carnet-photos`) et non plus dans le `localStorage` ; une
    séance qui ne s'écrit pas est dite (« mémoire pleine ») et part quand même à la base. Appels à la base abandonnés après
    15 s (60 s pour une photo) ; au retour à l'écran, pas de relecture si la dernière a moins d'une minute.
  - *Saisie* : un réaffichage de fond (`dessiner(true)` : lecture du serveur, photo envoyée) ne réécrit pas la page sous un
    champ en cours de saisie, un geste la réécrit toujours ; le poids tapé survit à un réaffichage, se valide
    par Entrée, une valeur illisible est refusée sans rien effacer.
  - *Séance* : le type proposé suit le serveur tant que rien n'est noté ni choisi ; le bilan ne compare pas un exercice en
    cours ; « Fin de séance » aussi dans le menu ⋯ ; sous-titre de la vue Exercice : séries faites sur prévues, durée, et ce
    qui n'est pas encore enregistré ; « la dernière fois » avec ses réserves (`30×6@2`) ; une ligne d'info coupée se déplie
    au toucher ; première fois : « Sans charge : au poids du corps » ; toast en haut dans la vue Exercice, fermé au toucher.
  - *Santé et Progrès* : repas **sans photo** (la description seule, `texte: true`, estimée par `carnet-sync`), retrait d'un
    repas annulable, photo de suivi depuis la galerie (plus de `capture` forcé) ; courbes de la balance à partir de trois
    pesées ; calendrier du premier jour connu (12 à 26 semaines), un jour coloré touché ouvre sa séance en lecture seule
    (`htmlJour`) ; tirer / pousser jugé sur le rapport affiché.
- **Série ratée** : sous la cible, la question de la réserve dit « 4 sur 6 » et 0 devient « échec ». La réserve dit si
  c'était l'échec ou un arrêt avant : à l'échec loin de la cible, la charge baisse (cf. Cible) ; sinon elle reste et la
  série la plus faible vise +1.
- **Rapport sport** (onglet Santé, depuis le 2026-11-05) : le rapport que Claude écrit chaque dimanche sur le PC
  (`sante-rapport`), poussé dans le contexte (`ctx.rapports`, les 12 derniers, en markdown). La carte montre « En bref »
  et les indicateurs face au rapport d'avant ; « Lire le rapport » déplie le reste ; les dates ouvrent les précédents.
  Rendu markdown restreint, fait main (`md()`), tout échappé.
- **Base** : schéma dans `supabase/schema.sql` (tables, fonctions, comment recréer le projet). Migrations dans
  `supabase/migrations/` ; banc SQL local `supabase/tests/lancer.sh` (postgres jetable dans docker, sans port publié).
  `2026-12-02-montre-appuis-ts.sql` (écrite et testée au banc, appliquée en production le 2026-12-10, 56 vidéos déposées).: un appui de
  la montre est unique par (id, heure) et non plus par id seul, pour qu'une série retirée puis refaite au poignet
  hors liaison ne soit plus avalée. Sauvegarde hebdomadaire
  sur le PC par `carnet-sauvegarde` (dépôt arch-config).
- **Photos de suivi** : redimensionnées sur le téléphone (1280 px, JPEG), déposées dans une table de
  transit ; le PC les range dans son dossier puis les efface de la base.

Publié par GitHub Pages depuis `main` : https://brucemong.github.io/FitTracking/ (le dépôt s'appelait `carnet`
jusqu'au 2026-10-16). Les noms internes gardent « carnet », pour ne rien perdre : clés du `localStorage`
(`carnet:*`), fonctions et base Supabase (`carnet_*`), `carnet-sync` côté PC.
