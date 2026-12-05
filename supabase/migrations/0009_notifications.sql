-- Les notifications sur l'écran verrouillé.
--  * un abonnement par appareil, rattaché à une personne ;
--  * une file d'envoi : chaque notification n'est envoyée qu'une fois, par la fonction « push » ;
--  * ce qui la remplit : les rappels du carnet à l'heure prévue, les changements de statut d'un lead,
--    une commission payée (pour l'apporteur), un nouveau lead (pour la société et le client de la mission).
-- Rien n'entre dans la file pour une personne sans appareil abonné.

create table if not exists app.abonnements_push (
  endpoint text primary key check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  user_id uuid not null references app.profils (user_id) on delete cascade,
  p256dh text not null check (length(p256dh) between 40 and 200),
  auth text not null check (length(auth) between 10 and 100),
  appareil text not null default '' check (length(appareil) <= 200),
  cree_le timestamptz not null default now(),
  vu_le timestamptz not null default now()
);
create index if not exists abonnements_push_user on app.abonnements_push (user_id);
alter table app.abonnements_push enable row level security;
revoke all on app.abonnements_push from public;

create table if not exists app.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references app.profils (user_id) on delete cascade,
  cle text unique,
  titre text not null check (length(titre) <= 200),
  corps text not null default '' check (length(corps) <= 500),
  lien text not null default '#/' check (lien ~ '^#/[A-Za-z0-9/_-]*$'),
  envoyer_apres timestamptz not null default now(),
  cree_le timestamptz not null default now(),
  pris_le timestamptz,
  envoye_le timestamptz,
  essais int not null default 0
);
create index if not exists notifications_a_envoyer on app.notifications (envoyer_apres) where envoye_le is null;
alter table app.notifications enable row level security;
revoke all on app.notifications from public;

-- Un montant lisible : 150 €, 1 250,50 €.
create or replace function app.euros(n numeric)
returns text language sql immutable set search_path = '' as $$
  select case when n = trunc(n)
    then regexp_replace(trunc(n)::text, '(\d)(?=(\d{3})+$)', '\1' || chr(160), 'g')
    else regexp_replace(replace(to_char(n, 'FM999999990.00'), '.', ','), '(\d)(?=(\d{3})+,)', '\1' || chr(160), 'g')
  end || chr(160) || '€'
$$;

-- Une heure lisible, à Paris : 9 h, 15 h 30.
create or replace function app.heure_fr(t timestamptz)
returns text language sql stable set search_path = '' as $$
  select case when extract(minute from t at time zone 'Europe/Paris') = 0
    then to_char(t at time zone 'Europe/Paris', 'FMHH24') || chr(160) || 'h'
    else to_char(t at time zone 'Europe/Paris', 'FMHH24') || chr(160) || 'h' || chr(160) || to_char(t at time zone 'Europe/Paris', 'MI')
  end
$$;

create or replace function app.a_un_appareil(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.abonnements_push a where a.user_id = p_user)
$$;

