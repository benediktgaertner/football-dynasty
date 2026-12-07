/**
 * 3D-Zuschauer: jeder besetzte Platz ist ein Fan (Kopf, Rumpf, Arme, Kleidung in Vereins- oder Alltagsfarben).
 *
 * Modelle aus Blender (scripts/blender/build_fans.py → fans.glb): vier Detailstufen (LOD0–LOD3), sitzend mit Formschlüssel
 * „Stehen“. Gezeichnet wird mit Instanzen (ein Zeichenaufruf je Tribünenabschnitt, Abschnitte außerhalb des Bildes
 * entfallen); die Bewegung entsteht im Vertex-Shader: Sitzen/Stehen, Klatschen, Arme hoch und Springen bei Toren
 * (zeitversetzt), Schals beim Einlauf, Choreo-Karten über dem Kopf (Farbe je Fan aus dem Choreo-Bild), Fahnen- und
 * Spruchbandträger. Nahe Fans (Einlauf, Kamerafahrt) bekommen alle 0,3 s das feine Modell (LOD0), die übrigen je nach
 * Entfernung das grobe (LOD1), das weite (LOD2) oder das sehr weite (LOD3, Luftbild).
 *
 * Leistung (volles Großstadion, ~80.000 Fans): grobes Modell ≈ 90 Dreiecke, rund 50 Zeichenaufrufe, keine Schatten,
 * pro Bild nur Uniforms – Instanzdaten werden einmal hochgeladen (Kartenfarben nur bei einem Choreo-Wechsel).
 */
import { modelUrl } from './modelUrl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CrowdPlan, Span } from './crowdPlan';
import type { StadiumLayout, StandSection } from './stadiumLayout';

const PL = 105, PW = 68;
/** Sitzbreite (m) – wie stadiumLayout (2 Plätze je Meter) */
const SEAT_W = 0.5;
/** Fans näher als dieser Abstand (m) zur Kamera bekommen das feine Modell */
const NEAR_R = 40;
/** weite Stufe (LOD2) ab dieser Entfernung, umgerechnet auf ein 40°-Bildfeld (Teleobjektiv ⇒ später) */
const FAR_D = 85;
/** sehr weit (Luftbild): nur Rumpf, Kopf, Schal/Karte (LOD3) */
const TINY_D = 150;
const NEAR_MAX = 3000;
/** Abschnittslänge entlang der Tribünenfront (m) für die Sichtbarkeitsprüfung */
const CHUNK_M = 24;
export const MAX_SECTIONS = 32;

export interface FanMeshes { lod0: THREE.BufferGeometry; lod1: THREE.BufferGeometry; lod2: THREE.BufferGeometry | null; lod3: THREE.BufferGeometry | null }

let cache: Promise<FanMeshes> | null = null;
/** fans.glb einmal laden (geteilt zwischen Spiel und Editor) */
export function loadFanMeshes(base = '/models/'): Promise<FanMeshes> {
  if (cache) return cache;
  cache = new GLTFLoader().loadAsync(modelUrl(base, 'fans.glb')).then((g) => {
    const get = (name: string) => {
      let mesh: THREE.Mesh | null = null;
      g.scene.traverse((o) => { if (!mesh && (o as THREE.Mesh).isMesh && (o.name === name || o.parent?.name === name)) mesh = o as THREE.Mesh; });
      if (!mesh) throw new Error(`${name} fehlt in fans.glb`);
      return prepare((mesh as THREE.Mesh).geometry);
    };
    const opt = (name: string) => { try { return get(name); } catch { return null; } };
    return { lod0: get('Fan_LOD0'), lod1: get('Fan_LOD1'), lod2: opt('Fan_LOD2'), lod3: opt('Fan_LOD3') };
  });
  cache.catch(() => { cache = null; });
  return cache;
}

/** Vertexfarbe → aPart, Formschlüssel „Stehen“ → aStand (eigene Attribute, kein three-Morphing je Objekt) */
function prepare(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', src.getAttribute('position'));
  g.setAttribute('normal', src.getAttribute('normal'));
  const col = src.getAttribute('color');
  if (!col) throw new Error('fans.glb ohne Vertexfarben');
  g.setAttribute('aPart', col);
  const m = src.morphAttributes.position?.[0];
  const n = src.getAttribute('position').count;
  const d = new Float32Array(n * 3);
  if (m) {
    for (let i = 0; i < n; i++) {
      const rel = src.morphTargetsRelative;
      d[i * 3] = m.getX(i) - (rel ? 0 : src.getAttribute('position').getX(i));
      d[i * 3 + 1] = m.getY(i) - (rel ? 0 : src.getAttribute('position').getY(i));
      d[i * 3 + 2] = m.getZ(i) - (rel ? 0 : src.getAttribute('position').getZ(i));
    }
  }
  g.setAttribute('aStand', new THREE.BufferAttribute(d, 3));
  if (src.index) g.setIndex(src.index);
  return g;
}

/** Zuordnung je Fan: 0 Heimfan, 1 Gästeblock, 2 neutral/gemischt; +4 = Ultras */
export type FanGroup = 0 | 1 | 2 | 4;
export interface FanPalettes { home: string[]; mixed: string[]; away: string[] }

