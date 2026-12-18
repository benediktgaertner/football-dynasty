/**
 * 3D-Stadion: Rasen (105 × 68 m, Mähstreifen), Linien nach Regelwerk, Tore mit Netz, einfache Tribünen
 * mit Zuschauern in Vereinsfarben, Werbebanden und Flutlicht. Platzkoordinaten: x = Länge (0–105),
 * y = Breite (0–68); Welt: X = x − 52,5, Z = y − 34, Y nach oben (Kamera auf der Seite y = 68).
 */
import * as THREE from 'three';
import { buildSurroundings } from './surroundings';
import type { StadiumDesign } from '../lib/matchClient';
import { buildFloodlights, skyColors } from './atmosphere';
import { buildCrowd, type Crowd, type CrowdFans } from './crowd';
import { CROWD_TILE_M, CROWD_TILE_ROWS } from './crowdPlan';
import { resolveDesign, stadiumLayout, type ResolvedDesign, type StadiumLayout, type StandSection } from './stadiumLayout';
import { stadiumTypeFor, typedDesign, type StadiumType } from './stadiumTypes';
import { pitchProfile, type PitchProfile } from './pitchProfile';
import { buildArchitecture, buildKitGoal, NET_FRAG, netTexture as kitNetTexture, type Architecture, type Kit, type KitGoal } from './stadiumKit';
import type { FanMeshes } from './fans3d';

export const PL = 105;
export const PW = 68;
export const GOAL_W = 7.32;
export const GOAL_H = 2.44;

export interface StadiumOptions {
  homeColor: string;
  awayColor: string;
  /** Vereinsdesign (Form, Seiten, Rasen, Linien, Netz, Farben) und Kapazität (bestimmt die Größe) */
  design?: StadiumDesign | null;
  /** Heimverein: Stadiontyp und Rasenprofil (stabil je Verein, ohne Datenänderung) */
  clubId?: string | null;
  capacity?: number | null;
  /** 0–1: Füllgrad der Ränge */
  fill?: number;
  /** Fankultur (Fahnen, Ultras, Banner, Choreo) – ohne Angabe Vereinsfarben */
  fans?: CrowdFans | null;
  /** reduzierte Bewegung (Systemeinstellung) */
  reduced?: boolean;
  weather?: string | null;
}

export function toWorld(x: number, y: number, h = 0, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x - PL / 2, h, y - PW / 2);
}

const MOW_CODE = { cross: 0, length: 1, check: 2 } as const;

