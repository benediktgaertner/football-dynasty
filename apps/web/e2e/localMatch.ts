/**
 * Prüfstand (nur Dev-Server): echte Engine lokal im Browser, Bildstrom wie vom Match-Server
 * (alle 2 Ticks ein Snapshot, Echtzeit × Tempo, Szenenwechsel bei Schnitten). Für Sichtprüfung und
 * Messungen der 3D-Ansicht ohne laufenden Server.
 */
import { MatchEngine, buildTestTeam, type TeamInput } from '@fd/engine';
import type { RosterTeam } from '../src/lib/matchClient';
import type { Frame, FrameSource } from '../src/match3d/timeline';

function roster(t: TeamInput, color: string, alt: string, short: string): RosterTeam {
  return {
    clubId: t.clubId, name: t.name, shortName: short, color, colorAlt: alt, kit: null, control: 'ai',
    players: t.squad.map((p) => ({ id: p.id, shirt: p.shirt, name: p.name, position: p.main_position, overall: 75 })),
  };
}

export interface LocalMatch { source: FrameSource & { tempo: number; paused: boolean }; teams: { home: RosterTeam; away: RosterTeam }; engine: MatchEngine; stop(): void; advanceTo(tick: number): void }

export function localMatch(seed: string, opts: { start?: number; tempo?: number; ovr?: [number, number] } = {}): LocalMatch {
  const home = buildTestTeam(`h-${seed}`, opts.ovr?.[0] ?? 80);
  const away = buildTestTeam(`a-${seed}`, opts.ovr?.[1] ?? 80);
  const e = new MatchEngine({ seed, home, away, homeAdvantage: 0.01 });
  let scene = 0;
  while (e.tick < (opts.start ?? 0) && !e.isFinished) { e.step(); if (e.takeCut()) scene++; }
  const history: Frame[] = [];
  const source = { history, tempo: opts.tempo ?? 1, paused: false };
  history.push({ at: performance.now(), s: e.snapshot() as unknown as Frame['s'], scene });
  let acc = 0, last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    acc += source.paused ? 0 : (now - last) * source.tempo; last = now;
    while (acc >= 100 && !e.isFinished) {
      acc -= 100;
      e.step();
      if (e.takeCut()) scene++;
      if (e.tick % 2 === 0) {
        history.push({ at: performance.now(), s: e.snapshot() as unknown as Frame['s'], scene });
        if (history.length > 160) history.splice(0, history.length - 160);
      }
    }
  }, 25);
  return {
    source, engine: e,
    teams: { home: roster(home, '#c8102e', '#ffffff', 'HEI'), away: roster(away, '#1f4fa0', '#f2f2f2', 'GÄS') },
    stop: () => clearInterval(timer),
    advanceTo(tick: number) {
      while (e.tick < tick && !e.isFinished) {
        e.step();
        if (e.takeCut()) scene++;
        if (e.tick % 2 === 0) history.push({ at: performance.now(), s: e.snapshot() as unknown as Frame['s'], scene });
      }
      if (history.length > 400) history.splice(0, history.length - 400);
    },
  };
}
