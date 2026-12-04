/**
 * Stadionbau aus Vereinsdesign und Kapazität (rein optisch, ohne three.js – testbar).
 *
 * Gleiche Berechnung für Stadioneditor und Live-Spiel: Form (Arena rund, geschlossenes Rechteck,
 * Einzeltribünen mit offenen Ecken), je Seite vorhanden/Höhe/Ränge. Die Höhe verteilt nur die
 * vorhandene Kapazität (Ausbau über Finanzen) auf die Seiten – das Design erzeugt keine Plätze:
 * Die Reihenzahl wird so gewählt, dass die gezeichneten Sitze der Kapazität entsprechen.
 *
 * Platzkoordinaten wie im Spiel: x = Länge 0–105, y = Breite 0–68 (Haupttribüne/Kamera bei y = 68).
 */
import type { StadiumDesign } from '../lib/matchClient';

export const PITCH_L = 105;
export const PITCH_W = 68;
type V2 = [number, number];

export type StadiumShape = 'bowl' | 'box' | 'open';
export type MowPattern = 'length' | 'cross' | 'check';
export type StandSide = 'main' | 'back' | 'home' | 'away';
export const STAND_SIDES: readonly StandSide[] = ['main', 'back', 'home', 'away'];
export const SIDE_LABEL: Record<StandSide, string> = { main: 'Haupttribüne', back: 'Gegengerade', home: 'Heimkurve', away: 'Gästekurve' };
export const SHAPE_LABEL: Record<StadiumShape, string> = { bowl: 'Arena (rund)', box: 'Geschlossen (Rechteck)', open: 'Einzeltribünen' };
export const MOW_LABEL: Record<MowPattern, string> = { cross: 'Quer', length: 'Längs', check: 'Schachbrett' };

export interface SideDesign { on: boolean; /** relative Höhe 1–5 */ h: number; /** Ränge 0 = automatisch (nach Größe), 1–3 */ tiers: number }
export interface ResolvedDesign {
  style: NonNullable<StadiumDesign['style']>;
  stand: string; seat: string; accent: string; club_colors: boolean; roof: boolean;
  grass: string; mow: MowPattern; lines: string; net: string; net2: string | null;
  shape: StadiumShape;
  sides: Record<StandSide, SideDesign>;
}

/** Abstand der Tribünenfront zur Seitenlinie bzw. Torlinie (Banden, Laufweg, Eckkamera ≥ 8,5 m) */
export const SIDE_GAP = 9;
export const END_GAP = 10;
/** Rundung der Arena-Ecken (Radius an der Tribünenfront) */
const CORNER_R = 10;
const ROW_DEPTH = 0.8;
const RISE = [0.42, 0.5, 0.56];
/** Sitzbreite 0,5 m ⇒ 2 Plätze je Meter Reihe */
const SEATS_PER_M = 2;
const TIER_GAP = 3.2;
const OVERHANG = 2;
export const FRONT_H = 1.2;
const MAX_ROWS = 110;
/** Höhe 1–5 ⇒ Anteil an der Kapazität (5 ≈ 3,5× so viele Reihen wie 1) */
const HEIGHT_WEIGHT = [0.5, 0.75, 1, 1.35, 1.75];

const STYLE_DEFAULTS: Record<ResolvedDesign['style'], { shape: StadiumShape; h: Record<StandSide, number> }> = {
  classic: { shape: 'open', h: { main: 3, back: 3, home: 3, away: 3 } },
  modern: { shape: 'box', h: { main: 3, back: 3, home: 3, away: 3 } },
  arena: { shape: 'bowl', h: { main: 3, back: 3, home: 3, away: 3 } },
  traditional: { shape: 'open', h: { main: 5, back: 3, home: 2, away: 2 } },
};

export const DESIGN_BASE = {
  style: 'modern' as const, stand: '#3b3f46', seat: '#7d8590', accent: '#f2c14e', club_colors: true, roof: true,
  grass: '#6ea269', mow: 'cross' as MowPattern, lines: '#f2f2ee', net: '#ffffff',
};

const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);
const clampInt = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

/**
 * Vollständiges Design: fehlende Felder aus dem alten Stil (Form, Seitenhöhen) und den bisherigen Farben –
 * bestehende Stadien sehen dadurch ohne Datenänderung wie vorher aus (Kapazität bestimmt die Größe).
 */
