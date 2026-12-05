-- La vitrine publique : le nom de la plateforme et ses coordonnées de contact, lisibles sans compte.
-- Rien d'autre ne sort : ni mission, ni chiffre, ni personne.
create or replace function public.ap_vitrine()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
        'nom', coalesce(nullif(btrim(r.valeur ->> 'nom'), ''), 'Hiranali'),
        'email_contact', coalesce(btrim(r.valeur ->> 'email_contact'), ''),
        'tel_contact', coalesce(btrim(r.valeur ->> 'tel_contact'), ''))
     from app.reglages r where r.cle = 'plateforme'),
    jsonb_build_object('nom', 'Hiranali', 'email_contact', '', 'tel_contact', ''));
$$;

revoke all on function public.ap_vitrine() from public;
grant execute on function public.ap_vitrine() to anon, authenticated, service_role;
