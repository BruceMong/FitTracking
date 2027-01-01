-- Schéma de la base Supabase « carnet » (projet vesdcipjplvgdwfsvefq, eu-west-3), relevé le 2026-11-05, plus la montre le 2026-11-09,
-- plus les vidéos des fiches le 2026-12-09 (migration 2026-12-09-videos.sql), plus la discussion avec Tony le 2026-12-10
-- (migration 2026-12-10-tony.sql, appliquée en production le 2026-12-10).
-- carnet_ecrire compare les versions depuis la migration 2026-12-28-ecrire-sans-effacer.sql (appliquée en production le 2026-12-28).
-- Limites de taille, purge des appuis et droits du premier groupe : migration 2027-01-01-limites.sql, PAS ENCORE appliquée en production.
-- Sert à recréer le projet à l'identique s'il était perdu, puis à y remettre les séances avec
-- `carnet-sauvegarde --restaurer` (dépôt arch-config). Aucun secret ici : la base ne garde que
-- l'empreinte SHA-256 de la clé, et elle est dans une table, pas dans ce fichier.
--
-- Recréer : coller ce fichier dans l'éditeur SQL d'un nouveau projet, puis enregistrer l'empreinte
-- de la clé du PC (~/.config/carnet/cle) et celle de la montre (~/.config/carnet/cle-montre) :
--   insert into private.cle values (encode(sha256(convert_to('<la clé>', 'UTF8')), 'hex'));
--   insert into private.cle_montre values (encode(sha256(convert_to('<la clé de la montre>', 'UTF8')), 'hex'));
-- et mettre l'URL du nouveau projet et sa clé publiable dans carnet-sync et app.js.

create schema if not exists private;

create table private.cle (
  empreinte text primary key
);

create table public.seances (
  jour date primary key,
  doc jsonb,
  maj timestamptz default now()
);

create table public.contexte (
  id integer primary key default 1 check (id = 1),
  doc jsonb,
  maj timestamptz default now()
);

create table public.photos (
  id bigint generated always as identity primary key,
  jour date,
  genre text,
  donnees text check (length(donnees) < 4000000),
  depose timestamptz default now()
);

-- Tables fermées : RLS sans aucune politique, on n'y passe que par les fonctions ci-dessous.
alter table public.seances enable row level security;
alter table public.contexte enable row level security;
alter table public.photos enable row level security;

CREATE OR REPLACE FUNCTION private.verifier(p_cle text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from private.cle k
                 where k.empreinte = encode(pg_catalog.sha256(convert_to(p_cle, 'UTF8')), 'hex')) then
    raise exception 'clé refusée' using errcode = '28000';
  end if;
end $function$;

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

