-- =====================================================================================================
-- 0019 : les leads intraitables.
--
-- Une mission peut marquer, sur une question oui/non ou à choix, la réponse qui rend un lead intraitable
-- (champs « bloque » et « raison » de la question ; par exemple : l'entreprise est déjà suivie par un
-- commercial de l'opérateur). Ce qui change :
--   1. un lead porte deux nouveaux états possibles : « intraitable » pour le lead, « intraitable » pour la fiche ;
--   2. le dépôt exige la réponse à ces questions et refuse celle qui exclut le lead ;
--   3. le client ou la société classent un lead « intraitable », toujours avec un motif ;
--   4. une entreprise jugée intraitable (lead classé, ou fiche close pendant l'appel) sort des recherches et
--      des carnets de tous les apporteurs du même client pendant 24 mois ;
--   5. le lead garde la date de création de l'entreprise, pour mesurer les intraitables selon son âge.
-- Se rejoue sans effet.
-- =====================================================================================================

-- ---------------------------------------------------------------------------
-- 1. Les états
-- ---------------------------------------------------------------------------
alter table app.depots drop constraint if exists depots_statut_check;
alter table app.depots add constraint depots_statut_check
  check (statut in ('recu', 'recevable', 'doublon', 'deja_connu', 'hors_cible', 'intraitable', 'rdv_tenu', 'signe', 'perdu', 'annule'));
alter table app.carnet drop constraint if exists carnet_etape_check;
alter table app.carnet add constraint carnet_etape_check
  check (etape in ('a_appeler', 'a_rappeler', 'interesse', 'transmis', 'pas_interesse', 'ne_plus_appeler', 'intraitable'));

-- ---------------------------------------------------------------------------
-- 2. La date de création de l'entreprise, sur le lead
-- ---------------------------------------------------------------------------
alter table app.depots add column if not exists creation date;
-- Les leads déjà transmis la retrouvent sur leur fiche, ou sur la fiche du même SIREN chez le même apporteur.
update app.depots d set creation = c.creation
from app.carnet c
where d.creation is null and d.carnet_id = c.id and c.creation is not null;
update app.depots d set creation = c.creation
from app.carnet c
where d.creation is null and d.siren <> '' and c.apporteur = d.apporteur and c.siren = d.siren and c.creation is not null;

-- ---------------------------------------------------------------------------
-- 3. Les questions qui excluent un lead, et ce qu'on sait déjà d'une entreprise
-- ---------------------------------------------------------------------------
create or replace function app.questions_bloquantes(p_questions jsonb)
returns setof jsonb language sql immutable set search_path = '' as $$
  select q from jsonb_array_elements(case when jsonb_typeof(p_questions) = 'array' then p_questions else '[]'::jsonb end) as q
  where jsonb_typeof(q) = 'object' and q ->> 'type' in ('oui_non', 'choix') and btrim(coalesce(q ->> 'bloque', '')) <> ''
$$;

-- Intraitable pour le client de cette mission : un lead classé ainsi, ou une fiche close ainsi pendant l'appel,
-- par n'importe quel apporteur, depuis moins de 24 mois.
create or replace function app.intraitable(p_siren text, p_mission uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_siren, '') <> '' and p_mission is not null and exists (
    select 1 from app.missions mm
    where mm.id = p_mission and (
      exists (select 1 from app.depots d join app.missions md on md.id = d.mission_id
              where md.client_id = mm.client_id and d.siren = p_siren and d.statut = 'intraitable'
                and d.maj_le > now() - interval '24 months')
      or exists (select 1 from app.carnet c join app.missions mc on mc.id = c.mission_id
              where mc.client_id = mm.client_id and c.siren = p_siren and c.etape = 'intraitable'
                and c.maj_le > now() - interval '24 months')))
$$;

-- Une entreprise prise ailleurs, vue par un apporteur qui ne sait jamais par qui (cf. 0018), avec un état de plus :
--    intraitable : jugée intraitable pour le client de la mission, par la société, le client ou un apporteur.
create or replace function app.ailleurs(p_siren text, p_user uuid, p_mission uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when coalesce(p_siren, '') = '' then null
    when exists (select 1 from app.carnet c where c.siren = p_siren and c.apporteur <> p_user and c.etape = 'ne_plus_appeler') then 'opposee'
    when app.intraitable(p_siren, p_mission) then 'intraitable'
    when p_mission is not null and exists (
      select 1 from app.depots d join app.missions m on m.id = d.mission_id
      where d.mission_id = p_mission and d.siren = p_siren and d.apporteur <> p_user and d.statut <> 'doublon'
        and d.depose_le > now() - make_interval(months => m.anteriorite_mois)) then 'transmise'
    when exists (
      select 1 from app.carnet c join app.profils pr on pr.user_id = c.apporteur
      where c.siren = p_siren and c.apporteur <> p_user and pr.statut = 'actif'
        and (c.dernier_appel > now() - interval '30 days'
          or (c.etape = 'a_rappeler' and c.rappel_le > now() - interval '30 days'))) then 'suivie'
  end
$$;

-- ---------------------------------------------------------------------------
-- 4. Le dépôt : questions qui excluent, entreprise déjà intraitable, date de création
-- ---------------------------------------------------------------------------
create or replace function public.ap_deposer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  m app.missions;
  d app.depots;
  v_siren text;
  v_tel text;
  v_ant uuid;
  v_statut text;
  v_carnet uuid;
  v_reponses jsonb;
  v_conc text;
  v_fin date;
  v_reste int;
  q jsonb;
  v_rep text;
  v_creation date;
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
  if coalesce(p ->> 'type', 'rappel') = 'rdv' then
    raise exception 'Les rendez-vous à heure fixe ne se prennent plus : notez le moment où le prospect veut être rappelé.' using errcode = '22023';
  end if;
  if coalesce(p ->> 'type', 'rappel') <> 'rappel' then
    raise exception 'Type de transmission invalide.' using errcode = '22023';
  end if;
  if app.txt(p, 'creneaux', 500) = '' then
    raise exception 'Indiquez quand le prospect veut être rappelé.' using errcode = '22023';
  end if;

  -- Engagement chez un concurrent
  v_conc := coalesce(p ->> 'concurrent', '');
  if v_conc not in ('', 'non', 'oui', 'inconnu') then
    raise exception 'Réponse sur l''engagement invalide.' using errcode = '22023';
  end if;
  v_fin := case when v_conc = 'oui' then app.mois_fin(p ->> 'fin_engagement') end;
  if m.engagement_mois_max is not null then
    if v_conc = '' then
      raise exception 'Indiquez si le prospect est engagé chez un concurrent.' using errcode = '22023';
    end if;
    if v_conc = 'oui' then
      if v_fin is null then
        raise exception 'Indiquez le mois de fin de son engagement.' using errcode = '22023';
      end if;
      v_reste := app.mois_restants(v_fin);
      if v_reste >= m.engagement_mois_max then
        raise exception 'Il lui reste % mois d''engagement : ce n''est pas un bon rendez-vous. Notez plutôt de le rappeler quand il lui restera moins de % mois.',
          v_reste, m.engagement_mois_max using errcode = '22023';
      end if;
    end if;
  end if;

  v_reponses := case when jsonb_typeof(p -> 'reponses') = 'array' then p -> 'reponses' else '[]'::jsonb end;
  if length(v_reponses::text) > 20000 then
    raise exception 'Réponses trop longues.' using errcode = '22023';
  end if;

  -- Les questions qui rendent un lead intraitable : posées, et sans la réponse qui l'exclut.
  for q in select x from app.questions_bloquantes(m.questions) as x loop
    v_rep := null;
    select btrim(r ->> 'reponse') into v_rep
    from jsonb_array_elements(v_reponses) as r
    where jsonb_typeof(r) = 'object' and btrim(coalesce(r ->> 'reponse', '')) <> ''
      and ((r ->> 'id') = (q ->> 'id') or (r ->> 'question') = (q ->> 'libelle'))
    limit 1;
    if coalesce(v_rep, '') = '' then
      raise exception 'Posez cette question avant de transmettre : « % »', q ->> 'libelle' using errcode = '22023';
    end if;
    if lower(v_rep) = lower(btrim(q ->> 'bloque')) then
      raise exception '% : ce lead serait intraitable pour le client. Ne le transmettez pas.',
        coalesce(nullif(btrim(q ->> 'raison'), ''), q ->> 'libelle') using errcode = 'HN004';
    end if;
  end loop;
  -- Une entreprise déjà jugée intraitable pour ce client ne revient pas avant 24 mois.
  if v_siren <> '' and app.intraitable(v_siren, m.id) then
    raise exception 'Cette entreprise a été jugée intraitable pour ce client : un nouveau lead serait refusé.' using errcode = 'HN004';
  end if;

  -- Deux dépôts simultanés de la même entreprise passent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtextextended(m.id::text || ':' || coalesce(nullif(v_siren, ''), v_tel), 0));
  v_ant := app.anterieur(m.id, m.anteriorite_mois, v_siren, v_tel);
  v_statut := case when v_ant is null then 'recu' else 'doublon' end;

  v_carnet := nullif(p ->> 'carnet_id', '')::uuid;
  if v_carnet is not null and not exists (select 1 from app.carnet c where c.id = v_carnet and c.apporteur = v.user_id) then
    v_carnet := null;
  end if;

  -- L'âge de l'entreprise, pour mesurer les intraitables : la date que l'apporteur a lue, sinon celle de sa fiche.
  begin
    v_creation := nullif(p ->> 'creation', '')::date;
  exception when others then
    v_creation := null;
  end;
  if v_creation < date '1800-01-01' or v_creation > current_date + 1 then
    v_creation := null;
  end if;
  if v_creation is null and v_carnet is not null then
    select c.creation into v_creation from app.carnet c where c.id = v_carnet;
  end if;

  insert into app.depots (mission_id, apporteur, carnet_id, type, rdv_le, rdv_mode, creneaux, societe, siren,
    contact, fonction, telephone, email, adresse, code_postal, ville, activite, besoin, reponses, commentaire,
    accord_prospect, statut, anteriorite_de, concurrent, fin_engagement, rappel_avant, creation)
  values (m.id, v.user_id, v_carnet, 'rappel', null, null,
    app.txt(p, 'creneaux', 500), app.txt(p, 'societe', 200), v_siren, app.txt(p, 'contact', 160),
    app.txt(p, 'fonction', 120), app.txt(p, 'telephone', 40), app.txt(p, 'email', 200),
    app.txt(p, 'adresse', 300), app.txt(p, 'code_postal', 10), app.txt(p, 'ville', 120),
    app.txt(p, 'activite', 200), app.txt(p, 'besoin', 2000), v_reponses, app.txt(p, 'commentaire', 2000),
    true, v_statut, v_ant, v_conc, v_fin, now() + make_interval(hours => m.rappel_heures), v_creation)
  returning * into d;

  insert into app.evenements (depot_id, statut, motif, par, par_role)
  values (d.id, v_statut,
    case when v_ant is null then '' else 'Déjà transmis pour cette mission depuis moins de ' || m.anteriorite_mois || ' mois.' end,
    v.user_id, 'apporteur');

  if v_carnet is not null then
    update app.carnet set etape = 'transmis', maj_le = now() where id = v_carnet;
  end if;

  return jsonb_build_object('id', d.id, 'numero', d.numero, 'statut', d.statut, 'depose_le', d.depose_le, 'rappel_avant', d.rappel_avant);
end $$;

-- ---------------------------------------------------------------------------
-- 5. L'antériorité vue avant de transmettre dit aussi si l'entreprise est intraitable
-- ---------------------------------------------------------------------------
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
  if app.intraitable(app.siren(p_siren), m.id) then
    return jsonb_build_object('libre', false, 'intraitable', true);
  end if;
  if app.anterieur(m.id, m.anteriorite_mois, app.siren(p_siren), app.tel_cle(p_telephone)) is null then
    return jsonb_build_object('libre', true);
  end if;
  return jsonb_build_object('libre', false, 'mois', m.anteriorite_mois);
end $$;

-- ---------------------------------------------------------------------------
-- 6. La fiche : close « intraitable » pendant l'appel ; une entreprise intraitable n'entre pas dans un carnet
-- ---------------------------------------------------------------------------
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
  v_siren text;
  v_deja boolean := false;
  v_naf text;
  v_creation date;
  v_signes text[];
  v_appel text;
  v_avant int;
  v_naf_avant text;
  v_essais jsonb;
  v_ailleurs text;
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
  if v_etape not in ('a_appeler', 'a_rappeler', 'interesse', 'transmis', 'pas_interesse', 'ne_plus_appeler', 'intraitable') then
    raise exception 'Étape invalide.' using errcode = '22023';
  end if;
  v_rappel := nullif(p ->> 'rappel_le', '')::timestamptz;
  v_dernier := nullif(p ->> 'dernier_appel', '')::timestamptz;
  v_tentatives := greatest(0, least(999, coalesce(nullif(p ->> 'tentatives', '')::int, 0)));
  v_reponses := case when jsonb_typeof(p -> 'reponses') = 'object' then p -> 'reponses' else '{}'::jsonb end;
  if length(v_reponses::text) > 20000 then
    raise exception 'Réponses trop longues.' using errcode = '22023';
  end if;
  v_siren := app.siren(p ->> 'siren');
  -- Ce que la recherche sait de l'entreprise ; une valeur illisible est simplement ignorée.
  v_naf := case when coalesce(p ->> 'naf', '') ~ '^\d{2}\.\d{2}[A-Z]$' then p ->> 'naf' else '' end;
  begin
    v_creation := nullif(p ->> 'creation', '')::date;
  exception when others then
    v_creation := null;
  end;
  if v_creation < date '1800-01-01' or v_creation > current_date + 1 then
    v_creation := null;
  end if;
  v_signes := array(
    select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p -> 'signes') = 'array' then p -> 'signes' else '[]'::jsonb end) as x
    where x in ('enseigne', 'salaries', 'local') order by x);
  -- L'issue d'un appel compté : décroché (quelqu'un a répondu) ou sans réponse.
  v_appel := case when p ->> 'appel' in ('decroche', 'sans_reponse') then p ->> 'appel' end;

  if v_id is not null then
    if v_siren <> '' and exists (
      select 1 from app.carnet c where c.apporteur = v.user_id and c.siren = v_siren and c.id <> v_id
    ) then
      raise exception 'Cette entreprise est déjà dans votre carnet, sur une autre fiche.' using errcode = '23505';
    end if;
    select c.tentatives, c.naf, c.essais into v_avant, v_naf_avant, v_essais
    from app.carnet c where c.id = v_id and c.apporteur = v.user_id
    for update;
    if not found then
      raise exception 'Fiche introuvable.';
    end if;
    if v_appel is not null and v_tentatives > v_avant then
      v_essais := app.essais_plus(v_essais, v_appel = 'decroche');
      perform app.noter_issue(case when v_naf <> '' then v_naf else v_naf_avant end, v_appel = 'decroche');
    end if;
    update app.carnet c set
      mission_id = v_mission,
      societe = app.txt(p, 'societe', 200), siren = v_siren,
      contact = app.txt(p, 'contact', 160), fonction = app.txt(p, 'fonction', 120),
      telephone = app.txt(p, 'telephone', 40), email = app.txt(p, 'email', 200),
      ville = app.txt(p, 'ville', 120), code_postal = app.txt(p, 'code_postal', 10),
      activite = app.txt(p, 'activite', 200), etape = v_etape, rappel_le = v_rappel,
      tentatives = v_tentatives, dernier_appel = coalesce(v_dernier, c.dernier_appel),
      reponses = v_reponses, notes = app.txt(p, 'notes', 4000),
      naf = case when v_naf <> '' then v_naf else c.naf end,
      creation = coalesce(v_creation, c.creation),
      signes = case when p ? 'signes' then v_signes else c.signes end,
      essais = v_essais,
      maj_le = now()
    where c.id = v_id and c.apporteur = v.user_id
    returning * into r;
  else
    if v_siren <> '' then
      select * into r from app.carnet c where c.apporteur = v.user_id and c.siren = v_siren;
      v_deja := found;
    end if;
    if not v_deja then
      -- Une entreprise prise ailleurs n'entre pas dans un second carnet tant qu'elle est suivie.
      if v_siren <> '' and v_etape in ('a_appeler', 'a_rappeler', 'interesse') then
        v_ailleurs := app.ailleurs(v_siren, v.user_id, v_mission);
        if v_ailleurs = 'opposee' then
          raise exception 'Cette entreprise a demandé à ne plus être appelée.' using errcode = 'HN002';
        elsif v_ailleurs = 'intraitable' then
          raise exception 'Cette entreprise a été jugée intraitable pour ce client : un lead serait refusé.' using errcode = 'HN004';
        elsif v_ailleurs = 'transmise' then
          raise exception 'Cette entreprise a déjà été transmise pour cette mission : un nouveau lead serait refusé.' using errcode = 'HN003';
        elsif v_ailleurs = 'suivie' then
          raise exception 'Un autre apporteur suit déjà cette entreprise. Elle redevient libre 30 jours après son dernier appel ou son rappel prévu.' using errcode = 'HN001';
        end if;
      end if;
      begin
        insert into app.carnet (apporteur, mission_id, societe, siren, contact, fonction, telephone, email,
          ville, code_postal, activite, etape, rappel_le, tentatives, dernier_appel, reponses, notes,
          naf, creation, signes, essais)
        values (v.user_id, v_mission, app.txt(p, 'societe', 200), v_siren,
          app.txt(p, 'contact', 160), app.txt(p, 'fonction', 120), app.txt(p, 'telephone', 40),
          app.txt(p, 'email', 200), app.txt(p, 'ville', 120), app.txt(p, 'code_postal', 10),
          app.txt(p, 'activite', 200), v_etape, v_rappel, v_tentatives, v_dernier, v_reponses,
          app.txt(p, 'notes', 4000), v_naf, v_creation, v_signes,
          case when v_appel is not null and v_tentatives > 0 then app.essais_plus('[]'::jsonb, v_appel = 'decroche') else '[]'::jsonb end)
        returning * into r;
        if v_appel is not null and v_tentatives > 0 then
          perform app.noter_issue(v_naf, v_appel = 'decroche');
        end if;
      exception when unique_violation then
        -- Deux ajouts simultanés de la même entreprise : le second retrouve la fiche du premier.
        select * into r from app.carnet c where c.apporteur = v.user_id and c.siren = v_siren;
        v_deja := true;
      end;
    end if;
    if v_deja then
      -- On complète ce qui manque, sans rien écraser ni compter d'appel.
      update app.carnet c set
        mission_id = coalesce(c.mission_id, v_mission),
        contact = case when c.contact = '' then app.txt(p, 'contact', 160) else c.contact end,
        fonction = case when c.fonction = '' then app.txt(p, 'fonction', 120) else c.fonction end,
        telephone = case when c.telephone = '' then app.txt(p, 'telephone', 40) else c.telephone end,
        email = case when c.email = '' then app.txt(p, 'email', 200) else c.email end,
        ville = case when c.ville = '' then app.txt(p, 'ville', 120) else c.ville end,
        code_postal = case when c.code_postal = '' then app.txt(p, 'code_postal', 10) else c.code_postal end,
        activite = case when c.activite = '' then app.txt(p, 'activite', 200) else c.activite end,
        notes = case when c.notes = '' then app.txt(p, 'notes', 4000) else c.notes end,
        naf = case when c.naf = '' then v_naf else c.naf end,
        creation = coalesce(c.creation, v_creation),
        signes = case when cardinality(c.signes) = 0 then v_signes else c.signes end
      where c.id = r.id
      returning * into r;
    end if;
  end if;
  return (to_jsonb(r) - 'apporteur') || jsonb_build_object('deja', v_deja);
end $$;

-- ---------------------------------------------------------------------------
-- 7. La qualification par le client : « intraitable », avec un motif obligatoire
-- ---------------------------------------------------------------------------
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
  if p_statut is null or p_statut not in ('recevable', 'deja_connu', 'hors_cible', 'intraitable', 'rdv_tenu', 'signe', 'perdu', 'annule') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  if p_statut = 'intraitable' and btrim(coalesce(p_motif, '')) = '' then
    raise exception 'Dites pourquoi ce lead est intraitable : l''apporteur le lira.' using errcode = '22023';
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
-- 8. La qualification par la société : idem
-- ---------------------------------------------------------------------------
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
  if v_statut not in ('recu', 'recevable', 'doublon', 'deja_connu', 'hors_cible', 'intraitable', 'rdv_tenu', 'signe', 'perdu', 'annule') then
    raise exception 'Statut invalide.' using errcode = '22023';
  end if;
  v_motif := case when p ? 'motif' then app.txt(p, 'motif', 1000) else d.motif end;
  if v_statut = 'intraitable' and v_statut <> d.statut and v_motif = '' then
    raise exception 'Dites pourquoi ce lead est intraitable : l''apporteur le lira.' using errcode = '22023';
  end if;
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

-- ---------------------------------------------------------------------------
-- 9. L'apporteur est prévenu
-- ---------------------------------------------------------------------------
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
    when 'intraitable' then 'Lead n° ' || d.numero || ' intraitable'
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

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------
revoke all on function app.questions_bloquantes(jsonb) from public;
revoke all on function app.intraitable(text, uuid) from public;
revoke all on function app.ailleurs(text, uuid, uuid) from public;
revoke all on function app.notifier_evenement() from public;
revoke all on function public.ap_deposer(jsonb) from public, anon;
grant execute on function public.ap_deposer(jsonb) to authenticated;
revoke all on function public.ap_anteriorite(uuid, text, text) from public, anon;
grant execute on function public.ap_anteriorite(uuid, text, text) to authenticated;
revoke all on function public.ap_carnet_enregistrer(jsonb) from public, anon;
grant execute on function public.ap_carnet_enregistrer(jsonb) to authenticated;
revoke all on function public.ap_client_maj_depot(uuid, text, text) from public, anon;
grant execute on function public.ap_client_maj_depot(uuid, text, text) to authenticated;
revoke all on function public.ap_admin_maj_depot(uuid, jsonb) from public, anon;
grant execute on function public.ap_admin_maj_depot(uuid, jsonb) to authenticated;
