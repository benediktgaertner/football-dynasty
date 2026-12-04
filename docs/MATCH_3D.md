# 3D-Matchansicht

Die Partie startet im Spielbild der Match-Seite in der **3D-TV-Ansicht**. „▦ Simulation“ schaltet lokal auf das bisherige 2D-Bild, „🎥 3D ansehen“ zurück. Der Spielzustand bleibt dabei erhalten. Der Match-Server bleibt autoritativ: Die 3D-Ansicht zeigt nur, was die Engine entschieden hat (wer wann wohin spielt, mit welchem Ausgang), und rechnet keine Ergebnisse.

## Ablauf und Dauer

- **Spieldauer:** 0,1 s Bewegung je Tick, abgespielt mit `MATCH_PLAYBACK_SPEED` 1,1 (`packages/shared/src/constants.ts`, 90,9 ms je Tick, 11 Ticks/s). Die Simulation dauert 327 s (2 × 2:44 min). Dazu kommen 3 s Halbzeitpause und je Tor 2 s stehende Aufstellung vor dem Wiederanstoß (Tor → Anpfiff ≈ 7,5 s). Eine Partie dauert damit 5:30–5:45 min.
  - Gemessen in der 3D-Live-Ansicht (Prüfstand mit echtem Match-Server, 1×, Endstand des Pakets): Anstoß → Abpfiff **336,3 s ≈ 5:36 min** (1. Halbzeit 167,8 s, Pause 2,8 s, 2. Halbzeit 165,7 s, 1:2).
  - In derselben Partie: Taktikwechsel und Einwechslung live ausgeführt; 9 Abschlüsse auf das rechte und 11 auf das linke Tor. Alle 3 Tore fliegen ohne Stocken (0 ms) über die Linie, 1,9 m ins Netz, zwischen den Pfosten.
  - Durchgehend 3D: 0 Bilder ohne 3D-Ansicht, 0 Spielersprünge ohne Schnitt, 12 harte Schnitte (nur Neuaufstellungen: Anstoß, Halbzeit, Ecke), 13 einzeln versetzte Spieler liefen sichtbar hin.
  - Gezeigt laufen Spieler damit höchstens ≈ 34 km/h (8,6 m/s × 1,1). Engine-Physik, Spieluhr und Ergebnisse sind unverändert; nur die Wiedergabe ist 10 % schneller.
- **Tempo (1× / 2× / 4×):**
  - Gegen die KI wirkt die Wahl des Managers sofort.
  - Bei zwei Managern wird es nur schneller, wenn beide zustimmen („Gegner möchte 4× – zustimmen“). Langsamer geht sofort.
  - Zuschauer sehen das Tempo als „N×“-Hinweis.
  - Server: `room.ts` (Abstimmung), `presenter.ts` (Takt); Client: `MatchStage.tsx`.
- **Ansicht:** Die Wahl 3D/2D ist lokal je Gerät. Ticker, Ton, Banner und Uhr laufen in beiden Ansichten weiter.
  - In 3D folgen Ton, Ereignisbanner, **Anzeigetafel (Spielstand, Minute) und Ticker** dem gezeigten Bild (`lib/matchFeed.ts`, `MatchStage.onShown`): Tor und neuer Spielstand erscheinen erst, wenn der Ball im Bild hinter der Linie ist (der Server ist ≈ 0,8 s voraus).
  - Von Anstoß bis Abpfiff bleibt die Ansicht durchgehend 3D: keine Abblenden, die Halbzeit ist eine Einblendung oben im Bild (das Stadion bleibt sichtbar). Taktik, Wechsel und Tempo liegen als Bedienelemente über dem Bild.
  - Nur wenn das Gerät kein WebGL kann oder die 3D-Daten nicht laden, fällt die Seite auf „Simulation“ zurück. Der Einlauf vor dem Anpfiff zeigt wie bisher die 2D-Choreografie und schwenkt in den letzten 5,5 s in 3D.

## Aufbau (apps/web/src/match3d)

