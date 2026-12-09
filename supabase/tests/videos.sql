-- Tests SQL des vidéos des fiches (migration 2026-12-09), lancés par lancer.sh après montre.sql ; chaque bloc échoue
-- par une exception. Les clés sont posées ici aussi (sans effet si montre.sql les a déjà posées).

insert into private.cle values (encode(pg_catalog.sha256(convert_to('cle-carnet-essai', 'UTF8')), 'hex')) on conflict do nothing;
insert into private.cle_montre values (encode(pg_catalog.sha256(convert_to('cle-montre-essai', 'UTF8')), 'hex')) on conflict do nothing;

-- video_cle_refusee : une fausse clé et la clé de la montre n'ouvrent aucune des trois fonctions (28000)
do $$ declare appel text; begin
  foreach appel in array array[
    $q$select public.carnet_video('essai', 'lat-pulldown')$q$,
    $q$select public.carnet_videos_liste('essai')$q$,
    $q$select public.carnet_video_deposer('essai', 'lat-pulldown', 'AAAA')$q$,
    $q$select public.carnet_video('cle-montre-essai', 'lat-pulldown')$q$,
    $q$select public.carnet_videos_liste('cle-montre-essai')$q$,
    $q$select public.carnet_video_deposer('cle-montre-essai', 'lat-pulldown', 'AAAA')$q$,
    $q$select public.carnet_video(null, 'lat-pulldown')$q$] loop
    begin
      execute appel;
      raise exception 'clé acceptée à tort : %', appel;
    exception when sqlstate '28000' then null;
    end;
  end loop;
  assert (select count(*) from public.videos) = 0, 'un dépôt refusé a été inséré';
end $$;

-- video_base_vide : liste vide, vidéo absente = null
do $$ begin
  assert public.carnet_videos_liste('cle-carnet-essai') = '[]'::jsonb, 'liste attendue vide';
  assert public.carnet_video('cle-carnet-essai', 'lat-pulldown') is null, 'vidéo absente : null attendu';
end $$;

-- video_deposee_relue_listee_remplacee
do $$
declare v1 text := translate(encode(convert_to(repeat('ftypisom-une-video-', 200), 'UTF8'), 'base64'), E'\n', '');
        v2 text := translate(encode(convert_to(repeat('ftypisom-autre-', 50), 'UTF8'), 'base64'), E'\n', '');
        t1 timestamptz; t2 timestamptz; l jsonb;
begin
  t1 := public.carnet_video_deposer('cle-carnet-essai', 'lat-pulldown', v1);
  assert t1 is not null, 'le dépôt doit rendre son heure';
  assert public.carnet_video('cle-carnet-essai', 'lat-pulldown') = v1, 'vidéo relue différente';
  perform public.carnet_video_deposer('cle-carnet-essai', 'dumbbell-curl', v2);
  l := public.carnet_videos_liste('cle-carnet-essai');
  assert jsonb_array_length(l) = 2, 'deux vidéos attendues dans la liste';
  assert l -> 0 ->> 'id' = 'dumbbell-curl' and l -> 1 ->> 'id' = 'lat-pulldown', 'liste dans l''ordre des id';
  assert (l -> 1 ->> 'taille')::int = length(v1) and (l -> 0 ->> 'taille')::int = length(v2), 'taille = longueur du base64';
  assert (l -> 1 ->> 'maj')::timestamptz = t1, 'maj de la liste = heure rendue par le dépôt';
  assert not (l -> 0 ? 'donnees') and (select count(*) from jsonb_object_keys(l -> 0)) = 3, 'la liste ne porte que id, maj, taille';
  -- remplacement : même id, autres données, une seule ligne
  t2 := public.carnet_video_deposer('cle-carnet-essai', 'lat-pulldown', v2);
  assert t2 >= t1, 'heure du remplacement';
  assert public.carnet_video('cle-carnet-essai', 'lat-pulldown') = v2, 'vidéo non remplacée';
  assert (select count(*) from public.videos) = 2, 'le remplacement a ajouté une ligne';
  assert (public.carnet_videos_liste('cle-carnet-essai') -> 1 ->> 'taille')::int = length(v2), 'taille non mise à jour';
  assert public.carnet_video('cle-carnet-essai', 'absente') is null, 'id inconnu : null attendu';
