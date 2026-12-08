/**
 * 3D-Prüfstand (nur Dev-Server): ?view=types (50 Typen), ?view=wing (Flügelangriff), ?view=match (Live-Match),
 * ?view=stadium (Stadioneditor-Modell). Stadion für match/stadium: &d=<Design-JSON>&cap=<Plätze>&att=<Zuschauer>
 */
import * as THREE from 'three';
import { loadAssets } from '../src/match3d/assets';
import { PLAYER_TYPES, keeperKits, teamKit } from '../src/match3d/appearance';
import { buildPlayer } from '../src/match3d/playerModel';
import { clipsForBuild } from '../src/match3d/animation';
import { createElement, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MatchView3D, type View3DHandle } from '../src/match3d/MatchView3D';
import { localMatch } from './localMatch';
import { WING_TEAMS, wingAttackSource } from './wingAttack';
import { Stadium3D } from '../src/match3d/Stadium3D';
import { fanSetup } from '../src/match3d/crowd';
import { TEMPLATES } from '../src/lib/choreo/model';
import type { StadiumDesign } from '../src/lib/matchClient';

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'types';
const designParam = (): StadiumDesign | null => { const d = q.get('d'); return d ? JSON.parse(d) as StadiumDesign : null; };
/** Choreo für ?view=match: &choreo=<Vorlage> (classic, derby, …) oder &choreo=<ChoreoV2-JSON> (z. B. aus dem Editor) */
const choreoParam = () => {
  const c = q.get('choreo');
  if (!c) return null;
  if (c.trim().startsWith('{')) return JSON.parse(c);
  const tpl = TEMPLATES.find((x) => x.key === c);
  return tpl ? tpl.build({ primary: q.get('home') ?? '#c8102e', secondary: '#ffffff', short: 'HEI', tiers: 2, closed: false }) : null;
};
const stadiumParam = () => q.get('d') || q.get('cap') ? {
  name: 'Prüfstadion', capacity: Number(q.get('cap') ?? 25000), attendance: q.get('att') ? Number(q.get('att')) : null, design: designParam() ?? {},
  ...(q.get('choreo') && q.get('view') === 'match' ? { fans: { flags: [], ultras: [], choreo: choreoParam() } } : {}),
} as unknown as import('../src/lib/matchClient').StadiumView : null;
(window as unknown as Record<string, unknown>).__m3d = { ready: false };

/**
 * Nummerierte Übersicht der 50 Spielertypen: ?view=types&side=front|back&gk=0|1&kit=solid|stripes|hoops
 * Jeder Typ in Ruhepose (Idle), eigene Kamera je Feld; Rückseite zeigt die Rückennummer = Typnummer.
 * gk=1: Torwartvariante (eigenes Trikot, Handschuhe) mit der Torwart-Grundhaltung.
 */
