-- 0018 : une entreprise suivie par un seul apporteur à la fois, la fenêtre de l'offre réservée aux jeunes
-- entreprises, une file d'appels qui apprend des issues, les recommandations. Rejouable sans effet.

-- ---------------------------------------------------------------------------
-- 1. Ce que le carnet garde de l'entreprise : son activité (code NAF), sa date de création, les signes repérés
--    à la recherche (enseigne, salariés, local récent) et l'historique court des essais (date et issue).
-- ---------------------------------------------------------------------------
alter table app.carnet
  add column if not exists naf text not null default '' check (naf = '' or naf ~ '^\d{2}\.\d{2}[A-Z]$'),
  add column if not exists creation date,
  add column if not exists signes text[] not null default '{}',
  add column if not exists essais jsonb not null default '[]'::jsonb check (jsonb_typeof(essais) = 'array');
create index if not exists carnet_siren on app.carnet (siren) where siren <> '';

-- Les fiches ajoutées depuis la recherche portent leur date de création dans les notes : « Créée le 5 oct. 2026. »
update app.carnet c set creation = make_date(x.m[3]::int,
    array_position(array['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'], x.m[2]),
    x.m[1]::int)
from (
  select id, regexp_match(notes, 'Créée le (\d{1,2}) (janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc)\.? (\d{4})') as m
  from app.carnet where creation is null
) x
where c.id = x.id and x.m is not null;

-- ---------------------------------------------------------------------------
-- 2. L'offre d'une mission réservée aux jeunes entreprises : jusqu'à quel âge, en mois (24 pour « moins de deux ans »).
-- ---------------------------------------------------------------------------
alter table app.missions
  add column if not exists offre_age_max_mois int check (offre_age_max_mois between 1 and 120);
update app.missions set offre_age_max_mois = 24
where offre_age_max_mois is null and titre = 'TPE/PME : télécoms Orange Business';

-- ---------------------------------------------------------------------------
-- 3. Les issues d'appel, sans personne ni entreprise : le secteur (section NAF), l'heure de Paris, décroché ou non.
--    Elles servent à ranger la file : d'abord les secteurs qui décrochent le mieux à l'heure où l'on appelle.
-- ---------------------------------------------------------------------------
create table if not exists app.appels_issues (
  id bigint generated always as identity primary key,
  le timestamptz not null default now(),
  section text not null default '' check (section ~ '^[A-U]?$'),
  heure smallint not null check (heure between 0 and 23),
  decroche boolean not null
);
alter table app.appels_issues enable row level security;
revoke all on app.appels_issues from public, anon, authenticated;
create index if not exists appels_issues_le on app.appels_issues (le);

-- La section NAF d'un code d'activité : 43.32A est dans la construction (F).
create or replace function app.section_naf(p_naf text)
returns text language sql immutable set search_path = '' as $$
  select case when coalesce(p_naf, '') !~ '^\d{2}' then '' else coalesce((
    select t.s from (values (1, 3, 'A'), (5, 9, 'B'), (10, 33, 'C'), (35, 35, 'D'), (36, 39, 'E'), (41, 43, 'F'),
      (45, 47, 'G'), (49, 53, 'H'), (55, 56, 'I'), (58, 63, 'J'), (64, 66, 'K'), (68, 68, 'L'), (69, 75, 'M'),
      (77, 82, 'N'), (84, 84, 'O'), (85, 85, 'P'), (86, 88, 'Q'), (90, 93, 'R'), (94, 96, 'S'), (97, 98, 'T'), (99, 99, 'U'))
      as t(de, a, s)
    where left(p_naf, 2)::int between t.de and t.a), '') end
$$;

-- Un essai de plus dans l'historique de la fiche : on n'en garde que les 20 derniers.
create or replace function app.essais_plus(p_essais jsonb, p_ok boolean)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v jsonb := coalesce(p_essais, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('le', now(), 'ok', p_ok));
begin
  if jsonb_array_length(v) > 20 then
    v := (select jsonb_agg(e order by i) from jsonb_array_elements(v) with ordinality as t(e, i)
          where i > jsonb_array_length(v) - 20);
  end if;
  return v;
end $$;

-- L'issue d'un appel, pour la statistique commune.
create or replace function app.noter_issue(p_naf text, p_decroche boolean)
returns void language sql security definer set search_path = '' as $$
  insert into app.appels_issues (section, heure, decroche)
  values (app.section_naf(p_naf), extract(hour from (now() at time zone 'Europe/Paris'))::int, p_decroche);
$$;

