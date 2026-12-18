# Balancing der Mannschaftsstärken (Match Engine)

Stand: November 2026. Jede Partie wird weiterhin dynamisch aus den Spieleraktionen berechnet –
keine festgelegten Ergebnisse, keine nachträglichen Tabellenkorrekturen.

## Problem

Die Gesamtstärke hatte zu wenig Einfluss. Viele Duelle verglichen Spielerwerte mit einem festen
Bezugswert statt mit dem Gegenspieler. Beispiel: Ein 80er-Torwart senkte die Torwahrscheinlichkeit gegenüber
einem 70er nur um rund 6 %. Folge (alte Engine, N = 200 je Zeile):

| Unterschied | Sieg | Remis | Niederlage |
|---|---|---|---|
| 0 OVR | 29,0 % | 37,5 % | 33,5 % |
| 3 OVR | 44,5 % | 27,0 % | 28,5 % |
| 5 OVR | 47,0 % | 24,5 % | 28,5 % |
| 10 OVR | 65,0 % | 21,0 % | 14,0 % |

## Änderungen (packages/engine/src/engine.ts)

- **Direkte Duelle statt fester Bezugswerte** (ligaunabhängig – das Torniveau bleibt in jeder Liga gleich):
  - Abschluss: Torwahrscheinlichkeit = Lage-xG × e^(0,032 × (Schütze − Widerstand)),
    Widerstand = 45 % Torwart + 55 % Abwehrqualität der gegnerischen Elf (`Q_SHOT`).
  - Passen: Passqualität relativ zur Abwehrqualität der gegnerischen Elf (`Q_PASS`), Gegenspieler beim Empfänger relativ zum Passgeber.
  - Zweikampf und Dribbling: Logit = Unterschied / 7 (vorher / 10 bzw. / 9) (`Q_DUEL`).
  - Ballannahme unter Druck, Schussblocks: Verteidiger gegen Angreifer direkt.
- **Effektive Mannschaftsstärke** der eingesetzten Elf (Position, Fitness, Heimvorteil) wird laufend
  berechnet (`teamQuality`) und fließt in Pässe und Abschlüsse ein.
- **Heimvorteil**: Grundwert 0,02 (vorher 0,035). Der Zuschauerzuschlag aus der Datenbank wird im Match-Server halbiert
  (`apps/match-server/src/setup.ts`), sonst entspräche ein volles Großstadion etwa 3 OVR.
- **Torniveau** nachkalibriert (2,8 Tore pro Spiel).

## Testverfahren (`node packages/engine/scripts/balance.mjs full 10 4`)

Alle Zahlen stammen aus der echten Engine (parallel auf allen Kernen):

1. Siegquoten bei 0/3/5/10 OVR Unterschied (Heim/Auswärts gespiegelt).
2. Liga mit 18 Teams in realistischer Bundesliga-Verteilung (85,5 … 77). Jede Heim/Auswärts-Paarung
   wird 10-mal mit der Engine gespielt (3.060 Spiele).
3. **1.000 Saisons**: Je Spiel wird ein tatsächliches Engine-Ergebnis der Paarung gezogen.
   Grund: 1.000 Saisons direkt sind 306.000 Spiele, auf 2 Kernen etwa 9 Stunden Rechenzeit.
   Zur Kontrolle werden zusätzlich vollständige Saisons komplett mit der Engine durchgespielt.
4. Einflussfaktoren: Heimvorteil, Fitness, Taktik.

## Ergebnisse (finaler Lauf)

