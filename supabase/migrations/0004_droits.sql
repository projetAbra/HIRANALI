-- Droits : qui peut faire quoi.
--   Société : complet (administrateur : tout), gestion (leads, missions, clients ; ni l'argent, ni les accès,
--             ni les réglages), lecture (consulte, ne modifie rien, ne voit pas l'argent).
--   Apporteur : les missions qu'il voit et pour lesquelles il transmet (toutes si la liste est vide).
--   Client : validation (donne le résultat des leads de ses missions) ou lecture.
-- Tout est vérifié ici, dans la base : masquer un bouton ne protège rien.
-- Se rejoue sans risque, et ne supprime rien : les suppressions sont dans 0005_suppressions.sql.

alter table app.profils add column if not exists droit text;
alter table app.profils add column if not exists missions uuid[];

create or replace function app.droit_defaut(p_role text)
returns text language sql immutable set search_path = '' as $$
  select case p_role when 'admin' then 'complet' when 'client' then 'validation' else 'standard' end
$$;

create or replace function app.droit_valide(p_role text, p_droit text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(case p_role
    when 'admin' then p_droit in ('complet', 'gestion', 'lecture')
    when 'client' then p_droit in ('validation', 'lecture')
    when 'apporteur' then p_droit = 'standard'
    else false end, false)
$$;

-- Un droit manquant prend la valeur par défaut du rôle ; seul un apporteur a une liste de missions.
create or replace function app.poser_droit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.droit is null then
    new.droit := app.droit_defaut(new.role);
  end if;
  if new.role <> 'apporteur' then
    new.missions := null;
  end if;
  return new;
end $$;

create or replace trigger poser_droit before insert or update of role, droit, missions on app.profils
  for each row execute function app.poser_droit();

update app.profils set droit = app.droit_defaut(role) where droit is null;
alter table app.profils alter column droit set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'droit_selon_role' and conrelid = 'app.profils'::regclass) then
    alter table app.profils add constraint droit_selon_role check (app.droit_valide(role, droit));
  end if;
end $$;

-- Une liste de missions venue de l'interface : null ou absente veut dire toutes, une liste vide est refusée.
create or replace function app.missions_valides(p_role text, p jsonb)
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare
  r uuid[];
begin
  if p_role <> 'apporteur' or p is null or jsonb_typeof(p) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p) <> 'array' then
    raise exception 'Liste de missions invalide.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct (e #>> '{}')::uuid), '{}') into r from jsonb_array_elements(p) e;
  if cardinality(r) = 0 then
    raise exception 'Ouvrez au moins une mission, ou laissez-les toutes.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(r) x where not exists (select 1 from app.missions m where m.id = x)) then
    raise exception 'Mission inconnue.' using errcode = '22023';
  end if;
  return r;
end $$;

-- Un membre de la société, avec l'un des droits demandés.
create or replace function app.exiger_droit(p_droits text[])
returns app.profils language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  if not (v.droit = any (p_droits)) then
    raise exception 'Accès refusé : votre droit ne permet pas cette action.' using errcode = '42501';
  end if;
  return v;
end $$;

-- Les montants d'un lead, retirés pour qui n'est pas administrateur.
create or replace function app.sans_argent(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select p - 'montant_client' - 'facturation' - 'commission' - 'commission_statut' - 'commission_payee_le'
$$;

-- Fonctions existantes, recopiées de 0001_base.sql : seul le contrôle du droit change.

create or replace function public.ap_moi()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.user_id, 'role', p.role, 'email', p.email, 'nom', p.nom, 'telephone', p.telephone,
    'societe', p.societe, 'siret', p.siret, 'ville', p.ville, 'statut', p.statut,
    'doit_changer_mdp', p.doit_changer_mdp, 'charte_le', p.charte_le, 'droit', p.droit, 'missions', p.missions,
    'client', (select c.nom from app.clients c where c.id = p.client_id),
    'plateforme', (select r.valeur from app.reglages r where r.cle = 'plateforme'),
    'charte', (select jsonb_build_object('texte', r.valeur ->> 'texte', 'maj_le', r.maj_le) from app.reglages r where r.cle = 'charte')
  )
  from app.profils p where p.user_id = auth.uid()
$$;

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
       or (v.role = 'admin' and m.actif and c.actif)
       or (v.role = 'apporteur' and m.actif and c.actif and (v.missions is null or m.id = any (v.missions)))
  ), '[]'::jsonb);
end $$;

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
  if v.role = 'apporteur' and v.missions is not null and not (m.id = any (v.missions)) then
    raise exception 'Cette mission ne vous est pas ouverte.' using errcode = '42501';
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
  if v.role = 'apporteur' and v.missions is not null and not (m.id = any (v.missions)) then
    raise exception 'Cette mission ne vous est pas ouverte.' using errcode = '42501';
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

