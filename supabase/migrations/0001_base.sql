-- Plateforme d'apport d'affaires : la base.
--
-- Principes
--  * Les tables vivent dans le schéma privé app, que l'API ne publie pas.
--    Tout passe par des fonctions ap_* qui vérifient qui appelle et ce qu'il a le droit de voir.
--  * Trois rôles : admin (la société), apporteur, client (une entreprise qui reçoit les leads).
--  * Le carnet de l'apporteur est à lui seul : aucune fonction ne le montre à la société ni aux clients.
--  * Chaque lead transmis est horodaté. L'antériorité se règle par mission, sur le SIREN ou le téléphone.
--  * Le client ne voit jamais l'identité de l'apporteur, ni les montants.

create schema if not exists app;
revoke all on schema app from public;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table app.reglages (
  cle text primary key,
  valeur jsonb not null,
  maj_le timestamptz not null default now()
);

create table app.clients (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(btrim(nom)) between 1 and 160),
  secteur text not null default '',
  contact_nom text not null default '',
  contact_email text not null default '',
  contact_tel text not null default '',
  note_interne text not null default '',
  actif boolean not null default true,
  cree_le timestamptz not null default now()
);

create table app.profils (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'apporteur', 'client')),
  email text not null,
  nom text not null default '',
  telephone text not null default '',
  societe text not null default '',
  siret text not null default '',
  ville text not null default '',
  client_id uuid references app.clients(id) on delete restrict,
  statut text not null default 'actif' check (statut in ('actif', 'suspendu')),
  doit_changer_mdp boolean not null default true,
  charte_le timestamptz,
  cree_le timestamptz not null default now(),
  constraint client_rattache check (role <> 'client' or client_id is not null)
);

create table app.missions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references app.clients(id) on delete restrict,
  titre text not null check (length(btrim(titre)) between 1 and 160),
  resume text not null default '',
  secteur text not null default '',
  zone text not null default '',
  cible text not null default '',
  recevable text not null default '',
  interdits text not null default '',
  presentation text not null default '',
  remuneration text not null default '',
  anteriorite_mois int not null default 12 check (anteriorite_mois between 0 and 60),
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  trame jsonb not null default '[]'::jsonb check (jsonb_typeof(trame) = 'array'),
  objections jsonb not null default '[]'::jsonb check (jsonb_typeof(objections) = 'array'),
  actif boolean not null default true,
  ordre int not null default 0,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
create index missions_client on app.missions (client_id);

