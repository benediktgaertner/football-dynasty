-- Stadiondesign: kostenlos, validiert, im Match-Setup mit realer Zuschauerzahl
\set ON_ERROR_STOP on
\set QUIET on
\set host '00000000-0000-0000-0000-0000000000a1'
select id as host_club from public.clubs where world_id = :'world' and manager_user_id = :'host' \gset
select balance as bal from public.finances where club_id = :'host_club' \gset
select count(*) as ntx from public.financial_transactions where club_id = :'host_club' \gset
select capacity as cap_before from public.stadiums where club_id = :'host_club' \gset
set role authenticated;
select tests.login(:'host');
select public.save_stadium_design(:'world', '  Arena   am Fluss ', '{"style":"arena","stand":"#334455","seat":"#aa0000","accent":"#ffcc00","club_colors":false,"roof":true}'::jsonb);
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"style":"ufo"}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"stand":"rot"}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'X', '{}'::jsonb) $$, :'world'), 'invalid_name');
-- 3D-Design: Form, Seiten (Höhe/Ränge), Rasen/Mähmuster, Linien, Netz zweifarbig
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"shape":"kugel"}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"mow":"diagonal"}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"net2":"blau"}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"sides":{"main":{"h":7}}}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"sides":{"main":{"h":"hoch"}}}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"sides":{"dach":{"on":true}}}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"sides":{"main":{"on":true,"seats":5000}}}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"sides":{"main":{"on":false},"back":{"on":false},"home":{"on":false},"away":{"on":false}}}'::jsonb) $$, :'world'), 'invalid_design');
select tests.expect_error(format($$ select public.save_stadium_design(%L, 'Ok Name', '{"capacity":90000}'::jsonb) $$, :'world'), 'invalid_design');
-- Beispiel asymmetrisch: hohe Haupttribüne, niedrige Gegengerade, eine Hintertortribüne, offene Ecken
select public.save_stadium_design(:'world', 'Arena am Fluss', '{"style":"classic","shape":"open","grass":"#3f8f3a","mow":"check","lines":"#ffffff","net":"#ffffff","net2":"#c8102e","sides":{"main":{"on":true,"h":5,"tiers":2},"back":{"on":true,"h":1,"tiers":1},"home":{"on":true,"h":3,"tiers":0},"away":{"on":false,"h":3,"tiers":0}}}'::jsonb);
reset role;
select tests.assert((select design ->> 'shape' from public.stadiums where club_id = :'host_club') = 'open', '3D-Design gespeichert (Form)');
select tests.assert((select (design -> 'sides' -> 'away' ->> 'on')::boolean from public.stadiums where club_id = :'host_club') = false, 'Seite abgeschaltet gespeichert');
select tests.assert((select design ->> 'net2' from public.stadiums where club_id = :'host_club') = '#c8102e', 'zweite Netzfarbe gespeichert');
select tests.assert((select capacity from public.stadiums where club_id = :'host_club') = :cap_before, 'Design ändert die Kapazität nicht');
-- zweiter Verein: eigenes Design, das des ersten bleibt unverändert
\set guest '00000000-0000-0000-0000-0000000000b1'
select id as guest_club from public.clubs where world_id = :'world' and manager_user_id = :'guest' \gset
set role authenticated;
select tests.login(:'guest');
select public.save_stadium_design(:'world', 'Waldstadion Süd', '{"shape":"bowl","grass":"#2f6f2a","mow":"length","net":"#ffd700","sides":{"main":{"h":3,"tiers":3},"back":{"h":3},"home":{"h":4},"away":{"h":2}}}'::jsonb);
reset role;
select tests.assert((select design ->> 'shape' from public.stadiums where club_id = :'guest_club') = 'bowl' and :'guest_club' <> :'host_club', 'zweiter Verein: eigenes Design');
select tests.assert((select design ->> 'shape' from public.stadiums where club_id = :'host_club') = 'open', 'erster Verein unverändert');
-- alte Designs bleiben gültig
select tests.assert(public.fd_valid_stadium_design('{"style":"arena","stand":"#334455","seat":"#aa0000","accent":"#ffcc00","club_colors":false,"roof":true}'::jsonb), 'altes Design gültig');
select tests.assert(public.fd_valid_stadium_design('{}'::jsonb), 'leeres Design gültig');
set role authenticated;
select tests.login(:'host');
select public.save_stadium_design(:'world', '  Arena   am Fluss ', '{"style":"arena","stand":"#334455","seat":"#aa0000","accent":"#ffcc00","club_colors":false,"roof":true}'::jsonb);
reset role;
select tests.assert((select name from public.stadiums where club_id = :'host_club') = 'Arena am Fluss', 'Name gespeichert (bereinigt)');
select tests.assert((select design ->> 'style' from public.stadiums where club_id = :'host_club') = 'arena', 'Design gespeichert');
select tests.assert((select balance from public.finances where club_id = :'host_club') = :bal, 'kostenlos');
select tests.assert((select count(*) from public.financial_transactions where club_id = :'host_club') = :ntx, 'keine Buchung durch das Design');
-- Match-Setup eines Heimspiels: Stadion mit Design und Zuschauerzahl = Nachfrageberechnung
select f.id as hfx from public.fixtures f join public.competitions c on c.id = f.competition_id
where f.home_club_id = :'host_club' and f.status = 'scheduled' and c.kind::text <> 'friendly' and not f.neutral_venue order by f.scheduled_date limit 1 \gset
select tests.assert((public.fd_expected_attendance(:'hfx')) > 0, 'Zuschauernachfrage berechnet');
