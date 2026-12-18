/**
 * Ballweg eines Abspiels – gemeinsam für Match-Engine (Simulation) und 3D-Ansicht (Darstellung zwischen den Server-Bildern).
 *
 * Der Fußkontakt legt Richtung und Tempo fest; danach verliert der Ball gleichmäßig Tempo (Reibung bzw. Luftwiderstand)
 * und läuft auf seiner Linie weiter, bis ihn jemand berührt. Ein Flugabschnitt ist damit durch Start, Ende, Dauer und das
 * Verhältnis `r` = Endtempo / Durchschnittstempo vollständig beschrieben (r = 1: gleichförmig, r < 1: wird langsamer).
 * Jeder Teilabschnitt einer gleichmäßig verzögerten Bewegung ist wieder von dieser Form – ein Pass, den ein Gegner
 * unterwegs abfängt, ist derselbe Ballweg, nur früher beendet.
 */

/** Anteil des Weges zum Zeitanteil tau (0…1) bei gleichmäßiger Verzögerung mit Endtempo r × Durchschnitt */
export function rollFrac(tau: number, r = 1): number {
  const t = tau <= 0 ? 0 : tau >= 1 ? 1 : tau;
  return (2 - r) * t - (1 - r) * t * t;
}

/** Tempo zum Zeitanteil tau, bezogen auf das Durchschnittstempo des Abschnitts */
export function rollSpeed(tau: number, r = 1): number {
  const t = tau <= 0 ? 0 : tau >= 1 ? 1 : tau;
  return (2 - r) - 2 * (1 - r) * t;
}

/**
 * Höhe eines hoch gespielten Passes: Bogen bis zur Landung (Zeitanteil `land`), danach ein kleiner Aufsetzer und Rollen.
 * `apex` = Scheitelhöhe über der Startposition (m), `z0` = Ballradius.
 */
export function loftZ(tau: number, apex: number, land: number, z0: number): number {
  if (tau <= 0) return z0;
  if (tau < land) { const u = tau / land; return z0 + 4 * apex * u * (1 - u); }
  const rest = 1 - land;
  if (rest <= 1e-6) return z0;
  // Aufsetzer: etwa ein Achtel der Scheitelhöhe, über die erste Hälfte der Restzeit
  const u = (tau - land) / (rest * 0.55);
  return u >= 1 ? z0 : z0 + 4 * apex * 0.12 * u * (1 - u);
}

/** Abschnitt einer gleichmäßig verzögerten Bewegung: Tempo am Start (m/Tick) und Verzögerung (m/Tick²) */
export interface Roll { v0: number; a: number }

/** Weg (m) nach k Ticks; bleibt liegen, wenn das Tempo aufgebraucht ist */
export function rollDist(m: Roll, k: number): number {
  const stop = m.a > 0 ? m.v0 / m.a : Infinity;
  const t = Math.min(k, stop);
  return m.v0 * t - 0.5 * m.a * t * t;
}

/** Tempo (m/Tick) nach k Ticks */
export function rollVel(m: Roll, k: number): number { return Math.max(0, m.v0 - m.a * k); }

/** Abschnitt k0…k1 eines Ballwegs als Verhältnis r (Endtempo / Durchschnitt) – 1, wenn der Ball steht */
export function rollRatio(m: Roll, k0: number, k1: number): number {
  const d = rollDist(m, k1) - rollDist(m, k0);
  if (k1 <= k0 || d <= 1e-6) return 1;
  return rollVel(m, k1) / (d / (k1 - k0));
}
