-- La session d'appels suit l'apporteur d'un appareil à l'autre : la session en cours, et les trente derniers bilans.
-- L'appareil garde sa copie et l'envoie ; à l'ouverture, il reprend la plus récente des deux.

create table if not exists app.sessions_appels (
  apporteur uuid not null references app.profils (user_id) on delete cascade,
  debut timestamptz not null,
  ouverte boolean not null default true,
  donnees jsonb not null check (jsonb_typeof(donnees) = 'object'),
  maj_le timestamptz not null default now(),
  primary key (apporteur, debut)
);
alter table app.sessions_appels enable row level security;
revoke all on app.sessions_appels from public;

create or replace function public.ap_sessions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  return jsonb_build_object(
    'active', (select s.donnees from app.sessions_appels s where s.apporteur = v.user_id and s.ouverte order by s.maj_le desc limit 1),
    'historique', coalesce((select jsonb_agg(x.donnees order by x.debut desc) from (
      select s.donnees, s.debut from app.sessions_appels s where s.apporteur = v.user_id and not s.ouverte order by s.debut desc limit 30) x), '[]'::jsonb));
end $$;

-- La session en cours ; session = null pour l'abandonner sans bilan (aucun appel passé).
create or replace function public.ap_session_poser(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  s jsonb;
  d timestamptz;
begin
  v := app.exiger(array['apporteur']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  s := p -> 'session';
  begin
    d := nullif(coalesce(s ->> 'debut', p ->> 'debut'), '')::timestamptz;
  exception when others then
    d := null;
  end;
  if d is null then
    raise exception 'Session invalide.' using errcode = '22023';
  end if;
  if s is null or jsonb_typeof(s) = 'null' then
    delete from app.sessions_appels where apporteur = v.user_id and debut = d and ouverte;
    return jsonb_build_object('ok', true);
  end if;
  if jsonb_typeof(s) <> 'object' or length(s::text) > 300000 then
    raise exception 'Session invalide.' using errcode = '22023';
  end if;
  -- Une seule session ouverte : celle laissée sur un autre appareil cède la place.
  delete from app.sessions_appels where apporteur = v.user_id and ouverte and debut <> d;
  insert into app.sessions_appels (apporteur, debut, ouverte, donnees) values (v.user_id, d, true, s)
  on conflict (apporteur, debut) do update set donnees = excluded.donnees, maj_le = now()
    where app.sessions_appels.ouverte;
  return jsonb_build_object('ok', true);
end $$;

-- Le bilan d'une session scellée. Trente au plus.
create or replace function public.ap_session_sceller(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  e jsonb;
  d timestamptz;
begin
  v := app.exiger(array['apporteur']);
  e := p -> 'entree';
  if jsonb_typeof(e) is distinct from 'object' or length(e::text) > 300000 then
    raise exception 'Bilan invalide.' using errcode = '22023';
  end if;
  begin
    d := nullif(e ->> 'debut', '')::timestamptz;
  exception when others then
    d := null;
  end;
  if d is null then
    raise exception 'Bilan invalide.' using errcode = '22023';
  end if;
  insert into app.sessions_appels (apporteur, debut, ouverte, donnees) values (v.user_id, d, false, e)
  on conflict (apporteur, debut) do update set ouverte = false, donnees = excluded.donnees, maj_le = now();
  delete from app.sessions_appels s where s.apporteur = v.user_id and not s.ouverte and s.debut < (
    select x.debut from app.sessions_appels x where x.apporteur = v.user_id and not x.ouverte order by x.debut desc offset 29 limit 1);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ap_sessions() from public, anon;
grant execute on function public.ap_sessions() to authenticated;
revoke all on function public.ap_session_poser(jsonb) from public, anon;
grant execute on function public.ap_session_poser(jsonb) to authenticated;
revoke all on function public.ap_session_sceller(jsonb) from public, anon;
grant execute on function public.ap_session_sceller(jsonb) to authenticated;
