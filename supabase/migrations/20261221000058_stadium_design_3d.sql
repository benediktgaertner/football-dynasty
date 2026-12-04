-- Stadiondesign 3D (rein optisch, kostenlos): Form, Tribünenseiten (vorhanden/Höhe/Ränge), Rasenfarbe und
-- Mähmuster, Linienfarbe, Netz (einfarbig oder zweifarbig gestreift).
-- Erweitert nur die Prüfung der erlaubten Schlüssel; bestehende Designs bleiben gültig, keine Datenänderung.
-- Fehlende Werte ergänzt der Client aus altem Stil, Kapazität und Farben. Kapazität/Kosten unverändert
-- (Ausbau wie bisher), das Design erzeugt keine zusätzlichen Plätze. Idempotent (create or replace).

create or replace function public.fd_valid_stand_side(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'object' then
    (p -> 'on' is null or jsonb_typeof(p -> 'on') = 'boolean')
    and (case when p -> 'h' is null then true when jsonb_typeof(p -> 'h') = 'number' then (p ->> 'h')::numeric in (1, 2, 3, 4, 5) else false end)
    and (case when p -> 'tiers' is null then true when jsonb_typeof(p -> 'tiers') = 'number' then (p ->> 'tiers')::numeric in (0, 1, 2, 3) else false end)
    and not exists (select 1 from jsonb_object_keys(p) k where k not in ('on', 'h', 'tiers'))
  else false end;
$$;
grant execute on function public.fd_valid_stand_side(jsonb) to authenticated, service_role;

create or replace function public.fd_valid_stadium_design(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object'
    and (p ->> 'style' is null or p ->> 'style' in ('classic', 'modern', 'arena', 'traditional'))
    and (p ->> 'stand' is null or public.is_hex_color(p ->> 'stand'))
    and (p ->> 'seat' is null or public.is_hex_color(p ->> 'seat'))
    and (p ->> 'accent' is null or public.is_hex_color(p ->> 'accent'))
    and (p -> 'club_colors' is null or jsonb_typeof(p -> 'club_colors') = 'boolean')
    and (p -> 'roof' is null or jsonb_typeof(p -> 'roof') = 'boolean')
    -- 3D: Rasen, Linien, Netz
    and (p -> 'grass' is null or (jsonb_typeof(p -> 'grass') = 'string' and public.is_hex_color(p ->> 'grass')))
    and (p -> 'lines' is null or (jsonb_typeof(p -> 'lines') = 'string' and public.is_hex_color(p ->> 'lines')))
    and (p -> 'net' is null or (jsonb_typeof(p -> 'net') = 'string' and public.is_hex_color(p ->> 'net')))
    and (p -> 'net2' is null or (jsonb_typeof(p -> 'net2') = 'string' and public.is_hex_color(p ->> 'net2')))
    and (p -> 'mow' is null or p ->> 'mow' in ('length', 'cross', 'check'))
    -- Form: Arena (rund), geschlossenes Rechteck, Einzeltribünen mit offenen Ecken
    and (p -> 'shape' is null or p ->> 'shape' in ('bowl', 'box', 'open'))
    -- je Seite (Haupttribüne, Gegengerade, Heim-, Gästekurve): mindestens eine Tribüne bleibt stehen
    and (p -> 'sides' is null or case when jsonb_typeof(p -> 'sides') = 'object' then
      not exists (select 1 from jsonb_each(p -> 'sides') e where e.key not in ('main', 'back', 'home', 'away') or not public.fd_valid_stand_side(e.value))
      and (select count(*) from jsonb_each(p -> 'sides') e where e.value -> 'on' = 'false'::jsonb) < 4
    else false end)
    and not exists (select 1 from jsonb_object_keys(p) k where k not in (
      'style', 'stand', 'seat', 'accent', 'club_colors', 'roof', 'grass', 'lines', 'net', 'net2', 'mow', 'shape', 'sides'));
$$;
grant execute on function public.fd_valid_stadium_design(jsonb) to authenticated, service_role;

-- Prüfung bleibt als Tabellenbedingung aktiv (aus Migration 0021)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'stadiums_design_valid') then
    alter table public.stadiums add constraint stadiums_design_valid check (public.fd_valid_stadium_design(design));
  end if;
end $$;
