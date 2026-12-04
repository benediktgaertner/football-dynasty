/**
 * Spielbild der Live-Partie: startet in der 3D-TV-Ansicht, „Simulation“ schaltet lokal auf die 2D-Draufsicht
 * (und zurück). Beide zeigen denselben Bildstrom des Match-Servers – Spielstand, Ballbesitz, Ticker und offene
 * Entscheidungen bleiben beim Umschalten erhalten. Dazu die Tempo-Steuerung (1×/2×/4×) der Server-Uhr.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MatchSound } from '../../lib/fanAudio';
import type { MatchClient, MatchEvent, MatchState, RosterTeam, Side } from '../../lib/matchClient';
import { MatchView3D, WALKOUT_PAN_MS, type View3DShown } from '../../match3d/MatchView3D';
import { MatchPitch, pitchAspect } from './MatchPitch';

/** Stand des gezeigten 3D-Bildes für Anzeigetafel und Ticker (null = 2D: Serverstand) */
export interface ShownState extends View3DShown { events: number }

export function MatchStage({ client, state, teams, homeColor, awayColor, sound, mySide, onEvent3d, on3dChange, onShown }: {
  client: MatchClient; state: MatchState; teams: { home: RosterTeam; away: RosterTeam }; homeColor: string; awayColor: string;
  sound: MatchSound | null; mySide: Side | null;
  /** Ereignis erreicht das 3D-Bild (Einblendungen im Takt der verzögerten Darstellung) */
  onEvent3d?: (e: MatchEvent) => void;
  on3dChange?: (on: boolean) => void;
  /** Spielstand, Minute und Ereignisse des gezeigten 3D-Bildes (nur bei Änderung; null in 2D) */
  onShown?: (s: ShownState | null) => void;
}) {
  const [view3d, setView3d] = useState(true);
  const [failed3d, setFailed3d] = useState(false);
  const walkoutRunning = state.status === 'waiting' && !!state.walkoutEndsAt;
  // Einlauf/Hymne zeigt die 2D-Choreografie; in den letzten Sekunden schwenkt die 3D-Kamera (Schrägtotale →
  // Heimtribüne → Fernsehkamera) bis zum Anpfiff. Überspringen beendet den Einlauf sofort (ohne Schwenk).
  const endsAt = state.walkoutEndsAt;
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    if (!walkoutRunning || !endsAt) { setPanning(false); return; }
    const ms = endsAt - Date.now() - WALKOUT_PAN_MS;
    if (ms <= 0) { setPanning(true); return; }
    setPanning(false);
    const t = setTimeout(() => setPanning(true), ms);
    return () => clearTimeout(t);
  }, [walkoutRunning, endsAt]);
  const want3d = view3d && !failed3d;
  const show3d = want3d && (!walkoutRunning || panning);
  // 3D schon während des Einlaufs laden (unsichtbar, zeichnet nichts), damit der Schwenk sofort beginnt
  const preload3d = want3d && walkoutRunning && !panning;
  const walkout3d = useMemo(() => (walkoutRunning && endsAt ? { startedAt: state.walkoutStartedAt, endsAt } : null), [walkoutRunning, endsAt, state.walkoutStartedAt]);
  useEffect(() => { on3dChange?.(show3d); }, [show3d, on3dChange]);
  const onFail3d = useCallback(() => setFailed3d(true), []);
  const events = useCallback(() => client.state.events as MatchEvent[], [client]);
  // Anzeigetafel und Ticker im Takt des 3D-Bildes: Tor und Spielstand erst, wenn der Ball im Bild hinter der Linie ist
  const lastShown = useRef<ShownState | null>(null);
  const onFrame3d = useCallback((_t: number, s?: View3DShown) => {
    if (!s || !onShown) return;
    const evs = client.state.events as MatchEvent[];
    let n = lastShown.current && lastShown.current.events <= evs.length ? lastShown.current.events : 0;
    while (n < evs.length && evs[n]!.tick <= s.tick) n++;
    while (n > 0 && evs[n - 1]!.tick > s.tick) n--;
    const l = lastShown.current;
    if (l && l.score[0] === s.score[0] && l.score[1] === s.score[1] && l.minute === s.minute && l.phase === s.phase && l.events === n) return;
    lastShown.current = { tick: s.tick, minute: s.minute, phase: s.phase, score: [s.score[0], s.score[1]], events: n };
    onShown(lastShown.current);
  }, [client, onShown]);
  useEffect(() => { if (!show3d) { lastShown.current = null; onShown?.(null); } }, [show3d, onShown]);
  // gleiche Teams/Stadion nach Wiederverbindung: 3D-Szene nicht neu aufbauen
  const teamsKey = `${teams.home.clubId}|${teams.away.clubId}|${teams.home.players.map((p) => p.id).join(',')}|${teams.away.players.map((p) => p.id).join(',')}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const teams3d = useMemo(() => teams, [teamsKey]);
  const st = state.stadium;
  const stadiumKey = st ? JSON.stringify([st.design, st.weather, st.attendance, st.capacity]) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stadium3d = useMemo(() => state.stadium, [stadiumKey]);
  const status = state.status;
  return (
    <>
      {(show3d || preload3d) && (
        <div className="mx-auto w-full" data-testid="match-3d-box" style={{ aspectRatio: '16 / 9', maxHeight: 'calc(100vh - 220px)', maxWidth: 'calc((100vh - 220px) * 16 / 9)', display: show3d ? undefined : 'none' }}>
          <MatchView3D source={client} teams={teams3d} homeColor={homeColor} awayColor={awayColor} stadium={stadium3d}
            events={events} sound={sound} onEvent={onEvent3d} onError={onFail3d} walkout={walkout3d} idle={!show3d} onFrame={onFrame3d} />
        </div>
      )}
      {!show3d && (
        <div className="mx-auto w-full" style={{ aspectRatio: pitchAspect(state.stadium), maxHeight: 'calc(100vh - 220px)', maxWidth: `calc((100vh - 220px) * ${pitchAspect(state.stadium)})` }}>
          <MatchPitch client={client} teams={teams} homeColor={homeColor} awayColor={awayColor} stadium={state.stadium} walkoutEndsAt={state.walkoutEndsAt} walkoutStartedAt={state.walkoutStartedAt} sound={sound} />
        </div>
      )}
      {!walkoutRunning && status !== 'finished' && (
        <ViewControls view3d={show3d} can3d={!failed3d} onToggle={() => setView3d((v) => !v)} tempo={state.tempo} mySide={mySide}
          live={status === 'running' || status === 'halftime'} onTempo={(v) => client.setTempo(v)} />
      )}
    </>
  );
}

/** Ansicht (3D ⇄ Simulation) und Wiedergabetempo. Gegen die KI sofort, zwischen zwei Managern nur gemeinsam schneller. */
function ViewControls({ view3d, can3d, onToggle, tempo, mySide, live, onTempo }: {
  view3d: boolean; can3d: boolean; onToggle: () => void; tempo: MatchState['tempo']; mySide: Side | null; live: boolean; onTempo: (v: 1 | 2 | 4) => void;
}) {
  const other: Side | null = mySide === 'home' ? 'away' : mySide === 'away' ? 'home' : null;
  const shared = tempo.needed.length > 1;
  const mine = mySide ? tempo.votes[mySide] : undefined;
  const theirs = other ? tempo.votes[other] : undefined;
  return (
    <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-2">
      {can3d && (
        <button type="button" data-testid="view-toggle" onClick={onToggle} className="min-h-9 rounded-full bg-ink/80 px-3 py-1.5 text-sm font-semibold text-cream shadow-lg">
          {view3d ? '▦ Simulation' : '🎥 3D ansehen'}
        </button>
      )}
      {tempo.outdated ? (
        <span data-testid="server-outdated" className="rounded-full bg-amber-700/90 px-3 py-1.5 text-sm font-semibold text-cream shadow-lg" title="Der Match-Server läuft noch mit der alten Version (doppeltes Tempo, Partie ≈ 3 Minuten). Match-Server neu deployen.">
          Alter Match-Server – Tempo fest
        </span>
      ) : mySide && live ? (
        <div className="flex overflow-hidden rounded-full bg-ink/80 shadow-lg" role="group" aria-label="Tempo">
          {([1, 2, 4] as const).map((v) => (
            <button key={v} type="button" data-testid={`tempo-${v}`} onClick={() => onTempo(v)}
              className={`min-h-9 px-3 text-sm font-bold tabular-nums ${tempo.value === v ? 'bg-gold text-ink' : mine === v ? 'bg-olive-700 text-cream' : 'text-cream hover:bg-olive-800'}`}>
              {v}×
            </button>
          ))}
        </div>
      ) : tempo.value > 1 ? (
        <span className="rounded-full bg-ink/80 px-3 py-1.5 text-sm font-semibold tabular-nums text-cream shadow-lg">{tempo.value}×</span>
      ) : null}
      {shared && mySide && live && theirs && theirs > tempo.value && mine !== theirs && (
        <button type="button" data-testid="tempo-accept" onClick={() => onTempo(theirs as 1 | 2 | 4)} className="min-h-9 rounded-full bg-gold px-3 py-1.5 text-sm font-semibold text-ink shadow-lg">
          Gegner möchte {theirs}× – zustimmen
        </button>
      )}
      {shared && mySide && live && mine && mine > tempo.value && (!theirs || theirs < mine) && (
        <span className="rounded-full bg-ink/80 px-3 py-1.5 text-sm text-cream-dim shadow-lg">{mine}× – wartet auf den Gegner</span>
      )}
    </div>
  );
}

