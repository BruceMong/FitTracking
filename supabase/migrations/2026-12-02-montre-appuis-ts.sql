-- Migration « appuis de la montre : un appui = un id ET une heure ».
-- Écrite le 2026-12-02. Appliquée en production le 2026-12-02 (migration « montre_appuis_ts », accord de Bruce ; 251 lignes avant et après).
--
-- Avant : montre_appuis n'acceptait qu'une ligne par `serie` (l'id de l'appui, « jour|exercice|rang »). Une série
-- retirée puis refaite au poignet hors liaison porte le même id et une autre heure : `on conflict (serie) do nothing`
-- l'avalait, et la montre recevait l'id de l'ancienne ligne comme si tout allait bien.
-- Après : l'unicité porte sur (serie, ts de l'appui). Le `ts` est dans le jsonb (secondes) ; absent ou illisible,
-- il vaut 0. Le renvoi du même appui (même id, même ts) rend toujours l'id de sa ligne, sans rien insérer.
--
-- Rien d'autre ne change : colonnes, droits, security definer, search_path, clé, bornes, carnet_montre_appuis.
-- La montre et le carnet en service n'envoient ni n'attendent rien de nouveau.
-- Aucune ligne n'est touchée : serie étant unique jusqu'ici, (serie, ts) l'est déjà.
-- Rejouable : create or replace, create ... if not exists, contrainte retirée seulement si elle existe.
-- À rejouer APRÈS 2026-11-09-montre.sql, jamais avant : celle-ci recrée carnet_montre_appui dans son ancienne
-- forme (`on conflict (serie)`), qui ne tient plus sans l'ancienne contrainte.

-- Le ts d'un appui (secondes), 0 s'il manque ou n'est pas un nombre. Immuable : il sert à l'index d'unicité.
create or replace function private.ts_appui(p_appui jsonb)
 returns numeric
 language sql
 immutable
 parallel safe
as $function$
  select case when pg_catalog.jsonb_typeof(p_appui -> 'ts') = 'number' then (p_appui ->> 'ts')::numeric else 0 end
$function$;

-- La nouvelle unicité d'abord, l'ancienne retirée ensuite : à aucun moment la table n'est sans garde.
create unique index if not exists montre_appuis_serie_ts_key
  on public.montre_appuis (serie, (private.ts_appui(appui)));

-- L'ancienne contrainte unique sur serie seule (montre_appuis_serie_key), quel que soit son nom.
do $$
declare c text;
begin
  for c in
    select con.conname from pg_catalog.pg_constraint con
    where con.conrelid = 'public.montre_appuis'::regclass and con.contype = 'u'
      and con.conkey = array[(select att.attnum from pg_catalog.pg_attribute att
                              where att.attrelid = 'public.montre_appuis'::regclass and att.attname = 'serie')]
  loop
    execute format('alter table public.montre_appuis drop constraint %I', c);
  end loop;
end $$;

-- La montre envoie un appui (clé de la montre) ; un renvoi du même appui (même id, même ts) rend le même id sans
-- rien insérer ; le même id à une autre heure (série refaite) est un autre appui.
CREATE OR REPLACE FUNCTION public.carnet_montre_appui(p_cle text, p_appui jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s text; i bigint;
begin
  perform private.verifier_montre(p_cle);
  if jsonb_typeof(p_appui -> 'id') is distinct from 'string' then
    raise exception 'appui sans id' using errcode = '22023';
  end if;
  s := p_appui ->> 'id';
  if btrim(s) = '' then
    raise exception 'appui sans id' using errcode = '22023';
  end if;
  if length(p_appui::text) > 2000 then
    raise exception 'appui trop long' using errcode = '22023';
  end if;
  insert into public.montre_appuis (serie, appui) values (s, p_appui)
  on conflict (serie, (private.ts_appui(appui))) do nothing
  returning id into i;
  if i is null then
    select a.id into i from public.montre_appuis a
    where a.serie = s and private.ts_appui(a.appui) = private.ts_appui(p_appui);
  end if;
  return jsonb_build_object('ok', true, 'id', i);
end $function$;

-- Mêmes droits qu'avant (create or replace les garde ; redit pour une base recréée) : anon et service_role.
revoke execute on function public.carnet_montre_appui(text, jsonb) from authenticated, public;
