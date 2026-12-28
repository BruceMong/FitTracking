-- Tests SQL de carnet_ecrire (migration 2026-12-28), lancés par lancer.sh ; chaque bloc échoue par une exception.
insert into private.cle values (encode(pg_catalog.sha256(convert_to('cle-carnet-essai', 'UTF8')), 'hex')) on conflict do nothing;
delete from public.seances where jour = '2031-01-01';

do $$ declare d text; n int; begin
  -- Trois paramètres (anciens carnets, PC) : écrit et écrase, comme avant.
  perform public.carnet_ecrire(p_cle => 'cle-carnet-essai', p_jour => '2031-01-01', p_doc => '{"maj": "v1", "exos": [1]}');
  perform public.carnet_ecrire('cle-carnet-essai', '2031-01-01', '{"maj": "v2", "exos": [1, 2]}');
  -- La bonne version : écrite.
  perform public.carnet_ecrire('cle-carnet-essai', '2031-01-01', '{"maj": "v3", "exos": [1, 2, 3]}', 'v2');
  -- Une version dépassée, ou « aucune » : refusée, la base intacte, sa version rendue en détail.
  foreach d in array array['v2', ''] loop
    begin
      perform public.carnet_ecrire('cle-carnet-essai', '2031-01-01', '{"maj": "x", "exos": []}', d);
      raise exception 'écrasée à tort (base « % »)', d;
    exception when sqlstate 'CA409' then
      get stacked diagnostics d = pg_exception_detail;
      if d::jsonb->>'maj' <> 'v3' then raise exception 'détail inattendu : %', d; end if;
    end;
  end loop;
  select jsonb_array_length(doc->'exos') into n from public.seances where jour = '2031-01-01';
  if n <> 3 then raise exception 'séance changée : % exercices', n; end if;
  -- Un jour neuf, sans version connue : créé.
  delete from public.seances where jour = '2031-01-01';
  perform public.carnet_ecrire('cle-carnet-essai', '2031-01-01', '{"maj": "v1"}', '');
  -- La clé reste vérifiée.
  begin
    perform public.carnet_ecrire('essai', '2031-01-01', '{}', 'v1');
    raise exception 'clé acceptée à tort';
  exception when sqlstate '28000' then null; end;
  if (select count(*) from pg_proc where proname = 'carnet_ecrire') <> 1 then raise exception 'deux carnet_ecrire'; end if;
  if not has_function_privilege('anon', 'public.carnet_ecrire(text, date, jsonb, text)', 'execute') then raise exception 'anon sans droit'; end if;
  if has_function_privilege('authenticated', 'public.carnet_ecrire(text, date, jsonb, text)', 'execute') then raise exception 'ouverte à authenticated'; end if;
  delete from public.seances where jour = '2031-01-01';
end $$;
