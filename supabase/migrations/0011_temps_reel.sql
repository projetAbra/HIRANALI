-- Le temps réel : un lead change, l'écran de ceux qui le suivent change avec lui.
--  * l'apporteur du lead, sur le canal ap:<son id> ;
--  * la société, sur le canal ap:societe ;
--  * le client de la mission, sur le canal ap:client:<id du client> (jamais pour un doublon).
-- Les canaux sont privés : à l'abonnement, la base vérifie que la personne connectée y a droit.
-- Le message ne porte que l'identifiant, le numéro, l'étape et l'auteur du changement :
-- chacun relit ensuite, par ses fonctions habituelles, ce qu'il a le droit de voir.

create or replace function public.ap_canal_permis(p_topic text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app.profils p
    where p.user_id = auth.uid() and p.statut = 'actif' and (
      p_topic = 'ap:' || p.user_id::text
      or (p_topic = 'ap:societe' and p.role = 'admin')
      or (p.role = 'client' and p.client_id is not null and p_topic = 'ap:client:' || p.client_id::text)))
$$;
revoke all on function public.ap_canal_permis(text) from public, anon;
grant execute on function public.ap_canal_permis(text) to authenticated;

drop policy if exists "hiranali : canaux des leads" on realtime.messages;
create policy "hiranali : canaux des leads" on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and public.ap_canal_permis(realtime.topic()));

create or replace function app.diffuser_lead()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid;
  charge jsonb;
begin
  if tg_op = 'UPDATE' and new.statut is not distinct from old.statut
     and new.commission_statut is not distinct from old.commission_statut
     and new.commission is not distinct from old.commission then
    return new;
  end if;
  select m.client_id into v_client from app.missions m where m.id = new.mission_id;
  charge := jsonb_build_object('id', new.id, 'numero', new.numero, 'statut', new.statut, 'quoi', lower(tg_op), 'par', auth.uid());
  perform realtime.send(charge || jsonb_build_object('commission_statut', new.commission_statut), 'lead', 'ap:' || new.apporteur::text, true);
  perform realtime.send(charge, 'lead', 'ap:societe', true);
  if v_client is not null and new.statut <> 'doublon' then
    perform realtime.send(charge, 'lead', 'ap:client:' || v_client::text, true);
  end if;
  return new;
exception when others then
  -- Le temps réel ne doit jamais empêcher d'enregistrer un lead.
  return new;
end $$;
revoke all on function app.diffuser_lead() from public;
drop trigger if exists diffuser_lead on app.depots;
create trigger diffuser_lead after insert or update on app.depots for each row execute function app.diffuser_lead();

-- Le compte client écoute le canal de son client : ap_moi lui donne l'identifiant (le reste est inchangé, cf. 0004).
create or replace function public.ap_moi()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.user_id, 'role', p.role, 'email', p.email, 'nom', p.nom, 'telephone', p.telephone,
    'societe', p.societe, 'siret', p.siret, 'ville', p.ville, 'statut', p.statut,
    'doit_changer_mdp', p.doit_changer_mdp, 'charte_le', p.charte_le, 'droit', p.droit, 'missions', p.missions,
    'client', (select c.nom from app.clients c where c.id = p.client_id),
    'client_id', p.client_id,
    'plateforme', (select r.valeur from app.reglages r where r.cle = 'plateforme'),
    'charte', (select jsonb_build_object('texte', r.valeur ->> 'texte', 'maj_le', r.maj_le) from app.reglages r where r.cle = 'charte')
  )
  from app.profils p where p.user_id = auth.uid()
$$;
