import { describe, expect, it } from 'vitest';
import { Staging } from './staging';
import { Timeline, type Frame } from './timeline';
import type { MatchEvent, Snapshot } from '../lib/matchClient';

/**
 * Inszenierung (Foul, Torjubel): Übergänge zwischen inszenierter Bahn und Serverposition ohne Sprung und in
 * natürlichem Tempo – auch wenn der Server den Spieler inzwischen weit versetzt hat (Freistoß, Ecke) oder eine
 * neue Inszenierung eine noch laufende ersetzt.
 */
type P = [string, number, number];
const FOUL = 100, SNAP = 102, SPOT: [number, number] = [50, 30], BOX: [number, number] = [72, 34];

/** Opfer „v“ läuft mit 5 m/s, wird im Foul-Tick gefoult; ab SNAP stellt der Server es in den Strafraum (Schnitt) */
function frames(until: number): Frame[] {
  const out: Frame[] = [];
  for (let tick = 0; tick <= until; tick += 2) {
    const v: P = tick < SNAP ? ['v', SPOT[0] - (FOUL - tick) * 0.5, SPOT[1]] : ['v', BOX[0], BOX[1]];
    const players: P[] = [v, ['o', tick < SNAP ? 49 : 60, 29], ['t', tick < SNAP ? 40 : 49, 30], ['g', 104, 34]];
    const setPiece = tick >= SNAP && tick < FOUL + 25 ? { kind: 'free_kick' as const, side: 'home' as const, wall: [], taker: 't' } : null;
    const s = { tick, minute: 0, clock: 0, score: [0, 0], ball: [tick < SNAP ? v[1] : 49, 30, 0], players, possession: 'home', carrier: null, setPiece } as unknown as Snapshot;
    out.push({ at: tick * 100, s, scene: tick < SNAP ? 0 : 1 });
  }
  return out;
}
const ev = (tick: number, type: string, playerId?: string, otherId?: string): MatchEvent =>
  ({ tick, minute: 0, type, side: null, playerId, otherId, text: '' });

/** gezeigte Bahn von `id` (wie MatchView3D: inszeniert, sonst Server) – größter Schritt in m je Tick */
function run(events: MatchEvent[], id: string, from: number, to: number) {
  const tl = new Timeline({ history: frames(to + 20) });
  tl.sync();
  const st = new Staging(tl, (x) => (x === 'o' || x === 'g' ? 'away' : 'home'), (x) => x === 'g');
  const ids = ['v', 'o', 't', 'g'];
  const dt = 0.25;
  let prev: [number, number] | null = null, maxStep = 0, atMax = 0;
  const shownAt = new Map<number, [number, number]>();
  for (let T = from; T <= to; T += dt) {
    st.ingest(events, T, T + 8, ids, () => {});
    const server = tl.playerPos(id, T, [0, 0])!;
    const out: [number, number] = [0, 0];
    const shown: [number, number] = st.pos(id, T, server, out) ? out : [server[0], server[1]];
    if (prev) { const s = Math.hypot(shown[0] - prev[0], shown[1] - prev[1]) / dt; if (s > maxStep) { maxStep = s; atMax = T; } }
    prev = shown;
    shownAt.set(T, shown);
  }
  return { maxStep, atMax, shownAt };
}

describe('Inszenierung: Übergänge ohne Sprung', () => {
  const foul = [ev(FOUL, 'foul', 'o', 'v'), ev(FOUL, 'yellow', 'o')];

  it('Foul, Freistoß führt ein anderer aus: Opfer liegt am Tatort, läuft danach in natürlichem Tempo zur Serverposition (22 m)', () => {
    const r = run(foul, 'v', 80, 260);
    // vorher 5 m/s Lauf; Rückweg ≤ 4 m/s im Mittel (Spitze ≈ 6 m/s) statt Gleiten mit ≈ 40 m/s
    expect(r.maxStep).toBeLessThan(0.7);
    const lying = r.shownAt.get(120)!;
    expect(Math.hypot(lying[0] - SPOT[0], lying[1] - SPOT[1])).toBeLessThan(2);
    const done = r.shownAt.get(250)!;
    expect(Math.hypot(done[0] - BOX[0], done[1] - BOX[1])).toBeLessThan(0.01);
  });

  // Wiederanstoß (220) ist ein Schnitt der Regie – gemessen wird bis davor
  it('Tor des Opfers während des Rückwegs: Jubelbahn übernimmt ohne Sprung, Versatz klingt in natürlichem Tempo ab', () => {
    const r = run([...foul, ev(150, 'goal', 'v'), ev(220, 'kickoff')], 'v', 80, 219);
    // ohne Übernahme: Sprung um ≈ 14 m im Tor-Tick; Jubellauf (≈ 8 m/s Spitze) + Versatz (≤ 6 m/s Spitze), höchstens Sprinttempo
    expect(r.maxStep).toBeLessThan(1.2);
  });

  it('Tor eines Mitspielers während des Rückwegs: Opfer wird als jubelnder Mitspieler weich übernommen', () => {
    const r = run([...foul, ev(150, 'goal', 't'), ev(220, 'kickoff')], 'v', 80, 219);
    expect(r.maxStep).toBeLessThan(1.2);
  });
});
