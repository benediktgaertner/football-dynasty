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
import { appearanceFor, keeperKits, refereeKit, teamKit, type TeamKit } from './appearance';
import { BallModel } from './ball';
import { Director, REF_ID, REF_KICKOFF } from './director';
import { buildPlayer } from './playerModel';
import { fanSetup } from './crowd';
import { createPostFx, softwareRenderer } from './postfx';
import { buildStadium, PL, PW } from './stadium';
import { LEAD_TICKS, RenderClock, Timeline, type FrameSource } from './timeline';
import { TvCamera, type TvInput } from './tvCamera';
import { loadKit } from './stadiumKit';
import { loadFanMeshes } from './fans3d';
import { IntroScript, type IntroMember, type IntroPose, type IntroShot } from './intro';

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
  /** Prüfstand: Einstieg (Totale, Tunnel, Aufstellung, Übergang) an dieser Stelle in s zeigen (null = nach Uhr) */
  introAt: number | null;
  /** Prüfstand: Zustand des letzten Bildes (Ball, Kamera, Abblendung) */
  probe: { ball: [number, number, number]; mode: string; cam: [number, number, number]; fade: number; latest: number; pan: number;
    /** größte Spielerbewegung seit dem letzten Bild (m) und Szenenwechsel in diesem Bild */
    step?: number; stepId?: string | null; cut?: 'big' | 'small' | null;
    /** laufender Flug (Ballweg) und Spielzeit des Bildes */
    flight?: import('../lib/matchClient').FlightInfo | null; T?: number;
    /** Einstieg ab „Spiel starten“: Abschnitt und Zeit (s); null = Spiel läuft */
    intro?: { phase: string; t: number; total: number } | null;
    /** letzter Netztreffer (Uhrzeit s, Tor 0 = links/1 = rechts) */
    net?: { t: number; goal: number; strength: number } | null };
  /** Prüfstand: Zuschauer (Auslastung, Gästeblock, Choreo) */
  crowd: import('./crowd').CrowdStats;
  /** Prüfstand: Stadiontyp, Rasenprofil, Baukasten (Tore/Architektur) und 3D-Fans */
  stadium?: { type: number; name: string; pitch: import('./pitchProfile').PitchProfile; kit: import('./stadium').Stadium['kitInfo'] };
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
  /**
   * Einlauf läuft (Wanduhr-ms, Date.now(); Prüfstand mit eigener Uhr: deren ms): Einstieg in 3D – Totale mit Choreo,
   * Einlauf aus dem Tunnel, Aufstellung zur Hymne, Übergang in die Fernsehkamera bis zum Anpfiff. Alle Clients rechnen
   * aus derselben Wanduhr ⇒ gleiches Bild im Multiplayer, später Einstieg sieht den aktuellen Abschnitt.
   */
  walkout?: { startedAt: number | null; endsAt: number } | null;
  /** vorgeladen, aber unsichtbar (Einlauf in 2D): nichts zeichnen */
  idle?: boolean;
}

/** Dauer des Einlauf-Schwenks (Schrägtotale → Heimtribüne → Fernsehkamera), endet mit dem Einlauf */
export const WALKOUT_PAN_MS = 5500;
/** Bildbreite (m) der Fernsehkamera bei Ecken: Schütze an der Fahne und Strafraum zusammen im Bild */
const CORNER_SPAN = 44;
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

