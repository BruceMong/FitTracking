-- Migration « vidéos » : les vidéos de démonstration des fiches d'exercice (mp4 courts, en boucle), une par
-- identifiant RepLog, gardées en base64 dans une table fermée. Elles ne sont pas dans le dépôt (public) : leur
-- licence n'est pas dite. Le PC les dépose (`outils/videos-deposer.mjs`), le téléphone les lit avec la clé du carnet.
-- Écrite le 2026-12-09. Appliquée en production le 2026-12-10 (migration « videos », accord de Bruce ; 56 vidéos déposées par outils/videos-deposer.mjs, relues identiques).
--
-- Trois fonctions, toutes sous la clé du carnet (la clé de la montre n'ouvre rien ici) :
--   carnet_video(p_cle, p_id)                       : le mp4 en base64, null s'il n'existe pas ;
--   carnet_videos_liste(p_cle)                      : [{id, maj, taille}], sans les données ;
--   carnet_video_deposer(p_cle, p_id, p_donnees)    : insère ou remplace, rend l'heure de dépôt.
-- Rejouable : create ... if not exists, create or replace ; aucune autre table ni fonction n'est touchée.

-- Une vidéo par identifiant RepLog (« lat-pulldown ») ; `donnees` est le mp4 en base64 (moins d'un million de
-- caractères, soit environ 730 Ko de mp4 : elles en font 30 à 160).
create table if not exists public.videos (
  id text primary key,
  donnees text not null check (length(donnees) < 1000000),
  maj timestamptz default now()
);

-- Table fermée : RLS sans aucune politique, on n'y passe que par les fonctions.
alter table public.videos enable row level security;

-- Le téléphone lit une vidéo (clé du carnet) : null si elle n'existe pas.
CREATE OR REPLACE FUNCTION public.carnet_video(p_cle text, p_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  return (select v.donnees from public.videos v where v.id = p_id);
end $function$;

-- Ce qui est en base (clé du carnet), sans les données : id, heure du dépôt, taille du base64, dans l'ordre des id.
CREATE OR REPLACE FUNCTION public.carnet_videos_liste(p_cle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'maj', v.maj, 'taille', length(v.donnees)) order by v.id)
                   from public.videos v), '[]'::jsonb);
end $function$;

-- Le PC dépose une vidéo (clé du carnet) : insérée, ou remplacée si l'id existe ; rend l'heure du dépôt.
CREATE OR REPLACE FUNCTION public.carnet_video_deposer(p_cle text, p_id text, p_donnees text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t timestamptz;
begin
  perform private.verifier(p_cle);
  insert into public.videos as v (id, donnees, maj) values (p_id, p_donnees, now())
  on conflict (id) do update set donnees = excluded.donnees, maj = now()
  returning v.maj into t;
  return t;
end $function$;

-- Mêmes droits que les autres fonctions carnet_* : anon (clé publiable) et service_role, pas authenticated ni public.
revoke execute on function public.carnet_video(text, text), public.carnet_videos_liste(text),
  public.carnet_video_deposer(text, text, text) from authenticated, public;