```
Siegquoten des stärkeren Teams (Basis 72, N=300 je Unterschied, Heim/Auswärts gespiegelt, normaler Heimvorteil)
Unterschied | Sieg | Remis | Niederlage | Tore stark:schwach
    0 OVR   | 34.3 % | 29.7 % |   36.0 % | 1.34:1.37
    3 OVR   | 48.3 % | 30.7 % |   21.0 % | 1.64:1.14
    5 OVR   | 62.7 % | 23.3 % |   14.0 % | 1.90:1.05
   10 OVR   | 83.3 % | 12.0 % |    4.7 % | 2.64:0.73

Liga mit 18 Teams, Stärken: 85.5, 83.5, 81, 80.5, 80, 79.8, 79.5, 79.2, 79, 78.8, 78.5, 78.2, 78, 77.8, 77.6, 77.4, 77.2, 77
Engine-Spiele für die Pools: 3060 (10 je Heim/Auswärts-Paarung)
Heimsieg 43.0 % · Remis 27.1 % · Auswärtssieg 30.0 %
Überraschungssiege (schwächeres Team gewinnt bei ≥ 5 OVR Unterschied): 7.8 % von 460 Spielen

1.000 Saisons (aus Engine-Ergebnissen zusammengesetzt):
Rangkorrelation Stärke ↔ Tabellenplatz (Spearman, Ø): Kader-Zielstärke 0.759 · effektive Startelf 0.769
Stärke | Startelf Ø | Ø Punkte | Ø Platz | Meister
  85.5 |       85.5 |     84.9 |     1.0 | 99.5 %
  83.5 |       83.5 |     61.5 |     3.3 | 0.2 %
  81.0 |       80.4 |     51.9 |     6.2 | 0.0 %
  80.5 |       80.6 |     63.3 |     2.9 | 0.3 %
  80.0 |       80.9 |     46.1 |     8.9 | 0.0 %
  79.8 |       80.2 |     49.3 |     7.4 | 0.0 %
  79.5 |       79.1 |     46.1 |     8.8 | 0.0 %
  79.2 |       79.9 |     50.4 |     6.9 | 0.0 %
  79.0 |       79.3 |     49.5 |     7.4 | 0.0 %
  78.8 |       79.5 |     43.1 |    10.3 | 0.0 %
  78.5 |       78.8 |     43.3 |    10.1 | 0.0 %
  78.2 |       77.7 |     38.3 |    12.7 | 0.0 %
  78.0 |       77.9 |     31.2 |    15.6 | 0.0 %
  77.8 |       77.5 |     33.6 |    14.7 | 0.0 %
  77.6 |       78.0 |     41.2 |    11.3 | 0.0 %
  77.4 |       76.4 |     33.5 |    14.8 | 0.0 %
  77.2 |       76.6 |     29.0 |    16.4 | 0.0 %
  77.0 |       76.9 |     38.9 |    12.3 | 0.0 %
Ø Punkte: Top-6 59.5 · Mitte 45.1 · Unten-6 34.6
Meister aus den 3 schwächsten Teams: 0.0 % · aus den 6 schwächsten: 0.0 % · Top-3-Team steigt ab: 0.1 % je Team

4 komplett mit der Engine gespielte Saisons (1224 Spiele): Spearman Ø 0.787 · Meister-Stärken 85.5, 85.5, 85.5, 85.5
Ø Punkte stärkstes/schwächstes Team: 83.8 / 42.3

Einflussfaktoren (N=300 je Test, gleich stark = 75):
Heimteam (75) gegen Gast (75), normaler Heimvorteil        Sieg 42.3 % · Remis 30.0 % · Niederlage 27.7 %
Heimteam (75) gegen Gast (75), volles 50.000er-Stadion     Sieg 51.7 % · Remis 29.3 % · Niederlage 19.0 %
Heimteam (72) gegen stärkeren Gast (75), normaler Heimvorteil Sieg 28.0 % · Remis 32.3 % · Niederlage 39.7 %
Team mit 100 % Fitness gegen 70 % Fitness (gleich stark)   Sieg 70.0 % · Remis 17.7 % · Niederlage 12.3 %
Offensives Profil gegen neutrales Profil (gleich stark)    Sieg 47.3 % · Remis 28.0 % · Niederlage 24.7 %
Schwächeres Team (70) offensiv gegen 75 neutral            Sieg 19.3 % · Remis 28.7 % · Niederlage 52.0 %
Schwächeres Team (70) defensiv gegen 75 neutral            Sieg 11.0 % · Remis 23.7 % · Niederlage 65.3 %

Laufzeit 650 s auf 2 Kernen
```

## Bewertung

- **Stärke entscheidet langfristig:** Rangkorrelation Stärke ↔ Tabellenplatz 0,76–0,79. Das liegt im Bereich
  realer Ligen (Marktwert ↔ Tabelle). Ø Punkte: Top-6 59,5 · Mitte 45,1 · Unten-6 34,6.
- **Überraschungen bleiben möglich:** Bei ≥ 5 OVR Unterschied gewinnt das schwächere Team 7,8 %
  der Spiele, bei 3 OVR 21 %. Keines der sechs schwächsten Teams wurde in 1.000 Saisons Meister.
- **Untergeordnete Faktoren:**
  - Heimvorteil: gleich starke Teams 42 % / 30 % / 28 %.
  - Ein schwächerer Gastgeber (−3) bleibt Außenseiter.
  - Fitness 70 % statt 100 % ist ein großer Nachteil – Rotation lohnt sich.
  - Taktik bringt bei gleicher Stärke spürbar etwas (offensiv gegen neutral 47 % : 25 %), gleicht aber 5 OVR nicht aus:
    Das 70er-Team gewinnt offensiv 19 % gegen ein 75er-Team.
- **Kaderzusammensetzung zählt:** Teams mit gleichem Durchschnitt unterscheiden sich je nach Torwart, Abwehr
  und Abschlussstärke. Gewollt, denn Einzelattribute sollen wirken. Nach der Neugewichtung des Torwarts
  (45 % statt 100 % des Widerstands) ist dieser Effekt deutlich kleiner.

## Update Dezember 2026: Freilaufen, Ballführer, Gegenpressing, Beschleunigung

Neue Spielzüge in `packages/engine/src/engine.ts`, ohne Eingriff in Torniveau, Heimvorteil oder KI-Stärke:
- **Körperausrichtung** je Spieler (`fu`/`fv`): Wer mit dem Rücken zum Tor annimmt, sieht Läufe in die Tiefe seltener
  und spielt eher ab, legt ab oder dreht sich (Drehen mit Gegner im Rücken ist ein Zweikampf).
- **Freilaufen im Aufbau** (`offerOptions`): Entgegenkommen bei Deckung, Anspielwinkel, Breite, Tiefenläufe der Spitzen.
  Kurzer Aufbau ⇒ mehr Anspielstationen, langer/direkter Aufbau ⇒ mehr Tiefenläufe; Kreativität und Fitness wirken mit.
- **Gegenpressing** (`onBallLost: counter_press`): Der nächste geeignete Spieler presst, der zweite sperrt den Passweg zum
  nächsten Mitspieler, der dritte sichert; die Abwehrkette fällt bei freiem Ballführer zurück und rückt bei Druck auf.
- **Beschleunigen/Abbremsen**: Beschleunigung nimmt mit dem Tempo ab, vor engen Richtungswechseln wird zuerst
  abgebremst (≈ 7 m/s²), kurze Korrekturschritte höchstens 1,3 m/s.
- Ausgleich: Fouls ×1,1 (`FOUL_SCALE`), weil durch das Abbremsen weniger Zweikämpfe mit hohem Tempo entstehen.

Kontrolle (gleiche Seeds, alte Engine = Stand vor dem Paket):