export function MatchView3D({ source, teams, homeColor, awayColor, stadium, slow = 1, camera = 'tv', onFrame, handle, className, events, sound = null, onEvent, onError, walkout = null, idle = false }: MatchView3DProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const live = useRef({ slow, camera, onFrame, events, sound, onEvent, onError, walkout, idle });
  live.current = { slow, camera, onFrame, events, sound, onEvent, onError, walkout, idle };
  // Netzgeräusch kommt aus der 3D-Ansicht (sichtbarer Netzkontakt), solange sie läuft
  useEffect(() => {
    if (!sound) return;
    sound.netFromView = true;
    return () => { sound.netFromView = false; };
  }, [sound]);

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
    const cam = new THREE.PerspectiveCamera(24, 16 / 9, 0.5, 760);
    const stad = buildStadium(scene, {
      clubId: teams.home.clubId,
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
    const h: View3DHandle = { tick: 0, stats, freeze: null, closeUp: null, now: null, panAt: null, introAt: null, probe: { ball: [0, 0, 0], mode: '', cam: [0, 0, 0], fade: 0, latest: 0, pan: -1, intro: null, net: null }, crowd: stad.crowd.stats,
      stadium: { type: stad.type.id, name: stad.type.name, pitch: stad.pitch, kit: stad.kitInfo } };
    if (handle) handle.current = h;
    (window as unknown as { __m3dMatch?: View3DHandle }).__m3dMatch = h;

    let assets: Assets | null = null;
    let director: Director | null = null;
    let ball: BallModel | null = null;
    // Einwurf: Markierung der Stelle, an der der Ball die Seitenlinie überquert hat
    const throwMark = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.46, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }));
    throwMark.rotation.x = -Math.PI / 2;
    throwMark.renderOrder = 1;
    throwMark.visible = false;
    scene.add(throwMark);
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
      // Schiedsrichter (nur Darstellung): führt beim Einlauf die Teams heraus, läuft im Spiel diagonal mit
      if (!built.has(REF_ID)) {
        built.add(REF_ID);
        const type = { ...appearanceFor('referee-' + teams.home.clubId + '-' + teams.away.clubId), sleeves: 'short' as const, socks: 'plain' as const };
        const inst = buildPlayer(assets, type, refereeKit([kits.home, kits.away, gk.home, gk.away]), { number: null });
        scene.add(inst.root);
        sharpen(inst.root);
        director.add(REF_ID, 'home', false, inst, type.height);
      }
    };

    // ---------------- Einstieg ab „Spiel starten“ (intro.ts): aus der Wanduhr, für alle Clients gleich
    /** Wanduhr (ms): Date.now(), im Prüfstand mit eigener Uhr deren Zeit */
    const wallNow = () => (h.now ? h.now() : Date.now());
    let intro: IntroScript | null = null, introKey = '';
    const kickoffAt = new Map<string, [number, number]>();
    let kickoffFrames = -1;
    const introHook = { dt: 0, t: 0, pose: (id: string, out: IntroPose) => !!intro && intro.pose(id, introHook.t, out) };
    /** Einstiegszeit (s) und Gesamtdauer (ms); null = kein Einlauf */
    const introClock = (): { t: number; total: number } | null => {
      const wk = live.current.walkout;
      if (!wk) return null;
      const start = wk.startedAt ?? wk.endsAt - 12000, total = wk.endsAt - start;
      if (h.introAt !== null) return { t: Math.max(0, Math.min(total / 1000, h.introAt)), total };
      const wall = wallNow();
      if (wall >= wk.endsAt) return null;
      return { t: Math.max(0, (wall - start) / 1000), total };
    };
    const ensureIntro = (total: number): IntroScript => {
      // Anstoßpositionen aus dem Serverbild (während des Einlaufs = Aufstellung zum Anstoß)
      if (tl.frames.length !== kickoffFrames) {
        kickoffFrames = tl.frames.length;
        const last = tl.frames[tl.frames.length - 1];
        if (last) for (const pl of last.s.players) kickoffAt.set(pl[0], [pl[1], pl[2]]);
      }
      const key = `${total}|${director?.players.size ?? 0}|${stad.tunnel ? 1 : 0}`;
      if (intro && key === introKey) return intro;
      introKey = key;
      const cast: IntroMember[] = [];
      if (director) for (const c of director.players.values()) { const r = roster.get(c.id); if (r) cast.push({ id: c.id, side: r.side, keeper: r.keeper, shirt: r.shirt }); }
      if (director?.players.has(REF_ID)) cast.push({ id: REF_ID, side: 'home', keeper: false, shirt: 0, referee: true });
      intro = new IntroScript(total, cast, (id) => (id === REF_ID ? REF_KICKOFF : kickoffAt.get(id) ?? null), {
        opening: stad.type.opening, depth: stad.layout.depth, height: stad.layout.height,
        choreo: stad.crowd.choreoFocus(), tunnel: stad.tunnel,
      });
      return intro;
    };
    const introShot: IntroShot = { pos: [0, 0, 0], look: [0, 0, 0], fov: 26 };
    const tvShot: IntroShot = { pos: [0, 0, 0], look: [0, 0, 0], fov: 26 };
    let introNow: { t: number; total: number } | null = null;
    // Netzbewegung: Ball erreicht das Netz (einmal je Torflug)
    let netDone = false;
    // Balltempo der letzten Bilder (m/s): Im Netz bremst die Darstellung den Ball schon ab, die Netzstärke richtet sich
    // daher nach dem Tempo beim Überqueren der Torlinie
    let lineSp = 0;
    const prevBall: [number, number, number] = [PL / 2, PW / 2, 0];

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
      const rem = wk.endsAt - wallNow();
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
    const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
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
        // Ecke: dieselbe erhöhte Fernsehkamera schwenkt an der Seitenlinie entlang zur Ecke – Schütze an der Fahne und
        // Strafraum im Bild; nach der Ausführung folgt sie dem Ball (kein Schnitt auf eine eigene Eckenkamera)
        const cs = director && T >= 0 && !tvIn.focus ? director.staging.cornerShot(T) : null;
        if (cs && cs.w > 0.02) {
          const { flag, spot } = cs.shot;
          let fx = flag[0] + (spot[0] - flag[0]) * 0.55, fy = flag[1] + (spot[1] - flag[1]) * 0.5;
          if (cs.follow > 0) { fx += (bx - fx) * cs.follow * 0.6; fy += (by - fy) * cs.follow * 0.6; }
          tvIn.focus = { x: fx, y: fy, span: CORNER_SPAN };
        }
        const pose = tv.update(tvIn, dt, cam.aspect);
        camPos.set(pose.pos[0], pose.pos[1], pose.pos[2]);
        camLook.set(pose.look[0], pose.look[1], pose.look[2]);
        let fov = pose.fov;
        // Einstieg: Drehbuch-Kamera (Totale, Choreo, Tunnel, Aufstellung), am Ende weich in diese Fernsehkamera
        if (introNow && intro) {
          tvShot.pos[0] = camPos.x + PL / 2; tvShot.pos[1] = camPos.z + PW / 2; tvShot.pos[2] = camPos.y;
          tvShot.look[0] = camLook.x + PL / 2; tvShot.look[1] = camLook.z + PW / 2; tvShot.look[2] = camLook.y;
          tvShot.fov = fov;
          intro.shot(introNow.t, tvShot, introShot);
          camPos.set(introShot.pos[0] - PL / 2, introShot.pos[2], introShot.pos[1] - PW / 2);
          camLook.set(introShot.look[0] - PL / 2, introShot.look[2], introShot.look[1] - PW / 2);
          fov = introShot.fov;
          h.probe.pan = -1;
        } else {
          // ohne Drehbuch (Spieler noch nicht geladen): Schwenk Schrägtotale → Heimtribüne → Fernsehkamera
          const pan = walkoutPan();
          h.probe.pan = pan;
          if (pan >= 0) fov = panTo(pan, camPos, camLook, fov);
        }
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
      // Einstieg: Spieler nach Drehbuch (Director), Kamera nach Drehbuch (updateCamera)
      introNow = introClock();
      if (introNow && director) {
        ensureIntro(introNow.total);
        introHook.dt = dt; introHook.t = introNow.t;
        director.intro = introHook;
        h.probe.intro = { phase: intro!.phase(introNow.t), t: introNow.t, total: introNow.total };
      } else {
        if (director) director.intro = null;
        if (!introNow) { intro = null; introKey = ''; }
        h.probe.intro = introNow ? { phase: 'laden', t: introNow.t, total: introNow.total } : null;
      }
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
        // Ball im Netz: Netzbewegung an der Auftreffstelle (Rückwand/Seiten), einmal je Torflug
        const gd = bs.p[0] < 0 ? -bs.p[0] : bs.p[0] > PL ? bs.p[0] - PL : -1;
        const inGoal = gd > 0.25 && Math.abs(bs.p[1] - PW / 2) < 3.9 && bs.p[2] < 2.6;
        if (inGoal && !netDone && !big) {
          // erster Netzkontakt: Rückwand, Seitennetz oder Dach (die Torlinie selbst löst nichts aus)
          const back = 2.2 - (1.2 * Math.max(0, Math.min(2.44, bs.p[2]))) / 2.44;
          const sp = dt > 0 ? Math.hypot(bs.p[0] - prevBall[0], bs.p[1] - prevBall[1], bs.p[2] - prevBall[2]) / dt : 0;
          lineSp = Math.max(lineSp, sp);
          const side = Math.abs(bs.p[1] - PW / 2) > 3.66 - 0.3, roof = bs.p[2] > 2.44 - 0.3;
          if (gd >= back - 0.45 || ((side || roof) && gd > 0.6) || sp < 1) {
            netDone = true;
            const strength = Math.max(0.25, Math.min(1, lineSp / 25));
            stad.netHit([bs.p[0], bs.p[1], bs.p[2]], strength, now / 1000);
            // Netzgeräusch im selben Bild wie die Netzbewegung (Lautstärke/Stummschaltung über den Mixer)
            if (h.freeze === null) live.current.sound?.netContact(strength);
            h.probe.net = { t: now / 1000, goal: bs.p[0] > PL / 2 ? 1 : 0, strength };
          }
        } else if (!inGoal) netDone = false;
        // Tempo vor der Torlinie merken (gleitend, damit ein einzelnes kurzes Bild nichts verfälscht)
        if (!inGoal && dt > 0) lineSp = big ? 0 : Math.max(lineSp * 0.6, Math.hypot(bs.p[0] - prevBall[0], bs.p[1] - prevBall[1], bs.p[2] - prevBall[2]) / dt);
        prevBall[0] = bs.p[0]; prevBall[1] = bs.p[1]; prevBall[2] = bs.p[2];
        // Einwurfstelle markieren (bis der Ball geworfen ist)
        const rsT = tl.frameAt(T)?.s.restart;
        throwMark.visible = rsT?.kind === 'throw_in' && !big;
        if (rsT && throwMark.visible) throwMark.position.set(rsT.spot[0] - PL / 2, 0.03, (rsT.spot[1] < PW / 2 ? 0 : PW) - PW / 2);
        const pr = h.probe;
        pr.ball[0] = bs.p[0]; pr.ball[1] = bs.p[1]; pr.ball[2] = bs.p[2]; pr.mode = bs.mode; pr.fade = 0; pr.latest = tl.lastTick; pr.flight = bs.flight; pr.T = T;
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
      const wk = live.current.walkout;
      const w0 = wk ? (wk.startedAt ?? wk.endsAt - 12000) : 0;
      // erst Sichtbarkeit (Haupttribüne hinter der Kamera), dann Fans: die Nah-Auswahl sieht so schon den neuen Stand
      stad.cull(cam);
      stad.crowd.update(now / 1000, dt, { walkout: wk && introNow ? { elapsedMs: introNow.t * 1000, totalMs: wk.endsAt - w0 } : null, minute: shown?.s.minute ?? 0, cam });
      stad.update(now / 1000);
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

    // Spieler, Baukasten (Tore aus Blender, Architektur des Stadiontyps) und 3D-Fans gemeinsam laden; fehlen
    // Baukasten oder Fans, bleibt das einfache Stadion (Tore, Zuschauertextur) stehen
    const soft = <T,>(p: Promise<T>) => p.catch((e) => { console.warn(e); return null; });
    // Spieler/Bewegungen: bei einem Netzfehler einmal erneut versuchen, bevor auf 2D umgeschaltet wird
    const players = loadAssets().catch((e) => { console.warn(e); return new Promise<Awaited<ReturnType<typeof loadAssets>>>((res, rej) => setTimeout(() => loadAssets().then(res, rej), 1500)); });
    Promise.all([players, soft(loadKit()), soft(loadFanMeshes())]).then(([a, kit, fans]) => {
      if (disposed) return;
      stad.upgrade(kit, fans);
      sharpen(stad.group);
      assets = a;
      director = new Director(a, tl);
      ball = new BallModel(tl, director);
      (h as View3DHandle & { debug?: unknown }).debug = { director, ball, tl, stad, renderer, cam, clock };
      scene.add(ball.mesh, ball.shadow);
      ensurePlayers();
      // Shader vorab übersetzen (kein Hänger in der ersten Kamerafahrt), dann einblenden
      const show = () => { if (!disposed) setReady(true); };
      renderer.compileAsync(scene, cam).then(show, show);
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
