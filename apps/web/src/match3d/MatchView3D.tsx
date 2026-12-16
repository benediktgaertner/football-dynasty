/**
 * 3D-Fernsehansicht der Live-Partie: gleicher Bildstrom wie die 2D-Ansicht (Server autoritativ),
 * Darstellung einige Ticks verzögert (Ausholbewegungen vor Ballkontakten), erhöhte seitliche TV-Kamera (tvCamera.ts).
 * Durchgehend 3D: keine Abblenden – einzeln versetzte Spieler laufen sichtbar an ihren Platz, der Ball wird an den
 * Ausführungsort gebracht, Neuaufstellungen (Anstoß, Ecke) sind harte Schnitte wie in der TV-Regie.
 * Wird für echte Partien (MatchClient) und vorbereitete Szenarien (gleiches Snapshot-Format) genutzt.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { MATCH_PLAYBACK_SPEED } from '@fd/shared';
import type { MatchEvent, RosterTeam, StadiumView } from '../lib/matchClient';
import type { MatchSound } from '../lib/fanAudio';
import { createMatchFeed } from '../lib/matchFeed';
import { loadAssets, type Assets } from './assets';
import { appearanceFor, keeperKits, teamKit, type TeamKit } from './appearance';
import { BallModel } from './ball';
import { Director } from './director';
import { buildPlayer } from './playerModel';
import { fanSetup } from './crowd';
import { createPostFx, softwareRenderer } from './postfx';
import { buildStadium, PL, PW } from './stadium';
import { LEAD_TICKS, RenderClock, Timeline, type FrameSource } from './timeline';
import { TvCamera, type TvInput } from './tvCamera';

export interface View3DStats {
  fps: number; tick: number; players: number; drawCalls: number; triangles: number; lead: number; tps: number;
  /** Abblenden: Szenenwechsel (Neuaufstellung) bzw. versetzter Ball */
  cuts: number; ballCuts: number;
  /** übersetzte Shaderprogramme (alle schon in der Vorladezeit, siehe idle) */
  programs?: number;
  /** Bildschärfe: Renderauflösung (Pixel), Größe der Zeichenfläche (CSS-Pixel), Pixelfaktor, Gerätepixelfaktor */
  buffer?: [number, number]; css?: [number, number]; pixelRatio?: number; dpr?: number;
  /** Glühen (Nachbearbeitung) aktiv */
  fx?: boolean;
}
export interface View3DShown { tick: number; minute: number; phase: string; score: [number, number] }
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
  /** Prüfstand: Einlauf-Schwenk an dieser Stelle (0…1) zeigen (null = nach Uhr) */
  panAt: number | null;
  /** Prüfstand: Zustand des letzten Bildes (Ball, Kamera, Abblendung) */
  probe: { ball: [number, number, number]; mode: string; cam: [number, number, number]; fade: number; latest: number; pan: number;
    /** größte Spielerbewegung seit dem letzten Bild (m) und Szenenwechsel in diesem Bild */
    step?: number; stepId?: string | null; cut?: 'big' | 'small' | null };
  /** Prüfstand: Zuschauer (Auslastung, Gästeblock, Choreo) */
  crowd: import('./crowd').CrowdStats;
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
  /** Bildaufruf je Frame mit dem gezeigten Tick (und Spielstand/Minute des gezeigten Bildes) */
  onFrame?: (tick: number, shown?: View3DShown) => void;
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
  /** Einlauf läuft (Wanduhr-ms): Choreo-Szenen und Kameraschwenk in den letzten Sekunden bis zum Anpfiff */
  walkout?: { startedAt: number | null; endsAt: number } | null;
  /** vorgeladen, aber unsichtbar (Einlauf in 2D): nichts zeichnen */
  idle?: boolean;
}

/** Dauer des Einlauf-Schwenks (Schrägtotale → Heimtribüne → Fernsehkamera), endet mit dem Einlauf */
export const WALKOUT_PAN_MS = 5500;
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