| Kennzahl (300 Spiele, 72 gegen 72) | vorher | nachher |
|---|---|---|
| Tore je Spiel | 3,05 | 3,21 |
| xG je Team | 1,55 | 1,53 |
| Schüsse / aufs Tor je Team | 8,86 / 3,62 | 8,86 / 3,68 |
| Passquote | 91,0 % | 91,1 % |
| Fouls / Gelbe je Team | 4,36 / 1,63 | 4,15 / 1,65 |
| Heimsieg / Auswärtssieg | 45 % / 23 % | 47 % / 23 % |
| Stark (76) gegen schwach (66): Sieg | 87 % | 89 % |
| Neu: Freilaufen / Entgegenkommen / Breite / Tiefe je Team | – | 47,2 / 13,2 / 8,6 / 4,5 |
| Neu: Aufdrehen / Ablegen je Team | – | 5,3 / 0,7 |

| Siegquote des Stärkeren (`balance.mjs quick`, N = 160) | vorher | nachher |
|---|---|---|
| 0 OVR (Sieg/Remis/Niederlage) | 38,8 / 28,1 / 33,1 % | 32,5 / 25,6 / 41,9 % |
| 3 OVR | 55,6 / 20,0 / 24,4 % | 53,1 / 28,1 / 18,8 % |
| 5 OVR | 62,5 / 23,8 / 13,8 % | 63,1 / 21,9 / 15,0 % |
| 10 OVR | 88,8 / 8,8 / 2,5 % | 89,4 / 7,5 / 3,1 % |

Die Unterschiede liegen im Rauschen der Stichprobe (± 4 Prozentpunkte). Taktikwirkung, Freilaufen und Gegenpressing
prüft `packages/engine/test/movement.test.ts`.


## Update Dezember 2026 (2): kürzere Unterbrechungen, Neustarts ohne Sprünge

Zwei Änderungen in `packages/engine/src/engine.ts` für den flotteren, durchgehend gezeigten 3D-Spielfluss:
- **Kürzere Unterbrechungen** (`STOP`, Bewegungszeit bis zur Ausführung): Einwurf 2 → 1,5 s, Abstoß 2,5 → 2 s,
  Freistoß 3 → 2,5 s, Ecke 3,5 → 3 s, Abseits 2,5 → 2 s, Wechsel 2,5 → 2 s, Torwart hält nach Parade 4 → 2,5 s.
  Jubel nach Toren (6 s) und Elfmeter (4 s) unverändert. Anteil toter Ball 23,7 % → 21,2 %, mittlere Unterbrechung
  3,07 → 2,68 s (`flow.mts`, 40 Partien). Die Spieldauer bleibt gleich (3600 Ticks); es wird mehr Zeit gespielt.
- **Neustarts ohne Versetzen**: Einwerfer und Torwart (Abstoß) werden zu Beginn der Unterbrechung bestimmt und laufen
  an den Ausführungsort; der Gefoulte bleibt beim indirekten Freistoß am Tatort; bei Ecken steht die
  Strafraumbesetzung schon beim Schnitt auf die Eckfahne, der Kopfballspieler läuft während des Flugs zum Treffpunkt.
  Die Torwahrscheinlichkeit von Ecken (Formel aus Kopfball- und Eckenwerten) ist unverändert. Mittlere
  Spielersprünge (2,5–25 m) je Partie 17,4 → 3,5, Kopfball nach Ecke im Mittel 33 m → 2 m.
- Verworfen: den Neustart bis zu 2,5 s auf den Ausführenden warten zu lassen – kaum weniger Sprünge, aber mehr
  Totzeit.

Kontrolle (je 240 Partien 72 gegen 72 bzw. 76 gegen 66, gleiche Seeds; Spielverläufe weichen nach der ersten
Änderung chaotisch ab, Unterschiede von ± 0,1 Toren bzw. ± 4 Prozentpunkten sind Rauschen):

| Kennzahl | vor dem Paket | nur kürzere Unterbrechungen | final |
|---|---|---|---|
| Tore je Spiel | 3,14 | 2,96 | 2,88 |
| xG je Team | 1,51 | 1,52 | 1,47 |
| Schüsse / aufs Tor je Team | 8,80 / 3,60 | 9,26 / 3,75 | 9,01 / 3,60 |
| Ecken / Fouls je Team | 1,82 / 4,11 | 1,79 / 4,30 | 1,86 / 4,11 |
| Heimsieg / Auswärtssieg (gleich stark) | 48 % / 22 % | 45 % / 20 % | 47 % / 28 % |
| Stark (76) gegen schwach (66): Sieg / Remis | 88 % / 10 % | 86 % / 11 % | 86 % / 11 % |

Der Test „bessere Schützen erzielen mehr Tore“ (`test/ai.test.ts`) lief mit 20 Partien und kippte nach der Änderung
auf 31 : 33 Tore. Über 200 Partien gemessen ist der Effekt deutlich (355 : 231 Tore); der Test nutzt jetzt 60 Partien.


## Update Dezember 2026 (3): Passflug mit Ballweg, Ausgang nach Erreichen

Änderung in `packages/engine/src/engine.ts` (Ballweg in `packages/shared/src/ballPath.ts`, gemeinsam mit der 3D-Ansicht):
- Der Fußkontakt legt Richtung und Tempo fest, danach wird der Ball gleichmäßig langsamer (flach: am Treffpunkt
  ≈ 55 % des Mitteltempos; hoch: Bogen, Landung bei 86 % der Flugzeit, Aufsetzer, Ausrollen).
- Pass in den Lauf: Der Ball läuft auf seiner Linie zum Treffpunkt, der Empfänger läuft hin. Ist er nicht da, rollt
  der Ball auf derselben Linie weiter, bis ihn jemand erreicht (Reichweite 1,2 m, Übernahme 1,8 m). Den Ausgang
  entscheidet, wer zuerst am Ball ist. Ein liegender Ball rollt dem Spieler nicht mehr „entgegen“.
