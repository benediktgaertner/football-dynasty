/**
 * Baukasten aus Blender (stadium_kit.glb, goal.glb) im Stadion platzieren: Tore mit runden Pfosten, Netzbügeln und
 * weißem Netz (Detailstufen, Netzbewegung bei Toren) sowie die Architektur des Stadiontyps (stadiumTypes.ts):
 * Dachträger, Fachwerk, Stützen, Masten mit Seilen, Bogen, Flutlicht, Ecktürme, Spielertunnel, Mundlöcher, Treppen,
 * Anzeigetafeln, Eingänge und Fassaden. Alle Bauteile eines Typs sind Instanzen (ein Zeichenaufruf je Teil/Material).
 *
 * Lokale Bauteil-Achsen (nach glTF-Export): +y oben, +z = Vorderseite (zum Spielfeld bzw. nach außen bei Fassaden),
 * +x entlang (Fachwerk, Leisten, Fassadenfelder).
 */
import { modelUrl } from './modelUrl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StadiumType } from './stadiumTypes';
import type { StadiumLayout, StandSection, StandSide } from './stadiumLayout';

const PL = 105, PW = 68;
export const GOAL_W = 7.32, GOAL_H = 2.44;

export interface Kit {
  parts: Map<string, Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }>>;
  goal: Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material }>;
}

let cache: Promise<Kit> | null = null;
export function loadKit(base = '/models/'): Promise<Kit> {
  if (cache) return cache;
  const loader = new GLTFLoader();
  cache = Promise.all([loader.loadAsync(modelUrl(base, 'stadium_kit.glb')), loader.loadAsync(modelUrl(base, 'goal.glb'))]).then(([k, g]) => {
    const parts = new Map<string, Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }>>();
    for (const node of k.scene.children) {
      const list: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];
      node.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) list.push({ geometry: m.geometry, material: m.material as THREE.Material }); });
      parts.set(node.name, list);
    }
    const goal = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material }>();
    g.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) goal.set((o.name.startsWith('Net') || o.name.includes('LOD') ? o.name : o.parent?.name) ?? o.name, { geometry: m.geometry, material: m.material as THREE.Material }); });
    return { parts, goal };
  });
  cache.catch(() => { cache = null; });
  return cache;
}

// ------------------------------------------------------------------ Tor
/** Maschen je Kachel (zweifarbig: Streifen zu je 4 Maschen) */
const NET_CELLS = 8;
export function netTexture(c1: string, c2: string | null): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64 * NET_CELLS; c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, c.width, 64);
  g.lineWidth = 5;
  g.lineCap = 'round';
  for (let i = 0; i < NET_CELLS; i++) {
    g.strokeStyle = c2 && i >= NET_CELLS / 2 ? c2 : c1;
    const x = i * 64;
    // Sechseck-/Rautenmasche, Knoten etwas dicker
    g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 32, 0); g.lineTo(x + 64, 32); g.lineTo(x + 32, 64); g.closePath(); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / NET_CELLS, 1);
  t.anisotropy = 8;
  return t;
}

export interface KitGoal {
  group: THREE.Group;
  /** Ball trifft das Netz: Punkt in Platzkoordinaten (x, y, Höhe), Stärke 0…1, Zeit (s) */
  hit(p: [number, number, number], strength: number, t: number): void;
  update(t: number): void;
  /** Prüfstand: Netzausschlag (m) */
  bulge(t: number): number;
}

const NET_VERT_HEAD = /* glsl */`
uniform vec4 uHit; uniform vec3 uHitDir; uniform float uTime; uniform float uAmp;
float fdNetEnv(float tau){ return tau < 0.0 ? 0.0 : (1.0 - exp(-22.0 * tau)) * exp(-2.4 * tau) * (0.55 + 0.45 * cos(9.0 * tau)); }
`;
const NET_VERT = /* glsl */`
{
  // Netzbewegung: Beule um den Auftreffpunkt in Ballrichtung, gedämpftes Nachschwingen; Netzrand (Pfosten/Bügel) fest
  float tau = uTime - uHit.w;
  float d2 = dot(transformed - uHit.xyz, transformed - uHit.xyz);
  float w = exp(-d2 / 1.1) * fdNetEnv(tau) * uAmp;
  transformed += uHitDir * w;
}
`;

