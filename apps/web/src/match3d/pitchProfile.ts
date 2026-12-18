/**
 * Rasenprofil des Heimvereins: Grünton, Mähmuster, Streifenbreite und Kontrast.
 *
 * Der Heimverein bestimmt den Platz. Ohne eigene Einstellung im Stadioneditor leitet sich das Profil stabil aus der
 * Vereins-ID ab (gleich bei jedem Besuch, auch für bestehende Spielstände und KI-Vereine – keine Datenänderung nötig).
 * Zwei Vereine mit demselben Stadiontyp bekommen in aller Regel verschiedene Plätze. Die Auswahl bleibt bewusst klein:
 * wenige natürliche Grüntöne und ruhige Streifen (kein Flimmern beim Schwenk, Ball/Linien/Trikots gut lesbar).
 */
import type { StadiumDesign } from '../lib/matchClient';
import type { MowPattern } from './stadiumLayout';

export interface PitchProfile {
  /** Grundton (heller Streifen) */
  grass: string;
  mow: MowPattern;
  /** Streifenbreite in Metern (quer: entlang der Länge gemessen, längs: entlang der Breite) */
  stripe: number;
  /** Helligkeitsunterschied der Streifen (Anteil, 0,06–0,16) */
  contrast: number;
  /** Profil aus der Vereins-ID (true) oder aus dem Stadioneditor (false) */
  derived: boolean;
}

/** natürliche Grüntöne (gepflegter Naturrasen, kein Neon): frisch, satt, dunkel, gelblich, kühl, oliv */
export const PITCH_GREENS = ['#6ea269', '#5f9a5a', '#4f8a4c', '#77a45c', '#5a9466', '#6b9550'] as const;
const MOWS: MowPattern[] = ['cross', 'cross', 'length', 'check', 'cross', 'length'];
const STRIPES = [4.5, 5.25, 6, 7];
const CONTRASTS = [0.07, 0.1, 0.13, 0.16];

/** FNV-1a über die Vereins-ID (stabil, plattformunabhängig) */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * Profil für ein Heimspiel. Eigene Einstellungen aus dem Stadioneditor (Rasenfarbe, Mähmuster) haben Vorrang; was dort
 * nicht gesetzt ist, kommt aus der Vereins-ID. Ohne Verein: bisheriger Standard (quer, 5,25 m).
 */
export function pitchProfile(clubId: string | null | undefined, design?: StadiumDesign | null): PitchProfile {
  const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);
  const d = design ?? {};
  if (!clubId) return { grass: isHex(d.grass) ? d.grass : PITCH_GREENS[0], mow: d.mow ?? 'cross', stripe: 5.25, contrast: 0.16, derived: false };
  const h = hashString(clubId);
  // Bits getrennt verwenden: Grünton, Muster, Breite, Kontrast unabhängig voneinander
  const green = PITCH_GREENS[h % PITCH_GREENS.length]!;
  const mow = MOWS[(h >>> 8) % MOWS.length]!;
  const stripe = STRIPES[(h >>> 16) % STRIPES.length]!;
  const contrast = CONTRASTS[(h >>> 24) % CONTRASTS.length]!;
  return {
    grass: isHex(d.grass) ? d.grass : green,
    mow: d.mow === 'cross' || d.mow === 'length' || d.mow === 'check' ? d.mow : mow,
    stripe,
    contrast,
    derived: !isHex(d.grass) && !d.mow,
  };
}