async function types() {
  const a = await loadAssets('/models/');
  const W = Number(q.get('w') ?? 2000), H = Number(q.get('h') ?? 1250);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.getElementById('root')!.appendChild(renderer.domElement);
  document.body.style.margin = '0';
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#2b3a2c');
  scene.add(new THREE.HemisphereLight('#ffffff', '#3b4a2a', 1.5));
  const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
  sun.position.set(-6, 14, 12);
  scene.add(sun);
  const pattern = q.get('kit') ?? 'solid';
  const keeper = q.get('gk') === '1';
  const back = q.get('side') === 'back';
  const outfield = teamKit({ color: '#c8102e', colorAlt: '#ffffff', kit: { pattern, primary: '#c8102e', secondary: '#ffffff' } }, '#c8102e');
  const [gkKit] = keeperKits(outfield, teamKit({ color: '#1f4fa0', colorAlt: '#f2f2f2', kit: null }, '#1f4fa0'));
  const cols = 10, rows = 5, sx = 3;
  const roots: THREE.Object3D[] = [];
  const cw = W / cols, ch = H / rows;
  const label = (i: number, text: string) => {
    const d = document.createElement('div');
    d.textContent = text;
    d.style.cssText = `position:absolute;left:${(i % cols) * cw + 6}px;top:${Math.floor(i / cols) * ch + 4}px;color:#f3efe0;font:600 13px system-ui,sans-serif;text-shadow:0 1px 2px #000`;
    document.body.appendChild(d);
  };
  for (let i = 0; i < 50; i++) {
    const t = PLAYER_TYPES[i]!;
    const p = buildPlayer(a, t, keeper ? gkKit! : outfield, { number: i + 1, keeper, gloves: keeper ? '#e9eef2' : undefined });
    p.root.position.set((i % cols) * sx, 0, -Math.floor(i / cols) * sx);
    p.root.rotation.y = back ? Math.PI : 0;
    scene.add(p.root);
    roots.push(p.root);
    const set = clipsForBuild(a, t.build);
    const clip = set.clips.get(keeper ? 'GK_Ready' : 'Idle') ?? set.clips.get('Idle');
    if (clip) { const m = new THREE.AnimationMixer(p.root); m.clipAction(clip).play(); m.setTime(0.4 + (i % 7) * 0.13); }
    const bm = a.meta.builds[t.build]!;
    label(i, `${String(i + 1).padStart(2, '0')} · ${bm.name} · ≈ ${Math.round((bm.head[1] + 0.13) * t.height * 100)} cm`);
  }
  const cam = new THREE.PerspectiveCamera(24, cw / ch, 0.1, 200);
  renderer.setScissorTest(true);
  for (let i = 0; i < 50; i++) {
    const cx = i % cols, cy = Math.floor(i / cols);
    const px = cx * sx, pz = -cy * sx;
    renderer.setViewport(cx * cw, H - (cy + 1) * ch, cw, ch);
    renderer.setScissor(cx * cw, H - (cy + 1) * ch, cw, ch);
    roots.forEach((r, j) => { r.visible = j === i; });
    const d = 4.7;
    cam.position.set(px + 0.8, 1.2, pz + d);
    cam.lookAt(px, 0.86, pz);
    renderer.render(scene, cam);
  }
  (window as unknown as Record<string, unknown>).__m3d = { ready: true };
}

async function clips() {
  const a = await loadAssets('/models/');
  const times = q.get('times')?.split(',').map(Number);
  let names = (q.get('clips') ?? 'Idle,Walk,Jog_Forward,Run,Sprint,GK_Ready,Jockey,Shield,Kick_Soccerball,Kick_Soccerball_M,Soccer_Pass,Soccer_Pass_M,Goalkeeper_Diving_Save,Goalkeeper_Diving_Save_M,Volley,Strike_Foward_Jog').split(',');
  if (times) names = names.flatMap((n) => times.map(() => n));
  const at = q.get('at'); // Zeitpunkt in s, 'contact' oder Bruchteil 'f0.5'
  const W = Number(q.get('w') ?? 1800), H = Number(q.get('h') ?? 700);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H); renderer.setPixelRatio(1);
  document.getElementById('root')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9aa7b4');
  scene.add(new THREE.HemisphereLight('#ffffff', '#3b4a2a', 1.4));
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2); sun.position.set(-6, 14, 10); scene.add(sun);
  const grid = new THREE.GridHelper(40, 40, 0x445544, 0x667766); scene.add(grid);
  const kit = teamKit({ color: '#1f5fa8', colorAlt: '#ffffff', kit: { pattern: 'solid', primary: '#1f5fa8', secondary: '#ffffff' } }, '#1f5fa8');
  const cols = times ? times.length : Math.min(8, names.length), sx = 6;
  const mixers: THREE.AnimationMixer[] = [];
  names.forEach((n, i) => {
    const t = PLAYER_TYPES[(i * 7) % 50]!;
    const p = buildPlayer(a, t, kit, { number: i + 1 });
    p.root.position.set((i % cols - (cols - 1) / 2) * sx, 0, -Math.floor(i / cols) * 3.5);
    p.root.userData.cell = i;
    const yaw = Number(q.get('yaw') ?? 0);
    p.root.rotation.y = yaw;
    scene.add(p.root);
    const set = clipsForBuild(a, t.build);
    const clip = set.clips.get(n);
    if (!clip) { console.warn('fehlt', n); return; }
    const mixer = new THREE.AnimationMixer(p.root);
    const act = mixer.clipAction(clip);
    act.play();
    const meta = set.meta.get(n);
    let time = 0;
    if (times) time = times[i % times.length]! * clip.duration;
    else if (at === 'contact') time = meta?.contacts?.[0]?.t ?? 0;
    else if (at?.startsWith('f')) time = Number(at.slice(1)) * clip.duration;
    else if (at) time = Number(at);
    mixer.setTime(time);
    mixers.push(mixer);
    const label = document.createElement('div');
    label.textContent = n + ' ' + time.toFixed(2) + 's';
    label.style.cssText = `position:absolute;left:${((i % cols) + 0.03) * W / cols}px;top:${Math.floor(i / cols) * (H / Math.ceil(names.length / cols)) + 4}px;color:#111;font:12px sans-serif;background:rgba(255,255,255,.6);padding:1px 3px`;
    document.body.appendChild(label);
  });
  const rows = Math.ceil(names.length / cols);
  const cw = W / cols, ch = H / rows;
  const cam = new THREE.PerspectiveCamera(28, cw / ch, 0.1, 200);
  const side = q.get('side');
  const anim = q.get('anim') === '1';
  const clock = new THREE.Clock();
  renderer.setScissorTest(true);
  const loop = () => {
    if (anim) { const dt = clock.getDelta(); mixers.forEach((m) => m.update(dt)); }
    names.forEach((_, i) => {
      const cx = (i % cols), cy = Math.floor(i / cols);
      const px = (cx - (cols - 1) / 2) * sx, pz = -cy * 3.5;
      renderer.setViewport(cx * cw, H - (cy + 1) * ch, cw, ch);
      renderer.setScissor(cx * cw, H - (cy + 1) * ch, cw, ch);
      const d = 4.6;
      if (side === 'front') cam.position.set(px, 1.3, pz + d);
      else if (side === 'side') cam.position.set(px + d, 1.3, pz);
      else cam.position.set(px + d * 0.7, 1.8, pz + d * 0.7);
      cam.lookAt(px, 0.85, pz);
      renderer.render(scene, cam);
    });
    if (anim) requestAnimationFrame(loop);
  };
  loop();
  (window as unknown as Record<string, unknown>).__m3d = { ready: true };
}