export function resolveDesign(d: StadiumDesign | null | undefined): ResolvedDesign {
  const x = d ?? {};
  const style = x.style && x.style in STYLE_DEFAULTS ? x.style : DESIGN_BASE.style;
  const sd = STYLE_DEFAULTS[style];
  const sides = {} as Record<StandSide, SideDesign>;
  for (const k of STAND_SIDES) {
    const s = x.sides?.[k];
    sides[k] = { on: s?.on ?? true, h: clampInt(s?.h, 1, 5, sd.h[k]), tiers: clampInt(s?.tiers, 0, 3, 0) };
  }
  if (!STAND_SIDES.some((k) => sides[k].on)) sides.main.on = true;
  return {
    style,
    stand: isHex(x.stand) ? x.stand : DESIGN_BASE.stand,
    seat: isHex(x.seat) ? x.seat : DESIGN_BASE.seat,
    accent: isHex(x.accent) ? x.accent : DESIGN_BASE.accent,
    club_colors: x.club_colors ?? DESIGN_BASE.club_colors,
    roof: x.roof ?? DESIGN_BASE.roof,
    grass: isHex(x.grass) ? x.grass : DESIGN_BASE.grass,
    mow: x.mow === 'length' || x.mow === 'check' || x.mow === 'cross' ? x.mow : DESIGN_BASE.mow,
    lines: isHex(x.lines) ? x.lines : DESIGN_BASE.lines,
    net: isHex(x.net) ? x.net : DESIGN_BASE.net,
    net2: isHex(x.net2) ? x.net2 : null,
    shape: x.shape === 'bowl' || x.shape === 'box' || x.shape === 'open' ? x.shape : sd.shape,
    sides,
  };
}

/** Speicherform (nur gültige Schlüssel, ohne leere Zweitfarbe) */
export function toStoredDesign(r: ResolvedDesign): StadiumDesign {
  const out: StadiumDesign = {
    style: r.style, stand: r.stand, seat: r.seat, accent: r.accent, club_colors: r.club_colors, roof: r.roof,
    grass: r.grass, mow: r.mow, lines: r.lines, net: r.net, shape: r.shape,
    sides: Object.fromEntries(STAND_SIDES.map((k) => [k, { on: r.sides[k].on, h: r.sides[k].h, tiers: r.sides[k].tiers }])) as StadiumDesign['sides'],
  };
  if (r.net2) out.net2 = r.net2;
  return out;
}

/** automatische Ränge nach Kapazität (wie bisher): bis 20.000 → 1, bis 40.000 → 2, darüber 3 */
export function autoTiers(capacity: number): number {
  return capacity <= 20000 ? 1 : capacity <= 40000 ? 2 : 3;
}

export interface StandSection {
  id: string;
  /** Seite bzw. Ecke (z. B. 'main', 'corner:main-away') */
  side: StandSide | `corner:${StandSide}-${StandSide}`;
  /** Ecke (Arena) – gehört zu beiden Nachbarn */
  corner: boolean;
  tier: number; tiers: number;
  /** Tribünenfront (Spielfeldseite) als Linienzug und Versatzrichtung je Punkt (bei Gehrung länger als 1) */
  path: V2[]; normals: V2[];
  /** Beginn dieses Rangs hinter der Front (m) und Höhe der ersten Reihe (m) */
  setback: number; base: number;
  rows: number; rowDepth: number; rise: number;
  /** oberster Rang: Rückwand-Überstand und Dachhöhe (null = kein Dach) */
  top: boolean; backExtra: number; roofH: number | null;
  seats: number;
}

export interface StadiumLayout {
  sections: StandSection[];
  seats: number;
  rows: Record<StandSide, number>;
  tiers: Record<StandSide, number>;
  /** größte Höhe (Dach bzw. Rückwand) – Kameraabstände, Editor-Zoom */
  height: number;
  /** größter Abstand der Tribünenrückseite vom Spielfeld */
  depth: number;
  /** Seiten, die für die Kapazität zusätzlich gebaut wurden (Design zu klein für die Plätze) */
  added: StandSide[];
}

/** Linienzug mit Versatz d: Länge */
export function offsetLength(path: readonly V2[], normals: readonly V2[], d: number): number {
  let len = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, na = normals[i - 1]!, nb = normals[i]!;
    len += Math.hypot(b[0] + nb[0] * d - a[0] - na[0] * d, b[1] + nb[1] * d - a[1] - na[1] * d);
  }
  return len;
}

interface Run { side: StandSection['side']; corner: boolean; path: V2[]; normals: V2[]; weight: number; tiers: number; neighbours: StandSide[] }

const OUT: Record<StandSide, V2> = { main: [0, 1], back: [0, -1], home: [-1, 0], away: [1, 0] };

