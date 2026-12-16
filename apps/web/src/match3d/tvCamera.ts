/**
 * Fernsehkamera der 3D-Ansicht (Hauptkamera auf der Haupttribüne, wie bei TV-Übertragungen):
 * - feste, erhöhte Position an der Mittellinie mit wenig Seitenfahrt; folgt dem Spiel durch Schwenken und Zoomen
 *   (in Tornähe schaut sie schräg auf Strafraum und Tor)
 * - Mittelfeld weiter (Passwege sichtbar), im Angriffsdrittel enger; etwas Raum in Spielrichtung
 * - ruhig bei kurzen Pässen (Totzone), bei langen Bällen zieht sie früh in Richtung Zielpunkt mit
 * - Torschuss: Schütze, Ballweg und Tor bleiben im Bild
 * Alle Größen in Platzkoordinaten (x 0…105 längs, y 0…68 quer; y = 68 ist die Kameraseite).
 */
import { PL, PW } from './stadium';

export interface TvFlight { from: readonly [number, number]; to: readonly [number, number]; t0: number; t1: number; kind: string }
export interface TvInput {
  /** gezeigter Ball (x, y, Höhe) */
  ball: readonly [number, number, number];
  /** Mannschaft in Ballbesitz (Heim spielt Richtung x = 105) */
  possession: 'home' | 'away' | null;
  /** Ball im Spiel (sonst kein Vorlauf in Spielrichtung) */
  live: boolean;
  /** laufender Flug (Pass, Flanke, Schuss) */
  flight: TvFlight | null;
  /** Torschuss, der läuft, gleich beginnt oder gerade endete: Schütze (from) und Tor */
  shot: { from: readonly [number, number]; goalX: number } | null;
  /** feste Einstellung (z. B. Torjubel): Mittelpunkt und Bildbreite */
  focus?: { x: number; y: number; span: number } | null;
  /** gezeigter Tick (für den Flugfortschritt) */
  T: number;
}
export interface TvPose { pos: [number, number, number]; look: [number, number, number]; fov: number }

/** Kamerastandort: Höhe über dem Rasen, Abstand hinter der Seitenlinie (Haupttribüne) */
export const TV_HEIGHT = 21;
export const TV_BACK = 27;
/** Bildbreite (m) am Ball: Mittelfeld / Angriffsdrittel (weit wie die TV-Hauptkamera: Ränge und Flutlicht im Bild) */
export const SPAN_MID = 48;
export const SPAN_FINAL = 40;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const smoothstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** gedämpfte Feder (kritisch gedämpft, implizit integriert – stabil auch bei großen Zeitschritten) */
function spring(x: number, v: number, target: number, omega: number, dt: number, vmax = Infinity): [number, number] {
  const f = 1 + 2 * dt * omega, oo = omega * omega, hoo = dt * oo, hhoo = dt * hoo, det = 1 / (f + hhoo);
  const nx = (f * x + dt * v + hhoo * target) * det;
  let nv = (v + hoo * (target - x)) * det;
  nv = clamp(nv, -vmax, vmax);
  return [Math.abs(nv) >= vmax ? x + nv * dt : nx, nv];
}

export class TvCamera {
  x = PL / 2; vx = 0;
  y = PW / 2; vy = 0;
  span = SPAN_MID; vs = 0;
  private init = false;

  /** gewünschter Bildmittelpunkt und Bildbreite (ohne Dämpfung) */
  target(inp: TvInput): { x: number; y: number; span: number; dead: number; omega: number } {
    const [bx, by] = inp.ball;
    let fx = bx, fy = by;
    // langer Ball: früh in Richtung Zielpunkt mitziehen (kurze Pässe ändern nichts)
    const f = inp.flight;
    let dead = 3.5, omega = 1.7;
    if (f && f.kind !== 'shot') {
      const len = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]);
      const w = smoothstep(16, 40, len) * 0.8;
      const prog = clamp((inp.T - f.t0) / Math.max(1, f.t1 - f.t0), 0, 1);
      const k = w * Math.min(1, 0.45 + prog);
      fx = lerp(fx, f.to[0], k); fy = lerp(fy, f.to[1], k * 0.6);
      // langer Ball: Kamera folgt rechtzeitig (keine Totzone, straffere Feder)
      if (w > 0.25) { dead = 0.5; omega = 2.9; }
    }
    // Raum in Spielrichtung (im Angriffsdrittel mehr, damit das Tor früh ins Bild kommt)
    const dir = inp.possession === 'home' ? 1 : -1;
    const attack = inp.possession ? smoothstep(10, 34, (fx - PL / 2) * dir) : 0;
    if (inp.live && inp.possession) fx += dir * (5 + 4 * attack);
    let span = SPAN_MID - (SPAN_MID - SPAN_FINAL) * smoothstep(16, 36, Math.abs(fx - PL / 2));
    if (inp.shot) {
      const sx = inp.shot.from[0], gx = inp.shot.goalX;
      fx = lerp(sx, gx, 0.55); fy = lerp(inp.shot.from[1], PW / 2, 0.5);
      span = clamp(Math.abs(gx - sx) + 22, 36, 60);
      dead = 0; omega = 2.6;
    }
    if (inp.focus) { fx = inp.focus.x; fy = inp.focus.y; span = inp.focus.span; dead = 0; omega = 1.6; }
    return { x: clamp(fx, -4, PL + 4), y: clamp(fy, 4, PW - 4), span, dead, omega };
  }

  /** Schnitt: nächstes Bild sofort auf das Ziel (keine Kamerafahrt über den Platz) */
  reset(): void { this.init = false; this.vx = 0; this.vy = 0; this.vs = 0; }

  update(inp: TvInput, dt: number, aspect: number): TvPose {
    const t = this.target(inp);
    if (!this.init || dt <= 0) {
      if (!this.init) { this.x = t.x; this.y = t.y; this.span = t.span; this.init = true; }
    } else {
      // Totzone: kleine Ballbewegungen (kurze Pässe, Dribbling) bewegen die Kamera nicht
      const ex = t.x - this.x;
      const tx = this.x + Math.sign(ex) * Math.max(0, Math.abs(ex) - t.dead);
      const ey = t.y - this.y;
      const ty = this.y + Math.sign(ey) * Math.max(0, Math.abs(ey) - t.dead);
      [this.x, this.vx] = spring(this.x, this.vx, tx, t.omega, dt, 26);
      [this.y, this.vy] = spring(this.y, this.vy, ty, 1.1, dt, 12);
      [this.span, this.vs] = spring(this.span, this.vs, t.span, 1.3, dt, 30);
    }
    return this.pose(aspect);
  }

  /** Kamerapose (three.js-Koordinaten: x längs, y oben, z quer; Haupttribüne bei z > 0) */
  pose(aspect: number): TvPose {
    const lx = this.x - PL / 2, lz = (this.y - PW / 2) * 0.8;
    const px = clamp(lx * 0.3, -16, 16), py = TV_HEIGHT, pz = PW / 2 + TV_BACK;
    const d = Math.hypot(lx - px, py, lz - pz);
    const hf = 2 * Math.atan(this.span / 2 / d);
    const vf = 2 * Math.atan(Math.tan(hf / 2) / Math.max(0.5, aspect));
    return { pos: [px, py, pz], look: [lx, 0, lz], fov: (vf * 180) / Math.PI };
  }
}
