-- 0007 : l'apporteur ne fixe plus de rendez-vous, il note quand le prospect veut être rappelé.
-- Les apporteurs n'ont pas l'agenda des conseillers : chaque lead est un rappel, au moment choisi par le prospect,
-- et le client s'engage à rappeler dans un délai fixé par mission (72 heures par défaut).
-- Une mission peut aussi exiger de savoir si le prospect est engagé chez un concurrent : s'il lui reste
-- trop de mois d'engagement (6 pour la mission télécoms), le lead est refusé et l'apporteur le note à rappeler plus tard.
-- Les anciens leads « rendez-vous » restent lisibles. Rejouable sans effet.

alter table app.missions
  add column if not exists rappel_heures int not null default 72 check (rappel_heures between 1 and 720),
  add column if not exists engagement_mois_max int check (engagement_mois_max between 1 and 60);

alter table app.depots
  add column if not exists concurrent text not null default '' check (concurrent in ('', 'non', 'oui', 'inconnu')),
  add column if not exists fin_engagement date,
  add column if not exists rappel_avant timestamptz;

-- Mois d'engagement restants, au mois près : de décembre 2026 à juin 2027, il reste 6 mois.
create or replace function app.mois_restants(p_fin date)
returns int language sql stable set search_path = '' as $$
  select ((extract(year from p_fin) * 12 + extract(month from p_fin))
        - (extract(year from (now() at time zone 'Europe/Paris')) * 12 + extract(month from (now() at time zone 'Europe/Paris'))))::int
$$;

-- « 2027-06 » ou « 2027-06-15 » : le premier jour du mois. Null si vide, erreur si illisible.
create or replace function app.mois_fin(p_txt text)
returns date language plpgsql stable set search_path = '' as $$
declare
  v_txt text := btrim(coalesce(p_txt, ''));
  v_d date;
begin
  if v_txt = '' then
    return null;
  end if;
  begin
    if v_txt ~ '^\d{4}-\d{2}$' then
      v_d := (v_txt || '-01')::date;
    else
      v_d := v_txt::date;
    end if;
  exception when others then
    raise exception 'Date de fin d''engagement illisible.' using errcode = '22023';
  end;
  v_d := date_trunc('month', v_d)::date;
  if v_d < (now() at time zone 'Europe/Paris')::date - interval '10 years' or v_d > (now() at time zone 'Europe/Paris')::date + interval '10 years' then
    raise exception 'Date de fin d''engagement invraisemblable.' using errcode = '22023';
  end if;
  return v_d;
end $$;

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
    accord_prospect, statut, anteriorite_de, concurrent, fin_engagement, rappel_avant)
  values (m.id, v.user_id, v_carnet, 'rappel', null, null,
    app.txt(p, 'creneaux', 500), app.txt(p, 'societe', 200), v_siren, app.txt(p, 'contact', 160),
    app.txt(p, 'fonction', 120), app.txt(p, 'telephone', 40), app.txt(p, 'email', 200),
    app.txt(p, 'adresse', 300), app.txt(p, 'code_postal', 10), app.txt(p, 'ville', 120),
    app.txt(p, 'activite', 200), app.txt(p, 'besoin', 2000), v_reponses, app.txt(p, 'commentaire', 2000),
    true, v_statut, v_ant, v_conc, v_fin, now() + make_interval(hours => m.rappel_heures))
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
      'creneaux', d.creneaux, 'rappel_avant', d.rappel_avant, 'concurrent', d.concurrent, 'fin_engagement', d.fin_engagement,
      'societe', d.societe, 'siren', d.siren, 'contact', d.contact,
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
      'creneaux', d.creneaux, 'rappel_avant', d.rappel_avant, 'concurrent', d.concurrent, 'fin_engagement', d.fin_engagement,
      'societe', d.societe, 'siren', d.siren, 'contact', d.contact,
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
      'rappel_heures', m.rappel_heures, 'engagement_mois_max', m.engagement_mois_max,
      'questions', m.questions, 'trame', m.trame, 'objections', m.objections,
      'client', c.nom, 'actif', m.actif
    ) order by m.ordre, m.titre)
    from app.missions m join app.clients c on c.id = m.client_id
    where (v.role = 'client' and m.client_id = v.client_id)
       or (v.role = 'admin' and m.actif and c.actif)
       or (v.role = 'apporteur' and m.actif and c.actif and (v.missions is null or m.id = any (v.missions)))
  ), '[]'::jsonb);
end $$;

create or replace function public.ap_admin_mission_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.missions;
  v_id uuid;
  v_client uuid;
  v_eng int;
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
  v_eng := nullif(p ->> 'engagement_mois_max', '')::int;
  if v_eng is not null and (v_eng < 1 or v_eng > 60) then
    raise exception 'L''engagement restant maximal va de 1 à 60 mois.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into app.missions (client_id, titre, resume, secteur, zone, cible, recevable, interdits, presentation,
      remuneration, anteriorite_mois, questions, trame, objections, actif, ordre, rappel_heures, engagement_mois_max)
    values (v_client, app.txt(p, 'titre', 160), app.txt(p, 'resume', 600), app.txt(p, 'secteur', 120),
      app.txt(p, 'zone', 300), app.txt(p, 'cible', 4000), app.txt(p, 'recevable', 4000),
      app.txt(p, 'interdits', 4000), app.txt(p, 'presentation', 2000), app.txt(p, 'remuneration', 2000),
      greatest(0, least(60, coalesce(nullif(p ->> 'anteriorite_mois', '')::int, 12))),
      app.liste_valide(p, 'questions'), app.liste_valide(p, 'trame'), app.liste_valide(p, 'objections'),
      coalesce((p ->> 'actif')::boolean, true), coalesce(nullif(p ->> 'ordre', '')::int, 0),
      greatest(1, least(720, coalesce(nullif(p ->> 'rappel_heures', '')::int, 72))), v_eng)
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
      rappel_heures = greatest(1, least(720, coalesce(nullif(p ->> 'rappel_heures', '')::int, rappel_heures))),
      engagement_mois_max = case when p ? 'engagement_mois_max' then v_eng else engagement_mois_max end,
      maj_le = now()
    where id = v_id
    returning * into r;
    if not found then
      raise exception 'Mission introuvable.';
    end if;
  end if;
  return to_jsonb(r);
end $$;