create table app.carnet (
  id uuid primary key default gen_random_uuid(),
  apporteur uuid not null references app.profils(user_id) on delete cascade,
  mission_id uuid references app.missions(id) on delete set null,
  societe text not null default '',
  siren text not null default '',
  contact text not null default '',
  fonction text not null default '',
  telephone text not null default '',
  email text not null default '',
  ville text not null default '',
  code_postal text not null default '',
  activite text not null default '',
  etape text not null default 'a_appeler'
    check (etape in ('a_appeler', 'a_rappeler', 'interesse', 'transmis', 'pas_interesse', 'ne_plus_appeler')),
  rappel_le timestamptz,
  tentatives int not null default 0 check (tentatives between 0 and 999),
  dernier_appel timestamptz,
  reponses jsonb not null default '{}'::jsonb check (jsonb_typeof(reponses) = 'object'),
  notes text not null default '',
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
create index carnet_apporteur on app.carnet (apporteur);

-- ---------------------------------------------------------------------------
-- Petits outils (privés)
-- ---------------------------------------------------------------------------

create or replace function app.txt(p jsonb, k text, maxlen int default 500)
returns text language sql immutable set search_path = '' as $$
  select left(btrim(coalesce(p ->> k, '')), maxlen)
$$;

create or replace function app.chiffres(t text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(coalesce(t, ''), '\D', '', 'g')
$$;

-- Les 9 derniers chiffres suffisent à comparer 06 12 34 56 78 et +33 6 12 34 56 78.
create or replace function app.tel_cle(t text)
returns text language sql immutable set search_path = '' as $$
  select case when length(app.chiffres(t)) >= 9 then right(app.chiffres(t), 9) else '' end
$$;

-- SIREN à 9 chiffres, ou les 9 premiers d'un SIRET à 14 chiffres.
create or replace function app.siren(t text)
returns text language sql immutable set search_path = '' as $$
  select case length(app.chiffres(t))
    when 9 then app.chiffres(t)
    when 14 then left(app.chiffres(t), 9)
    else '' end
$$;

create table app.depots (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  mission_id uuid not null references app.missions(id) on delete restrict,
  apporteur uuid not null references app.profils(user_id) on delete restrict,
  carnet_id uuid,
  depose_le timestamptz not null default now(),
  type text not null check (type in ('rdv', 'rappel')),
  rdv_le timestamptz,
  rdv_mode text check (rdv_mode in ('telephone', 'visio', 'sur_place')),
  creneaux text not null default '',
  societe text not null,
  siren text not null default '',
  contact text not null,
  fonction text not null default '',
  telephone text not null,
  tel_cle text generated always as (app.tel_cle(telephone)) stored,
  email text not null default '',
  adresse text not null default '',
  code_postal text not null default '',
  ville text not null default '',
  activite text not null default '',
  besoin text not null default '',
  reponses jsonb not null default '[]'::jsonb check (jsonb_typeof(reponses) = 'array'),
  commentaire text not null default '',
  accord_prospect boolean not null check (accord_prospect),
  statut text not null default 'recu'
    check (statut in ('recu', 'recevable', 'doublon', 'deja_connu', 'hors_cible', 'rdv_tenu', 'signe', 'perdu', 'annule')),
  motif text not null default '',
  note_interne text not null default '',
  anteriorite_de uuid references app.depots(id) on delete set null,
  montant_client numeric(12, 2) check (montant_client is null or montant_client >= 0),
  facturation text not null default 'a_venir'
    check (facturation in ('a_venir', 'a_facturer', 'facture', 'encaisse', 'annule')),
  commission numeric(12, 2) check (commission is null or commission >= 0),
  commission_statut text not null default 'a_venir'
    check (commission_statut in ('a_venir', 'due', 'payee', 'reprise', 'annulee')),
  commission_payee_le date,
  maj_le timestamptz not null default now(),
  constraint rdv_complet check (type <> 'rdv' or (rdv_le is not null and rdv_mode is not null))
);
create index depots_apporteur on app.depots (apporteur);
create index depots_mission_siren on app.depots (mission_id, siren) where siren <> '';
create index depots_mission_tel on app.depots (mission_id, tel_cle) where tel_cle <> '';

create table app.evenements (
  id bigint generated always as identity primary key,
  depot_id uuid not null references app.depots(id) on delete cascade,
  le timestamptz not null default now(),
  statut text not null,
  motif text not null default '',
  par uuid,
  par_role text not null default 'systeme' check (par_role in ('systeme', 'admin', 'apporteur', 'client'))
);
create index evenements_depot on app.evenements (depot_id);

-- Défense en profondeur : même si une table était un jour publiée par erreur, elle resterait fermée.
alter table app.reglages enable row level security;
alter table app.clients enable row level security;
alter table app.profils enable row level security;
alter table app.missions enable row level security;
alter table app.carnet enable row level security;
alter table app.depots enable row level security;
alter table app.evenements enable row level security;
revoke all on all tables in schema app from public;

-- ---------------------------------------------------------------------------
-- Contrôle d'accès
-- ---------------------------------------------------------------------------

create or replace function app.exiger(p_roles text[])
returns app.profils language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  select * into v from app.profils where user_id = auth.uid();
  if not found or v.statut <> 'actif' or not (v.role = any (p_roles)) then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- Inscriptions fermées : un compte ne peut naître que pour une adresse invitée
-- par la fonction comptes, ou listée dans reglages.admins_amorce.
-- Même si les inscriptions publiques restaient ouvertes dans Supabase, personne d'autre n'entre.
-- ---------------------------------------------------------------------------

create table app.invitations (
  email text primary key,
  cree_le timestamptz not null default now()
);
alter table app.invitations enable row level security;
revoke all on app.invitations from public;

create or replace function app.controler_inscription()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from app.invitations i where i.email = lower(new.email))
     or exists (
       select 1 from app.reglages r, jsonb_array_elements_text(r.valeur) e
       where r.cle = 'admins_amorce' and jsonb_typeof(r.valeur) = 'array' and lower(e) = lower(new.email)
     ) then
    return new;
  end if;
  raise exception 'Inscription fermée.' using errcode = '42501';
end $$;

create trigger controler_inscription before insert on auth.users
  for each row execute function app.controler_inscription();

-- ---------------------------------------------------------------------------
-- Amorçage : la ou les adresses listées dans reglages.admins_amorce deviennent admin
-- dès que leur compte est créé dans le tableau de bord Supabase.
-- ---------------------------------------------------------------------------

create or replace function app.amorcer_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from app.reglages r, jsonb_array_elements_text(r.valeur) e
    where r.cle = 'admins_amorce' and jsonb_typeof(r.valeur) = 'array' and lower(e) = lower(new.email)
  ) and not exists (select 1 from app.profils where user_id = new.id) then
    insert into app.profils (user_id, role, email, nom, doit_changer_mdp, charte_le)
    values (new.id, 'admin', lower(new.email), coalesce(new.raw_user_meta_data ->> 'nom', ''), false, now());
  end if;
  return new;
end $$;

create trigger amorcer_admin after insert on auth.users
  for each row execute function app.amorcer_admin();

-- ---------------------------------------------------------------------------
-- Réglages par défaut
-- ---------------------------------------------------------------------------

insert into app.reglages (cle, valeur) values
  ('plateforme', jsonb_build_object('nom', '', 'email_contact', '', 'tel_contact', '')),
  ('admins_amorce', '[]'::jsonb),
  ('charte', jsonb_build_object('texte', $charte$
## Votre statut
Vous êtes indépendant. Vous choisissez vos horaires, vos méthodes, vos fichiers et le volume que vous traitez. Personne ne vous fixe d'objectif ni ne vous demande de compte rendu d'activité. Les outils de cet espace sont à votre disposition : vous vous en servez si vous le souhaitez.

## Votre rôle
Vous repérez des entreprises qui ont un besoin et vous les mettez en relation avec nos clients. Vous pouvez citer l'offre telle que la mission la décrit, sans rien y ajouter. Vous ne donnez aucun prix, vous ne négociez rien et vous ne faites signer aucun contrat : un conseiller du client s'en charge.

## Au téléphone
Vous dites qui vous êtes : votre prénom, votre activité d'apporteur d'affaires indépendant, et l'entreprise avec laquelle vous proposez la mise en relation. Vous ne vous faites jamais passer pour un salarié du client ni pour une marque.

## L'accord du prospect
Vous ne transmettez les coordonnées d'une personne que si elle est d'accord pour être recontactée. Si elle refuse, ou demande à ne plus être appelée, vous respectez sa demande.

## Vos données
Votre carnet de prospection est privé : ni la société ni ses clients n'y ont accès depuis cet espace. Seuls les leads que vous transmettez nous parviennent, horodatés à la seconde, ce qui fait foi pour l'antériorité.
$charte$));

