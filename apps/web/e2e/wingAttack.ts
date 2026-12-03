/**
 * Prüfszenario „Flügelangriff“ (nur Dev-Server): reproduzierbarer Spielzug im Bildformat des Match-Servers
 * (Snapshot alle 2 Ticks mit Flug- und Kontaktdaten) – läuft durch exakt denselben Darstellungsweg wie ein
 * echtes Spiel (MatchView3D: Zeitleiste, Regie, Ballmodell).
 *
 * Ablauf (Heim greift nach rechts an, Ticks à 0,1 s):
 *   0  ZM (8) treibt den Ball durchs Mittelfeld
 *  14  Steilpass in den Lauf des Rechtsaußen (7)
 *  31  Rechtsaußen nimmt den Ball im Sprint mit (kein Stoppen)
 *  31–54  Dribbling an der Seitenlinie; der Linksverteidiger (a2) läuft den Passweg zum kurzen Pfosten zu,
 *         der Mittelstürmer (9) zieht zum kurzen Pfosten, der Zehner (10) bietet sich im Rückraum an
 *  54  flacher Rückpass in den Rückraum
 *  63  Direktschuss des Zehners
 *  70  Torwart taucht ab und lenkt den Ball zur Seite ab ⇒ freier zweiter Ball
 *  84  Kampf um den zweiten Ball: Innenverteidiger (a3) vor dem Mittelstürmer, Befreiungsschlag
 * 106  Mittelfeldspieler der Gäste nimmt den hohen Ball an
 */
import type { FlightInfo, RosterTeam, Snapshot, TouchKind } from '../src/lib/matchClient';
import type { Frame, FrameSource } from '../src/match3d/timeline';

type Key = [tick: number, x: number, y: number];
const END = 120;
/** Nachlauf über das Szenario hinaus (die Darstellung läuft einige Ticks hinter dem neuesten Bild) */
const TAIL = 14;

const P = (prefix: string, shirt: number, name: string, position: string) => ({ id: `${prefix}${shirt}`, shirt, name, position, overall: 78 });
export const WING_TEAMS: { home: RosterTeam; away: RosterTeam } = {
  home: {
    clubId: 'wing-home', name: 'Rot-Weiß Probe', shortName: 'RWP', color: '#c8102e', colorAlt: '#ffffff', kit: null, control: 'human',
    players: [P('h', 1, 'Hartmann', 'GK'), P('h', 2, 'Brandt', 'RB'), P('h', 4, 'Keller', 'CB'), P('h', 5, 'Vogt', 'CB'), P('h', 3, 'Lorenz', 'LB'),
      P('h', 6, 'Busch', 'CDM'), P('h', 8, 'Wagner', 'CM'), P('h', 10, 'Albers', 'CAM'), P('h', 7, 'Yilmaz', 'RW'), P('h', 11, 'Petersen', 'LW'), P('h', 9, 'Krüger', 'ST')],
  },
  away: {
    clubId: 'wing-away', name: 'Blau-Gelb Test', shortName: 'BGT', color: '#1f4fa0', colorAlt: '#f2f2f2', kit: null, control: 'ai',
    players: [P('a', 1, 'Novak', 'GK'), P('a', 3, 'Weber', 'LB'), P('a', 4, 'Schulz', 'CB'), P('a', 5, 'Roth', 'CB'), P('a', 2, 'Frank', 'RB'),
      P('a', 6, 'Haas', 'CM'), P('a', 11, 'Simon', 'LM'), P('a', 7, 'Graf', 'RM'), P('a', 8, 'Kraus', 'CM'), P('a', 9, 'Berger', 'ST'), P('a', 10, 'Jung', 'ST')],
  },
};

/** Laufwege der beteiligten Spieler (Platzmeter); alle anderen halten die Formation und verschieben mit dem Ball */
const PATHS: Record<string, Key[]> = {
  h8: [[0, 51, 43], [14, 55.6, 45.6], [30, 60, 44.5], [60, 69, 42], [END, 75, 40]],
  h10: [[0, 70, 34], [31, 80, 38], [56, 87.6, 42.3], [63, 89.4, 43.2], [72, 91.5, 42.6], [95, 93, 40], [END, 88, 37]],
  h7: [[0, 64, 63.5], [14, 69, 63], [31, 79, 60.5], [45, 86.6, 58.5], [54, 90.2, 57.4], [64, 92, 56], [90, 94.5, 52], [END, 90, 50]],
  h9: [[0, 84, 40], [31, 88.5, 41.5], [54, 96, 39.6], [63, 97.6, 39.2], [70, 98.3, 38.6], [85, 96.9, 29.7], [100, 95, 27], [END, 92, 30]],
  h11: [[0, 72, 14], [40, 80, 18], [63, 86, 22], [90, 88, 24], [END, 84, 22]],
  a1: [[0, 101.5, 36], [31, 102.6, 38.6], [54, 103.2, 39.4], [63, 103.0, 37.8], [70, 103.0, 36.4], [80, 103, 35.6], [100, 102, 34.5], [END, 100.5, 34]],
  a3: [[0, 88, 56], [31, 91, 53.2], [45, 92.3, 54.2], [54, 92.8, 54.6], [63, 92.6, 53], [90, 93, 49], [END, 90, 50]],
  a4: [[0, 94, 42], [31, 96, 41], [54, 98.2, 40.6], [63, 98.6, 40.0], [70, 98.8, 39.0], [84, 97.3, 28.5], [92, 95.6, 26.5], [END, 92, 28]],
  a5: [[0, 95, 30], [54, 97, 32], [63, 97.2, 33.2], [84, 95.5, 31], [END, 93, 30]],
  a2: [[0, 90, 16], [63, 94, 22], [END, 90, 20]],
  a6: [[0, 74, 36], [31, 80, 40], [56, 85, 40.6], [63, 86.4, 41], [90, 88, 40], [END, 84, 38]],
  a11: [[0, 66, 58], [31, 76, 58], [54, 84, 56], [90, 87, 54], [END, 84, 52]],
  a7: [[0, 70, 18], [84, 72, 14], [106, 70.6, 12.6], [END, 68.5, 12.4]],
  a8: [[0, 76, 28], [63, 84, 32], [END, 80, 30]],
};