- Fehlpass ins Seitenaus: Der Ball läuft sichtbar über die Linie (vorher endete er am Empfänger und wurde versetzt).
- Neustarts nach einem Schnitt (Abstoß, Freistoß nach Abseits, Neustart nach Unterbrechung) übergeben den Ball direkt.
- Formeln für Torwahrscheinlichkeit, Passqualität, Zweikämpfe und Heimvorteil sind unverändert. Ein zwischenzeitlich
  eingeführter Ausgleichsfaktor für Abschlüsse aus dem Spiel (0,93) ist nach der Endmessung überflüssig und wieder
  entfernt.

Kontrolle (gleiche Seeds, `stat-<ovr>-<ovr>-<i>`, je Zeile 1.920 Partien 72 gegen 72 bzw. 480 Partien 76 gegen 66;
Standardfehler der Tore je Spiel ≈ 0,04 bzw. 0,08):

| Kennzahl | vor dem Paket | mit Faktor 0,93 | final (ohne Faktor) |
|---|---|---|---|
| Tore je Spiel (72:72) | 2,92 | 2,81 | 2,93 |
| xG je Spiel (72:72) | 2,98 | 3,01 | 2,99 |
| Schüsse / aufs Tor je Spiel (72:72) | 17,7 / 7,28 | 16,5 / 6,90 | 16,4 / 6,91 |
| Heimsieg / Remis / Auswärtssieg (72:72) | 47,6 / 28,7 / 23,7 % | 46,9 / 29,2 / 23,9 % | 47,4 / 28,7 / 23,9 % |
| Pässe je Spiel (72:72) | 234 | 237 | 236 |
| Stark (76) gegen schwach (66): Tore / Sieg | 4,07 / 96,3 % | 3,88 / 95,8 % | 4,06 / 96,7 % |

Etwas weniger Schüsse (−7 %) bei gleichem xG: Abschlüsse entstehen seltener aus Bällen, die früher an den Empfänger
„gezogen“ wurden. Torniveau, Ergebnisverteilung und Stärkeeinfluss bleiben gleich.


## Update Dezember 2026 (4): Ballwege ohne Versetzen, Gegenpressing-Fenster

Fehlerbehebungen in `packages/engine/src/engine.ts` (keine neuen Stellschrauben, Formeln unverändert):
- **Gegenpressing / Konter:** Das Zeitfenster nach einem Ballgewinn (`lastTurnover`) zählt jetzt ab der Ballkontrolle,
  nicht ab dem Moment, in dem der Ball frei wird. Mit dem Passflug lag zwischen beiden oft mehr als das Fenster, das
  Gegenpressing wirkte dadurch kaum noch. 70 Partien: Rückeroberung mit Gegenpressing 17,9 %, ohne 13,5 %
  (vor dem Passflug-Paket 20,4 % / 16,5 %).
- **Passtempo:** Flache Pässe starten mit höchstens 36 m/s Spielzeit (gezeigt ≈ 40 m/s). Nur lange flache Pässe
  (Mitteltempo über ≈ 25 m/s) verzögern dafür weniger; Flugdauer und Erfolg bleiben gleich. Eine Grenze von 32 m/s
  wurde gemessen und verworfen: 15,0 statt 16,4 Schüsse und 225 statt 236 Pässe je Spiel.
- **Laufweg zum Ball:** Erreicht der Spieler den Ball nicht im Zeitlimit, wurde der Ball bisher zu ihm versetzt
  (bis 63 m/s im Bild). Jetzt läuft er weiter (höchstens 4 × 2 s; ≈ 0,4-mal je Spiel).
- **Ball ohne Führenden:** Ersatzweise bekommt der nächste Feldspieler den Ball (vorher der erste der Aufstellung, im
  Extremfall 48 m entfernt). Eine Flanke ohne Abnehmer klärt der nächste Verteidiger bzw. fängt der Torwart.

Kontrolle (`stat-<ovr>-<ovr>-<i>`, je 960 Partien; Standardfehler der Tore je Spiel ≈ 0,055 bzw. 0,065):

| Kennzahl | vor dem Passflug-Paket | jetzt |
|---|---|---|
| Tore / xG je Spiel (72:72) | 2,89 / 3,00 | 2,92 / 2,91 |
| Schüsse / aufs Tor je Spiel (72:72) | 17,7 / 7,26 | 15,9 / 6,73 |
| Heimsieg / Remis / Auswärtssieg (72:72) | 48,0 / 29,0 / 23,0 % | 48,1 / 27,3 / 24,6 % |
| Pässe je Spiel (72:72) | 233 | 234 |
| Stark (76) gegen schwach (66): Tore / Sieg | 4,08 / 95,9 % | 3,95 / 94,9 % |

Der Stand nach Update (3) liegt bei 76:66 über 960 Partien bei 3,99 / 95,8 %; der Unterschied zu jetzt liegt im
Rauschen. Torniveau, Heimvorteil und Ergebnisverteilung bleiben gleich, es gibt etwas weniger, dafür bessere Abschlüsse.

Tests:
- Kalibrierung (`test/engine.test.ts`) mit 60 statt 30 Partien: Bei 30 schwankte Heim/Auswärts zu stark.
- Torwart-Qualität (`test/cards_keeper.stat.test.ts`): Schwache Torhüter brauchen mehr als 45 % statt 50 % gelungene
  Eröffnungen. Über 120 Partien liegt der Wert vor dem Paket bei 0,55 und jetzt bei 0,54. Die 36 Partien des Tests
  schwanken um ±0,05.
