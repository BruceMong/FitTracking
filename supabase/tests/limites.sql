-- Tests SQL des limites et de la purge (migration 2027-01-01), lancés par lancer.sh ; chaque bloc échoue par une exception.
insert into private.cle values (encode(pg_catalog.sha256(convert_to('cle-carnet-essai', 'UTF8')), 'hex')) on conflict do nothing;
insert into private.cle_montre values (encode(pg_catalog.sha256(convert_to('cle-montre-limites', 'UTF8')), 'hex')) on conflict do nothing;

do $$ declare c constant text := 'cle-carnet-essai'; f text; n int; i bigint; begin
  delete from public.seances where jour = '2031-01-02';
  perform public.carnet_ecrire(c, '2031-01-02', '{"jour": "2031-01-02", "maj": "v1"}');
  begin perform public.carnet_ecrire(c, '2031-01-02', '{"jour": "2031-01-03", "maj": "v2"}'); raise exception 'autre jour accepté';
  exception when sqlstate '22023' then null; end;
  begin perform public.carnet_ecrire(c, '2031-01-02', jsonb_build_object('note', repeat('x', 500001))); raise exception 'séance géante acceptée';
  exception when sqlstate '22023' then null; end;
  begin perform public.carnet_contexte(c, jsonb_build_object('note', repeat('x', 5000001))); raise exception 'contexte géant accepté';
  exception when sqlstate '22023' then null; end;
  perform public.carnet_contexte(c, jsonb_build_object('note', repeat('x', 400000)));
  if (select doc->>'maj' from public.seances where jour = '2031-01-02') <> 'v1' then raise exception 'séance changée'; end if;
  delete from public.seances where jour = '2031-01-02';

  delete from public.photos;
  insert into public.photos (jour, genre, donnees) select '2031-01-02', 'repas', 'x' from generate_series(1, 199);
  i := public.carnet_photo_deposer(c, '2031-01-02', 'repas', 'y');
  begin perform public.carnet_photo_deposer(c, '2031-01-02', 'repas', 'z'); raise exception 'photo de trop acceptée';
  exception when sqlstate '54000' then null; end;
  perform public.carnet_photos_effacer(c, array[i]);
  perform public.carnet_photo_deposer(c, '2031-01-02', 'repas', 'z');
  delete from public.photos;

  insert into public.montre_appuis (serie, appui, recu) values ('limite-vieux', '{"id": "limite-vieux", "ts": 1}', now() - interval '31 days'),
    ('limite-recent', '{"id": "limite-recent", "ts": 1}', now() - interval '20 days');
  perform public.carnet_montre_appui('cle-montre-limites', '{"id": "limite-neuf", "ts": 2}');
  select count(*) into n from public.montre_appuis where serie like 'limite-%';
  if n <> 2 or exists (select 1 from public.montre_appuis where serie = 'limite-vieux') then raise exception 'purge : % appuis restent', n; end if;
  delete from public.montre_appuis where serie like 'limite-%';
  delete from private.cle_montre where empreinte = encode(pg_catalog.sha256(convert_to('cle-montre-limites', 'UTF8')), 'hex');

  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname like 'carnet\_%' loop
    if not has_function_privilege('anon', f, 'execute') then raise exception 'anon sans droit : %', f; end if;
    if has_function_privilege('authenticated', f, 'execute') then raise exception 'ouverte à authenticated : %', f; end if;
  end loop;
end $$;
