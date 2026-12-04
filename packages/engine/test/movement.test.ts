import { describe, expect, it } from 'vitest';
import { MatchEngine, TICK_SECONDS, buildTestTeam, type TeamInput } from '../src/index.js';

/**
 * Spielzüge und Bewegung: Anbieten im Aufbau, Entscheidung des Ballführers nach Ausrichtung/Druck, Gegenpressing,
 * Lenkverhalten (Antritt, Abbremsen vor Kehrtwenden, gegangene Korrekturschritte).
 */

type P = { u: number; v: number; vu: number; vv: number; fu: number; fv: number; slotPos: string };
function engine(seed = 'mv'): { e: MatchEngine; p: P; steer: (p: P, tu: number, tv: number, max: number) => void } {
  const e = new MatchEngine({ seed, home: buildTestTeam('mvh', 72), away: buildTestTeam('mva', 72), homeAdvantage: 0 });
  const x = e as unknown as { teams: { home: { players: P[] } }; steer: (p: P, tu: number, tv: number, max: number) => void };
  const p = x.teams.home.players.find((q) => q.slotPos === 'CM')!;
  return { e, p, steer: (q, tu, tv, max) => x.steer.call(e, q, tu, tv, max) };
}
const speed = (p: P) => Math.hypot(p.vu, p.vv);

describe('Lenkverhalten', () => {
  it('Antritt: kräftig aus dem Stand, oben heraus flacher', () => {
    const { p, steer } = engine();
    p.u = 20; p.v = 34; p.vu = 0; p.vv = 0;
    const v: number[] = [];
    for (let i = 0; i < 30; i++) { steer(p, 100, 34, 8); v.push(speed(p)); }
    const first = v[4]! - v[0]!, late = v[19]! - v[15]!;
    expect(v[9]!).toBeGreaterThan(4); // nach 1 s deutlich im Lauf
    expect(first).toBeGreaterThan(late * 1.3); // Beschleunigung nimmt mit dem Tempo ab
    expect(Math.max(...v)).toBeLessThanOrEqual(8.0001);
  });

  it('Kehrtwende aus vollem Lauf: erst geradeaus abbremsen, dann drehen und neu antreten', () => {
    const { p, steer } = engine();
    p.u = 50; p.v = 34; p.vu = 7.5; p.vv = 0;
    const path: Array<{ sp: number; dir: number }> = [];
    for (let i = 0; i < 30; i++) { steer(p, 20, 34, 8); path.push({ sp: speed(p), dir: Math.sign(p.vu) }); }
    // die ersten Ticks: weiter vorwärts, aber langsamer (Bremsweg), keine Sofortumkehr
    expect(path[0]!.dir).toBe(1);
    expect(path[0]!.sp).toBeLessThan(7.5);
    const stop = path.findIndex((x) => x.sp < 3 || x.dir < 0);
    expect(stop).toBeGreaterThan(2);
    expect(stop).toBeLessThan(12); // ca. 7 m/s² Bremsverzögerung
    expect(path.at(-1)!.dir).toBe(-1); // danach in die neue Richtung
    expect(path.at(-1)!.sp).toBeGreaterThan(4);
  });

  it('kleine Korrektur aus dem Stand wird gegangen, nicht gesprintet', () => {
    const { p, steer } = engine();
    p.u = 30; p.v = 30; p.vu = 0; p.vv = 0;
    let max = 0;
    for (let i = 0; i < 10; i++) { steer(p, 30.9, 30, 8); max = Math.max(max, speed(p)); }
    expect(max).toBeLessThanOrEqual(1.3001);
    expect(Math.hypot(p.u - 30.9, p.v - 30)).toBeLessThan(0.35);
  });

  it('Höchsttempo in der Partie bleibt realistisch (≤ 9,5 m/s außerhalb von Schnitten)', () => {
    const e = new MatchEngine({ seed: 'mv-top', home: buildTestTeam('mth', 75), away: buildTestTeam('mta', 75), homeAdvantage: 0 });
    let prev = new Map<string, [number, number]>(); let top = 0;
    for (let i = 0; i < 1500; i++) {
      e.step();
      const cut = e.takeCut();
      const s = e.snapshot();
      if (!cut) for (const [id, x, y] of s.players) { const q = prev.get(id); if (q) top = Math.max(top, Math.hypot(x - q[0], y - q[1]) / TICK_SECONDS); }
      prev = new Map(s.players.map(([id, x, y]) => [id, [x, y]]));
    }
    expect(top).toBeLessThan(10.5);
  });
});

