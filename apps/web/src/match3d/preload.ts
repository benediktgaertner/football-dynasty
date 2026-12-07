/**
 * 3D-Dateien vorladen (Spieler, Bewegungen, Stadionbaukasten, Tore, Fans), z. B. sobald „Spiel starten“ angeboten wird:
 * Beim Einstieg in die Partie liegen sie dann schon im Speicher, der 3D-Einlauf startet ohne Wartezeit.
 * Die Lader merken sich ihr Ergebnis (ein Download je Sitzung); Fehler werden beim eigentlichen Laden erneut versucht.
 */
import { loadAssets } from './assets';
import { loadKit } from './stadiumKit';
import { loadFanMeshes } from './fans3d';

export function preload3d(): void {
  void loadAssets().catch(() => undefined);
  void loadKit().catch(() => undefined);
  void loadFanMeshes().catch(() => undefined);
}