/**
 * Live-Match mit lokaler Engine und Presenter des Match-Servers:
 * ?view=match&seed=…&start=<tick>&tempo=1&cam=tv&slow=1&rec=1&intro=<s>
 * rec=1: eigene Uhr – __m3d.rec.step(ms) setzt Uhr, Presenter und Darstellung weiter (Aufnahme Bild für Bild).
 * intro=<s>: Einstieg wie nach „Spiel starten“ (Einlauf dieser Länge, Partie steht bis zum Anpfiff); mit rec=1 startet
 * ihn __m3d.startIntro(ms) auf der eigenen Uhr.
 */
function matchView() {
  const rec = q.get('rec') === '1';
  const vclock = { t: 0 };
  const lm = localMatch(q.get('seed') ?? 'm3d-1', { start: Number(q.get('start') ?? 0), tempo: Number(q.get('tempo') ?? 1), clock: rec ? () => vclock.t : undefined });
  const handle: { current: View3DHandle | null } = { current: null };
  if (q.get('paused') === '1') lm.source.paused = true;
  // Einstieg (Einlauf): Partie steht bis zum Anpfiff, Uhr wie im Spiel (Date.now) bzw. eigene Uhr (Aufnahme)
  let walkout: { startedAt: number; endsAt: number } | null = null;
  let setWalkout: ((w: typeof walkout) => void) | null = null;
  const startIntro = (ms: number) => {
    const t0 = rec ? vclock.t : Date.now();
    walkout = { startedAt: t0, endsAt: t0 + ms };
    lm.source.paused = true;
    setWalkout?.(walkout);
  };
  const introTick = (now: number) => {
    if (walkout && now >= walkout.endsAt) { walkout = null; lm.source.paused = false; setWalkout?.(null); }
  };
  const recApi = {
    get t() { return vclock.t; },
    /** Uhr um ms weiter, Presenter pumpen; das nächste Bild rendert zu dieser Zeit */
    step(ms: number) { vclock.t += ms; introTick(vclock.t); lm.pump(); },
  };
  // ?tape=<url>: aufgezeichnete Serverbilder (gleiche Partie, gleiche Ankunftszeiten) statt der lokalen Engine abspielen –
  // für Vorher/Nachher-Vergleiche der Darstellung mit identischem Ablauf
  const tapeUrl = q.get('tape');
  if (tapeUrl) {
    const tape = { frames: [] as Array<{ at: number; s: unknown; scene: number }>, events: [] as Array<{ tick: number }>, i: 0, ready: false, base: null as number | null };
    void fetch(tapeUrl).then((r) => r.json()).then((j) => {
      tape.frames = j.frames; tape.events = j.events ?? []; tape.ready = true;
      const h = lm.source.history as unknown as Array<{ at: number; s: unknown; scene: number }>;
      h.length = 0; h.push({ ...tape.frames[0]!, at: rec ? vclock.t : performance.now() }); tape.i = 1;
    });
    lm.pump = () => {
      if (!tape.ready || lm.source.paused) return;
      const now = rec ? vclock.t : performance.now();
      if (tape.base === null) tape.base = now - tape.frames[0]!.at;
      const h = lm.source.history as unknown as Array<{ at: number; s: { tick: number }; scene: number }>;
      while (tape.i < tape.frames.length && tape.frames[tape.i]!.at + tape.base <= now) { const f = tape.frames[tape.i++]!; h.push({ ...f, at: f.at + tape.base } as never); }
      const last = h[h.length - 1]?.s.tick ?? 0;
      lm.events = tape.events.filter((e) => e.tick <= last) as never;
    };
    if (!rec) setInterval(() => lm.pump(), 25);
  }
  (window as unknown as Record<string, unknown>).__m3d = { ready: true, handle, engine: lm.engine, source: lm.source, lm, rec: rec ? recApi : null, startIntro };
  const introParam = Number(q.get('intro') ?? 0);
  if (introParam > 0 && !rec) lm.source.paused = true;
  const W = Number(q.get('w') ?? 1280), H = Number(q.get('h') ?? 720);
  // einmal erzeugen: ein neues Objekt je Render würde die 3D-Ansicht neu aufbauen
  const stadium = stadiumParam();
  // ?club=<id>: Heimverein (Rasenprofil, Stadiontyp) – wie ein anderes Heimstadion
  const club = q.get('club');
  const teams = club ? { ...lm.teams, home: { ...lm.teams.home, clubId: club } } : lm.teams;
  function App() {
    const [, force] = useState(0);
    const [wk, setWk] = useState(walkout);
    setWalkout = setWk;
    useEffect(() => { const t = setInterval(() => force((x) => x + 1), 500); return () => clearInterval(t); }, []);
    // ohne eigene Uhr: Einstieg beginnt, sobald Spieler und Stadion geladen sind; Anpfiff nach Wanduhr
    useEffect(() => {
      if (rec || !(introParam > 0)) return;
      let started = false;
      const t = setInterval(() => {
        if (!started && handle.current && handle.current.stats.players >= 22) { started = true; startIntro(introParam * 1000); }
        introTick(Date.now());
      }, 50);
      return () => clearInterval(t);
    }, []);
    useEffect(() => { if (rec) { const t = setInterval(() => { if (handle.current && !handle.current.now) handle.current.now = () => vclock.t; }, 20); return () => clearInterval(t); } }, []);
    const st = handle.current?.stats;
    return createElement('div', { style: { position: 'relative', width: W, height: H } },
      createElement(MatchView3D, { source: lm.source, teams, homeColor: lm.teams.home.color, awayColor: lm.teams.away.color, handle,
        slow: Number(q.get('slow') ?? 1), camera: (q.get('cam') ?? 'tv') as 'tv', events: () => lm.events, stadium, walkout: wk }),
      q.get('hud') === '0' ? null : createElement('div', { 'data-testid': 'hud', style: { position: 'absolute', left: 8, top: 8, color: '#fff', font: '12px monospace', background: 'rgba(0,0,0,.45)', padding: '2px 6px' } },
        st ? `tick ${st.tick.toFixed(1)} · ${st.fps} fps · ${st.players} Spieler · ${st.drawCalls} Draws · ${Math.round(st.triangles / 1000)}k Dreiecke · ${st.tps} Ticks/s` : '…'));
  }
  createRoot(document.getElementById('root')!).render(createElement(App));
}