- Torjubel (`apps/match-server/src/presenter.test.ts`) nimmt die erste Partie mit Tor (p1 bis p6), statt fest p1.

## Update Dezember 2026 (5): Freie Bälle, Pass in den Lauf, Raumdeckung – Ausgleich der Balance

Neue Spiellogik in `packages/engine/src/engine.ts` (Details zur Darstellung in `docs/MATCH_3D.md`):
- **Pass in den Lauf:** normales Passtempo, Treffpunkt ist der erste Punkt auf dem auslaufenden Ballweg, den der Läufer
  rechtzeitig erreicht (vorher kam der Läufer bei 59 % der gelungenen Steilpässe an, jetzt bei 94 %).
- **Freier Ball:** je Mannschaft ein Zuständiger (frühester erreichbarer Punkt, Hysterese) und ein zweiter Mann.
  Verteidiger schließen Passwege und rücken auf langsame Bälle. Prüfung über 10 Partien (`loose-0…9`): 11.621 Ticks
  mit freiem Ball, kein Tick ohne Zuständigen (vor der Korrektur für Einwürfe im Scheitel: 12 Ticks, höchstens 0,5 s).
- **Neustarts ausgespielt:** Anstoß, Abstoß und Einwurf sind echte Pässe mit Anbieten der Mitspieler.

Diese Bewegung bringt Verteidiger deutlich öfter in Ballnähe. Ohne Ausgleich wichen die Kennzahlen ab:

| Kennzahl | vor dem Paket | ohne Ausgleich |
|---|---|---|
| Gegner < 3,5 m am Ballführer (Ticks je Spiel) | 211 | 318 |
| Fouls je Spiel (72:72) | ≈ 7,7 | ≈ 11,3 (+47 %) |
| xG je Schuss (72:72) | 0,18 | 0,16 |
| 76:66: Tore / Tordifferenz / Sieg | 3,94 / 2,92 / 94,8 % | 3,53 / 2,63 / 91,0 % |

Mit `DUEL_TRY` und `SHOT_DENSITY` allein stimmte 72:72 wieder, 76:66 aber nicht. Ursache (150 Partien 76:66,
Ballgewinne je Spiel): Das schwächere Team gewann 12,3 statt 8,5 Bälle, das stärkere 16,3 statt 13,9. Der Zuwachs kam
vor allem aus Quellen ohne Spielerwerte: Wettlauf zum liegenden Ball (wer zuerst in Reichweite ist, 2,3 je Spiel für
das schwächere Team) und „Stellen“ im letzten Drittel (10 % je Gegner und Tick, 1,9 → 2,6).
Die neue Raumdeckung trifft die Mannschaft mit mehr Angriffen öfter.

Ausgleich (alle Stellschrauben mit Kommentar im Code):
- `DUEL_TRY = 0,35 × 0,66`: Zweikampfversuche je Tick in Gegnernähe; hält Zweikämpfe, Fouls und Karten je Spiel.
- `SHOT_DENSITY = 2,45 × 1,16`: Torgefahr je Abschluss; hält das Torniveau trotz engerer Abwehr.
- **Freier Ball umkämpft** (`winLoose`): Kommt ein Gegner höchstens 1,2 m später an den Ball (rollend oder liegend),
  entscheidet ein Zweikampf aus Physis, Tempo, Spielintelligenz und Ballbehandlung bzw. Abwehr (Erster: 62 % Vorteil).
- **Stellen im letzten Drittel:** 10 % je Gegner bei gleichen Werten, mit Abwehr/Physis gegen Ballführung/Physis
  skaliert (Faktor 0,5–2).
- Gemessen und verworfen: Zweikampfversuche nach Gewinnchance des Verteidigers (× 0,5 + Gewinnchance). Bei 76:66
  senkte das die Fouls des schwächeren Teams deutlich (6,8 statt 8,2 je Spiel, Gelb 2,25 statt 2,90), ohne zum
  Ausgleich beizutragen.
- Leistung: `fitnessPerformanceMultiplier` wird je Spieler zwischengespeichert (vorher 52 % der Rechenzeit).

Kontrolle (`stat-<ovr>-<ovr>-<i>`, i = 0…959, `homeAdvantage` 0,01):

| Kennzahl | vor dem Paket | jetzt |
|---|---|---|
| Tore / xG je Spiel (72:72) | 2,92 / 2,91 | 2,86 / 2,90 |
| Schüsse / aufs Tor je Spiel (72:72) | 15,9 / 6,73 | 16,1 / 6,76 |
| Heimsieg / Remis / Auswärtssieg (72:72) | 48,1 / 27,3 / 24,6 % | 45,7 / 28,6 / 25,6 % |
| Tordifferenz (72:72, ± Standardfehler) | 0,46 ± 0,05 | 0,42 ± 0,05 |
| Fouls / Gelb je Spiel (72:72) | 7,8 / 2,57 | 8,0 / 2,61 |
| Pässe je Spiel / Quote (72:72) | 234 / 89,3 % | 329 / 90,3 % |
| Stark (76) gegen schwach (66): Tore / xG | 3,95 / 3,10 | 3,81 / 3,07 |
| 76:66: Sieg / Remis / Niederlage | 94,9 / 4,2 / 0,9 % | 93,5 / 5,0 / 1,5 % |
| 76:66: Tordifferenz | 2,90 ± 0,05 | 2,93 ± 0,05 |
| 76:66: Fouls / Gelb je Spiel | 8,2 / 2,90 | 7,7 / 2,66 |

Alle Abweichungen liegen im Bereich von etwa einem Standardfehler (Heimsiege 72:72 ± 1,6 Punkte). Mehr Pässe gibt es,
weil Anstoß, Abstoß und Einwurf jetzt als Pass zählen und der Ball öfter kurz zirkuliert; Schüsse und Torgefahr
bleiben gleich.

