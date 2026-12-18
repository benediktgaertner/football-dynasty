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
  - Nur wenn das Gerät kein WebGL kann oder die 3D-Daten nicht laden, fällt die Seite auf „Simulation“ zurück. Der Einlauf ab „Spiel starten“ ist ebenfalls 3D (siehe „Einstieg ab „Spiel starten““); „▦ Simulation“ zeigt dort die 2D-Choreografie.

## Aufbau (apps/web/src/match3d)

| Datei | Aufgabe |
|---|---|
| `MatchView3D.tsx` | Renderer (Renderauflösung, Kantenglättung, Texturfilter), Bildschleife, Schnitte ohne Abblende, Kennzahlen (fps, Draw Calls, Dreiecke, Schnitte, Renderauflösung) |
| `tvCamera.ts` | Fernsehkamera: Position, Schwenk, Zoom, Vorlauf in Spielrichtung, Schuss-Framing, Dämpfung (getestet in `tvCamera.test.ts`) |
| `timeline.ts` | Bildverlauf des Servers als tickgenaue Zeitfunktion; läuft `LEAD_TICKS = 8` Ticks hinter dem neuesten Bild (Vorlauf für Ausholbewegungen) und folgt dem Server-Tempo. Schätzt das Tempo aus den letzten ≈ 1,2 s (robust gegen gebündelt eintreffende Bilder), baut den Vorlauf erst nach 360 ms ohne Bild ab (`DRAIN_AFTER_MS`) und regelt nach dem normalen Schritt weich nach: kein Stocken, Vorlauf ≈ 8 Ticks bei 5–60 fps und 1×–4× |
| `director.ts` | Bewegungsregie: Laufzyklen im Gleichtakt, Abspieltempo = echte Geschwindigkeit; Aktionen werden so geplant, dass der Kontakt-Frame des Clips genau auf den Kontakt-Tick des Servers fällt |
| `footLock.ts` | Standfuß fixiert: Zwei-Gelenk-IK der Beine während der Standphase (siehe „Standfuß fixiert“) |
| `ball.ts` | Ballmodell: Flugbahnen zwischen den Kontaktpunkten am Körper, Dribbling, Ball in den Händen, freie Bälle und Abpraller |
| `clipInfo.ts` | Auswertung je Statur: Kontaktpunkt (Fuß/Kopf/Hände) im Modellraum, Laufphase, Wurzelweg (Hechtsprung, Grätsche) |
| `appearance.ts` | 50 Spielertypen, stabile Zuordnung über Hash der Spieler-ID; Vereinsfarben, Trikotmuster und Rückennummern aus den Teamdaten |
| `playerModel.ts`, `playerMaterial.ts` | Spielerinstanz mit gemeinsamem Skelett, Trikot/Hose/Stutzen/Schuhe/Handschuhe im Shader eingefärbt, Rückennummer |
| `stadium.ts` | Rasen 105 × 68 m (Farbe, Mähmuster) mit Linien nach Regelwerk, Tore 7,32 × 2,44 m mit Netz (ein- oder zweifarbig), Ränge nach Stadionbau, Banden, Licht, Schatten – **derselbe Bau im Editor und im Spiel** |
| `stadiumLayout.ts` | Stadionbau ohne three.js: Design (Form, Seiten, Höhe, Ränge) + Kapazität → Ränge mit Reihen, Höhe, Dach; gezeichnete Sitze = Kapazität |
| `crowd.ts`, `crowdPlan.ts` | Zuschauer: echte Auslastung, Gästeblock, Ultras, Bewegung, Fahnen, Banner, Choreo (Plan rein rechnerisch und testbar) |
| `staging.ts` | Inszenierung: Torjubel, Fouls (Stolpern/Fallen), Eckbälle (Schütze, Anlauf, Kamera) |
| `Stadium3D.tsx` | drehbares 3D-Stadionmodell für den Stadioneditor (mit Baukasten-Teilen und 3D-Fans) |
| `intro.ts` | Einstieg ab „Spiel starten“: Totale, Tunnel, Aufstellung, Übergang – reine Funktion der Einlaufzeit (getestet in `intro.test.ts`) |
| `stadiumTypes.ts` | 20 Stadiontypen, Größenklasse aus der Kapazität, stabile Zuordnung je Verein (getestet in `stadiumTypes.test.ts`) |
| `stadiumKit.ts` | Bauteile aus `stadium_kit.glb` je Typ setzen: Dächer, Stützen, Flutlicht, Ecken, Tunnel, Treppen, Mundlöcher, Eingänge, Fassaden, Anzeigetafeln |
| `fans3d.ts` | 3D-Fans aus `fans.glb` als Instanzen in Blöcken, 4 Detailstufen, Haltungen und Reaktionen im Vertex-Shader |
| `pitchProfile.ts` | Rasenprofil je Heimverein (Grünton, Mähmuster, Streifenbreite, Kontrast) |
| `packages/shared/src/ballPath.ts` | Ballweg eines Abspiels (Rollen mit Reibung, Bogen, Aufsetzer) – dieselbe Formel in Engine und 3D-Ansicht |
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
- **Dribbling (`ball.ts`, `dribble()`, Dezember 2026):** Der Ball ist nicht am Fuß angeheftet, sondern rollt in Abschnitten von Berührung zu Berührung.
  - Jeder Abschnitt beginnt am zuletzt gezeigten Ort und zur Zeit des letzten Bildes. Er endet vor dem Fuß, und zwar an der Stelle, an der der Spieler laut Serverbahn zum Ende des Abschnitts steht.
  - Langsam (< 1,5 m/s): Berührungen alle 0,42 s, eng am Fuß. Laufen: alle 0,5 s. Sprint: alle 0,62 s, weiter vorgelegt, der Ball rollt dazwischen aus (Rollkurve mit Reibung).
  - Die nächste Berührung kommt bevorzugt, wenn der starke Fuß in der Laufphase vorn ist.
  - Vor einem Pass oder Schuss endet der letzte Abschnitt genau im Kontaktpunkt der Schuss- bzw. Passbewegung zum Kontakt-Tick. Der Flug beginnt dort ohne Versatz.
  - Annahme aus der Luft: Die Höhe klingt im ersten Viertel des Abschnitts auf Bodenhöhe ab.

### Ruckler: Ursachen und Messung (Dezember 2026)

Messung mit `stutter.mjs`: dasselbe Server-Band (Tape m3d-1, 30 s bei 1×, 164 Serverbilder, simulierter Netz-Jitter), virtuelle Uhr, 60 Bilder/s. Gezählt wird jedes Bild, in dem das Balltempo unter 40 % bzw. über 190 % des Medians der 12 Nachbarbilder liegt, in der Welt und am Bildschirm.

