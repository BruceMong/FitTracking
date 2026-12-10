-- Tests SQL de la discussion avec Tony (migration 2026-12-10), lancés par lancer.sh après videos.sql ; chaque bloc échoue
-- par une exception. Les clés sont posées ici aussi (sans effet si montre.sql les a déjà posées).

insert into private.cle values (encode(pg_catalog.sha256(convert_to('cle-carnet-essai', 'UTF8')), 'hex')) on conflict do nothing;
insert into private.cle_montre values (encode(pg_catalog.sha256(convert_to('cle-montre-essai', 'UTF8')), 'hex')) on conflict do nothing;

-- tony_cle_refusee : une fausse clé et la clé de la montre n'ouvrent aucune des quatre fonctions (28000)
do $$ declare c text; appel text; begin
  foreach c in array array['essai', 'cle-montre-essai'] loop
    foreach appel in array array[
      $q$select public.carnet_tony_dire(%L, 'uid-00001', 'dire', 'salut', null)$q$,
      $q$select public.carnet_tony_lire(%L, null)$q$,
      $q$select public.carnet_tony_prendre(%L)$q$,
      $q$select public.carnet_tony_publier(%L, '{}', null)$q$] loop
      begin
        execute format(appel, c);
        raise exception 'clé acceptée à tort : %', appel;
      exception when sqlstate '28000' then null;
      end;
    end loop;
  end loop;
  assert (select count(*) from public.tony_messages) = 0, 'un message refusé a été déposé';
  assert (select count(*) from public.tony_fil) = 0, 'un appel refusé a écrit le fil';
end $$;

-- tony_rien_encore : base vide, rien à lire ni à prendre, page pas ouverte
do $$ declare r jsonb; begin
  r := public.carnet_tony_prendre('cle-carnet-essai');
  assert r -> 'message' = 'null'::jsonb and r -> 'actif' = 'false'::jsonb, 'base vide : rien à prendre';
  r := public.carnet_tony_lire('cle-carnet-essai', null);
  assert r -> 'doc' = 'null'::jsonb and r -> 'attente' = '[]'::jsonb, 'base vide : rien à lire';
  assert (public.carnet_tony_prendre('cle-carnet-essai') -> 'actif') = 'true'::jsonb, 'page lue : actif attendu';
  update public.tony_fil set vu = now() - interval '2 minutes';
  assert (public.carnet_tony_prendre('cle-carnet-essai') -> 'actif') = 'false'::jsonb, 'page fermée depuis 2 min : inactif';
end $$;