/** Formation der Unbeteiligten (Grundposition, verschiebt mit dem Ball) */
const BASE: Record<string, [number, number]> = {
  h1: [14, 34], h2: [48, 58], h4: [42, 41], h5: [42, 26], h3: [48, 12], h6: [56, 32],
  a9: [62, 38], a10: [64, 27],
};

interface FlightDef extends FlightInfo { touch: TouchKind | null }
const FLIGHTS: FlightDef[] = [
  { id: 1, t0: 14, t1: 31, from: [56.1, 45.9], to: [79.4, 60.4], h: 0.3, kind: 'through', by: 'h8', target: 'h7', result: 'ok', part: 'foot', touch: 'pass' },
  { id: 2, t0: 54, t1: 63, from: [90.5, 57.1], to: [89.6, 43.4], h: 0.1, kind: 'ground', by: 'h7', target: 'h10', result: 'ok', part: 'foot', touch: 'pass' },
  { id: 3, t0: 63, t1: 70, from: [89.8, 43.2], to: [103.3, 33.9], h: 0.6, kind: 'shot', by: 'h10', target: 'a1', result: 'parry', part: 'foot', touch: 'shot' },
  // Parade zur Seite: der Ball springt von den Händen ins Feld (kein Toraus) – freier zweiter Ball
  { id: 4, t0: 70, t1: 80, from: [103.3, 33.9], to: [97.4, 28.3], h: 0.9, kind: 'ground', by: 'a1', target: null, part: 'hand', touch: null },
  { id: 5, t0: 84, t1: 106, from: [97.2, 28.1], to: [70.6, 12.6], h: 9, kind: 'lofted', by: 'a4', target: 'a7', result: 'ok', part: 'foot', touch: 'pass' },
];
const TOUCHES: Array<[number, string, TouchKind]> = [
  [14, 'h8', 'pass'], [31, 'h7', 'control'], [54, 'h7', 'pass'], [63, 'h10', 'shot'], [70, 'a1', 'parry'], [84, 'a4', 'pass'], [106, 'a7', 'control'],
];
/** Ballführender je Abschnitt (null = Ball im Flug/frei) */
const CARRIER: Array<[from: number, id: string | null, side: 'home' | 'away' | null]> = [
  [0, 'h8', 'home'], [14, null, 'home'], [31, 'h7', 'home'], [54, null, 'home'], [70, null, null], [84, null, 'away'], [106, 'a7', 'away'],
];

/** Hermite-Interpolation durch die Wegpunkte (stetige Geschwindigkeit – keine Ruckler in der Laufanimation) */
function along(keys: Key[], t: number): [number, number] {
  if (t <= keys[0]![0]) return [keys[0]![1], keys[0]![2]];
  const last = keys[keys.length - 1]!;
  if (t >= last[0]) return [last[1], last[2]];
  let i = 0;
  while (keys[i + 1]![0] < t) i++;
  const a = keys[i]!, b = keys[i + 1]!;
  const tan = (j: number): [number, number] => {
    const p = keys[Math.max(0, j - 1)]!, n = keys[Math.min(keys.length - 1, j + 1)]!;
    const dt = n[0] - p[0] || 1;
    return [(n[1] - p[1]) / dt, (n[2] - p[2]) / dt];
  };
  const ta = tan(i), tb = tan(i + 1);
  const h = b[0] - a[0], u = (t - a[0]) / h;
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
  return [h00 * a[1] + h10 * h * ta[0] + h01 * b[1] + h11 * h * tb[0], h00 * a[2] + h10 * h * ta[1] + h01 * b[2] + h11 * h * tb[1]];
}

function carrierAt(t: number) {
  let c = CARRIER[0]!;
  for (const x of CARRIER) if (x[0] <= t) c = x;
  return c;
}

