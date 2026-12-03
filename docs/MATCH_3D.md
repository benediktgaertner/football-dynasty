# 3D-Matchansicht (erstes Paket)

Die Partie startet im Spielbild der Match-Seite in der **3D-TV-Ansicht**. „▦ Simulation“ schaltet lokal auf das bisherige 2D-Bild, „🎥 3D ansehen“ zurück. Der Spielzustand bleibt dabei erhalten. Der Match-Server bleibt autoritativ: Die 3D-Ansicht zeigt nur, was die Engine entschieden hat (wer wann wohin spielt, mit welchem Ausgang), und rechnet keine Ergebnisse.

## Ablauf und Dauer

- **Spieldauer:** 0,1 s Bewegung je Tick, in Echtzeit abgespielt (10 Ticks/s). Die Partie dauert ≈ 6 min (2 × 3 min) plus Torjubel (≈ 7,5 s je Tor) und 3 s Halbzeitpause, also 6–8 min.
- **Tempo (1× / 2× / 4×):**
  - Gegen die KI wirkt die Wahl des Managers sofort.
  - Bei zwei Managern wird es nur schneller, wenn beide zustimmen („Gegner möchte 4× – zustimmen“). Langsamer geht sofort.
  - Zuschauer sehen das Tempo als „N×“-Hinweis.
  - Server: `room.ts` (Abstimmung), `presenter.ts` (Takt); Client: `MatchStage.tsx`.
- **Ansicht:** Die Wahl 3D/2D ist lokal je Gerät. Ticker, Ton, Banner und Uhr laufen in beiden Ansichten weiter.
  - In 3D folgen Ton und Ereignisbanner dem gezeigten Bild (`lib/matchFeed.ts`).
  - Kann das Gerät kein WebGL, fällt die Seite automatisch auf „Simulation“ zurück.

## Aufbau (apps/web/src/match3d)

| Datei | Aufgabe |
|---|---|
| `MatchView3D.tsx` | Renderer, TV-Kamera, Bildschleife, Abblende bei Schnitten, Kennzahlen (fps, Draw Calls, Dreiecke, Schnitte) |
| `timeline.ts` | Bildverlauf des Servers als tickgenaue Zeitfunktion; läuft `LEAD_TICKS = 8` Ticks hinter dem neuesten Bild (Vorlauf für Ausholbewegungen) und folgt dem Server-Tempo |
| `director.ts` | Bewegungsregie: Laufzyklen im Gleichtakt, Abspieltempo = echte Geschwindigkeit; Aktionen werden so geplant, dass der Kontakt-Frame des Clips genau auf den Kontakt-Tick des Servers fällt |
| `ball.ts` | Ballmodell: Flugbahnen zwischen den Kontaktpunkten am Körper, Dribbling, Ball in den Händen, freie Bälle und Abpraller |
| `clipInfo.ts` | Auswertung je Statur: Kontaktpunkt (Fuß/Kopf/Hände) im Modellraum, Laufphase, Wurzelweg (Hechtsprung, Grätsche) |
| `appearance.ts` | 50 Spielertypen, stabile Zuordnung über Hash der Spieler-ID; Vereinsfarben, Trikotmuster und Rückennummern aus den Teamdaten |
| `playerModel.ts`, `playerMaterial.ts` | Spielerinstanz mit gemeinsamem Skelett, Trikot/Hose/Stutzen/Schuhe/Handschuhe im Shader eingefärbt, Rückennummer |
| `stadium.ts` | Rasen 105 × 68 m mit Linien nach Regelwerk, Tore 7,32 × 2,44 m mit Netz, Tribünen mit Zuschauern in Vereinsfarben, Banden, Flutlicht, Schatten |
| `assets.ts`, `animation.ts` | Laden von `players.glb`, `anims.glb`, `clips.json`, `faces.png`; Clips je Statur |

**Datenweg:**
- Die Engine (`packages/engine`) liefert in jedem Snapshot den laufenden Flug: Start- und Ankunftstick, Start- und Zielpunkt, Höhe, Art, Schütze, Ziel, vorgesehener Ausgang und Körperteil.
- Dazu kommen die letzten Ballkontakte (Annahme, Pass, Schuss, Tackling, Abfangen, Klärung, Block, Parade, Fang).
- Diese Daten ändern den Spielablauf nicht.

**TV-Kamera:** auf der Gegengeraden 19 m hoch und 30 m hinter der Seitenlinie, Blickwinkel 26°. Sie folgt dem Ball weich und zoomt in Tornähe etwas heran.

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
- **Server:** `presenter.test.ts` (Dauer, Torjubel ≈ 7,5 s), `wsServer.test.ts` (Tempo-Abstimmung).

## Messwerte (Stand dieses Pakets)

Gemessen nur im Container mit Software-Rendering (Chromium + SwiftShader, keine GPU, 1280 × 720). Ein iPad konnte hier nicht gemessen werden. Die Werte sind eine Untergrenze und keine Aussage über echte Geräte.

| Messung | Wert |
|---|---|
| Spieldauer Anstoß → Abpfiff (1×, komplette Partie gegen die KI im Spielbild der Match-Seite) | 374 s ≈ 6:14 min (Abtastung alle 5 s) |
| Spieler im Bild | 22 |
| Bildrate (SwiftShader, 1280 × 720) | Median 9 fps, Minimum 8, Maximum 10 |
| Bildrate mit zwei Manager-Tabs gleichzeitig | 2–4 fps je Tab |
| Draw Calls / Dreiecke | 125 / ≈ 176 000 |
| Abstand Bild ↔ Server | ≤ 9,5 Ticks (≈ 1 s, davon 0,8 s gewollter Vorlauf) |
| Schnitte (Abblende) je Partie | 31 Neuaufstellungen, 14 Ballversetzungen (Aus → Standard) |

Bilder der Messpartie: `docs/match3d/match_full.jpg`.

**Auf dem iPad noch zu messen:** Bildrate in der TV-Ansicht. Hinweise auf Engpässe liefern die Werte `__fd.view3d()` im Prüfstand bzw. die HUD-Zeile in `m3d.html?hud=1` (Draw Calls, Dreiecke).

## Bekannte Schwächen

- **Sprint:** Die natürliche Geschwindigkeit des Sprint-Clips beträgt 5,8 m/s, die Engine erreicht bis 8,6 m/s. Der Ausgleich läuft über eine höhere Schrittfrequenz (bis 1,8×) und wirkt bei Topspeed etwas hektisch.
- **Ballannahme:** Der Annahmepunkt kann um ≈ 0,5 m vom Fuß abweichen, wenn der Spieler im letzten Moment die Richtung ändert. Der Ball wird dann kurz nachgeführt.
- **Downloadgröße:** Die Modelle haben ≈ 5 MB (gzip ≈ 2,4 MB). Komprimierung (Meshopt/Draco) ist noch nicht eingesetzt.
- **Noch nicht genutzte Bewegungen:** Einwurf, Foul/Stolpern und Drehung mit Ball. Einwürfe werden als normaler Pass gezeigt.
- **Bildrate:** Auf echter GPU und auf dem iPad ist sie noch nicht gemessen.
