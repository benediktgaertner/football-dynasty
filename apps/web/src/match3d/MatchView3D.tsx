/**
 * 3D-Fernsehansicht der Live-Partie: gleicher Bildstrom wie die 2D-Ansicht (Server autoritativ),
 * Darstellung einige Ticks verzögert (Ausholbewegungen vor Ballkontakten), erhöhte seitliche TV-Kamera.
 * Wird für echte Partien (MatchClient) und vorbereitete Szenarien (gleiches Snapshot-Format) genutzt.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { MatchEvent, RosterTeam, StadiumView } from '../lib/matchClient';
import type { MatchSound } from '../lib/fanAudio';
import { createMatchFeed } from '../lib/matchFeed';
import { loadAssets, type Assets } from './assets';
import { appearanceFor, keeperKits, teamKit, type TeamKit } from './appearance';
import { BallModel } from './ball';
import { Director } from './director';
import { buildPlayer } from './playerModel';
import { buildStadium, PL, PW } from './stadium';
import { LEAD_TICKS, RenderClock, Timeline, type FrameSource } from './timeline';

export interface View3DStats {
  fps: number; tick: number; players: number; drawCalls: number; triangles: number; lead: number; tps: number;
  /** Abblenden: Szenenwechsel (Neuaufstellung) bzw. versetzter Ball */
  cuts: number; ballCuts: number;
}
export interface View3DHandle {
  /** aktuell gezeigter Tick (für Ton und Anzeigen im Gleichlauf mit dem Bild) */
  tick: number;
  stats: View3DStats;
  /** Prüfstand: Darstellung auf diesen Tick einfrieren (null = live) */
  freeze: number | null;
  /** Prüfstand: Nahkamera auf einen Punkt (Platzkoordinaten) statt TV-Kamera */
  closeUp: { x: number; y: number; dist?: number; yaw?: number; h?: number } | null;
  /** Prüfstand/Aufnahme: eigene Uhr (ms) statt performance.now() – Bild für Bild aufnehmen */
  now: (() => number) | null;
  /** Prüfstand: Zustand des letzten Bildes (Ball, Kamera, Abblendung) */
  probe: { ball: [number, number, number]; mode: string; cam: [number, number, number]; fade: number; latest: number };
}

export interface MatchView3DProps {
  source: FrameSource;
  teams: { home: RosterTeam; away: RosterTeam };
  homeColor: string;
  awayColor: string;
  stadium?: StadiumView | null;
  /** Zeitlupe (1 = normal) */
  slow?: number;
  /** Kamera: 'tv' (Standard), 'high' (Übersicht), 'behind' (hinter dem Tor) */
  camera?: 'tv' | 'high' | 'behind' | 'close';
  /** Bildaufruf je Frame mit dem gezeigten Tick */
  onFrame?: (tick: number) => void;
  handle?: { current: View3DHandle | null };
  className?: string;
  /** Ereignisprotokoll (Ton und Einblendungen im Takt des gezeigten Bildes) */
  events?: () => MatchEvent[];
  /** Stadionton (null = aus) */
  sound?: MatchSound | null;
  /** Ereignis erreicht das gezeigte Bild */
  onEvent?: (e: MatchEvent) => void;
  /** 3D nicht verfügbar (kein WebGL, Modelle fehlen) */
  onError?: () => void;
}

