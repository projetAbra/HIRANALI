-- Le numéro d'une entreprise du carnet, lu sur Google Maps au moment où l'apporteur le demande (fonction « numero »).
--
-- La base ne garde ni le numéro ni la fiche Google : les règles de Google l'interdisent. Elle garde l'issue de chaque
-- recherche (trouvé, à vérifier, sans numéro, introuvable...) et sa date, pour deux usages seulement :
--  * les limites, qui protègent la facture Google : par mois (1 000 lectures, la part gratuite de Google, par défaut),
--    par jour pour la plateforme et par jour pour chaque apporteur ;
--  * les totaux du mois pour la société, sans aucun détail par apporteur.
-- Le mois est celui de Google : sa part gratuite repart le 1er à minuit, heure du Pacifique (9 h à Paris).
-- Une recherche ne reste rattachée à l'apporteur que deux jours, le temps de la limite par personne.
--
-- Une entreprise notée « ne plus appeler » dans un carnet n'a plus de numéro pour personne : la base le vérifie
-- dans tous les carnets, sans dire qui l'a noté.
--
-- Qui voit le bouton : personne au départ. La société coche les apporteurs, ou les ouvre tous, dans Réglages.
-- La clé Google se colle aussi dans Réglages : elle reste dans la base, que seule la fonction lit ; l'écran n'en
-- montre que les quatre derniers caractères. Un secret GOOGLE_PLACES_CLE posé dans Supabase passe avant elle.
-- Rejouable sans erreur.

create table if not exists app.numeros_recherches (
  id bigint generated always as identity primary key,
  le timestamptz not null default now(),
  apporteur uuid references app.profils(user_id) on delete set null,
  resultat text not null default 'en_cours'
    check (resultat in ('en_cours', 'trouve', 'a_verifier', 'sans_numero', 'introuvable', 'fermee', 'opposee', 'plafond', 'erreur')),
  google boolean not null default false,   -- la recherche est allée jusqu'à Google
  facture boolean not null default false   -- une lecture de fiche facturée par Google (Place Details Enterprise)
);
create index if not exists numeros_recherches_le on app.numeros_recherches (le);
alter table app.numeros_recherches enable row level security;
revoke all on app.numeros_recherches from public;