**Ursachen**
- Der Dribbelball war starr an den Fuß gekoppelt und hüpfte mit Tempo, Drehung und Laufphase mit. Die Folge waren Stopper und Sprünge in fast jedem Laufzyklus.
- Beim Übergang vom freien Ball zum Fuß sprang der Ball um bis zu 0,6 m an den Fuß (Tempoverhältnis im Übergangsbild im Median 32,8).
- Vor dem Abspiel stand der Ball am Kontaktpunkt still, bis der Flug begann.
- Nach der Ballannahme schnappte der Ball über das Abklingen des Versatzes an den Fuß.
- Kein Ruckler sind dagegen Renderuhr und Flugbahnen: Die Uhr hat keine Sprünge, im Flug läuft der Ball nie rückwärts, und die Engine-Bahn ist stetig. Die 33 „Stillstände“ der Uhr sind die Bilder vor dem ersten Serverbild. Die gezählten Stopper bei Pässen und hohen Bällen liegen alle im Bild des Fußkontakts (τ < 0,03): Der Ball wechselt dort gewollt von Ruhe auf Flugtempo.

**Ergebnis am Fuß (756 Bilder; Stocken/Sprung Welt, Stocken/Sprung Bildschirm)**

| Kamera, Netz | vorher | nachher |
|---|---|---|
| TV-Kamera, Jitter | 36 / 14 / 39 / 16 | 21 / 1 / 17 / 2 |
| feste Kamera, Jitter | 36 / 14 / 39 / 15 | 21 / 1 / 16 / 3 |
| TV-Kamera, gebündelte Pakete | 29 / 14 / 31 / 15 | 21 / 3 / 15 / 3 |

- Übergang vom freien Ball zum Fuß: Das Tempoverhältnis im Median sinkt von 32,8 auf 9,5. Der Höchstwert (≈ 6280) ist vorher wie nachher der gewollte Schnitt zum Anstoß nach dem Tor.
- Bei Schnitt oder Neuaufstellung beginnt der Dribbelabschnitt direkt am Fuß. Ohne diese Regel rollte der Ball nach einem Tor in 0,5 s vom Tor zum Anstoßpunkt, und die Kamera schwenkte mit.
- Die verbleibenden Stopper am Fuß liegen an Ballannahmen und Abspielen. Dort bremst der Ball gewollt ab, oder er wird angenommen.

**Vergleichsvideo:** `vorher_pass_dribbling.mp4` / `nachher_pass_dribbling.mp4` (gleiches Tape ab Tick 180,5, 9 s, 30 Bilder/s, 960 × 540, TV-Kamera, 1×), aufgenommen mit `record3d.mjs --tape`.

### Eckviertelkreise

Die Viertelkreise an den Eckfahnen zeigten nach außen, weil `RingGeometry` nach `rotateX(−90°)` die Breite spiegelt (Ringpunkt (cos a, sin a) → Platz (dx = cos a, dy = −sin a)). Jetzt zeigen alle vier Bögen ins Feld. Abgesichert durch den Test `cornerArcs.test.ts`.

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

### Standfuß fixiert (Fuß-IK, `footLock.ts`, Dezember 2026)

Während der Standphase bleibt der aufgesetzte Fuß an seinem Punkt auf dem Rasen stehen. Das gilt auch, wenn Körperweg
und Laufschleife nicht genau zusammenpassen, etwa bei einem Tempo zwischen zwei Clips, bei einer Mischung aus
Seitwärts- und Rückwärtslauf oder bei einer Drehung im Lauf.
- **Was sich bewegt:** Der Körper bleibt auf der Serverposition. Nur Oberschenkel und Unterschenkel werden analytisch
  gebeugt (Zwei-Gelenk-IK in der Beugeebene der Animation). Der Fuß behält seine Ausrichtung aus der Animation.
- **Standphase:** Es gilt der tiefere Fuß, wenn sein Knöchel höchstens 3 cm über dem tiefsten Wert der letzten
  Schritte liegt. Fixiert wird nur die Lage auf dem Rasen (x/z), die Höhe kommt aus der Animation, damit das Abrollen
  sichtbar bleibt.
- **Loslassen:**
  - Beim Abheben wird die Fixierung in 0,1 s ausgeblendet.
  - Sofort losgelassen wird, wenn der Punkt mehr als 0,4 m entfernt ist oder die Figur mehr als 1,5 m springt
    (Schnitt).
- **Nicht aktiv:** bei Aktionen (Pass, Schuss, Grätsche, Torwart), am Ball (Dribbling), unter 0,4 m/s und bei
  unsichtbaren Figuren.
- **Abschalten im Prüfstand:** `handle.current.debug.director.footLock = false` bzw. `record3d.mjs --nofootlock`.

**Messung** (`record3d.mjs --gait`, Seed m3d-1, gleiche Szene ohne/mit Fixierung):

| Messung | ohne | mit |
|---|---|---|
| Gleiten des Standfußes < 3 / 3–6 / > 6 m/s | 1,59 / 1,01 / 1,17 m/s | 0,99 / 0,73 / 0,79 m/s |
| Knöchel des fixierten Fußes (Mittel) | 0,88 m/s | 0,02 m/s |
| Fußspitze des fixierten Fußes (Mittel, Abrollen) | 0,91 m/s | 0,20 m/s |
| Schrittfrequenz < 3 / 3–6 / > 6 m/s | 2,21 / 3,3 / 4,28 Schritte/s | unverändert |
| Schrittlänge < 3 / 3–6 / > 6 m/s | 0,83 / 1,4 / 1,71 m | unverändert |

Die Gleit-Messung nimmt je Bild den tieferen Fuß, also auch die Übergänge um das Aufsetzen und Abheben. Deshalb bleibt
dort ein Rest von 0,7–1 m/s, obwohl der fixierte Knöchel praktisch steht.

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

## Einstieg ab „Spiel starten“ (`intro.ts`, Dezember 2026)

Vorher zeigte der Einlauf die 2D-Choreografie und schwenkte nur in den letzten 5,5 s in 3D. Jetzt ist der ganze Einlauf 3D – im eigenen Stadion, mit den eigenen Fans und der gespeicherten Choreo:

1. **Totale** (kurzer Einlauf ≈ 20 % der Zeit, mindestens 3 s; mit Hymne 7 s): Luftbild schräg über dem Stadion, Richtung, Höhe und Abstand je Stadiontyp (`opening`), langsamer Bogen um 7°. In der zweiten Hälfte gleitet die Kamera auf die Choreo und hält sie einige Sekunden ruhig im Bild.
2. **Tunnel:** Die Mannschaften kommen nebeneinander aus dem Spielertunnel in der Mitte der Haupttribüne (Lage des Tunnels aus dem Stadionbau), Kamera flach am Spielfeldrand mit Blick in den Tunnel, folgt der Spitze. Gehtempo 1,45–1,9 m/s, Ecken der Laufwege abgerundet (kein Richtungssprung), weiches Abbremsen auf den letzten 0,7 m.
3. **Aufstellung zur Hymne** (nur wenn der Einlauf ≥ 45 s dauert, also mit hochgeladener Hymne): beide Reihen 8 m vor der Seitenlinie, Blick zur Haupttribüne. Kamera im 9-s-Takt: Fahrt an den Gesichtern der Heimreihe entlang, Choreo, Fahrt an der Gästereihe, beide Reihen von der Haupttribüne (harte Schnitte).
4. **Übergang** (4,5–6,5 s): Weitwinkel von der Haupttribüne, die Spieler gehen auf ihre Anstoßpositionen (höchstens 7,5 m/s, am Ende exakt auf der Serverposition), die Kamera geht in den letzten 2,6 s weich in die Fernsehkamera über. Danach Anstoß.

- **Zeitachse:** Alles ist eine reine Funktion der Einlaufzeit, die der Match-Server vorgibt (`walkoutStartedAt`/`walkoutEndsAt`; 12 s ohne Hymne, sonst Hymnenlänge + 2,5 s, höchstens 6 min). Gleiche Zeit ⇒ gleiches Bild: Im Multiplayer sehen beide Manager und alle Zuschauer dieselbe Phase, wer später kommt, steigt in der laufenden Phase ein. Meldet der Heim-Browser die Hymnenlänge erst nachträglich, verlängert der Server den Einlauf und das Drehbuch wird neu berechnet.
- **Uhr beim späten Einstieg (`matchClient.ts`):** Der Server schickt die Restzeit des Einlaufs. Verarbeitet ein Gerät die
  Nachricht verspätet (z. B. während es Stadion und Fans lädt), lag das Ende bisher um diese Wartezeit zu spät, und der
  Einstieg lief bis zu ≈ 2,6 s hinter dem anderen Manager. Jetzt gilt bei demselben Einlauf die früheste Schätzung;
  eine neue Dauer (nachgemeldete Hymnenlänge, Tempo) wird übernommen. Unit-Test in `matchClient.test.ts`.
- **Countdown-Leiste:** „Anpfiff in …“ hat eine feste Breite und gleich breite Ziffern. Vorher wurde die zentrierte Leiste
  jede Sekunde schmaler oder breiter, und der Knopf „Einlauf & Hymne überspringen“ rutschte mit.
- **Spieler:** Während des Einstiegs kommen Position, Tempo und Blickrichtung aus dem Drehbuch (`Director.intro`), die Laufanimation aus dem echten Tempo (Gehen, Traben). Reihenfolge nach Rückennummer, Torwart an zweiter Stelle.
- **Hymne:** Der Klick auf „Spiel starten“ entsperrt den Ton sofort (`stadiumSound.unlock()` im Klick, Browser-Autoplay-Regel). Die Hymne startet an der laufenden Stelle (Versatz = verstrichene Einlaufzeit). Ist der Ton aus („🔇“, `fd-sound`), wird kein Audio-Kontext angelegt und nichts abgespielt.
- **Laden:** Die 3D-Ansicht lädt Spieler, Stadion-Baukasten und Fans parallel und übersetzt alle Shader vor dem ersten Bild (`compileAsync`). Bis dahin steht der Einstieg auf „laden“; danach springt er an die aktuelle Stelle.
- **„Einlauf überspringen“** beendet den Einstieg für alle sofort (gemeinsame Abstimmung wie bisher), ohne Übergangsfahrt.
- **„▦ Simulation“** zeigt während des Einlaufs die 2D-Choreografie wie bisher.

## Stadiontypen (`stadiumTypes.ts`, `stadiumKit.ts`, Blender-Baukasten)

- **20 Typen** in drei Größenklassen: klein ≤ 15.000 (6 Typen), mittel ≤ 40.000 (7), groß darüber (7). Ein Typ legt die Architektur fest: Grundform und Seitenhöhen (wenn der Verein im Editor nichts eingestellt hat), Dachart (Satteldach, Kragdach, Fachwerk, Glas, Membran, Seildach, Bogen), Stützen (Säulen, Kragträger, Pylone mit Seilen), Flutlicht (Masten, Ecktürme, Lampenleiste am Dach), Ecken (offen, Treppentürme, Videowände, geschlossen), Tunnel, Anzeigetafeln, Eingangsgebäude, Fassaden- und Sitzfarben und die Eröffnungskamera.
- **Zuordnung:** Größenklasse aus der Kapazität, innerhalb der Klasse stabil aus der Vereins-ID (FNV-Hash). Bestehende Spielstände und KI-Vereine brauchen keine Datenänderung. Im Stadioneditor kann der Verein einen Typ wählen (`design.type`, Auswahlfeld „Stadiontyp“); dieser hat Vorrang. Wächst das Stadion in eine andere Klasse, wechselt es wie bei einem Neubau zum Typ derselben Position in der neuen Klasse.
- **Ränge weiter aus der Kapazität:** Der Baukasten liefert nur das Bauliche drumherum. Sitze und Ränge entstehen wie bisher aus Kapazität und Vereinsdesign (gezeichnete Plätze = Kapazität).
- **Blender:** `scripts/blender/build_stadium_kit.py` → `apps/web/public/models/stadium_kit.glb` (≈ 200 KB) und `assets/blender/stadium_kit.blend`. Bauteile: Fachwerk, Kragträger, Säule, Pylon, Seil, Bogen, Membran, Flutlichtturm und -kopf, Rohrmast, Lampenleiste, Spielertunnel, Mundloch, Treppenstufe, Treppenturm, Anzeigetafel, Eingangsgebäude, Fassadenfeld. Die Web-Ansicht setzt sie je Typ als Instanzen (wenige Zeichenaufrufe).
- **Übersicht:** `docs/match3d/stadiontypen.jpg` (alle 20 Typen aus der Eröffnungskamera, beschriftet).

## Zuschauer in 3D (`fans3d.ts`, `fans.glb`)

