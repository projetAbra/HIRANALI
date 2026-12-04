-- 0006 : une entreprise (même SIREN) n'entre qu'une fois dans le carnet d'un apporteur.
-- Ajouter une entreprise déjà présente renvoie sa fiche existante, marquée « deja », en ne complétant que
-- les champs restés vides. Donner à une fiche le SIREN d'une autre fiche du même carnet est refusé.
-- Rejouable sans effet.

create unique index if not exists carnet_apporteur_siren on app.carnet (apporteur, siren) where siren <> '';

create or replace function public.ap_carnet_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.profils;
  r app.carnet;
  v_id uuid;
  v_mission uuid;
  v_etape text;
  v_rappel timestamptz;
  v_dernier timestamptz;
  v_tentatives int;
  v_reponses jsonb;
  v_siren text;
  v_deja boolean := false;
begin
  v := app.exiger(array['apporteur']);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  if app.txt(p, 'societe') = '' and app.txt(p, 'contact') = '' then
    raise exception 'Indiquez au moins une entreprise ou un contact.' using errcode = '22023';
  end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  v_mission := nullif(p ->> 'mission_id', '')::uuid;
  if v_mission is not null and not exists (select 1 from app.missions m where m.id = v_mission) then
    v_mission := null;
  end if;
  v_etape := coalesce(nullif(p ->> 'etape', ''), 'a_appeler');
  if v_etape not in ('a_appeler', 'a_rappeler', 'interesse', 'transmis', 'pas_interesse', 'ne_plus_appeler') then
    raise exception 'Étape invalide.' using errcode = '22023';
  end if;
  v_rappel := nullif(p ->> 'rappel_le', '')::timestamptz;
  v_dernier := nullif(p ->> 'dernier_appel', '')::timestamptz;
  v_tentatives := greatest(0, least(999, coalesce(nullif(p ->> 'tentatives', '')::int, 0)));
  v_reponses := case when jsonb_typeof(p -> 'reponses') = 'object' then p -> 'reponses' else '{}'::jsonb end;
  if length(v_reponses::text) > 20000 then
    raise exception 'Réponses trop longues.' using errcode = '22023';
  end if;
  v_siren := app.siren(p ->> 'siren');

  if v_id is not null then
    if v_siren <> '' and exists (
      select 1 from app.carnet c where c.apporteur = v.user_id and c.siren = v_siren and c.id <> v_id
    ) then
      raise exception 'Cette entreprise est déjà dans votre carnet, sur une autre fiche.' using errcode = '23505';
    end if;
    update app.carnet c set
      mission_id = v_mission,
      societe = app.txt(p, 'societe', 200), siren = v_siren,
      contact = app.txt(p, 'contact', 160), fonction = app.txt(p, 'fonction', 120),
      telephone = app.txt(p, 'telephone', 40), email = app.txt(p, 'email', 200),
      ville = app.txt(p, 'ville', 120), code_postal = app.txt(p, 'code_postal', 10),
      activite = app.txt(p, 'activite', 200), etape = v_etape, rappel_le = v_rappel,
      tentatives = v_tentatives, dernier_appel = coalesce(v_dernier, c.dernier_appel),
      reponses = v_reponses, notes = app.txt(p, 'notes', 4000), maj_le = now()
    where c.id = v_id and c.apporteur = v.user_id
    returning * into r;
    if not found then
      raise exception 'Fiche introuvable.';
    end if;
  else
    if v_siren <> '' then
      select * into r from app.carnet c where c.apporteur = v.user_id and c.siren = v_siren;
      v_deja := found;
    end if;
    if not v_deja then
      begin
        insert into app.carnet (apporteur, mission_id, societe, siren, contact, fonction, telephone, email,
          ville, code_postal, activite, etape, rappel_le, tentatives, dernier_appel, reponses, notes)
        values (v.user_id, v_mission, app.txt(p, 'societe', 200), v_siren,
          app.txt(p, 'contact', 160), app.txt(p, 'fonction', 120), app.txt(p, 'telephone', 40),
          app.txt(p, 'email', 200), app.txt(p, 'ville', 120), app.txt(p, 'code_postal', 10),
          app.txt(p, 'activite', 200), v_etape, v_rappel, v_tentatives, v_dernier, v_reponses,
          app.txt(p, 'notes', 4000))
        returning * into r;
      exception when unique_violation then
        -- Deux ajouts simultanés de la même entreprise : le second retrouve la fiche du premier.
        select * into r from app.carnet c where c.apporteur = v.user_id and c.siren = v_siren;
        v_deja := true;
      end;
    end if;
    if v_deja then
      -- On complète ce qui manque, sans rien écraser ni compter d'appel.
      update app.carnet c set
        mission_id = coalesce(c.mission_id, v_mission),
        contact = case when c.contact = '' then app.txt(p, 'contact', 160) else c.contact end,
        fonction = case when c.fonction = '' then app.txt(p, 'fonction', 120) else c.fonction end,
        telephone = case when c.telephone = '' then app.txt(p, 'telephone', 40) else c.telephone end,
        email = case when c.email = '' then app.txt(p, 'email', 200) else c.email end,
        ville = case when c.ville = '' then app.txt(p, 'ville', 120) else c.ville end,
        code_postal = case when c.code_postal = '' then app.txt(p, 'code_postal', 10) else c.code_postal end,
        activite = case when c.activite = '' then app.txt(p, 'activite', 200) else c.activite end,
        notes = case when c.notes = '' then app.txt(p, 'notes', 4000) else c.notes end
      where c.id = r.id
      returning * into r;
    end if;
  end if;
  return (to_jsonb(r) - 'apporteur') || jsonb_build_object('deja', v_deja);
end $$;

revoke all on function public.ap_carnet_enregistrer(jsonb) from public, anon;
grant execute on function public.ap_carnet_enregistrer(jsonb) to authenticated;
