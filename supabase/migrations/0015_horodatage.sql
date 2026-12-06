-- L'horodatage qualifié des leads.
-- Au dépôt, la base fige un relevé du lead (numéro, date, mission, apporteur, entreprise, contact) et son empreinte
-- SHA-256. La fonction « horodatage » envoie l'empreinte, jamais le relevé, à une autorité d'horodatage (RFC 3161)
-- et range ici le jeton signé qu'elle renvoie. Avec une autorité qualifiée eIDAS, la date et l'intégrité du relevé
-- sont présumées exactes (règlement eIDAS, article 41) : c'est la preuve d'antériorité de l'apporteur.
-- Rejouable sans erreur.

create table if not exists app.horodatages (
  depot_id uuid primary key references app.depots(id) on delete cascade,
  donnees text not null,              -- le relevé, au caractère près : c'est lui que l'empreinte couvre
  empreinte bytea not null,           -- SHA-256 du relevé en UTF-8
  statut text not null default 'a_faire' check (statut in ('a_faire', 'en_cours', 'fait', 'echec')),
  essais int not null default 0,
  prochain_essai timestamptz not null default now(),
  pris_le timestamptz,
  erreur text not null default '',
  jeton bytea,                        -- TimeStampToken (CMS SignedData, DER), tel que l'autorité l'a signé
  heure timestamptz,                  -- l'heure du jeton (genTime)
  autorite text not null default '',  -- le signataire du jeton
  qualifie boolean not null default false,  -- le jeton porte la déclaration de l'horodatage qualifié eIDAS
  numero_serie text not null default '',
  politique text not null default '',
  cree_le timestamptz not null default now(),
  fait_le timestamptz
);
create index if not exists horodatages_attente on app.horodatages (prochain_essai) where statut <> 'fait';
alter table app.horodatages enable row level security;
revoke all on app.horodatages from public;

-- La cadence : une autorité gratuite demande d'espacer les demandes d'un même script (15 secondes chez Sectigo).
-- On garde ici l'heure de la dernière demande, toutes exécutions de la fonction confondues.
create table if not exists app.horodatage_cadence (
  id boolean primary key default true check (id),
  dernier timestamptz not null default '-infinity'
);
insert into app.horodatage_cadence (id) values (true) on conflict (id) do nothing;
alter table app.horodatage_cadence enable row level security;
revoke all on app.horodatage_cadence from public;

-- Le relevé : un objet JSON dont la base fixe l'écriture. On garde le texte exact, pas l'objet : la preuve se
-- vérifie sur ces caractères-là. L'apporteur y figure par son identifiant, pas par son nom : le client voit le relevé.
create or replace function app.releve_depot(d app.depots)
returns text language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'registre', 'Hiranali',
    'lead', d.numero,
    'id', d.id,
    'depose_le', to_char(d.depose_le at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'mission', jsonb_build_object('id', m.id, 'titre', m.titre, 'client', c.nom),
    'apporteur', d.apporteur,
    'entreprise', jsonb_build_object('nom', d.societe, 'siren', d.siren, 'ville', d.ville),
    'contact', jsonb_build_object('nom', d.contact, 'telephone', d.telephone),
    'accord_du_prospect', d.accord_prospect
  )::text
  from app.missions m join app.clients c on c.id = m.client_id
  where m.id = d.mission_id
$$;

create or replace function app.horodatage_preparer()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_releve text;
begin
  -- L'horodatage ne doit jamais empêcher d'enregistrer un lead.
  begin
    v_releve := app.releve_depot(new);
    if v_releve is not null then
      insert into app.horodatages (depot_id, donnees, empreinte)
      values (new.id, v_releve, sha256(convert_to(v_releve, 'UTF8')))
      on conflict (depot_id) do nothing;
    end if;
  exception when others then
    raise warning 'Horodatage non préparé pour le lead % : %', new.numero, sqlerrm;
  end;
  return null;
end $$;
create or replace trigger depots_horodatage after insert on app.depots
  for each row execute function app.horodatage_preparer();

-- Les leads déjà transmis reçoivent aussi leur relevé. Leur jeton portera la date où il sera obtenu.
insert into app.horodatages (depot_id, donnees, empreinte)
select d.id, r.t, sha256(convert_to(r.t, 'UTF8'))
from app.depots d cross join lateral (select app.releve_depot(d) as t) r
where r.t is not null
on conflict (depot_id) do nothing;