-- ---------------------------------------------------------------------------------------------
-- Abonnement d'un appareil, par la personne connectée.
-- ---------------------------------------------------------------------------------------------
create or replace function public.ap_push_abonner(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  e text;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  e := btrim(coalesce(p ->> 'endpoint', ''));
  if e !~ '^https://[^/\s]+/\S+$' or length(e) > 1000
     or coalesce(p ->> 'p256dh', '') !~ '^[A-Za-z0-9_-]{80,100}={0,2}$'
     or coalesce(p ->> 'auth', '') !~ '^[A-Za-z0-9_-]{20,30}={0,2}$' then
    raise exception 'Abonnement aux notifications invalide.' using errcode = '22023';
  end if;
  insert into app.abonnements_push (endpoint, user_id, p256dh, auth, appareil)
  values (e, v.user_id, p ->> 'p256dh', p ->> 'auth', left(coalesce(p ->> 'appareil', ''), 200))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    appareil = excluded.appareil, vu_le = now();
  -- Dix appareils au plus par personne : les plus anciens laissent leur place.
  delete from app.abonnements_push a where a.user_id = v.user_id and a.endpoint in (
    select x.endpoint from app.abonnements_push x where x.user_id = v.user_id order by x.vu_le desc offset 10);
  return jsonb_build_object('appareils', (select count(*) from app.abonnements_push a where a.user_id = v.user_id));
end $$;

create or replace function public.ap_push_desabonner(p_endpoint text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  delete from app.abonnements_push a where a.endpoint = btrim(coalesce(p_endpoint, '')) and a.user_id = v.user_id;
  return jsonb_build_object('appareils', (select count(*) from app.abonnements_push a where a.user_id = v.user_id));
end $$;

-- ---------------------------------------------------------------------------------------------
-- Ce que la fonction « push » lit et écrit, avec la clé secrète du projet.
-- ---------------------------------------------------------------------------------------------
-- Un lot de notifications dues. Prises pour deux minutes : deux envois simultanés ne se marchent pas dessus.
create or replace function public.ap_srv_push_lot(p_limite int default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
begin
  with lot as (
    select n.id from app.notifications n
    where n.envoye_le is null and n.envoyer_apres <= now() + interval '20 seconds' and n.essais < 5
      and (n.pris_le is null or n.pris_le < now() - interval '2 minutes')
    order by n.envoyer_apres
    limit greatest(1, least(coalesce(p_limite, 100), 500))
    for update skip locked
  ), pris as (
    update app.notifications n set pris_le = now(), essais = n.essais + 1
    from lot where n.id = lot.id
    returning n.id, n.user_id, n.cle, n.titre, n.corps, n.lien, n.envoyer_apres
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'cle', p.cle, 'titre', p.titre, 'corps', p.corps, 'lien', p.lien,
      'urgent', p.cle like 'rappel:%',
      'abonnements', coalesce((select jsonb_agg(jsonb_build_object('endpoint', a.endpoint, 'p256dh', a.p256dh, 'auth', a.auth))
        from app.abonnements_push a where a.user_id = p.user_id), '[]'::jsonb)
    ) order by p.envoyer_apres), '[]'::jsonb)
  into r from pris p;
  return r;
end $$;

create or replace function public.ap_srv_push_fait(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  n_envoyes int;
  n_morts int;
begin
  update app.notifications set envoye_le = now()
  where id in (select (x #>> '{}')::bigint from jsonb_array_elements(coalesce(p -> 'envoyes', '[]'::jsonb)) x);
  get diagnostics n_envoyes = row_count;
  delete from app.abonnements_push
  where endpoint in (select x #>> '{}' from jsonb_array_elements(coalesce(p -> 'morts', '[]'::jsonb)) x);
  get diagnostics n_morts = row_count;
  return jsonb_build_object('envoyes', n_envoyes, 'morts', n_morts);
end $$;

create or replace function public.ap_srv_push_abonnements(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', a.endpoint, 'p256dh', a.p256dh, 'auth', a.auth) order by a.vu_le desc), '[]'::jsonb)
  from app.abonnements_push a join app.profils p on p.user_id = a.user_id
  where a.user_id = p_user and p.statut = 'actif'
$$;

-- ---------------------------------------------------------------------------------------------
-- Ce qui remplit la file.
-- ---------------------------------------------------------------------------------------------
-- Les rappels du carnet, à l'heure dite. Appelée chaque minute par la planification ; renvoie le nombre
-- de notifications à envoyer maintenant, pour n'appeler la fonction « push » que s'il y en a.
create or replace function app.push_preparer()
returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  insert into app.notifications (user_id, cle, titre, corps, lien, envoyer_apres)
  select c.apporteur,
    'rappel:' || c.id || ':' || floor(extract(epoch from c.rappel_le))::bigint,
    left('Rappel : ' || coalesce(nullif(btrim(c.societe), ''), nullif(btrim(c.contact), ''), 'une fiche du carnet'), 200),
    left(coalesce(nullif(concat_ws(', ', nullif(btrim(c.contact), ''), nullif(btrim(c.fonction), '')), '') || '. ', '')
      || 'Prévu à ' || app.heure_fr(c.rappel_le) || '.', 500),
    '#/appel/' || c.id,
    c.rappel_le
  from app.carnet c join app.profils p on p.user_id = c.apporteur
  where c.etape = 'a_rappeler' and c.rappel_le is not null
    and c.rappel_le <= now() + interval '45 seconds' and c.rappel_le > now() - interval '20 minutes'
    and p.statut = 'actif' and app.a_un_appareil(c.apporteur)
  on conflict (cle) do nothing;
  -- Ce qui a plus d'un mois ne sert plus à rien.
  delete from app.notifications where cree_le < now() - interval '30 days';
  select count(*) into n from app.notifications
  where envoye_le is null and envoyer_apres <= now() + interval '20 seconds' and essais < 5
    and (pris_le is null or pris_le < now() - interval '2 minutes');
  return n;
end $$;

-- Un statut posé par le client ou la société : l'apporteur le sait tout de suite.
create or replace function app.notifier_evenement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  d app.depots;
  t text;
begin
  if new.par_role not in ('client', 'admin') then return new; end if;
  -- Un motif retouché, un lead réenregistré sans changer de statut : pas de nouvelle notification.
  if new.statut is not distinct from (select e.statut from app.evenements e where e.depot_id = new.depot_id and e.id < new.id order by e.id desc limit 1) then
    return new;
  end if;
  select * into d from app.depots where id = new.depot_id;
  if not found or not app.a_un_appareil(d.apporteur) then return new; end if;
  t := case new.statut
    when 'recevable' then 'Lead n° ' || d.numero || ' validé'
    when 'rdv_tenu' then 'Rendez-vous tenu, lead n° ' || d.numero
    when 'signe' then 'Lead n° ' || d.numero || ' signé'
    when 'deja_connu' then 'Lead n° ' || d.numero || ' déjà connu du client'
    when 'hors_cible' then 'Lead n° ' || d.numero || ' hors cible'
    when 'doublon' then 'Lead n° ' || d.numero || ' en doublon'
    when 'perdu' then 'Lead n° ' || d.numero || ' perdu'
    when 'annule' then 'Lead n° ' || d.numero || ' annulé'
    else null end;
  if t is null then return new; end if;
  insert into app.notifications (user_id, cle, titre, corps, lien)
  values (d.apporteur, 'statut:' || new.id, t,
    left(d.societe || case when btrim(new.motif) <> '' then '. ' || btrim(new.motif) else '.' end, 500),
    '#/lead/' || d.id)
  on conflict (cle) do nothing;
  return new;
end $$;
drop trigger if exists notifier_evenement on app.evenements;
create trigger notifier_evenement after insert on app.evenements for each row execute function app.notifier_evenement();

-- Une commission payée.
create or replace function app.notifier_commission()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.commission_statut = 'payee' and old.commission_statut is distinct from 'payee' and app.a_un_appareil(new.apporteur) then
    insert into app.notifications (user_id, cle, titre, corps, lien)
    values (new.apporteur, 'paye:' || new.id,
      'Commission payée' || case when new.commission > 0 then ' : ' || app.euros(new.commission) else '' end,
      left('Lead n° ' || new.numero || ', ' || new.societe || '.', 500), '#/lead/' || new.id)
    on conflict (cle) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists notifier_commission on app.depots;
create trigger notifier_commission after update of commission_statut on app.depots for each row execute function app.notifier_commission();

-- Un nouveau lead : la société, et les personnes du client de la mission. Un doublon ne dérange personne.
create or replace function app.notifier_nouveau_lead()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid;
begin
  if new.statut <> 'recu' then return new; end if;
  select m.client_id into v_client from app.missions m where m.id = new.mission_id;
  insert into app.notifications (user_id, cle, titre, corps, lien)
  select p.user_id, 'lead:' || new.id || ':' || p.user_id,
    'Nouveau lead n° ' || new.numero,
    left(new.societe || '. Rappel souhaité : ' || coalesce(nullif(btrim(new.creneaux), ''), 'dès que possible') || '.', 500),
    case when p.role = 'admin' then '#/a/lead/' else '#/c/lead/' end || new.id
  from app.profils p
  where p.statut = 'actif' and app.a_un_appareil(p.user_id)
    and (p.role = 'admin' or (p.role = 'client' and p.client_id = v_client))
  on conflict (cle) do nothing;
  return new;
end $$;
drop trigger if exists notifier_nouveau_lead on app.depots;
create trigger notifier_nouveau_lead after insert on app.depots for each row execute function app.notifier_nouveau_lead();

-- Droits : la personne connectée pour ses abonnements, la clé secrète pour le reste.
revoke all on function app.euros(numeric) from public;
revoke all on function app.heure_fr(timestamptz) from public;
revoke all on function app.a_un_appareil(uuid) from public;
revoke all on function app.push_preparer() from public;
revoke all on function app.notifier_evenement() from public;
revoke all on function app.notifier_commission() from public;
revoke all on function app.notifier_nouveau_lead() from public;
revoke all on function public.ap_push_abonner(jsonb) from public, anon;
grant execute on function public.ap_push_abonner(jsonb) to authenticated;
revoke all on function public.ap_push_desabonner(text) from public, anon;
grant execute on function public.ap_push_desabonner(text) to authenticated;
revoke all on function public.ap_srv_push_lot(int) from public, anon, authenticated;
grant execute on function public.ap_srv_push_lot(int) to service_role;
revoke all on function public.ap_srv_push_fait(jsonb) from public, anon, authenticated;
grant execute on function public.ap_srv_push_fait(jsonb) to service_role;
revoke all on function public.ap_srv_push_abonnements(uuid) from public, anon, authenticated;
grant execute on function public.ap_srv_push_abonnements(uuid) to service_role;