| Datei | Aufgabe |
|---|---|
| `MatchView3D.tsx` | Renderer (Renderauflösung, Kantenglättung, Texturfilter), Bildschleife, Schnitte ohne Abblende, Kennzahlen (fps, Draw Calls, Dreiecke, Schnitte, Renderauflösung) |
| `tvCamera.ts` | Fernsehkamera: Position, Schwenk, Zoom, Vorlauf in Spielrichtung, Schuss-Framing, Dämpfung (getestet in `tvCamera.test.ts`) |
| `timeline.ts` | Bildverlauf des Servers als tickgenaue Zeitfunktion; läuft `LEAD_TICKS = 8` Ticks hinter dem neuesten Bild (Vorlauf für Ausholbewegungen) und folgt dem Server-Tempo. Schätzt das Tempo aus den letzten ≈ 1,2 s (robust gegen gebündelt eintreffende Bilder), baut den Vorlauf erst nach 360 ms ohne Bild ab (`DRAIN_AFTER_MS`) und regelt nach dem normalen Schritt weich nach: kein Stocken, Vorlauf ≈ 8 Ticks bei 5–60 fps und 1×–4× |
| `director.ts` | Bewegungsregie: Laufzyklen im Gleichtakt, Abspieltempo = echte Geschwindigkeit; Aktionen werden so geplant, dass der Kontakt-Frame des Clips genau auf den Kontakt-Tick des Servers fällt |
| `ball.ts` | Ballmodell: Flugbahnen zwischen den Kontaktpunkten am Körper, Dribbling, Ball in den Händen, freie Bälle und Abpraller |
| `clipInfo.ts` | Auswertung je Statur: Kontaktpunkt (Fuß/Kopf/Hände) im Modellraum, Laufphase, Wurzelweg (Hechtsprung, Grätsche) |
| `appearance.ts` | 50 Spielertypen, stabile Zuordnung über Hash der Spieler-ID; Vereinsfarben, Trikotmuster und Rückennummern aus den Teamdaten |
| `playerModel.ts`, `playerMaterial.ts` | Spielerinstanz mit gemeinsamem Skelett, Trikot/Hose/Stutzen/Schuhe/Handschuhe im Shader eingefärbt, Rückennummer |
| `stadium.ts` | Rasen 105 × 68 m (Farbe, Mähmuster) mit Linien nach Regelwerk, Tore 7,32 × 2,44 m mit Netz (ein- oder zweifarbig), Ränge nach Stadionbau, Banden, Licht, Schatten – **derselbe Bau im Editor und im Spiel** |
| `stadiumLayout.ts` | Stadionbau ohne three.js: Design (Form, Seiten, Höhe, Ränge) + Kapazität → Ränge mit Reihen, Höhe, Dach; gezeichnete Sitze = Kapazität |
| `crowd.ts`, `crowdPlan.ts` | Zuschauer: echte Auslastung, Gästeblock, Ultras, Bewegung, Fahnen, Banner, Choreo (Plan rein rechnerisch und testbar) |
| `staging.ts` | Inszenierung: Torjubel, Fouls (Stolpern/Fallen), Eckbälle (Schütze, Anlauf, Kamera) |
| `Stadium3D.tsx` | drehbares 3D-Stadionmodell für den Stadioneditor |
| `assets.ts`, `animation.ts` | Laden von `players.glb`, `anims.glb`, `clips.json`, `faces.png`; Clips je Statur |

**Datenweg:**
- Die Engine (`packages/engine`) liefert in jedem Snapshot den laufenden Flug: Start- und Ankunftstick, Start- und Zielpunkt, Höhe, Art, Schütze, Ziel, vorgesehener Ausgang und Körperteil.
- Dazu kommen die letzten Ballkontakte (Annahme, Pass, Schuss, Tackling, Abfangen, Klärung, Block, Parade, Fang).
- Diese Daten ändern den Spielablauf nicht.

**TV-Kamera (`tvCamera.ts`, Stand Dezember 2026):** Hauptkamera auf der Haupttribüne (Seite y = 68), 21 m hoch und 27 m hinter der Seitenlinie, Blick ≈ 18–20° nach unten (vorher 19 m / 30 m mit festem Bildwinkel und ≈ 60 m Bildbreite). Sie fährt nur wenig seitlich mit (30 % der Ballposition, höchstens ± 16 m) und folgt dem Spiel durch Schwenken und Zoomen – in Tornähe schaut sie schräg auf Strafraum und Tor.
- **Bildbreite am Ball:** 39 m im Mittelfeld (Passwege sichtbar), 32 m im Angriffsdrittel. Der Bildwinkel wird aus der gewünschten Breite und dem Seitenverhältnis berechnet.
- **Raum in Spielrichtung:** Bildmitte 5 m vor dem Ball in Angriffsrichtung, im Angriffsdrittel bis 9 m (das Tor kommt früh ins Bild).
- **Ruhig bei kurzen Pässen:** Totzone ± 3,5 m, kritisch gedämpfte Federn (Schwenk ω = 1,7, höchstens 26 m/s; Höhe ω = 1,1; Zoom ω = 1,3).
- **Lange Bälle:** Ab ≈ 16 m Flugweite zieht die Bildmitte schon beim Abspiel bis zu 80 % in Richtung Zielpunkt, ohne Totzone und mit straffer Feder (ω = 2,9) – die Kamera ist vor dem Ball am Ziel.
- **Torschuss** (läuft, beginnt in ≤ 0,6 s oder endete vor ≤ 1,4 s): Bildmitte zwischen Schütze und Tor, Breite = Abstand + 18 m (30–54 m) – Schütze, Ballweg und Tor bleiben im Bild.
- **Torjubel:** Torschütze in der Bildmitte, Breite 34 → 26 m.
- **Schnitt** (Neuaufstellung): Kamera springt ohne Fahrt auf die neue Einstellung.
- Ecke (Kamera an der Eckfahne) und Einlauf-Schwenk setzen auf dieser Kamera auf. Teile der Haupttribüne hinter bzw. unter der Kamera werden ausgeblendet (`stadium.cull`).

## Durchgehend 3D: Neustarts ohne Abblende (Dezember 2026)

