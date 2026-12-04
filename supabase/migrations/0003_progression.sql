-- Progression de l'apporteur : un journal d'activité, un compteur par jour.
-- Les compteurs sont posés par la base elle-même (déclencheurs), jamais par le navigateur :
-- la série et les points sont donc les mêmes sur téléphone et sur ordinateur.
-- Le jour est celui de Paris. Rien n'est supprimé quand l'apporteur vide son carnet.

create table if not exists app.activite (
  apporteur uuid not null references app.profils(user_id) on delete cascade,
  jour date not null,
  appels int not null default 0 check (appels >= 0),
  ajouts int not null default 0 check (ajouts >= 0),
  leads int not null default 0 check (leads >= 0),
  primary key (apporteur, jour)
);
alter table app.activite enable row level security;
revoke all on app.activite from public, anon, authenticated;

create or replace function app.noter_activite(p_apporteur uuid, p_appels int, p_ajouts int, p_leads int)
returns void language sql security definer set search_path = '' as $$
  insert into app.activite (apporteur, jour, appels, ajouts, leads)
  values (p_apporteur, (now() at time zone 'Europe/Paris')::date, p_appels, p_ajouts, p_leads)
  on conflict (apporteur, jour) do update set
    appels = app.activite.appels + excluded.appels,
    ajouts = app.activite.ajouts + excluded.ajouts,
    leads = app.activite.leads + excluded.leads;
$$;

-- Une fiche créée compte pour un ajout. Une écriture qui augmente les tentatives compte pour un appel,
-- un seul, quel que soit le nombre envoyé : on ne gonfle pas son compteur en tapant un grand chiffre.
create or replace function app.suivre_carnet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.noter_activite(new.apporteur, case when new.tentatives > 0 then 1 else 0 end, 1, 0);
  elsif new.tentatives > old.tentatives then
    perform app.noter_activite(new.apporteur, 1, 0, 0);
  end if;
  return null;
end $$;

create or replace trigger suivre_carnet after insert or update of tentatives on app.carnet
  for each row execute function app.suivre_carnet();

-- Un lead compte le jour de son dépôt, sauf s'il est classé doublon dès l'arrivée.
create or replace function app.suivre_depots()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.statut = 'recu' then
    perform app.noter_activite(new.apporteur, 0, 0, 1);
  end if;
  return null;
end $$;

create or replace trigger suivre_depots after insert on app.depots
  for each row execute function app.suivre_depots();

-- L'apporteur lit son propre journal, et seulement le sien.
create or replace function public.ap_progression()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  return jsonb_build_object(
    'aujourdhui', (now() at time zone 'Europe/Paris')::date,
    'jours', coalesce((
      select jsonb_agg(jsonb_build_object('jour', a.jour, 'appels', a.appels, 'ajouts', a.ajouts, 'leads', a.leads) order by a.jour)
      from app.activite a where a.apporteur = v.user_id
    ), '[]'::jsonb)
  );
end $$;

revoke all on function app.noter_activite(uuid, int, int, int) from public;
revoke all on function app.suivre_carnet() from public;
revoke all on function app.suivre_depots() from public;
revoke all on function public.ap_progression() from public, anon;
grant execute on function public.ap_progression() to authenticated;
