import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PL, PW } from './stadium';
import { SPAN_FINAL, SPAN_MID, TvCamera, type TvInput } from './tvCamera';

const ASPECT = 16 / 9;
const base = (over: Partial<TvInput> = {}): TvInput => ({ ball: [PL / 2, PW / 2, 0.11], possession: 'home', live: true, flight: null, shot: null, T: 0, ...over });

/** Platzpunkt (x, y, Höhe) → Bildkoordinaten (−1…1); |u|,|v| ≤ 1 = im Bild */
function project(c: TvCamera, x: number, y: number, h = 0): [number, number] {
  const p = c.pose(ASPECT);
  const cam = new THREE.PerspectiveCamera(p.fov, ASPECT, 0.5, 600);
  cam.position.set(...p.pos);
  cam.lookAt(new THREE.Vector3(...p.look));
  cam.updateMatrixWorld();
  const v = new THREE.Vector3(x - PL / 2, h, y - PW / 2).project(cam);
  return [v.x, v.y];
}
function run(c: TvCamera, inp: (t: number) => TvInput, secs: number, fps = 60) {
  for (let i = 0; i < secs * fps; i++) c.update(inp(i / fps), 1 / fps, ASPECT);
}

describe('TV-Kamera', () => {
  it('erhöhte Seitenperspektive: Blick schräg von der Haupttribüne, Mittelfeld weit genug für Passwege', () => {
    const c = new TvCamera();
    run(c, () => base({ possession: null }), 2);
    const p = c.pose(ASPECT);
    const pitch = Math.atan2(p.pos[1], Math.hypot(p.look[0] - p.pos[0], p.look[2] - p.pos[2])) * 180 / Math.PI;
    expect(pitch).toBeGreaterThan(15);
    expect(pitch).toBeLessThan(26);
    // Bildbreite am Ball ≈ SPAN_MID: ±17 m um den Ball sind sichtbar (Passwege im Mittelfeld)
    const l = project(c, PL / 2 - 17, PW / 2), r = project(c, PL / 2 + 17, PW / 2);
    expect(Math.abs(l[0])).toBeLessThan(1);
    expect(Math.abs(r[0])).toBeLessThan(1);
    expect(c.span).toBeCloseTo(SPAN_MID, 0);
  });

  it('Angriffsdrittel: enger, mit Raum in Spielrichtung', () => {
    const c = new TvCamera();
    run(c, () => base({ ball: [80, 30, 0.11] }), 4);
    expect(c.span).toBeLessThan(SPAN_FINAL + 1.5);
    // Ball links der Bildmitte (Raum Richtung Tor), Tor (x = 105) im Bild oder knapp daneben
    const b = project(c, 80, 30);
    expect(b[0]).toBeLessThan(0);
    expect(project(c, PL, PW / 2)[0]).toBeLessThan(1.15);
  });

  it('ruhig bei kurzen Pässen: 6-m-Querpass bewegt die Kamera kaum', () => {
    const c = new TvCamera();
    run(c, () => base({ ball: [50, 34, 0.11] }), 3);
    const x0 = c.x;
    run(c, (t) => base({ ball: [50 + Math.min(1, t / 0.6) * 6, 34, 0.11] }), 1.5);
    expect(Math.abs(c.x - x0)).toBeLessThan(3);
  });

  it('langer Ball: zieht früh in Richtung Zielpunkt mit, der Ball bleibt im Bild', () => {
    const c = new TvCamera();
    run(c, () => base({ ball: [30, 34, 0.11] }), 3);
    const flight = { from: [30, 34] as const, to: [75, 20] as const, t0: 0, t1: 20, kind: 'lofted' };
    let maxOut = 0;
    let midX = 0;
    for (let i = 0; i < 120; i++) {
      const T = i / 6; // 20 Ticks in 2 s, 60 Bilder/s
      const k = Math.min(1, T / 20);
      const ball = [30 + 45 * k, 34 - 14 * k, 0.11 + Math.sin(Math.PI * k) * 8] as const;
      c.update(base({ ball, flight: T < 20 ? flight : null, T }), 1 / 60, ASPECT);
      const [u, v] = project(c, ball[0], ball[1], ball[2]);
      maxOut = Math.max(maxOut, Math.abs(u), Math.abs(v));
      if (i === 60) midX = c.x;
    }
    expect(maxOut).toBeLessThan(0.95);
    // zur Flugmitte (Ball bei x ≈ 52) schaut die Kamera schon deutlich weiter in Richtung Ziel
    expect(midX).toBeGreaterThan(55);
  });

  it('Torschuss: Schütze, Ballweg und Tor im Bild', () => {
    const c = new TvCamera();
    run(c, () => base({ ball: [78, 22, 0.11] }), 3);
    const shot = { from: [78, 22] as const, goalX: PL };
    run(c, (t) => base({ ball: [78 + Math.min(1, t / 0.9) * 27, 22 + Math.min(1, t / 0.9) * 12, 0.5], shot }), 1.2);
    for (const [x, y, h] of [[78, 22, 0], [PL, PW / 2 - 3.66, 2.44], [PL, PW / 2 + 3.66, 0], [91, 28, 0.5]] as const) {
      const [u, v] = project(c, x, y, h);
      expect(Math.abs(u)).toBeLessThan(1);
      expect(Math.abs(v)).toBeLessThan(1);
    }
  });

  it('gedämpft und stabil: großer Zeitschritt und Ballsprung ohne Überschwingen', () => {
    const c = new TvCamera();
    run(c, () => base({ ball: [20, 34, 0.11] }), 2);
    let prev = c.x, maxStep = 0;
    for (let i = 0; i < 300; i++) {
      c.update(base({ ball: [85, 34, 0.11] }), i % 10 === 0 ? 0.25 : 1 / 60, ASPECT);
      maxStep = Math.max(maxStep, Math.abs(c.x - prev)); prev = c.x;
      expect(c.x).toBeLessThan(85 + 5 + 0.5);
    }
    // höchstens ~26 m/s Schwenk
    expect(maxStep).toBeLessThan(26 * 0.25 + 0.01);
    expect(Number.isFinite(c.span)).toBe(true);
  });
});