-- Les réglages : la clé (si elle n'est pas dans les secrets) et qui voit le bouton. Personne par défaut.
insert into app.reglages (cle, valeur) values ('numeros', '{"cle": "", "cle_le": null, "tous": false, "comptes": []}'::jsonb)
on conflict (cle) do nothing;

-- L'accès d'un compte : un apporteur actif, coché par la société, ou tous les apporteurs si elle les a ouverts.
create or replace function app.numeros_acces(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.profils p where p.user_id = p_user and p.role = 'apporteur' and p.statut = 'actif')
     and coalesce((select coalesce((r.valeur ->> 'tous')::boolean, false) or coalesce(r.valeur -> 'comptes', '[]'::jsonb) ? p_user::text
                   from app.reglages r where r.cle = 'numeros'), false)
$$;

-- Pour la fonction seulement : la clé posée dans Hiranali, et si l'appelant a le bouton.
create or replace function public.ap_srv_numero_etat(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'cle', coalesce((select r.valeur ->> 'cle' from app.reglages r where r.cle = 'numeros'), ''),
    'acces', app.numeros_acces(p_user))
$$;

-- Les entreprises qui ne veulent plus être appelées, cherchées dans tous les carnets.
create index if not exists carnet_ne_plus_appeler on app.carnet (siren) where etape = 'ne_plus_appeler' and siren <> '';

-- Le début du mois de facturation de Google : le 1er à minuit, heure du Pacifique.
create or replace function app.numeros_mois_google()
returns timestamptz language sql stable set search_path = '' as $$
  select date_trunc('month', now(), 'America/Los_Angeles')
$$;

-- Avant d'interroger Google : la personne, la fiche, l'opposition, les limites.
-- La recherche est inscrite tout de suite (« en_cours ») pour que deux demandes simultanées ne dépassent pas la limite.
create or replace function public.ap_srv_numero_preparer(p_user uuid, p_fiche uuid, p_plafond_jour int, p_plafond_apporteur int, p_plafond_mois int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  f app.carnet;
  v_depuis timestamptz := date_trunc('day', now(), 'Europe/Paris');
  v_mois timestamptz := app.numeros_mois_google();
  v_lectures int;
  v_total int;
  v_moi int;
  v_id bigint;
begin
  select * into v from app.profils where user_id = p_user;
  if not found or v.statut <> 'actif' or v.role <> 'apporteur' then
    return jsonb_build_object('refus', 'role');
  end if;
  if not app.numeros_acces(p_user) then
    return jsonb_build_object('refus', 'acces');
  end if;
  select * into f from app.carnet where id = p_fiche and apporteur = p_user;
  if not found then
    return jsonb_build_object('refus', 'fiche');
  end if;
  if f.etape = 'ne_plus_appeler' or (f.siren <> '' and exists (
      select 1 from app.carnet c where c.siren = f.siren and c.siren <> '' and c.etape = 'ne_plus_appeler')) then
    insert into app.numeros_recherches (apporteur, resultat) values (p_user, 'opposee');
    return jsonb_build_object('refus', 'opposee');
  end if;

  perform pg_advisory_xact_lock(hashtext('app.numeros_recherches'));
  -- Le mois d'abord : une lecture en cours compte, elle sera peut-être facturée.
  select count(*) into v_lectures from app.numeros_recherches r
   where r.le >= v_mois and (r.facture or r.resultat = 'en_cours');
  if v_lectures >= greatest(coalesce(p_plafond_mois, 1000), 0) then
    insert into app.numeros_recherches (apporteur, resultat) values (p_user, 'plafond');
    return jsonb_build_object('refus', 'plafond_mois', 'plafond', coalesce(p_plafond_mois, 1000),
      'reprise', (date_trunc('month', now() at time zone 'America/Los_Angeles') + interval '1 month') at time zone 'America/Los_Angeles');
  end if;
  select count(*) filter (where r.google or r.resultat = 'en_cours'),
         count(*) filter (where (r.google or r.resultat = 'en_cours') and r.apporteur = p_user)
    into v_total, v_moi
    from app.numeros_recherches r where r.le >= v_depuis;
  if v_moi >= greatest(coalesce(p_plafond_apporteur, 20), 0) then
    insert into app.numeros_recherches (apporteur, resultat) values (p_user, 'plafond');
    return jsonb_build_object('refus', 'plafond_apporteur', 'plafond', coalesce(p_plafond_apporteur, 20));
  end if;
  if v_total >= greatest(coalesce(p_plafond_jour, 50), 0) then
    insert into app.numeros_recherches (apporteur, resultat) values (p_user, 'plafond');
    return jsonb_build_object('refus', 'plafond', 'plafond', coalesce(p_plafond_jour, 50));
  end if;

  insert into app.numeros_recherches (apporteur) values (p_user) returning id into v_id;
  return jsonb_build_object('recherche', v_id, 'societe', f.societe, 'siren', f.siren, 'ville', f.ville,
    'code_postal', f.code_postal, 'activite', f.activite, 'contact', f.contact);
end $$;

-- Après : l'issue seulement. Jamais le numéro, jamais l'identifiant de la fiche Google.
create or replace function public.ap_srv_numero_noter(p_recherche bigint, p_resultat text, p_google boolean, p_facture boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_resultat is null or p_resultat not in ('trouve', 'a_verifier', 'sans_numero', 'introuvable', 'fermee', 'opposee', 'erreur') then
    raise exception 'Issue inconnue.' using errcode = '22023';
  end if;
  update app.numeros_recherches
     set resultat = p_resultat, google = coalesce(p_google, false), facture = coalesce(p_facture, false)
   where id = p_recherche and resultat = 'en_cours';
  -- Passé deux jours, la limite par personne n'a plus besoin de savoir qui a cherché.
  update app.numeros_recherches set apporteur = null where apporteur is not null and le < now() - interval '2 days';
end $$;

-- Pour la société : les totaux du mois de Google en cours, rien par apporteur. Le coût estimé ne va qu'aux droits complets.
-- Google offre 1 000 lectures par mois (Place Details Enterprise), puis 20 dollars les 1 000 jusqu'à 100 000.
create or replace function public.ap_admin_numeros()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
  v_mois timestamptz := app.numeros_mois_google();
  v_jour timestamptz := date_trunc('day', now(), 'Europe/Paris');
  o jsonb;
begin
  v := app.exiger(array['admin']);
  select jsonb_build_object(
      'mois', to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM'),
      'reprise', (date_trunc('month', now() at time zone 'America/Los_Angeles') + interval '1 month') at time zone 'America/Los_Angeles',
      'recherches', count(*) filter (where r.google),
      'facturees', count(*) filter (where r.facture),
      'trouves', count(*) filter (where r.resultat = 'trouve'),
      'a_verifier', count(*) filter (where r.resultat = 'a_verifier'),
      'sans_numero', count(*) filter (where r.resultat = 'sans_numero'),
      'introuvables', count(*) filter (where r.resultat = 'introuvable'),
      'fermees', count(*) filter (where r.resultat = 'fermee'),
      'refusees', count(*) filter (where r.resultat in ('opposee', 'plafond')),
      'erreurs', count(*) filter (where r.resultat = 'erreur' or (r.resultat = 'en_cours' and r.le < now() - interval '2 minutes')),
      'aujourdhui', count(*) filter (where r.le >= v_jour and (r.google or r.resultat = 'en_cours')))
    into o
    from app.numeros_recherches r where r.le >= v_mois;
  if v.droit = 'complet' then
    o := o || jsonb_build_object('cout_estime_usd', round(greatest((o ->> 'facturees')::int - 1000, 0) * 0.020, 2));
  end if;
  return o;
end $$;

-- Réglages, pour les droits complets : la clé (jamais rendue en entier) et qui voit le bouton.
create or replace function public.ap_admin_numeros_reglages()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
  r jsonb;
begin
  v := app.exiger_droit(array['complet']);
  select valeur into r from app.reglages where cle = 'numeros';
  r := coalesce(r, '{}'::jsonb);
  return jsonb_build_object(
    'cle_posee', coalesce(r ->> 'cle', '') <> '',
    'cle_fin', right(coalesce(r ->> 'cle', ''), 4),
    'cle_le', r -> 'cle_le',
    'tous', coalesce((r ->> 'tous')::boolean, false),
    'comptes', coalesce(r -> 'comptes', '[]'::jsonb),
    'apporteurs', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'nom', coalesce(nullif(p.nom, ''), p.email),
        'email', p.email, 'statut', p.statut) order by coalesce(nullif(p.nom, ''), p.email))
      from app.profils p where p.role = 'apporteur'), '[]'::jsonb));