/**
 * Aus TV-Entfernung mitteln die Mipmaps die dünnen Maschen zu einem fast durchsichtigen Schleier: Deckkraft dort anheben,
 * damit Rückwand, Dach und Seiten als weiße Fläche erkennbar bleiben (nah bleiben die Maschen scharf, Lücken durchsichtig)
 */
export const NET_FRAG = /* glsl */`diffuseColor.a = min(1.0, diffuseColor.a * 1.8);`;

/** Tor aus goal.glb; side 0 = links (x = 0), 1 = rechts (x = 105) */
export function buildKitGoal(kit: Kit, side: 0 | 1, net: THREE.Texture): KitGoal {
  const g = new THREE.Group();
  g.name = `goal:${side}`;
  const lod = (a: string, b: string, cast: boolean) => {
    const l = new THREE.LOD();
    const m0 = kit.goal.get(a), m1 = kit.goal.get(b);
    if (!m0 || !m1) return null;
    const white = new THREE.MeshStandardMaterial({ color: a.startsWith('Frame') ? 0xf6f6f6 : 0xcfd3d6, roughness: a.startsWith('Frame') ? 0.32 : 0.5, metalness: a.startsWith('Frame') ? 0.05 : 0.4 });
    const x0 = new THREE.Mesh(m0.geometry, white), x1 = new THREE.Mesh(m1.geometry, white);
    x0.castShadow = x1.castShadow = cast;
    l.addLevel(x0, 0, 0.1); l.addLevel(x1, 55, 0.1);
    return l;
  };
  const frame = lod('Frame_LOD0', 'Frame_LOD1', true), sup = lod('Support_LOD0', 'Support_LOD1', false);
  if (frame) g.add(frame);
  if (sup) g.add(sup);
  const uni = { uHit: { value: new THREE.Vector4(0, -10, 0, -100) }, uHitDir: { value: new THREE.Vector3(-1, 0, 0) }, uTime: { value: 0 }, uAmp: { value: 0 } };
  // Netz immer reinweiß: leichtes Eigenleuchten, damit es unabhängig von Licht und Blickwinkel weiß bleibt
  const netMat = new THREE.MeshStandardMaterial({ map: net, color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.4, transparent: true, opacity: 1, alphaTest: 0.02, side: THREE.DoubleSide, roughness: 1, depthWrite: false });
  netMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${NET_VERT_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${NET_VERT}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>\n${NET_FRAG}`);
  };
  netMat.customProgramCacheKey = () => 'fd-net-v3';
  for (const n of ['Net_Roof', 'Net_Back', 'Net_SideL', 'Net_SideR']) {
    const m = kit.goal.get(n);
    if (!m) continue;
    const mesh = new THREE.Mesh(m.geometry, netMat);
    mesh.renderOrder = 2;
    g.add(mesh);
  }
  // Lokal liegt das Netz bei −x hinter der Torlinie; rechtes Tor um 180° gedreht (wie bisher)
  g.position.set(side ? PL / 2 : -PL / 2, 0, 0);
  if (side) g.rotation.y = Math.PI;
  const toLocal = (p: [number, number, number]) => {
    // Platz → lokal: links x_l = x, rechts x_l = PL − x; z_l = y − 34 (rechts gespiegelt)
    const lx = side ? -(p[0] - PL) : p[0], lz = side ? -(p[1] - PW / 2) : p[1] - PW / 2;
    return new THREE.Vector3(lx, p[2], lz);
  };
  return {
    group: g,
    hit(p, strength, t) {
      const l = toLocal(p);
      // Auftreffpunkt auf die Netzfläche ziehen (Rückwand bzw. Seiten)
      const back = -(2.2 - (1.2 * Math.max(0, Math.min(GOAL_H, l.y))) / GOAL_H);
      l.x = Math.max(back, Math.min(-0.3, l.x));
      uni.uHit.value.set(l.x, l.y, l.z, t);
      uni.uHitDir.value.set(-0.85, -0.15, Math.sign(l.z) * Math.min(0.5, Math.abs(l.z) / GOAL_W)).normalize();
      uni.uAmp.value = 0.18 + 0.32 * Math.max(0, Math.min(1, strength));
    },
    update(t) { uni.uTime.value = t; },
    bulge(t) { const tau = t - uni.uHit.value.w; return tau < 0 || tau > 6 ? 0 : uni.uAmp.value * (1 - Math.exp(-22 * tau)) * Math.exp(-2.4 * tau); },
  };
}

// ------------------------------------------------------------------ Architektur
interface Placement { m: THREE.Matrix4 }
const W = (x: number, y: number, h: number) => new THREE.Vector3(x - PL / 2, h, y - PW / 2);

/** Punkt auf der um d versetzten Front eines Rangs bei Anteil f (Platzkoordinaten) mit Tangente/Normale */
function frontAt(s: StandSection, f: number, d: number): { x: number; y: number; tx: number; ty: number; nx: number; ny: number; len: number } {
  const pts = s.path.map((p, i) => [p[0] + s.normals[i]![0] * d, p[1] + s.normals[i]![1] * d] as [number, number]);
  const seg = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const L = seg[seg.length - 1]!, at = Math.max(0, Math.min(1, f)) * L;
  let i = 1;
  while (i < pts.length - 1 && seg[i]! < at) i++;
  const a = pts[i - 1]!, b = pts[i]!, u = (at - seg[i - 1]!) / Math.max(1e-6, seg[i]! - seg[i - 1]!);
  const na = s.normals[i - 1]!, nb = s.normals[i]!;
  let nx = na[0] + (nb[0] - na[0]) * u, ny = na[1] + (nb[1] - na[1]) * u;
  const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
  let tx = b[0] - a[0], ty = b[1] - a[1];
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, tx, ty, nx, ny, len: L };
}

/** Matrix: Ursprung p (Welt), lokale +z zeigt nach (fx, fy) in Platzkoordinaten, Skalierung s */
function placed(p: THREE.Vector3, fx: number, fy: number, s: [number, number, number]): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(fx, fy));
  return new THREE.Matrix4().compose(p, q, new THREE.Vector3(...s));
}

/** Matrix für ein Bauteil zwischen zwei Punkten (lokale −z entlang a→b, Länge = Abstand), z. B. Seile */
function spanned(a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
  const d = b.clone().sub(a);
  const L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), d.normalize());
  return new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, L));
}

export interface ArchOptions {
  layout: StadiumLayout;
  type: StadiumType;
  /** Dachseiten (Ränge mit Dach) */
  roofed: (s: StandSection) => boolean;
  cladding: string;
  accent: string;
}
export interface Architecture {
  group: THREE.Group;
  /** Bauteile der Haupttribüne (Ausblenden bei der TV-Kamera) */
  main: THREE.Object3D[];
  /** Lücken in den Sitzreihen (Treppen, Mundlöcher, Tunnel): Rang, Anteil f0…f1, Reihen r0…r1 */
  gaps: Array<{ section: string; f0: number; f1: number; r0: number; r1: number }>;
  /** Spielertunnel: Mund an der Tribünenfront (Platzkoordinaten) */
  tunnel: [number, number] | null;
  /** Prüfstand: Anzahl Bauteile je Art */
  counts: Record<string, number>;
}

export function buildArchitecture(kit: Kit, o: ArchOptions): Architecture {
  const { layout, type } = o;
  const group = new THREE.Group();
  group.name = 'architecture';
  const lists = new Map<string, Placement[]>();
  const mainLists = new Map<string, Placement[]>();
  const add = (part: string, m: THREE.Matrix4, main = false) => {
    const t = main ? mainLists : lists;
    let a = t.get(part); if (!a) t.set(part, a = []); a.push({ m });
  };
  const gaps: Architecture['gaps'] = [];
  const isMainSec = (s: StandSection) => s.side === 'main' || s.side.startsWith('corner:main');
  const outer = (s: StandSection) => s.setback + s.rows * s.rowDepth + 0.5;
  const topOf = (s: StandSection) => s.base + s.rows * s.rise;

  // ---- Spielertunnel: Mitte Haupttribüne (Unterrang), Mund an der Front
  let tunnel: [number, number] | null = null;
  const mainLow = layout.sections.find((s) => s.side === 'main' && s.tier === 0);
  if (mainLow) {
    // Mitte der Tribüne = Spielfeldmitte (Linienzug läuft von der Heim- zur Gästekurve)
    const p = frontAt(mainLow, 0.5, 0);
    tunnel = [PL / 2, p.y];
    add('Tunnel', placed(W(PL / 2, p.y, 0), -p.nx, -p.ny, [1, 1, type.tunnel === 'canopy' ? 1 : 0.45]));
    const L = p.len;
    gaps.push({ section: mainLow.id, f0: 0.5 - 2.4 / L, f1: 0.5 + 2.4 / L, r0: 0, r1: 5 });
  }

  for (const s of layout.sections) {
    const main = isMainSec(s);
    const L = frontAt(s, 0.5, s.setback).len;
    // ---- Treppen (Gassen) alle ~18 m, je Reihe eine Stufe; Mundlöcher im Unterrang
    if (L > 14 && s.rows >= 4) {
      const n = Math.max(1, Math.round(L / 18));
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        if (f < 0.02 || f > 0.98) continue;
        if (s.side === 'main' && s.tier === 0 && Math.abs(f - 0.5) < 3 / L) continue;
        gaps.push({ section: s.id, f0: f - 0.6 / L, f1: f + 0.6 / L, r0: 0, r1: s.rows });
        for (let r = 0; r < s.rows; r++) {
          const p = frontAt(s, f, s.setback + r * s.rowDepth);
          add('Stair', placed(W(p.x, p.y, s.base + r * s.rise - s.rise), -p.nx, -p.ny, [1.05, s.rise, s.rowDepth]), main);
        }
      }
      if (s.rows >= 14) {
        const r0 = Math.round(s.rows * 0.42);
        for (const f of [0.25, 0.75]) {
          const fv = f + 9 / L / Math.max(1, n);
          gaps.push({ section: s.id, f0: fv - 1.7 / L, f1: fv + 1.7 / L, r0: r0 - 0.5, r1: r0 + 3 });
          const p = frontAt(s, fv, s.setback + r0 * s.rowDepth);
          add('Vomitory', placed(W(p.x, p.y, s.base + r0 * s.rise - 1.9), -p.nx, -p.ny, [1, 1, 1]), main);
        }
      }
    }
    // ---- Fassade an der Rückwand des obersten Rangs (Felder ~4 m)
    if (s.top) {
      const d = outer(s) + 0.04;
      const H = topOf(s) + s.backExtra;
      const n = Math.max(1, Math.round(frontAt(s, 0.5, d).len / 4));
      for (let k = 0; k < n; k++) {
        const a = frontAt(s, k / n, d), b = frontAt(s, (k + 1) / n, d);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        // Feld von a nach b, Vorderseite nach außen (Tribünennormale)
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(a.nx, a.ny));
        const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
        const dir = new THREE.Vector3(b.x - a.x, 0, b.y - a.y).normalize();
        const start = xAxis.dot(dir) >= 0 ? W(a.x, a.y, 0) : W(b.x, b.y, 0);
        add('Facade', new THREE.Matrix4().compose(start, q, new THREE.Vector3(len + 0.02, H, 1)), main);
      }
    }
    // ---- Dach je Typ
    if (s.top && s.roofH !== null && o.roofed(s)) {
      const front = Math.max(-1, s.setback - (s.tiers > 1 ? 3 : 1.5));
      const back = outer(s);
      const h = s.roofH;
      const step = type.roof === 'truss' ? 3 : 9;
      const n = Math.max(1, Math.round(frontAt(s, 0.5, front).len / step));
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        const pf = frontAt(s, f, front), pb = frontAt(s, f, back);
        if (type.roof === 'cantilever' || type.roof === 'glass' || type.roof === 'membrane' || type.roof === 'cable') {
          // Kragträger auf dem Dach: hinten hoch, vorn flach (lokal +x = Tiefe, zum Feld)
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-pf.nx, -pf.ny) - Math.PI / 2);
          add('Rafter', new THREE.Matrix4().compose(W(pb.x, pb.y, h), q, new THREE.Vector3(back - front, 1.6, 1.2)), main);
        }
        if ((type.supports === 'columns' || type.roof === 'gable') && k % 2 === 0 && k > 0 && k < n) {
          const pc = frontAt(s, f, s.setback + 0.4);
          add('Column', placed(W(pc.x, pc.y, s.base), 0, 1, [0.9, h - s.base, 0.9]), main);
        }
        if (type.roof === 'truss' && k < n) {
          // Fachwerk an der Dachkante (Modul von f bis f+1/n)
          const pn = frontAt(s, (k + 1) / n, front);
          const len = Math.hypot(pn.x - pf.x, pn.y - pf.y);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-pf.nx, -pf.ny));
          const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(q), dir = new THREE.Vector3(pn.x - pf.x, 0, pn.y - pf.y).normalize();
          const start = xAxis.dot(dir) >= 0 ? W(pf.x, pf.y, h - 1.9) : W(pn.x, pn.y, h - 1.9);
          add('Truss', new THREE.Matrix4().compose(start, q, new THREE.Vector3(len, 1.8, 1)), main);
        }
        if (type.flood === 'roof' && k < n) {
          const pn = frontAt(s, (k + 1) / n, front - 0.2);
          const len = Math.hypot(pn.x - pf.x, pn.y - pf.y);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-pf.nx, -pf.ny));
          const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(q), dir = new THREE.Vector3(pn.x - pf.x, 0, pn.y - pf.y).normalize();
          const start = xAxis.dot(dir) >= 0 ? W(pf.x, pf.y, h - 0.35) : W(pn.x, pn.y, h - 0.35);
          // Leiste nur jedes zweite Modul (Lücken wie echte Scheinwerferreihen)
          if (k % 2 === 0) add('LampBar', new THREE.Matrix4().compose(start, q, new THREE.Vector3(len, 1.4, 1.4)), main);
        }
      }
      if (type.roof === 'cable' || type.supports === 'masts') {
        // Pylone hinter der Tribüne, Seile zur Dachkante
        const m = Math.max(1, Math.round(frontAt(s, 0.5, back).len / 32));
        for (let k = 0; k < m; k++) {
          const f = (k + 0.5) / m;
          const pb = frontAt(s, f, back + 4), pf = frontAt(s, f, front + 1);
          const H = h + 16;
          add('Mast', placed(W(pb.x, pb.y, 0), -pb.nx, -pb.ny, [H, H, H]), main);
          add('Cable', spanned(W(pb.x, pb.y, H - 0.5), W(pf.x, pf.y, h + 0.6)), main);
          const pf2 = frontAt(s, Math.min(1, f + 0.5 / m), front + 1);
          add('Cable', spanned(W(pb.x, pb.y, H - 0.5), W(pf2.x, pf2.y, h + 0.6)), main);
        }
      }
      if (type.roof === 'arch' && (s.side === 'main' || s.side === 'back')) {
        const pm = frontAt(s, 0.5, (front + back) / 2);
        const half = pm.len / 2 + 6;
        // Bogen über der Längsseite (lokal x–y-Ebene, Radius 1) → entlang der Tribüne
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-pm.nx, -pm.ny));
        add('Arch', new THREE.Matrix4().compose(W(pm.x, pm.y, h + 1), q, new THREE.Vector3(half, Math.min(26, half * 0.42), half * 0.6)), main);
      }
      if (type.roof === 'membrane') {
        // Membranfelder über dem Dach (leicht gewölbt)
        const m = Math.max(1, Math.round(frontAt(s, 0.5, front).len / 12));
        for (let k = 0; k < m; k++) {
          const pa = frontAt(s, k / m, back), pbb = frontAt(s, (k + 1) / m, back);
          const len = Math.hypot(pbb.x - pa.x, pbb.y - pa.y);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(pa.nx, pa.ny));
          const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(q), dir = new THREE.Vector3(pbb.x - pa.x, 0, pbb.y - pa.y).normalize();
          const start = xAxis.dot(dir) >= 0 ? W(pa.x, pa.y, h + 1.7) : W(pbb.x, pbb.y, h + 1.7);
          add('Membrane', new THREE.Matrix4().compose(start, q, new THREE.Vector3(len, 1, back - front)), main);
        }
      }
    }
  }

  // ---- Flutlicht
  const depthOf = (k: StandSide) => Math.max(0, ...layout.sections.filter((s) => s.side === k).map((s) => outer(s)));
  const yB = -9 - depthOf('back'), yM = PW + 9 + depthOf('main'), xH = -10 - depthOf('home'), xA = PL + 10 + depthOf('away');
  if (type.flood === 'towers') {
    const hs = Math.max(1, (layout.height + 14) / 43);
    for (const [x, y] of [[xH - 4, yB - 4], [xA + 4, yB - 4], [xH - 4, yM + 4], [xA + 4, yM + 4]] as const) {
      const fx = PL / 2 - x, fy = PW / 2 - y;
      const m = placed(W(x, y, 0), fx, fy, [1, hs, 1]);
      add('FloodTower', m, y > PW); add('FloodTowerLamps', m, y > PW);
    }
  } else if (type.flood === 'poles') {
    for (const y of [yB - 2, yM + 2]) for (const x of [12, PL / 2, PL - 12]) {
      const hs = Math.max(1, (layout.height + 8) / 23);
      const m = placed(W(x, y, 0), 0, PW / 2 - y, [1, hs, 1]);
      add('FloodPole', m, y > PW); add('FloodPoleLamps', m, y > PW);
    }
  }
  // ---- Ecken: Treppentürme oder Anzeigetafeln (offene Ecken)
  const cornerPts: Array<[number, number]> = [[xH + 2, yB + 2], [xA - 2, yB + 2], [xH + 2, yM - 2], [xA - 2, yM - 2]];
  const hasCornerStand = (a: StandSide, b: StandSide) => layout.sections.some((s) => s.side === `corner:${a}-${b}`);
  const corners: Array<[StandSide, StandSide]> = [['back', 'home'], ['back', 'away'], ['main', 'home'], ['main', 'away']];
  corners.forEach(([a, b], i) => {
    if (hasCornerStand(a, b)) return;
    const [x, y] = cornerPts[i]!;
    const fx = PL / 2 - x, fy = PW / 2 - y;
    if (type.corners === 'towers') add('CornerTower', placed(W(x, y, 0), fx, fy, [0.9, Math.max(10, layout.height * 0.85), 0.9]), a === 'main');
    else if (type.corners === 'screens' && a === 'back') add('Scoreboard', placed(W(x, y, Math.max(2, layout.height * 0.35)), fx, fy, [0.8, 0.8, 0.8]), false);
  });
  // ---- Anzeigetafeln auf den Kurven (sonst in den Ecken)
  for (let k = 0; k < type.scoreboards; k++) {
    const side: StandSide = k === 0 ? 'away' : 'home';
    const top = layout.sections.filter((s) => s.side === side && s.top)[0];
    if (top) {
      const p = frontAt(top, 0.5, outer(top) - 1);
      add('Scoreboard', placed(W(p.x, p.y, topOf(top) + top.backExtra + 0.2), -p.nx, -p.ny, [1, 1, 1]));
    } else {
      const x = side === 'away' ? PL + 14 : -14;
      add('Scoreboard', placed(W(x, PW / 2, 3), PL / 2 - x, 0, [1, 1, 1]));
    }
  }
  // ---- Eingänge hinter Haupttribüne und Gegengerade (in der Totale sichtbar)
  if (type.entrances) {
    for (const [x, y, fy] of [[PL / 2 - 30, yM + 9, 1], [PL / 2 + 30, yM + 9, 1], [PL / 2, yB - 9, -1]] as const) add('Entrance', placed(W(x, y, 0), 0, fy, [1, 1, 1]), fy > 0);
  }

  // ---- Instanzen erzeugen (ein InstancedMesh je Teil und Material)
  const counts: Record<string, number> = {};
  const main: THREE.Object3D[] = [];
  // Außenhaut: auf der Schattenseite nicht schwarz (leichte Eigenhelligkeit, kaum Metall)
  const clad = new THREE.Color(o.cladding);
  const claddingMat = new THREE.MeshStandardMaterial({ color: clad, roughness: 0.8, metalness: 0, emissive: clad.clone().multiplyScalar(0.22) });
  const ribMat = new THREE.MeshStandardMaterial({ color: clad.clone().multiplyScalar(0.75), roughness: 0.6, metalness: 0.1, emissive: clad.clone().multiplyScalar(0.12) });
  const accentMat = new THREE.MeshStandardMaterial({ color: o.accent, roughness: 0.55, metalness: 0.2 });
  const glow = new THREE.MeshStandardMaterial({ color: 0xfffbe8, emissive: 0xfff6d8, emissiveIntensity: 1.6, roughness: 0.3 });
  const mats = (part: string, mat: THREE.Material) => {
    const n = mat.name;
    if (n.startsWith('KitCladding')) return claddingMat;
    if (n.startsWith('KitRib')) return ribMat;
    if (n.startsWith('KitLamp')) return glow;
    if (n.startsWith('KitScreen')) return new THREE.MeshStandardMaterial({ color: 0x0d2240, emissive: 0x1d3f6e, emissiveIntensity: 0.9, roughness: 0.25 });
    if (part === 'Truss' || part === 'Rafter') return type.roof === 'membrane' || type.roof === 'cable' ? new THREE.MeshStandardMaterial({ color: 0xe8eaec, roughness: 0.45, metalness: 0.3 }) : mat;
    if (part === 'Tunnel' && n.startsWith('KitCanopy')) return accentMat;
    return mat;
  };
  for (const [t, isMain] of [[lists, false], [mainLists, true]] as const) {
    for (const [part, ps] of t) {
      const geo = kit.parts.get(part);
      if (!geo || !ps.length) continue;
      counts[part] = (counts[part] ?? 0) + ps.length;
      for (const { geometry, material } of geo) {
        const im = new THREE.InstancedMesh(geometry, mats(part, material), ps.length);
        ps.forEach((p, i) => im.setMatrixAt(i, p.m));
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        im.name = `kit:${part}`;
        im.castShadow = part === 'FloodTower' || part === 'Column' || part === 'Tunnel';
        im.receiveShadow = false;
        group.add(im);
        if (isMain) main.push(im);
      }
    }
  }
  return { group, main, gaps, tunnel, counts };
}
