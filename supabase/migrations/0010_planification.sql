-- La planification des notifications : chaque minute, la base prépare ce qui est dû (les rappels du carnet)
-- et n'appelle la fonction « push » que s'il y a quelque chose à envoyer.
-- Propre au projet Supabase (pg_cron, pg_net) : les bancs d'essai locaux ne la chargent pas.
-- La clé publiable figure déjà dans la page : elle n'ouvre rien d'autre que ce que la page ouvre.
create extension if not exists pg_net;
create extension if not exists pg_cron;

select cron.schedule('hiranali-notifications', '* * * * *', $$
  select net.http_post(
    url := 'https://htbndaijjuxdokxmfics.supabase.co/functions/v1/push',
    headers := '{"Content-Type": "application/json", "apikey": "sb_publishable_Co8UzHjw_0qtW6Og1xZG1A_JOM7wUR8"}'::jsonb,
    body := '{"action": "envoyer"}'::jsonb,
    timeout_milliseconds := 25000)
  where app.push_preparer() > 0
$$);

-- L'historique des exécutions ne se vide pas seul : on garde une semaine.
select cron.schedule('hiranali-menage', '17 3 * * *', $$
  delete from cron.job_run_details where end_time < now() - interval '7 days'
$$);