function play(seed: string, home: TeamInput, away: TeamInput) {
  const e = new MatchEngine({ seed, home, away, homeAdvantage: 0 });
  const x = e as unknown as { possession: 'home' | 'away' };
  let poss = x.possession, lostAt = -1, losses = 0, quick = 0;
  while (!e.isFinished) {
    e.step();
    const p = x.possession;
    if (p !== poss) { if (poss === 'home') { losses++; lostAt = e.tick; } else if (lostAt >= 0 && e.tick - lostAt <= 30) quick++; poss = p; }
  }
  return { d: e.diagnostics.home, losses, quick };
}
const withTi = (t: TeamInput, o: Record<string, unknown>): TeamInput => {
  for (const prof of Object.values(t.profiles)) prof.team_instructions = { ...prof.team_instructions, ...o } as typeof prof.team_instructions;
  return t;
};

describe('Spielzüge (Aufbau, Ballführer, Gegenpressing)', () => {
  const N = 14;
  const runs = (o: Record<string, unknown>) => Array.from({ length: N }, (_, i) => play(`sz${i}`, withTi(buildTestTeam(`sz${i % 7}`, 72), o), buildTestTeam(`sy${i % 7}`, 72)));
  const short = runs({ buildUp: 'short' });
  const long = runs({ buildUp: 'long' });
  const sum = (r: typeof short, f: (x: (typeof short)[number]) => number) => r.reduce((a, x) => a + f(x), 0);

  it('Mitspieler bieten sich im Aufbau an: Gegenbewegungen, freie Winkel, Breite und Tiefenläufe kommen vor', () => {
    for (const k of ['checkRuns', 'supportRuns', 'widthRuns', 'depthRuns'] as const) expect(sum(short, (x) => x.d[k]) / N).toBeGreaterThan(1);
  });

  it('Taktik wirkt: Kurzpassspiel = mehr Anbieten, lange Bälle = mehr Tiefenläufe', () => {
    expect(sum(short, (x) => x.d.supportRuns + x.d.checkRuns)).toBeGreaterThan(sum(long, (x) => x.d.supportRuns + x.d.checkRuns) * 1.5);
    expect(sum(long, (x) => x.d.depthRuns)).toBeGreaterThan(sum(short, (x) => x.d.depthRuns));
  });

  it('Ballführer mit dem Rücken zum Tor dreht auf oder lässt klatschen', () => {
    expect(sum(short, (x) => x.d.turns) / N).toBeGreaterThan(1);
    expect(sum(short, (x) => x.d.turnsWon)).toBeLessThanOrEqual(sum(short, (x) => x.d.turns));
    expect(sum([...short, ...long], (x) => x.d.layoffs)).toBeGreaterThan(0);
  });

  it('Gegenpressing: nach Ballverlust wird häufiger binnen 3 s zurückerobert als beim Zurückziehen', () => {
    const cp = runs({ onBallLost: 'counter_press' });
    const rt = runs({ onBallLost: 'retreat' });
    const rate = (r: typeof cp) => sum(r, (x) => x.quick) / sum(r, (x) => x.losses);
    expect(sum(cp, (x) => x.d.counterPresses)).toBeGreaterThan(N * 5);
    expect(rate(cp)).toBeGreaterThan(rate(rt));
  });
});