Tests: `npx vitest run --root packages/engine` (39 bestanden; 1. Liga gegen Zweitligameister 159/29/12),
`apps/match-server` (26 bestanden, Spieldauer 300–360 s).

## Update Dezember 2026 (6): Torentstehung, Abwehrverbund, Ecken und Torwart

**Befund vorher (1200 Partien, Matrix aus 8 Stärkepaarungen × 6 Systemen × 6 Taktiken, Seeds `gc-i`):**
- 44 % der Tore aus der Distanz, 24 % nach Standards, nur 31 % aus dem Strafraum.
- Ursache: Der Abschluss kostete in `decide()` fast nichts (Verlustterm `here × 0,12`). `SHOT_DENSITY` 2,84 galt für jede Entfernung. Ein Schuss aus 24 m traf in 18 % der Fälle.
- Abwehr: Die Innenverteidiger standen bis zu 21 m auseinander, weil `coverLane` sie zum Gegenspieler zog. Dadurch blieb die Mitte vor dem Strafraum offen.

**Änderungen**
- **Torchance je Entfernung.** `shotDensity(d)` liefert `SHOT_NEAR` 4,2 bis 14 m und `SHOT_FAR` 2,0 ab 27 m.
- **Torwart bei Distanzschüssen.** `keeperReach` hängt von Reaktionszeit, Torwartwert, Platzierung und verdeckter Sicht ab.
- **Paradenarten.** Der Torwart fängt den Ball, lenkt ihn zur Ecke ab oder lässt einen Abpraller ins Feld.
- **Paraden bei klaren Chancen.** Auch klare Chancen, die aufs Tor kommen, werden zu mindestens 26 % pariert.
- **Schussentscheidung.** `shotEstimate()` schätzt die Chance mit denselben Faktoren wie die Ausführung. Der Verlust wächst mit der Entfernung (`shotLoss`: 0,1 nah, bis 0,3 ab 28 m).
- **Dribbling vor dem Strafraum.**
  - Der erwartete Druck am Zielpunkt fließt in die Bewertung ein. Gegen einen geordneten Block (≥ 2 Gegner torseitig in 10 m) zählt nur die Lage, nicht der Abschluss danach.
  - Wird der Ballführer zugestellt, entscheidet er sofort neu.
- **Abwehr.**
  - Die Kette wird enger, je näher der Ball dem eigenen Tor kommt (bis Faktor 0,8).
  - Verteidiger übernehmen Gegenspieler in ihrer Zone, höchstens 7 m seitlich.
  - Zentral vor dem Strafraum wird der Ballführer gestellt.
  - Rückt ein Abwehrspieler heraus, sichert der nächste dahinter ab.
  - Wer nach Ballverlust weit vor seiner Position steht, läuft zügig zurück.
- **Angriff im letzten Drittel.**
  - Das Mittelfeld rückt nach.
  - Zentral: ein Läufer zwischen die Innenverteidiger, eine Anspielstation im Halbraum, Breite auf dem ballfernen Flügel und ein nachrückender Spieler an der Strafraumgrenze.
  - Bei Flügelangriffen ist der Rückraum besetzt.
  - Vor dem Strafraum gibt es Doppelpässe mit Lauf in den Strafraum.
  - Von der Grundlinie wird flach in den Rückraum zurückgelegt.
- **Flanke, Ecke und Freistoßflanke (`aerialBall`).**
  - Der Torwart fängt oder faustet, wenn der Ball nah am Tor herunterkommt.
  - Kopfballduell an den tatsächlichen Positionen. Bei ruhendem Ball ist die Abwehr geordnet; jeder weitere Verteidiger am Treffpunkt stört zusätzlich.
  - Geklärte Bälle werden zum zweiten Ball (`secondBall`).
- **Ecke.** Die Abwehr deckt im Raum (kurzer Pfosten, Fünfmeterraum, Elfmeterpunkt) und zusätzlich Mann gegen Mann.
- **Fouls.** `FOUL_SCALE` sinkt auf 1,1 × 0,8. Weil das Spiel länger im letzten Drittel läuft, bleiben Fouls und Karten so auf dem bisherigen Stand.
- **xG-Statistik.** Bei Distanzschüssen geht die Reichweite des Torwarts in die xG-Statistik ein.

**Kategorien der Tore (Messwerkzeug `goalcat`)**
- **Standard:** Tore direkt aus Ecke, Freistoß oder Elfmeter.
  - Die Phase beginnt mit der Ausführung.
  - Sie endet, sobald der Gegner den Ball kontrolliert, ein Angreifer ihn mehr als 25 m vor dem Tor kontrolliert, bei Anstoß oder Abstoß, spätestens nach 10 s.
  - Abpraller und zweite Bälle innerhalb der Phase zählen als Standard.
- **Sonst:** Der Ort des Abschlusses entscheidet über „im Strafraum“ oder „außerhalb“. Ein Kopfball nach einer Flanke aus dem Spiel zählt als „im Strafraum“.

**Feinkalibrierung auf die Zielverteilung (≤ 10 % Standard, 15–20 % außerhalb, 60–70 % im Strafraum)**

Nach den Änderungen oben lag der Strafraumanteil bei 74 %. Standards (6 %) waren zu selten: nur 1,5 Ecken und 0,06 Elfmeter je Partie.
- **Ecken aus geklärten Hereingaben.** Wird eine Flanke, ein Rückpass oder eine Standardflanke innerhalb von 12 m vor dem Tor geklärt, geht der Ball mit 22–32 % Wahrscheinlichkeit ins Toraus (Torwart 25 %). Das ergibt 2,7 Ecken je Partie.
- **Elfmeter.** Der Foulfaktor im Strafraum steigt von 0,2 auf 0,4 und ergibt 0,11 Elfmeter je Partie.
- **Standards etwas gefährlicher.**
  - Kopfballduell bei Standards: Abzug 1,05 statt 1,35.
  - Direkter Freistoß: Grundwert 0,1 statt 0,055.
