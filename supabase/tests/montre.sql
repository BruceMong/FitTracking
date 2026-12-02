-- Tests SQL de la base « carnet » (lancés par lancer.sh, chaque bloc échoue par une exception).

insert into private.cle values (encode(pg_catalog.sha256(convert_to('cle-carnet-essai', 'UTF8')), 'hex'));

-- carnet_lire_refuse_une_fausse_cle : le banc rejoue bien le schéma de production
do $$ begin
  perform public.carnet_lire('essai');
  raise exception 'carnet_lire aurait dû refuser la clé';
exception when sqlstate '28000' then null;
end $$;
-- carnet_lire_accepte_la_cle : contexte nul et aucune séance sur une base vide
do $$ begin
  assert public.carnet_lire('cle-carnet-essai') -> 'seances' = '[]'::jsonb, 'séances attendues vides';
end $$;

-- Graine : clé de la montre (table créée par la migration)
insert into private.cle_montre values (encode(pg_catalog.sha256(convert_to('cle-montre-essai', 'UTF8')), 'hex'));

-- verifier_montre_accepte_sa_cle / refuse_les_autres
do $$ begin perform private.verifier_montre('cle-montre-essai'); end $$;
do $$ begin
  perform private.verifier_montre('cle-carnet-essai');
  raise exception 'la clé du carnet ne doit pas ouvrir la montre';
exception when sqlstate '28000' then null;
end $$;
do $$ begin
  perform private.verifier('cle-montre-essai');
  raise exception 'la clé de la montre ne doit pas ouvrir le carnet';
exception when sqlstate '28000' then null;
end $$;

-- tables_fermees_pour_anon : des lignes existent, anon n'en voit aucune et ne touche pas à private
insert into public.montre_plan (plan) values ('{"jour": "2026-11-09", "etapes": []}');
insert into public.montre_appuis (serie, appui) values ('2026-11-09|X|0', '{"id": "2026-11-09|X|0"}');
set role anon;
do $$ begin
  assert (select count(*) from public.montre_plan) = 0, 'anon voit le plan';
  assert (select count(*) from public.montre_appuis) = 0, 'anon voit les appuis';
end $$;
do $$ begin
  perform 1 from private.cle_montre;
  raise exception 'anon lit private.cle_montre';
exception when insufficient_privilege then null;
end $$;
reset role;
delete from public.montre_appuis; delete from public.montre_plan;

-- plan_absent_vaut_null
do $$ begin assert public.carnet_montre_plan('cle-montre-essai') is null, 'plan attendu nul'; end $$;

-- plan_publie_puis_relu (une seule ligne, remplacée)
do $$
declare p1 jsonb := '{"jour": "2026-11-09", "v": "a", "etapes": [{"id": "2026-11-09|Développé couché guidé|0", "repos": 150}]}';
        p2 jsonb := '{"jour": "2026-11-09", "v": "b", "etapes": []}';
begin
  perform public.carnet_montre_publier('cle-carnet-essai', p1);
  assert public.carnet_montre_plan('cle-montre-essai') = p1, 'plan relu différent';
  perform public.carnet_montre_publier('cle-carnet-essai', p2);
  assert public.carnet_montre_plan('cle-montre-essai') = p2, 'plan non remplacé';
  assert (select count(*) from public.montre_plan) = 1, 'une seule ligne de plan';
end $$;

-- appui_insere_et_renvoye_sans_effet
do $$
declare a jsonb := '{"id": "2026-11-09|Développé couché guidé|0", "nom": "Développé couché guidé", "jour": "2026-11-09",
                     "quand": "série 1/4", "ech": false, "k": 0, "c": 42.5, "r": 6, "t": "17:05:42", "ts": 1794330342, "repos": 150}';
        r1 jsonb; r2 jsonb;
begin
  r1 := public.carnet_montre_appui('cle-montre-essai', a);
  assert r1 ->> 'ok' = 'true' and (r1 ->> 'id')::bigint > 0, 'réponse attendue {"ok": true, "id": n}';
  r2 := public.carnet_montre_appui('cle-montre-essai', a || '{"r": 5}');
  assert r2 = r1, 'un renvoi doit rendre le même id';
  assert (select count(*) from public.montre_appuis) = 1, 'renvoi inséré deux fois';
  assert (select appui ->> 'r' from public.montre_appuis) = '6', 'le premier appui fait foi';
end $$;

-- appui_sans_id_refuse (trois formes), appui_trop_long_refuse
do $$ declare x jsonb; begin
  foreach x in array array['{}'::jsonb, '{"id": ""}'::jsonb, '{"id": "  "}'::jsonb, '{"id": 5}'::jsonb, '{"id": null}'::jsonb, null::jsonb] loop
    begin
      perform public.carnet_montre_appui('cle-montre-essai', x);
      raise exception 'appui sans id accepté : %', x;
    exception when sqlstate '22023' then null;
    end;
  end loop;
  begin
    perform public.carnet_montre_appui('cle-montre-essai', jsonb_build_object('id', 'x', 'nom', repeat('a', 2100)));
    raise exception 'appui trop long accepté';
  exception when sqlstate '22023' then null;
  end;
  assert (select count(*) from public.montre_appuis) = 1, 'un appui refusé a été inséré';