Vorher blendete die Ansicht bei jedem Szenenwechsel mit Spielersprung > 2,5 m und bei jedem versetzten Ball kurz schwarz ab (gemessen ≈ 17 Sprünge von 2,5–25 m je Partie, dazu Ballsprünge) – auch mitten in Chancen, z. B. beim Kopfball nach einer Ecke (der Kopfballspieler sprang im Mittel 33 m). Jetzt:
- **Engine** (`packages/engine/src/engine.ts`, Ergebnis-neutral, siehe `BALANCING.md`): Der Einwerfer bzw. Torwart beim Abstoß wird zu Beginn der Unterbrechung bestimmt und läuft während der Unterbrechung an den Ausführungsort; der Gefoulte bleibt beim indirekten Freistoß am Tatort; bei Ecken steht die Strafraumbesetzung (Kopfballspieler, Bewacher, Raumdeckung, Absicherung) schon beim Schnitt auf die Eckfahne, und der Kopfballspieler läuft während des Flugs zum Treffpunkt. Mittlere Sprünge (2,5–25 m) je Partie: 17,4 → 3,5; Kopfball nach Ecke im Mittel 33 m → 2 m.
- **Client** (`director.ts`, `ball.ts`, `MatchView3D.tsx`):
  - Versetzt der Server einzelne Spieler (weniger als 6 Spieler > 2,5 m, keiner weiter als 12 m), laufen sie sichtbar hin (im Mittel höchstens 6 m/s, 0,6–2 s, Laufanimation aus dem Restweg). Steht einer weiter weg, wird geschnitten – vorher lief er in 2 s bis zu 25 m/s schnell.
  - Inszenierungen (Foul, Torjubel, Eckenschütze) geben den Spieler in natürlichem Tempo an den Server zurück: Der Rückweg dauert so lange, wie er bei höchstens 4 m/s zusätzlich braucht (vorher immer 0,8 s – ein Foulopfer, das der Server schon 16 m weiter in den Strafraum geschickt hatte, glitt mit bis zu 40 m/s dorthin). Führt ein anderer den Freistoß aus, bleibt das Opfer nicht am Tatort liegen (leichtes Foul: nur Stolpern). Ersetzt eine neue Inszenierung eine noch laufende (Torjubel während des Rückwegs nach Foul oder Ecke), beginnt sie dort, wo der Spieler gerade steht, und gleicht den Versatz ebenfalls mit höchstens 4 m/s zusätzlich aus (vorher sprang er bis zu 16 m).
  - Ein versetzter Ball wird in einem flachen Bogen an den Ausführungsort gebracht (0,35–1,1 s) – die Kamera folgt ihm und zeigt so, wie der Ball zur nächsten Szene kommt.
  - Neuaufstellungen (Anstoß nach Tor, Halbzeit, Ecke) sind harte Schnitte wie in der TV-Regie: Spieler, Ball und Kamera sofort an der neuen Stelle, bei der Ecke direkt die Kamera an der Eckfahne und der Schütze schon im Schnittbild an der Fahne (vorher ein Bild später). Kein Schwarzbild.
  - Prüfstand: `probe.step` (größte Spielerbewegung je Bild), `probe.stepId` (welcher Spieler) und `probe.cut` je Bild, in `record3d.mjs` im Trace (`step`, `who`, `cut`).

## Bildschärfe und Licht (Dezember 2026)

- **Renderauflösung:** Retina voll (2×, vorher auf dem iPad 1,5×), auf 1×-Bildschirmen 1,5-fach überabgetastet (Bild wird größer gerendert und vom Browser verkleinert: feinere Linien, Netz, Spieler). Fällt die Bildrate 2 s lang unter 45 Bilder/s, sinkt der Faktor in Stufen von 0,25 bis höchstens 1. `?pr=1` (bzw. 1,5/2) setzt ihn fest. Kennzahlen: `stats.buffer` (Renderauflösung), `stats.css`, `stats.pixelRatio`, `stats.dpr`.
- **Kantenglättung:** MSAA des Browsers (`antialias: true`) plus Überabtastung; Mähstreifen im Rasen-Shader mit pixelbreiter Kante (`fwidth`), feines Rasenrauschen wird mit der Entfernung ausgeblendet – kein Flimmern der Streifen und Strafraumlinien in Bewegung.
- **Texturfilter:** anisotrop bis 8× für Netz, Banden, Zuschauer und Trikots (flacher Blickwinkel der TV-Kamera).
- **Licht:** Sonne schräg hinter der Kamera (links, ≈ 45° hoch): Spieler von vorn beleuchtet, Schatten fallen sichtbar zur Gegengerade. Etwas weniger Himmelslicht (mehr Kontrast), Rasen matt (kein Ausbleichen unter flachem Blick), Schattenkarte 4096² am Desktop (iPad 2048²), Schattenbereich ± 72 × ± 56 m. Leichte Luftperspektive ab 150 m (entfernte Tribünen).

## Spielertypen

- **Basis:** ein gemeinsames Mixamo-Skelett.
  - 8 Staturen: athletisch, schlaksig, kompakt, Hüne, wendig, Kraftpaket, kräftig, lang.
  - 4 Kopfformen, 4 Gesichter, 8 Hauttöne.
  - 16 Frisuren mit 8 Haarfarben, 7 Bartformen, 8 Schuhfarben, kurze oder lange Ärmel.
- **Zuordnung:** Jeder Kaderspieler bekommt über einen stabilen Hash seiner ID immer denselben der 50 Typen.
- **Torhüter:** eigenes Trikot in einer automatisch gewählten Kontrastfarbe (weit weg von beiden Trikots und dem Rasen), Handschuhe, eigene Grundstellung.
- **Übersichten:** `docs/match3d/types_front.jpg`, `types_back.jpg` (mit Nummern), `types_gk.jpg`.

## Blender-Pipeline (editierbare Quellen)

**Quellen:**
- Skripte in `scripts/blender/`.
- `.blend`-Dateien in `assets/blender/`: `players.blend` (Körper, Köpfe, Frisuren, Bärte) und `anims.blend` (Skelett mit allen Aktionen).
- Die Mixamo-FBX liegen nur lokal in `assets/mixamo/` und sind nicht im Repository (`.gitignore`).

**Neu bauen** (Blender 4.x/5.x headless oder Python-Modul `bpy`, getestet mit 5.3):

```bash
python scripts/blender/build_players.py
```