-- ---------------------------------------------------------------------------
-- Fonctions communes
-- ---------------------------------------------------------------------------

create or replace function public.ap_moi()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.user_id, 'role', p.role, 'email', p.email, 'nom', p.nom, 'telephone', p.telephone,
    'societe', p.societe, 'siret', p.siret, 'ville', p.ville, 'statut', p.statut,
    'doit_changer_mdp', p.doit_changer_mdp, 'charte_le', p.charte_le,
    'client', (select c.nom from app.clients c where c.id = p.client_id),
    'plateforme', (select r.valeur from app.reglages r where r.cle = 'plateforme'),
    'charte', (select jsonb_build_object('texte', r.valeur ->> 'texte', 'maj_le', r.maj_le) from app.reglages r where r.cle = 'charte')
  )
  from app.profils p where p.user_id = auth.uid()
$$;

create or replace function public.ap_accepter_charte()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  update app.profils set charte_le = now() where user_id = v.user_id;
  return jsonb_build_object('charte_le', now());
end $$;

create or replace function public.ap_mdp_modifie()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  update app.profils set doit_changer_mdp = false where user_id = v.user_id;
end $$;

create or replace function public.ap_profil_maj(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  update app.profils set
    telephone = case when p ? 'telephone' then app.txt(p, 'telephone', 40) else telephone end,
    ville = case when p ? 'ville' then app.txt(p, 'ville', 120) else ville end,
    societe = case when p ? 'societe' and role = 'apporteur' then app.txt(p, 'societe', 160) else societe end,
    siret = case when p ? 'siret' and role = 'apporteur' then app.chiffres(app.txt(p, 'siret', 20)) else siret end
  where user_id = v.user_id;
  return public.ap_moi();
end $$;

-- Missions visibles : toutes les missions actives pour un apporteur, celles de son entreprise pour un client.
create or replace function public.ap_missions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'titre', m.titre, 'resume', m.resume, 'secteur', m.secteur, 'zone', m.zone,
      'cible', m.cible, 'recevable', m.recevable, 'interdits', m.interdits, 'presentation', m.presentation,
      'remuneration', m.remuneration, 'anteriorite_mois', m.anteriorite_mois,
      'questions', m.questions, 'trame', m.trame, 'objections', m.objections,
      'client', c.nom, 'actif', m.actif
    ) order by m.ordre, m.titre)
    from app.missions m join app.clients c on c.id = m.client_id
    where (v.role = 'client' and m.client_id = v.client_id)
       or (v.role in ('admin', 'apporteur') and m.actif and c.actif)
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Apporteur : carnet privé
-- ---------------------------------------------------------------------------

create or replace function public.ap_carnet()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  return coalesce((
    select jsonb_agg(to_jsonb(c) - 'apporteur' order by c.maj_le desc)
    from app.carnet c where c.apporteur = v.user_id
  ), '[]'::jsonb);
end $$;

create or replace function public.ap_carnet_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.carnet;
  v_id uuid;
  v_mission uuid;
  v_etape text;
  v_rappel timestamptz;
  v_dernier timestamptz;
  v_tentatives int;
  v_reponses jsonb;