end $$;

-- video_trop_longue_ou_vide_refusee : un million de caractères ou plus (23514), données nulles (23502) ; rien de changé
do $$ begin
  begin
    perform public.carnet_video_deposer('cle-carnet-essai', 'trop-longue', repeat('A', 1000000));
    raise exception 'vidéo trop longue acceptée';
  exception when check_violation then null;
  end;
  begin
    perform public.carnet_video_deposer('cle-carnet-essai', 'nulle', null);
    raise exception 'vidéo nulle acceptée';
  exception when not_null_violation then null;
  end;
  perform public.carnet_video_deposer('cle-carnet-essai', 'juste-sous-la-borne', repeat('A', 999999));
  assert (select count(*) from public.videos) = 3, 'une vidéo refusée a été insérée';
  delete from public.videos where id = 'juste-sous-la-borne';
end $$;

-- videos_fermee_pour_anon : des lignes existent, anon n'en voit aucune et ne peut pas en insérer
set role anon;
do $$ begin
  assert (select count(*) from public.videos) = 0, 'anon voit les vidéos';
end $$;
do $$ begin
  insert into public.videos (id, donnees) values ('anon', 'AAAA');
  raise exception 'anon a inséré dans videos';
exception when insufficient_privilege then null;
end $$;
-- anon_appelle_les_fonctions_des_videos : rôle réel de PostgREST, clé du carnet
do $$ begin
  assert public.carnet_video('cle-carnet-essai', 'dumbbell-curl') is not null, 'vidéo illisible sous anon';
  assert jsonb_array_length(public.carnet_videos_liste('cle-carnet-essai')) = 2, 'liste illisible sous anon';
  assert public.carnet_video_deposer('cle-carnet-essai', 'anon-depot', 'QUJD') is not null, 'dépôt refusé sous anon';
end $$;
reset role;
do $$ begin
  assert (select donnees from public.videos where id = 'anon-depot') = 'QUJD', 'dépôt sous anon non inséré';
end $$;

-- fonctions_des_videos_securisees : security definer et search_path figé, comme l'existant
do $$ begin
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in ('carnet_video', 'carnet_videos_liste', 'carnet_video_deposer')
            and p.prosecdef and p.proconfig @> array['search_path=""']) = 3, 'fonction sans security definer ou search_path';
  assert (select relrowsecurity from pg_class where oid = 'public.videos'::regclass), 'RLS non activée sur videos';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'videos'), 'une politique ouvre videos';
end $$;

-- droits_des_videos_alignes_sur_le_carnet : anon exécute, authenticated non
do $$ begin
  assert has_function_privilege('anon', 'public.carnet_video(text, text)', 'execute'), 'anon doit exécuter carnet_video';
  assert has_function_privilege('anon', 'public.carnet_videos_liste(text)', 'execute'), 'anon doit exécuter carnet_videos_liste';
  assert has_function_privilege('anon', 'public.carnet_video_deposer(text, text, text)', 'execute'), 'anon doit exécuter carnet_video_deposer';
  assert not has_function_privilege('authenticated', 'public.carnet_video(text, text)', 'execute'), 'authenticated ne doit pas exécuter carnet_video';
  assert not has_function_privilege('authenticated', 'public.carnet_videos_liste(text)', 'execute'), 'authenticated ne doit pas exécuter carnet_videos_liste';
  assert not has_function_privilege('authenticated', 'public.carnet_video_deposer(text, text, text)', 'execute'), 'authenticated ne doit pas exécuter carnet_video_deposer';
end $$;

delete from public.videos;