CREATE OR REPLACE FUNCTION public.carnet_depuis(p_cle text, p_depuis timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  return coalesce((select jsonb_agg(jsonb_build_object('jour', s.jour, 'doc', s.doc, 'maj', s.maj) order by s.maj)
                   from public.seances s where s.maj > p_depuis), '[]'::jsonb);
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

CREATE OR REPLACE FUNCTION public.carnet_lire(p_cle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  return jsonb_build_object(
    'contexte', (select c.doc from public.contexte c where c.id = 1),
    'contexte_maj', (select c.maj from public.contexte c where c.id = 1),
    'seances', coalesce((select jsonb_agg(s.doc order by s.jour) from public.seances s
                         where s.jour >= current_date - 90), '[]'::jsonb));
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

CREATE OR REPLACE FUNCTION public.carnet_photos_effacer(p_cle text, p_ids bigint[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n int;
begin
  perform private.verifier(p_cle);
  delete from public.photos where id = any(p_ids);
  get diagnostics n = row_count;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.carnet_photos_prendre(p_cle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'jour', x.jour, 'genre', x.genre, 'donnees', x.donnees))
                   from (select * from public.photos order by id limit 3) x), '[]'::jsonb);
end $function$;

-- Montre (appli Connect IQ, depuis le 2026-11-09)

-- Clé de la montre, à part de celle du carnet : seule l'empreinte SHA-256 est en base.
create table if not exists private.cle_montre (
  empreinte text primary key
);

-- Le plan du jour publié par le carnet : une seule ligne.
create table if not exists public.montre_plan (
  id integer primary key default 1 check (id = 1),
  plan jsonb,
  maj timestamptz default now()
);

-- Un appui de la montre = une série validée ; `serie` est l'id de l'appui (« jour|exercice|rang »).
create table if not exists public.montre_appuis (
  id bigint generated always as identity primary key,
  serie text not null,
  appui jsonb not null check (length(appui::text) <= 2000),
  recu timestamptz not null default now()
);

-- Le ts d'un appui (secondes), 0 s'il manque ou n'est pas un nombre. Immuable : il sert à l'index d'unicité.
create or replace function private.ts_appui(p_appui jsonb)
 returns numeric
 language sql
 immutable
 parallel safe
as $function$
  select case when pg_catalog.jsonb_typeof(p_appui -> 'ts') = 'number' then (p_appui ->> 'ts')::numeric else 0 end
$function$;

-- Un seul appui par (id, heure) : `serie` est l'id de l'appui, le ts est dans le jsonb (migration 2026-12-02 ;
-- avant, serie seule était unique, et une série refaite au poignet, même id et autre heure, était avalée).
create unique index if not exists montre_appuis_serie_ts_key
  on public.montre_appuis (serie, (private.ts_appui(appui)));

-- Tables fermées : RLS sans aucune politique, on n'y passe que par les fonctions.
alter table public.montre_plan enable row level security;
alter table public.montre_appuis enable row level security;

CREATE OR REPLACE FUNCTION private.verifier_montre(p_cle text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from private.cle_montre k
                 where k.empreinte = encode(pg_catalog.sha256(convert_to(p_cle, 'UTF8')), 'hex')) then
    raise exception 'clé refusée' using errcode = '28000';
  end if;
end $function$;

-- Le carnet publie le plan du jour (clé du carnet) : l'unique ligne est remplacée.
CREATE OR REPLACE FUNCTION public.carnet_montre_publier(p_cle text, p_plan jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  insert into public.montre_plan (id, plan, maj) values (1, p_plan, now())
  on conflict (id) do update set plan = excluded.plan, maj = now();
end $function$;

-- La montre lit le plan (clé de la montre) : null s'il n'a jamais été publié.
CREATE OR REPLACE FUNCTION public.carnet_montre_plan(p_cle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier_montre(p_cle);
  return (select p.plan from public.montre_plan p where p.id = 1);
end $function$;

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
  else
    delete from public.montre_appuis a where a.recu < now() - interval '30 days';
  end if;
  return jsonb_build_object('ok', true, 'id', i);
end $function$;

-- Le carnet relève les appuis (clé du carnet) : id > p_depuis, reçus depuis moins de 7 jours, dans l'ordre.
CREATE OR REPLACE FUNCTION public.carnet_montre_appuis(p_cle text, p_depuis bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.verifier(p_cle);
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'appui', a.appui, 'recu', a.recu) order by a.id)
                   from public.montre_appuis a
                   where a.id > coalesce(p_depuis, 0) and a.recu > now() - interval '7 days'), '[]'::jsonb);
end $function$;

-- Mêmes droits que les autres fonctions carnet_* : anon (clé publiable) et service_role, pas authenticated ni public.
-- (appliqué en production le 2026-11-09, migration montre_revoke_authenticated)
revoke execute on function public.carnet_ecrire(text, date, jsonb, text) from public, authenticated;
grant execute on function public.carnet_ecrire(text, date, jsonb, text) to anon;
revoke execute on function public.carnet_lire(text), public.carnet_depuis(text, timestamptz), public.carnet_contexte(text, jsonb),
  public.carnet_photo_deposer(text, date, text, text), public.carnet_photos_prendre(text), public.carnet_photos_effacer(text, bigint[])
  from public, authenticated;
grant execute on function public.carnet_lire(text), public.carnet_depuis(text, timestamptz), public.carnet_contexte(text, jsonb),
  public.carnet_photo_deposer(text, date, text, text), public.carnet_photos_prendre(text), public.carnet_photos_effacer(text, bigint[])
  to anon;
revoke execute on function public.carnet_montre_publier(text, jsonb), public.carnet_montre_plan(text),
  public.carnet_montre_appui(text, jsonb), public.carnet_montre_appuis(text, bigint) from authenticated, public;

-- Vidéos des fiches d'exercice (depuis le 2026-12-09, migration 2026-12-09-videos.sql) : un mp4 court par
-- identifiant RepLog, en base64. Hors du dépôt (public) : licence non dite. Toutes sous la clé du carnet.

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

-- Discussion avec Coach Tony (depuis le 2026-12-10, migration 2026-12-10-tony.sql) : la base relaie entre le téléphone et
-- le service `tony-telephone` du serveur maison. Toutes sous la clé du carnet.

-- Les messages du téléphone, jusqu'à leur réponse. `pris` : l'heure où le serveur l'a pris (Tony écrit). `seance` : les
-- séries du jour telles que le téléphone les connaît, pour que Tony ne réponde pas avec dix minutes de retard. `fait` :
-- répondu ; la ligne reste deux jours, vidée de son texte, pour reconnaître un renvoi tardif du même uid.
create table if not exists public.tony_messages (
  id bigint generated always as identity primary key,
  uid text not null unique check (length(uid) between 8 and 64),
  genre text not null check (genre in ('dire', 'nouvelle')),
  texte text not null check (length(texte) <= 4000),
  seance text check (length(seance) <= 4000),
  depose timestamptz not null default now(),
  pris timestamptz,
  fait timestamptz
);

