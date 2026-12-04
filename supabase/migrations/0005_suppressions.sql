-- Supprimer une mission ou un client, à la demande de l'administrateur, et seulement s'ils ne portent rien.
-- Une mission qui a reçu des leads se ferme au lieu de disparaître : leur historique et les commissions restent.
-- Un client qui a des missions ou des accès se désactive. Fichier séparé : Supabase fait confirmer toute suppression.

create or replace function public.ap_admin_mission_supprimer(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger_droit(array['complet']);
  if not exists (select 1 from app.missions m where m.id = p_id) then
    raise exception 'Mission introuvable.';
  end if;
  if exists (select 1 from app.depots d where d.mission_id = p_id) then
    raise exception 'Cette mission a déjà reçu des leads : fermez-la plutôt. Leur historique et les commissions restent.' using errcode = '23503';
  end if;
  -- Elle sort aussi des listes de missions ouvertes aux apporteurs. Une liste qui devient vide ne rouvre rien.
  update app.profils set missions = array_remove(missions, p_id) where p_id = any (missions);
  delete from app.missions where id = p_id;
  return jsonb_build_object('id', p_id);
end $$;

create or replace function public.ap_admin_client_supprimer(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
begin
  v := app.exiger_droit(array['complet']);
  if not exists (select 1 from app.clients c where c.id = p_id) then
    raise exception 'Client introuvable.';
  end if;
  if exists (select 1 from app.missions m where m.client_id = p_id) then
    raise exception 'Ce client a encore des missions : supprimez-les ou rattachez-les à un autre client.' using errcode = '23503';
  end if;
  if exists (select 1 from app.profils p where p.client_id = p_id) then
    raise exception 'Des accès sont rattachés à ce client : désactivez-le plutôt.' using errcode = '23503';
  end if;
  delete from app.clients where id = p_id;
  return jsonb_build_object('id', p_id);
end $$;

revoke all on function public.ap_admin_mission_supprimer(uuid) from public, anon;
grant execute on function public.ap_admin_mission_supprimer(uuid) to authenticated;
revoke all on function public.ap_admin_client_supprimer(uuid) from public, anon;
grant execute on function public.ap_admin_client_supprimer(uuid) to authenticated;