function ballAt(t: number): [number, number, number] {
  const f = FLIGHTS.find((x) => x.t0 <= t && t < x.t1);
  if (f) {
    const k = (t - f.t0) / (f.t1 - f.t0);
    return [f.from[0] + (f.to[0] - f.from[0]) * k, f.from[1] + (f.to[1] - f.from[1]) * k, 0.11 + f.h * 4 * k * (1 - k)];
  }
  const [, id] = carrierAt(t);
  if (id) {
    // am Fuß: knapp vor dem Spieler in Laufrichtung
    const p = along(PATHS[id] ?? [[0, ...(BASE[id] ?? [52.5, 34])]], t), q = along(PATHS[id] ?? [[0, ...(BASE[id] ?? [52.5, 34])]], t + 1);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [p[0] + ((q[0] - p[0]) / d) * 0.55, p[1] + ((q[1] - p[1]) / d) * 0.55, 0.11];
  }
  // frei rollender Ball nach der Parade (läuft aus)
  const prev = [...FLIGHTS].reverse().find((x) => x.t1 <= t)!;
  const k = Math.min(1, (t - prev.t1) / 6);
  const dx = prev.to[0] - prev.from[0], dy = prev.to[1] - prev.from[1], len = Math.hypot(dx, dy) || 1;
  const roll = 0.5 * (1 - (1 - k) ** 2);
  return [prev.to[0] + (dx / len) * roll, prev.to[1] + (dy / len) * roll, 0.11];
}

function playerAt(id: string, t: number, ball: [number, number, number]): [number, number] {
  const path = PATHS[id];
  if (path) return along(path, t);
  const b = BASE[id]!;
  // Mitverschieben: ein Viertel der Ballbewegung längs, ein Zehntel quer
  return [b[0] + (ball[0] - 70) * 0.25, b[1] + (ball[1] - 40) * 0.1];
}

/** Bilder des Szenarios (alle 2 Ticks, wie der Match-Server), Ticks um offset verschoben */
export function wingAttackFrames(offset = 0): Array<Frame['s']> {
  const out: Snapshot[] = [];
  const ids = [...WING_TEAMS.home.players, ...WING_TEAMS.away.players].map((p) => p.id);
  for (let t = 0; t <= END + TAIL; t += 2) {
    const tt = Math.min(t, END);
    const ball = ballAt(tt);
    const [, carrier, side] = carrierAt(tt);
    const fl = FLIGHTS.find((f) => f.t0 <= tt && tt < f.t1) ?? null;
    out.push({
      tick: t + offset, minute: 67, phase: 'second', score: [1, 1], ball, possession: side, carrier,
      players: ids.map((id) => { const p = playerAt(id, tt, ball); return [id, p[0], p[1]] as [string, number, number]; }),
      red: [0, 0], activeProfile: ['neutral', 'neutral'], setPiece: null,
      ballKind: fl ? fl.kind : null,
      flight: fl ? { id: fl.id + offset, t0: fl.t0 + offset, t1: fl.t1 + offset, from: fl.from, to: fl.to, h: fl.h, kind: fl.kind, by: fl.by, target: fl.target, result: fl.result, part: fl.part } : null,
      touches: TOUCHES.filter(([k]) => k <= tt && k > t - 6).map(([k, id, kind]) => [k + offset, id, kind] as [number, string, TouchKind]),
    });
  }
  return out;
}

export interface WingSource extends FrameSource { tempo: number; loop: boolean; paused: boolean; showAll(): void; restart(): void; stop(): void; offset: number }

/**
 * Wiedergabe wie ein Server-Bildstrom: Echtzeit × tempo (0,25 = Zeitlupe), auf Wunsch in Schleife.
 * Jeder Durchlauf bekommt neue Ticks/Flug-IDs (die Regie plant jeden Durchlauf frisch).
 */
export function wingAttackSource(opts: { tempo?: number; loop?: boolean } = {}): WingSource {
  const history: Frame[] = [];
  let frames = wingAttackFrames(0);
  let idx = 0, acc = 0, last = performance.now(), run = 0, scene = 0, endAt = 0;
  const src: WingSource = {
    history, tempo: opts.tempo ?? 1, loop: opts.loop ?? true, paused: false, offset: 0,
    showAll() { while (idx < frames.length) history.push({ at: performance.now(), s: frames[idx++]!, scene }); },
    restart() {
      run++; scene++;
      src.offset = run * 1000;
      frames = wingAttackFrames(src.offset);
      history.length = 0; idx = 0; acc = 0; endAt = 0;
    },
    stop() { clearInterval(timer); },
  };
  const timer = setInterval(() => {
    const now = performance.now();
    acc += src.paused ? 0 : (now - last) * src.tempo; last = now;
    const tick = acc / 100;
    while (idx < frames.length && frames[idx]!.tick - src.offset <= tick) history.push({ at: now, s: frames[idx++]!, scene });
    if (idx >= frames.length && src.loop) {
      if (!endAt) endAt = now;
      else if (now - endAt > 1500) src.restart();
    }
  }, 16);
  return src;
}