/** Flügelangriff (Szenario): ?view=wing&tempo=1|0.25&loop=1&cam=tv|high|behind&hud=1 */
function wingView() {
  const src = wingAttackSource({ tempo: Number(q.get('tempo') ?? 1), loop: q.get('loop') !== '0' });
  if (q.get('all') === '1') { src.paused = true; src.showAll(); }
  const handle: { current: View3DHandle | null } = { current: null };
  (window as unknown as Record<string, unknown>).__m3d = { ready: true, handle, source: src };
  const W = Number(q.get('w') ?? 1280), H = Number(q.get('h') ?? 720);
  function App() {
    const [, force] = useState(0);
    useEffect(() => { const t = setInterval(() => force((x) => x + 1), 250); return () => clearInterval(t); }, []);
    const st = handle.current?.stats;
    const tick = st ? Math.max(0, st.tick - src.offset) : 0;
    return createElement('div', { style: { position: 'relative', width: W, height: H } },
      createElement(MatchView3D, { source: src, teams: WING_TEAMS, homeColor: WING_TEAMS.home.color, awayColor: WING_TEAMS.away.color, handle,
        camera: (q.get('cam') ?? 'tv') as 'tv' }),
      q.get('hud') === '0' ? null : createElement('div', { 'data-testid': 'hud', style: { position: 'absolute', left: 8, top: 8, color: '#fff', font: '13px monospace', background: 'rgba(0,0,0,.5)', padding: '3px 8px' } },
        `Flügelangriff · ${(tick / 10).toFixed(1)} s · Tempo ${src.tempo}×${st ? ` · ${st.fps} fps` : ''}`));
  }
  createRoot(document.getElementById('root')!).render(createElement(App));
}