- **Abschluss je Entfernung.**
  - `SHOT_NEAR` 3,9 statt 4,2.
  - `SHOT_FAR` 2,1 statt 2,0.
  - Torwartreichweite bei Distanzschüssen: Faktor 1,75 statt 2,0. Weiterhin werden ≥ 71 % der Distanzschüsse aufs Tor pariert.

**Ergebnis (gleiche Seeds `gc-0` bis `gc-1199`)**

| | vorher | nach Umbau | nach Kalibrierung |
|---|---|---|---|
| Tore je Partie | 3,08 | 2,71 | 2,70 |
| Standard: Tore / Abschlüsse je Partie / Verwertung | 24,4 % / 1,78 / 42 % | 6,3 % / 1,89 / 9 % | **9,5 %** / 2,46 / 10 % |
| Außerhalb des Strafraums: Tore / Abschlüsse je Partie / Verwertung | 44,2 % / 12,6 / 10,8 % | 19,3 % / 3,86 / 13,5 % | **20,7 %** / 4,00 / 14,0 % |
| Im Strafraum: Tore / Abschlüsse je Partie / Verwertung | 31,4 % / 1,36 / 71 % | 74,3 % / 2,97 / 68 % | **69,8 %** / 2,82 / 67 % |
| Abschlüsse je Partie | 15,7 | 8,7 | 9,3 |
| Ecken je Partie / Tore je Ecke | 1,5 / 19,2 % | 1,5 / 5,4 % | 2,7 / 4,2 % |
| Distanzschüsse aufs Tor pariert | 71 % | 74 % | 71 % |

Mit 2400 Partien (`gc-0` bis `gc-2399`) ergibt sich 9,9 / 20,4 / 69,6 % bei 2,76 Toren je Partie.

**Balance-Kontrolle (`stat-<oh>-<oa>-i`, 800 Partien, Heimvorteil 0,01): nach Umbau → nach Kalibrierung**

| | Tore | Fouls | Gelb | Heim/Remis/Auswärts | Tordifferenz |
|---|---|---|---|---|---|
| 72:72 | 2,36 → 2,37 | 7,9 → 7,9 | 2,75 → 2,73 | 44,5/30,0/25,5 → 46,1/28,8/25,1 | 0,35 → 0,41 |
| 76:66 | 3,47 → 3,34 | 7,5 → 7,6 | 2,74 → 2,80 | 94,5/4,1/1,4 → 93,8/5,0/1,3 | 2,89 → 2,70 |

- **Torniveau:** Es sinkt gegenüber vorher um etwa 12 %. Das liegt an zwei gewollten Änderungen: Distanzschüsse ohne Not fallen weg, und die Abwehr steht geordnet.
- **Strafraum-Chancen:** Mehr Chancenqualität bringt kaum zusätzliche Tore, weil die Verwertung im Strafraum bereits bei 67 % liegt. Der Engpass ist die Zahl der Abschlüsse im Strafraum.
- **Zentrale Durchmärsche:** Gemeint ist ein Lauf aus der eigenen Hälfte bis 22 m vor das Tor gegen eine geordnete Abwehr. Vorher waren es 0,03 je Partie, nachher 0,01, und jeder davon wurde unter Druck gesetzt. Konter gegen eine aufgerückte Kette bleiben möglich.

## Update Dezember 2026 (7): Passspiel nach vorn, stehende Zweikämpfe, Druck beim Abschluss

**Befund vorher (480 Partien, Seeds wie `passstat`, 80 gegen 80, Heimvorteil 0,01):**
- Von den sichtbaren Pässen (ohne Einwurf, Torwartabwurf, Anstoß) kamen 81,1 % beim eigenen Team an, 73,8 % direkt beim Empfänger. Der Eindruck „jeder dritte Pass geht verloren“ entsteht vor allem durch die 26 % Pässe, die nicht direkt ankommen (abgefälscht, zweiter Ball, Nachlaufen).
- Verlustursachen je Partie: Abfangen 11,7 (riskante Wahl 6,1, Ausführung 5,6), Annahmefehler 2,2, ins Aus 3,3, ungenau 1,6, Abseits 1,1.
- Rückpässe 15,6 %; in 8,3 % der Rückpässe gab es eine freie Anspielstation nach vorn.
- Grätschen-Clips: ≈ 3,4 je Partie (30 % aller Tacklings im Lauf und zwei Drittel der harten Fouls).
- Abschlüsse unter Druck (< 1,5 m) gingen zu 29,5 % ins Tor, kaum seltener als freie (40,9 %).

**Änderungen (`packages/engine/src/engine.ts`)**
- **Passwahl.**
  - Das Risiko eines Passes zählt stärker (`PASS_RISK_EXP` 1,4).
  - Raumgewinn hat einen eigenen Wert (`PROG_VAL`), der mit der freien Zeit am Ball wächst.
  - Gibt es ohne Druck eine sichere Option nach vorn (> 4 m Raumgewinn, Erfolg > 72 %), verlieren Rückpässe bis zu 50 % ihres Werts (`BACK_PASS_DAMP`). Unter Druck bleibt der Rückpass voll erlaubt.
  - Mit Platz vor sich trägt der Ballführer den Ball eher selbst nach vorn (`CARRY_CALM`).