-- Ce qui attend : à faire, à refaire après un échec, ou pris il y a plus de cinq minutes sans réponse.
create or replace function app.horodatage_en_attente()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from app.horodatages
  where (statut in ('a_faire', 'echec') and prochain_essai <= now())
     or (statut = 'en_cours' and pris_le < now() - interval '5 minutes')
$$;

-- --- Le serveur : la fonction « horodatage » prend un lot, puis range chaque résultat -------------------------
-- p_intervalle (secondes) > 0 : un seul lead, et seulement si la dernière demande date d'au moins p_intervalle.
-- Le verrou sur la ligne de cadence range les appels simultanés les uns derrière les autres.
create or replace function public.ap_srv_horodatage_prendre(p_limite int default 10, p_intervalle numeric default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_dernier timestamptz;
  v_limite int := greatest(1, least(coalesce(p_limite, 10), 50));
  v_cadence boolean := coalesce(p_intervalle, 0) > 0;
begin
  if v_cadence then
    select c.dernier into v_dernier from app.horodatage_cadence c where c.id for update;
    if v_dernier > now() - make_interval(secs => p_intervalle::double precision) then
      return '[]'::jsonb;
    end if;
    v_limite := 1;
  end if;
  with pris as (
    update app.horodatages h set statut = 'en_cours', pris_le = now(), essais = h.essais + 1
    where h.depot_id in (
      select x.depot_id from app.horodatages x
      where (x.statut in ('a_faire', 'echec') and x.prochain_essai <= now())
         or (x.statut = 'en_cours' and x.pris_le < now() - interval '5 minutes')
      order by x.cree_le
      limit v_limite
      for update skip locked)
    returning h.depot_id, h.empreinte, h.essais, h.cree_le)
  select jsonb_agg(jsonb_build_object('depot_id', depot_id, 'empreinte', encode(empreinte, 'hex'), 'essais', essais) order by cree_le)
  into r
  from pris;
  if v_cadence and r is not null then
    insert into app.horodatage_cadence (id, dernier) values (true, now())
    on conflict (id) do update set dernier = excluded.dernier;
  end if;
  return coalesce(r, '[]'::jsonb);
end $$;

-- p : { depot_id, jeton (base64), heure, autorite, qualifie, numero_serie, politique } quand l'autorité a signé,
--     { depot_id, erreur } sinon : on réessaie de plus en plus tard (1 min, 5 min, 30 min, 2 h, puis toutes les 12 h).
create or replace function public.ap_srv_horodatage_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  h app.horodatages;
begin
  begin
    v_id := (p ->> 'depot_id')::uuid;
  exception when others then
    raise exception 'Lead invalide.' using errcode = '22023';
  end;
  select * into h from app.horodatages where depot_id = v_id for update;
  if not found then raise exception 'Horodatage introuvable.' using errcode = 'P0002'; end if;
  if h.statut = 'fait' then return jsonb_build_object('depot_id', v_id, 'statut', 'fait'); end if;
  if coalesce(p ->> 'jeton', '') <> '' then
    if coalesce(p ->> 'heure', '') = '' then raise exception 'Heure du jeton manquante.' using errcode = '22023'; end if;
    update app.horodatages set
      statut = 'fait', jeton = decode(p ->> 'jeton', 'base64'), heure = (p ->> 'heure')::timestamptz,
      autorite = left(coalesce(p ->> 'autorite', ''), 300), qualifie = coalesce((p ->> 'qualifie')::boolean, false),
      numero_serie = left(coalesce(p ->> 'numero_serie', ''), 100), politique = left(coalesce(p ->> 'politique', ''), 100),
      erreur = '', fait_le = now()
    where depot_id = v_id;
    return jsonb_build_object('depot_id', v_id, 'statut', 'fait');
  end if;
  update app.horodatages set
    statut = 'echec', erreur = left(coalesce(nullif(p ->> 'erreur', ''), 'Échec sans précision.'), 500),
    prochain_essai = now() + case
      when h.essais <= 1 then interval '1 minute' when h.essais = 2 then interval '5 minutes'
      when h.essais = 3 then interval '30 minutes' when h.essais = 4 then interval '2 hours' else interval '12 hours' end
  where depot_id = v_id;
  return jsonb_build_object('depot_id', v_id, 'statut', 'echec');
end $$;

-- --- La lecture : qui voit le lead voit sa preuve -----------------------------------------------------------
create or replace function app.depot_visible(p_id uuid, v app.profils)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app.depots d join app.missions m on m.id = d.mission_id
    where d.id = p_id
      and ((v.role = 'admin')
        or (v.role = 'apporteur' and d.apporteur = v.user_id)
        or (v.role = 'client' and m.client_id = v.client_id and d.statut <> 'doublon')))