/** Linienzüge der Tribünenfronten je Seite (und Arena-Ecken) */
function runs(r: ResolvedDesign, capacity: number): Run[] {
  const L = PITCH_L, W = PITCH_W;
  const yB = -SIDE_GAP, yM = W + SIDE_GAP, xH = -END_GAP, xA = L + END_GAP;
  const on = (k: StandSide) => r.sides[k].on;
  const tiersOf = (k: StandSide) => r.sides[k].tiers || autoTiers(capacity);
  const out: Run[] = [];
  // Ecken: [Seite längs, Kurve]
  const corners: Array<[StandSide, StandSide]> = [['back', 'home'], ['back', 'away'], ['main', 'home'], ['main', 'away']];
  const joined = (a: StandSide, b: StandSide) => r.shape !== 'open' && on(a) && on(b);
  // Gehrung (geschlossenes Rechteck): Versatz entlang der Winkelhalbierenden (Länge √2)
  const miter = (a: StandSide, b: StandSide): V2 => [OUT[a][0] + OUT[b][0], OUT[a][1] + OUT[b][1]];
  for (const k of STAND_SIDES) {
    if (!on(k)) continue;
    const n = OUT[k];
    const long = k === 'main' || k === 'back';
    const y = k === 'main' ? yM : yB, x = k === 'home' ? xH : xA;
    // Enden: offen (Einzeltribüne), Gehrung (Rechteck) oder Tangentenpunkt des Eckbogens (Arena)
    const ends: Array<{ p: V2; n: V2 }> = [];
    for (const lo of [true, false]) {
      const nb: StandSide = long ? (lo ? 'home' : 'away') : (lo ? 'back' : 'main');
      let p: V2, nn: V2 = n;
      if (!joined(k, nb)) p = long ? [lo ? -5 : L + 5, y] : [x, lo ? -2 : W + 2];
      else if (r.shape === 'box') { p = long ? [lo ? xH : xA, y] : [x, lo ? yB : yM]; nn = miter(k, nb); }
      else p = long ? [lo ? xH + CORNER_R : xA - CORNER_R, y] : [x, lo ? yB + CORNER_R : yM - CORNER_R];
      ends.push({ p, n: nn });
    }
    out.push({ side: k, corner: false, path: [ends[0]!.p, ends[1]!.p], normals: [ends[0]!.n, ends[1]!.n], weight: HEIGHT_WEIGHT[r.sides[k].h - 1]!, tiers: tiersOf(k), neighbours: [k] });
  }
  if (r.shape === 'bowl') {
    for (const [a, b] of corners) {
      if (!joined(a, b)) continue;
      // Bogen um den Mittelpunkt (Ecke der Fronten nach innen um den Radius versetzt)
      const cx = b === 'home' ? xH + CORNER_R : xA - CORNER_R, cy = a === 'back' ? yB + CORNER_R : yM - CORNER_R;
      const a0 = Math.atan2(OUT[a][1], OUT[a][0]), a1 = Math.atan2(OUT[b][1], OUT[b][0]);
      let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      const path: V2[] = [], normals: V2[] = [];
      const N = 10;
      for (let i = 0; i <= N; i++) {
        const t = a0 + da * (i / N);
        const nx = Math.cos(t), ny = Math.sin(t);
        path.push([cx + nx * CORNER_R, cy + ny * CORNER_R]); normals.push([nx, ny]);
      }
      // Ecke: so hoch wie die niedrigere Nachbarseite
      const w = HEIGHT_WEIGHT[Math.min(r.sides[a].h, r.sides[b].h) - 1]!;
      out.push({ side: `corner:${a}-${b}`, corner: true, path, normals, weight: w, tiers: Math.min(tiersOf(a), tiersOf(b)), neighbours: [a, b] });
    }
  }
  return out;
}

function sectionsFor(run: Run, rows: number, roof: boolean): StandSection[] {
  // Ränge nur, wenn genug Reihen da sind (≥ 7 je Rang)
  const tiers = Math.max(1, Math.min(run.tiers, Math.floor(rows / 7)));
  const out: StandSection[] = [];
  let setback = 0, base = FRONT_H, left = rows;
  for (let t = 0; t < tiers; t++) {
    const n = t === tiers - 1 ? left : Math.round(rows / tiers);
    left -= n;
    const rise = RISE[Math.min(t, RISE.length - 1)]!;
    const top = t === tiers - 1;
    const topH = base + n * rise;
    const backExtra = top ? 3.5 : 0;
    let seats = 0;
    for (let i = 0; i < n; i++) seats += offsetLength(run.path, run.normals, setback + (i + 0.5) * ROW_DEPTH) * SEATS_PER_M;
    // Dach über dem obersten Rang
    const roofH = top && roof ? topH + backExtra + 2.5 : null;
    out.push({
      id: `${run.side}#${t}`, side: run.side, corner: run.corner, tier: t, tiers,
      path: run.path, normals: run.normals, setback, base, rows: n, rowDepth: ROW_DEPTH, rise,
      top, backExtra, roofH, seats: Math.round(seats),
    });
    setback = setback + n * ROW_DEPTH - OVERHANG;
    base = topH + TIER_GAP;
  }
  return out;
}