create or replace function public.ap_client_maj_depot(p_id uuid, p_statut text, p_motif text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  d app.depots;
begin
  v := app.exiger(array['client']);
  if v.droit <> 'validation' then
    raise exception 'Accès refusé : votre accès est en lecture seule.' using errcode = '42501';
  end if;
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

create or replace function public.ap_admin_depots(p_depuis date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin']);
  return coalesce((
    select jsonb_agg(
      (case when v.droit = 'complet' then to_jsonb(d) else app.sans_argent(to_jsonb(d)) end - 'carnet_id' - 'tel_cle')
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
  v := app.exiger_droit(array['complet', 'gestion']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  if v.droit <> 'complet' and (p ?| array['montant_client', 'facturation', 'commission', 'commission_statut', 'commission_payee_le']) then
    raise exception 'Accès refusé : les montants sont réservés à l''administrateur.' using errcode = '42501';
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

create or replace function public.ap_admin_mission_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.missions;
  v_id uuid;
  v_client uuid;
begin
  v := app.exiger_droit(array['complet', 'gestion']);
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

create or replace function public.ap_admin_client_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.clients;
  v_id uuid;
begin
  v := app.exiger_droit(array['complet', 'gestion']);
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
      'droit', p.droit, 'missions', p.missions,
      'leads', (select count(*) from app.depots d where d.apporteur = p.user_id and d.statut <> 'doublon'),
      'valides', (select count(*) from app.depots d where d.apporteur = p.user_id and d.statut in ('recevable', 'rdv_tenu', 'signe')),
      'signes', (select count(*) from app.depots d where d.apporteur = p.user_id and d.statut = 'signe'),
      'commissions_dues', case when v.droit = 'complet' then (select coalesce(sum(d.commission), 0) from app.depots d where d.apporteur = p.user_id and d.commission_statut = 'due') end,
      'commissions_payees', case when v.droit = 'complet' then (select coalesce(sum(d.commission), 0) from app.depots d where d.apporteur = p.user_id and d.commission_statut = 'payee') end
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
  v := app.exiger_droit(array['complet']);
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

create or replace function public.ap_admin_reglages_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger_droit(array['complet']);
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

create or replace function public.ap_srv_profil(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('role', p.role, 'statut', p.statut, 'email', p.email, 'droit', p.droit)
  from app.profils p where p.user_id = p_user
$$;

create or replace function public.ap_srv_creer_profil(p_user uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
  v_client uuid;
  v_email text;
  v_droit text;
  v_missions uuid[];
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
  v_droit := coalesce(nullif(p ->> 'droit', ''), app.droit_defaut(v_role));
  if not app.droit_valide(v_role, v_droit) then
    raise exception 'Droit invalide pour ce rôle.' using errcode = '22023';
  end if;
  v_missions := app.missions_valides(v_role, p -> 'missions');
  insert into app.profils (user_id, role, email, nom, telephone, societe, siret, ville, client_id, doit_changer_mdp, droit, missions)
  values (p_user, v_role, v_email, app.txt(p, 'nom', 160), app.txt(p, 'telephone', 40), app.txt(p, 'societe', 160),
    app.chiffres(app.txt(p, 'siret', 20)), app.txt(p, 'ville', 120), case when v_role = 'client' then v_client end, true, v_droit, v_missions);
  return jsonb_build_object('user_id', p_user, 'role', v_role);
end $$;

-- Une ligne de la page Accès : qui, quel droit, quand pour la dernière fois.
create or replace function app.acces_json(p app.profils)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', p.user_id, 'role', p.role, 'droit', p.droit, 'missions', p.missions,
    'email', p.email, 'nom', p.nom, 'statut', p.statut, 'client_id', p.client_id,
    'client', (select c.nom from app.clients c where c.id = p.client_id),
    'active', not p.doit_changer_mdp, 'charte_le', p.charte_le, 'cree_le', p.cree_le,
    'derniere_connexion', (select u.last_sign_in_at from auth.users u where u.id = p.user_id))
$$;

create or replace function public.ap_admin_acces()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger_droit(array['complet']);
  return coalesce((
    select jsonb_agg(app.acces_json(p) order by case p.role when 'admin' then 0 when 'apporteur' then 1 else 2 end, coalesce(nullif(p.nom, ''), p.email))
    from app.profils p
  ), '[]'::jsonb);
end $$;

-- Changer un droit, les missions d'un apporteur, ou couper un accès. Jamais les siens :
-- celui qui agit reste donc toujours administrateur actif, et la plateforme ne peut pas se retrouver sans.
create or replace function public.ap_admin_droit_maj(p_user uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  cible app.profils;
  v_droit text;
begin
  v := app.exiger_droit(array['complet']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  select * into cible from app.profils where user_id = p_user for update;
  if not found then
    raise exception 'Personne introuvable.';
  end if;
  if cible.user_id = v.user_id then
    raise exception 'Vous ne pouvez pas modifier vos propres droits.' using errcode = '22023';
  end if;
  v_droit := coalesce(nullif(p ->> 'droit', ''), cible.droit);
  if not app.droit_valide(cible.role, v_droit) then
    raise exception 'Droit invalide pour ce rôle.' using errcode = '22023';
  end if;
  if p ? 'statut' and (p ->> 'statut') not in ('actif', 'suspendu') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  update app.profils set
    droit = v_droit,
    missions = case when p ? 'missions' then app.missions_valides(role, p -> 'missions') else missions end,
    statut = coalesce(nullif(p ->> 'statut', ''), statut)
  where user_id = cible.user_id
  returning * into cible;
  return app.acces_json(cible);
end $$;

revoke all on function app.droit_defaut(text) from public;
revoke all on function app.droit_valide(text, text) from public;
revoke all on function app.poser_droit() from public;
revoke all on function app.missions_valides(text, jsonb) from public;
revoke all on function app.exiger_droit(text[]) from public;
revoke all on function app.sans_argent(jsonb) from public;
revoke all on function app.acces_json(app.profils) from public;
revoke all on function public.ap_admin_acces() from public, anon;
grant execute on function public.ap_admin_acces() to authenticated;
revoke all on function public.ap_admin_droit_maj(uuid, jsonb) from public, anon;
grant execute on function public.ap_admin_droit_maj(uuid, jsonb) to authenticated;