```bash
python scripts/blender/build_anims.py
```

```bash
python3 scripts/blender/make_faces.py
```

- Alternativ läuft jedes Skript mit `blender -b -P scripts/blender/<skript>.py`.
- **Ausgabe** in `apps/web/public/models/`:
  - `players.glb` (1,7 MB)
  - `anims.glb` (3,3 MB, gzip ≈ 1,2 MB)
  - `clips.json`, `players.json`, `faces.png`
- **Zwischenspeicher:** `netlify.toml` cacht `/models/*` einen Tag und aktualisiert im Hintergrund.
- **Ablauf in `build_anims.py`:**
  - Alle Clips werden auf das Grundskelett übertragen (30 fps) und die Wurzelbewegung entfernt.
  - Kontaktzeitpunkte (Fuß/Kopf/Hände), Standfuß, Ausstiegszeitpunkt und Laufgeschwindigkeit werden gemessen und nach `clips.json` geschrieben.

## Bewegungen

### Verwendete Mixamo-Clips (24 von 32)

| Bereich | Clips |
|---|---|
| Laufen | Jog_Forward, Jog_Backward, Jog_Strafe_Left, Jog_Strafe_Right, Dribble |
| Passen | Soccer_Pass, Kick_Soccerball (kurz/direkt, Innenseite) |
| Flanken, Schießen | Strike_Foward_Jog (im Lauf), Soccer_Penalty_Kick (aus dem Stand), Scissor_Kick (Seitfallzieher) |
| Kopfball | Header, Soccer_Header |
| Annahme | Receive_Soccerball (flach), Receive (Brust) |
| Verteidigen | Soccer_Tackle (Grätsche), Soccer_Tackle_1 (Tackling/Abfangen), Center_Block (Block) |
| Torwart | Goalkeeper_Sidestep, Goalkeeper_Catch, Goalkeeper_Scoop, Goalkeeper_Diving_Save, Goalkeeper_Drop_Kick, Goalkeeper_Pass, Goalie_Throw |

**Nicht verwendet:** Jog_Forward_Diagonal (2 Varianten) und Jog_Backward_Diagonal (2 Varianten). Diagonalen entstehen aus der Mischung vorwärts/seitwärts/rückwärts. Ebenfalls nicht verwendet: Soccer_Spin, Soccer_Trip, Throw_In, Goalkeeper_Placing_Ball. Sie sind in `anims.glb` enthalten und für spätere Situationen vorbereitet.

### Selbst ergänzte Bewegungen

- **Aus Jog_Forward abgeleitet:** Walk, Run und Sprint.
- **Schlüsselposen:** Idle, GK_Ready (Torwart-Grundstellung) und Shield (Abschirmen unter Druck).
- **Jockey:** Seitwärtsbewegung im Zweikampf, aus Goalkeeper_Sidestep mit Feldspieler-Armen.
- **Volley:** Strike_Foward_Jog mit angehobenem Schussbein.
- **Spiegelungen** (`_M`) für den anderen Fuß bzw. die andere Seite: Pass, Schuss, Volley, Kopfball, Annahme, Tackling, Hechtsprung, Abstoß und Seitschritt.
  - Der starke Fuß kommt aus dem Hash des Spielers.
  - 14 % der Abspiele werden mit dem schwachen Fuß gespielt.

### Auswahl nach Situation (`director.ts`)

- **Schuss:**
  - Nach hoher Hereingabe: Volley, selten Seitfallzieher.
  - Im Lauf: Lauf-Schuss.
  - Aus dem Stand: Spannstoß bzw. Innenseite.
- **Pass:**
  - Kurz oder direkt: schnelle Innenseite.
  - Lang im Lauf: Lauf-Schuss-Clip.
  - Sonst: Standardpass.
  - Flanke: je nach Tempo Lauf- oder Standflanke.
- **Annahme:** hoch per Brust; flach mit Annahme-Clip; im Sprint ohne Stopp (Mitnahme in den Laufweg).
- **Abwehr:**
  - Tackling bzw. Grätsche (bei Tempo), Abfangen, Block, Kopfball- oder Fußklärung.
  - Ohne Ball: Jockey bzw. seitliches Laufen, in Ballnähe Abschirmen.
- **Torwart:**
  - Je nach Ballhöhe und seitlichem Abstand: Fangen, Aufnehmen oder Hechtsprung links/rechts.
  - Bei Gegentoren Hechtsprung ohne Kontakt.
  - Abwurf kurz oder lang, Abstoß, Grundstellung, wenn der Ball in der eigenen Hälfte ist.

### Ballkontakt

- Jeder Flug beginnt am Kontaktpunkt des gewählten Clips (Fuß/Kopf/Hände) zum Kontakt-Tick des Servers.
- In der Ausholbewegung läuft der Ball in diesen Punkt.
- **Bahnen:**
  - flach: Rollen mit Reibung
  - hoch: Parabel, lange Bälle setzen auf und rollen aus
  - Flanke: Bogen bis Kopfhöhe
  - Schuss: gestreckt
- **Paraden:** Der Ball prallt an den Händen ab; Abpraller ins Feld werden als zweiter Ball ausgespielt.
- **Dribbling:** Einzelkontakte im Laufrhythmus.

## Gangart: Sprint ohne Zappeln

**Befund im laufenden Spiel:** Kurze Positionskorrekturen (wenige Ticks schnell) schalteten ständig in den Sprint und wieder zurück. Der alte Sprint-Clip lief nur 5,8 m/s, deshalb wurde er bei Topspeed bis 1,8-fach beschleunigt. Die Folge waren eine sehr hohe Schrittfrequenz und rutschende Standfüße.

