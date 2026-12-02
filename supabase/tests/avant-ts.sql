-- Le chemin de la production pour la migration 2026-12-02 : des appuis existent déjà (schéma d'avant, serie unique).
insert into public.montre_appuis (serie, appui) values
  ('2026-11-30|Squat|0', '{"id": "2026-11-30|Squat|0", "ts": 1796050000, "c": 60, "r": 8}'),
  ('2026-11-30|Squat|1', '{"id": "2026-11-30|Squat|1", "ts": 1796050200, "c": 60, "r": 8}'),
  ('2026-11-09|Sans heure|0', '{"id": "2026-11-09|Sans heure|0"}');
create table public.essai_avant as select id, serie, appui, recu from public.montre_appuis;