$$;

create or replace function app.horodatage_resume(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('statut', h.statut, 'heure', h.heure, 'autorite', h.autorite, 'qualifie', h.qualifie,
    'numero_serie', h.numero_serie, 'prochain_essai', case when h.statut = 'echec' then h.prochain_essai end)
  from app.horodatages h where h.depot_id = p_id
$$;

create or replace function public.ap_horodatage(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  if not app.depot_visible(p_id, v) then raise exception 'Lead introuvable.' using errcode = 'P0002'; end if;
  return app.horodatage_resume(p_id);
end $$;

-- La preuve à télécharger : le relevé exact, son empreinte et le jeton de l'autorité.
create or replace function public.ap_preuve(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
  r jsonb;
begin
  v := app.exiger(array['admin', 'apporteur', 'client']);
  if not app.depot_visible(p_id, v) then raise exception 'Lead introuvable.' using errcode = 'P0002'; end if;
  select jsonb_build_object(
    'lead', d.numero, 'depose_le', d.depose_le, 'donnees', h.donnees, 'empreinte', encode(h.empreinte, 'hex'),
    'statut', h.statut, 'heure', h.heure, 'autorite', h.autorite, 'qualifie', h.qualifie,
    'numero_serie', h.numero_serie, 'politique', h.politique,
    'jeton', case when h.jeton is not null then replace(encode(h.jeton, 'base64'), E'\n', '') end)
  into r
  from app.depots d join app.horodatages h on h.depot_id = d.id
  where d.id = p_id;
  if r is null then raise exception 'Pas encore de preuve pour ce lead.' using errcode = 'P0002'; end if;
  return r;
end $$;

-- La vitrine ne parle d'horodatage qualifié que si le dernier jeton obtenu l'est vraiment.
create or replace function public.ap_horodatage_actif()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select h.qualifie from app.horodatages h where h.statut = 'fait' order by h.fait_le desc limit 1), false)
$$;

-- --- Les listes de leads donnent l'état de la preuve ----------------------------------------------------------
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
      'horodatage', app.horodatage_resume(d.id),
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
      'horodatage', app.horodatage_resume(d.id),
      'evenements', (select coalesce(jsonb_agg(jsonb_build_object('le', e.le, 'statut', e.statut, 'motif', e.motif) order by e.le), '[]'::jsonb)
                     from app.evenements e where e.depot_id = d.id)
    ) order by d.depose_le desc)
    from app.depots d join app.missions m on m.id = d.mission_id
    where m.client_id = v.client_id and d.statut <> 'doublon'
  ), '[]'::jsonb);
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
        'horodatage', app.horodatage_resume(d.id),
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

-- --- Droits : Supabase donne EXECUTE à tous par défaut, on le reprend ---------------------------------------
revoke all on function app.releve_depot(app.depots) from public;
revoke all on function app.horodatage_preparer() from public;
revoke all on function app.horodatage_en_attente() from public;
revoke all on function app.depot_visible(uuid, app.profils) from public;
revoke all on function app.horodatage_resume(uuid) from public;
revoke all on function public.ap_srv_horodatage_prendre(int, numeric) from public, anon, authenticated;
grant execute on function public.ap_srv_horodatage_prendre(int, numeric) to service_role;
revoke all on function public.ap_srv_horodatage_enregistrer(jsonb) from public, anon, authenticated;
grant execute on function public.ap_srv_horodatage_enregistrer(jsonb) to service_role;
revoke all on function public.ap_horodatage(uuid) from public, anon;
grant execute on function public.ap_horodatage(uuid) to authenticated;
revoke all on function public.ap_preuve(uuid) from public, anon;
grant execute on function public.ap_preuve(uuid) to authenticated;
revoke all on function public.ap_horodatage_actif() from public;
grant execute on function public.ap_horodatage_actif() to anon, authenticated, service_role;
revoke all on function public.ap_mes_depots() from public, anon;
grant execute on function public.ap_mes_depots() to authenticated;
revoke all on function public.ap_client_depots() from public, anon;
grant execute on function public.ap_client_depots() to authenticated;
revoke all on function public.ap_admin_depots(date) from public, anon;
grant execute on function public.ap_admin_depots(date) to authenticated;