begin
  v := app.exiger(array['apporteur']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  if app.txt(p, 'societe') = '' and app.txt(p, 'contact') = '' then
    raise exception 'Indiquez au moins une entreprise ou un contact.' using errcode = '22023';
  end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  v_mission := nullif(p ->> 'mission_id', '')::uuid;
  if v_mission is not null and not exists (select 1 from app.missions m where m.id = v_mission) then
    v_mission := null;
  end if;
  v_etape := coalesce(nullif(p ->> 'etape', ''), 'a_appeler');
  if v_etape not in ('a_appeler', 'a_rappeler', 'interesse', 'transmis', 'pas_interesse', 'ne_plus_appeler') then
    raise exception 'Étape invalide.' using errcode = '22023';
  end if;
  v_rappel := nullif(p ->> 'rappel_le', '')::timestamptz;
  v_dernier := nullif(p ->> 'dernier_appel', '')::timestamptz;
  v_tentatives := greatest(0, least(999, coalesce(nullif(p ->> 'tentatives', '')::int, 0)));
  v_reponses := case when jsonb_typeof(p -> 'reponses') = 'object' then p -> 'reponses' else '{}'::jsonb end;
  if length(v_reponses::text) > 20000 then
    raise exception 'Réponses trop longues.' using errcode = '22023';
  end if;

  if v_id is not null then
    update app.carnet c set
      mission_id = v_mission,
      societe = app.txt(p, 'societe', 200), siren = app.siren(p ->> 'siren'),
      contact = app.txt(p, 'contact', 160), fonction = app.txt(p, 'fonction', 120),
      telephone = app.txt(p, 'telephone', 40), email = app.txt(p, 'email', 200),
      ville = app.txt(p, 'ville', 120), code_postal = app.txt(p, 'code_postal', 10),
      activite = app.txt(p, 'activite', 200), etape = v_etape, rappel_le = v_rappel,
      tentatives = v_tentatives, dernier_appel = coalesce(v_dernier, c.dernier_appel),
      reponses = v_reponses, notes = app.txt(p, 'notes', 4000), maj_le = now()
    where c.id = v_id and c.apporteur = v.user_id
    returning * into r;
    if not found then
      raise exception 'Fiche introuvable.';
    end if;
  else
    insert into app.carnet (apporteur, mission_id, societe, siren, contact, fonction, telephone, email,
      ville, code_postal, activite, etape, rappel_le, tentatives, dernier_appel, reponses, notes)
    values (v.user_id, v_mission, app.txt(p, 'societe', 200), app.siren(p ->> 'siren'),
      app.txt(p, 'contact', 160), app.txt(p, 'fonction', 120), app.txt(p, 'telephone', 40),
      app.txt(p, 'email', 200), app.txt(p, 'ville', 120), app.txt(p, 'code_postal', 10),
      app.txt(p, 'activite', 200), v_etape, v_rappel, v_tentatives, v_dernier, v_reponses,
      app.txt(p, 'notes', 4000))
    returning * into r;
  end if;
  return to_jsonb(r) - 'apporteur';
end $$;

create or replace function public.ap_carnet_supprimer(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  delete from app.carnet where id = p_id and apporteur = v.user_id;
end $$;

create or replace function public.ap_carnet_vider()
returns int language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  n int;
begin
  v := app.exiger(array['apporteur']);
  delete from app.carnet where apporteur = v.user_id;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Apporteur : antériorité et transmission
-- ---------------------------------------------------------------------------

create or replace function app.anterieur(p_mission uuid, p_mois int, p_siren text, p_tel text)
returns uuid language sql stable security definer set search_path = '' as $$
  select d.id from app.depots d
  where d.mission_id = p_mission and d.statut <> 'doublon'
    and d.depose_le > now() - make_interval(months => p_mois)
    and ((p_siren <> '' and d.siren = p_siren) or (p_tel <> '' and d.tel_cle = p_tel))
  order by d.depose_le
  limit 1
$$;

create or replace function public.ap_anteriorite(p_mission uuid, p_siren text default '', p_telephone text default '')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
  m app.missions;
begin
  v := app.exiger(array['apporteur', 'admin']);
  select * into m from app.missions where id = p_mission;
  if not found then
    raise exception 'Mission introuvable.';
  end if;
  if app.anterieur(m.id, m.anteriorite_mois, app.siren(p_siren), app.tel_cle(p_telephone)) is null then
    return jsonb_build_object('libre', true);
  end if;
  return jsonb_build_object('libre', false, 'mois', m.anteriorite_mois);
end $$;

create or replace function public.ap_deposer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  m app.missions;
  d app.depots;
  v_siren text;
  v_tel text;
  v_type text;
  v_rdv timestamptz;
  v_mode text;
  v_ant uuid;
  v_statut text;
  v_carnet uuid;
  v_reponses jsonb;
begin
  v := app.exiger(array['apporteur']);
  if v.charte_le is null then
    raise exception 'Acceptez la charte avant de transmettre un lead.' using errcode = '42501';
  end if;
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  select m0.* into m from app.missions m0 join app.clients c on c.id = m0.client_id
  where m0.id = nullif(p ->> 'mission_id', '')::uuid and m0.actif and c.actif;
  if not found then
    raise exception 'Cette mission n''est plus ouverte.';
  end if;
  if coalesce((p ->> 'accord_prospect')::boolean, false) is not true then
    raise exception 'L''accord du prospect est obligatoire.' using errcode = '22023';
  end if;
  v_siren := app.siren(p ->> 'siren');
  v_tel := app.tel_cle(p ->> 'telephone');
  if app.txt(p, 'societe') = '' or app.txt(p, 'contact') = '' or v_tel = '' then
    raise exception 'Entreprise, contact et téléphone sont obligatoires.' using errcode = '22023';
  end if;
  v_type := p ->> 'type';
  if v_type is null or v_type not in ('rdv', 'rappel') then
    raise exception 'Type de transmission invalide.' using errcode = '22023';
  end if;
  if v_type = 'rdv' then
    v_rdv := nullif(p ->> 'rdv_le', '')::timestamptz;
    v_mode := p ->> 'rdv_mode';
    if v_rdv is null or v_rdv < now() - interval '1 hour' then
      raise exception 'Date de rendez-vous invalide ou passée.' using errcode = '22023';
    end if;
    if v_mode is null or v_mode not in ('telephone', 'visio', 'sur_place') then
      raise exception 'Mode de rendez-vous invalide.' using errcode = '22023';
    end if;
  end if;
  v_reponses := case when jsonb_typeof(p -> 'reponses') = 'array' then p -> 'reponses' else '[]'::jsonb end;
  if length(v_reponses::text) > 20000 then
    raise exception 'Réponses trop longues.' using errcode = '22023';
  end if;

  -- Deux dépôts simultanés de la même entreprise passent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtextextended(m.id::text || ':' || coalesce(nullif(v_siren, ''), v_tel), 0));
  v_ant := app.anterieur(m.id, m.anteriorite_mois, v_siren, v_tel);
  v_statut := case when v_ant is null then 'recu' else 'doublon' end;

  v_carnet := nullif(p ->> 'carnet_id', '')::uuid;
  if v_carnet is not null and not exists (select 1 from app.carnet c where c.id = v_carnet and c.apporteur = v.user_id) then
    v_carnet := null;
  end if;

  insert into app.depots (mission_id, apporteur, carnet_id, type, rdv_le, rdv_mode, creneaux, societe, siren,
    contact, fonction, telephone, email, adresse, code_postal, ville, activite, besoin, reponses, commentaire,
    accord_prospect, statut, anteriorite_de)
  values (m.id, v.user_id, v_carnet, v_type, v_rdv, case when v_type = 'rdv' then v_mode end,
    app.txt(p, 'creneaux', 500), app.txt(p, 'societe', 200), v_siren, app.txt(p, 'contact', 160),
    app.txt(p, 'fonction', 120), app.txt(p, 'telephone', 40), app.txt(p, 'email', 200),
    app.txt(p, 'adresse', 300), app.txt(p, 'code_postal', 10), app.txt(p, 'ville', 120),
    app.txt(p, 'activite', 200), app.txt(p, 'besoin', 2000), v_reponses, app.txt(p, 'commentaire', 2000),
    true, v_statut, v_ant)
  returning * into d;

  insert into app.evenements (depot_id, statut, motif, par, par_role)
  values (d.id, v_statut,
    case when v_ant is null then '' else 'Déjà transmis pour cette mission depuis moins de ' || m.anteriorite_mois || ' mois.' end,
    v.user_id, 'apporteur');

  if v_carnet is not null then
    update app.carnet set etape = 'transmis', maj_le = now() where id = v_carnet;
  end if;

  return jsonb_build_object('id', d.id, 'numero', d.numero, 'statut', d.statut, 'depose_le', d.depose_le);
end $$;

create or replace function public.ap_mes_depots()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'numero', d.numero, 'depose_le', d.depose_le, 'mission_id', d.mission_id,
      'mission', m.titre, 'client', c.nom, 'type', d.type, 'rdv_le', d.rdv_le, 'rdv_mode', d.rdv_mode,
      'creneaux', d.creneaux, 'societe', d.societe, 'siren', d.siren, 'contact', d.contact,
      'fonction', d.fonction, 'telephone', d.telephone, 'email', d.email, 'ville', d.ville,
      'besoin', d.besoin, 'reponses', d.reponses, 'commentaire', d.commentaire,
      'statut', d.statut, 'motif', d.motif, 'commission', d.commission,
      'commission_statut', d.commission_statut, 'commission_payee_le', d.commission_payee_le,
      'evenements', (select coalesce(jsonb_agg(jsonb_build_object('le', e.le, 'statut', e.statut, 'motif', e.motif) order by e.le), '[]'::jsonb)
                     from app.evenements e where e.depot_id = d.id)
    ) order by d.depose_le desc)
    from app.depots d
    join app.missions m on m.id = d.mission_id
    join app.clients c on c.id = m.client_id
    where d.apporteur = v.user_id
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Client : leads reçus, sans l'identité de l'apporteur ni les montants
-- ---------------------------------------------------------------------------