-- tony_aller_retour : déposé (une fois par uid), pris dans l'ordre, publié et retiré d'un coup
do $$ declare a bigint; b bigint; r jsonb; t timestamptz; begin
  a := public.carnet_tony_dire('cle-carnet-essai', 'uid-00001', 'dire', 'Je monte ?', 'push : couché 30×6');
  assert a = public.carnet_tony_dire('cle-carnet-essai', 'uid-00001', 'dire', 'Je monte ?', null), 'renvoi : même id';
  b := public.carnet_tony_dire('cle-carnet-essai', 'uid-00002', 'nouvelle', null, null);
  assert (select count(*) from public.tony_messages) = 2, 'un renvoi a été déposé deux fois';
  r := public.carnet_tony_lire('cle-carnet-essai', null);
  assert r #> '{attente,0,pris}' = 'null'::jsonb and r #>> '{attente,0,texte}' = 'Je monte ?', 'pas encore pris';
  r := public.carnet_tony_prendre('cle-carnet-essai') -> 'message';
  assert (r ->> 'id')::bigint = a and r ->> 'seance' = 'push : couché 30×6', 'le plus ancien d''abord, avec la séance';
  assert (public.carnet_tony_prendre('cle-carnet-essai') #>> '{message,id}')::bigint = a, 'repris tant qu''il n''est pas publié';
  r := public.carnet_tony_lire('cle-carnet-essai', null);
  assert r #>> '{attente,0,pris}' is not null and r #> '{attente,1,pris}' = 'null'::jsonb, 'seul le premier est pris';
  t := public.carnet_tony_publier('cle-carnet-essai', '{"fil": [1]}', a);
  r := public.carnet_tony_lire('cle-carnet-essai', null);
  assert r -> 'doc' = '{"fil": [1]}'::jsonb and jsonb_array_length(r -> 'attente') = 1, 'fil publié, message retiré';
  assert (r ->> 'maj')::timestamptz = t, 'maj du fil';
  r := public.carnet_tony_lire('cle-carnet-essai', t);
  assert r -> 'doc' = 'null'::jsonb and (r ->> 'maj')::timestamptz = t, 'fil inchangé : pas renvoyé';
  assert (public.carnet_tony_prendre('cle-carnet-essai') #>> '{message,genre}') = 'nouvelle', 'puis le suivant';
  perform public.carnet_tony_publier('cle-carnet-essai', '{"fil": []}', null);
  assert (select count(*) from public.tony_messages where fait is null) = 1, 'publier sans message ne retire rien';
  -- renvoi tardif (accusé perdu, Tony a déjà répondu) : reconnu, pas reposé ; la trace ne garde aucun texte, deux jours
  assert a = public.carnet_tony_dire('cle-carnet-essai', 'uid-00001', 'dire', 'Je monte ?', null), 'renvoi tardif : même id';
  assert (select count(*) from public.tony_messages where fait is null) = 1, 'renvoi tardif reposé à Tony';
  assert (select texte = '' and seance is null from public.tony_messages where id = a), 'texte gardé après la réponse';
  update public.tony_messages set fait = now() - interval '3 days' where id = a;
  perform public.carnet_tony_publier('cle-carnet-essai', '{"fil": []}', null);
  assert not exists (select 1 from public.tony_messages where id = a), 'trace de plus de deux jours gardée';
  assert public.carnet_tony_lire('cle-carnet-essai', t) -> 'doc' = '{"fil": []}'::jsonb, 'fil changé : renvoyé';
  delete from public.tony_messages;
end $$;

-- tony_bornes : vide, trop long, genre inconnu, uid trop court, plus de vingt en attente
do $$ declare appel text; begin
  foreach appel in array array[
    $q$select public.carnet_tony_dire('cle-carnet-essai', 'uid-00003', 'dire', '  ', null)$q$,
    $q$select public.carnet_tony_dire('cle-carnet-essai', 'uid-00003', 'dire', repeat('a', 4001), null)$q$,
    $q$select public.carnet_tony_dire('cle-carnet-essai', 'uid-00003', 'dire', 'a', repeat('a', 4001))$q$,
    $q$select public.carnet_tony_dire('cle-carnet-essai', 'uid-00003', 'autre', 'a', null)$q$,
    $q$select public.carnet_tony_dire('cle-carnet-essai', 'uid', 'dire', 'a', null)$q$] loop
    begin
      execute appel;
      raise exception using errcode = 'P0004', message = 'accepté à tort : ' || appel;
    exception when invalid_parameter_value or check_violation then null;
    end;
  end loop;
  for i in 1..20 loop perform public.carnet_tony_dire('cle-carnet-essai', 'uid-plein-' || i, 'dire', 'a', null); end loop;
  begin
    perform public.carnet_tony_dire('cle-carnet-essai', 'uid-plein-21', 'dire', 'a', null);
    raise exception 'vingt et unième message accepté';
  exception when program_limit_exceeded then null;
  end;
  assert public.carnet_tony_dire('cle-carnet-essai', 'uid-plein-20', 'dire', 'a', null) is not null, 'renvoi accepté même plein';
  delete from public.tony_messages;
end $$;

-- tony_ferme_pour_anon : anon passe par les fonctions, jamais par les tables
set role anon;
do $$ begin
  assert public.carnet_tony_dire('cle-carnet-essai', 'uid-anon-1', 'dire', 'salut', null) is not null, 'dépôt refusé sous anon';
  assert public.carnet_tony_lire('cle-carnet-essai', null) is not null, 'lecture refusée sous anon';
  assert (select count(*) from public.tony_messages) = 0, 'anon voit les messages';
  assert (select count(*) from public.tony_fil) = 0, 'anon voit le fil';
end $$;
do $$ begin
  insert into public.tony_messages (uid, genre, texte) values ('uid-anon-2', 'dire', 'a');
  raise exception 'anon a inséré dans tony_messages';
exception when insufficient_privilege then null;
end $$;
reset role;

-- tony_fonctions_securisees : security definer, search_path figé, anon exécute, authenticated non
do $$ begin
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname like 'carnet\_tony\_%' and p.prosecdef
            and p.proconfig @> array['search_path=""'] and has_function_privilege('anon', p.oid, 'execute')
            and not has_function_privilege('authenticated', p.oid, 'execute')) = 4, 'droits ou sécurité des fonctions de Tony';
  assert (select bool_and(relrowsecurity) from pg_class where oid in ('public.tony_messages'::regclass, 'public.tony_fil'::regclass)), 'RLS non activée';
end $$;

delete from public.tony_messages;
delete from public.tony_fil;