- **Modelle:** `scripts/blender/build_fans.py` → `fans.glb` (≈ 30 KB). Kopf, Haare, Rumpf, Ober-/Unterarme, Hände, Beine, Schuhe; Grundform sitzend, Formschlüssel „Stand“ für stehend. Vier Detailstufen: LOD0 556 Dreiecke (nah, Einlauf und Seitenfahrten, höchstens 3.000 Fans im Umkreis von 34 m), LOD1 92 (Fernsehkamera), LOD2 52 (Gegenseite), LOD3 26 (Totale). Die Stufe wählt sich je Block aus Abstand und Bildwinkel, mit Hysterese gegen Flackern.
- **Kleidung und Farben:** Kleidung in Vereinsfarben (Heim, Ultras) bzw. Gästefarben im Gästeblock, dazwischen Alltagsfarben; Hautton und Haare gemischt.
- **Haltungen:** sitzen, stehen (Ultras und Gäste immer), klatschen, Schal über dem Kopf (Einlauf), Arme hoch und Springen bei Toren der eigenen Seite – je Fan zeitversetzt, im Vertex-Shader (keine Einzelobjekte).
- **Auslastung:** Ein Fan steht nur auf belegten Plätzen (Auslastung, Gästeblock, Ultras wie bisher); freie Plätze zeigen die Sitzfarbe. Treppen, Mundlöcher und Tunnel bleiben frei.
- **Volles Großstadion (81.000, Typ 20 „Steilkurve“, ≈ 76.000 3D-Fans, Derby-Choreo):** Fernsehkamera ≈ 770.000 Dreiecke / 99 Draw Calls, Seitenfahrt 1,9–2,1 Mio. / 55–65, Totale 2,4 Mio. (vorher 4,0 Mio.) / 156. Rechenzeit der Zuschauer < 0,6 ms je Bild.

## Choreo in 3D

- Die gespeicherte Choreo (ChoreoV2 aus dem normalen Choreo-Editor) erscheint im richtigen Block: Das **Kartenmosaik halten einzelne Fans** über den Kopf (Karte in den Händen, Farbe je Fan aus dem Choreo-Bild, Wechsel der Bilder je Szene wie in 2D). **Blockfahnen, Schwenkfahnen und Spruchbänder** haben Träger: Fahnen in der Hand eines Fans, Spruchbänder hält die erste Reihe.
- Die Eröffnungskamera kennt den größten Choreo-Bereich (`crowd.choreoFocus()`) und fährt in der Totale dorthin.
- **Geprüft mit einer asymmetrischen Choreo** (im normalen Editor gespeichert: Westkurve gestreift mit Schwenkfahnen unten, Karten nur auf der linken Hälfte der Nordtribüne, Spruchband „NUR DER FCT“ im Süden): erscheint in 3D seitenrichtig (nicht gespiegelt), in der Totale lesbar, Karten in Fanhänden. Bild: `docs/match3d/choreo_asymmetrisch.jpg`.
- Fehlt die Tribüne, übernimmt der Ersatzblock (wie bisher).

## Rasenprofil je Heimverein (`pitchProfile.ts`)

- Der Heimverein bestimmt den Platz: Grünton (6 natürliche Töne), Mähmuster (quer, längs, Schachbrett), Streifenbreite (4,5 / 5,25 / 6 / 7 m) und Kontrast (4 Stufen, ruhig – kein Flimmern beim Schwenk).
- Ohne eigene Einstellung im Stadioneditor stabil aus der Vereins-ID (unabhängige Bits für Ton, Muster, Breite, Kontrast). Bestehende Spielstände und KI-Vereine brauchen keine Datenänderung; zwei Vereine mit demselben Stadiontyp bekommen in aller Regel verschiedene Plätze. Eigene Rasenfarbe/Mähmuster aus dem Editor haben Vorrang.
- Bild: `docs/match3d/rasen_3vereine.jpg` (drei Heimvereine aus derselben Kamera).

## Tore (`goal.glb`, Blender)

- `scripts/blender/build_goal.py` → `goal.glb` und `assets/blender/goal.blend`. Maße nach Regel (7,32 × 2,44 m), runde weiße Pfosten und Latte (Ø 12 cm), Netzbügel oben nach hinten, schräg zum Boden und Bodenrahmen, weißes Netz aus Seiten, Dach und Rückwand mit leichtem Durchhang.
- **Detailstufen:** Rahmen und Bügel je fein (nah) und grob (fern). Die Maschen zeichnet eine Textur mit Mipmaps und anisotroper Filterung (8×) – wenig Flimmern beim Schwenk.
- **Netzbewegung:** Trifft der Ball das Netz, beult es sich örtlich um den Treffpunkt in Ballrichtung aus (0,18–0,5 m nach Balltempo) und schwingt gedämpft zurück; Pfosten und Bügel bleiben fest. Der Jubel beginnt erst, wenn der Ball im Netz ist (wie bisher).

## Passflug (Engine und 3D, `@fd/shared` `ballPath.ts`)

Befund vorher: Die 3D-Ansicht schob den Zielpunkt eines Passes während des Flugs auf den Kontaktpunkt des Empfängers (der Ball bog nach), die Engine rollte einen liegenden Ball dem Spieler „entgegen“ (Retourkurven), und der Ausgang stand schon beim Abspiel fest – auch wenn der Empfänger den Ball noch gar nicht erreicht hatte.

- **Fußkontakt legt Richtung und Tempo fest:** Danach wird der Ball nur langsamer – flach gleichmäßig verzögert (am Treffpunkt ≈ 55 % des Mitteltempos), hoch gespielt im Bogen mit Landung bei 86 % der Flugzeit, kleinem Aufsetzer und Ausrollen.
- **Pass in den Lauf:** Der Ball läuft auf seiner Linie zum Treffpunkt; der Empfänger läuft dorthin. Ist er nicht rechtzeitig da, rollt der Ball auf derselben Linie mit demselben Tempo weiter (Nahtstelle ≤ 1,5° Richtungsänderung), bis ihn jemand erreicht. Den Ausgang entscheidet, wer zuerst am Ball ist (Reichweite 1,2 m); eine neue Richtung bekommt der Ball nur durch einen Kontakt.
- **Abgefangen:** Derselbe Ballweg, nur früher beendet (gleiche Formel für das Teilstück).
- **3D-Ansicht:** Zeichnet bei Pässen genau den Ballweg des Servers (dieselbe Formel, auch zwischen zwei Serverbildern); der Annehmende macht den letzten Schritt zum Ball (`Director.reachTo`, bis 2,5 m), der Ball wird nicht zum Fuß gezogen. Bis der Annehmende im nächsten Serverbild gemeldet ist, bleibt der Ball an seinem Fuß bzw. liegt.
- **Gemessen** (20 Pässe, 725 Flugbilder, Prüfstand 1×): 0 Bilder mit Rückwärtsbewegung, 0 Tempozunahmen im Flug, seitliche Abweichung von der Linie Median 0 / 90 % ≤ 6 cm.
- **Aufnahmen (1×):** Kurzpass, Steilpass mit Weiterrollen, abgefangener Pass, Seitenwechsel (hoch, Bogen und Aufsetzer).

