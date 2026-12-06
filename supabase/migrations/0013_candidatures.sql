-- Les candidatures d'apporteurs, déposées depuis la vitrine, sans compte.
--  * la vitrine n'écrit que par ap_candidater : chaque champ est vérifié, les robots qui remplissent le champ piège
--    sont ignorés sans le savoir, et les dépôts sont limités (trois par adresse et par jour, soixante par heure en tout) ;
--  * seule la société, avec tous les droits, les lit et les traite : contactée, invitée, refusée ;
--  * une candidature devient « invitée » d'elle-même quand un accès est créé à son adresse ;
--  * effacer une candidature retire tout ce qui désigne la personne (nom, adresse, téléphone, message).
-- Aucune ligne n'est supprimée : la migration se rejoue sans risque.

create table if not exists app.candidatures (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(nom) between 2 and 120),
  email text not null check (length(email) <= 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telephone text not null default '' check (length(telephone) <= 40),
  ville text not null default '' check (length(ville) <= 120),
  experience text not null default '' check (experience in ('', 'debut', 'prospection', 'commercial')),
  disponibilite text not null default '' check (disponibilite in ('', 'quelques_heures', 'mi_temps', 'plein_temps')),
  message text not null default '' check (length(message) <= 1500),
  statut text not null default 'nouvelle' check (statut in ('nouvelle', 'contactee', 'invitee', 'refusee', 'effacee')),
  cree_le timestamptz not null default now(),
  traite_le timestamptz,
  traite_par uuid references app.profils (user_id) on delete set null
);
create index if not exists candidatures_recentes on app.candidatures (cree_le desc);
create index if not exists candidatures_par_email on app.candidatures (lower(email), cree_le desc);
alter table app.candidatures enable row level security;
revoke all on app.candidatures from public;

-- Ce que la société voit d'une candidature.
create or replace function app.candidature_json(c app.candidatures)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'nom', c.nom, 'email', c.email, 'telephone', c.telephone, 'ville', c.ville,
    'experience', c.experience, 'disponibilite', c.disponibilite, 'message', c.message, 'statut', c.statut,
    'cree_le', c.cree_le, 'traite_le', c.traite_le)
$$;

-- Le dépôt, depuis la vitrine.
create or replace function public.ap_candidater(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_nom text;
  v_email text;
  v_tel text;
  v_ville text;
  v_id uuid;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  -- Le champ piège : invisible pour une personne, rempli par les robots. On répond comme si de rien n'était.
  if app.txt(p, 'site', 200) <> '' then
    return jsonb_build_object('ok', true);
  end if;
  v_nom := app.txt(p, 'nom', 120);
  v_email := lower(app.txt(p, 'email', 200));
  v_tel := app.txt(p, 'telephone', 40);
  v_ville := app.txt(p, 'ville', 120);
  if length(v_nom) < 2 then
    raise exception 'Indiquez votre prénom et votre nom.' using errcode = '22023';
  end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse mail invalide.' using errcode = '22023';
  end if;
  if v_tel <> '' and (v_tel !~ '^[0-9+ ().-]+$' or length(app.chiffres(v_tel)) < 9) then
    raise exception 'Numéro de téléphone invalide.' using errcode = '22023';
  end if;
  if coalesce(p ->> 'accord', '') <> 'oui' then
    raise exception 'Cochez la case qui autorise la société à vous recontacter.' using errcode = '22023';
  end if;
  if (select count(*) from app.candidatures c where lower(c.email) = v_email and c.cree_le > now() - interval '1 day') >= 3
    or (select count(*) from app.candidatures c where c.cree_le > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de candidatures en peu de temps. Réessayez demain.' using errcode = '54000';
  end if;
  insert into app.candidatures (nom, email, telephone, ville, experience, disponibilite, message)
  values (v_nom, v_email, v_tel, v_ville,
    case when p ->> 'experience' in ('debut', 'prospection', 'commercial') then p ->> 'experience' else '' end,
    case when p ->> 'disponibilite' in ('quelques_heures', 'mi_temps', 'plein_temps') then p ->> 'disponibilite' else '' end,
    app.txt(p, 'message', 1500))
  returning id into v_id;
  -- La société est prévenue sur ses appareils : les personnes qui ont tous les droits.
  insert into app.notifications (user_id, cle, titre, corps, lien)
  select pr.user_id, 'candidature:' || v_id || ':' || pr.user_id, 'Nouvelle candidature d''apporteur',
    left(v_nom || case when v_ville <> '' then ', ' || v_ville else '' end || '.', 500), '#/a/acces'
  from app.profils pr
  where pr.role = 'admin' and pr.statut = 'actif' and pr.droit = 'complet' and app.a_un_appareil(pr.user_id)
  on conflict (cle) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- La liste, pour la société.
create or replace function public.ap_admin_candidatures()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.exiger_droit(array['complet']);
  return coalesce((
    select jsonb_agg(app.candidature_json(c) order by c.cree_le desc)
    from (select * from app.candidatures where statut <> 'effacee' order by cree_le desc limit 300) c
  ), '[]'::jsonb);
end $$;

-- Contactée, refusée, ou remise en « nouvelle ». « Invitée » se pose seule, à la création de l'accès.
create or replace function public.ap_admin_candidature_statut(p_id uuid, p_statut text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  c app.candidatures;
begin
  v := app.exiger_droit(array['complet']);
  if p_statut not in ('nouvelle', 'contactee', 'refusee') then
    raise exception 'Statut inconnu.' using errcode = '22023';
  end if;
  update app.candidatures set statut = p_statut, traite_le = now(), traite_par = v.user_id
  where id = p_id and statut <> 'effacee'
  returning * into c;
  if not found then
    raise exception 'Candidature introuvable.' using errcode = 'P0002';
  end if;
  return app.candidature_json(c);
end $$;

-- Effacer : il ne reste qu'une ligne sans personne, datée.
create or replace function public.ap_admin_candidature_effacer(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger_droit(array['complet']);
  update app.candidatures
  set nom = 'Candidature effacée', email = 'effacee@candidature.invalid', telephone = '', ville = '', message = '',
      experience = '', disponibilite = '', statut = 'effacee', traite_le = now(), traite_par = v.user_id
  where id = p_id and statut <> 'effacee';
  if not found then
    raise exception 'Candidature introuvable.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Un accès créé à l'adresse d'une candidature la marque « invitée ».
create or replace function app.candidature_invitee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'apporteur' then
    update app.candidatures set statut = 'invitee', traite_le = now()
    where lower(email) = lower(new.email) and statut in ('nouvelle', 'contactee');
  end if;
  return new;
end $$;
create or replace trigger candidature_invitee after insert on app.profils for each row execute function app.candidature_invitee();

revoke all on function app.candidature_json(app.candidatures) from public;
revoke all on function app.candidature_invitee() from public;
revoke all on function public.ap_candidater(jsonb) from public;
-- Supabase donne d'office l'exécution des fonctions publiques au rôle anon : on la lui retire, sauf pour le dépôt.
revoke all on function public.ap_admin_candidatures() from public, anon;
revoke all on function public.ap_admin_candidature_statut(uuid, text) from public, anon;
revoke all on function public.ap_admin_candidature_effacer(uuid) from public, anon;
grant execute on function public.ap_candidater(jsonb) to anon, authenticated, service_role;
grant execute on function public.ap_admin_candidatures() to authenticated, service_role;
grant execute on function public.ap_admin_candidature_statut(uuid, text) to authenticated, service_role;
grant execute on function public.ap_admin_candidature_effacer(uuid) to authenticated, service_role;
