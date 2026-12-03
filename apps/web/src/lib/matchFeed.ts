/**
 * Ereignisse und Stadionton im Takt der gezeigten Darstellung (2D oder 3D): jedes Ereignis genau einmal,
 * sobald die Anzeige seinen Tick erreicht; dazu Schuss-/Passgeräusche, Ball im Aus und die sichtbare
 * Spielsituation (Ballbesitz, Tornähe, Tempo nach vorn) für die Fanstimmung.
 */
import type { MatchSound } from './fanAudio';
import type { MatchEvent, RosterTeam } from './matchClient';

const L = 105;
const W = 68;

export interface FeedState {
  tick: number;
  minute: number;
  score: [number, number];
  ball: [number, number, number];
  ballKind?: string | null;
  carrier: string | null;
  players: Map<string, [number, number]>;
}

export function createMatchFeed(teams: { home: RosterTeam; away: RosterTeam }) {
  const side = new Map<string, 'home' | 'away'>();
  for (const p of teams.home.players) side.set(p.id, 'home');
  for (const p of teams.away.players) side.set(p.id, 'away');
  const homeGkId = teams.home.players.find((p) => p.position === 'GK')?.id ?? null;
  const evState = { idx: -1, lastKind: null as string | null, out: false, lastT: performance.now(), lastBx: null as number | null, vx: 0 };

  return (st: FeedState, evs: MatchEvent[], sound: MatchSound | null, onEvent?: (e: MatchEvent) => void) => {
    const nowMs = performance.now();
    const dt = Math.min(0.25, (nowMs - evState.lastT) / 1000); evState.lastT = nowMs;
    if (evState.idx > evs.length) evState.idx = -1; // Ereignisprotokoll wurde zurückgesetzt (Server-Neustart)
    if (evState.idx < 0) { const i = evs.findIndex((e) => e.tick > st.tick); evState.idx = i < 0 ? evs.length : i; }
    const [bx0, by0, bz0] = st.ball;
    while (evState.idx < evs.length && evs[evState.idx]!.tick <= st.tick) {
      const e = evs[evState.idx++]!;
      if (st.minute - e.minute > 1) continue; // übersprungene Passage: nicht nachholen
      onEvent?.(e);
      const sideNet = (bx0 < 1.6 || bx0 > L - 1.6) && Math.abs(by0 - W / 2) > 3.7 && Math.abs(by0 - W / 2) < 6.5 && bz0 < 2.5;
      sound?.event(e as { tick: number; type: string; side: 'home' | 'away' | null; xg?: number }, { homeScore: st.score[0], awayScore: st.score[1], minute: st.minute, ballOutsideNet: sideNet });
    }
    if (!sound) return;
    const k = st.ballKind ?? null;
    if (k && k !== evState.lastKind && k !== 'set_piece') sound.kick(k === 'shot' ? 'shot' : 'pass');
    evState.lastKind = k;
    const out = bx0 < -0.4 || bx0 > L + 0.4 || by0 < -0.4 || by0 > W + 0.4;
    if (out && !evState.out) sound.outOfPlay();
    evState.out = out;
    // Sichtbare Spielsituation für die Zuschauer: Ballbesitz, Abstand zum Tor, Strafraum, Tempo nach vorn
    const car = st.carrier ? side.get(st.carrier) ?? null : null;
    const gk = homeGkId ? st.players.get(homeGkId) : undefined;
    const homeAttacksRight = !(gk && gk[0] > L / 2);
    const dirRight = car === 'home' ? homeAttacksRight : !homeAttacksRight;
    const toGoal = car ? (dirRight ? L - bx0 : bx0) : 52;
    const vx = evState.lastBx === null ? 0 : (bx0 - evState.lastBx) / Math.max(0.016, dt);
    evState.lastBx = bx0;
    evState.vx = evState.vx * 0.8 + vx * 0.2;
    sound.frame(dt, {
      possession: car, toGoal, inBox: !!car && toGoal < 16.5 && Math.abs(by0 - W / 2) < 20.16,
      forward: car ? (dirRight ? evState.vx : -evState.vx) : 0,
      minute: st.minute, homeScore: st.score[0], awayScore: st.score[1],
    });
  };
}