## Update Dezember 2026 (5): Echter Startpfad, Spielfluss, Neustarts, Schiedsrichter, Umgebung

### Startpfad im regulären Spiel (geprüft)

„Spiel starten“ im Spieltag (`Matchday.tsx`) → `/w/:worldId/match/:fixtureId` → `Match.tsx` → `MatchStage` →
`MatchView3D`. Die 2D-Ansicht (`MatchPitch`) erscheint nur noch, wenn die 3D-Ansicht nicht laden kann (`failed3d`).
Szene vom Server bis ins Bild: Engine-Tick (0,1 s) → `Presenter` (alle 2 Ticks ein `snapshot()`, Schnitte über
`takeCut`) → WebSocket → `matchClient.ts` → Zeitleiste (`timeline.ts`, lineare Ballposition innerhalb einer Szene,
neue Szene bei einem Schnitt) → `Director`/`BallModel` → Bild.

Gefundene Ursachen, warum frühere Änderungen im normalen Spiel nicht zu sehen waren:
- **Modelle aus dem Browser-Cache:** `/models/*.glb` hatten keine Version. Neue Modelle (Fans, Tore) kamen erst nach
  dem Leeren des Caches an. Jetzt hängt an jeder Modell-URL der Inhalts-Hash (`modelUrl.ts`, `__MODEL_HASHES__` aus
  `vite.config.ts`).
- **2D-Einlauf:** Der 2D-Einlauf mit Hymne erschien, wenn das Laden der 3D-Modelle beim ersten Versuch scheiterte. Jetzt:
  Laden mit einem zweiten Versuch, Vorladen schon im Spieltag (`preload.ts`), 2D nur noch als Notlösung.
- **Einlauf-Leiste:** Die breite Leiste lag über der 3D-Ansicht. Jetzt eine kleine Pille unten rechts (Countdown,
  „⏭ Überspringen“, Ton an/aus, „Einlauf immer überspringen“).
- **Übergang zum Anstoß:** Der Server schickt während des Einlaufs ein Bild von Tick 0. Darin standen die Spieler noch
  auf Platzhalterpositionen, und im Übergang liefen sie in die Ecken. Die Engine stellt jetzt schon im Konstruktor die
  Anstoßaufstellung auf (Ausführender am Mittelpunkt).
- **Engine läuft auf dem Match-Server:** Änderungen an Pässen, freien Bällen und Neustarts wirken erst nach dem Deploy
  auf Fly.io.

Aufnahme ab „Spiel starten“ (Prüfstand `harness.html` gegen den echten E2E-Match-Server, frisches Browserprofil =
kalter Cache, 960 × 600, Software-Rendering): Laden 0,3–3,0 s → Totale mit Umgebung 3,0–4,4 s → Tunnel/Einlauf mit
Schiedsrichter 4,4–13,6 s (7 → 23 Figuren) → Übergang zur Fernsehkamera 13,6–17,7 s → Anpfiff 17,7 s → erster Pass
19,7 s. Ab 0,3 s durchgehend 3D, keine 2D-Ansicht; alle Modelle mit Inhalts-Hash frisch geladen (HTTP 200), keine
Seitenfehler.

### Pässe, freie Bälle, Bewegung ohne Ball (Engine)

- **Pass in den Lauf:** Der Ball wird mit normalem Tempo gespielt und läuft mit Reibung aus. Treffpunkt ist der erste
  Punkt auf diesem Weg, den der Läufer rechtzeitig erreicht (Laufzeit aus Richtung, Tempo, Antritt und Reaktion).
  Schafft er das nicht, bevor der Ball liegt oder ins Aus geht, wird kürzer in den Lauf gespielt, nie langsamer.
  Vorher erreichte der Läufer nur 59 % der gelungenen Steilpässe (der Ball rollte durch), jetzt 94 %.
- **Fehlpass:** rollt mit Reibung aus, nie schneller als ein scharfer Pass (vorher bis × 1,25 über dem Höchsttempo).
- **Freier Ball:** Für jeden freien Ball gibt es je Mannschaft einen Zuständigen (frühester erreichbarer Punkt, mit
  Hysterese), dazu einen zweiten Mann: Im Ballbesitz bietet er sich kurz an, gegen den Ball sichert er torseitig.
  Gegner des vorgesehenen Empfängers laufen nur hin, wenn sie vor ihm am Ball sind; sonst schließen sie Passwege.
- **Kontakt entscheidet:** Wer zuerst in Reichweite ist, hat den Ball. Kommt ein Gegner höchstens 1,2 m später an,
  entscheidet ein Zweikampf nach Spielerwerten. Wer einen Zweikampf verloren hat, darf den Ball nicht im selben Moment
  zurückholen.
- **Prüfung freie Bälle** (10 Partien `loose-0…9`): 11.621 Ticks mit freiem Ball, kein Tick ohne Zuständigen. Vorher
  fiel die Zuständigkeit bei Einwürfen im Scheitel (Ball über Kopfhöhe) bis zu 0,5 s weg.
- **Balance:** siehe `docs/BALANCING.md`, Update Dezember 2026 (5).

### Neustarts

- **Anstoß** (Spielbeginn, nach Toren, 2. Halbzeit): Ball auf dem Mittelpunkt, beide Mannschaften in ihrer Hälfte,
  Ausführender am Ball. Er steht bis zur Ausführung und spielt dann per Fußkontakt einen Pass zu einem Mitspieler.
  Er dribbelt nicht, denn er darf den Ball nicht zweimal spielen.
- **Abstoß:** Der Torwart legt den Ball an der Torraumlinie ab, geht zurück, läuft an und spielt kurz oder lang.
  Mitspieler bieten sich an (kurz, Tiefe, breit).
- **Einwurf:** Markierung am Ausführungsort. Wurf mit beiden Händen über den Kopf, die Flugbahn beginnt an den Händen.
  Drei Mitspieler bieten sich an (kurz entgegen, Linie entlang in die Tiefe, innen). Kein Zweikampf gegen den Werfer.
- **Prüfung** (10 Partien `rs-0…9`, Engine): 41 Anstöße, 71 Abstöße, 20 Einwürfe. Der Ausführende bewegt sich mit dem
  Ball 0 m bis zum Abspiel. Anstöße alle per Fuß, kein Spieler in der gegnerischen Hälfte; Abstöße 34 lang, 26 kurz,
  11 in die Tiefe; Einwürfe alle aus den Händen. Spieldauer bei 1×: Presenter-Test 300–360 s (327 s Spielzeit plus
  Halbzeit und Wiederanstöße).

