-- Après la migration 2026-12-02 (jouée deux fois) sur une base qui avait des appuis : aucune ligne perdue ni changée.
do $$ begin
  assert (select count(*) from public.montre_appuis) = 3, 'des lignes ont disparu ou sont apparues';
  assert not exists (select id, serie, appui, recu from public.essai_avant except select id, serie, appui, recu from public.montre_appuis),
    'une ligne existante a changé';
end $$;
drop table public.essai_avant;
delete from public.montre_appuis;