export interface Fans3DOptions {
  layout: StadiumLayout;
  plan: CrowdPlan;
  palettes: FanPalettes;
  meshes: FanMeshes;
  /** Fahnenträger: Platz der Fahne (Rang, Anteil, Reihe) und Gruppe (Sichtbarkeit) */
  flags: Array<{ s: StandSection; f: number; row: number; group: string }>;
  /** Spruchbänder mit Trägern (erste Reihe hält das Band): Rang, Bereich und Gruppe */
  banners: Array<{ s: StandSection; f0: number; f1: number; group: string }>;
  /** freie Plätze (Treppen, Mundlöcher, Tunnel) */
  gaps?: Array<{ section: string; f0: number; f1: number; r0: number; r1: number }>;
  reduced?: boolean;
}

export interface Fans3D {
  group: THREE.Group;
  /** gezeichnete Fans */
  count: number;
  /** Zeichenobjekte je Rang (Haupttribüne bei der TV-Kamera ausblenden) */
  objectsOf(sectionId: string): THREE.Object3D[];
  /** Choreo-Karten eines Rangs: Bild (RGBA) über den Bereich, null = keine Karten */
  setCards(sectionId: string, img: { data: Uint8ClampedArray; w: number; h: number; flip: boolean } | null, span: Span | null): void;
  /** Reveal/Sichtbarkeit je Rang: alpha, Blockfahne (1) oder Karten (0), Fortschritt, Modus (wie Sitzshader) */
  setChoreoFx(sectionId: string, span: Span | null, fx: [number, number, number, number]): void;
  /** sichtbare Gruppen (Fahnen-/Spruchbandträger heben dann die Arme) */
  setGroups(visible: (g: string) => boolean): void;
  /** Hand des Fahnenträgers k (Weltkoordinaten, Fahnenstab-Ansatz) oder null */
  flagAnchor(k: number): THREE.Vector3 | null;
  update(t: number, cam: THREE.Camera, mood: { home: number; away: number; goalHome: number; goalAway: number; walkout: boolean }): void;
  /** Prüfstand: Fans mit feinem Modell */
  nearCount(): number;
  /** Fans in der weiten bzw. sehr weiten Stufe (LOD2/LOD3) */
  farCount(): number;
  dispose(): void;
}

