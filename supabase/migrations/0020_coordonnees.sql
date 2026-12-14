-- Compléter le téléphone et le site des entreprises du radar par Google Maps, via Outscraper (fonction « coordonnees »).
--
-- Outscraper facture chaque fiche Google qu'il rend : 500 gratuites par mois, puis 3 dollars les 1 000. La base garde
-- seulement les lots demandés (combien d'entreprises, combien de fiches rendues, combien retenues), jamais une
-- entreprise ni un numéro, pour deux usages :
--  * les limites : par mois pour toute la plateforme (500 par défaut, la part gratuite), par jour pour chaque apporteur ;
--  * les totaux du mois pour la société.
-- Un lot en cours compte pour ce qu'il demande ; un lot fini, pour ce qu'Outscraper a rendu (ce qui est facturé).
-- Un lot ne reste rattaché à l'apporteur que deux jours, le temps de la limite par personne.
-- Qui : les mêmes apporteurs que le numéro automatique (Réglages, app.numeros_acces). La clé : secret OUTSCRAPER_CLE.
-- Rejouable sans erreur.

create table if not exists app.coordonnees_lots (
  id bigint generated always as identity primary key,
  le timestamptz not null default now(),
  apporteur uuid references app.profils(user_id) on delete set null,
  demandees int not null check (demandees between 1 and 50),
  rendues int check (rendues >= 0),
  retenues int check (retenues >= 0),
  statut text not null default 'en_cours' check (statut in ('en_cours', 'fait', 'erreur'))
);
create index if not exists coordonnees_lots_le on app.coordonnees_lots (le);
alter table app.coordonnees_lots enable row level security;
revoke all on app.coordonnees_lots from public;

-- Ce qu'un lot compte dans les limites.
create or replace function app.coordonnees_compte(l app.coordonnees_lots)
returns int language sql immutable set search_path = '' as $$
  select case when l.statut = 'en_cours' then l.demandees else coalesce(l.rendues, 0) end
$$;

-- Pour la fonction seulement : l'accès de l'appelant et ce que le mois a déjà consommé.
create or replace function public.ap_srv_coordonnees_etat(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'acces', app.numeros_acces(p_user),
    'utilisees_mois', coalesce((select sum(app.coordonnees_compte(l)) from app.coordonnees_lots l
                                where l.le >= date_trunc('month', now(), 'UTC')), 0))
$$;

-- Avant d'appeler Outscraper : la personne, l'accès, les limites. Le lot est inscrit tout de suite (« en_cours »)
-- pour que deux demandes simultanées ne dépassent pas la limite. Il peut être plus petit que demandé.
create or replace function public.ap_srv_coordonnees_preparer(p_user uuid, p_nombre int, p_plafond_mois int, p_plafond_jour int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  v_plafond_mois int := greatest(coalesce(p_plafond_mois, 500), 0);
  v_plafond_jour int := greatest(coalesce(p_plafond_jour, 200), 0);
  v_mois int;
  v_jour int;
  v_n int;
  v_id bigint;
begin
  select * into v from app.profils where user_id = p_user;
  if not found or v.statut <> 'actif' or v.role <> 'apporteur' then
    return jsonb_build_object('refus', 'role');
  end if;
  if not app.numeros_acces(p_user) then
    return jsonb_build_object('refus', 'acces');
  end if;
  perform pg_advisory_xact_lock(hashtext('app.coordonnees_lots'));
  select coalesce(sum(app.coordonnees_compte(l)), 0) into v_mois
    from app.coordonnees_lots l where l.le >= date_trunc('month', now(), 'UTC');
  select coalesce(sum(app.coordonnees_compte(l)), 0) into v_jour
    from app.coordonnees_lots l where l.le >= date_trunc('day', now(), 'Europe/Paris') and l.apporteur = p_user;
  v_n := least(greatest(coalesce(p_nombre, 0), 0), 10, greatest(v_plafond_mois - v_mois, 0), greatest(v_plafond_jour - v_jour, 0));
  if v_n <= 0 then
    if coalesce(p_nombre, 0) <= 0 then
      return jsonb_build_object('refus', 'vide');
    end if;
    return jsonb_build_object('refus', case when v_mois >= v_plafond_mois then 'plafond_mois' else 'plafond_jour' end,
      'plafond_mois', v_plafond_mois, 'plafond_jour', v_plafond_jour, 'utilisees_mois', v_mois,
      'reprise', case when v_mois >= v_plafond_mois then date_trunc('month', now(), 'UTC') + interval '1 month'
                      else date_trunc('day', now(), 'Europe/Paris') + interval '1 day' end);
  end if;
  insert into app.coordonnees_lots (apporteur, demandees) values (p_user, v_n) returning id into v_id;
  return jsonb_build_object('lot', v_id, 'nombre', v_n, 'utilisees_mois', v_mois + v_n, 'plafond_mois', v_plafond_mois);
end $$;

-- Après : ce qu'Outscraper a rendu (facturé) et ce qui a été retenu. Jamais une entreprise ni un numéro.
create or replace function public.ap_srv_coordonnees_noter(p_lot bigint, p_rendues int, p_retenues int, p_statut text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_statut is null or p_statut not in ('fait', 'erreur') then
    raise exception 'Statut inconnu.' using errcode = '22023';
  end if;
  update app.coordonnees_lots
     set rendues = greatest(coalesce(p_rendues, 0), 0), retenues = greatest(coalesce(p_retenues, 0), 0), statut = p_statut
   where id = p_lot and statut = 'en_cours';
  -- Passé deux jours, la limite par personne n'a plus besoin de savoir qui a demandé.
  update app.coordonnees_lots set apporteur = null where apporteur is not null and le < now() - interval '2 days';
end $$;

-- Pour la société : les totaux du mois, rien par apporteur. Le coût estimé ne va qu'aux droits complets.
create or replace function public.ap_admin_coordonnees()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v app.profils;
  o jsonb;
begin
  v := app.exiger(array['admin']);
  select jsonb_build_object(
      'mois', to_char(now() at time zone 'UTC', 'YYYY-MM'),
      'lots', count(*),
      'demandees', coalesce(sum(l.demandees), 0),
      'rendues', coalesce(sum(app.coordonnees_compte(l)), 0),
      'retenues', coalesce(sum(l.retenues), 0))
    into o
    from app.coordonnees_lots l where l.le >= date_trunc('month', now(), 'UTC');
  if v.droit = 'complet' then
    o := o || jsonb_build_object('cout_estime_usd', round(greatest((o ->> 'rendues')::int - 500, 0) * 0.003, 2));
  end if;
  return o;
end $$;

revoke all on function app.coordonnees_compte(app.coordonnees_lots) from public;
revoke all on function public.ap_srv_coordonnees_etat(uuid) from public, anon, authenticated;
grant execute on function public.ap_srv_coordonnees_etat(uuid) to service_role;
revoke all on function public.ap_srv_coordonnees_preparer(uuid, int, int, int) from public, anon, authenticated;
grant execute on function public.ap_srv_coordonnees_preparer(uuid, int, int, int) to service_role;
revoke all on function public.ap_srv_coordonnees_noter(bigint, int, int, text) from public, anon, authenticated;
grant execute on function public.ap_srv_coordonnees_noter(bigint, int, int, text) to service_role;
revoke all on function public.ap_admin_coordonnees() from public, anon;
grant execute on function public.ap_admin_coordonnees() to authenticated;
