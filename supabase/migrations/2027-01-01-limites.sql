-- Migration « limites et purge » (revue du 2026-12-31). Rien ne change pour le carnet, le PC ni la montre en usage normal :
--   * carnet_ecrire refuse une séance de plus de 500 000 caractères (une vraie en fait 2 000 à 20 000) ou dont le jour
--     n'est pas celui demandé ; carnet_contexte refuse un contexte de plus de 5 millions de caractères (le vrai : ~200 000) ;
--   * carnet_photo_deposer refuse au-delà de 200 photos en attente (le PC les prend et les efface : il y en a 0 à 3) ; le
--     téléphone garde alors la sienne et la renvoie plus tard ;
--   * montre_appuis est purgée des appuis de plus de 30 jours à chaque appui nouveau (le carnet n'en lit que 7) ;
--   * les fonctions du premier schéma sont fermées à public et authenticated, comme toutes les autres (anon garde son accès).
-- Écrite et testée au banc le 2027-01-01. PAS ENCORE APPLIQUÉE EN PRODUCTION ; le carnet marche avec ou sans elle.
-- Rejouable. Données : seuls les appuis de la montre de plus de 30 jours partent, au premier appui suivant.
-- Retour arrière : rejouer ces quatre fonctions depuis schema.sql d'avant ce commit.
begin;

CREATE OR REPLACE FUNCTION public.carnet_contexte(p_cle text, p_doc jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  if length(p_doc::text) > 5000000 then
    raise exception 'contexte trop long' using errcode = '22023';
  end if;
  insert into public.contexte (id, doc, maj) values (1, p_doc, now())
  on conflict (id) do update set doc = excluded.doc, maj = now();
end $function$;

-- p_base : la version (doc.maj) dont part l'envoi, '' pour « aucune » ; absente, l'envoi écrase sans comparer.
CREATE OR REPLACE FUNCTION public.carnet_ecrire(p_cle text, p_jour date, p_doc jsonb, p_base text DEFAULT NULL)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t timestamptz; autre jsonb;
begin
  perform private.verifier(p_cle);
  if length(p_doc::text) > 500000 then
    raise exception 'séance trop longue' using errcode = '22023';
  end if;
  if p_doc->>'jour' is not null and p_doc->>'jour' <> to_char(p_jour, 'YYYY-MM-DD') then
    raise exception 'séance d''un autre jour' using errcode = '22023';
  end if;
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

CREATE OR REPLACE FUNCTION public.carnet_photo_deposer(p_cle text, p_jour date, p_genre text, p_donnees text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i bigint;
begin
  perform private.verifier(p_cle);
  if (select count(*) from public.photos) >= 200 then
    raise exception 'trop de photos en attente' using errcode = '54000';
  end if;
  insert into public.photos (jour, genre, donnees) values (p_jour, left(p_genre, 40), p_donnees) returning id into i;
  return i;
end $function$;

-- La montre envoie un appui (clé de la montre) ; un renvoi du même appui (même id, même ts) rend le même id sans
-- rien insérer ; le même id à une autre heure (série refaite) est un autre appui. Ceux de plus de 30 jours partent.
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
  else
    delete from public.montre_appuis a where a.recu < now() - interval '30 days';
  end if;
  return jsonb_build_object('ok', true, 'id', i);
end $function$;

revoke execute on function public.carnet_lire(text), public.carnet_depuis(text, timestamptz), public.carnet_contexte(text, jsonb),
  public.carnet_photo_deposer(text, date, text, text), public.carnet_photos_prendre(text), public.carnet_photos_effacer(text, bigint[])
  from public, authenticated;
grant execute on function public.carnet_lire(text), public.carnet_depuis(text, timestamptz), public.carnet_contexte(text, jsonb),
  public.carnet_photo_deposer(text, date, text, text), public.carnet_photos_prendre(text), public.carnet_photos_effacer(text, bigint[])
  to anon;
commit;
notify pgrst, 'reload schema';