### Schiedsrichter

Eigenes Modell in Schiedsrichterfarben: die erste Farbe aus Schwarz, Gelb, Grün und Rot, die sich von beiden Trikots,
Hosen und Torwarttrikots deutlich unterscheidet. Er führt beim Einlauf beide Mannschaften aus dem Tunnel und steht zur
Hymne in der Mitte. Im Spiel läuft er auf der Diagonale mit, mindestens 10 m vom Ball entfernt, gedämpft und höchstens
7 m/s schnell. Beim Anstoß steht er am Mittelkreis.

### Tornetze

- Das Netz ist vollständig weiß (Seiten, Dach, Rückwand) und aus der Fernsehkamera sichtbar.
- Ein Treffer beult das Netz örtlich und je nach Balltempo aus, danach schwingt es gedämpft zurück. Maßgeblich ist das
  Tempo beim Überqueren der Torlinie (im Netz bremst die Darstellung den Ball schon ab; vorher ergab jeder Treffer die
  Mindeststärke 0,25). Prüfung m3d-1, beide Tore: Schuss ≈ 30 m/s, Stärke 1,0, Ausbeulung ab +100 ms sichtbar.
- Beim ersten Netzkontakt erklingt ein kurzes Netzgeräusch über den Mixer, also mit Lautstärke und Stummschaltung.
- Ein Ball, der hinter der Torlinie an den Ausführungsort zurückgelegt wird, fliegt über die Latte und nicht durch
  das Netz.

### 3D-Fans

- **Prüfung:** seitliche Kamerafahrt an der Choreo-Tribüne (81.000 bzw. 60.000 Plätze, Derby-Choreo):
  - Karten in Fanhänden;
  - beim Einlauf Schals über dem Kopf (Heimfans);
  - Kopf, Rumpf, Arme und Beine erkennbar;
  - unterschiedliche Größe, Statur, Kleidung, Haut und Haare.
- **Fehler behoben:** Nach einem Kameraschnitt fehlten bis zu 0,3 s ganze Blöcke, vor allem an der Haupttribüne nach
  dem Wechsel von der Fernsehkamera auf eine Nahaufnahme.
  - Ursache: Der Fern-Shader blendet alle Fans im Nah-Radius der letzten Auswahl aus, das Nah-Modell zeigte aber nur die
    damals sichtbaren.
  - Lösung: Nach einem Schnitt, einem schnellen Schwenk oder geänderter Tribünen-Sichtbarkeit wird sofort neu gewählt.

### Umgebung außerhalb des Stadions (`surroundings.ts`)

- **Kleines Stadion:** Wiese, Baumgruppen, Zufahrt mit Baumreihe, Parkplatz mit Autos, Häuser mit Satteldach.
- **Mittel/groß:** Vorplatz mit Wegen, Laternen, große Parkplätze, Ringstraße und Stadtstraße, Skyline mit Fenstern
  hinter der Gegentribüne.
- **Gelände:** sanfte Hügel ab ≈ 230 m, Straßen bleiben eben.
- **Himmel:** Verlauf, Sonnenschein in Sonnenrichtung, leichte Wolken.
- **Nebel und Licht:** Ferner Dunst in der Horizontfarbe, Wetter wie im Stadion.
- **Kosten:** alles instanziert, keine Schatten.

## Engine-Änderung: Abpraller nach Paraden

- **Bisher:** Paraden gingen zu 32 % zur Ecke, sonst hielt der Torwart den Ball fest.
- **Jetzt:** 12 % der Paraden springen ins Feld (`PARRY_LOOSE = 0.44`). Wer zuerst am Ball ist, entscheidet: Nachschuss oder Klärung.
- **Balance unverändert:** über 600 Partien (Stärke 80 gegen 80) gleich viele Tore (3,60 je Spiel) und gleiches xG (3,48). Die Ecken sind unverändert. Messung: `node scripts/match-stats.mjs 600`.
- **Test „Taktik wirkt“:** Weil sich die Zufallsfolge verschiebt, mittelt der Test jetzt über 6 Seeds. Die Schwelle (+4) bleibt unverändert.

## Update Dezember 2026 (7): Hohe Bälle, Annahme, Zweikämpfe, Ecken, Platzverweis

### Hohe Bälle und Flanken (`ball.ts`, `timeline.ts`)
Messung im Browser: Seed m3d-1, Ticks 200–700, mit TV-Kamera und mit fester Kamera. Die Serverbilder kamen einmal mit Netzschwankung, einmal gebündelt (`stutter.mjs`, 60 fps).
- **Seitenwechsel** (35 m, Scheitel 7,2 m): flüssig, keine Stocker, Scheitel 7,31 m zur selben Zeit wie in der Engine.
- **Flanke** (32 m, Scheitel 4,5 m): Sie wurde 1,0 m zu hoch gezeichnet (5,55 m), weil die Endhöhe (Kopfballhöhe 1,9 m) auf den Scheitel aufgeschlagen wurde. Jetzt wird der Scheitel wie in der Engine über dem Rasen gemessen: gezeichnet 4,56 m.
- **Endhöhe nach tatsächlicher Annahme:**
  - Kopfball: 1,9 m. Schuss oder Volley: 0,6 m. Annahme mit dem Fuß, Abfangen oder Tackling: 0,45 m.
  - Wird die Annahme erst im Flug bekannt, blendet `endZ` die Endhöhe über 4 Ticks über.
  - Vorher blieb der Ball bei einer Fußannahme in 1,6 m hängen und sank erst im nächsten Pass ab.
- **Kopfballabwehr:** Die Engine startet den Folgeflug jetzt in Kopfhöhe. Vorher fiel der Ball in einem Bild von 1,8 m auf 0,4 m, jetzt sinkt er gleichmäßig um höchstens 0,22 m je Bild.
- **Renderuhr:** Das Abspieltempo folgt dem Sollwert geglättet (`CLOCK_SMOOTH_MS` 250 ms). Bei mehr als 3 Ticks Rückstand wird sofort aufgeholt. Die mittlere Tempoänderung je Bild sinkt von 0,011 auf 0,005 (TV, Netzschwankung) und von 0,015 auf 0,006 (fest, gebündelt). Sichtbar war das vorher als kleine Knicke in der Flugkurve.
- **Flache Pässe:** unverändert. Stocker im Bild 19 → 20 bzw. 25 → 26 von je ≈ 860 Bildern, Sprünge 0–1.