end $$;

create or replace function public.ap_admin_numeros_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r jsonb;
  v_cle text;
  v_comptes jsonb;
begin
  v := app.exiger_droit(array['complet']);
  select valeur into r from app.reglages where cle = 'numeros';
  r := coalesce(r, '{"cle": "", "cle_le": null, "tous": false, "comptes": []}'::jsonb);
  if p ? 'cle' then
    v_cle := btrim(coalesce(p ->> 'cle', ''));
    if v_cle <> '' and v_cle !~ '^AIza[0-9A-Za-z_-]{35}$' then
      raise exception 'Cette clé ne ressemble pas à une clé Google : elle commence par AIza et compte 39 caractères.' using errcode = '22023';
    end if;
    r := r || jsonb_build_object('cle', v_cle, 'cle_le', case when v_cle = '' then null else now() end);
  end if;
  if p ? 'tous' then
    r := r || jsonb_build_object('tous', coalesce((p ->> 'tous')::boolean, false));
  end if;
  if jsonb_typeof(p -> 'comptes') = 'array' then
    select coalesce(jsonb_agg(distinct pr.user_id::text), '[]'::jsonb) into v_comptes
      from jsonb_array_elements_text(p -> 'comptes') e
      join app.profils pr on pr.user_id::text = e and pr.role = 'apporteur';
    r := r || jsonb_build_object('comptes', v_comptes);
  end if;
  insert into app.reglages (cle, valeur) values ('numeros', r)
    on conflict (cle) do update set valeur = excluded.valeur, maj_le = now();
  return public.ap_admin_numeros_reglages();
end $$;

-- --- Droits : Supabase donne EXECUTE à tous par défaut, on le reprend ---------------------------------------
revoke all on function app.numeros_mois_google() from public;
revoke all on function app.numeros_acces(uuid) from public;
revoke all on function public.ap_srv_numero_etat(uuid) from public, anon, authenticated;
grant execute on function public.ap_srv_numero_etat(uuid) to service_role;
revoke all on function public.ap_admin_numeros_reglages() from public, anon;
grant execute on function public.ap_admin_numeros_reglages() to authenticated;
revoke all on function public.ap_admin_numeros_enregistrer(jsonb) from public, anon;
grant execute on function public.ap_admin_numeros_enregistrer(jsonb) to authenticated;
revoke all on function public.ap_srv_numero_preparer(uuid, uuid, int, int, int) from public, anon, authenticated;
grant execute on function public.ap_srv_numero_preparer(uuid, uuid, int, int, int) to service_role;
revoke all on function public.ap_srv_numero_noter(bigint, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.ap_srv_numero_noter(bigint, text, boolean, boolean) to service_role;
revoke all on function public.ap_admin_numeros() from public, anon;
grant execute on function public.ap_admin_numeros() to authenticated;
