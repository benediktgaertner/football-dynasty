/**
 * 20 Stadiontypen aus dem Blender-Baukasten (scripts/blender/build_stadium_kit.py → stadium_kit.glb).
 *
 * Ein Typ legt die Architektur fest: Grundform und Seitenhöhen (falls der Verein im Stadioneditor nichts eingestellt
 * hat), Dachart, Stützen, Flutlicht, Ecken, Spielertunnel, Anzeigetafeln, Eingänge, Fassaden- und Sitzfarben sowie den
 * Blickwinkel der Eröffnungskamera. Die Ränge selbst entstehen weiter aus der Kapazität (gezeichnete Plätze = Kapazität).
 *
 * Zuordnung: Größenklasse aus der Kapazität (klein ≤ 15.000, mittel ≤ 40.000, groß darüber), innerhalb der Klasse
 * stabil aus der Vereins-ID – bestehende Spielstände und KI-Vereine brauchen keine Datenänderung. Ein im Stadioneditor
 * gewählter Typ (design.type) hat Vorrang. Wächst das Stadion in eine andere Größenklasse, wechselt es (wie ein Neubau)
 * zum Typ derselben Position in der neuen Klasse.
 */
import type { StadiumDesign } from '../lib/matchClient';
import { hashString } from './pitchProfile';
import type { StadiumShape, StandSide } from './stadiumLayout';

export type RoofKind = 'none' | 'gable' | 'cantilever' | 'truss' | 'membrane' | 'cable' | 'arch' | 'glass';
export type FloodKind = 'towers' | 'poles' | 'roof';
export type CornerKind = 'open' | 'towers' | 'screens' | 'infill';
export type SizeBand = 'klein' | 'mittel' | 'groß';

export interface StadiumType {
  id: number;
  name: string;
  band: SizeBand;
  shape: StadiumShape;
  /** relative Höhe je Seite (1–5) */
  sides: Record<StandSide, number>;
  /** Seiten mit Dach (leer = keins) */
  roofSides: StandSide[];
  roof: RoofKind;
  /** Stützen: vorn (Säulen), Kragträger, Pylone mit Seilen */
  supports: 'none' | 'columns' | 'rafters' | 'masts';
  flood: FloodKind;
  corners: CornerKind;
  tunnel: 'canopy' | 'mouth';
  scoreboards: 0 | 1 | 2;
  entrances: boolean;
  /** Farben: Tribünenbeton, Sitze, Akzent (Dachblende), Fassade */
  stand: string; seat: string; accent: string; cladding: string;
  /** Eröffnungskamera: Richtung (Grad, 0 = von der Haupttribüne), Höhe über dem Feld (Grad), Abstand (× Stadiongröße) */
  opening: { yaw: number; pitch: number; dist: number };
}

const ALL: StandSide[] = ['main', 'back', 'home', 'away'];
const h = (main: number, back: number, home: number, away: number) => ({ main, back, home, away });