/**
 * Stadioneditor-Modell (gleicher Bau wie im Spiel): ?view=stadium&d=<Design-JSON>&cap=25000&fill=0.8&w=1280&h=720
 * __m3d.stadium: Layout (Sitze, Reihen), __m3d.camera/render: Kamera für Ansichten
 */
function stadiumView() {
  const W = Number(q.get('w') ?? 1280), H = Number(q.get('h') ?? 720);
  const api: Record<string, unknown> = { ready: false };
  (window as unknown as Record<string, unknown>).__m3d = api;
  const design = designParam() ?? {};
  const homeColor = q.get('home') ?? '#c8102e', awayColor = q.get('away') ?? '#1d4ed8';
  // fans=1: Fankultur wie im Spiel (automatische Fahnen/Ultras beider Vereine, Derby-Choreo mit Zaunbanner)
  const fans = q.get('fans') ? (() => {
    const t = (id: string, name: string, short: string, color: string, alt: string) => ({ clubId: id, name, shortName: short, color, colorAlt: alt, control: 'ai' as const });
    const f = fanSetup(null, { home: t('c0ffee00-0000-4000-8000-000000000001', 'SV Rotweiß', 'SVR', homeColor, '#ffffff'), away: t('c0ffee00-0000-4000-8000-000000000002', 'Blau-Gelb 04', 'BG04', awayColor, '#facc15') }, awayColor);
    const tpl = TEMPLATES.find((x) => x.key === (q.get('choreo') ?? 'derby'))!;
    f.choreo = tpl.build({ primary: homeColor, secondary: '#ffffff', short: 'SVR', tiers: 2, closed: false });
    f.important = true;
    return f;
  })() : null;
  function App() {
    return createElement(Stadium3D, {
      design, capacity: Number(q.get('cap') ?? 25000), fill: Number(q.get('fill') ?? 0.8), homeColor, awayColor, fans,
      className: 'stadium3d', onStadium: (st, a) => {
        api.stadium = st; api.layout = st.layout; api.camera = a.camera; api.render = a.render; api.crowd = st.crowd; api.ready = true;
        // Prüfstand: Zeitpunkt setzen (Sekunden, Einlauf-ms oder null, Minute) und neu zeichnen
        api.at = (t: number, walkMs: number | null, minute = 0) => { st.crowd.update(t, 0.016, { walkout: walkMs === null ? null : { elapsedMs: walkMs, totalMs: 60000 }, minute }); a.render(); };
      },
    });
  }
  const root = document.getElementById('root')!;
  root.style.width = `${W}px`; root.style.height = `${H}px`;
  const box = document.createElement('div'); box.style.width = `${W}px`; box.style.height = `${H}px`; root.appendChild(box);
  createRoot(box).render(createElement('div', { style: { width: W, height: H } }, createElement(App)));
}

if (view === 'stadium') stadiumView();
if (view === 'types') void types();
if (view === 'wing') wingView();
if (view === 'match') matchView();
if (view === 'clips') void clips();
