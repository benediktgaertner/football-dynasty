/**
 * Prüfstand (nur Dev-Server): echte Engine lokal im Browser mit dem Presenter des Match-Servers – derselbe
 * Bildstrom wie live (alle 2 Ticks ein Snapshot, Tor-Bild, Halbzeitpause, Szenenwechsel bei Schnitten,
 * Echtzeit × Tempo). Für Sichtprüfung, Messungen und Aufnahmen der 3D-Ansicht ohne laufenden Server.
 *
 * Mit `clock` läuft alles auf einer eigenen Uhr (Aufnahme Bild für Bild): Die Aufnahme setzt die Uhr weiter und
 * ruft `pump()` auf; ohne `clock` pumpt ein Intervall in Echtzeit.
 */
import { MatchEngine, buildTestTeam, type MatchEvent, type TeamInput } from '@fd/engine';
import { Presenter } from '../../match-server/src/presenter';
import type { RosterTeam } from '../src/lib/matchClient';
import type { Frame, FrameSource } from '../src/match3d/timeline';

function roster(t: TeamInput, color: string, alt: string, short: string): RosterTeam {
  return {
    clubId: t.clubId, name: t.name, shortName: short, color, colorAlt: alt, kit: null, control: 'ai',
    players: t.squad.map((p) => ({ id: p.id, shirt: p.shirt, name: p.name, position: p.main_position, overall: 75 })),
  };
}

export interface LocalMatch {
  source: FrameSource & { tempo: number; paused: boolean };
  teams: { home: RosterTeam; away: RosterTeam };
  engine: MatchEngine;
  presenter: Presenter;
  /** vom Presenter freigegebene Ereignisse (wie beim Client) */
  events: MatchEvent[];
  status: 'running' | 'halftime' | 'finished';
  stop(): void;
  /** Presenter bis zur aktuellen Uhrzeit fortschreiben */
  pump(): void;
  advanceTo(tick: number): void;
}

export function localMatch(seed: string, opts: { start?: number; tempo?: number; ovr?: [number, number]; clock?: () => number } = {}): LocalMatch {
  const now = opts.clock ?? (() => performance.now());
  const home = buildTestTeam(`h-${seed}`, opts.ovr?.[0] ?? 80);
  const away = buildTestTeam(`a-${seed}`, opts.ovr?.[1] ?? 80);
  const e = new MatchEngine({ seed, home, away, homeAdvantage: 0.01 });
  while (e.tick < (opts.start ?? 0) && !e.isFinished) { e.step(); e.takeCut(); }
  const p = new Presenter(e);
  const history: Frame[] = [];
  const source = { history, tempo: opts.tempo ?? 1, paused: false };
  const lm: LocalMatch = {
    source, engine: e, presenter: p, events: [...p.released], status: 'running',
    teams: { home: roster(home, '#c8102e', '#ffffff', 'HEI'), away: roster(away, '#1f4fa0', '#f2f2f2', 'GÄS') },
    stop: () => clearInterval(timer),
    pump,
    advanceTo(tick: number) {
      while (e.tick < tick && !e.isFinished) { for (const m of p.advance(25)) take(m, now()); }
    },
  };
  history.push({ at: now(), s: p.lastFrame as unknown as Frame['s'], scene: p.scene });
  function take(m: ReturnType<Presenter['advance']>[number], at: number) {
    if (m.t === 'frame') {
      history.push({ at, s: m.s as unknown as Frame['s'], scene: m.scene });
      if (history.length > 400) history.splice(0, history.length - 400);
    } else if (m.t === 'ev') lm.events.push(...m.events);
    else if (m.t === 'status') lm.status = m.status;
    else if (m.t === 'done') lm.status = 'finished';
  }
  let last = now();
  function pump() {
    const t = now();
    let dt = source.paused ? 0 : (t - last) * source.tempo;
    last = t;
    // in kleinen Schritten, damit die Ankunftszeiten der Bilder wie live verteilt sind
    while (dt > 0) {
      const step = Math.min(25, dt);
      dt -= step;
      for (const m of p.advance(step)) take(m, t - dt / source.tempo);
    }
  }
  const timer = opts.clock ? 0 : setInterval(pump, 25);
  return lm;
}