export const STADIUM_TYPES: readonly StadiumType[] = [
  // ── klein (≤ 15.000)
  { id: 1, name: 'Dorfplatz', band: 'klein', shape: 'open', sides: h(2, 1, 1, 1), roofSides: ['main'], roof: 'gable', supports: 'columns', flood: 'poles', corners: 'open', tunnel: 'mouth', scoreboards: 0, entrances: true, stand: '#5b5f63', seat: '#2f6f4f', accent: '#e9e3d0', cladding: '#7a4a3a', opening: { yaw: 35, pitch: 24, dist: 1.25 } },
  { id: 2, name: 'Ziegelgrund', band: 'klein', shape: 'open', sides: h(2, 2, 1, 1), roofSides: ['main', 'back'], roof: 'gable', supports: 'columns', flood: 'towers', corners: 'open', tunnel: 'mouth', scoreboards: 0, entrances: true, stand: '#6b4a3f', seat: '#9b2f2f', accent: '#f0e6d2', cladding: '#8a3e2e', opening: { yaw: -40, pitch: 28, dist: 1.2 } },
  { id: 3, name: 'Waldarena', band: 'klein', shape: 'open', sides: h(3, 2, 1, 1), roofSides: ['main', 'back'], roof: 'cantilever', supports: 'rafters', flood: 'poles', corners: 'open', tunnel: 'mouth', scoreboards: 0, entrances: true, stand: '#4e4a42', seat: '#3f6b3a', accent: '#c9a46b', cladding: '#6b5236', opening: { yaw: 150, pitch: 26, dist: 1.25 } },
  { id: 4, name: 'Kleiner Kasten', band: 'klein', shape: 'box', sides: h(2, 2, 2, 2), roofSides: ALL, roof: 'cantilever', supports: 'rafters', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 1, entrances: true, stand: '#45494f', seat: '#2b4f8a', accent: '#f2c14e', cladding: '#5d6670', opening: { yaw: 20, pitch: 34, dist: 1.15 } },
  { id: 5, name: 'Hügelrang', band: 'klein', shape: 'open', sides: h(3, 1, 2, 1), roofSides: ['main'], roof: 'truss', supports: 'columns', flood: 'towers', corners: 'open', tunnel: 'mouth', scoreboards: 0, entrances: false, stand: '#5a5d61', seat: '#7d8590', accent: '#e0e0e0', cladding: '#64707a', opening: { yaw: -25, pitch: 22, dist: 1.3 } },
  { id: 6, name: 'Vorstadtbox', band: 'klein', shape: 'box', sides: h(3, 2, 1, 1), roofSides: ['main', 'back'], roof: 'glass', supports: 'rafters', flood: 'poles', corners: 'infill', tunnel: 'canopy', scoreboards: 1, entrances: true, stand: '#3c4046', seat: '#b83232', accent: '#ffffff', cladding: '#2f3640', opening: { yaw: 200, pitch: 30, dist: 1.2 } },
  // ── mittel (≤ 40.000)
  { id: 7, name: 'Klassiker', band: 'mittel', shape: 'open', sides: h(3, 3, 3, 3), roofSides: ALL, roof: 'truss', supports: 'columns', flood: 'towers', corners: 'open', tunnel: 'mouth', scoreboards: 1, entrances: true, stand: '#50545a', seat: '#1f4e8c', accent: '#f2f2f2', cladding: '#6d6f73', opening: { yaw: 30, pitch: 26, dist: 1.2 } },
  { id: 8, name: 'Kastenbau', band: 'mittel', shape: 'box', sides: h(3, 3, 3, 3), roofSides: ALL, roof: 'cantilever', supports: 'rafters', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#3b3f46', seat: '#7d8590', accent: '#f2c14e', cladding: '#4a525c', opening: { yaw: -35, pitch: 32, dist: 1.15 } },
  { id: 9, name: 'Doppelrang', band: 'mittel', shape: 'box', sides: h(4, 4, 2, 2), roofSides: ALL, roof: 'cantilever', supports: 'rafters', flood: 'roof', corners: 'screens', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#41454b', seat: '#c23b2a', accent: '#ffffff', cladding: '#3a3f47', opening: { yaw: 160, pitch: 30, dist: 1.2 } },
  { id: 10, name: 'Industriehalle', band: 'mittel', shape: 'open', sides: h(3, 3, 2, 2), roofSides: ALL, roof: 'truss', supports: 'rafters', flood: 'poles', corners: 'towers', tunnel: 'mouth', scoreboards: 1, entrances: true, stand: '#4b4d50', seat: '#5d6168', accent: '#d9a441', cladding: '#5a4c44', opening: { yaw: -150, pitch: 28, dist: 1.2 } },
  { id: 11, name: 'Hafenarena', band: 'mittel', shape: 'bowl', sides: h(3, 3, 3, 3), roofSides: ALL, roof: 'membrane', supports: 'masts', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#e1e4e8', seat: '#1d6fa5', accent: '#ffffff', cladding: '#c9cfd6', opening: { yaw: 45, pitch: 36, dist: 1.1 } },
  { id: 12, name: 'Haupttribüne hoch', band: 'mittel', shape: 'open', sides: h(5, 3, 2, 2), roofSides: ['main', 'back'], roof: 'truss', supports: 'columns', flood: 'towers', corners: 'open', tunnel: 'mouth', scoreboards: 1, entrances: true, stand: '#55595e', seat: '#2a7a46', accent: '#f4f0e6', cladding: '#7b6a58', opening: { yaw: 175, pitch: 24, dist: 1.25 } },
  { id: 13, name: 'Stadtarena', band: 'mittel', shape: 'box', sides: h(3, 3, 3, 3), roofSides: ALL, roof: 'glass', supports: 'rafters', flood: 'roof', corners: 'screens', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#2f3338', seat: '#8a1f3d', accent: '#e7e9ec', cladding: '#262b31', opening: { yaw: -60, pitch: 34, dist: 1.15 } },
  // ── groß (> 40.000)
  { id: 14, name: 'Großarena', band: 'groß', shape: 'bowl', sides: h(4, 4, 4, 4), roofSides: ALL, roof: 'membrane', supports: 'rafters', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#d8dce1', seat: '#b3202a', accent: '#ffffff', cladding: '#bfc6ce', opening: { yaw: 25, pitch: 40, dist: 1.05 } },
  { id: 15, name: 'Hexenkessel', band: 'groß', shape: 'box', sides: h(5, 5, 5, 5), roofSides: ALL, roof: 'cantilever', supports: 'rafters', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#33363b', seat: '#f2c230', accent: '#111111', cladding: '#2a2d31', opening: { yaw: -20, pitch: 38, dist: 1.05 } },
  { id: 16, name: 'Stahlbogen', band: 'groß', shape: 'bowl', sides: h(4, 4, 3, 3), roofSides: ALL, roof: 'arch', supports: 'rafters', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#cfd3d8', seat: '#2b4fa0', accent: '#e6e6e6', cladding: '#aab3bd', opening: { yaw: 60, pitch: 32, dist: 1.1 } },
  { id: 17, name: 'Seilring', band: 'groß', shape: 'bowl', sides: h(4, 4, 4, 4), roofSides: ALL, roof: 'cable', supports: 'masts', flood: 'roof', corners: 'infill', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#e4e6e9', seat: '#226b4a', accent: '#ffffff', cladding: '#d3d7dc', opening: { yaw: -45, pitch: 42, dist: 1.05 } },
  { id: 18, name: 'Traditionsoval', band: 'groß', shape: 'bowl', sides: h(4, 4, 3, 3), roofSides: ['main', 'back'], roof: 'truss', supports: 'columns', flood: 'towers', corners: 'infill', tunnel: 'mouth', scoreboards: 1, entrances: true, stand: '#5a5e63', seat: '#3a3f8f', accent: '#f0ede4', cladding: '#6f6255', opening: { yaw: 140, pitch: 30, dist: 1.15 } },
  { id: 19, name: 'Glasbox', band: 'groß', shape: 'box', sides: h(5, 4, 4, 4), roofSides: ALL, roof: 'glass', supports: 'rafters', flood: 'roof', corners: 'screens', tunnel: 'canopy', scoreboards: 2, entrances: true, stand: '#2a2e33', seat: '#5f6b78', accent: '#7fd1ff', cladding: '#1f2a36', opening: { yaw: -120, pitch: 36, dist: 1.1 } },
  { id: 20, name: 'Steilkurve', band: 'groß', shape: 'open', sides: h(4, 4, 5, 3), roofSides: ALL, roof: 'truss', supports: 'rafters', flood: 'towers', corners: 'towers', tunnel: 'mouth', scoreboards: 1, entrances: true, stand: '#4a4e54', seat: '#d0d4d9', accent: '#e23b3b', cladding: '#3d4248', opening: { yaw: -170, pitch: 28, dist: 1.15 } },
];

export function sizeBand(capacity: number): SizeBand {
  return capacity <= 15000 ? 'klein' : capacity <= 40000 ? 'mittel' : 'groß';
}

/** Typ eines Vereinsstadions: im Editor gewählt, sonst stabil aus Vereins-ID und Größenklasse */
export function stadiumTypeFor(clubId: string | null | undefined, capacity: number, design?: StadiumDesign | null): StadiumType {
  const chosen = (design as { type?: number } | null | undefined)?.type;
  if (typeof chosen === 'number') { const t = STADIUM_TYPES.find((x) => x.id === chosen); if (t) return t; }
  const band = STADIUM_TYPES.filter((t) => t.band === sizeBand(capacity));
  return band[hashString(clubId || 'fd-default') % band.length]!;
}

/**
 * Vereinsdesign mit den Vorgaben des Stadiontyps ergänzen: Was der Verein im Stadioneditor nicht festgelegt hat
 * (Form, Seitenhöhen, Farben, Dach), kommt vom Typ. Gespeicherte Einstellungen bleiben unverändert maßgeblich.
 */
export function typedDesign(design: StadiumDesign | null | undefined, t: StadiumType): StadiumDesign {
  const d: StadiumDesign = { ...(design ?? {}) };
  const isHex = (s: unknown) => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);
  if (!d.shape) d.shape = t.shape;
  if (!isHex(d.stand)) d.stand = t.stand;
  if (!isHex(d.seat)) d.seat = t.seat;
  if (!isHex(d.accent)) d.accent = t.accent;
  if (d.roof === undefined) d.roof = t.roofSides.length > 0;
  const sides = { ...(d.sides ?? {}) } as NonNullable<StadiumDesign['sides']>;
  for (const k of ['main', 'back', 'home', 'away'] as const) {
    const s = sides[k];
    if (!s || typeof s.h !== 'number') sides[k] = { on: s?.on ?? true, h: t.sides[k], tiers: s?.tiers ?? 0 };
  }
  d.sides = sides;
  return d;
}
