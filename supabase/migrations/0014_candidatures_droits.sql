-- Rattrapage de 0013 : Supabase donne d'office l'exécution des fonctions publiques au rôle anon.
-- Seul le dépôt d'une candidature reste ouvert sans compte ; la liste et le traitement sont réservés à la société.
revoke all on function public.ap_admin_candidatures() from public, anon;
revoke all on function public.ap_admin_candidature_statut(uuid, text) from public, anon;
revoke all on function public.ap_admin_candidature_effacer(uuid) from public, anon;
