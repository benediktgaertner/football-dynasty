/**
 * Zuschauerverteilung im 3D-Stadion (rein rechnerisch, ohne three.js – testbar):
 * echte Zuschauerzahl auf die vorhandenen Ränge verteilt (Heimkurve und Haupttribüne zuerst voll, Oberränge und
 * Ecken leerer, blockweise Streuung), Gästeblock und Ultras als eigene Bereiche, Ersatzblock wenn die Tribüne fehlt.
 * Bereiche werden als Anteil entlang der Tribünenfront (0 = Anfang des Linienzugs) und Reihenbereich angegeben –
 * genau so wertet der Zuschauer-Shader sie aus.
 */
import type { StandBlock } from '../lib/matchClient';
import type { Region, StandSide as Side2D, Tier } from '../lib/choreo/model';
import type { StadiumLayout, StandSection, StandSide } from './stadiumLayout';

/** Meter Tribünenlänge je Kachel der Zuschauertextur (85 Plätze à 0,5 m) */
export const CROWD_TILE_M = 42.5;
/** Sitzreihen je Kachel der Zuschauertextur */
export const CROWD_TILE_ROWS = 32;
/** Plätze je Reihe und Kachel */
export const CROWD_TILE_SEATS = 85;

/** Bereich einer Tribüne: Anteil entlang der Front f0…f1, Reihen r0…r1 (ab Spielfeld) */
export interface Span { f0: number; f1: number; r0: number; r1: number }

export interface SectionCrowd {
  id: string;
  /** Grundauslastung des Rangs 0…1 */
  fill: number;
  /** Streuung zwischen Blöcken (0 = gleichmäßig, z. B. ausverkauft) */
  spread: number;
  /** Gästeblock in diesem Rang (Gästefarben, eigene Dichte) */
  away: Span | null;
  awayFill: number;
  /** Ultras: voll besetzt, ständig in Bewegung */
  ultra: Span | null;
  /** Grundfarben der Fans: Heimkurve in Vereinsfarben, sonst gemischt */
  palette: 'home' | 'mixed';
  seed: number;
}

export interface BlockRef { section: string; side: StandSection['side']; span: Span; seats: number; fallback: boolean }