**Lösung (`director.ts`, `build_anims.py`):**
- **Neuer Sprint-Clip:** ≈ 7 m/s, Zyklus 0,5 s, langer, kraftvoller Schritt.
- **Geschwindigkeit geglättet:** Für die Gangwahl zählt die geglättete Geschwindigkeit.
- **Hysterese:** Ein Sprint beginnt erst bei anhaltend hohem Tempo und endet erst deutlich darunter. Kurze Korrekturen bleiben im Lauf.
- **Abspieltempo:** begrenzt um die echte Clipgeschwindigkeit.

**Messung:** Prüfstand `record3d.mjs --gait`, Seed m3d-1, 14,4 Spieler-Minuten, gleiche Szene vorher/nachher.

| Messung | vorher | nachher |
|---|---|---|
| Sprint-Einstiege je Spieler-Minute | 6,89 | 3,13 |
| davon kürzer als 0,6 s | 49 % | 2 % |
| Schrittfrequenz über 6 m/s | 9,75 Schritte/s | 4,39 Schritte/s |
| Schrittlänge über 6 m/s | 0,77 m | 1,72 m |
| Schrittlänge 3–6 m/s | 0,75 m | 1,38 m |
| Gleiten des Standfußes über 6 m/s | 10,15 m/s | 0,78 m/s |
| Gleiten des Standfußes 3–6 m/s | 5,14 m/s | 0,64 m/s |

### Beschleunigen und Abbremsen (Engine, Stand Dezember 2026)

- Beschleunigung nimmt mit dem Tempo ab (stark aus dem Stand, schwach nahe Höchsttempo); Antritt hängt von Schnelligkeit ab.
- Vor engen Richtungswechseln (> ≈ 70°) wird zuerst geradeaus abgebremst (≈ 7 m/s²), dann neu beschleunigt.
- Kurze Positionskorrekturen laufen höchstens 1,3 m/s: Sie werden als Gehen/Traben gezeigt, nie als Sprint.

**Messung Dezember 2026** (`record3d.mjs --gait`, Seed m3d-1, 15 Spieler-Minuten; gleiche Szene mit alter und neuer Engine):

| Messung | alte Engine | neue Engine |
|---|---|---|
| Sprint-Einstiege je Spieler-Minute | 3,6 | 5,2 (mehr Tiefenläufe und Pressing) |
| davon kürzer als 0,6 s | 2 % | 4 % |
| Schrittfrequenz / -länge < 3 m/s | 2,26/s · 0,84 m | 2,17/s · 0,85 m |
| Schrittfrequenz / -länge 3–6 m/s | 3,29/s · 1,38 m | 3,34/s · 1,39 m |
| Schrittfrequenz / -länge > 6 m/s | 4,39/s · 1,72 m | 4,36/s · 1,73 m |
| Gleiten des Standfußes < 3 / 3–6 / > 6 m/s | 1,79 / 0,75 / 0,95 m/s | 1,71 / 0,79 / 1,02 m/s |

## Tore, Netz, Ball

- **Kein Anhalten vor Toren:** Der Torflug läuft durchgehend bis ins Netz. Bei 2×/4× wird nur der letzte Flug in Echtzeit gezeigt. Die kurze Ruhe (2 s) liegt erst nach Jubel und Rückweg: Die Mannschaften stehen aufgestellt, dann wird angepfiffen.
- **Ursache des Torrucklers (Befund Dezember 2026):** Der ältere Match-Server auf Fly hielt beim Tor-Tick die Übertragung 1,5 s an (`GOAL_HOLD_MS`). Der Client zeigt aber 8 Ticks hinter dem neuesten Bild (`LEAD_TICKS`) und hielt diesen Vorlauf fest. Er blieb deshalb ≈ 1,3 s rund 11 m vor der Torlinie stehen, erst danach flog der Ball ins Netz.
  - Der aktuelle Presenter hält nicht mehr am Tor an; der Client spielt bei einer Server-Pause den Vorlauf bis zum letzten Bild aus (`timeline.test.ts`).
  - In Produktion wirkt das erst nach dem Fly-Deploy des Match-Servers.
  - Zusätzlich gefunden: allgemeines Stocken (≈ 120 ms), weil die Uhr schon bei 2 fehlenden Ticks Vorlauf aufholte, während Bilder gebündelt ankommen. Auf langsamen Geräten (5 fps) schätzte sie das Tempo bei 4× außerdem auf ≈ ¼ und fiel zurück (27,6 statt 45 Ticks/s). Behoben über die Tempo-Schätzung aus einem Zeitfenster, Pausenerkennung in ms und Regelung nach dem Normalschritt.
- **Ausrichtung:** Tore und Netze stehen richtig: Öffnung zum Feld, Netz hinter der Linie.
- **Ball:** weiß und mit Schatten am Boden, in der TV-Ansicht etwas größer dargestellt.

## Inszenierung (`staging.ts`)

- **Torjubel:**
  - Der Torschütze reagiert sofort und läuft jubelnd weg.
  - Die Mitspieler drehen sich zu ihm, laufen hin oder reißen die Arme hoch.
  - Spieler und Fans bleiben in Bewegung; die Fans der Torseite springen, die anderen werden still.
  - Danach stellen sich alle zum Anstoß auf (harter Schnitt, ohne Abblende). Die Aufstellung steht 2 s, dann wird angepfiffen (Tor → Anpfiff ≈ 7,5 s, Jubelton 7–8 s).