-- Les taux de décroché des six derniers mois, par secteur et par heure. Aucune personne, aucune entreprise.
create or replace function public.ap_appels_taux()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur', 'admin']);
  return coalesce((
    select jsonb_agg(jsonb_build_object('s', x.section, 'h', x.heure, 'n', x.n, 'd', x.d) order by x.section, x.heure)
    from (
      select i.section, i.heure, count(*)::int as n, (count(*) filter (where i.decroche))::int as d
      from app.appels_issues i where i.le > now() - interval '180 days'
      group by i.section, i.heure
    ) x
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Une entreprise suivie ailleurs, vue par un apporteur qui ne sait jamais par qui :
--    opposee  : quelqu'un a noté « ne plus appeler » (pour tous, sans limite de temps) ;
--    transmise : un lead de cette mission est encore dans son antériorité ;
--    suivie   : un autre apporteur actif l'a appelée depuis moins de 30 jours, ou lui doit un rappel
--               (jusqu'à 30 jours après la date prévue).
-- ---------------------------------------------------------------------------
create or replace function app.ailleurs(p_siren text, p_user uuid, p_mission uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when coalesce(p_siren, '') = '' then null
    when exists (select 1 from app.carnet c where c.siren = p_siren and c.apporteur <> p_user and c.etape = 'ne_plus_appeler') then 'opposee'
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

-- Les entreprises d'une recherche déjà prises ailleurs : { siren: état }, seulement celles qui le sont.
create or replace function public.ap_suivies(p_sirens text[], p_mission uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  if coalesce(array_length(p_sirens, 1), 0) > 2000 then
    raise exception 'Trop d''entreprises à la fois.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_object_agg(y.s, y.e) from (
      select t.s, app.ailleurs(t.s, v.user_id, p_mission) as e
      from (select distinct app.siren(x) as s from unnest(p_sirens) as x) t
      where t.s <> ''
    ) y where y.e is not null
  ), '{}'::jsonb);
end $$;

-- Le carnet dit, pour chaque fiche encore à appeler ou à rappeler, si l'entreprise est prise ailleurs.
-- Une fiche que l'apporteur suit lui-même (appel récent ou rappel prévu) n'est pas marquée « suivie » :
-- il est déjà en relation avec la personne.
create or replace function public.ap_carnet()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['apporteur']);
  return coalesce((
    select jsonb_agg((to_jsonb(c) - 'apporteur') || jsonb_build_object('ailleurs',
      case when c.etape in ('a_appeler', 'a_rappeler') then (
        select case when x.a = 'suivie' and (c.dernier_appel > now() - interval '30 days'
            or (c.etape = 'a_rappeler' and c.rappel_le > now() - interval '30 days')) then null else x.a end
        from (select app.ailleurs(c.siren, c.apporteur, c.mission_id) as a) x)
      end) order by c.maj_le desc)
    from app.carnet c where c.apporteur = v.user_id
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- 5. L'écriture d'une fiche : les nouveaux champs, l'issue de l'appel, et le refus d'une entreprise prise ailleurs.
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
-- 6. Les missions : l'âge maximal de l'offre, lu par les apporteurs et réglé par la société.
-- ---------------------------------------------------------------------------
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
      'offre_age_max_mois', m.offre_age_max_mois,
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
  v_age int;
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
  v_age := nullif(p ->> 'offre_age_max_mois', '')::int;
  if v_age is not null and (v_age < 1 or v_age > 120) then
    raise exception 'L''âge maximal de l''offre va de 1 à 120 mois.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into app.missions (client_id, titre, resume, secteur, zone, cible, recevable, interdits, presentation,
      remuneration, anteriorite_mois, questions, trame, objections, actif, ordre, rappel_heures, engagement_mois_max,
      offre_age_max_mois)
    values (v_client, app.txt(p, 'titre', 160), app.txt(p, 'resume', 600), app.txt(p, 'secteur', 120),
      app.txt(p, 'zone', 300), app.txt(p, 'cible', 4000), app.txt(p, 'recevable', 4000),
      app.txt(p, 'interdits', 4000), app.txt(p, 'presentation', 2000), app.txt(p, 'remuneration', 2000),
      greatest(0, least(60, coalesce(nullif(p ->> 'anteriorite_mois', '')::int, 12))),
      app.liste_valide(p, 'questions'), app.liste_valide(p, 'trame'), app.liste_valide(p, 'objections'),
      coalesce((p ->> 'actif')::boolean, true), coalesce(nullif(p ->> 'ordre', '')::int, 0),
      greatest(1, least(720, coalesce(nullif(p ->> 'rappel_heures', '')::int, 72))), v_eng, v_age)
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
      offre_age_max_mois = case when p ? 'offre_age_max_mois' then v_age else offre_age_max_mois end,
      maj_le = now()
    where id = v_id
    returning * into r;
    if not found then
      raise exception 'Mission introuvable.';
    end if;
  end if;
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------
revoke all on function app.section_naf(text) from public;
revoke all on function app.essais_plus(jsonb, boolean) from public;
revoke all on function app.noter_issue(text, boolean) from public;
revoke all on function app.ailleurs(text, uuid, uuid) from public;
revoke all on function public.ap_appels_taux() from public, anon;
grant execute on function public.ap_appels_taux() to authenticated;
revoke all on function public.ap_suivies(text[], uuid) from public, anon;
grant execute on function public.ap_suivies(text[], uuid) to authenticated;
revoke all on function public.ap_carnet() from public, anon;
grant execute on function public.ap_carnet() to authenticated;
revoke all on function public.ap_carnet_enregistrer(jsonb) from public, anon;
grant execute on function public.ap_carnet_enregistrer(jsonb) to authenticated;
revoke all on function public.ap_missions() from public, anon;
grant execute on function public.ap_missions() to authenticated;
revoke all on function public.ap_admin_mission_enregistrer(jsonb) from public, anon;
grant execute on function public.ap_admin_mission_enregistrer(jsonb) to authenticated;