function grassMaterial(weather: string | null | undefined, pp: PitchProfile): THREE.MeshStandardMaterial {
  const dark = weather === 'rain' || weather === 'heavy_rain' ? 0.82 : 1;
  // matt (kein Glanz unter flachem TV-Blickwinkel, der den Rasen ausbleicht)
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  // etwas heller unter Flutlicht (Sättigung im Shader)
  const g1 = new THREE.Color(pp.grass).multiplyScalar(1.04), g2 = g1.clone().multiplyScalar(1 - pp.contrast);
  // Streifen auf ganze Bahnen je Länge bzw. Breite gerundet (enden an den Linien)
  const sx = PL / Math.max(1, Math.round(PL / pp.stripe)), sz = PW / Math.max(1, Math.round(PW / pp.stripe));
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uDark = { value: dark };
    sh.uniforms.uG1 = { value: g1 };
    sh.uniforms.uG2 = { value: g2 };
    sh.uniforms.uMow = { value: MOW_CODE[pp.mow] };
    sh.uniforms.uStripe = { value: new THREE.Vector2(sx, sz) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWp;
uniform float uDark;
uniform vec3 uG1;
uniform vec3 uG2;
uniform float uMow;
uniform vec2 uStripe;
float fdH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fdN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(fdH(i), fdH(i+vec2(1,0)), f.x), mix(fdH(i+vec2(0,1)), fdH(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  // Mähmuster je Heimverein: quer, längs oder Schachbrett mit eigener Bahnbreite; feines Rauschen, Abrieb im Torraum.
  // Kanten geglättet (Breite = Pixelgröße), feines Rauschen mit der Entfernung ausgeblendet: kein Flimmern in Bewegung
  float fx = (vWp.x + 52.5) / uStripe.x, fz = (vWp.z + 34.0) / uStripe.y;
  float tx = abs(fract(fx * 0.5) * 2.0 - 1.0), tz = abs(fract(fz * 0.5) * 2.0 - 1.0);
  float wx = max(fwidth(fx), 1e-4), wz = max(fwidth(fz), 1e-4);
  float sx = smoothstep(0.5 - wx, 0.5 + wx, tx), sz = smoothstep(0.5 - wz, 0.5 + wz, tz);
  float stripe = uMow < 0.5 ? sx : uMow < 1.5 ? sz : sx + sz - 2.0 * sx * sz;
  float px = length(fwidth(vWp.xz));
  float n = fdN(vWp.xz * 0.9) * 0.6 + mix(fdN(vWp.xz * 4.0), 0.5, clamp(px * 6.0 - 0.3, 0.0, 1.0)) * 0.4;
  vec3 g = mix(uG1, uG2, stripe) * (0.9 + 0.2 * n);
  // TV-Farbgebung: satteres, etwas dunkleres Grün
  float gl = dot(g, vec3(0.299, 0.587, 0.114));
  g = mix(vec3(gl), g, 1.35) * 0.9;
  float wear = smoothstep(9.0, 2.0, abs(abs(vWp.x) - 50.0)) * smoothstep(9.0, 3.0, abs(vWp.z)) * 0.35;
  g = mix(g, vec3(0.30, 0.27, 0.17), wear * fdN(vWp.xz * 2.0));
  bool outside = abs(vWp.x) > 52.5 || abs(vWp.z) > 34.0;
  if (outside) g *= 0.9;
  diffuseColor.rgb = g * uDark;
}`);
  };
  mat.customProgramCacheKey = () => 'fd-grass-v5';
  return mat;
}

/** Spielfeldlinien als flache Geometrie (scharf in jeder Entfernung) */
export function lineGeometry(): THREE.BufferGeometry {
  const w = 0.12;
  const parts: THREE.BufferGeometry[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    const g = new THREE.PlaneGeometry(Math.abs(x1 - x0) || w, Math.abs(y1 - y0) || w);
    g.rotateX(-Math.PI / 2);
    g.translate((x0 + x1) / 2 - PL / 2, 0, (y0 + y1) / 2 - PW / 2);
    parts.push(g);
  };
  const box = (x0: number, y0: number, x1: number, y1: number) => {
    rect(x0, y0, x1, y0); rect(x0, y1, x1, y1); rect(x0, y0, x0, y1); rect(x1, y0, x1, y1);
  };
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    const g = new THREE.RingGeometry(r - w / 2, r + w / 2, 96, 1, a0, a1 - a0);
    g.rotateX(-Math.PI / 2);
    g.translate(cx - PL / 2, 0, cy - PW / 2);
    parts.push(g);
  };
  const disc = (cx: number, cy: number, r: number) => {
    const g = new THREE.CircleGeometry(r, 20);
    g.rotateX(-Math.PI / 2);
    g.translate(cx - PL / 2, 0, cy - PW / 2);
    parts.push(g);
  };
  box(0, 0, PL, PW);
  rect(PL / 2, 0, PL / 2, PW);
  arc(PL / 2, PW / 2, 9.15, 0, Math.PI * 2);
  disc(PL / 2, PW / 2, 0.15);
  for (const side of [0, 1]) {
    const x0 = side ? PL - 16.5 : 0, x1 = side ? PL : 16.5;
    box(x0, PW / 2 - 20.16, x1, PW / 2 + 20.16);
    const s0 = side ? PL - 5.5 : 0, s1 = side ? PL : 5.5;
    box(s0, PW / 2 - 9.16, s1, PW / 2 + 9.16);
    const px = side ? PL - 11 : 11;
    disc(px, PW / 2, 0.15);
    // Teilkreis außerhalb des Strafraums: Winkel, bei dem der 9,15-m-Kreis die Strafraumlinie schneidet
    const a = Math.acos(5.5 / 9.15);
    // RingGeometry: Winkel gegen den Uhrzeigersinn in der XY-Ebene; nach rotateX(-90°) zeigt +Y nach −Z
    if (side) arc(px, PW / 2, 9.15, Math.PI - a, Math.PI + a);
    else arc(px, PW / 2, 9.15, -a, a);
    for (const cy of [0, PW]) {
      const cx = side ? PL : 0;
      // Ringpunkt (cos a, sin a) landet nach rotateX(−90°) bei Platz (dx = cos a, dy = −sin a):
      // der Viertelkreis muss jeweils ins Spielfeld zeigen (links dx > 0, rechts dx < 0; oben dy > 0, unten dy < 0)
      const start = side ? (cy ? Math.PI / 2 : Math.PI) : (cy ? 0 : -Math.PI / 2);
      arc(cx, cy, 1, start, start + Math.PI / 2);
    }
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function mergeGeometries(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let nv = 0, ni = 0;
  for (const g of gs) { nv += g.getAttribute('position').count; ni += g.index ? g.index.count : g.getAttribute('position').count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  const idx = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const g of gs) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    pos.set(p.array as Float32Array, vo * 3);
    if (n) nor.set(n.array as Float32Array, vo * 3);
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i]! + vo; io += a.length; }
    else { for (let i = 0; i < p.count; i++) idx[io + i] = vo + i; io += p.count; }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** Maschen je Kachel (Streifen: 4 Maschen ≈ 0,56 m je Farbe) */
const NET_CELLS = 8;
function netTexture(c1: string, c2: string | null): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64 * NET_CELLS; c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, c.width, 64);
  g.lineWidth = 5;
  // Rautennetz (Sechseck-Optik genügt aus TV-Entfernung als Raute); zweifarbig: Streifen zu je 4 Maschen
  for (let i = 0; i < NET_CELLS; i++) {
    g.strokeStyle = c2 && i >= NET_CELLS / 2 ? c2 : c1;
    const x = i * 64;
    g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 32, 0); g.lineTo(x + 64, 32); g.lineTo(x + 32, 64); g.closePath(); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Tor mit Pfosten, Latte, Netz (Rückwand, Dach, Seiten) und Netzbügeln; side 0 = links (x = 0), 1 = rechts (x = 105) */
function buildGoal(side: 0 | 1, net: THREE.Texture): THREE.Group {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.35, metalness: 0.1 });
  const r = 0.06;
  const post = new THREE.CylinderGeometry(r, r, GOAL_H + r, 16);
  post.translate(0, (GOAL_H + r) / 2, 0);
  for (const s of [-1, 1]) { const m = new THREE.Mesh(post, white); m.position.set(0, 0, s * (GOAL_W / 2 + r)); m.castShadow = true; g.add(m); }
  const bar = new THREE.CylinderGeometry(r, r, GOAL_W + 4 * r, 16);
  bar.rotateX(Math.PI / 2);
  const cb = new THREE.Mesh(bar, white); cb.position.set(0, GOAL_H + r / 2, 0); cb.castShadow = true; g.add(cb);
  // Netz: 2 m tief oben, 2,2 m unten
  const depthTop = 1.6, depthBottom = 2.2;
  const mk = (repeatU: number, repeatV: number) => {
    const t = net.clone(); t.needsUpdate = true; t.repeat.set(repeatU / NET_CELLS, repeatV);
    const m = new THREE.MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.02, opacity: 1, side: THREE.DoubleSide, roughness: 1, color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.4, depthWrite: false });
    m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>\n${NET_FRAG}`); };
    m.customProgramCacheKey = () => 'fd-net-proc';
    return m;
  };
  const sq = 0.14; // Maschenweite
  const back = new THREE.BufferGeometry();
  {
    const z0 = -GOAL_W / 2, z1 = GOAL_W / 2;
    const v = new Float32Array([-depthBottom, 0, z0, -depthBottom, 0, z1, -depthTop, GOAL_H, z1, -depthTop, GOAL_H, z0]);
    back.setAttribute('position', new THREE.BufferAttribute(v, 3));
    back.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    back.setIndex([0, 1, 2, 0, 2, 3]);
    back.computeVertexNormals();
  }
  g.add(new THREE.Mesh(back, mk(GOAL_W / sq, GOAL_H / sq)));
  const top = new THREE.PlaneGeometry(depthTop, GOAL_W);
  top.rotateX(-Math.PI / 2);
  const topM = new THREE.Mesh(top, mk(depthTop / sq, GOAL_W / sq));
  topM.position.set(-depthTop / 2, GOAL_H, 0);
  g.add(topM);
  for (const s of [-1, 1]) {
    const sg = new THREE.BufferGeometry();
    const v = new Float32Array([0, 0, 0, -depthBottom, 0, 0, -depthTop, GOAL_H, 0, 0, GOAL_H, 0]);
    sg.setAttribute('position', new THREE.BufferAttribute(v, 3));
    sg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    sg.setIndex([0, 1, 2, 0, 2, 3]);
    sg.computeVertexNormals();
    const m = new THREE.Mesh(sg, mk(depthBottom / sq, GOAL_H / sq));
    m.position.z = s * GOAL_W / 2;
    g.add(m);
  }
  // Netzbügel hinten
  const rod = new THREE.MeshStandardMaterial({ color: 0xcfd3d6, roughness: 0.5, metalness: 0.4 });
  for (const s of [-1, 1]) {
    const pts = [new THREE.Vector3(0, GOAL_H, s * GOAL_W / 2), new THREE.Vector3(-depthTop, GOAL_H, s * GOAL_W / 2), new THREE.Vector3(-depthBottom, 0, s * GOAL_W / 2)];
    const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.1), 12, 0.025, 6, false);
    g.add(new THREE.Mesh(tube, rod));
  }
  // Lokal liegt das Netz bei −x hinter der Torlinie (x = 0). Linkes Tor: so lassen (Netz Richtung −x, zur Tribüne);
  // rechtes Tor: um 180° drehen (Netz Richtung +x). Die Öffnung mit Pfosten und Latte zeigt jeweils zum Feld.
  g.position.set(side ? PL / 2 : -PL / 2, 0, 0);
  if (side) g.rotation.y = Math.PI;
  return g;
}