- **Foul:**
  - Der Kontakt ist am Tatort zu sehen.
  - Ein leichtes Foul lässt das Opfer stolpern. Ein hartes Foul bringt es zu Fall; es bleibt liegen und steht wieder auf.
  - Zeitlich passend zum Pfiff, danach Freistoß bzw. Wiederanpfiff.
- **Eckball:**
  - Vor der Ausführung sind Fahne, Ball und Schütze im Bild.
  - Anlauf und Fußkontakt sind zu sehen, die Kamera folgt dem Flug.
  - Gilt an allen 4 Ecken, auch auf der Kameraseite.
  - Die Engine meldet dafür den Schützen im Snapshot (`setPiece.taker`, nur Anzeige).

## Stadion: Editor und Bau

- **Derselbe Bau überall:** Editor (`Stadium3D.tsx`) und Live-Spiel nutzen `buildStadium()` mit `stadiumLayout()`.
- **Editor (Finanzen → Stadion):**
  - Drehbares 3D-Modell, startet in schräger Seitenansicht. Drehen und Zoomen mit Maus (ziehen, Rad) und Touch (ein Finger drehen, zwei Finger zoomen/verschieben).
  - Ansichten „Schräg“, „Oben“ und „TV“ (wie im Spiel).
  - Änderungen erscheinen sofort. Gerendert wird nur bei Bewegung oder Änderung (schont den iPad-Akku).
- **Einstellungen je Verein:**
  - Rasenfarbe; Mähmuster längs, quer oder Schachbrett.
  - Linienfarbe.
  - Netz einfarbig oder zweifarbig gestreift.
  - Form: Arena (runde Ecken), geschlossenes Rechteck oder Einzeltribünen mit offenen Ecken.
  - Je Seite (Haupttribüne, Gegengerade, Heimkurve, Gästekurve): vorhanden ja/nein, Höhe 1–5, Ränge automatisch/1/2/3.
  - Dazu wie bisher Tribünen-, Sitz- und Akzentfarbe, Vereinsfarben und Dach.
- **Plätze = Kapazität:** Das Design verteilt nur die vorhandenen Plätze. Alle Seiten wachsen mit einem gemeinsamen Maßstab, gewichtet nach Höhe, bis die gezeichneten Sitze der Kapazität entsprechen (± 3 %).
  - Mehr Plätze gibt es nur über den Ausbau mit den bestehenden Kosten.
  - „Nach dem nächsten Ausbau ansehen“ zeigt das größere Stadion vorab.
  - Reichen die gewählten Seiten nicht für die Kapazität, baut der Editor eine Seite zusätzlich und zeigt einen Hinweis.
- **Speichern:** RPC `save_stadium_design` je Verein. Die Prüfung `fd_valid_stadium_design` ist um die neuen Felder erweitert (Migration `20261221000058_stadium_design_3d.sql`).
  - Bestehende Stadien bekommen Form und Höhen aus ihrem alten Stil: klassisch = offen, modern = Rechteck, Arena = rund, traditionell = hohe Haupttribüne.
  - Farben und Kapazität bleiben erhalten.

## Zuschauer (`crowd.ts`, `crowdPlan.ts`)

- **Echte Auslastung:**
  - Die Zuschauerzahl des Spiels wird auf die vorhandenen Ränge verteilt.
  - Heimkurve und Haupttribüne füllen sich zuerst, Oberränge und Ecken bleiben leerer, die Blöcke sind unterschiedlich dicht.
  - Leere Plätze zeigen die Sitzfarbe. Ausverkauft sieht voll aus.
- **Fans nur auf vorhandenen Tribünen.**
- **Gästeblock:** rund 8 % der Zuschauer (höchstens 10 % der Kapazität), dicht und in Gästefarben, in der Mitte der Gästekurve. Fehlt sie, sitzen die Gäste auf der Gegengerade bzw. Haupttribüne an der Gästeseite (Ersatzblock).
- **Ultras:** voll besetzter Block in der Mitte der Heimkurve oder im Block der Gruppe, ständig in Bewegung.
- **Bewegung:** versetzt und dezent, im Shader (keine Einzelobjekte). Bei Toren springen fast alle Fans der Torseite, die anderen werden still.
- **Fahnen:** wehende Schwenkfahnen der Heimfans, Ultras und Gäste in ihren Designs und eigenen Mustern (1 Zeichenaufruf für alle).
- **Banner:** Ultras-Banner und Gästebanner hängen an der Brüstung vor ihrem Block, Zaunbanner der Choreo an ihrer Seite. Alle sind vom Spielfeld aus lesbar.
- **Choreo:** Pappkarten und Blockfahne erscheinen im richtigen Block, mit Muster, Symbol und Text wie im 2D-Editor.
  - Im Einlauf läuft die Szenenfolge auf derselben Zeitachse wie in 2D, mit Aufdecken.
  - Danach ist sie zu Spielbeginn und nach der Pause zu sehen; beständige Fahnen und Banner bleiben.
  - Fehlt die Tribüne, übernimmt der Ersatzblock.
- **Fankultur wie in 2D:** eigene Fahnen und Ultras oder automatisch erzeugte; Gäste mit eigenen Fahnen oder automatischen.

## Einlauf-Schwenk