create or replace function public.ap_client_depots()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['client']);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'numero', d.numero, 'depose_le', d.depose_le, 'mission_id', d.mission_id,
      'mission', m.titre, 'type', d.type, 'rdv_le', d.rdv_le, 'rdv_mode', d.rdv_mode,
      'creneaux', d.creneaux, 'societe', d.societe, 'siren', d.siren, 'contact', d.contact,
      'fonction', d.fonction, 'telephone', d.telephone, 'email', d.email, 'adresse', d.adresse,
      'code_postal', d.code_postal, 'ville', d.ville, 'activite', d.activite, 'besoin', d.besoin,
      'reponses', d.reponses, 'commentaire', d.commentaire, 'statut', d.statut, 'motif', d.motif,
      'evenements', (select coalesce(jsonb_agg(jsonb_build_object('le', e.le, 'statut', e.statut, 'motif', e.motif) order by e.le), '[]'::jsonb)
                     from app.evenements e where e.depot_id = d.id)
    ) order by d.depose_le desc)
    from app.depots d join app.missions m on m.id = d.mission_id
    where m.client_id = v.client_id and d.statut <> 'doublon'
  ), '[]'::jsonb);
end $$;

create or replace function public.ap_client_maj_depot(p_id uuid, p_statut text, p_motif text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  d app.depots;
begin
  v := app.exiger(array['client']);
  if p_statut is null or p_statut not in ('recevable', 'deja_connu', 'hors_cible', 'rdv_tenu', 'signe', 'perdu', 'annule') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  select d0.* into d from app.depots d0 join app.missions m on m.id = d0.mission_id
  where d0.id = p_id and m.client_id = v.client_id and d0.statut <> 'doublon'
  for update of d0;
  if not found then
    raise exception 'Lead introuvable.';
  end if;
  update app.depots set statut = p_statut, motif = left(btrim(coalesce(p_motif, '')), 1000), maj_le = now()
  where id = d.id;
  insert into app.evenements (depot_id, statut, motif, par, par_role)
  values (d.id, p_statut, left(btrim(coalesce(p_motif, '')), 1000), v.user_id, 'client');
  return jsonb_build_object('id', d.id, 'statut', p_statut);
end $$;

-- ---------------------------------------------------------------------------
-- Admin : leads, missions, clients, personnes, réglages
-- ---------------------------------------------------------------------------

create or replace function public.ap_admin_depots(p_depuis date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  return coalesce((
    select jsonb_agg(
      (to_jsonb(d) - 'carnet_id' - 'tel_cle')
      || jsonb_build_object(
        'mission', m.titre, 'client_id', c.id, 'client', c.nom,
        'apporteur_nom', coalesce(nullif(pa.nom, ''), pa.email), 'apporteur_email', pa.email,
        'anteriorite_numero', (select a.numero from app.depots a where a.id = d.anteriorite_de),
        'evenements', (select coalesce(jsonb_agg(jsonb_build_object(
            'le', e.le, 'statut', e.statut, 'motif', e.motif, 'par_role', e.par_role,
            'par', (select coalesce(nullif(x.nom, ''), x.email) from app.profils x where x.user_id = e.par)
          ) order by e.le), '[]'::jsonb) from app.evenements e where e.depot_id = d.id))
      order by d.depose_le desc)
    from app.depots d
    join app.missions m on m.id = d.mission_id
    join app.clients c on c.id = m.client_id
    join app.profils pa on pa.user_id = d.apporteur
    where p_depuis is null or d.depose_le >= p_depuis
  ), '[]'::jsonb);
end $$;

create or replace function public.ap_admin_maj_depot(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  d app.depots;
  v_statut text;
  v_motif text;
begin
  v := app.exiger(array['admin']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  select * into d from app.depots where id = p_id for update;
  if not found then
    raise exception 'Lead introuvable.';
  end if;
  v_statut := coalesce(nullif(p ->> 'statut', ''), d.statut);
  if v_statut not in ('recu', 'recevable', 'doublon', 'deja_connu', 'hors_cible', 'rdv_tenu', 'signe', 'perdu', 'annule') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  v_motif := case when p ? 'motif' then app.txt(p, 'motif', 1000) else d.motif end;
  if p ? 'facturation' and (p ->> 'facturation') not in ('a_venir', 'a_facturer', 'facture', 'encaisse', 'annule') then
    raise exception 'Statut de facturation invalide.' using errcode = '22023';
  end if;
  if p ? 'commission_statut' and (p ->> 'commission_statut') not in ('a_venir', 'due', 'payee', 'reprise', 'annulee') then
    raise exception 'Statut de commission invalide.' using errcode = '22023';
  end if;
  update app.depots set
    statut = v_statut,
    motif = v_motif,
    note_interne = case when p ? 'note_interne' then app.txt(p, 'note_interne', 4000) else note_interne end,
    montant_client = case when p ? 'montant_client' then nullif(p ->> 'montant_client', '')::numeric else montant_client end,
    facturation = case when p ? 'facturation' then p ->> 'facturation' else facturation end,
    commission = case when p ? 'commission' then nullif(p ->> 'commission', '')::numeric else commission end,
    commission_statut = case when p ? 'commission_statut' then p ->> 'commission_statut' else commission_statut end,
    commission_payee_le = case when p ? 'commission_payee_le' then nullif(p ->> 'commission_payee_le', '')::date else commission_payee_le end,
    maj_le = now()
  where id = d.id;
  if v_statut <> d.statut or v_motif <> d.motif then
    insert into app.evenements (depot_id, statut, motif, par, par_role) values (d.id, v_statut, v_motif, v.user_id, 'admin');
  end if;
  return jsonb_build_object('id', d.id, 'statut', v_statut);
end $$;

create or replace function public.ap_admin_missions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  return coalesce((
    select jsonb_agg(to_jsonb(m) || jsonb_build_object(
      'client', c.nom,
      'leads', (select count(*) from app.depots d where d.mission_id = m.id and d.statut <> 'doublon'),
      'signes', (select count(*) from app.depots d where d.mission_id = m.id and d.statut = 'signe')
    ) order by m.actif desc, m.ordre, m.titre)
    from app.missions m join app.clients c on c.id = m.client_id
  ), '[]'::jsonb);
end $$;

create or replace function app.liste_valide(p jsonb, k text)
returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p ? k and jsonb_typeof(p -> k) <> 'array' then
    raise exception '% doit être une liste.', k using errcode = '22023';
  end if;
  if length(coalesce(p -> k, '[]'::jsonb)::text) > 60000 then
    raise exception '% est trop long.', k using errcode = '22023';
  end if;
  return coalesce(p -> k, '[]'::jsonb);
end $$;

create or replace function public.ap_admin_mission_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.missions;
  v_id uuid;
  v_client uuid;
begin
  v := app.exiger(array['admin']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  v_client := nullif(p ->> 'client_id', '')::uuid;
  if v_client is null or not exists (select 1 from app.clients c where c.id = v_client) then
    raise exception 'Choisissez un client.' using errcode = '22023';
  end if;
  if app.txt(p, 'titre', 160) = '' then
    raise exception 'Donnez un titre à la mission.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into app.missions (client_id, titre, resume, secteur, zone, cible, recevable, interdits, presentation,
      remuneration, anteriorite_mois, questions, trame, objections, actif, ordre)
    values (v_client, app.txt(p, 'titre', 160), app.txt(p, 'resume', 600), app.txt(p, 'secteur', 120),
      app.txt(p, 'zone', 300), app.txt(p, 'cible', 4000), app.txt(p, 'recevable', 4000),
      app.txt(p, 'interdits', 4000), app.txt(p, 'presentation', 2000), app.txt(p, 'remuneration', 2000),
      greatest(0, least(60, coalesce(nullif(p ->> 'anteriorite_mois', '')::int, 12))),
      app.liste_valide(p, 'questions'), app.liste_valide(p, 'trame'), app.liste_valide(p, 'objections'),
      coalesce((p ->> 'actif')::boolean, true), coalesce(nullif(p ->> 'ordre', '')::int, 0))
    returning * into r;
  else
    update app.missions set
      client_id = v_client, titre = app.txt(p, 'titre', 160), resume = app.txt(p, 'resume', 600),
      secteur = app.txt(p, 'secteur', 120), zone = app.txt(p, 'zone', 300), cible = app.txt(p, 'cible', 4000),
      recevable = app.txt(p, 'recevable', 4000), interdits = app.txt(p, 'interdits', 4000),
      presentation = app.txt(p, 'presentation', 2000), remuneration = app.txt(p, 'remuneration', 2000),
      anteriorite_mois = greatest(0, least(60, coalesce(nullif(p ->> 'anteriorite_mois', '')::int, anteriorite_mois))),
      questions = case when p ? 'questions' then app.liste_valide(p, 'questions') else questions end,
      trame = case when p ? 'trame' then app.liste_valide(p, 'trame') else trame end,
      objections = case when p ? 'objections' then app.liste_valide(p, 'objections') else objections end,
      actif = coalesce((p ->> 'actif')::boolean, actif), ordre = coalesce(nullif(p ->> 'ordre', '')::int, ordre),
      maj_le = now()
    where id = v_id
    returning * into r;
    if not found then
      raise exception 'Mission introuvable.';
    end if;
  end if;
  return to_jsonb(r);
end $$;

create or replace function public.ap_admin_clients()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  return coalesce((
    select jsonb_agg(to_jsonb(c) || jsonb_build_object(
      'missions', (select count(*) from app.missions m where m.client_id = c.id),
      'acces', (select count(*) from app.profils p where p.client_id = c.id),
      'leads', (select count(*) from app.depots d join app.missions m on m.id = d.mission_id where m.client_id = c.id and d.statut <> 'doublon'),
      'signes', (select count(*) from app.depots d join app.missions m on m.id = d.mission_id where m.client_id = c.id and d.statut = 'signe')
    ) order by c.actif desc, c.nom)
    from app.clients c
  ), '[]'::jsonb);
end $$;

create or replace function public.ap_admin_client_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.clients;
  v_id uuid;
begin
  v := app.exiger(array['admin']);
  if jsonb_typeof(p) is distinct from 'object' or app.txt(p, 'nom', 160) = '' then
    raise exception 'Donnez un nom au client.' using errcode = '22023';
  end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  if v_id is null then
    insert into app.clients (nom, secteur, contact_nom, contact_email, contact_tel, note_interne, actif)
    values (app.txt(p, 'nom', 160), app.txt(p, 'secteur', 120), app.txt(p, 'contact_nom', 160),
      app.txt(p, 'contact_email', 200), app.txt(p, 'contact_tel', 40), app.txt(p, 'note_interne', 4000),
      coalesce((p ->> 'actif')::boolean, true))
    returning * into r;
  else
    update app.clients set nom = app.txt(p, 'nom', 160), secteur = app.txt(p, 'secteur', 120),
      contact_nom = app.txt(p, 'contact_nom', 160), contact_email = app.txt(p, 'contact_email', 200),
      contact_tel = app.txt(p, 'contact_tel', 40), note_interne = app.txt(p, 'note_interne', 4000),
      actif = coalesce((p ->> 'actif')::boolean, actif)
    where id = v_id returning * into r;
    if not found then
      raise exception 'Client introuvable.';
    end if;
  end if;
  return to_jsonb(r);
end $$;

-- Les personnes et leurs résultats. Rien sur leur activité : ni appels, ni carnet.
create or replace function public.ap_admin_personnes()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'role', p.role, 'email', p.email, 'nom', p.nom, 'telephone', p.telephone,
      'societe', p.societe, 'siret', p.siret, 'ville', p.ville, 'client_id', p.client_id,
      'client', (select c.nom from app.clients c where c.id = p.client_id),
      'statut', p.statut, 'active', not p.doit_changer_mdp, 'charte_le', p.charte_le, 'cree_le', p.cree_le,
      'leads', (select count(*) from app.depots d where d.apporteur = p.user_id and d.statut <> 'doublon'),
      'valides', (select count(*) from app.depots d where d.apporteur = p.user_id and d.statut in ('recevable', 'rdv_tenu', 'signe')),
      'signes', (select count(*) from app.depots d where d.apporteur = p.user_id and d.statut = 'signe'),
      'commissions_dues', (select coalesce(sum(d.commission), 0) from app.depots d where d.apporteur = p.user_id and d.commission_statut = 'due'),
      'commissions_payees', (select coalesce(sum(d.commission), 0) from app.depots d where d.apporteur = p.user_id and d.commission_statut = 'payee')
    ) order by p.role, p.statut, coalesce(nullif(p.nom, ''), p.email))
    from app.profils p
  ), '[]'::jsonb);