### Annahme mit Körperausrichtung (`director.ts`, `openYaw`)
- **Offene Annahme:** Bei einem Pass (Annahme bis 3,6 m/s) dreht sich der Annehmende um bis zu 1,4 rad zur Laufrichtung danach. Die Laufrichtung kommt aus der Serverposition 6 Ticks später. Hüfte und Blick zeigen so schon beim Kontakt in die Richtung, in die der erste Kontakt geht, und die Annahmebewegung endet 0,3 s nach dem Kontakt.
- **Geschlossene Annahme**, dem Ball zugewandt, zum Abschirmen oder Ablegen:
  - wenn ein Gegner näher als 2,5 m hinter dem Annehmenden steht,
  - oder wenn die Laufrichtung praktisch der Ballrichtung entspricht (< 0,35 rad) oder ihr entgegen läuft (> 2,6 rad).

### Stehende Zweikämpfe statt Grätschen (`director.ts`, `staging.ts`)
- Die Engine meldet `slide` (Ballgewinn nach zu weit vorgelegtem Ball) und `slide_block` (Blockgrätsche aus > 3 m) eigens.
- Nur diese beiden werden als Grätsche gezeigt (`Soccer_Tackle`). Jedes andere Tackling ist ein stehender Zweikampf (`Soccer_Tackle_1`).
- **Fouls:** Der Täter grätscht nur bei Rot oder Karte mit Verletzung, von hinten und bei mehr als 3,5 m/s; sonst steht er. Grätschen je Partie ≈ 3,4 → ≈ 1,3.

### Parade, Ball ins Aus, Ecke aus der TV-Kamera (`MatchView3D.tsx`, Engine `deflectOut`)
- **Ball ins Aus:** Paraden zur Ecke, abgefälschte Schüsse und Blocks fliegen in der Engine sichtbar über die Grundlinie (1,2 m hinter der Linie, neben den Pfosten oder über die Latte). Erst dann folgt die Ecke.
- **Pfosten und Latte:** Ein Treffer springt zu 60 % ins Feld und wird ausgespielt. Den Neustart bestimmt der letzte Kontakt.
- **Kamera:** Die eigene Eckenkamera ist entfernt. Die TV-Kamera bleibt und rahmt Eckfahne und Strafraum gemeinsam (`CORNER_SPAN` 44 m, Mittelpunkt 55 % von der Fahne zum Elfmeterpunkt). Der Schwenk folgt dem Ball und ist an beiden Toren gleich.

### Platzverweis (`director.ts`)
- **Fehler:** Hatte ein Spieler keine Serverposition mehr (Rot, Gelb-Rot, ausgewechselt), blieb sein Modell eingefroren stehen, samt Schatten und Markierung.
- **Behebung:** Solche Modelle werden jetzt ausgeblendet. Geplante Bewegungen und laufende Aktionen werden verworfen.
- **Wiedereinstieg:** Ein neu verbundener Client bekommt keine Position mehr für den Spieler und zeigt ihn deshalb gar nicht erst.

### Abnahme im Browser (dieses Update)
- **Clips bei 1×** (`record3d.mjs`, TV-Kamera):
  - hohe Flanke (m3d-1, Tick 628),
  - Parade mit Ecke am rechten Tor (m3d-5, Tick 748) und am linken Tor (m3d-2, Tick 1900),
  - Platzverweis (m3d-10, Tick 772),
  - Annahme in den Lauf (m3d-10, Tick 2578: ZM, 29-m-Diagonale, Drehung um 117°, danach 7 m mit Ball),
  - Annahme unter Druck (m3d-6, Tick 218: Gegner 1,1 m entfernt, Abschirmen und Ablegen).
- **Platzverweis im Browser geprüft** (Modelle mit `root.visible`):
  - ohne Karte 23 von 23 sichtbar (22 Spieler und Schiedsrichter),
  - ab Tick 785 22 von 23, der Spieler mit Rot ist ausgeblendet und bleibt es über die nächste Unterbrechung,
  - ein frisch geladener Client (Einstieg nach der Karte) legt ihn gar nicht erst an (22 von 22).
- **Volllauf „Spiel starten“** (E2E-Match-Server, `full-81k-mp`, zwei Manager, 81.000 ausverkauft, 1280 × 800):
  - Klick bis Anstoß 18,1 s; Anstoß bis Abpfiff 336,2 s (Halbzeiten 167,9 s und 165,9 s).
  - Ergebnis 1:2 mit Toren in Tick 399, 970 und 1887.
  - Gleichlauf: 65 Vergleiche, 0 Ticks Unterschied, gleiche 42 Ereignisse.
  - Taktik und Wechsel beider Manager angenommen; keine Seitenfehler.
  - Bildrate Median 3 fps, Bildabstand Median 295 ms, ein Abstand über 500 ms während der Partie. Die längeren Lücken liegen im Einlauf.
  - Gegenprobe im selben Durchgang (`walkout-full`, 1280 × 720, je 25 s): alter Webstand und neuer Stand gleich, Median 4 fps, 133 bzw. 138 Draw Calls. Die niedrigere Bildrate als im letzten Volllauf (5 fps) liegt am Container, nicht am Update.
- **E2E:** 47 Tests.
  - Seed für das frühe Auswärtstor neu gesucht (`goal-seed-13`, Tor nach ≈ 43 s), weil `goal-seed-1` mit der geänderten Engine kein frühes Tor mehr ergibt.
  - Drei weitere Tests fielen im Gesamtlauf unter Last aus (Fankurve 0:4, zwei Manager in 3D, Stadioneditor) und bestehen einzeln ohne Änderung.

## Prüfstand (nur Dev-Server)

`apps/web/e2e/m3d.html` liegt unter `http://localhost:5199/e2e/m3d.html`:
- **`?view=types&side=front|back&gk=0|1&kit=solid|stripes|hoops`:** nummerierte Übersicht der 50 Typen.
- **`?view=wing&tempo=1|0.25&cam=tv|high|behind&hud=1`:** Flügelangriff (`e2e/wingAttack.ts`) über denselben Darstellungsweg wie ein echtes Spiel.
  - Spielzug: Steilpass, Mitnahme im Sprint, Dribbling, Rückpass, Direktschuss, Parade, zweiter Ball, Klärung.
  - `tempo=0.25` zeigt ihn in Zeitlupe.
- **`?view=match&seed=…&tempo=1&cam=tv`:** Live-Match mit lokaler Engine.
  - `&cap=81000&att=81000`: Stadion mit Kapazität und Zuschauerzahl; `&d=<Design-JSON>` (z. B. `{"type":20}` für einen Stadiontyp).
  - `&choreo=<Vorlage>` (classic, derby, …) oder `&choreo=<ChoreoV2-JSON>` (gespeicherte Choreo aus dem Editor).
  - `&club=<Vereins-ID>`: anderer Heimverein (Rasenprofil, Stadiontyp ohne eigene Wahl).
  - `&intro=<ms>`: Einstieg wie nach „Spiel starten“, Anpfiff nach <ms>.