- Im Einlauf zeigt die Seite wie bisher die 2D-Choreo. Die 3D-Ansicht wird dabei unsichtbar vorgeladen:
  - Alle Shader werden vorab übersetzt, auch die der Spieler und die Schattenvarianten (ein Zeichendurchgang mit 1 Pixel). Danach wird je Bild eine Textur hochgeladen (Zuschauer, Choreo, Fahnen, Banner).
  - Beim Umschalten in den Schwenk wird kein Shader mehr übersetzt (Test prüft die Programmzahl). Im Software-Rendering sank der einmalige Bildabstand beim Umschalten von 1,7 s auf ≈ 0,5 s; auf echter GPU nicht gemessen.
- **Die letzten 5,5 s bis zum Anpfiff:**
  1. Schrägtotale von der Gegengerade mit der Haupttribüne als Kulisse.
  2. Hoch über die Heimecke, dann an der Heimtribüne entlang (Fans, Ultras, Fahnen, Choreo).
  3. Drehung zum Spielfeld und weicher Übergang in die Fernsehkamera.
- Der Schwenk endet genau mit dem Einlauf und verzögert den Anpfiff nicht. Leere Plätze sind auch hier sichtbar.
- Die Choreo folgt der Szenenfolge: Endet sie mit Karten oder Blockfahne (alle Vorlagen außer „Finale“), steht diese im Schwenk in der Heimkurve.
- **„Einlauf überspringen“** beendet den Einlauf sofort, ohne Schwenk.
- Die Spieler erscheinen erst mit dem Anpfiff. Vorher meldet der Server Platzhalterpositionen.

## Engine-Änderung: Abpraller nach Paraden

- **Bisher:** Paraden gingen zu 32 % zur Ecke, sonst hielt der Torwart den Ball fest.
- **Jetzt:** 12 % der Paraden springen ins Feld (`PARRY_LOOSE = 0.44`). Wer zuerst am Ball ist, entscheidet: Nachschuss oder Klärung.
- **Balance unverändert:** über 600 Partien (Stärke 80 gegen 80) gleich viele Tore (3,60 je Spiel) und gleiches xG (3,48). Die Ecken sind unverändert. Messung: `node scripts/match-stats.mjs 600`.
- **Test „Taktik wirkt“:** Weil sich die Zufallsfolge verschiebt, mittelt der Test jetzt über 6 Seeds. Die Schwelle (+4) bleibt unverändert.

## Prüfstand (nur Dev-Server)

`apps/web/e2e/m3d.html` liegt unter `http://localhost:5199/e2e/m3d.html`:
- **`?view=types&side=front|back&gk=0|1&kit=solid|stripes|hoops`:** nummerierte Übersicht der 50 Typen.
- **`?view=wing&tempo=1|0.25&cam=tv|high|behind&hud=1`:** Flügelangriff (`e2e/wingAttack.ts`) über denselben Darstellungsweg wie ein echtes Spiel.
  - Spielzug: Steilpass, Mitnahme im Sprint, Dribbling, Rückpass, Direktschuss, Parade, zweiter Ball, Klärung.
  - `tempo=0.25` zeigt ihn in Zeitlupe.
- **`?view=match&seed=…&tempo=1&cam=tv`:** Live-Match mit lokaler Engine.

Bilder: `docs/match3d/wing_tv.jpg` (TV-Kamera), `wing_close.jpg` (Kontakte in Nahaufnahme), `wing_slow.jpg` (Zeitlupe).

## Tests

- `npm run e2e -w @fd/web -- -g "3D-Ansicht"`: gegen den echten Match-Server.
  - Start in 3D, Umschalten ohne Zustandsverlust.
  - Tempo gegen die KI sofort.
  - Zwei Manager: schneller nur gemeinsam, langsamer sofort.
  - Gleichlauf beider Clients, Ansicht lokal.
- **Server:** `presenter.test.ts` (Dauer 327 s ± Haltezeiten, Halbzeit ≈ 164 s, Tor → Wiederanstoß ≈ 7,5 s, kein Anhalten im Torflug, Haltezeit nur an der Neuaufstellung), `wsServer.test.ts` (Tempo-Abstimmung).
- **TV-Kamera:** `tvCamera.test.ts` (Neigung und Bildbreite im Mittelfeld, Angriffsdrittel mit Raum in Spielrichtung, ruhig bei kurzen Pässen, langer Ball bleibt im Bild, Torschuss-Framing, kein Überschwingen).
- **Inszenierung:** `staging.test.ts` (Foulopfer läuft in natürlichem Tempo zur Serverposition, Torjubel übernimmt eine laufende Inszenierung ohne Sprung).
- **Client-Uhr:** `timeline.test.ts` (gebündelte Bilder mit 90 ms Schwankung ohne Stocken, gleichmäßige Schritte bei 60 fps, 4× und Tempowechsel bei 5 fps, Server-Pause wird bis zum letzten Bild ausgespielt).
- **Engine-Bewegung:** `packages/engine/test/movement.test.ts` (Beschleunigung, Abbremsen vor Wende, langsame Korrekturschritte, Höchsttempo, Freilaufen, Aufdrehen/Ablegen, Gegenpressing).

## Messwerte (Stand dieses Pakets)

Gemessen nur im Container mit Software-Rendering (Chromium + SwiftShader, keine GPU). **Ein iPad stand nicht zur Verfügung.** Die Werte sind eine Untergrenze und keine Aussage über echte Geräte.

