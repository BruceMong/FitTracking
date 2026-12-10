-- Migration « Tony » : la discussion avec Coach Tony dans le carnet. Le téléphone dépose ses messages ; le service
-- `tony-telephone` du serveur maison (dépôt arch-config) les prend un par un, fait répondre Tony, puis publie le fil du
-- jour, que le téléphone relit. La base ne sert que de relais : le fil fait foi sur le serveur (coach-tony --discussion).
-- Écrite le 2026-12-10. Appliquée en production le 2026-12-10.
--
-- Quatre fonctions, toutes sous la clé du carnet (la clé de la montre n'ouvre rien ici) :
--   carnet_tony_dire(p_cle, p_uid, p_genre, p_texte, p_seance) : le téléphone dépose un message (« dire ») ou demande une
--     discussion neuve (« nouvelle ») ; le même p_uid renvoyé (réseau coupé) n'est jamais déposé deux fois ;
--   carnet_tony_lire(p_cle, p_maj)    : le fil (seulement s'il a changé depuis p_maj) et les messages en attente ;
--   carnet_tony_prendre(p_cle)        : le serveur prend le plus ancien message, et sait si la page est ouverte ;
--   carnet_tony_publier(p_cle, p_doc, p_fait) : le serveur remplace le fil et retire le message traité, d'un coup.
-- Rejouable : create ... if not exists, create or replace ; aucune autre table ni fonction n'est touchée.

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