end $$;

create or replace function public.ap_admin_personne_maj(p_user uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  cible app.profils;
  v_client uuid;
begin
  v := app.exiger(array['admin']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  select * into cible from app.profils where user_id = p_user for update;
  if not found then
    raise exception 'Personne introuvable.';
  end if;
  if p ? 'statut' and (p ->> 'statut') not in ('actif', 'suspendu') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  if cible.user_id = v.user_id and p ->> 'statut' = 'suspendu' then
    raise exception 'Vous ne pouvez pas suspendre votre propre accès.' using errcode = '22023';
  end if;
  v_client := case when p ? 'client_id' then nullif(p ->> 'client_id', '')::uuid else cible.client_id end;
  if cible.role = 'client' and (v_client is null or not exists (select 1 from app.clients c where c.id = v_client)) then
    raise exception 'Un accès client doit être rattaché à un client.' using errcode = '22023';
  end if;
  update app.profils set
    nom = case when p ? 'nom' then app.txt(p, 'nom', 160) else nom end,
    telephone = case when p ? 'telephone' then app.txt(p, 'telephone', 40) else telephone end,
    societe = case when p ? 'societe' then app.txt(p, 'societe', 160) else societe end,
    siret = case when p ? 'siret' then app.chiffres(app.txt(p, 'siret', 20)) else siret end,
    ville = case when p ? 'ville' then app.txt(p, 'ville', 120) else ville end,
    statut = coalesce(nullif(p ->> 'statut', ''), statut),
    client_id = case when role = 'client' then v_client else client_id end
  where user_id = cible.user_id;
  return jsonb_build_object('user_id', cible.user_id);
end $$;

create or replace function public.ap_admin_reglages()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  return (select jsonb_object_agg(r.cle, r.valeur) from app.reglages r where r.cle in ('plateforme', 'charte'));
end $$;

create or replace function public.ap_admin_reglages_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'plateforme') = 'object' then
    update app.reglages set valeur = jsonb_build_object(
      'nom', app.txt(p -> 'plateforme', 'nom', 120),
      'email_contact', app.txt(p -> 'plateforme', 'email_contact', 200),
      'tel_contact', app.txt(p -> 'plateforme', 'tel_contact', 40)), maj_le = now()
    where cle = 'plateforme';
  end if;
  -- Une charte modifiée doit être relue et acceptée à nouveau par chacun.
  if jsonb_typeof(p -> 'charte') = 'object' and app.txt(p -> 'charte', 'texte', 20000) <> '' then
    update app.reglages set valeur = jsonb_build_object('texte', app.txt(p -> 'charte', 'texte', 20000)), maj_le = now()
    where cle = 'charte' and valeur ->> 'texte' is distinct from app.txt(p -> 'charte', 'texte', 20000);
  end if;
  return public.ap_admin_reglages();
end $$;

-- ---------------------------------------------------------------------------
-- Fonctions réservées au serveur (fonction comptes, clé secrète)
-- ---------------------------------------------------------------------------

create or replace function public.ap_srv_profil(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('role', p.role, 'statut', p.statut, 'email', p.email)
  from app.profils p where p.user_id = p_user
$$;

create or replace function public.ap_srv_creer_profil(p_user uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
  v_client uuid;
  v_email text;
begin
  v_role := p ->> 'role';
  if v_role is null or v_role not in ('admin', 'apporteur', 'client') then
    raise exception 'Rôle invalide.' using errcode = '22023';
  end if;
  v_client := nullif(p ->> 'client_id', '')::uuid;
  if v_role = 'client' and (v_client is null or not exists (select 1 from app.clients c where c.id = v_client)) then
    raise exception 'Un accès client doit être rattaché à un client.' using errcode = '22023';
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = p_user;
  if v_email is null then
    raise exception 'Compte introuvable.';
  end if;
  insert into app.profils (user_id, role, email, nom, telephone, societe, siret, ville, client_id, doit_changer_mdp)
  values (p_user, v_role, v_email, app.txt(p, 'nom', 160), app.txt(p, 'telephone', 40), app.txt(p, 'societe', 160),
    app.chiffres(app.txt(p, 'siret', 20)), app.txt(p, 'ville', 120), case when v_role = 'client' then v_client end, true);
  return jsonb_build_object('user_id', p_user, 'role', v_role);
end $$;

create or replace function public.ap_srv_inviter(p_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse invalide.' using errcode = '22023';
  end if;
  insert into app.invitations (email) values (lower(btrim(p_email))) on conflict (email) do nothing;
end $$;

create or replace function public.ap_srv_reinitialiser(p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  update app.profils set doit_changer_mdp = true where user_id = p_user returning email into v_email;
  if v_email is null then
    raise exception 'Personne introuvable.';
  end if;
  return jsonb_build_object('user_id', p_user, 'email', v_email);
end $$;

-- ---------------------------------------------------------------------------
-- Droits d'exécution : rien pour anon, les ap_* pour les comptes connectés,
-- les ap_srv_* pour le serveur seulement.
-- ---------------------------------------------------------------------------

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ap\_%'
  loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('revoke all on function %s from anon', f.sig);
    execute format('revoke all on function %s from authenticated', f.sig);
    if f.proname like 'ap\_srv\_%' then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app'
  loop
    execute format('revoke all on function %s from public', f.sig);
  end loop;
end $$;