function adTexture(accent: string, home: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 64;
  const g = c.getContext('2d')!;
  const blocks = ['FOOTBALL DYNASTY', 'SAISON', 'LIVE', 'DYNASTY', 'STADION', 'FD'];
  let x = 0, i = 0;
  while (x < 1024) {
    const w = 170;
    g.fillStyle = i % 2 ? accent : home;
    g.fillRect(x, 0, w, 64);
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.font = '700 30px "Barlow Condensed", "Arial Narrow", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(blocks[i % blocks.length]!, x + w / 2, 34);
    x += w; i++;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

export interface Stadium {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  /** aufgelöstes Design und Tribünenbau (Zuschauer, Kamerafahrten, Editor) */
  design: ResolvedDesign;
  layout: StadiumLayout;
  /** Zuschauer (Stimmung, Choreo, Prüfwerte) */
  crowd: Crowd;
  /** Stadiontyp (Architektur, Eröffnungskamera) und Rasenprofil des Heimvereins */
  type: StadiumType;
  pitch: PitchProfile;
  /** Spielertunnel (Platzkoordinaten der Mündung), sobald der Baukasten geladen ist */
  tunnel: [number, number] | null;
  /** Baukasten (Tore, Architektur) und 3D-Fans einsetzen, sobald geladen */
  upgrade(kit: Kit | null, fans: FanMeshes | null): void;
  /** Prüfstand: Baukasten-Teile, Tore aus Blender, 3D-Fans */
  kitInfo: { counts: Record<string, number>; goals: boolean; fans: number } | null;
  /** Ball im Netz: Netzbewegung (Platzkoordinaten), Zeit in s */
  netHit(p: [number, number, number], strength: number, t: number): void;
  /** je Bild (Netzbewegung) */
  update(t: number): void;
  /**
   * Haupttribüne (Kameraseite) ausblenden, solange die Kamera hinter ihrer Front und unter ihrem Dach steht
   * (Fernsehkamera auf der Tribüne) – sie liegt dann ohnehin außerhalb des Bildes und darf nichts verdecken.
   */
  cull(cam: THREE.Camera | null): void;
  dispose(): void;
}

const W0 = (x: number, y: number, h: number, out: number[]) => { out.push(x - PL / 2, h, y - PW / 2); };


/**
 * Rang als Profil entlang der Tribünenfront: Brüstung, Sitzstufen (Zuschauertextur), Rückwand, Untersicht.
 * Gruppe 0 = Beton, 1 = Sitzfläche.
 */
function sectionGeometry(s: StandSection): THREE.BufferGeometry {
  const D = s.setback + s.rows * s.rowDepth;
  const topH = s.base + s.rows * s.rise;
  const bottom = s.tier === 0 ? 0 : s.base - 1.6;
  // Profil (Versatz d hinter der Front, Höhe h), gegen den Uhrzeigersinn; Kante 1→2 = Sitzfläche
  const prof: Array<[number, number]> = [[s.setback, bottom], [s.setback, s.base], [D, topH]];
  if (s.backExtra > 0) prof.push([D, topH + s.backExtra], [D + 0.5, topH + s.backExtra]);
  else prof.push([D + 0.5, topH]);
  prof.push([D + 0.5, 0]);
  const n = s.path.length;
  const cd = prof.reduce((a, p) => a + p[0], 0) / prof.length, ch = prof.reduce((a, p) => a + p[1], 0) / prof.length;
  const pos: number[] = [], uv: number[] = [];
  const conc: number[] = [], seat: number[] = [];
  const P = (i: number, d: number, h: number, out: number[]) => { const p = s.path[i]!, nn = s.normals[i]!; W0(p[0] + nn[0] * d, p[1] + nn[1] * d, h, out); };
  const v3 = (a: number[], o: number) => new THREE.Vector3(a[o]!, a[o + 1]!, a[o + 2]!);
  // Dreieck mit Außenseite weg vom Referenzpunkt
  const tri = (a: number[], b: number[], c: number[], ua: number[], ub: number[], uc: number[], ref: THREE.Vector3, isSeat: boolean) => {
    const A = v3(a, 0), B = v3(b, 0), C = v3(c, 0);
    const nrm = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A));
    const mid = A.clone().add(B).add(C).divideScalar(3);
    const flip = nrm.dot(mid.sub(ref)) < 0;
    const list = isSeat ? seat : conc;
    const verts = flip ? [a, c, b] : [a, b, c], uvs = flip ? [ua, uc, ub] : [ua, ub, uc];
    for (let k = 0; k < 3; k++) { list.push(...verts[k]!, ...uvs[k]!); }
  };
  // Lauflänge entlang des versetzten Linienzugs (für die Kachelung der Zuschauer)
  const runLen = (d: number) => { const a = [0]; for (let i = 1; i < n; i++) { const p0 = s.path[i - 1]!, p1 = s.path[i]!, n0 = s.normals[i - 1]!, n1 = s.normals[i]!; a.push(a[i - 1]! + Math.hypot(p1[0] + n1[0] * d - p0[0] - n0[0] * d, p1[1] + n1[1] * d - p0[1] - n0[1] * d)); } return a; };
  const uFront = runLen(s.setback), uBack = runLen(D);
  const ref = (i: number) => { const r: number[] = []; P(i, cd, ch, r); return v3(r, 0); };
  for (let i = 0; i < n - 1; i++) {
    const rA = ref(i), rB = ref(i + 1), r = rA.clone().add(rB).multiplyScalar(0.5);
    for (let j = 0; j < prof.length; j++) {
      const [d0, h0] = prof[j]!, [d1, h1] = prof[(j + 1) % prof.length]!;
      const a: number[] = [], b: number[] = [], c: number[] = [], e: number[] = [];
      P(i, d0, h0, a); P(i + 1, d0, h0, b); P(i + 1, d1, h1, c); P(i, d1, h1, e);
      const isSeat = j === 1;
      if (isSeat) {
        const v1 = s.rows / CROWD_TILE_ROWS;
        const ua = [uFront[i]! / CROWD_TILE_M, 0], ub = [uFront[i + 1]! / CROWD_TILE_M, 0], uc = [uBack[i + 1]! / CROWD_TILE_M, v1], ue = [uBack[i]! / CROWD_TILE_M, v1];
        // Sitzfläche: Außenseite nach oben
        const up = r.clone().setY(-1000);
        tri(a, b, c, ua, ub, uc, up, true); tri(a, c, e, ua, uc, ue, up, true);
      } else {
        const z = [0, 0];
        tri(a, b, c, z, z, z, r, false); tri(a, c, e, z, z, z, r, false);
      }
    }
  }
  // Stirnseiten (Profil-Fächer), Außenseite entlang des Linienzugs nach außen
  for (const i of [0, n - 1]) {
    const o = i === 0 ? 1 : n - 2;
    const inside = ref(o);
    const pts = prof.map(([d, h]) => { const r: number[] = []; P(i, d, h, r); return r; });
    const z = [0, 0];
    for (let k = 1; k < pts.length - 1; k++) tri(pts[0]!, pts[k]!, pts[k + 1]!, z, z, z, inside, false);
  }
  const all = [...conc, ...seat];
  for (let k = 0; k < all.length; k += 5) { pos.push(all[k]!, all[k + 1]!, all[k + 2]!); uv.push(all[k + 3]!, all[k + 4]!); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.addGroup(0, conc.length / 5, 0);
  g.addGroup(conc.length / 5, seat.length / 5, 1);
  return g;
}

/** Dach über dem obersten Rang (leicht zum Feld ansteigend) mit Stirnblende */
function roofGeometry(s: StandSection): { roof: THREE.BufferGeometry; fascia: THREE.BufferGeometry } {
  const D = s.setback + s.rows * s.rowDepth + 0.5;
  const front = Math.max(-1, s.setback - (s.tiers > 1 ? 3 : 1.5));
  const h = s.roofH!;
  const roof: number[] = [], fascia: number[] = [];
  const P = (i: number, d: number, hh: number, out: number[]) => { const p = s.path[i]!, nn = s.normals[i]!; W0(p[0] + nn[0] * d, p[1] + nn[1] * d, hh, out); };
  for (let i = 0; i < s.path.length - 1; i++) {
    const a: number[] = [], b: number[] = [], c: number[] = [], e: number[] = [];
    P(i, D, h, a); P(i + 1, D, h, b); P(i + 1, front, h + 1, c); P(i, front, h + 1, e);
    roof.push(...a, ...b, ...c, ...a, ...c, ...e);
    const f0: number[] = [], f1: number[] = [], f2: number[] = [], f3: number[] = [];
    P(i, front, h + 1, f0); P(i + 1, front, h + 1, f1); P(i + 1, front, h - 0.2, f2); P(i, front, h - 0.2, f3);
    fascia.push(...f0, ...f1, ...f2, ...f0, ...f2, ...f3);
  }
  const mk = (a: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.computeVertexNormals(); return g; };
  return { roof: mk(roof), fascia: mk(fascia) };
}

/** Baut Platz, Tore, Ränge, Banden und Licht in die Szene (Editor und Spiel identisch). */
export function buildStadium(scene: THREE.Scene, o: StadiumOptions): Stadium {
  const group = new THREE.Group();
  group.name = 'stadium';
  // Stadiontyp des Heimvereins: ergänzt, was das Vereinsdesign offen lässt (Form, Höhen, Farben, Dach)
  const type = stadiumTypeFor(o.clubId ?? null, o.capacity ?? 25000, o.design);
  const d = resolveDesign(typedDesign(o.design, type));
  const pitch = pitchProfile(o.clubId ?? null, o.design);
  const layout = stadiumLayout(d, o.capacity ?? 25000);
  const textures: THREE.Texture[] = [];
  const tex = <T extends THREE.Texture>(t: T) => { textures.push(t); return t; };

  // Rasen mit Auslauf
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(PL + 16, PW + 14, 1, 1), grassMaterial(o.weather, pitch));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);
  const lines = new THREE.Mesh(lineGeometry(), new THREE.MeshStandardMaterial({ color: d.lines, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  lines.position.y = 0.004;
  lines.receiveShadow = true;
  group.add(lines);
  // Eckfahnen
  const flagMat = new THREE.MeshStandardMaterial({ color: d.accent, roughness: 0.6, side: THREE.DoubleSide });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 });
  const poleGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.5, 8), flagGeo = new THREE.PlaneGeometry(0.4, 0.3);
  for (const [x, y] of [[0, 0], [PL, 0], [0, PW], [PL, PW]] as const) {
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.copy(toWorld(x, y, 0.75)); pole.castShadow = true; group.add(pole);
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.copy(toWorld(x, y, 1.35)).add(new THREE.Vector3(0.2, 0, 0)); group.add(flag);
  }
  // Tore: Netz immer weiß (Designfarben für das Netz werden im Spiel nicht verwendet)
  const net = tex(netTexture('#ffffff', null));
  const procGoals = [buildGoal(0, net), buildGoal(1, net)];
  group.add(...procGoals);

  // Werbebanden (4 m hinter den Seitenlinien, 6 m hinter den Torlinien; Lücke hinter den Toren)
  const adTex = tex(adTexture(d.accent, o.homeColor));
  const adMat = new THREE.MeshStandardMaterial({ map: adTex, emissive: 0xffffff, emissiveMap: adTex, emissiveIntensity: 0.6, roughness: 0.6 }); // LED-Bande: leuchtet im Flutlicht
  const boardGeo = (len: number) => {
    const g = new THREE.BoxGeometry(len, 0.9, 0.12);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len / 30);
    return g;
  };
  const addBoard = (len: number, x: number, z: number, ry: number) => {
    const m = new THREE.Mesh(boardGeo(len), adMat);
    m.position.set(x, 0.45, z); m.rotation.y = ry; m.castShadow = true; group.add(m);
  };
  addBoard(PL + 6, 0, -(PW / 2 + 4), 0);
  // Haupttribüne: Lücke für den Spielertunnel in der Mitte
  const half = (PL + 6) / 2 - 2.6;
  addBoard(half, -(half / 2 + 2.6), PW / 2 + 4, Math.PI);
  addBoard(half, half / 2 + 2.6, PW / 2 + 4, Math.PI);
  for (const s of [-1, 1]) { addBoard(PW / 2 - 6, s * (PL / 2 + 6), -(PW / 4 + 3), s * Math.PI / 2); addBoard(PW / 2 - 6, s * (PL / 2 + 6), PW / 4 + 3, s * Math.PI / 2); }

  // Tribünen nach Design und Kapazität (Form, Seiten, Höhe, Ränge)
  const fill = Math.max(0, Math.min(1, o.fill ?? 0.85));
  // Ränge liegen am Abend im Schatten der Dächer: Beton und Zuschauer deutlich dunkler als der Rasen (Tiefe wie im TV-Bild)
  const concrete = new THREE.MeshStandardMaterial({ color: new THREE.Color(d.stand).multiplyScalar(0.5), roughness: 0.9 });
  // Dach lichtdurchlässig (Polycarbonat): Ränge bleiben von oben sichtbar
  // am Abend dunkel (Untersicht im Schatten, Oberseite nur vom Himmel beleuchtet), leicht durchscheinend
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3c434b, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false });
  const fasciaMat = new THREE.MeshStandardMaterial({ color: d.accent, roughness: 0.6, side: THREE.DoubleSide });
  // Zuschauer: echte Auslastung, Gästeblock, Ultras, Fahnen, Banner, Choreo
  const crowd = buildCrowd({ layout, capacity: o.capacity ?? layout.seats, fill, seat: d.seat, homeColor: o.homeColor, awayColor: o.awayColor, clubColors: d.club_colors, fans: o.fans ?? null, reduced: o.reduced, dim: 0.5 });
  group.add(crowd.group);
  const mainParts: THREE.Object3D[] = [];
  let mainTop = 0;
  // Dach nur auf den Seiten des Typs (gespeichertes Vereinsdesign mit Dach-Schalter: alle Seiten wie bisher)
  const roofed = (s: StandSection) => {
    // Dach ausdrücklich aus ⇒ keins; alte Designs ohne Typ mit Dach ⇒ alle Seiten; sonst Dachseiten des Typs
    if (o.design?.roof === false) return false;
    if (o.design?.roof === true && typeof o.design.type !== 'number') return true;
    const sides = s.side.startsWith('corner:') ? s.side.slice(7).split('-') : [s.side];
    return sides.some((k) => (type.roofSides as string[]).includes(k));
  };
  for (const s of layout.sections) {
    const isMain = s.side === 'main' || s.side.startsWith('corner:main');
    const mesh = new THREE.Mesh(sectionGeometry(s), [concrete, crowd.seatMaterial(s)]);
    mesh.name = `stand:${s.id}`;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (isMain) { mainParts.push(mesh); mainTop = Math.max(mainTop, s.base + s.rows * s.rise + s.backExtra); }
    if (s.top && s.roofH !== null && roofed(s)) {
      const r = roofGeometry(s);
      const rm = new THREE.Mesh(r.roof, roofMat), rf = new THREE.Mesh(r.fascia, fasciaMat);
      group.add(rm, rf);
      if (isMain) { mainParts.push(rm, rf); mainTop = Math.max(mainTop, s.roofH + 1); }
    }
  }
  const mainFrontZ = PW / 2 + 9 - 0.5;
  // Umgebung unterhalb der Ränge
  // kleines Stadion: nur ein schmaler Streifen (Schotter/abgetretener Rasen), sonst Betonsockel unter den Rängen
  const small = type.band === 'klein';
  const ext = small ? layout.depth * 2 + 20 : Math.max(70, layout.depth * 2 + 30);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(PL + ext, PW + ext), new THREE.MeshStandardMaterial({ color: small ? 0x5d634c : 0x3a4044, roughness: 1 }));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02; group.add(apron);

  // Flutlicht am Abend (TV-Optik): Strahler an den Dachkanten, Hauptlicht schräg hinter der Fernsehkamera mit
  // Schatten (Spieler von vorn hell, Schatten zur Gegengerade), drei schattenlose Strahlergruppen aus den
  // anderen Richtungen (gleichmäßig hell wie unter echtem Flutlicht), wenig Himmelslicht ⇒ Tribünen dunkler als
  // der Rasen. Himmelskuppel mit Verlauf, Dunst in der Ferne.
  const sky = skyColors(o.weather);
  const hemi = new THREE.HemisphereLight(0x9fb2cc, 0x22301c, o.weather === 'fog' ? 0.55 : 0.35);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e2, o.weather === 'fog' ? 1.4 : 1.95);
  sun.position.set(-48, 62, 46);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -72; sc.right = 72; sc.top = 56; sc.bottom = -56; sc.near = 20; sc.far = 200;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  group.add(sun, sun.target);
  for (const [x, y, z, i] of [[52, 55, 44, 0.4], [-50, 50, -42, 0.35], [50, 52, -44, 0.35]] as const) {
    const l = new THREE.DirectionalLight(0xf2f4ff, i);
    l.position.set(x, y, z);
    group.add(l);
  }
  const lights = buildFloodlights(layout, o.weather);
  group.add(lights.group);
  mainParts.push(...lights.main);
  // Umgebung außerhalb des Stadions (Himmel mit Sonne in Richtung des Hauptlichts, Gelände, Bäume, Straßen,
  // Parkplätze, Laternen, Häuser bzw. Skyline je Stadiongröße)
  // – am Abend: Nachthimmel, dunkles Gelände, leuchtende Laternen und Fenster
  const sur = buildSurroundings({ band: type.band, seed: type.id, weather: o.weather, halfX: (PL + ext) / 2, halfZ: (PW + ext) / 2, sunDir: sun.position.clone().normalize(), night: sky });
  group.add(sur.group);
  scene.add(group);
  scene.background = sur.horizon.clone();
  // Dunst in der Ferne (Tiefe), Spielfeld unverändert; Nebel = Horizont
  scene.fog = o.weather === 'fog' ? new THREE.Fog(0x59626a, 45, 190) : new THREE.Fog(sur.horizon.getHex(), 190, 680);

  let goals: KitGoal[] | null = null;
  let arch: Architecture | null = null;
  const kitInfo: Stadium['kitInfo'] = { counts: {}, goals: false, fans: 0 };
  const isMainSec = (s: StandSection) => s.side === 'main' || s.side.startsWith('corner:main');
  return {
    group, sun, design: d, layout, crowd, type, pitch,
    get tunnel() { return arch?.tunnel ?? null; },
    kitInfo,
    upgrade(kit, fans) {
      if (kit && !goals) {
        // Tore aus Blender (runde Pfosten, Netzbügel, weißes Netz mit Detailstufen und Netzbewegung)
        for (const g of procGoals) group.remove(g);
        const nt = tex(kitNetTexture('#ffffff', null));
        goals = [buildKitGoal(kit, 0, nt), buildKitGoal(kit, 1, nt)];
        for (const g of goals) group.add(g.group);
        arch = buildArchitecture(kit, { layout, type, roofed, cladding: type.cladding, accent: d.accent });
        group.add(arch.group);
        mainParts.push(...arch.main);
        kitInfo.counts = arch.counts; kitInfo.goals = true;
      }
      if (fans && !crowd.fans) {
        const f = crowd.attachFans(fans, arch?.gaps ?? []);
        for (const s of layout.sections) if (isMainSec(s)) mainParts.push(...f.objectsOf(s.id));
        kitInfo.fans = f.count;
      }
    },
    netHit(p, strength, t) {
      if (!goals) return;
      goals[p[0] > PL / 2 ? 1 : 0]!.hit(p, strength, t);
    },
    update(t) { if (goals) for (const g of goals) g.update(t); },
    cull(cam) {
      const p = cam?.position;
      const hide = !!p && p.z > mainFrontZ && p.y < mainTop + 8 && Math.abs(p.x) < PL / 2 + 25;
      for (const o of mainParts) o.visible = !hide;
    },
    dispose() {
      scene.remove(group);
      crowd.dispose();
      // alles Erzeugte freigeben (Editor baut bei jeder Änderung neu)
      const seen = new Set<unknown>();
      group.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry && !seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose(); }
        const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
        for (const mat of mats) {
          if (seen.has(mat)) continue;
          seen.add(mat);
          const mm = mat as THREE.MeshStandardMaterial;
          if (mm.map && !seen.has(mm.map)) { seen.add(mm.map); mm.map.dispose(); }
          mat.dispose();
        }
      });
      for (const t of textures) t.dispose();
      sun.shadow.map?.dispose();
      lights.dispose();
    },
  };
}