/**
 * Tribünen für Design + Kapazität: Reihen je Seite ∝ Höhe, gemeinsamer Maßstab so gewählt,
 * dass die Summe der Sitze der Kapazität entspricht (± eine Reihe).
 */
export function stadiumLayout(r: ResolvedDesign, capacity: number): StadiumLayout {
  // Fehlen zu viele Seiten für die Kapazität, werden Seiten ergänzt – die gekauften Plätze
  // bleiben sichtbar (Gegengerade, dann Kurven, zuletzt Haupttribüne).
  const cap = Math.max(1000, capacity || 0);
  let lay = layoutFor(r, cap);
  const added: StandSide[] = [];
  for (const k of ['back', 'home', 'away', 'main'] as const) {
    if (lay.seats >= cap * 0.97) break;
    if (r.sides[k].on) continue;
    r = { ...r, sides: { ...r.sides, [k]: { ...r.sides[k], on: true } } };
    added.push(k);
    lay = layoutFor(r, cap);
  }
  return { ...lay, added };
}

function layoutFor(r: ResolvedDesign, cap: number): Omit<StadiumLayout, 'added'> {
  const rs = runs(r, cap);
  const rowsAt = (k: number) => rs.map((run) => Math.max(3, Math.min(MAX_ROWS, Math.round(k * run.weight))));
  const build = (rows: number[]) => {
    const sections: StandSection[] = [];
    rs.forEach((run, i) => sections.push(...sectionsFor(run, rows[i]!, r.roof)));
    return sections;
  };
  const seatsOf = (s: StandSection[]) => s.reduce((a, x) => a + x.seats, 0);
  // Maßstab: Halbierung (Sitze wachsen monoton mit den Reihen). Obergrenze so, dass auch
  // niedrige Seiten (kleines Gewicht) bis MAX_ROWS wachsen können.
  const minW = Math.min(...rs.map((x) => x.weight));
  let lo = 0.5, hi = MAX_ROWS / Math.max(0.1, minW);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (seatsOf(build(rowsAt(mid))) < cap) lo = mid; else hi = mid;
  }
  // Feinabgleich: ganze Reihen erzeugen bei kleinen Stadien Sprünge von ~10 %; einzelne Seiten
  // (höchste zuerst) bekommen eine Reihe mehr, solange das näher an die Kapazität führt.
  const best = rowsAt(lo);
  let sections = build(best), err = Math.abs(seatsOf(sections) - cap);
  const order = rs.map((_, i) => i).sort((a, b) => rs[b]!.weight - rs[a]!.weight || (rs[a]!.corner ? 1 : 0) - (rs[b]!.corner ? 1 : 0));
  for (const i of order) {
    if (best[i]! >= MAX_ROWS) continue;
    best[i]! += 1;
    const s = build(best), e = Math.abs(seatsOf(s) - cap);
    if (e < err) { sections = s; err = e; } else best[i]! -= 1;
  }
  const rows = { main: 0, back: 0, home: 0, away: 0 } as Record<StandSide, number>;
  const tiers = { main: 0, back: 0, home: 0, away: 0 } as Record<StandSide, number>;
  let height = 0, depth = 0;
  for (const s of sections) {
    if (!s.corner) { rows[s.side as StandSide] += s.rows; tiers[s.side as StandSide] = s.tiers; }
    height = Math.max(height, s.roofH ?? s.base + s.rows * s.rise + s.backExtra);
    depth = Math.max(depth, s.setback + s.rows * s.rowDepth + (s.side.startsWith('corner') ? 0 : s.side === 'main' || s.side === 'back' ? SIDE_GAP : END_GAP));
  }
  return { sections, seats: seatsOf(sections), rows, tiers, height, depth };
}

/** Punkt einer Tribüne: Linienzug-Index i, Versatz d hinter der Front */
export function sectionPoint(s: StandSection, i: number, d: number): V2 {
  const p = s.path[i]!, n = s.normals[i]!;
  return [p[0] + n[0] * d, p[1] + n[1] * d];
}