export function MatchView3D({ source, teams, homeColor, awayColor, stadium, slow = 1, camera = 'tv', onFrame, handle, className, events, sound = null, onEvent, onError }: MatchView3DProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const fade = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const live = useRef({ slow, camera, onFrame, events, sound, onEvent, onError });
  live.current = { slow, camera, onFrame, events, sound, onEvent, onError };

  useEffect(() => {
    const el = wrap.current!;
    let disposed = false;
    let raf = 0;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      console.error(e);
      setErr('3D wird auf diesem Gerät nicht unterstützt.');
      live.current.onError?.();
      return;
    }
    const dprCap = /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document ? 1.5 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.setAttribute('data-testid', 'match-3d-canvas');
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(24, 16 / 9, 0.5, 600);
    const stad = buildStadium(scene, {
      homeColor, awayColor, design: stadium?.design ?? null, capacity: stadium?.capacity ?? null, weather: stadium?.weather ?? 'cloudy',
      fill: stadium?.attendance && stadium.capacity ? stadium.attendance / stadium.capacity : 0.85,
    });
    const tl = new Timeline(source);
    const clock = new RenderClock();
    const stats: View3DStats = { fps: 0, tick: 0, players: 0, drawCalls: 0, triangles: 0, lead: LEAD_TICKS, tps: 10, cuts: 0, ballCuts: 0 };
    const h: View3DHandle = { tick: 0, stats, freeze: null, closeUp: null, now: null, probe: { ball: [0, 0, 0], mode: '', cam: [0, 0, 0], fade: 0, latest: 0 } };
    if (handle) handle.current = h;
    (window as unknown as { __m3dMatch?: View3DHandle }).__m3dMatch = h;

    let assets: Assets | null = null;
    let director: Director | null = null;
    let ball: BallModel | null = null;
    const roster = new Map<string, { side: 'home' | 'away'; shirt: number; keeper: boolean }>();
    for (const side of ['home', 'away'] as const) for (const p of teams[side].players) roster.set(p.id, { side, shirt: p.shirt, keeper: p.position === 'GK' });
    const kits: Record<'home' | 'away', TeamKit> = { home: teamKit(teams.home, homeColor), away: teamKit(teams.away, awayColor) };
    const [gkH, gkA] = keeperKits(kits.home, kits.away);
    const gk: Record<'home' | 'away', TeamKit> = { home: gkH, away: gkA };
    const built = new Set<string>();
    const feed = createMatchFeed(teams);
    const feedPlayers = new Map<string, [number, number]>();

    const ensurePlayers = () => {
      if (!assets || !director) return;
      const last = tl.frames[tl.frames.length - 1];
      if (!last) return;
      for (const [id] of last.s.players) {
        if (built.has(id)) continue;
        const r = roster.get(id);
        if (!r) continue;
        built.add(id);
        const type = appearanceFor(id);
        const inst = buildPlayer(assets, type, r.keeper ? gk[r.side] : kits[r.side], { keeper: r.keeper, number: r.shirt, gloves: r.keeper ? '#e9eef2' : undefined });
        scene.add(inst.root);
        director.add(id, r.side, r.keeper, inst, type.height);
      }
    };

    const resize = () => {
      const w = el.clientWidth || 960, hh = el.clientHeight || 540;
      renderer.setSize(w, hh, false);
      cam.aspect = w / hh;
      cam.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // TV-Kamera: Haupttribüne (Seite y = 68), erhöht, schwenkt mit dem Spielgeschehen
    const camState = { x: 0, z: 0, zoom: 1 };
    const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), cPos = new THREE.Vector3(), cLook = new THREE.Vector3(), cornerBall = new THREE.Vector3();
    const updateCamera = (bx: number, by: number, dt: number, T = -1) => {
      const mode = live.current.camera;
      if (h.closeUp || mode === 'close') {
        const c = h.closeUp ?? { x: bx, y: by };
        const d = c.dist ?? 9, yaw = c.yaw ?? 0, hh = c.h ?? 2.6;
        cam.position.set(c.x - PL / 2 + Math.sin(yaw) * d, hh, c.y - PW / 2 + Math.cos(yaw) * d);
        cam.fov = 30;
        cam.lookAt(c.x - PL / 2, 0.8, c.y - PW / 2);
        cam.updateProjectionMatrix();
        return;
      }
      // Torjubel: Torschütze statt Ball im Bild (etwas enger)
      const cel = director && T >= 0 ? director.staging.celebration(T) : null;
      const scorer = cel ? director!.players.get(cel.id) : null;
      if (cel && scorer) { bx += (scorer.pos[0] - bx) * cel.w; by += (scorer.pos[1] - by) * cel.w; }
      const tx = Math.max(-34, Math.min(34, bx - PL / 2));
      const k = 1 - Math.exp(-dt / 0.55);
      camState.x += (tx - camState.x) * k;
      camState.z += ((by - PW / 2) * 0.3 - camState.z) * (1 - Math.exp(-dt / 0.9));
      // näher am Strafraum ⇒ etwas enger
      const zoomT = cel ? 1.35 : Math.abs(bx - PL / 2) > 30 ? 1.12 : 1;
      camState.zoom += (zoomT - camState.zoom) * (1 - Math.exp(-dt / 1.2));
      if (mode === 'high') {
        cam.position.set(camState.x * 0.6, 62, PW / 2 + 48);
        cam.fov = 30;
        cam.lookAt(camState.x * 0.6, 0, 4);
      } else if (mode === 'behind') {
        const side = bx > PL / 2 ? 1 : -1;
        cam.position.set(side * (PL / 2 + 26), 16, 0);
        cam.fov = 34;
        cam.lookAt(side * (PL / 2 - 18), 0, camState.z);
      } else {
        camPos.set(camState.x * 0.9, 19, PW / 2 + 30);
        camLook.set(camState.x, 0, camState.z + 2);
        let fov = 26 / camState.zoom;
        // Ecke: Regiekamera schräg hinter der Eckfahne (Fahne, Ball, Schütze, Strafraum), nach dem Schuss zurück
        const cs = director && T >= 0 ? director.staging.cornerShot(T) : null;
        if (cs && cs.w > 0) {
          const { flag, spot } = cs.shot;
          const ox = flag[0] - spot[0], oy = flag[1] - spot[1], ol = Math.hypot(ox, oy) || 1;
          // hinter der Fahne (≤ 8,5 m, Abstand zur Tribüne), Fahne/Ball/Schütze im unteren Bilddrittel, Strafraum oben
          cPos.set(flag[0] + (ox / ol) * 8.5 - PL / 2, 5.2 + cs.follow * 1.5, flag[1] + (oy / ol) * 8.5 - PW / 2);
          cLook.set(flag[0] + (spot[0] - flag[0]) * 0.25 - PL / 2, 0.8, flag[1] + (spot[1] - flag[1]) * 0.25 - PW / 2);
          if (cs.follow > 0) cLook.lerp(cornerBall.set(bx - PL / 2, 0.8, by - PW / 2), cs.follow * 0.85);
          const w = cs.w * cs.w * (3 - 2 * cs.w);
          camPos.lerp(cPos, w); camLook.lerp(cLook, w);
          fov += (46 - fov) * w;
        }
        cam.position.copy(camPos);
        cam.fov = fov;
        cam.lookAt(camLook);
      }
      cam.updateProjectionMatrix();
    };

    const clockNow = () => (h.now ? h.now() : performance.now());
    let lastNow = clockNow();
    let lastScene = -1, fadeUntil = 0;
    let fpsAcc = 0, fpsN = 0, fpsT = lastNow;
    const loop = () => {
      if (disposed) return;
      raf = requestAnimationFrame(loop);
      const now = clockNow();
      const dt = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      tl.sync();
      ensurePlayers();
      // Torschuss bei 2×/4×: Endflug in Echtzeit (Server-Tempo ≈ Ticks/s ÷ 10)
      clock.slow = live.current.slow * (h.freeze === null ? tl.goalSlow(clock.tick, clock.ticksPerSecond / 10) : 1);
      const T = h.freeze ?? clock.update(now, tl);
      if (director && ball && T >= 0) {
        const evs = live.current.events?.();
        if (evs) director.setEvents(evs);
        director.plan(T);
        director.setBall(ball.state.p);
        director.update(T);
        // TV-Kamera (weit weg): Ball etwas größer darstellen, Nahkamera in Originalgröße
        ball.visualScale = h.closeUp || live.current.camera === 'close' ? 1 : 1.35;
        const bs = ball.update(T, dt);
        // Schnitt (Neuaufstellung, Ball versetzt): kurze Abblende wie in der TV-Regie
        const sc = tl.frameAt(T)?.scene ?? 0;
        // kleine Szenenwechsel (z. B. Freistoß am Tatort) ohne Abblende
        // Ball nicht mitzählen: ein sichtbarer Ballsprung meldet ball.jumped (nach dem Ausball fliegt er noch weiter)
        const cut = sc !== lastScene && lastScene >= 0 && tl.sceneJump(T, (id) => director!.staging.staged(id, T), false) > 2.5;
        // Ecke: Schnitt auf die Eckfahnen-Kamera, sobald der Ball an der Fahne liegt
        const cornerCut = director.staging.cornerLive(T, bs.p);
        if (cut || ball.jumped || cornerCut) {
          if (now > fadeUntil) { if (cut) stats.cuts++; else stats.ballCuts++; }
          fadeUntil = now + 380;
        }
        lastScene = sc;
        const fadeOp = Math.max(0, Math.min(1, (fadeUntil - now) / 380)) ** 0.7;
        if (fade.current) fade.current.style.opacity = String(fadeOp);
        const pr = h.probe;
        pr.ball[0] = bs.p[0]; pr.ball[1] = bs.p[1]; pr.ball[2] = bs.p[2]; pr.mode = bs.mode; pr.fade = fadeOp; pr.latest = tl.lastTick;
        updateCamera(bs.p[0], bs.p[1], dt, T);
        h.tick = T;
        // Ton und Ereignisse im Takt des gezeigten Bildes (nicht des neuesten Serverbildes)
        const fr = tl.frameAt(T);
        const ev = live.current.events;
        if (fr && ev && h.freeze === null) {
          feedPlayers.clear();
          for (const p of fr.s.players) feedPlayers.set(p[0], [p[1], p[2]]);
          feed({ tick: T, minute: fr.s.minute, score: fr.s.score, ball: bs.p, ballKind: fr.s.ballKind ?? null, carrier: fr.s.carrier ?? null, players: feedPlayers },
            ev(), live.current.sound, live.current.onEvent);
        }
        live.current.onFrame?.(T);
      } else updateCamera(PL / 2, PW / 2, dt);
      stad.cull(cam);
      h.probe.cam[0] = cam.position.x + PL / 2; h.probe.cam[1] = cam.position.z + PW / 2; h.probe.cam[2] = cam.position.y;
      renderer.render(scene, cam);
      fpsN++; fpsAcc += dt;
      if (now - fpsT > 1000) {
        stats.fps = Math.round(fpsN / ((now - fpsT) / 1000));
        fpsN = 0; fpsAcc = 0; fpsT = now;
        stats.drawCalls = renderer.info.render.calls;
        stats.triangles = renderer.info.render.triangles;
        stats.players = director ? [...director.players.values()].filter((p) => p.visible).length : 0;
        stats.tps = Math.round(clock.ticksPerSecond * 10) / 10;
      }
      stats.tick = T;
    };

    loadAssets().then((a) => {
      if (disposed) return;
      assets = a;
      director = new Director(a, tl);
      ball = new BallModel(tl, director);
      (h as View3DHandle & { debug?: unknown }).debug = { director, ball, tl };
      scene.add(ball.mesh, ball.shadow);
      ensurePlayers();
      setReady(true);
    }).catch((e) => { console.error(e); setErr('3D-Daten konnten nicht geladen werden.'); live.current.onError?.(); });
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      if (director) for (const p of director.players.values()) { p.inst.dispose(); scene.remove(p.inst.root); }
      ball?.dispose();
      stad.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      if (handle) handle.current = null;
    };
  }, [source, teams, homeColor, awayColor, stadium, handle]);

  return (
    <div ref={wrap} className={className} style={{ position: 'relative', width: '100%', height: '100%', background: '#0c1410', overflow: 'hidden', borderRadius: 12 }}>
      <div ref={fade} style={{ position: 'absolute', inset: 0, background: '#000', opacity: 0, pointerEvents: 'none' }} />
      {!ready && !err && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#e8e2cf', fontSize: 14 }}>3D-Stadion wird geladen …</div>}
      {err && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#f3b0a0', fontSize: 14 }}>{err}</div>}
    </div>
  );
}