- **Aufnahme Bild für Bild:** `node e2e/record3d.mjs --seed m3d-1 --start 0 --dur 12000 --fps 30 --out <dir> [--video x.mp4] [--intro 17500] [--gait] [--params "cap=81000&att=81000"]` (feste Uhr, unabhängig von der Rechnerleistung; `--gait` misst Schritte und Schlupf).

Bilder: `docs/match3d/wing_tv.jpg` (TV-Kamera), `wing_close.jpg` (Kontakte in Nahaufnahme), `wing_slow.jpg` (Zeitlupe), `stadiontypen.jpg` (20 Stadiontypen), `rasen_3vereine.jpg` (Rasenprofile), `choreo_asymmetrisch.jpg` (Editor-Choreo im Editor und in 3D).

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

**Volllauf volles Großstadion (Dezember 2026, Skript im Scratchpad, E2E-Partie `full-81k-mp`):** echter E2E-Match-Server,
zwei Manager. Heim klickt „Spiel starten“ und sieht die ganze Partie in der 3D-Live-Ansicht, Gast steigt 4 s später ein
(Simulation, damit die Rechenzeit beim 3D-Bild bleibt). Tempo 1×, Live-Taktik und Wechsel auf beiden Seiten.

| Messung | Wert |
|---|---|
| Umgebung | Chromium headless, SwiftShader (keine GPU), 4 CPU-Kerne; Fenster 1280 × 800, 3D-Bild 960 × 540, Faktor 1 (Automatik) |
| Stadion | Typ 20 „Steilkurve“, 81.000 ausverkauft ⇒ 75.990 3D-Fans, Derby-Choreo, Testhymne 15 s, Rasenprofil des Heimvereins |
| Klick → Anstoß | 18 s (Einlauf 17,5 s). Die 3D-Ansicht stand nach 6,3 s; die Totale (0–3,5 s) wurde deshalb verpasst, Einstieg im Tunnel |
| Anstoß → Abpfiff | 332 s ≈ 5:32 min (1. Halbzeit 163,8 s, Pause 2,8 s, 2. Halbzeit 165,4 s; 1 Tor) |
| Bildrate | Median 5 fps (2–7); Bildabstand Median 188 ms, p95 232 ms, p99 480 ms, längster 550 ms; 66 von 1.683 Abständen > 250 ms, 9 > 500 ms, keiner > 1 s |
| Durchgehend 3D | alle 1.683 Bilder der Partie in 3D, kein Rücksprung der gezeigten Zeit; zur Halbzeit bis zum letzten Bild gespielt, dann harter Schnitt zur Neuaufstellung |
| Dreiecke / Draw Calls | 0,6–3,3 Mio. / 54–184; Abstand Bild ↔ Server ≈ 8 Ticks |
| Gleichlauf | 64 Vergleiche alle 5 s: höchstens 2 Ticks Unterschied, gleicher Spielstand, gleiche 53 Ereignisse |
| Live-Eingriffe | Taktik und Wechsel beider Manager angenommen, bei beiden Clients als Ereignis; Eingewechselte stehen auf dem Platz |
| Fehler | keine Seitenfehler |

**Auf dem iPad noch zu messen:** Bildrate in TV-Ansicht und Schwenk. Hinweise liefern `__fd.view3d()` im Prüfstand (fps, Draw Calls, Dreiecke, Programme) bzw. die HUD-Zeile in `m3d.html?hud=1`. Mit `prefers-reduced-motion` stehen Zuschauer und Fahnen still.

## Bekannte Schwächen

- **Gleiten bei langsamen Richtungswechseln:** Mit der Fuß-IK (siehe „Standfuß fixiert“) steht der fixierte Fuß (0,02 m/s statt 0,88 m/s). Rest: Beim Aufsetzen und Abheben sowie während Aktionen und am Ball (dort ist die Fixierung aus) gleitet der Fuß noch sichtbar, unter 3 m/s im Mittel ≈ 1,0 m/s (vorher 1,6 m/s). Bei sehr engen Drehungen im Stand lässt die IK nach 0,4 m los, der Fuß setzt dann neu auf.

- **Sprint bei Topspeed:** Der neue Sprint-Clip läuft ≈ 7 m/s, die Engine erreicht bis 8,6 m/s. Darüber wird der Clip leicht beschleunigt (begrenzt). Das Zappeln ist behoben (siehe „Gangart“).
- **Downloadgröße:** Die Modelle haben ≈ 5 MB (gzip ≈ 2,4 MB). Komprimierung (Meshopt/Draco) ist noch nicht eingesetzt.
- **Noch nicht genutzte Bewegungen:** Einwurf und Drehung mit Ball. Einwürfe werden als normaler Pass gezeigt.
- **Bildrate:** Auf echter GPU und auf dem iPad ist sie noch nicht gemessen. Im Container (SwiftShader) regelt die Automatik die Überabtastung auf 1 herunter; die Schärfegewinne durch 1,5×/2× zeigen sich dort nur mit festem Faktor (`?pr=1.5`).
- **Aufholläufe bei Szenenwechseln:** Versetzt der Server einzelne Spieler um bis zu 12 m (Einwurf, Freistoß), laufen sie in 0,6–2 s hin (Spitze ≈ 9 m/s). Das ist sichtbar schneller als der Rest, aber kein Sprung; weiter Versetzte werden geschnitten.
- **Annahme:** Der Ball endet am Treffpunkt; der Annehmende macht den letzten Schritt (bis 2,5 m). Die Körperausrichtung (offen oder abschirmend) wird gewählt, eine eigene Animation „erster Kontakt in den Lauf“ gibt es noch nicht; gezeigt wird die gedrehte Annahmebewegung. Seit dem Dribbelmodell rollt der Ball von dort in den ersten Abschnitt, statt an den Fuß zu springen. Steht der Annehmende, stoppt der Ball an der Annahme abrupt (Tempoverhältnis ≈ 0,1). So wirkt das Abtropfen, eine echte Abfederung ist noch nicht modelliert.
- **Einstieg bei langsamem Laden:** Lädt die 3D-Ansicht länger als die Totale dauert (kurzer Einlauf ohne Hymne: 3–3,5 s), steigt sie direkt im Tunnel ein. Im Software-Rendering (SwiftShader) wurde die Totale deshalb teils verpasst (Volllauf 81.000: 3D-Bild nach 6,3 s, Einstieg im Tunnel); auf echter GPU nicht gemessen. Mit einer echten Vereinshymne (z. B. 90 s) dauert die Totale 7 s.