export interface CrowdPlan {
  sections: Record<string, SectionCrowd>;
  attendance: number;
  /** erwartete Zahl gezeichneter Fans */
  occupied: number;
  soldOut: boolean;
  away: BlockRef | null;
  ultras: BlockRef | null;
  /** Heimblock für Choreo, Fahnen und Banner: Unterrang der Heimkurve oder Ersatzblock */
  home: BlockRef | null;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lowerOf = (layout: StadiumLayout, k: StandSide) => layout.sections.find((s) => s.side === k && s.tier === 0) ?? null;
const spanSeats = (s: StandSection, sp: Span) => s.seats * (sp.f1 - sp.f0) * ((sp.r1 - sp.r0) / Math.max(1, s.rows));

const BLOCK_SIDE: Record<StandBlock, StandSide> = { home_curve: 'home', main_stand: 'main', back_stand: 'back', corner_left: 'home', corner_right: 'home' };

/**
 * Block auf der gewünschten Seite oder Ersatz: Heimkurve (Mitte) → Gegengerade/Haupttribüne (Heimseite = Anfang
 * des Linienzugs) → Gästekurve. width = gewünschter Anteil der Front.
 */
function placeBlock(layout: StadiumLayout, prefer: StandSide, width: number, toward: 'home' | 'away'): { s: StandSection; span: Span; fallback: boolean } | null {
  const order: StandSide[] = toward === 'home'
    ? [prefer, 'home', 'back', 'main', 'away']
    : [prefer, 'away', 'back', 'main', 'home'];
  for (const k of order) {
    const s = lowerOf(layout, k);
    if (!s) continue;
    const w = clamp(width, 0.04, k === 'home' || k === 'away' ? 0.9 : 0.42);
    let f0: number;
    if (k === 'home' || k === 'away') f0 = 0.5 - w / 2;
    // Längsseiten: Linienzug läuft von der Heim- zur Gästekurve
    else f0 = toward === 'home' ? 0.04 : 0.96 - w;
    return { s, span: { f0, f1: f0 + w, r0: 0, r1: s.rows }, fallback: k !== prefer };
  }
  return null;
}

/**
 * Zuschauer verteilen. fill = Zuschauer / Kapazität (Auslastung); capacity = Kapazität (Gästekontingent).
 */
export function crowdPlan(layout: StadiumLayout, fill: number, opts: { capacity?: number; ultrasBlock?: StandBlock | null; ultras?: boolean } = {}): CrowdPlan {
  const seatsAll = Math.max(1, layout.sections.reduce((a, s) => a + s.seats, 0));
  const f = clamp(fill);
  const soldOut = f >= 0.985;
  const attendance = Math.round(seatsAll * f);
  const capacity = opts.capacity ?? seatsAll;

  // Gästeblock: rund 8 % der Zuschauer, höchstens das übliche Kontingent von 10 %
  const awayWant = attendance <= 0 ? 0 : Math.min(capacity * 0.1, Math.max(Math.min(300, attendance * 0.3), attendance * 0.08));
  const awayFill = soldOut ? 1 : 0.92;
  let away: BlockRef | null = null;
  if (awayWant > 0) {
    const ref = lowerOf(layout, 'away') ?? lowerOf(layout, 'back') ?? lowerOf(layout, 'main') ?? lowerOf(layout, 'home');
    const p = ref ? placeBlock(layout, 'away', awayWant / awayFill / ref.seats, 'away') : null;
    if (p) away = { section: p.s.id, side: p.s.side, span: p.span, seats: Math.round(spanSeats(p.s, p.span)), fallback: p.fallback };
  }
  // Ultras: Mitte der Heimkurve (oder Block der Gruppe), voll besetzt; höchstens 30 % der Zuschauer
  let ultras: BlockRef | null = null;
  const preferUltra = opts.ultrasBlock ? BLOCK_SIDE[opts.ultrasBlock] : 'home';
  if (opts.ultras !== false && attendance > 0) {
    const ref = lowerOf(layout, preferUltra) ?? lowerOf(layout, 'home') ?? lowerOf(layout, 'back') ?? lowerOf(layout, 'main');
    const want = Math.min(attendance * 0.3, (ref?.seats ?? 0) * 0.4);
    const p = ref ? placeBlock(layout, preferUltra, want / ref.seats, 'home') : null;
    if (p && !(away && away.section === p.s.id && p.span.f1 > away.span.f0 && p.span.f0 < away.span.f1)) {
      ultras = { section: p.s.id, side: p.s.side, span: p.span, seats: Math.round(spanSeats(p.s, p.span)), fallback: p.fallback };
    }
  }
  // Heimblock (Choreo, Fahnen): Ultras-Block bzw. Mitte der Heimkurve, sonst Ersatz
  const hb = placeBlock(layout, 'home', 0.7, 'home');
  const home: BlockRef | null = hb ? { section: hb.s.id, side: hb.s.side, span: hb.span, seats: Math.round(spanSeats(hb.s, hb.span)), fallback: hb.fallback } : null;

  // Übrige Plätze: Gewichte je Bereich, gemeinsamer Faktor so, dass die Summe der Zuschauerzahl entspricht
  const weight = (s: StandSection) => {
    const k = s.corner ? 'corner' : s.side;
    const w = k === 'home' ? 1.12 : k === 'main' ? 1.06 : k === 'back' ? 0.96 : k === 'away' ? 0.9 : 0.84;
    return w * (s.tier > 0 ? 0.88 : 1);
  };
  const special = (s: StandSection) => (away?.section === s.id ? away.seats : 0) + (ultras?.section === s.id ? ultras.seats : 0);
  const normal = layout.sections.map((s) => Math.max(0, s.seats - special(s)));
  const fixed = (away ? away.seats * awayFill : 0) + (ultras ? ultras.seats : 0);
  const rest = clamp(attendance - fixed, 0, normal.reduce((a, b) => a + b, 0));
  let lo = 0, hi = 4;
  const total = (k: number) => layout.sections.reduce((a, s, i) => a + normal[i]! * Math.min(1, weight(s) * k), 0);
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (total(mid) < rest) lo = mid; else hi = mid; }
  const k = (lo + hi) / 2;
  const sections: Record<string, SectionCrowd> = {};
  let occupied = 0;
  layout.sections.forEach((s, i) => {
    const fs = soldOut ? 1 : Math.min(1, weight(s) * k);
    occupied += normal[i]! * fs;
    const isHome = s.side === 'home' || (s.corner && s.side.includes('home'));
    sections[s.id] = {
      id: s.id, fill: fs,
      spread: soldOut ? 0 : clamp(0.6 * (1 - fs) * Math.min(1, fs * 3), 0, 0.28),
      away: away?.section === s.id ? away.span : null, awayFill,
      ultra: ultras?.section === s.id ? ultras.span : null,
      palette: isHome ? 'home' : 'mixed',
      seed: (i * 7.31 + s.tier * 3.17) % 97,
    };
  });
  occupied += fixed;
  return { sections, attendance, occupied: Math.round(occupied), soldOut, away, ultras, home };
}