- **Passausführung.**
  - Kurze Pässe ohne Druck gelingen etwas sicherer (`SHORT_PASS_BONUS` bis +0,12 unter 30 m).
  - Zufälliges Aus: 6 % statt 12 % (`PASS_OUT_P`).
  - Annahmefehler: Grundwert 0,10 statt 0,16 (`RECV_MISS`).
  - Bei einem ungenauen Pass läuft der vorgesehene Empfänger dem Ball nach, statt stehen zu bleiben.
- **Zweikämpfe.**
  - Verliert ein Dribbler den Ball, wird das als Tackling (`tackle`) gemeldet und im Bild als stehender Zweikampf gezeigt.
  - Als Grätsche (`slide`) gilt der Ballgewinn nur bei einem zu weit vorgelegten Ball (je nach Dribbling 6–30 %).
  - Ein Schussblock aus mehr als 3 m ist eine Blockgrätsche (`slide_block`).
- **Abschluss unter Druck.**
  - Chance × 0,55 bei < 1,5 m Abstand zum Gegenspieler und × 0,75 bei < 3 m (`SHOT_PRESS_*`).
  - Der Torwart hält solche Schüsse häufiger (`KEEPER_RUSHED_*` 0,8 / 0,88 auf die Torwahrscheinlichkeit bei Schüssen aufs Tor).
  - Freie Abschlüsse bleiben unverändert.
- **Ecken aus Abschlüssen.**
  - Paraden zur Ecke und abgefälschte Blocks fliegen sichtbar ins Toraus (`deflectOut`).
  - Ein Teil der Fehlschüsse wird von einem Verteidiger nahe der Schussbahn zur Ecke abgefälscht: 26 %, Bahnbreite 4,5 m (`WIDE_DEFLECT_P`, `DEFLECT_W`).
  - Ein Pfostentreffer springt in 60 % der Fälle ins Feld zurück und wird ausgespielt, sonst gibt es Abstoß.
- **Kopfballabwehr.** Klärt ein Verteidiger eine Flanke per Kopf, startet der Folgeflug in Kopfhöhe (`part: 'head'`). Vorher fiel der Ball im 3D-Bild von der Stirn auf den Rasen. Die Spiellogik ändert sich dadurch nicht.

**Ergebnis (gleiche Seeds, vorher → nachher)**

| | vorher | nachher |
|---|---|---|
| Sichtbare Pässe beim eigenen Team / direkt beim Empfänger (480 Partien) | 81,1 % / 73,8 % | **85,2 % / 78,2 %** |
| Kurzpass / Steilpass / hoher Pass | 85,9 / 73,8 / 66,4 % | 88,4 / 78,5 / 71,2 % |
| Unter Druck (< 2,5 m) / frei (> 5 m) | 81,1 / 79,4 % | 84,6 / 84,4 % |
| Statistik-Passquote (Spielbericht, mit verdichteten Kurzpässen) | 89,0 % | 91,4 % |
| Verlorene Pässe je Partie | 21,1 | 18,0 |
| Rückpässe / davon mit freier Option nach vorn | 15,6 % / 8,3 % | **13,4 % / 6,5 %** (unter Druck: 60 % → 57 % der Rückpässe) |
| Grätschen je Partie | ≈ 3,4 | **≈ 1,3** (1,16 aus dem Spiel, ≤ 0,10 bei Fouls) |
| Zweikämpfe / Tacklings je Partie | 20,3 / 6,9 | 22,5 / 13,3 (Tacklings stehend) |
| Fouls je Partie | 7,7 | 8,2 |
| Abschlüsse / xG / Großchancen (xG > 0,25) je Partie | 9,3 / 1,45 / 1,4 | 10,4 / 1,61 / 1,6 |
| Tor bei Abschluss unter Druck < 1,5 m / 1,5–3 m | 29,5 % / 35,7 % | **19,1 % / 26,8 %** |
| Tor bei freiem Abschluss / frei unter 16 m | 40,9 % / 80,3 % | 40,5 % / 79,9 % |
| Tore je Partie (`goalcat`, 2400 Partien) | 2,76 | **2,62** |
| Standard / außerhalb / im Strafraum | 9,9 / 20,4 / 69,6 % | 10,8 / 20,4 / 68,9 % |
| Ecken je Partie / Tore je Ecke | 2,7 / 4,2 % | 2,6 / 4,7 % |

**Balance-Kontrolle (`stat-<oh>-<oa>-i`, Heimvorteil 0,01)**

| | Tore | Fouls | Gelb | Rot | Heim/Remis/Auswärts | Tordifferenz |
|---|---|---|---|---|---|---|
| 72:72 (1200 Partien; Fouls und Karten aus 400) | 2,35 → 2,40 | 8,0 → 8,4 | 2,80 → 2,76 | 0,09 → 0,09 | 44,6/30,6/24,8 → 41,9/31,9/26,3 | 0,39 → 0,27 |
| 76:66 (400 Partien) | 3,29 → 3,27 | 7,7 → 8,0 | 2,81 → 2,88 | 0,11 → 0,13 | 92,3/5,5/2,3 → 90,5/8,0/1,5 | 2,62 → 2,47 |

- **Heimvorteil:** Bei gleicher Stärke sinkt die Heimsiegquote leicht, von 44,6 % auf 41,9 % (≈ 1,3 Standardfehler). Damit liegt sie wieder auf dem Zielwert dieses Dokuments (42 / 30 / 28 %). `BASE_HOME_ADVANTAGE` bleibt deshalb unverändert.
- **Stärke:** Das stärkere Team (76 gegen 66) gewinnt weiter rund 90 %.
- **Torniveau:** Es sinkt um ≈ 5 %. Ursache sind die Abschlüsse unter Druck; gute freie Chancen sind so gefährlich wie vorher.
