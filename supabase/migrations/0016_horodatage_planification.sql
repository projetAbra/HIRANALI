-- La planification de l'horodatage : chaque minute, s'il reste des leads sans jeton (ou un essai à refaire),
-- la base réveille la fonction « horodatage ». Elle répond tout de suite et traite la file en arrière-plan,
-- à la cadence que l'autorité demande.
-- Propre au projet Supabase (pg_cron, pg_net) : les bancs d'essai locaux ne la chargent pas.
-- La clé publiable figure déjà dans la page : elle n'ouvre rien d'autre que ce que la page ouvre.
create extension if not exists pg_net;
create extension if not exists pg_cron;

select cron.schedule('hiranali-horodatage', '* * * * *', $$
  select net.http_post(
    url := 'https://htbndaijjuxdokxmfics.supabase.co/functions/v1/horodatage',
    headers := '{"Content-Type": "application/json", "apikey": "sb_publishable_Co8UzHjw_0qtW6Og1xZG1A_JOM7wUR8"}'::jsonb,
    body := '{"action": "traiter"}'::jsonb,
    timeout_milliseconds := 10000)
  where app.horodatage_en_attente() > 0
$$);
