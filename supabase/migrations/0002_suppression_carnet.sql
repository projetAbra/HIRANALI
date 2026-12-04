-- Rattrapage : ces deux fonctions font déjà partie de 0001_base.sql.
-- Elles n'ont pas pu être posées sur le projet en ligne, car Supabase demande une validation manuelle
-- pour toute instruction DELETE. À coller une fois dans l'éditeur SQL de Supabase, puis Run.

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

revoke all on function public.ap_carnet_supprimer(uuid) from public, anon;
grant execute on function public.ap_carnet_supprimer(uuid) to authenticated;
revoke all on function public.ap_carnet_vider() from public, anon;
grant execute on function public.ap_carnet_vider() to authenticated;