const SIDE_3D: Record<Side2D, StandSide | [StandSide, StandSide]> = {
  N: 'back', S: 'main', W: 'home', E: 'away', NW: ['back', 'home'], NE: ['back', 'away'], SW: ['main', 'home'], SE: ['main', 'away'],
};
const tierIndex = (t: Tier, tiers: number) => (t === 'lower' ? 0 : t === 'upper' ? (tiers > 1 ? tiers - 1 : -1) : tiers === 3 ? 1 : -1);

/**
 * Choreo-Bereich (Seite N/S/W/E/Ecke, Anteil, Ränge wie im 2D-Editor) auf die 3D-Ränge abbilden.
 * Fehlt die Tribüne, übernimmt der Ersatzblock (Heimblock) – die Choreo bleibt sichtbar.
 */
export function regionSpans(layout: StadiumLayout, regions: Region[], fallback: BlockRef | null): Array<{ section: StandSection; span: Span; fallback: boolean }> {
  const out: Array<{ section: StandSection; span: Span; fallback: boolean }> = [];
  const seen = new Set<string>();
  let missing = false;
  for (const r of regions) {
    const m = SIDE_3D[r.side];
    const secs = layout.sections.filter((s) => (typeof m === 'string' ? s.side === m : s.side === `corner:${m[0]}-${m[1]}`));
    if (!secs.length) { if (typeof m === 'string') missing = true; continue; }
    for (const s of secs) {
      if (r.tiers && r.tiers.length && !r.tiers.some((t) => tierIndex(t, s.tiers) === s.tier)) continue;
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      const f0 = clamp(Math.min(r.from ?? 0, r.to ?? 1)), f1 = clamp(Math.max(r.from ?? 0, r.to ?? 1));
      if (f1 - f0 < 0.01) continue;
      out.push({ section: s, span: { f0, f1, r0: 0, r1: s.rows }, fallback: false });
    }
  }
  if (!out.length && missing && fallback) {
    const s = layout.sections.find((x) => x.id === fallback.section);
    if (s) out.push({ section: s, span: fallback.span, fallback: true });
  }
  return out;
}

/** Punkt auf einem Rang: Anteil f entlang der Front, Reihe r (Mitte), Höhe über der Stufe – Platzkoordinaten (x, y, Höhe) */
export function seatPoint(s: StandSection, f: number, row: number, lift = 0): { x: number; y: number; h: number; nx: number; ny: number; tx: number; ty: number } {
  const d = s.setback + (row + 0.5) * s.rowDepth;
  // Lauflänge entlang des versetzten Linienzugs
  const pts = s.path.map((p, i) => [p[0] + s.normals[i]![0] * d, p[1] + s.normals[i]![1] * d] as [number, number]);
  const seg: number[] = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const L = seg[seg.length - 1]!, at = clamp(f) * L;
  let i = 1;
  while (i < pts.length - 1 && seg[i]! < at) i++;
  const a = pts[i - 1]!, b = pts[i]!, t = (at - seg[i - 1]!) / Math.max(1e-6, seg[i]! - seg[i - 1]!);
  const na = s.normals[i - 1]!, nb = s.normals[i]!;
  let nx = na[0] + (nb[0] - na[0]) * t, ny = na[1] + (nb[1] - na[1]) * t;
  const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
  let tx = b[0] - a[0], ty = b[1] - a[1];
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, h: s.base + (row + 1) * s.rise + lift, nx, ny, tx, ty };
}