| Messung | Wert |
|---|---|
| Spieldauer Anstoß → Abpfiff (1×, 3D-Live-Ansicht, echter Match-Server) | 336,3 s ≈ 5:36 min (3 Tore; 327 s Spiel + 3 s Pause + 2 s je Wiederanstoß nach Tor) |
| Messumgebung ganze Partie | Chromium headless, SwiftShader (keine GPU), Fenster 1280 × 800, 3D-Bild 960 × 540, DPR 1; Faktor automatisch (startet bei 1,5, regelt bei < 45 fps auf 1 herunter ⇒ Puffer 960 × 540) |
| Bildrate ganze Partie (3D-Live, 960 × 540) | Median 7 fps (7–8), Draw Calls 71–103 |
| Durchgehend 3D (ganze Partie) | 0 Bilder ohne 3D, 0 Sprünge ohne Schnitt (erster Messlauf dieses Pakets: 14), 12 harte Schnitte, 13 Aufholläufe; größte Spielerbewegung je Bild ohne Schnitt 1,72 m (bei 7–8 fps) |
| Gleicher Angriff vorher/nachher (Seed m3d-1, 0–26 s, 1280 × 720, 25 fps, Faktor 1,5 fest ⇒ Puffer 1920 × 1080) | Abblendbilder 30 → 0; Ballsprung bis 14,3 m → keiner (Ball im Bogen an den Ausführungsort, höchstens 1,97 m je Bild beim Schuss) |
| Tor → Wiederanstoß (Echtzeit, 1×) | 7–8 s (Presenter-Test), E2E Heim- und Auswärtstor im Bereich 6,4–9 s |
| Bildrate TV-Ansicht, eigenes Stadion, 35 % Auslastung (1280 × 720) | Median 9 fps (8–10) |
| Bildrate TV-Ansicht, ausverkauft (≈ 30.000, 20 Fahnen) | 1280 × 720: Median 8 fps (8–9) · 1024 × 768: Median 8 fps (7–8) |
| Bildrate im Einlauf-Schwenk | Median 8–9 fps |
| Bildrate vorher (ohne Zuschauer-Shader, gleiche Messung) | Median 9 fps |
| Umschalten 2D-Einlauf → 3D-Schwenk | einmalig ≈ 0,5 s Bildabstand (vorher 1,7 s), keine Shader-Übersetzung mehr |
| Draw Calls / Dreiecke (TV-Ansicht) | 90–122 / ≈ 150 000 |
| Abstand Bild ↔ Server | 1×: ≈ 7,8 Ticks, 2×: ≈ 8,6 Ticks, 4×: ≈ 8,0 Ticks (E2E bei 7–8 fps; gezeigtes Tempo 4×: 45,4 Ticks/s bei 45,4 Ticks/s Server); zwei Manager bei 4×: beide ≈ 5,9 Ticks (4 fps je Client) |

**Auf dem iPad noch zu messen:** Bildrate in TV-Ansicht und Schwenk. Hinweise liefern `__fd.view3d()` im Prüfstand (fps, Draw Calls, Dreiecke, Programme) bzw. die HUD-Zeile in `m3d.html?hud=1`. Mit `prefers-reduced-motion` stehen Zuschauer und Fahnen still.

## Bekannte Schwächen

- **Gleiten bei langsamen Richtungswechseln:** Unter 3 m/s gleitet der Standfuß im Mittel ≈ 1,7 m/s, bei Drehungen (> 1,5 rad/s) ≈ 2,3 m/s, ohne Drehung ≈ 1,1 m/s. Ursache ist der Wechsel der Clip-Mischung (vorwärts ↔ seitwärts) ohne Fußfixierung. Ein weicher Blickwechsel und eine geringere Drehrate brachten nichts Messbares; nötig wäre Fuß-IK. Bestand schon vor diesem Paket (alte Engine 1,79 m/s).

- **Sprint bei Topspeed:** Der neue Sprint-Clip läuft ≈ 7 m/s, die Engine erreicht bis 8,6 m/s. Darüber wird der Clip leicht beschleunigt (begrenzt). Das Zappeln ist behoben (siehe „Gangart“).
- **Ballannahme:** Der Annahmepunkt kann um ≈ 0,5 m vom Fuß abweichen, wenn der Spieler im letzten Moment die Richtung ändert. Der Ball wird dann kurz nachgeführt.
- **Downloadgröße:** Die Modelle haben ≈ 5 MB (gzip ≈ 2,4 MB). Komprimierung (Meshopt/Draco) ist noch nicht eingesetzt.
- **Noch nicht genutzte Bewegungen:** Einwurf und Drehung mit Ball. Einwürfe werden als normaler Pass gezeigt.
- **Bildrate:** Auf echter GPU und auf dem iPad ist sie noch nicht gemessen. Im Container (SwiftShader) regelt die Automatik die Überabtastung auf 1 herunter; die Schärfegewinne durch 1,5×/2× zeigen sich dort nur mit festem Faktor (`?pr=1.5`).
- **Aufholläufe bei Szenenwechseln:** Versetzt der Server einzelne Spieler um bis zu 12 m (Einwurf, Freistoß), laufen sie in 0,6–2 s hin (Spitze ≈ 9 m/s). Das ist sichtbar schneller als der Rest, aber kein Sprung; weiter Versetzte werden geschnitten.
- **Annahmebild in den Serverdaten:** Im Bild, in dem ein Flug endet, liegt der Ball schon am Fuß des laufenden Empfängers (bis ≈ 43 m/s scheinbarer Ballweg). Die 3D-Ansicht überbrückt das (`ball.ts`, Übergang ≈ 0,1 s); die Ursache in der Engine ist nicht behoben.
- **Einlauf:** Vor dem Anpfiff läuft weiterhin die 2D-Choreografie, nur die letzten 5,5 s sind der 3D-Schwenk. Von Anstoß bis Abpfiff ist alles 3D.