const rngOf = (seed: number) => { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
const hash2 = (a: number, b: number, seed: number) => { const x = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453; return x - Math.floor(x); };

interface Chunk { sec: number; start: number; count: number; center: THREE.Vector3; radius: number; mesh: THREE.Mesh | null; main: boolean; id: string;
  /** Geometrie je Stufe (mittel, weit) mit denselben Instanzdaten; far = weite Stufe aktiv */
  geo?: Array<THREE.BufferGeometry | null>; level?: number }

const VERT_HEAD = /* glsl */`
attribute vec4 aPart; attribute vec3 aStand;
attribute vec4 aOffYaw; attribute vec4 aLook; attribute vec4 aInfo; attribute vec4 aCard;
uniform float uTime; uniform vec4 uMood; uniform vec4 uAct;
uniform vec3 uPartCam; uniform float uNearR; uniform float uIsNear;
uniform vec4 uChSpan[${MAX_SECTIONS}]; uniform vec4 uChFx[${MAX_SECTIONS}];
varying vec3 vFanCol;
vec3 fdRotX(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
vec3 fdRotY(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
vec3 fdRotZ(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(c * v.x - s * v.y, s * v.x + c * v.y, v.z); }
float fdH1(float x){ return fract(sin(x * 91.3458) * 47453.5453); }
const vec3 SKIN0 = vec3(0.95, 0.79, 0.65); const vec3 SKIN1 = vec3(0.88, 0.67, 0.52); const vec3 SKIN2 = vec3(0.78, 0.55, 0.39);
const vec3 SKIN3 = vec3(0.55, 0.35, 0.23); const vec3 SKIN4 = vec3(0.37, 0.23, 0.15);
// Paletten in sRGB, Ausgabe linear (Material rechnet linear)
vec3 fdLin(vec3 c){ return pow(c, vec3(2.2)); }
vec3 fdSkin(float r){ return fdLin(r < 0.3 ? SKIN0 : r < 0.55 ? SKIN1 : r < 0.75 ? SKIN2 : r < 0.9 ? SKIN3 : SKIN4); }
vec3 fdHair(float r){ return fdLin(r < 0.35 ? vec3(0.16, 0.11, 0.07) : r < 0.6 ? vec3(0.06, 0.05, 0.05) : r < 0.75 ? vec3(0.55, 0.42, 0.25) : r < 0.88 ? vec3(0.5, 0.5, 0.52) : vec3(0.32, 0.2, 0.12)); }
vec3 fdPants(float r){ return fdLin(r < 0.45 ? vec3(0.16, 0.2, 0.3) : r < 0.75 ? vec3(0.08, 0.08, 0.09) : r < 0.9 ? vec3(0.42, 0.38, 0.3) : vec3(0.3, 0.32, 0.35)); }
`;

const VERT_BODY = /* glsl */`
{
  float r = aInfo.w;               // Zufallswert je Fan
  int si = int(aLook.w + 0.5);
  float grp = aInfo.x;             // 0 Heim, 1 Gäste, 2 neutral, +4 Ultras
  bool ultra = grp > 3.5; float g = ultra ? grp - 4.0 : grp;
  bool away = g > 0.5 && g < 1.5;
  float ex = away ? uMood.y : (g > 1.5 ? uMood.x * 0.75 : uMood.x);
  float goal = away ? uMood.w : uMood.z;
  if (g > 1.5) goal *= 0.8;
  float tg = (1.0 - goal) * 9.0;   // Sekunden seit dem Tor (goal klingt in 9 s ab)
  float delay = 0.08 + r * 0.6, hold = 4.5 + fract(r * 7.3) * 3.0;
  float cheer = goal > 0.0 ? clamp((tg - delay) / 0.35, 0.0, 1.0) * clamp((hold - tg) / 0.8, 0.0, 1.0) : 0.0;
  float walk = uAct.x;
  // Choreo: Karten im eigenen Bereich (zeitversetztes Aufdecken wie im Sitzshader)
  vec4 sp = uChSpan[si], fx = uChFx[si];
  bool inSp = sp.x >= 0.0 && aInfo.y >= sp.x && aInfo.y <= sp.y && aInfo.z >= sp.z && aInfo.z < sp.w;
  float card = 0.0, under = 0.0;
  if (fx.x > 0.0 && inSp) {
    vec2 cuv = vec2((aInfo.y - sp.x) / max(1e-4, sp.y - sp.x), (aInfo.z - sp.z) / max(1.0, sp.w - sp.z));
    float key = fx.w < 0.5 ? 0.0 : fx.w < 1.5 ? cuv.x : fx.w < 2.5 ? 1.0 - cuv.y : cuv.y;
    float shown = step(key, fx.z * 1.05) * step(r * 0.999, fx.x);
    if (fx.y > 0.5) under = shown; else card = shown * step(0.5, aCard.w) * step(aCard.w, 1.5);
  }
  float carrier = aCard.w > 1.5 ? aCard.w : 0.0;   // 2 Fahne, 3 Spruchband
  // Stehen: Ultras und Gäste immer, beim Einlauf die Heimseite (Schalparade), bei Toren alle der Seite, Karten/Träger
  float scarf = walk * step(g, 0.5) * step(r, ultra ? 1.0 : 0.72);
  float stand = max(max(ultra || away ? 1.0 : 0.0, cheer), max(max(card, scarf), step(1.5, carrier)));
  if (g > 1.5 && walk > 0.5) stand = max(stand, step(r, 0.35));
  // Arme: Torjubel hoch (winken), Karte/Schal über dem Kopf, Klatschen (zeitversetzte Phasen), Träger
  float t = uTime;
  float clapOn = step(fract(t / 13.0 + r * 3.7), 0.18 + 0.5 * ex) * step(r, 0.25 + 0.7 * ex);
  if (ultra) clapOn = max(clapOn, step(0.4, fract(t / 9.0 + r * 1.3)));
  float aL = 0.0, aR = 0.0, bL = 0.0, bR = 0.0;
  // Klatschen vor der Brust (starre Arme: schräg nach vorn-unten, Hände treffen sich vor dem Körper)
  if (clapOn > 0.5) { aL = aR = 0.82 + 0.1 * sin(r * 20.0); float k = 0.5 + 0.5 * sin(t * 13.8 + r * 6.28); bL = -(0.42 + 0.2 * k); bR = 0.42 + 0.2 * k; }
  // Spruchband am Zaun: Hände an der Oberkante vor dem Körper
  if (carrier > 2.5) { aL = aR = 0.6; bL = -0.05; bR = 0.05; }
  else if (carrier > 1.5) { aR = 2.75 + 0.15 * sin(t * 2.0 + r * 9.0); aL = 1.3; }
  if (scarf > 0.5) { aL = aR = 2.55 + 0.08 * sin(t * 1.7 + r * 9.0); bL = 0.28; bR = -0.28; }
  if (card > 0.5) { aL = aR = 2.45; bL = 0.25; bR = -0.25; }
  // Ruhehaltung je Fan: Arme verschränkt, Hände in den Taschen, ein Arm angewinkelt (Becher) – sonst hängend
  float pose = fract(r * 5.31);
  if (aL == 0.0 && aR == 0.0 && card < 0.5 && scarf < 0.5 && carrier < 1.5) {
    if (pose < 0.24) { aL = aR = 0.8; bL = -0.62; bR = 0.62; }
    else if (pose < 0.38) { aL = aR = -0.14; bL = 0.12; bR = -0.12; }
    else if (pose < 0.5) { aR = 0.95; bR = 0.35; }
    else { aL = 0.08 * fract(r * 2.9); aR = 0.08 * fract(r * 4.1); }
  }
  if (cheer > 0.0) { float w = 2.7 + 0.35 * sin(t * 7.0 + r * 12.0); aL = mix(aL, w, cheer); aR = mix(aR, w - 0.15 * sin(t * 5.0 + r), cheer); bL = mix(bL, 0.25, cheer); bR = mix(bR, -0.25, cheer); }
  // Springen (Tor, Ultras im Takt)
  float jump = cheer * step(r, 0.75) * abs(sin((tg * 1.9 + r * 3.0) * 3.14159)) * 0.3;
  if (ultra && walk < 0.5) jump += 0.06 * max(0.0, sin(t * 12.6 + r * 2.0)) * step(0.5, ex);
  float part = aPart.x, armId = aPart.y, prop = aPart.z;
  // Statur je Fan (Größe, Breite) – keine Reihe aus Klonen
  float hs = 0.93 + 0.14 * fdH1(r * 13.1), ws = 0.92 + 0.18 * fdH1(r * 7.7);
  vec3 p = (position + aStand * stand) * vec3(ws, hs, ws);
  vec3 nrm = objectNormal;
  float shY = (mix(1.05, 1.42, stand) - 0.04) * hs;
  if (armId > 0.25) {
    bool left = armId < 0.75;
    vec3 piv = vec3(left ? 0.22 * ws : -0.22 * ws, shY, 0.0);
    float a = left ? aL : aR, b = left ? bL : bR;
    vec3 v = fdRotY(fdRotX(p - piv, -a), b);
    p = piv + v;
    nrm = fdRotY(fdRotX(nrm, -a), b);
  }
  // Requisiten: Schal/Karte nur in Benutzung, sonst unsichtbar (auf die Schulter zusammengezogen)
  if (prop > 0.25) {
    bool isCard = prop > 0.75;
    float use = isCard ? card : scarf;
    vec3 c = vec3(0.0, shY + (isCard ? 0.6 : 0.62), 0.1);
    if (isCard) p = c + (p - c) * vec3(1.15, 1.45, 1.0) + vec3(0.0, 0.08, 0.0);
    p = mix(vec3(0.0, shY, 0.0), p, use);
  }
  // Oberkörper leicht vorgebeugt (stehend und bei Spannung stärker), Gewicht verlagern (stehend)
  float hipY = mix(0.47, 0.92, stand) * hs;
  float lean = (0.03 + 0.09 * fract(r * 11.3)) * mix(0.5, 1.0, stand) + 0.07 * ex * stand;
  if (p.y > hipY) { vec3 hv = vec3(0.0, hipY, 0.0); p = hv + fdRotX(p - hv, lean); nrm = fdRotX(nrm, lean); }
  float sway = stand * 0.045 * sin(t * (0.45 + 0.35 * fract(r * 3.1)) + r * 40.0);
  p = fdRotZ(p, sway); nrm = fdRotZ(nrm, sway);
  p.y += jump;
  // Farbe
  vec3 col = aLook.rgb;
  if (part > 0.15 && part < 0.35) col = (p.y > shY + 0.3 && armId < 0.25) ? fdHair(fract(r * 31.7)) : fdSkin(fract(r * 17.3));
  else if (part > 0.4 && part < 0.6) col = fdPants(fract(r * 53.1));
  else if (part > 0.7 && part < 0.8) col = fdHair(fract(r * 31.7));
  else if (part > 0.85 && part < 0.95) col = vec3(0.013);
  else if (part > 0.95) col = prop > 0.75 ? aCard.rgb : (fract(position.x * 4.0 + 0.5) < 0.5 ? aLook.rgb : vec3(0.9));
  vFanCol = col;
  // fern: nahe Fans zeichnet das feine Modell
  vec3 wp = aOffYaw.xyz;
  float hide = (uIsNear < 0.5 && distance(wp, uPartCam) < uNearR) ? 1.0 : 0.0;
  hide = max(hide, under);
  vec3 q = fdRotY(p, aOffYaw.w);
  transformed = hide > 0.5 ? vec3(0.0, -50.0, 0.0) : q + wp;
  objectNormal = fdRotY(nrm, aOffYaw.w);
}
`;

export function buildFans3D(o: Fans3DOptions): Fans3D {
  const { layout, plan } = o;
  const group = new THREE.Group();
  group.name = 'crowd:fans3d';
  const secIndex = new Map<string, number>();
  layout.sections.forEach((s, i) => secIndex.set(s.id, Math.min(MAX_SECTIONS - 1, i)));

  // ---------------- Plätze erzeugen (gleiche Verteilung wie der Plan: Füllgrad, Blockstreuung, Gästeblock, Ultras)
  const offYaw: number[] = [], look: number[] = [], info: number[] = [];
  const chunks: Chunk[] = [];
  const fanSec: number[] = [];
  const col = new THREE.Color();
  const pals = {
    home: o.palettes.home.map((c) => col.set(c).clone()),
    mixed: o.palettes.mixed.map((c) => col.set(c).clone()),
    away: o.palettes.away.map((c) => col.set(c).clone()),
  };
  const NEUTRAL = ['#2b2d31', '#e9e9e6', '#3d4f6b', '#7c8590', '#5b3b2c', '#a33b32', '#2e5a3c'].map((c) => new THREE.Color(c));
  const inSpan = (sp: Span | null, f: number, row: number) => !!sp && f >= sp.f0 && f <= sp.f1 && row >= sp.r0 && row < sp.r1;
  for (const s of layout.sections) {
    const sc = plan.sections[s.id];
    if (!sc) continue;
    const si = secIndex.get(s.id)!;
    const rnd = rngOf(Math.round(sc.seed * 1000) + si * 7919 + 17);
    const isMain = s.side === 'main' || s.side.startsWith('corner:main');
    const myGaps = (o.gaps ?? []).filter((g) => g.section === s.id);
    let chunkOf: Chunk[] = [];
    for (let row = 0; row < s.rows; row++) {
      const d = s.setback + (row + 0.62) * s.rowDepth;
      const pts = s.path.map((p, i) => [p[0] + s.normals[i]![0] * d, p[1] + s.normals[i]![1] * d] as [number, number]);
      const segL: number[] = [0];
      for (let i = 1; i < pts.length; i++) segL.push(segL[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
      const L = segL[segL.length - 1]!;
      const n = Math.floor(L / SEAT_W);
      if (n < 1) continue;
      // Boden unter den Füßen: Rampe etwas vor dem Sitz
      const h = s.base + (row + 0.245) * s.rise;
      const nChunks = Math.max(1, Math.round(L / CHUNK_M));
      if (!chunkOf.length) chunkOf = Array.from({ length: nChunks }, (_, k) => ({ sec: si, start: -1, count: 0, center: new THREE.Vector3(), radius: 0, mesh: null, main: isMain, id: `${s.id}:${k}` }));
      let seg = 1;
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n;
        const at = f * L;
        while (seg < pts.length - 1 && segL[seg]! < at) seg++;
        const a = pts[seg - 1]!, b = pts[seg]!, u = (at - segL[seg - 1]!) / Math.max(1e-6, segL[seg]! - segL[seg - 1]!);
        const na = s.normals[seg - 1]!, nb = s.normals[seg]!;
        let nx = na[0] + (nb[0] - na[0]) * u, ny = na[1] + (nb[1] - na[1]) * u;
        const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        // Belegung wie der Zuschauer-Shader: Block 12 Plätze × 9 Reihen streut um den Füllgrad
        const col12 = Math.floor((f * L) / SEAT_W);
        const blk = hash2(Math.floor(col12 / 12), Math.floor(row / 9), sc.seed);
        let fill = sc.fill + (blk - 0.5) * 2 * sc.spread + (0.5 - row / Math.max(1, s.rows)) * sc.spread * 0.8;
        const aw = inSpan(sc.away, f, row), ul = inSpan(sc.ultra, f, row);
        if (aw) fill = sc.awayFill;
        if (ul) fill = 1;
        const r = rnd();
        if (r >= fill) continue;
        if (myGaps.length && myGaps.some((g) => f >= g.f0 && f <= g.f1 && row + 0.5 >= g.r0 && row + 0.5 <= g.r1)) continue;
        // nicht exakt auf der Sitzmitte: etwas seitlich und vor/zurück (keine Reihe wie mit dem Lineal gezogen)
        const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, jt = (rnd() - 0.5) * 0.12, jn = (rnd() - 0.5) * 0.08;
        const x = a[0] + (b[0] - a[0]) * u + ((b[0] - a[0]) / tl) * jt + nx * jn - PL / 2, z = a[1] + (b[1] - a[1]) * u + ((b[1] - a[1]) / tl) * jt + ny * jn - PW / 2;
        // Blick zum Spielfeld (gegen die Tribünennormale), leicht gestreut
        const yaw = Math.atan2(-nx, -ny) + (rnd() - 0.5) * 0.35;
        const grp: FanGroup = aw ? 1 : ul ? 4 : sc.palette === 'home' ? 0 : 2;
        const pal = aw ? pals.away : sc.palette === 'home' || ul ? pals.home : pals.mixed;
        const pr = rnd();
        const shirt = pal.length && pr < (aw || ul ? 0.88 : sc.palette === 'home' ? 0.72 : 0.42) ? pal[Math.floor(rnd() * pal.length)]! : NEUTRAL[Math.floor(rnd() * NEUTRAL.length)]!;
        const k = Math.min(chunkOf.length - 1, Math.floor(f * chunkOf.length));
        const ch = chunkOf[k]!;
        // Fans je Abschnitt zusammenhängend: erst sammeln, unten umsortieren
        fanSec.push(si);
        offYaw.push(x, h, z, yaw);
        look.push(shirt.r, shirt.g, shirt.b, si);
        info.push(grp, f, row, rnd());
        (ch as Chunk & { list?: number[] }).list ??= [];
        (ch as Chunk & { list?: number[] }).list!.push(fanSec.length - 1);
      }
    }
    chunks.push(...chunkOf.filter((c) => ((c as Chunk & { list?: number[] }).list?.length ?? 0) > 0));
  }
  const total = fanSec.length;
  // Umsortieren: Fans eines Abschnitts liegen hintereinander (ein Zeichenaufruf je Abschnitt)
  const order: number[] = [];
  for (const c of chunks) {
    const list = (c as Chunk & { list?: number[] }).list!;
    c.start = order.length; c.count = list.length;
    order.push(...list);
  }
  const aOffYaw = new Float32Array(total * 4), aLook = new Float32Array(total * 4), aInfo = new Float32Array(total * 4), aCard = new Float32Array(total * 4);
  const fanAt = new Int32Array(total); // neuer Index → alter Index
  order.forEach((src, i) => {
    fanAt[i] = src;
    for (let k = 0; k < 4; k++) { aOffYaw[i * 4 + k] = offYaw[src * 4 + k]!; aLook[i * 4 + k] = look[src * 4 + k]!; aInfo[i * 4 + k] = info[src * 4 + k]!; }
  });
  // Mittelpunkte/Radien der Abschnitte (Sichtbarkeitsprüfung)
  for (const c of chunks) {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = c.start; i < c.start + c.count; i++) box.expandByPoint(v.set(aOffYaw[i * 4]!, aOffYaw[i * 4 + 1]!, aOffYaw[i * 4 + 2]!));
    box.getCenter(c.center);
    c.radius = box.getSize(v).length() / 2 + 2.5;
  }
  // Fans je Rang (Kartenfarben)
  const bySection = new Map<number, number[]>();
  for (let i = 0; i < total; i++) { const si = Math.round(aLook[i * 4 + 3]!); let a = bySection.get(si); if (!a) bySection.set(si, a = []); a.push(i); }

  // ---------------- Material (ein Programm für fern und nah)
  const shared = {
    uTime: { value: 0 }, uMood: { value: new THREE.Vector4(0.1, 0.1, 0, 0) }, uAct: { value: new THREE.Vector4() },
    uPartCam: { value: new THREE.Vector3(0, -1e4, 0) }, uNearR: { value: NEAR_R },
    uChSpan: { value: Array.from({ length: MAX_SECTIONS }, () => new THREE.Vector4(-1, -1, 0, 0)) },
    uChFx: { value: Array.from({ length: MAX_SECTIONS }, () => new THREE.Vector4(0, 0, 1, 0)) },
  };
  const mkMat = (near: boolean) => {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared, { uIsNear: { value: near ? 1 : 0 } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`)
        // Normale erst nach der Animation transformieren
        .replace('#include <defaultnormal_vertex>', '')
        .replace('#include <normal_vertex>', '')
        .replace('#include <project_vertex>', `#include <defaultnormal_vertex>\n#include <normal_vertex>\n#include <project_vertex>`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFanCol;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vFanCol;');
    };
    m.customProgramCacheKey = () => `fd-fans3d-v1-${near ? 1 : 0}`;
    return m;
  };
  const farMat = mkMat(false), nearMat = mkMat(true);
  const attr = (a: Float32Array, dyn = false) => { const b = new THREE.InstancedBufferAttribute(a, 4); if (dyn) b.setUsage(THREE.DynamicDrawUsage); return b; };
  const bufOff = attr(aOffYaw), bufLook = attr(aLook), bufInfo = attr(aInfo), bufCard = attr(aCard, true);
  const disposables: Array<{ dispose(): void }> = [farMat, nearMat];
  const bySecObjects = new Map<string, THREE.Object3D[]>();
  for (const c of chunks) {
    // Ausschnitt der gemeinsamen Instanzdaten (ohne Kopie): Startversatz über eine eigene Sicht auf den Puffer;
    // mittlere und weite Stufe teilen dieselben Attribute (ein GPU-Puffer)
    const sub = (b: THREE.InstancedBufferAttribute) => { const a = new THREE.InstancedBufferAttribute((b.array as Float32Array).subarray(c.start * 4, (c.start + c.count) * 4), 4); a.setUsage(b.usage); return a; };
    const inst = { aOffYaw: sub(bufOff), aLook: sub(bufLook), aInfo: sub(bufInfo), aCard: sub(bufCard) };
    const mk = (base: THREE.BufferGeometry) => {
      const g = new THREE.InstancedBufferGeometry();
      g.index = base.index;
      for (const k of ['position', 'normal', 'aPart', 'aStand']) g.setAttribute(k, base.getAttribute(k));
      for (const [k, a] of Object.entries(inst)) g.setAttribute(k, a);
      g.instanceCount = c.count;
      g.boundingSphere = new THREE.Sphere(c.center.clone(), c.radius);
      g.boundingBox = new THREE.Box3().setFromCenterAndSize(c.center, new THREE.Vector3(c.radius * 2, c.radius * 2, c.radius * 2));
      disposables.push(g);
      return g;
    };
    const g = mk(o.meshes.lod1);
    c.geo = [g, o.meshes.lod2 ? mk(o.meshes.lod2) : null, o.meshes.lod3 ? mk(o.meshes.lod3) : null];
    c.level = 0;
    const mesh = new THREE.Mesh(g, farMat);
    mesh.name = `fans:${c.id}`;
    mesh.frustumCulled = true;
    c.mesh = mesh;
    group.add(mesh);
    const secId = layout.sections[c.sec]?.id ?? '';
    let arr = bySecObjects.get(secId); if (!arr) bySecObjects.set(secId, arr = []); arr.push(mesh);
  }
  // nah: feines Modell, Instanzen alle 0,3 s neu gewählt
  const nearOff = new Float32Array(NEAR_MAX * 4), nearLook = new Float32Array(NEAR_MAX * 4), nearInfo = new Float32Array(NEAR_MAX * 4), nearCard = new Float32Array(NEAR_MAX * 4);
  const nearG = new THREE.InstancedBufferGeometry();
  nearG.index = o.meshes.lod0.index;
  for (const k of ['position', 'normal', 'aPart', 'aStand']) nearG.setAttribute(k, o.meshes.lod0.getAttribute(k));
  const nOff = attr(nearOff, true), nLook = attr(nearLook, true), nInfo = attr(nearInfo, true), nCard = attr(nearCard, true);
  nearG.setAttribute('aOffYaw', nOff); nearG.setAttribute('aLook', nLook); nearG.setAttribute('aInfo', nInfo); nearG.setAttribute('aCard', nCard);
  nearG.instanceCount = 0;
  const nearMesh = new THREE.Mesh(nearG, nearMat);
  nearMesh.name = 'fans:near';
  nearMesh.frustumCulled = false;
  group.add(nearMesh);
  disposables.push(nearG);
  const nearIdx: number[] = [];
  const lodPos = new THREE.Vector3();
  let lastPick = -1, pickVis = -1;
  const camPos = new THREE.Vector3(), pickDir = new THREE.Vector3(), curDir = new THREE.Vector3();
  const frustum = new THREE.Frustum(), pm = new THREE.Matrix4();
  const visCount = () => { let n = 0; for (const c of chunks) if (c.mesh!.visible) n++; return n; };
  const pickNear = (cam: THREE.Camera) => {
    cam.getWorldPosition(camPos);
    cam.getWorldDirection(pickDir);
    pickVis = visCount();
    pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pm);
    nearIdx.length = 0;
    let R = NEAR_R;
    const cand: Array<[number, number]> = [];
    for (const c of chunks) {
      if (!c.mesh!.visible || c.center.distanceTo(camPos) > R + c.radius) continue;
      if (!frustum.intersectsSphere(new THREE.Sphere(c.center, c.radius))) continue;
      for (let i = c.start; i < c.start + c.count; i++) {
        const dx = aOffYaw[i * 4]! - camPos.x, dy = aOffYaw[i * 4 + 1]! - camPos.y, dz = aOffYaw[i * 4 + 2]! - camPos.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < R * R) cand.push([d2, i]);
      }
    }
    if (cand.length > NEAR_MAX) { cand.sort((a, b) => a[0] - b[0]); R = Math.sqrt(cand[NEAR_MAX - 1]![0]); cand.length = NEAR_MAX; }
    for (const [, i] of cand) nearIdx.push(i);
    nearIdx.forEach((i, k) => {
      for (let j = 0; j < 4; j++) { nearOff[k * 4 + j] = aOffYaw[i * 4 + j]!; nearLook[k * 4 + j] = aLook[i * 4 + j]!; nearInfo[k * 4 + j] = aInfo[i * 4 + j]!; nearCard[k * 4 + j] = aCard[i * 4 + j]!; }
    });
    nearG.instanceCount = nearIdx.length;
    for (const b of [nOff, nLook, nInfo, nCard]) { b.clearUpdateRanges(); b.addUpdateRange(0, nearIdx.length * 4); b.needsUpdate = true; }
    shared.uPartCam.value.copy(camPos);
    shared.uNearR.value = R;
  };

  // ---------------- Träger: Fahnen (nächster Fan am Fahnenplatz) und Spruchbänder (erste Reihe im Bereich)
  const carriers: Array<{ fan: number; kind: 2 | 3; group: string }> = [];
  const used = new Set<number>();
  const flagFan: number[] = [];
  for (const fl of o.flags) {
    flagFan.push(-1);
    const si = secIndex.get(fl.s.id);
    const list = si === undefined ? null : bySection.get(si);
    if (!list) continue;
    let best = -1, bd = 1e9;
    const lenF = 1 / Math.max(1, fl.s.seats / Math.max(1, fl.s.rows));
    for (const i of list) {
      if (used.has(i)) continue;
      const d = Math.abs(aInfo[i * 4 + 1]! - fl.f) / lenF + Math.abs(aInfo[i * 4 + 2]! - fl.row) * 1.5;
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) { used.add(best); carriers.push({ fan: best, kind: 2, group: fl.group }); flagFan[flagFan.length - 1] = best; }
  }
  for (const bn of o.banners) {
    const si = secIndex.get(bn.s.id);
    for (const i of (si === undefined ? [] : bySection.get(si) ?? [])) {
      if (aInfo[i * 4 + 2]! < 0.5 && aInfo[i * 4 + 1]! >= bn.f0 && aInfo[i * 4 + 1]! <= bn.f1 && !used.has(i)) { used.add(i); carriers.push({ fan: i, kind: 3, group: bn.group }); }
    }
  }
  const touch = (lo: number, hi: number) => {
    // nur den geänderten Bereich hochladen (Abschnitts-Puffer sind Sichten auf aCard)
    for (const c of chunks) {
      if (hi < c.start || lo >= c.start + c.count) continue;
      const b = c.mesh!.geometry.getAttribute('aCard') as THREE.InstancedBufferAttribute;
      b.clearUpdateRanges();
      b.addUpdateRange(Math.max(0, lo - c.start) * 4, (Math.min(c.start + c.count - 1, hi) - Math.max(lo, c.start) + 1) * 4);
      b.needsUpdate = true;
    }
    lastPick = -1; // nahe Fans mit neuen Farben neu wählen
  };

  const objectsOf = (id: string) => bySecObjects.get(id) ?? [];
  return {
    group, count: total, objectsOf,
    setCards(sectionId, img, span) {
      const si = secIndex.get(sectionId);
      const list = si === undefined ? null : bySection.get(si);
      if (!list || !list.length) return;
      let lo = Infinity, hi = -1;
      for (const i of list) {
        if (aCard[i * 4 + 3]! > 1.5) continue; // Träger behalten ihre Rolle
        let w = 0, r = 0, g = 0, b = 0;
        if (img && span) {
          const f = aInfo[i * 4 + 1]!, row = aInfo[i * 4 + 2]!;
          if (f >= span.f0 && f <= span.f1 && row >= span.r0 && row < span.r1) {
            let u = (f - span.f0) / Math.max(1e-4, span.f1 - span.f0);
            const v = (row + 0.5 - span.r0) / Math.max(1, span.r1 - span.r0);
            if (img.flip) u = 1 - u;
            const px = Math.min(img.w - 1, Math.floor(u * img.w)), py = Math.min(img.h - 1, Math.floor((1 - v) * img.h));
            const k = (py * img.w + px) * 4;
            // durchsichtige Stellen (Lücken im Motiv) halten keine Karte
            if (img.data[k + 3]! > 40) { w = 1; r = img.data[k]! / 255; g = img.data[k + 1]! / 255; b = img.data[k + 2]! / 255; }
          }
        }
        // Kartenfarbe ins lineare Licht (Material arbeitet linear, Choreo-Bild ist sRGB)
        aCard[i * 4] = Math.pow(r, 2.2); aCard[i * 4 + 1] = Math.pow(g, 2.2); aCard[i * 4 + 2] = Math.pow(b, 2.2); aCard[i * 4 + 3] = w;
        lo = Math.min(lo, i); hi = Math.max(hi, i);
      }
      if (hi >= 0) touch(lo, hi);
    },
    setChoreoFx(sectionId, span, fx) {
      const si = secIndex.get(sectionId);
      if (si === undefined) return;
      if (span) shared.uChSpan.value[si]!.set(span.f0, span.f1, span.r0, span.r1); else shared.uChSpan.value[si]!.set(-1, -1, 0, 0);
      shared.uChFx.value[si]!.set(fx[0], fx[1], fx[2], fx[3]);
    },
    setGroups(visible) {
      let lo = Infinity, hi = -1;
      for (const c of carriers) {
        const want = visible(c.group) ? c.kind : 0;
        if (aCard[c.fan * 4 + 3] === want) continue;
        aCard[c.fan * 4 + 3] = want;
        lo = Math.min(lo, c.fan); hi = Math.max(hi, c.fan);
      }
      if (hi >= 0) touch(lo, hi);
    },
    update(t, cam, mood) {
      // Stufe je Abschnitt nach Entfernung (Bildfeld berücksichtigt), mit Hysterese gegen Flackern
      cam.getWorldPosition(lodPos);
      const fov = (cam as THREE.PerspectiveCamera).isPerspectiveCamera ? (cam as THREE.PerspectiveCamera).fov : 40;
      const k = Math.tan((fov * Math.PI) / 360) / Math.tan((20 * Math.PI) / 180);
      for (const c of chunks) {
        const geo = c.geo!;
        const d = Math.max(0, c.center.distanceTo(lodPos) - c.radius * 0.5) * k;
        const lv = c.level ?? 0;
        // Schwellen mit Hysterese (±6 m), fehlende Stufen überspringen
        let want = d > TINY_D + (lv >= 2 ? -6 : 6) ? 2 : d > FAR_D + (lv >= 1 ? -6 : 6) ? 1 : 0;
        while (want > 0 && !geo[want]) want--;
        if (want !== lv) { c.level = want; c.mesh!.geometry = geo[want]!; }
      }
      shared.uTime.value = o.reduced ? 0 : t;
      shared.uMood.value.set(mood.home, mood.away, mood.goalHome, mood.goalAway);
      shared.uAct.value.x = mood.walkout ? 1 : 0;
      // Der Fern-Shader blendet alles im Nah-Radius um die letzte Auswahl aus, das Nah-Modell zeigt aber nur, was damals
      // im Bild war: nach einem Kameraschnitt, schnellem Schwenk oder geänderter Sichtbarkeit sofort neu wählen,
      // sonst fehlen bis zur nächsten Auswahl ganze Blöcke
      cam.getWorldDirection(curDir);
      const jump = lodPos.distanceToSquared(camPos) > 9 || curDir.dot(pickDir) < 0.985 || visCount() !== pickVis;
      if (jump || lastPick < 0 || t - lastPick > 0.3 || t < lastPick) { lastPick = t; pickNear(cam); }
    },
    flagAnchor(k) {
      const i = flagFan[k];
      if (i === undefined || i < 0) return null;
      // rechte Hand oben: Schulter stehend (1,38 m) + Arm; Stab wird etwa 0,3 m über dem Fuß gehalten
      const yaw = aOffYaw[i * 4 + 3]!;
      const lx = -0.21, lz = 0.12;
      return new THREE.Vector3(aOffYaw[i * 4]! + Math.cos(yaw) * lx + Math.sin(yaw) * lz, aOffYaw[i * 4 + 1]! + 1.55, aOffYaw[i * 4 + 2]! - Math.sin(yaw) * lx + Math.cos(yaw) * lz);
    },
    nearCount: () => nearG.instanceCount,
    farCount: () => chunks.reduce((n, c) => n + ((c.level ?? 0) > 0 ? c.count : 0), 0),
    dispose() { for (const d of disposables) d.dispose(); },
  };
}

/** Bildpunkte einer Choreo-Textur (Canvas) für die Kartenfarben */
export function imageOf(tex: THREE.Texture): { data: Uint8ClampedArray; w: number; h: number } | null {
  const img = tex.image as HTMLCanvasElement | undefined;
  if (!img || typeof img.getContext !== 'function') return null;
  const g = img.getContext('2d');
  if (!g) return null;
  const d = g.getImageData(0, 0, img.width, img.height);
  return { data: d.data, w: img.width, h: img.height };
}