-- Le fil du jour publié par le serveur : une seule ligne. `vu` : dernière lecture du téléphone (page ouverte).
create table if not exists public.tony_fil (
  id integer primary key default 1 check (id = 1),
  doc jsonb check (length(doc::text) <= 600000),
  maj timestamptz,
  vu timestamptz
);

-- Tables fermées : RLS sans aucune politique, on n'y passe que par les fonctions.
alter table public.tony_messages enable row level security;
alter table public.tony_fil enable row level security;

-- Le téléphone dépose un message (clé du carnet) : rend son id, le même pour un renvoi du même uid, répondu ou non.
-- Vingt messages en attente au plus (serveur éteint).
CREATE OR REPLACE FUNCTION public.carnet_tony_dire(p_cle text, p_uid text, p_genre text, p_texte text, p_seance text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i bigint;
begin
  perform private.verifier(p_cle);
  if p_genre = 'dire' and btrim(coalesce(p_texte, '')) = '' then
    raise exception 'message vide' using errcode = '22023';
  end if;
  select m.id into i from public.tony_messages m where m.uid = p_uid;
  if i is not null then return i; end if;
  if (select count(*) from public.tony_messages m where m.fait is null) >= 20 then
    raise exception 'trop de messages en attente' using errcode = '54000';
  end if;
  insert into public.tony_messages (uid, genre, texte, seance) values (p_uid, p_genre, coalesce(p_texte, ''), p_seance)
  on conflict (uid) do nothing returning id into i;
  if i is null then select m.id into i from public.tony_messages m where m.uid = p_uid; end if;
  insert into public.tony_fil as f (id, vu) values (1, now()) on conflict (id) do update set vu = now();
  return i;
end $function$;

-- Le téléphone lit (clé du carnet) : `doc` est null si le fil n'a pas bougé depuis p_maj ; `attente` : ses messages sans
-- réponse, dans l'ordre.
CREATE OR REPLACE FUNCTION public.carnet_tony_lire(p_cle text, p_maj timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f public.tony_fil;
begin
  perform private.verifier(p_cle);
  insert into public.tony_fil as t (id, vu) values (1, now()) on conflict (id) do update set vu = now()
  returning * into f;
  return jsonb_build_object('maj', f.maj,
    'doc', case when f.maj is distinct from p_maj then f.doc end,
    'attente', coalesce((select jsonb_agg(jsonb_build_object('uid', m.uid, 'genre', m.genre, 'texte', m.texte,
                                                             'depose', m.depose, 'pris', m.pris) order by m.id)
                         from public.tony_messages m where m.fait is null), '[]'::jsonb));
end $function$;

-- Le serveur prend le plus ancien message (clé du carnet) : il reste en base jusqu'à carnet_tony_publier. `actif` : le
-- téléphone a lu depuis moins d'une minute, le serveur repasse alors plus souvent.
CREATE OR REPLACE FUNCTION public.carnet_tony_prendre(p_cle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m public.tony_messages;
begin
  perform private.verifier(p_cle);
  update public.tony_messages t set pris = coalesce(t.pris, now())
  where t.id = (select min(x.id) from public.tony_messages x where x.fait is null) returning * into m;
  return jsonb_build_object(
    'message', case when m.id is not null then jsonb_build_object('id', m.id, 'genre', m.genre, 'texte', m.texte,
                                                                  'seance', m.seance, 'depose', m.depose) end,
    'actif', coalesce((select f.vu > now() - interval '1 minute' from public.tony_fil f where f.id = 1), false));
end $function$;

-- Le serveur publie le fil du jour et retire le message traité (p_fait, null : aucun), dans la même transaction : le
-- téléphone ne voit jamais la réponse à côté de son message encore en attente, ni l'un sans l'autre.
CREATE OR REPLACE FUNCTION public.carnet_tony_publier(p_cle text, p_doc jsonb, p_fait bigint)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t timestamptz;
begin
  perform private.verifier(p_cle);
  insert into public.tony_fil as f (id, doc, maj) values (1, p_doc, clock_timestamp())
  on conflict (id) do update set doc = excluded.doc, maj = excluded.maj
  returning f.maj into t;
  update public.tony_messages m set fait = now(), texte = '', seance = null where m.id = p_fait;
  delete from public.tony_messages m where m.fait < now() - interval '2 days';
  return t;
end $function$;

-- Mêmes droits que les autres fonctions carnet_* : anon (clé publiable) et service_role, pas authenticated ni public.
revoke execute on function public.carnet_tony_dire(text, text, text, text, text),
  public.carnet_tony_lire(text, timestamptz), public.carnet_tony_prendre(text),
  public.carnet_tony_publier(text, jsonb, bigint) from authenticated, public;
