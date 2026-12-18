import { describe, expect, it } from 'vitest';
import { CLOCK_SECONDS_PER_TICK, MatchEngine, PLAYBACK_SPEED, TICK_SECONDS, TICKS_PER_HALF, buildTestTeam, type Snapshot } from '@fd/engine';
import { Presenter, RESTART_HOLD_MS, type PresenterMessage } from './presenter.js';

function run(seed: string, onTick?: (p: Presenter, e: MatchEngine, realMs: number) => void) {
  const e = new MatchEngine({ seed, home: buildTestTeam(`h${seed}`, 70, { control: 'human' }), away: buildTestTeam(`a${seed}`, 70), homeAdvantage: 0 });
  const p = new Presenter(e);
  const msgs: Array<PresenterMessage & { at: number }> = [];
  while (p.state !== 'done') {
    for (const m of p.advance(25)) msgs.push({ ...m, at: p.realMs });
    onTick?.(p, e, p.realMs);
  }
  return { e, p, msgs };
}

describe('Torjubel', () => {
  it('Tor → Wiederanstoß ≈ 7–8 s Echtzeit: kein Anhalten im Torflug, gehalten wird nur an der Neuaufstellung', () => {
    // erste Partie mit Tor (p1, p2, …): ob ein bestimmter Seed ein Tor enthält, hängt von der Engine ab, nicht vom Presenter
    const evsOf = (r: ReturnType<typeof run>) => r.msgs.filter((m) => m.t === 'ev').flatMap((m) => (m as { events: Array<{ type: string; tick: number }>; at: number }).events.map((e) => ({ ...e, at: m.at })));
    let r = run('p1'), evs = evsOf(r);
    for (let i = 2; i <= 6 && !evs.some((e) => e.type === 'goal'); i++) { r = run(`p${i}`); evs = evsOf(r); }
    const goals = evs.filter((e) => e.type === 'goal');
    expect(goals.length).toBeGreaterThan(0);
    let checked = 0;
    for (const g of goals) {
      const k = evs.find((e) => e.type === 'kickoff' && e.tick > g.tick);
      if (!k || evs.some((e) => e.type === 'halftime' && e.tick > g.tick && e.tick < k.tick)) continue; // Tor kurz vor Halbzeit/Schluss
      checked++;
      const sec = (k.at - g.at) / 1000;
      expect(sec).toBeGreaterThanOrEqual(7);
      expect(sec).toBeLessThanOrEqual(8);
      // kein Anhalten beim Treffer: Bild im Tor-Tick und danach lückenlos weiter bis zum Wiederanstoß (≤ 2 Ticks je 225 ms)
      const fr = r.msgs.filter((m) => m.t === 'frame' && m.at >= g.at - 200 && m.at <= k.at) as Array<{ s: Snapshot; at: number }>;
      expect(fr.some((f) => f.s.tick === g.tick)).toBe(true);
      const gaps = fr.slice(1).map((f, i) => ({ dt: f.at - fr[i]!.at, f }));
      // genau eine Lücke: die Haltezeit, danach kommt nur noch der Pfiff; davor ruht das Bild in der Anstoß-Aufstellung
      const long = gaps.filter((x) => x.dt > 225);
      expect(long.length).toBe(0);
      const held = fr.at(-1)!;
      expect(held.s.tick).toBe(k.tick);
      expect(Math.hypot(held.s.ball[0] - 52.5, held.s.ball[1] - 34)).toBeLessThan(1); // Ball am Anstoßpunkt
      expect((k.at - held.at) / 1000).toBeCloseTo(RESTART_HOLD_MS / 1000, 1);
    }
    expect(checked).toBeGreaterThan(0);
    expect(r.p.restartHolds).toBe(checked);
  });
});