end $$;

-- appuis_dans_l_ordre_depuis, depuis_nul_vaut_zero, fenetre_de_7_jours
do $$ declare l jsonb; premier bigint; begin
  perform public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Triceps poulie basse|0"}');
  perform public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Élévations latérales|0"}');
  l := public.carnet_montre_appuis('cle-carnet-essai', 0);
  assert jsonb_array_length(l) = 3, '3 appuis attendus';
  assert l -> 0 -> 'appui' ->> 'id' = '2026-11-09|Développé couché guidé|0', 'ordre des id';
  assert l -> 2 -> 'appui' ->> 'id' = '2026-11-09|Élévations latérales|0', 'ordre des id (fin)';
  assert l -> 0 ? 'recu' and (l -> 1 ->> 'id')::bigint > (l -> 0 ->> 'id')::bigint, 'champs id / recu';
  premier := (l -> 0 ->> 'id')::bigint;
  assert jsonb_array_length(public.carnet_montre_appuis('cle-carnet-essai', premier)) = 2, 'depuis exclusif';
  assert public.carnet_montre_appuis('cle-carnet-essai', null) = l, 'p_depuis nul = 0';
  assert public.carnet_montre_appuis('cle-carnet-essai', (l -> 2 ->> 'id')::bigint) = '[]'::jsonb, 'rien après le dernier';
  update public.montre_appuis set recu = now() - interval '8 days' where serie = '2026-11-09|Triceps poulie basse|0';
  assert jsonb_array_length(public.carnet_montre_appuis('cle-carnet-essai', 0)) = 2, 'appui de plus de 7 jours renvoyé';
end $$;

-- serie_refaite_meme_id_autre_heure (migration 2026-12-02) : une série retirée puis refaite au poignet hors liaison
-- porte le même id et une autre heure : c'est un autre appui, il a sa ligne et son id (plus grand : le curseur du
-- carnet le relève) ; le renvoi de chacun rend le sien. Sans ts (ou ts illisible) : 0, un seul appui par id.
do $$
declare a jsonb := '{"id": "2026-11-09|Refaite|1", "nom": "Refaite", "jour": "2026-11-09", "k": 1, "c": 40, "r": 8, "ts": 1794330342}';
        b jsonb := a || '{"ts": 1794330642, "r": 7}';
        r1 jsonb; r2 jsonb; l jsonb; n bigint := (select count(*) from public.montre_appuis);
begin
  r1 := public.carnet_montre_appui('cle-montre-essai', a);
  r2 := public.carnet_montre_appui('cle-montre-essai', b);
  assert r2 ->> 'ok' = 'true' and (r2 ->> 'id')::bigint > (r1 ->> 'id')::bigint, 'la série refaite doit avoir sa ligne, d''id plus grand';
  assert public.carnet_montre_appui('cle-montre-essai', a) = r1, 'renvoi du premier appui : son id';
  assert public.carnet_montre_appui('cle-montre-essai', b || '{"r": 99}') = r2, 'renvoi du second appui : son id';
  assert (select count(*) from public.montre_appuis) = n + 2, 'deux lignes pour le même id, pas plus';
  l := public.carnet_montre_appuis('cle-carnet-essai', (r1 ->> 'id')::bigint - 1);
  assert jsonb_array_length(l) = 2 and l -> 0 -> 'appui' ->> 'ts' = '1794330342' and l -> 1 -> 'appui' ->> 'r' = '7',
    'les deux appuis du même id sont relevés, dans l''ordre';
  assert jsonb_array_length(public.carnet_montre_appuis('cle-carnet-essai', (r1 ->> 'id')::bigint)) = 1, 'le curseur passe le premier, pas le second';
  -- sans ts, ts nul ou illisible : la même ligne (ts = 0) ; un ts à virgule est une heure comme une autre
  r1 := public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Sans heure|0"}');
  assert public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Sans heure|0", "ts": null}') = r1, 'ts nul = sans ts';
  assert public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Sans heure|0", "ts": "hier"}') = r1, 'ts illisible = sans ts';
  assert public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Sans heure|0", "ts": 0}') = r1, 'ts 0 = sans ts';
  assert public.carnet_montre_appui('cle-montre-essai', '{"id": "2026-11-09|Sans heure|0", "ts": 1794330342.5}') <> r1, 'ts à virgule : un autre appui';
  assert (select count(*) from public.montre_appuis) = n + 4, 'quatre lignes en tout';
end $$;

