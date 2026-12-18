import { describe, expect, it } from 'vitest';
import { IntroScript, LINE_Y, TUNNEL, introTimes, type IntroMember, type IntroPose, type IntroShot } from './intro';

const cast: IntroMember[] = [];
for (const side of ['home', 'away'] as const) for (let i = 0; i < 11; i++) cast.push({ id: `${side[0]}-${i + 1}`, side, keeper: i === 0, shirt: i + 1 });
const kickoff = (id: string): [number, number] => {
  const k = Number(id.split('-')[1]);
  const home = id.startsWith('h');
  return [home ? 5 + k * 4 : 100 - k * 4, 6 + ((k * 7) % 56)];
};
const opts = { opening: { yaw: 30, pitch: 26, dist: 1.2 }, depth: 30, height: 25, choreo: { x: -20, y: 34, h: 10, nx: -1, ny: 0 } };
const pose = (): IntroPose => ({ x: 0, y: 0, vx: 0, vy: 0, yaw: null, visible: false });

describe('Einstieg ab „Spiel starten“', () => {
  it('Phasen: Totale, Tunnel, Aufstellung (nur mit Hymne), Übergang', () => {
    const short = introTimes(12000);
    expect(short.a).toBeGreaterThanOrEqual(3);
    expect(short.c).toBe(short.b); // ohne Hymne keine Aufstellung
    expect(short.total).toBe(12);
    const long = introTimes(95000);
    expect(long.a).toBe(7);
    expect(long.c - long.b).toBeGreaterThan(40);
    expect(long.total - long.c).toBeGreaterThan(5);
  });

  it('gleiche Zeit ⇒ gleiches Bild (Multiplayer, später Einstieg)', () => {
    const a = new IntroScript(95000, cast, kickoff, opts), b = new IntroScript(95000, [...cast].reverse(), kickoff, opts);
    for (const t of [0, 5, 12.3, 30, 60, 90, 94.9]) {
      const pa = pose(), pb = pose();
      a.pose('h-5', t, pa); b.pose('h-5', t, pb);
      expect([pa.x, pa.y]).toEqual([pb.x, pb.y]);
      const sa: IntroShot = { pos: [0, 0, 0], look: [0, 0, 0], fov: 0 }, sb: IntroShot = { pos: [0, 0, 0], look: [0, 0, 0], fov: 0 };
      expect(a.shot(t, null, sa)).toEqual(b.shot(t, null, sb));
    }
  });

  it('Einlauf ohne Sprünge, Spieler erscheinen am Tunnel und stehen dann in der Reihe zur Haupttribüne', () => {
    const s = new IntroScript(95000, cast, kickoff, opts);
    const T = s.times;
    for (const m of cast) {
      let prev: IntroPose | null = null;
      for (let t = 0; t < T.c; t += 0.05) {
        const p = pose();
        s.pose(m.id, t, p);
        if (prev) expect(Math.hypot(p.x - prev.x, p.y - prev.y)).toBeLessThan(T.walk * 0.05 * 1.2 + 1e-6);
        if (p.visible && !prev?.visible) expect(p.y).toBeGreaterThan(TUNNEL[1] - 1.5);
        prev = p;
      }
      const end = pose();
      s.pose(m.id, T.c - 0.01, end);
      expect(end.y).toBeCloseTo(LINE_Y, 1);
      expect(end.yaw).toBe(0);
      expect(Math.hypot(end.vx, end.vy)).toBeLessThan(0.05);
      expect(m.side === 'home' ? end.x < TUNNEL[0] : end.x > TUNNEL[0]).toBe(true);
    }
    // Reihe ohne Überlappung
    const xs = cast.map((m) => { const p = pose(); s.pose(m.id, T.c - 0.01, p); return p.x; }).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(0.8);
  });

  it('kurzer Einlauf: Spieler kommen sichtbar aus dem Tunnel', () => {
    const s = new IntroScript(12000, cast, kickoff, opts);
    const p = pose();
    s.pose('h-1', s.times.b - 0.1, p);
    expect(p.visible).toBe(true);
    expect(p.y).toBeLessThan(TUNNEL[1] - 4);
  });

  it('zum Anstoß stehen alle auf ihrer Position (Übergang ruhig, kein Sprint)', () => {
    for (const ms of [12000, 95000]) {
      const s = new IntroScript(ms, cast, kickoff, opts);
      for (const m of cast) {
        const p = pose();
        s.pose(m.id, s.times.total, p);
        expect([p.x, p.y]).toEqual(kickoff(m.id));
        let vmax = 0;
        for (let t = s.times.c + 0.01; t < s.times.total; t += 0.05) { const q = pose(); s.pose(m.id, t, q); vmax = Math.max(vmax, Math.hypot(q.vx, q.vy)); }
        expect(vmax).toBeLessThan(7.5);
      }
    }
  });

  it('Kamera: Totale endet auf der Choreo, Übergang endet in der Fernsehkamera', () => {
    const s = new IntroScript(95000, cast, kickoff, opts);
    const o: IntroShot = { pos: [0, 0, 0], look: [0, 0, 0], fov: 0 };
    s.shot(s.times.a - 0.01, null, o);
    expect(Math.hypot(o.look[0] - opts.choreo.x, o.look[1] - opts.choreo.y)).toBeLessThan(1);
    const tv: IntroShot = { pos: [52, 120, 30], look: [52, 30, 0], fov: 26 };
    s.shot(s.times.total, tv, o);
    expect(o.pos).toEqual(tv.pos);
    expect(o.fov).toBeCloseTo(26, 5);
  });
});