describe('Wiedergabe (komplette Partie, Bewegung in Echtzeit, schnelle Uhr)', () => {
  const a = run('p1');
  const frames = a.msgs.filter((m) => m.t === 'frame') as Array<{ s: Snapshot; scene: number; at: number }>;

  it('ganze Partie in 5–6 Minuten (327 s + Halbzeit + 2 s je Wiederanstoß nach Tor), ca. 2:45 min je Halbzeit, ohne Sprünge', () => {
    const hold = (n: number) => (n * RESTART_HOLD_MS) / 1000;
    const restarts = a.p.released.filter((e) => e.type === 'kickoff' && e.side);
    expect(restarts.length).toBe(a.p.restartHolds);
    expect(a.p.realMs / 1000 - hold(restarts.length)).toBeGreaterThan(326);
    expect(a.p.realMs / 1000 - hold(restarts.length)).toBeLessThan(334);
    expect(a.p.realMs / 1000).toBeGreaterThan(300);
    expect(a.p.realMs / 1000).toBeLessThan(360);
    expect(a.msgs.some((m) => m.t === 'skip')).toBe(false);
    const half = frames.find((f) => f.s.tick >= TICKS_PER_HALF)!;
    const firstHalf = restarts.filter((e) => e.tick < TICKS_PER_HALF).length;
    expect(half.at / 1000 - hold(firstHalf)).toBeGreaterThan(161.5);
    expect(half.at / 1000 - hold(firstHalf)).toBeLessThan(165.5);
    // lückenlos: aufeinanderfolgende Bilder liegen 2 Ticks auseinander
    for (let i = 1; i < frames.length; i++) expect(frames[i]!.s.tick - frames[i - 1]!.s.tick).toBeLessThanOrEqual(2);
  });

  it('Spieluhr: 90 Minuten, schneller als die Bewegung', () => {
    expect(frames.at(-1)!.s.clock).toBeCloseTo(90 * 60, -1);
    expect(CLOCK_SECONDS_PER_TICK / TICK_SECONDS).toBeGreaterThan(10);
  });

  it('gezeigte Bewegung in natürlichem Tempo (nicht schneller als echt)', () => {
    let maxPlayer = 0, maxBall = 0, maxArrive = 0;
    for (let i = 1; i < frames.length; i++) {
      const prev = frames[i - 1]!, m = frames[i]!;
      if (prev.scene !== m.scene || m.at <= prev.at) continue;
      const realSec = ((m.s.tick - prev.s.tick) * TICK_SECONDS) / PLAYBACK_SPEED;
      const pm = new Map(prev.s.players.map((x) => [x[0], x]));
      for (const [id, x, y] of m.s.players) { const q = pm.get(id); if (q) maxPlayer = Math.max(maxPlayer, Math.hypot(x - q[1], y - q[2]) / realSec); }
      const v = Math.hypot(m.s.ball[0] - prev.s.ball[0], m.s.ball[1] - prev.s.ball[1]) / realSec;
      // Annahmebild (Flug endet): der Ball liegt danach am Fuß des laufenden Empfängers, ein paar Meter hinter dem Zielpunkt –
      // kein echter Ballweg; die 3D-Ansicht gleicht den Übergang aus (ball.ts, Carry ~0,1 s)
      if (prev.s.flight && !m.s.flight) maxArrive = Math.max(maxArrive, v);
      else maxBall = Math.max(maxBall, v);
    }
    expect(maxPlayer).toBeLessThan(10.5);
    expect(maxBall).toBeLessThan(40); // harte Schüsse bis ca. 35–40 m/s sind real
    // gemessen über 30 Partien (alte und neue Engine): höchstens ca. 43,5 m/s im Annahmebild
    expect(maxArrive).toBeLessThan(46);
  });

  it('Ereignisse erscheinen zu ihrer Spielzeit, alle Tore werden freigegeben', () => {
    let shown = 0;
    for (const m of a.msgs) {
      if (m.t === 'frame') shown = Math.max(shown, m.s.tick);
      if (m.t === 'ev') for (const ev of m.events) expect(ev.tick).toBeLessThanOrEqual(shown + 2);
    }
    const released = a.msgs.flatMap((m) => (m.t === 'ev' ? m.events : []));
    expect(released.filter((x) => x.type === 'goal').length).toBe(a.e.score[0] + a.e.score[1]);
  });

  it('Eingriffe wirken sofort (Engine läuft im Gleichschritt mit der Anzeige)', () => {
    let applied = -1;
    const r = run('p4', (p, e, realMs) => {
      if (applied < 0 && realMs > 60_000) {
        expect(e.tick - p.shownTick).toBe(0);
        expect(e.applyCommand('home', { kind: 'profile', name: 'offensive' }).ok).toBe(true);
        applied = e.tick;
      }
    });
    const after = r.msgs.filter((m) => m.t === 'frame' && (m as { s: Snapshot }).s.tick > applied) as Array<{ s: Snapshot }>;
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((m) => m.s.activeProfile[0] === 'offensive')).toBe(true);
  });

  it('gleicher Seed ⇒ identischer Bildstrom für alle Zuschauer', () => {
    const b = run('p1');
    const sig = (msgs: typeof a.msgs) => msgs.filter((m) => m.t === 'frame').map((m) => `${(m as { s: Snapshot }).s.tick}:${(m as { s: Snapshot }).s.ball}`).join('|');
    expect(sig(b.msgs)).toBe(sig(a.msgs));
  });
});
