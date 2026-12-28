-- Migration « écrire sans effacer » : un carnet resté ouvert ailleurs ne peut plus remplacer la séance du jour par sa vieille
-- copie (audit du 2026-12-28). carnet_ecrire prend un quatrième paramètre facultatif, p_base : la version (doc.maj) dont
-- part l'envoi, '' pour « aucune ». Si la base en a une autre, rien n'est écrit : erreur CA409, la version de la base en
-- détail ; le carnet réunit les deux (fusion.js) et renvoie. Sans p_base (carnet d'avant la v85, carnet-sync,
-- carnet-sauvegarde) : comme avant. Écrite et testée au banc le 2026-12-28. Appliquée en production le 2026-12-28.
-- Rejouable. Aucune donnée n'est touchée. Retour arrière : la fonction à trois paramètres de schema.sql avant ce commit.
begin;
-- L'ancienne forme à trois paramètres part : les deux ensemble rendraient l'appel ambigu.
drop function if exists public.carnet_ecrire(text, date, jsonb);
CREATE OR REPLACE FUNCTION public.carnet_ecrire(p_cle text, p_jour date, p_doc jsonb, p_base text DEFAULT NULL)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t timestamptz; autre jsonb;
begin
  perform private.verifier(p_cle);
  -- La comparaison et l'écriture d'un seul tenant : deux envois simultanés ne passent pas tous les deux.
  insert into public.seances as s (jour, doc, maj) values (p_jour, p_doc, now())
  on conflict (jour) do update set doc = excluded.doc, maj = now()
    where p_base is null or coalesce(s.doc->>'maj', '') = p_base
  returning s.maj into t;
  if t is null then
    select s.doc into autre from public.seances s where s.jour = p_jour;
    raise exception 'séance changée depuis la version lue' using errcode = 'CA409', detail = autre::text;
  end if;
  return t;
end $function$;
-- Les droits de la production, relevés avant la migration : Supabase rouvre toute fonction neuve à public et authenticated.
revoke execute on function public.carnet_ecrire(text, date, jsonb, text) from public, authenticated;
grant execute on function public.carnet_ecrire(text, date, jsonb, text) to anon;
commit;
notify pgrst, 'reload schema';
