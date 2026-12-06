/**
 * E2E-Testseite (nur Dev-Server, nicht im Produktions-Build): echte Match-Komponenten
 * (MatchClient, MatchPitch, Einlauf-Overlay, Stadionton) gegen den E2E-Match-Server.
 * URL: /e2e/harness.html?fixture=home-anthem-ai&token=token-home-xxxx&server=ws://127.0.0.1:8791/match
 * &start=1: erst ein „Spiel starten“-Knopf wie im Spieltag (schaltet im Klick den Ton frei, dann Verbindung + Einlauf).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { MatchClient, type MatchState } from '../src/lib/matchClient';
import { MatchPitch } from '../src/components/match/MatchPitch';
import { MatchStage } from '../src/components/match/MatchStage';
import { WalkoutOverlay, useMatchAudio } from '../src/pages/Match';
import { mixer } from '../src/lib/audioMixer';
import type { HostAudioFile } from '../src/lib/fanAudio';
import { ConnectionBanner } from '../src/components/match/ConnectionBanner';
import { prefs, stadiumSound } from '../src/lib/stadiumSound';

const q = new URLSearchParams(location.search);
const fixture = q.get('fixture') ?? 'home-anthem-ai';
const token = q.get('token') ?? 'token-home-xxxx';
const server = q.get('server') ?? 'ws://127.0.0.1:8791/match';
(window as unknown as { __fdDebug: boolean }).__fdDebug = true;

function App() {
  const client = useMemo(() => new MatchClient(server, fixture, { token: async () => token }), []);
  useEffect(() => { void client.connect(); return () => client.close(); }, [client]);
  const state = useSyncExternalStore((f) => client.subscribe(f), () => client.state) as MatchState;
  // KI-Dateien der Liga: Testersatz für world_ai_audio (?host=…; host=none ⇒ Liga ohne hochgeladene Dateien)
  const hostAudio = useMemo(() => (q.get('host') === 'none' ? Promise.resolve([]) : fetch(q.get('host') ?? '/e2e/host-audio/manifest.json').then((r) => r.json()).then((m: { files: HostAudioFile[] }) => m.files)), []);
  const sound = useMatchAudio(state, client, fixture, (p) => `/e2e/${p}`, q.get('crowd') ?? '/e2e/crowd-test/manifest.json', Number(q.get('ts') ?? 1), { hostAudio });
  const [voted, setVoted] = useState(false);
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    if (q.get('dis') === 'always') sound.sound.disapproval.setRandom(() => 0);
    if (q.get('events') === 'off') sound.sound.ignoreMatchEvents = true;
    w.__fd = {
      state: () => ({ tempo: client.state.tempo, tick: client.state.latest?.tick ?? 0, minute: client.state.latest?.minute ?? 0, score: client.state.latest?.score ?? null, status: client.state.status, walkoutEndsAt: client.state.walkoutEndsAt, walkoutStartedAt: client.state.walkoutStartedAt,
        skip: client.state.walkoutSkip, events: (client.state.events as Array<{ type: string; side: string | null; tick: number }>).map((e) => ({ type: e.type, side: e.side, tick: e.tick })) }),
      mixer: () => mixer.debug(),
      sound: () => ({ situation: sound.sound.situation, home: sound.sound.envelope.home, away: sound.sound.envelope.away, busy: sound.sound.envelope.busy,
        songs: { home: sound.sound.songs.home.map((x) => x.id), away: sound.sound.songs.away.map((x) => x.id) },
        played: sound.sound.played.slice(), mood: sound.sound.mood ? { ...sound.sound.mood, row: sound.sound.mood.row.id } : null,
        decisions: sound.sound.scheduler.log.slice(), disapproval: sound.sound.disapproval.log.slice(), D: sound.sound.disapproval.D }),
      /** Testereignis direkt an die Stadionakustik (z. B. hartes Foul, Elfmeter) – ohne Einfluss auf das Spiel */
      soundTime: () => sound.sound.time,
      inject: (e: { tick: number; type: string; side: 'home' | 'away' | null; xg?: number }, ctx: { homeScore: number; awayScore: number; minute: number }) => sound.sound.event(e, { ...ctx, ballOutsideNet: false }, 'test'),
      force: (f: { minute?: number; homeScore?: number; awayScore?: number } | null) => { sound.sound.forceState = f; },
      pitch: () => (window as unknown as { __fdPitch?: unknown }).__fdPitch ?? null,
      /** 3D-Ansicht (Spielseite mit ?stage=1): gezeigter Tick, Bildrate, Spieler im Bild – null, wenn nicht aktiv */
      view3d: () => { const h = (window as unknown as { __m3dMatch?: { tick: number; stats: unknown } }).__m3dMatch; return document.querySelector('[data-testid="match-3d-canvas"]') && h ? { tick: h.tick, ...(h.stats as object) } : null; },
      leave: () => { root.unmount(); },
      // Test-Hilfen für Verbindungsabbrüche und Befehle
      /** Socket hart schließen (wie ein Netzabbruch); after = Funktion, die nach dem Senden eines Befehls sofort trennt */
      drop: () => { (client as unknown as { ws: WebSocket | null }).ws?.close(); },
      cmdThenDrop: (c: unknown) => { const p = client.command(c as Parameters<typeof client.command>[0]); (client as unknown as { ws: WebSocket | null }).ws?.close(); return p; },
      cmd: (c: unknown) => client.command(c as Parameters<typeof client.command>[0]),
      conn: () => ({ connection: client.state.connection, reconnect: client.state.reconnect, recoveredAt: client.state.recoveredAt, role: client.state.role, view: client.state.view ? { pendingSubs: client.state.view.pendingSubs, subsUsed: client.state.view.subsUsed, players: client.state.view.players.map((p) => ({ id: p.id, onPitch: p.onPitch, main: p.main, unavailable: p.unavailable })) } : null,
        score: client.state.latest?.score ?? null, tick: client.state.latest?.tick ?? 0 }),
      events: () => (client.state.events as Array<{ type: string; side: string | null; tick: number }>).map((e) => `${e.tick}:${e.type}:${e.side}`),
    };
  }, [client, sound]);
  if (!state.teams) return <p style={{ color: '#fff' }}>verbinde … {state.connection}</p>;
  const teams = state.teams;
  return (
    <div style={{ position: 'relative', width: 960 }}>
      {q.get('stage') === '1' ? (
        // Spielbild der Match-Seite (3D-Start, Simulation/3D-Umschalter, Tempo)
        <MatchStage client={client} state={state} teams={teams} homeColor={teams.home.color} awayColor={teams.away.color}
          sound={sound.on ? sound.sound : null} mySide={state.role === 'home' || state.role === 'away' ? state.role : null} />
      ) : (
        <div style={{ aspectRatio: '1.45 / 1', width: 960 }}>
          <MatchPitch client={client} teams={teams} homeColor={teams.home.color} awayColor={teams.away.color} stadium={state.stadium}
            walkoutEndsAt={state.walkoutEndsAt} walkoutStartedAt={state.walkoutStartedAt} sound={sound.on ? sound.sound : null} />
        </div>
      )}
      {state.status === 'waiting' && state.walkoutEndsAt && (
        <WalkoutOverlay state={state} voted={voted} onSkip={() => { setVoted(true); client.skipWalkout(); }} sound={sound} />
      )}
      <ConnectionBanner state={state} client={client} />
      <div data-testid="status" style={{ color: '#fff' }}>{state.status}</div>
    </div>
  );
}

/** wie Spieltag → „Spiel starten“: Ton im Klick freischalten (sofern nicht stumm), dann die Match-Seite */
function Start() {
  const [go, setGo] = useState(false);
  if (go) return <App />;
  return (
    <button type="button" data-testid="start-match" style={{ padding: '12px 20px', fontSize: 18 }}
      onClick={() => { if (prefs.sound) void stadiumSound.unlock(); (window as unknown as { __fdClickAt: number }).__fdClickAt = Date.now(); setGo(true); }}>
      Spiel starten
    </button>
  );
}

const root = createRoot(document.getElementById('root')!);
// ohne StrictMode: der Testclient soll genau eine Verbindung aufbauen
root.render(q.get('start') === '1' ? <Start /> : <App />);