export function MatchView3D({ source, teams, homeColor, awayColor, stadium, slow = 1, camera = 'tv', onFrame, handle, className, events, sound = null, onEvent, onError, walkout = null, idle = false }: MatchView3DProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const live = useRef({ slow, camera, onFrame, events, sound, onEvent, onError, walkout, idle });
  live.current = { slow, camera, onFrame, events, sound, onEvent, onError, walkout, idle };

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
    // Schärfe: Retina voll (2×), auf 1×-Bildschirmen 1,5-fach überabgetastet (feinere Linien, Netz, Spieler);
    // fällt die Bildrate dauerhaft unter 45 Bilder/s, stufenweise zurück (nie unter 1). `?pr=` setzt den Faktor fest.
    const touch = /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
    const dpr = window.devicePixelRatio || 1;
    const prParam = Number(new URLSearchParams(window.location.search).get('pr'));
    const prFixed = prParam > 0 ? Math.min(3, Math.max(0.5, prParam)) : null;
    let pixelRatio = prFixed ?? Math.min(2, Math.max(dpr, 1.5));
    renderer.setPixelRatio(pixelRatio);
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
      fans: fanSetup(stadium, teams, awayColor),
      reduced: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    });
    // Schatten feiner auf dem Desktop; Texturen (Netz, Banden, Zuschauer) unter flachem Blickwinkel scharf filtern
    if (!touch) stad.sun.shadow.mapSize.set(4096, 4096);
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const sharpen = (root: THREE.Object3D) => root.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const mm of Array.isArray(m) ? m : m ? [m] : []) for (const v of Object.values(mm)) if (v instanceof THREE.Texture && v.anisotropy < aniso) { v.anisotropy = aniso; v.needsUpdate = true; }
    });
    sharpen(scene);
    // Glühen der Flutlichter/LED: ?fx=0 bzw. reine Software-Grafik ⇒ direkt zeichnen (wie bisher); ?fx=1 erzwingt es.
    // Bei dauerhaft niedriger Bildrate entfällt später nur das Glühen.
    const fxParam = new URLSearchParams(window.location.search).get('fx');
    const post = createPostFx(renderer, scene, cam, fxParam === '1' || (fxParam !== '0' && !softwareRenderer(renderer)));
    const tl = new Timeline(source);
    const clock = new RenderClock();
    const stats: View3DStats = { fps: 0, tick: 0, players: 0, drawCalls: 0, triangles: 0, lead: LEAD_TICKS, tps: 10, cuts: 0, ballCuts: 0, pixelRatio, dpr };
    const h: View3DHandle = { tick: 0, stats, freeze: null, closeUp: null, now: null, panAt: null, probe: { ball: [0, 0, 0], mode: '', cam: [0, 0, 0], fade: 0, latest: 0, pan: -1 }, crowd: stad.crowd.stats };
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
        sharpen(inst.root);
        director.add(id, r.side, r.keeper, inst, type.height);
      }
    };

    const resize = () => {
      const w = el.clientWidth || 960, hh = el.clientHeight || 540;
      renderer.setSize(w, hh, false);
      post.setSize(w, hh, pixelRatio);
      cam.aspect = w / hh;
      cam.updateProjectionMatrix();
      const b = renderer.getDrawingBufferSize(new THREE.Vector2());
      stats.buffer = [b.x, b.y]; stats.css = [w, hh]; stats.pixelRatio = pixelRatio;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // Einlauf-Schwenk: Kamerapfad aus dem Stadionbau (Höhe/Tiefe), Ziel = aktuelle Fernsehkamera
    const R = stad.layout.depth, Hs = stad.layout.height;
    // Schrägtotale von der Gegengerade (Haupttribüne als Kulisse) → hoch über die Heimecke → an der Heimtribüne
    // entlang (Fans, Ultras, Choreo) → Drehung zum Spielfeld → Fernsehkamera (letzter Punkt = aktuelle TV-Pose)
    const panPos = [
      new THREE.Vector3(-PL / 2 - 10 - R * 0.4, Hs + 40, -(PW / 2 + 40 + R * 0.9)),
      new THREE.Vector3(-PL / 2 + 6, Hs * 0.6 + 22, -PW / 2 + 4),
      new THREE.Vector3(-PL / 2 + 15, 8 + Hs * 0.22, -15),
      new THREE.Vector3(-PL / 2 + 19, 10 + Hs * 0.22, 18),
      new THREE.Vector3(-PL / 2 + 22, 15, PW / 2 + 4),
      new THREE.Vector3(),
    ];
    const panLook = [
      new THREE.Vector3(8, 0, 6),
      new THREE.Vector3(-PL / 2 - R * 0.3, Hs * 0.25, 0),
      new THREE.Vector3(-PL / 2 - R * 0.45, 2 + Hs * 0.3, -7),
      new THREE.Vector3(-PL / 2 - R * 0.45, 2 + Hs * 0.3, 7),
      new THREE.Vector3(-20, 0, 0),
      new THREE.Vector3(),
    ];
    const panFov = [42, 44, 46, 46, 36, 26];
    /** Zeitanteile der Abschnitte (Summe 1): Totale, Abflug, an der Tribüne entlang, Drehung, Ankommen */
    const panTimes = [0, 0.16, 0.34, 0.5, 0.78, 1];
    const panCurve = new THREE.CatmullRomCurve3(panPos, false, 'centripetal');
    const lookCurve = new THREE.CatmullRomCurve3(panLook, false, 'centripetal');
    /** Fortschritt des Schwenks 0…1 (−1 = kein Einlauf) */
    const walkoutPan = () => {
      if (h.panAt !== null) return h.panAt;
      const wk = live.current.walkout;
      if (!wk) return -1;
      const rem = wk.endsAt - Date.now();
      if (rem <= 0) return -1;
      return Math.max(0, Math.min(1, 1 - rem / WALKOUT_PAN_MS));
    };
    const panTo = (p: number, pos: THREE.Vector3, look: THREE.Vector3, tvFov: number) => {
      panPos[5]!.copy(pos); panLook[5]!.copy(look); panFov[5] = tvFov;
      // sanft an- und auslaufen, in der Mitte gleichmäßig (kein Peitschen bei der Drehung)
      const e = p * 0.45 + smooth(p) * 0.55;
      let i = 0;
      while (i < panTimes.length - 2 && e > panTimes[i + 1]!) i++;
      const f = (e - panTimes[i]!) / (panTimes[i + 1]! - panTimes[i]!);
      const u = (i + f) / (panPos.length - 1);
      panCurve.getPoint(u, pos); lookCurve.getPoint(u, look);
      return panFov[i]! + (panFov[i + 1]! - panFov[i]!) * smooth(f);
    };

    // TV-Kamera: Haupttribüne (Seite y = 68), erhöht, schwenkt und zoomt mit dem Spielgeschehen (tvCamera.ts)
    const tv = new TvCamera();
    const tvIn: TvInput = { ball: [PL / 2, PW / 2, 0], possession: null, live: false, flight: null, shot: null, focus: null, T: 0 };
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
        const fr = T >= 0 ? tl.frameAt(T) : null;
        tvIn.ball = ball && T >= 0 ? ball.state.p : [bx, by, 0];
        tvIn.possession = fr?.s.possession ?? null;
        tvIn.live = !!fr && (fr.s.phase === 'first' || fr.s.phase === 'second') && !fr.s.setPiece;
        tvIn.T = T;
        tvIn.flight = T >= 0 ? tl.flightAt(T) : null;
        // Torschuss (läuft, beginnt gleich oder endete gerade): Schütze, Ballweg und Tor im Bild
        const sf = T >= 0 ? [tvIn.flight, tl.nextFlightAfter(T, 6), tl.lastFlightBefore(T, 14)].find((f) => f?.kind === 'shot') : null;
        tvIn.shot = sf ? { from: sf.from, goalX: sf.to[0] > PL / 2 ? PL : 0 } : null;
        // Torjubel: Torschütze im Bild, etwas enger
        tvIn.focus = cel && scorer ? { x: bx, y: by, span: 34 - 8 * cel.w } : null;
        const pose = tv.update(tvIn, dt, cam.aspect);
        camPos.set(pose.pos[0], pose.pos[1], pose.pos[2]);
        camLook.set(pose.look[0], pose.look[1], pose.look[2]);
        let fov = pose.fov;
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
        // Einlauf: Schwenk Schrägtotale → über die Heimtribüne (Fans, Choreo) → weich in diese Fernsehkamera
        const pan = walkoutPan();
        h.probe.pan = pan;
        if (pan >= 0) fov = panTo(pan, camPos, camLook, fov);
        cam.position.copy(camPos);
        cam.fov = fov;
        cam.lookAt(camLook);
      }
      cam.updateProjectionMatrix();
    };

    const clockNow = () => (h.now ? h.now() : performance.now());
    let lastNow = clockNow();
    const shownInfo: View3DShown = { tick: 0, minute: 0, phase: 'pre', score: [0, 0] };
    let lastScore: [number, number] | null = null;
    let precompiled = false;
    const warm = new Set<THREE.Texture>();
    let warmDrawn = false;
    let fpsAcc = 0, fpsN = 0, fpsT = lastNow, slowSecs = 0;
    const loop = () => {
      if (disposed) return;
      raf = requestAnimationFrame(loop);
      const now = clockNow();
      const dt = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      // vorgeladen (Einlauf in 2D): nichts zeichnen; Shader einmal vorab übersetzen und danach je Bild eine Textur
      // hochladen (Zuschauer, Choreo, Fahnen, Banner, Werbung) – kein Hänger beim Umschalten in den Schwenk
      if (live.current.idle) {
        tl.sync();
        ensurePlayers();
        if (!precompiled && director && director.players.size > 0) {
          // Varianten für die Zwischenfläche der Nachbearbeitung (dort wird später gezeichnet)
          precompiled = true; renderer.setRenderTarget(post.target); renderer.compile(scene, cam); renderer.setRenderTarget(null);
          scene.traverse((o) => {
            const m = (o as THREE.Mesh).material;
            for (const mm of Array.isArray(m) ? m : m ? [m] : []) for (const v of Object.values(mm)) if (v instanceof THREE.Texture) warm.add(v);
          });
          for (const t of stad.crowd.textures) warm.add(t);
        } else if (!warmDrawn && director) {
          // einmal wirklich zeichnen (alle Spieler sichtbar): übersetzt auch Schatten- und Sondervarianten
          warmDrawn = true;
          const shown: THREE.Object3D[] = [];
          for (const p of director.players.values()) if (!p.inst.root.visible) { p.inst.root.visible = true; shown.push(p.inst.root); }
          // ganzer Durchlauf über die Nachbearbeitung in Briefmarkengröße (Fläche ist noch unsichtbar): übersetzt Szene,
          // Glühen und Ausgabe, ohne die Seite zu blockieren; danach wieder volle Größe
          if (post.target) { post.setSize(16, 9, 1); post.render(); resize(); }
          else {
            renderer.setScissorTest(true);
            renderer.setScissor(0, 0, 1, 1);
            renderer.render(scene, cam);
            renderer.setScissorTest(false);
          }
          for (const p of shown) p.visible = false;
        } else if (warm.size) {
          const t = warm.values().next().value!;
          warm.delete(t);
          renderer.initTexture(t);
        }
        fpsN = 0; fpsT = now; // Bildrate erst ab dem ersten sichtbaren Bild messen
        stats.programs = renderer.info.programs?.length ?? 0;
        stats.fx = post.enabled;
        return;
      }
      tl.sync();
      ensurePlayers();
      // Torschuss bei 2×/4×: Endflug in Echtzeit (Server-Tempo ≈ Ticks/s ÷ 10)
      clock.slow = live.current.slow * (h.freeze === null ? tl.goalSlow(clock.tick, clock.ticksPerSecond / (10 * MATCH_PLAYBACK_SPEED)) : 1);
      const T = h.freeze ?? clock.update(now, tl);
      if (director && ball && T >= 0) {
        const evs = live.current.events?.();
        if (evs) director.setEvents(evs);
        director.plan(T);
        director.setBall(ball.state.p);
        director.update(T);
        // TV-Kamera (weit weg): Ball etwas größer darstellen, Nahkamera in Originalgröße
        ball.visualScale = h.closeUp || live.current.camera === 'close' ? 1 : 1.35;
        // Neuaufstellung (Anstoß, Halbzeit) und Ecke (Eckfahnen-Kamera, im Director): harter Schnitt ohne Abblende –
        // Ball und Kamera sofort am neuen Ort. Einzeln versetzte Spieler laufen sichtbar hin (Director), ein versetzter
        // Ball wird hingebracht (BallModel).
        const big = director.cut === 'big';
        ball.cut = big;
        const bs = ball.update(T, dt);
        if (big) { stats.cuts++; tv.reset(); }
        else if (ball.jumped) stats.ballCuts++;
        const pr = h.probe;
        pr.ball[0] = bs.p[0]; pr.ball[1] = bs.p[1]; pr.ball[2] = bs.p[2]; pr.mode = bs.mode; pr.fade = 0; pr.latest = tl.lastTick;
        // Bild ohne Zeitfortschritt (Aufnahme-Takt rendert doppelt): Messwerte des letzten Fortschritts behalten
        if (T !== h.tick) { pr.step = director.stepMax; pr.stepId = director.stepId; pr.cut = director.cut; }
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
        if (fr) { shownInfo.tick = T; shownInfo.minute = fr.s.minute; shownInfo.phase = fr.s.phase; shownInfo.score = fr.s.score; }
        live.current.onFrame?.(T, fr ? shownInfo : undefined);
      } else updateCamera(PL / 2, PW / 2, dt);
      // Zuschauer: Choreo im Einlauf bzw. zu Spielbeginn, Jubel bei Toren (Spielstand des gezeigten Bildes)
      const shown = T >= 0 ? tl.frameAt(T) : null;
      if (shown) {
        const sc = shown.s.score;
        if (lastScore && sc[0] > lastScore[0]) stad.crowd.cheer('home');
        if (lastScore && sc[1] > lastScore[1]) stad.crowd.cheer('away');
        lastScore = [sc[0], sc[1]];
      }
      const wk = live.current.walkout, wnow = Date.now();
      const w0 = wk ? (wk.startedAt ?? wk.endsAt - 12000) : 0;
      stad.crowd.update(now / 1000, dt, { walkout: wk && wnow < wk.endsAt ? { elapsedMs: wnow - w0, totalMs: wk.endsAt - w0 } : null, minute: shown?.s.minute ?? 0 });
      stad.cull(cam);
      h.probe.cam[0] = cam.position.x + PL / 2; h.probe.cam[1] = cam.position.z + PW / 2; h.probe.cam[2] = cam.position.y;
      post.render();
      fpsN++; fpsAcc += dt;
      if (now - fpsT > 1000) {
        stats.fps = Math.round(fpsN / ((now - fpsT) / 1000));
        // Bildrate zu niedrig (2 s in Folge < 45): Renderauflösung um eine Stufe senken
        if (prFixed === null && !h.now && !document.hidden) {
          slowSecs = stats.fps < 45 ? slowSecs + 1 : 0;
          if (slowSecs >= 2 && pixelRatio > 1) { pixelRatio = Math.max(1, pixelRatio - 0.25); renderer.setPixelRatio(pixelRatio); resize(); slowSecs = 0; }
          // schon bei 1× und weiter zu langsam: Glühen abschalten (direktes Zeichnen)
          else if (slowSecs >= 3 && post.enabled) { post.enabled = false; slowSecs = 0; }
        }
        fpsN = 0; fpsAcc = 0; fpsT = now;
        stats.drawCalls = renderer.info.render.calls;
        stats.triangles = renderer.info.render.triangles;
        stats.programs = renderer.info.programs?.length ?? 0;
        stats.fx = post.enabled;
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
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      if (handle) handle.current = null;
    };
  }, [source, teams, homeColor, awayColor, stadium, handle]);

  return (
    <div ref={wrap} className={className} style={{ position: 'relative', width: '100%', height: '100%', background: '#0c1410', overflow: 'hidden', borderRadius: 12 }}>
      {!ready && !err && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#e8e2cf', fontSize: 14 }}>3D-Stadion wird geladen …</div>}
      {err && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#f3b0a0', fontSize: 14 }}>{err}</div>}
    </div>
  );
}