-- unicite_sur_serie_et_ts : plus de contrainte d'unicité sur serie seule, un index unique (serie, ts de l'appui)
do $$ begin
  assert not exists (select 1 from pg_constraint c where c.conrelid = 'public.montre_appuis'::regclass and c.contype = 'u'),
    'il reste une contrainte unique sur montre_appuis';
  assert (select count(*) from pg_index i where i.indrelid = 'public.montre_appuis'::regclass and i.indisunique and not i.indisprimary) = 1
     and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'montre_appuis_serie_ts_key'),
    'index unique (serie, ts) attendu, et lui seul';
  begin
    insert into public.montre_appuis (serie, appui) values ('2026-11-09|Refaite|1', '{"id": "2026-11-09|Refaite|1", "ts": 1794330342}');
    raise exception 'doublon (serie, ts) inséré';
  exception when unique_violation then null;
  end;
end $$;

-- appuis_ordre_des_id_et_non_physique : lignes insérées dans le désordre (id forcés), l'ordre suit l'id
do $$ declare l jsonb; begin
  delete from public.montre_appuis;
  insert into public.montre_appuis (id, serie, appui) overriding system value values
    (900, 'ordre|c', '{"id": "ordre|c"}'), (100, 'ordre|a', '{"id": "ordre|a"}'), (500, 'ordre|b', '{"id": "ordre|b"}');
  l := public.carnet_montre_appuis('cle-carnet-essai', 0);
  assert (select array_agg(e ->> 'id' order by ord) from jsonb_array_elements(l) with ordinality t(e, ord))
         = array['100', '500', '900'], 'appuis non rendus dans l''ordre des id';
  delete from public.montre_appuis;
end $$;

-- cles_croisees_refusees : chaque fonction n'ouvre que sa clé
do $$ declare appel text; begin
  foreach appel in array array[
    $q$select public.carnet_montre_publier('cle-montre-essai', '{}')$q$,
    $q$select public.carnet_montre_appuis('cle-montre-essai', 0)$q$,
    $q$select public.carnet_montre_plan('cle-carnet-essai')$q$,
    $q$select public.carnet_montre_appui('cle-carnet-essai', '{"id": "z"}')$q$,
    $q$select public.carnet_montre_plan('essai')$q$] loop
    begin
      execute appel;
      raise exception 'clé acceptée à tort : %', appel;
    exception when sqlstate '28000' then null;
    end;
  end loop;
end $$;

-- fonctions_securisees : security definer et search_path figé, comme l'existant
do $$ begin
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname in ('public', 'private') and p.proname in ('carnet_montre_publier', 'carnet_montre_plan', 'carnet_montre_appui',
                              'carnet_montre_appuis', 'verifier_montre')
            and p.prosecdef and p.proconfig @> array['search_path=""']) = 5, 'fonction sans security definer ou search_path';
end $$;

-- anon_ne_peut_pas_ecrire : RLS sans politique refuse l'insertion directe
set role anon;
do $$ begin
  insert into public.montre_appuis (serie, appui) values ('anon|x', '{"id": "anon|x"}');
  raise exception 'anon a inséré dans montre_appuis';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into public.montre_plan (plan) values ('{}');
  raise exception 'anon a inséré dans montre_plan';
exception when insufficient_privilege then null;
end $$;
reset role;

-- anon_appelle_les_fonctions_de_la_montre : rôle réel de PostgREST, clé de la montre
set role anon;
do $$ declare r jsonb; begin
  assert public.carnet_montre_plan('cle-montre-essai') is not null, 'plan illisible sous anon';
  r := public.carnet_montre_appui('cle-montre-essai', '{"id": "anon|appel"}');
  assert r ->> 'ok' = 'true', 'appui refusé sous anon';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.montre_appuis where serie = 'anon|appel') = 1, 'appui sous anon non inséré';
end $$;

-- droits_alignes_sur_le_carnet : anon exécute les fonctions de la montre, authenticated non (comme carnet_lire)
do $$ begin
  assert has_function_privilege('anon', 'public.carnet_montre_plan(text)', 'execute'), 'anon doit exécuter carnet_montre_plan';
  assert not has_function_privilege('authenticated', 'public.carnet_montre_plan(text)', 'execute'), 'authenticated ne doit pas exécuter carnet_montre_plan';
  assert not has_function_privilege('authenticated', 'public.carnet_montre_publier(text, jsonb)', 'execute'), 'authenticated ne doit pas exécuter carnet_montre_publier';
  assert not has_function_privilege('authenticated', 'public.carnet_montre_appui(text, jsonb)', 'execute'), 'authenticated ne doit pas exécuter carnet_montre_appui';
  assert not has_function_privilege('authenticated', 'public.carnet_montre_appuis(text, bigint)', 'execute'), 'authenticated ne doit pas exécuter carnet_montre_appuis';
end $$;
