/**
 * Zuschauer im 3D-Stadion: echte Auslastung (leere Plätze in Sitzfarbe, Blöcke unterschiedlich dicht, ausverkauft = voll),
 * Gästeblock in Gästefarben, Ultras, versetzte Bewegung (bei Toren stärker), wehende Fahnen, Banner an den Brüstungen
 * und Choreos (Pappkarten/Blockfahne) im richtigen Block zur richtigen Zeit – mit Ersatzblock, wenn die Tribüne fehlt.
 *
 * Leistung (iPad): Fans sind ein Shader auf der Sitzfläche (keine Einzelobjekte); Fahnen = 1 Zeichenaufruf
 * (Instanzen), Banner = 1 Zeichenaufruf; pro Bild werden nur wenige Uniforms gesetzt.
 */
import * as THREE from 'three';
import { autoFanCulture, motifPath } from '../lib/fanArt';
import { patternColor } from '../lib/choreo/render';
import { isV2, normalizeChoreo, totalDuration, type BlockflagEl, type CardsEl, type ChoreoV2, type FenceEl, type FlagsEl, type Pattern } from '../lib/choreo/model';
import type { FlagDesign, StadiumView, UltraGroup } from '../lib/matchClient';
import { CROWD_TILE_M, CROWD_TILE_ROWS, CROWD_TILE_SEATS, crowdPlan, regionSpans, seatPoint, type BlockRef, type CrowdPlan, type Span } from './crowdPlan';
import type { StadiumLayout, StandSection } from './stadiumLayout';
import { buildFans3D, imageOf, type FanMeshes, type Fans3D } from './fans3d';
import type { IntroFocus } from './intro';

const PL = 105, PW = 68;

// ------------------------------------------------------------------ Fankultur (wie in der 2D-Ansicht)
export interface TeamLite { clubId: string; name: string; shortName: string; color: string; colorAlt: string; control: 'human' | 'ai' }
export interface CrowdFans {
  homeColors: [string, string]; awayColors: [string, string];
  homeFlags: FlagDesign[]; homeUltras: UltraGroup[]; awayFlags: FlagDesign[];
  awayBanner: string;
  /** Choreo (eigene oder automatische bei wichtigen Spielen) */
  choreo: ChoreoV2 | null;
  /** einfache (alte bzw. automatische) Choreo: sichtbar bis Minute 8 und zu Beginn der 2. Halbzeit */
  legacy: boolean;
  important: boolean;
}

/** Fahnen, Ultras, Gästebanner und Choreo – gleiche Herleitung wie MatchPitch (2D) */
export function fanSetup(stadium: StadiumView | null | undefined, teams: { home: TeamLite; away: TeamLite }, awayColor: string): CrowdFans {
  const fv = stadium?.fans ?? null;
  const atmo = stadium?.atmosphere ?? null;
  const homeClub = fv?.home_club ?? { id: teams.home.clubId, name: teams.home.name, short: teams.home.shortName, control: teams.home.control, colors: [teams.home.color, teams.home.colorAlt] as [string, string] };
  const homeAuto = autoFanCulture(homeClub);
  const ownHome = !!fv && (fv.flags.length > 0 || fv.ultras.length > 0);
  const awayClub = fv?.away ?? { id: teams.away.clubId, name: teams.away.name, short: teams.away.shortName, control: teams.away.control, colors: [teams.away.color, teams.away.colorAlt] as [string, string], flags: [] as FlagDesign[], ultra: null as UltraGroup | null };
  const awayAuto = autoFanCulture(awayClub);
  const homeColors: [string, string] = [homeClub.colors[0] ?? teams.home.color, homeClub.colors[1] ?? teams.home.colorAlt ?? '#ffffff'];
  let choreo: ChoreoV2 | null = null, legacy = false;
  if (fv?.choreo) { choreo = normalizeChoreo(fv.choreo); legacy = !isV2(fv.choreo); }
  else if (atmo?.choreo) {
    legacy = true;
    choreo = normalizeChoreo({ pattern: 'stripes', colors: homeColors, text: (homeClub.short || teams.home.shortName || 'HEIM').toUpperCase(), motif: 'crest', block: 'home_curve' });
  }
  return {
    homeColors, awayColors: [awayClub.colors[0] ?? awayColor, awayClub.colors[1] ?? '#ffffff'],
    homeFlags: ownHome ? fv!.flags : homeAuto.flags,
    homeUltras: ownHome ? fv!.ultras : homeAuto.ultras,
    awayFlags: awayClub.flags?.length ? awayClub.flags : awayAuto.flags,
    awayBanner: awayClub.ultra?.banner || awayClub.ultra?.name || awayAuto.banner,
    choreo, legacy, important: !!atmo?.choreo,
  };
}

// ------------------------------------------------------------------ Texturen
const rngOf = (seed: number) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
const SKIN = ['#f1c9a5', '#e0ac85', '#c68d63', '#8d5a3b', '#5e3b26'];

/**
 * Vollbesetzte Kachel (85 Plätze × 32 Reihen, 6 × 8 px je Platz, ungerade Reihen um einen halben Platz versetzt);
 * welcher Platz besetzt ist, entscheidet der Shader. Hintergrund = Sitzfarbe.
 */
function personTexture(colors: string[], seat: string, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = seat; g.fillRect(0, 0, 512, 256);
  const rnd = rngOf(seed);
  // am Abend wenig grelles Weiß (flimmert aus der Ferne): gedeckte Jacken, Vereinsfarben überwiegen
  const shirts = [...colors, ...colors, ...colors, '#222426', '#2f3338', '#a9adb2', '#4a525c', '#1d3557', '#5c2a2a'];
  for (let rc = 0; rc < CROWD_TILE_ROWS; rc++) {
    const tr = CROWD_TILE_ROWS - 1 - rc; // Reihe von unten (Texturkoordinate)
    const cw = 512 / CROWD_TILE_SEATS; // exakt wie im Shader (Platz = 1/85 der Kachel)
    const sh = (tr % 2) * 0.5;
    const y = rc * 8;
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, y + 7.2, 512, 0.8); // Stufenkante
    for (let col = 0; col < CROWD_TILE_SEATS; col++) {
      const shirt = shirts[Math.floor(rnd() * shirts.length)]!, skin = SKIN[Math.floor(rnd() * SKIN.length)]!;
      for (const x0 of [(col + sh) * cw, (col + sh) * cw - 512]) {
        if (x0 < -cw) continue;
        g.fillStyle = shirt; g.fillRect(x0 + 0.6, y + 3.4, cw - 1.2, 3.8);
        g.fillStyle = skin; g.fillRect(x0 + cw / 2 - 1.4, y + 0.6, 2.8, 2.8);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

const WHITE = (() => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; })();

/** Flaggenmuster in ein Rechteck zeichnen (Form als Maske) */
function paintFlag(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, f: Pick<FlagDesign, 'shape' | 'pattern' | 'colors' | 'text'>) {
  const c = f.colors.length ? f.colors : ['#ffffff'];
  const c0 = c[0]!, c1 = c[1] ?? '#ffffff', c2 = c[2] ?? c0;
  g.save();
  g.beginPath();
  if (f.shape === 'triangle') { g.moveTo(x, y); g.lineTo(x + w, y + h / 2); g.lineTo(x, y + h); }
  else if (f.shape === 'swallow') { g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w * 0.78, y + h / 2); g.lineTo(x + w, y + h); g.lineTo(x, y + h); }
  else g.rect(x, y, w, h);
  g.closePath(); g.clip();
  g.fillStyle = c0; g.fillRect(x, y, w, h);
  g.fillStyle = c1;
  switch (f.pattern) {
    case 'stripes_h': g.fillRect(x, y + h / 3, w, h / 3); if (c.length > 2) { g.fillStyle = c2; g.fillRect(x, y + 2 * h / 3, w, h / 3); } break;
    case 'stripes_v': g.fillRect(x + w / 3, y, w / 3, h); if (c.length > 2) { g.fillStyle = c2; g.fillRect(x + 2 * w / 3, y, w / 3, h); } break;
    case 'halves': g.fillRect(x + w / 2, y, w / 2, h); break;
    case 'diagonal': g.beginPath(); g.moveTo(x, y + h); g.lineTo(x + w, y); g.lineTo(x + w, y + h); g.closePath(); g.fill(); break;
    case 'cross': g.fillRect(x + w * 0.3, y, w * 0.14, h); g.fillRect(x, y + h * 0.43, w, h * 0.14); break;
    case 'checker': for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if ((i + j) % 2) g.fillRect(x + (i * w) / 4, y + (j * h) / 3, w / 4 + 0.5, h / 3 + 0.5); break;
    case 'star': motifPath(g, 'star', x + w * 0.42, y + h / 2, h * 0.34); g.fill(); break;
    default: break;
  }
  if (f.text) {
    g.fillStyle = c.length > 1 && f.pattern === 'solid' ? c1 : '#ffffff';
    g.font = `800 ${Math.round(h * 0.38)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(f.text.toUpperCase().slice(0, 12), x + w * 0.45, y + h / 2, w * 0.8);
  }
  g.restore();
}

/** Choreo-Bild eines Rangs: Muster (gleiche Farbformel wie 2D), Symbol und Text; Leserichtung vom Spielfeld aus */
function paintChoreo(el: CardsEl | BlockflagEl, s: StandSection, span: Span, flip: boolean, withText: boolean): THREE.CanvasTexture {
  const lenM = (span.f1 - span.f0) * s.seats / Math.max(1, s.rows) * 0.5; // Meter entlang der Front (2 Plätze/m)
  const rows = Math.max(1, span.r1 - span.r0);
  const W = Math.max(16, Math.min(1024, Math.round(lenM * 4))), H = Math.max(8, Math.min(256, Math.round(rows * 4)));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const depthM = rows * s.rowDepth;
  const ext = { u0: 0, u1: lenM, v1: depthM };
  const cs = el.colors.length ? el.colors : ['#ffffff'];
  // vom Spielfeld aus lesbar: ganzes Bild spiegeln, wenn die Front nach links läuft
  if (flip) { g.translate(W, 0); g.scale(-1, 1); }
  // grob je Platz (Pappkarten-Raster), Muster über Meter wie im 2D-Editor
  const step = 2;
  for (let px = 0; px < W; px += step) for (let py = 0; py < H; py += step) {
    const u = (px / W) * lenM, v = (1 - py / H) * depthM;
    g.fillStyle = patternColor(el.pattern as Pattern, cs, u, v, ext);
    g.fillRect(px, py, step, step);
  }
  const motif = el.motif && el.motif !== 'none' ? el.motif : null;
  const text = withText && el.text ? el.text.toUpperCase() : '';
  const fg = cs.length > 1 ? cs[1]! : '#ffffff';
  g.fillStyle = fg; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = Math.max(1, H * 0.02);
  const mSize = H * 0.36;
  let tx = W / 2, tw = W * 0.86;
  if (motif && withText) {
    const mx = text ? W * 0.18 : W / 2;
    g.fillStyle = cs[cs.length > 2 ? 2 : 1] ?? '#ffffff';
    motifPath(g, motif, mx, H / 2, mSize); g.fill();
    if (text) { tx = W * 0.6; tw = W * 0.7; }
  }
  if (text) {
    g.fillStyle = fg;
    g.font = `800 ${Math.round(H * 0.5)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.strokeText(text, tx, H * 0.52, tw); g.fillText(text, tx, H * 0.52, tw);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Läuft der Anteil f einer Tribüne vom Spielfeld aus gesehen nach links? (dann Bild spiegeln) */
function readsMirrored(s: StandSection): boolean {
  const p = seatPoint(s, 0.5, 0);
  return p.tx * -p.ny + p.ty * p.nx < 0;
}

// ------------------------------------------------------------------ Zuschauer-Shader
interface SeatUniforms {
  uFill: { value: number }; uSpread: { value: number }; uSeed: { value: number }; uRows: { value: number };
  uLen: { value: THREE.Vector3 }; uAway: { value: THREE.Vector4 }; uAwayFill: { value: number }; uUltra: { value: THREE.Vector4 };
  uSeat: { value: THREE.Color }; uAwayMap: { value: THREE.Texture }; uPeople: { value: number };
  uChoreoMap: { value: THREE.Texture }; uChoreo: { value: THREE.Vector4 }; uChoreoFx: { value: THREE.Vector4 };
}
const spanVec = (s: Span | null) => (s ? new THREE.Vector4(s.f0, s.f1, s.r0, s.r1) : new THREE.Vector4(-1, -1, 0, 0));

const SEAT_FRAG_HEAD = /* glsl */`
uniform float uTime; uniform vec2 uExcite;
uniform float uFill; uniform float uSpread; uniform float uSeed; uniform float uRows;
uniform vec3 uLen; uniform vec4 uAway; uniform float uAwayFill; uniform vec4 uUltra; uniform vec3 uSeat;
uniform sampler2D uAwayMap; uniform sampler2D uChoreoMap; uniform vec4 uChoreo; uniform vec4 uChoreoFx; uniform float uPeople; uniform float uDim;
float fdH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
bool fdIn(vec4 sp, float f, float row){ return sp.x >= 0.0 && f >= sp.x && f <= sp.y && row >= sp.z && row < sp.w; }
`;
const SEAT_FRAG_MAP = /* glsl */`
{
  vec2 uv0 = vMapUv;
  vec2 gx = dFdx(uv0), gy = dFdy(uv0);
  float rowG = floor(uv0.y * ${CROWD_TILE_ROWS}.0);
  float sh = mod(mod(rowG, ${CROWD_TILE_ROWS}.0), 2.0) * 0.5;
  float cx = uv0.x * ${CROWD_TILE_SEATS}.0 - sh;
  float col = floor(cx);
  float cy = fract(uv0.y * ${CROWD_TILE_ROWS}.0);
  float frac = uv0.x / max(1e-4, mix(uLen.x, uLen.y, clamp(uv0.y / max(1e-4, uLen.z), 0.0, 1.0)));
  float r = fdH(vec2(col, rowG) + uSeed);
  float blk = fdH(vec2(floor(col / 12.0), floor(rowG / 9.0)) + uSeed * 1.7);
  float rowFrac = rowG / max(1.0, uRows);
  float f = uFill + (blk - 0.5) * 2.0 * uSpread + (0.5 - rowFrac) * uSpread * 0.8;
  bool aw = fdIn(uAway, frac, rowG);
  bool ul = fdIn(uUltra, frac, rowG);
  if (aw) f = uAwayFill;
  if (ul) f = 1.0;
  // 3D-Fans aktiv (uPeople = 0): nur Sitze zeichnen, die Fans stehen als Modelle darauf
  float occ = step(r, f) * uPeople;
  // versetzte Bewegung: ein Teil der Fans wippt, bei Toren springen fast alle
  float ex = aw ? uExcite.y : uExcite.x;
  if (ul) ex = max(ex, 0.55);
  float act = step(fract(r * 13.7), 0.22 + 0.75 * ex);
  float ph = r * 6.2831 + uTime * (2.6 + 3.2 * ex + r);
  float bob = act * (0.05 + 0.34 * ex) * max(0.0, sin(ph));
  vec2 suv = uv0 - vec2(0.0, bob / ${CROWD_TILE_ROWS}.0);
  float inCell = step(rowG, suv.y * ${CROWD_TILE_ROWS}.0);
  vec4 person = aw ? textureGrad(uAwayMap, suv, gx, gy) : textureGrad(map, suv, gx, gy);
  vec3 seatC = uSeat * (0.72 + 0.28 * smoothstep(0.1, 0.65, cy));
  vec3 cc3 = mix(seatC, person.rgb, occ * inCell);
  // Choreo: Pappkarten je Platz (mit Fugen) oder durchgehende Blockfahne
  if (uChoreoFx.x > 0.0 && fdIn(uChoreo, frac, rowG) && (uPeople > 0.5 || uChoreoFx.y > 0.5)) {
    vec2 cuv = vec2((frac - uChoreo.x) / max(1e-4, uChoreo.y - uChoreo.x), (uv0.y * ${CROWD_TILE_ROWS}.0 - uChoreo.z) / max(1.0, uChoreo.w - uChoreo.z));
    float m = uChoreoFx.w;
    float key = m < 0.5 ? 0.0 : m < 1.5 ? cuv.x : m < 2.5 ? 1.0 - cuv.y : cuv.y;
    float shown = step(key, uChoreoFx.z * 1.05);
    vec4 ch = texture(uChoreoMap, cuv);
    bool flag = uChoreoFx.y > 0.5;
    vec2 lc = vec2(fract(cx), cy);
    float card = flag ? 1.0 : step(0.07, lc.x) * step(lc.x, 0.93) * step(0.1, lc.y) * step(lc.y, 0.97);
    float shade = flag ? 0.84 + 0.16 * sin(cuv.x * 38.0 + cuv.y * 6.0 + uTime * 1.7) : 0.88 + 0.22 * r;
    cc3 = mix(cc3, ch.rgb * shade, uChoreoFx.x * shown * card * ch.a);
  }
  diffuseColor.rgb *= cc3 * uDim;
}
`;

// ------------------------------------------------------------------ Fahnen (Instanzen, Schwenken im Vertex-Shader)
const FLAG_COLS = 4, FLAG_ROWS = 8;
function flagGeometry(): THREE.BufferGeometry {
  // Tuch (6 × 1 Segmente, x 0…1, y 0…1) + Stab (zwei gekreuzte schmale Flächen, y 0…1)
  const pos: number[] = [], uv: number[] = [], part: number[] = [], idx: number[] = [];
  const NX = 6;
  for (let j = 0; j <= 1; j++) for (let i = 0; i <= NX; i++) { pos.push(i / NX, j, 0); uv.push(i / NX, j); part.push(0); }
  for (let j = 0; j < 1; j++) for (let i = 0; i < NX; i++) { const a = i + j * (NX + 1), b = a + 1, c = a + NX + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
  const w = 0.022;
  for (const [dx, dz] of [[w, 0], [0, w]] as const) {
    const o = pos.length / 3;
    pos.push(-dx, 0, -dz, dx, 0, dz, dx, 1, dz, -dx, 1, -dz);
    for (let k = 0; k < 4; k++) { uv.push(0.5, 0.5); part.push(1); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface FlagSpec { design: Pick<FlagDesign, 'shape' | 'pattern' | 'colors' | 'text' | 'size'>; s: StandSection; f: number; row: number; side: 0 | 1; group: string }
// groß genug, dass die Kurven auch aus der TV-Totale als wehende Fahnen lesbar sind
const FLAG_W: Record<FlagDesign['size'], number> = { s: 1.5, m: 2.1, l: 2.8 };

// ------------------------------------------------------------------ Banner (ein Atlas, ein Zeichenaufruf)
interface BannerSpec { text: string; colors: string[]; s: StandSection; f0: number; f1: number; h: number; group: string }

export interface CrowdStats {
  attendance: number; occupied: number; soldOut: boolean;
  away: BlockRef | null; ultras: BlockRef | null; home: BlockRef | null;
  flags: number; banners: number;
  /** 3D-Fans (0 = Zuschauer als Sitzflächen-Shader) und davon nah im feinen Modell */
  fans3d?: number; near?: number; far?: number;
  /** sichtbare Choreo-Elemente je Rang (Prüfstand) */
  choreo: Array<{ el: string; section: string; fallback: boolean }>;
}

export interface Crowd {
  group: THREE.Group;
  plan: CrowdPlan;
  stats: CrowdStats;
  /** alle eigenen Texturen (Vorab-Hochladen, solange die Ansicht noch verborgen ist) */
  textures: readonly THREE.Texture[];
  /** Material der Sitzfläche eines Rangs */
  seatMaterial(s: StandSection): THREE.Material;
  /** Torjubel: Fans der Seite springen, die anderen werden still */
  cheer(side: 'home' | 'away'): void;
  /** je Bild: Zeit (s), Einlauf (Choreo-Szenen) oder Spielminute; Kamera für die Detailstufen der 3D-Fans */
  update(t: number, dt: number, ctx: { walkout: { elapsedMs: number; totalMs: number } | null; minute: number; cam?: THREE.Camera | null }): void;
  /** 3D-Fans einsetzen (Modelle geladen); gaps = freie Plätze (Treppen, Mundlöcher, Tunnel) */
  attachFans(meshes: FanMeshes, gaps: Array<{ section: string; f0: number; f1: number; r0: number; r1: number }>): Fans3D;
  readonly fans: Fans3D | null;
  /** Choreo im Bild (größter Bereich) für die Eröffnungskamera, null = keine */
  choreoFocus(): IntroFocus | null;
  dispose(): void;
}

export interface CrowdOptions {
  layout: StadiumLayout; capacity: number; fill: number; seat: string;
  homeColor: string; awayColor: string; clubColors: boolean;
  fans?: CrowdFans | null;
  reduced?: boolean;
  /** Helligkeit der Ränge (Abend unter Dach < 1) */
  dim?: number;
}

export function buildCrowd(o: CrowdOptions): Crowd {
  const { layout } = o;
  const fans = o.fans ?? null;
  const ultraGroup = fans?.homeUltras[0] ?? null;
  const plan = crowdPlan(layout, o.fill, { capacity: o.capacity, ultrasBlock: ultraGroup?.block ?? null, ultras: !!fans || o.fill > 0.3 });
  const textures: THREE.Texture[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  const group = new THREE.Group();
  group.name = 'crowd';
  const shared = { uTime: { value: 0 }, uExcite: { value: new THREE.Vector2(0.1, 0.1) }, uDim: { value: o.dim ?? 1 } };

  const hc = fans?.homeColors ?? [o.homeColor, '#ffffff'];
  const ac = fans?.awayColors ?? [o.awayColor, '#ffffff'];
  const pal = {
    home: o.clubColors || fans ? [hc[0], hc[0], hc[1]] : ['#2b2b2b', '#e8e8e8', '#5a6470'],
    mixed: o.clubColors || fans ? [hc[0], ac[0], '#ffffff'] : ['#2b2b2b', '#e8e8e8', '#1d3557'],
    away: [ac[0], ac[0], ac[1]],
  };
  const texOf = new Map<string, THREE.CanvasTexture>();
  const personTex = (k: 'home' | 'mixed' | 'away') => {
    let t = texOf.get(k);
    if (!t) { t = personTexture(pal[k], o.seat, k === 'home' ? 37 : k === 'away' ? 41 : 23); texOf.set(k, t); textures.push(t); }
    return t;
  };

  const seatUniforms = new Map<string, SeatUniforms>();
  const seatMats = new Map<string, THREE.MeshStandardMaterial>();
  const seatColor = new THREE.Color(o.seat);
  for (const s of layout.sections) {
    const sc = plan.sections[s.id]!;
    const lenF = runLength(s, s.setback) / CROWD_TILE_M, lenB = runLength(s, s.setback + s.rows * s.rowDepth) / CROWD_TILE_M;
    const u: SeatUniforms = {
      uFill: { value: sc.fill }, uSpread: { value: sc.spread }, uSeed: { value: sc.seed }, uRows: { value: s.rows },
      uLen: { value: new THREE.Vector3(lenF, lenB, s.rows / CROWD_TILE_ROWS) },
      uAway: { value: spanVec(sc.away) }, uAwayFill: { value: sc.awayFill }, uUltra: { value: spanVec(sc.ultra) },
      uSeat: { value: seatColor }, uAwayMap: { value: sc.away ? personTex('away') : WHITE },
      uChoreoMap: { value: WHITE }, uChoreo: { value: new THREE.Vector4(-1, -1, 0, 0) }, uChoreoFx: { value: new THREE.Vector4(0, 0, 1, 0) },
      uPeople: { value: 1 },
    };
    const m = new THREE.MeshStandardMaterial({ map: personTex(sc.palette), roughness: 0.95 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared, u);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${SEAT_FRAG_HEAD}`)
        .replace('#include <map_fragment>', SEAT_FRAG_MAP);
    };
    m.customProgramCacheKey = () => 'fd-crowd-v2';
    seatUniforms.set(s.id, u);
    seatMats.set(s.id, m);
    disposables.push(m);
  }

  // ---------------- Choreo vorbereiten: Bild je (Element, Rang)
  const choreo = fans?.choreo ?? null;
  interface ChoreoPart { el: CardsEl | BlockflagEl; s: StandSection; span: Span; tex: THREE.CanvasTexture; fallback: boolean }
  const parts: ChoreoPart[] = [];
  if (choreo) {
    for (const el of choreo.elements) {
      if (el.kind !== 'cards' && el.kind !== 'blockflag') continue;
      const spans = regionSpans(layout, el.regions, plan.home);
      // Text nur einmal: auf dem größten Teilbereich
      let big = -1, bigN = 0;
      spans.forEach((x, i) => { const n = (x.span.f1 - x.span.f0) * x.section.seats; if (n > bigN) { bigN = n; big = i; } });
      spans.forEach((x, i) => {
        const tex = paintChoreo(el, x.section, x.span, readsMirrored(x.section), i === big);
        textures.push(tex);
        parts.push({ el, s: x.section, span: x.span, tex, fallback: x.fallback });
      });
    }
  }
  const sceneStart: number[] = [];
  if (choreo) { let a = 0; for (const s of choreo.scenes) { sceneStart.push(a); a += s.dur; } }
  const D = choreo ? Math.max(1, totalDuration(choreo)) : 1;

  // ---------------- Fahnen
  const flagSpecs: FlagSpec[] = [];
  const rnd = rngOf(7919);
  const homeSec = plan.home ? layout.sections.find((s) => s.id === plan.home!.section) ?? null : null;
  const flagScale = (fans?.important ? 1 : 0.6) * Math.max(0.35, Math.min(1, o.fill * 1.3));
  const rowsFor = (s: StandSection) => Math.max(1, Math.min(s.rows, 26));
  if (homeSec && plan.home && o.fill > 0.08) {
    const sp = plan.home.span;
    const designs = fans?.homeFlags ?? [{ shape: 'rect', size: 'm', pattern: 'stripes_h', colors: [hc[0], hc[1]], count: 6 } as FlagDesign];
    for (const d of designs) {
      const n = Math.max(1, Math.round((d.count ?? 4) * flagScale));
      const a = d.from ?? 0.1, b = d.to ?? 0.9;
      for (let i = 0; i < n; i++) {
        const fr = a + (b - a) * ((i + 0.5) / n);
        flagSpecs.push({ design: d, s: homeSec, f: sp.f0 + (sp.f1 - sp.f0) * fr, row: Math.floor(rnd() * rowsFor(homeSec) * 0.8), side: 0, group: 'home' });
      }
    }
    // Ultras-Fahnen im Ultras-Block
    const ub = plan.ultras ? layout.sections.find((s) => s.id === plan.ultras!.section) : null;
    for (const g of fans?.homeUltras ?? []) {
      if (!ub || !plan.ultras || !g.flag) continue;
      const n = Math.max(1, Math.min(10, Math.round((g.flags ?? 4) * Math.max(0.6, flagScale))));
      for (let i = 0; i < n; i++) flagSpecs.push({ design: g.flag, s: ub, f: plan.ultras.span.f0 + (plan.ultras.span.f1 - plan.ultras.span.f0) * ((i + 0.5) / n), row: Math.floor(rnd() * rowsFor(ub) * 0.6), side: 0, group: 'ultras' });
    }
  }
  // Gästefahnen im Gästeblock
  const awaySec = plan.away ? layout.sections.find((s) => s.id === plan.away!.section) ?? null : null;
  if (awaySec && plan.away) {
    const sp = plan.away.span;
    const designs = fans?.awayFlags ?? [{ shape: 'rect', size: 'm', pattern: 'halves', colors: [ac[0], ac[1]], count: 3 } as FlagDesign];
    let k = 0;
    for (const d of designs) {
      const n = Math.max(1, Math.min(4, Math.round((d.count ?? 3) * 0.5 * flagScale)));
      for (let i = 0; i < n; i++, k++) flagSpecs.push({ design: d, s: awaySec, f: sp.f0 + (sp.f1 - sp.f0) * ((k * 0.37 + 0.2) % 1), row: Math.floor(rnd() * rowsFor(awaySec) * 0.7), side: 1, group: 'away' });
    }
  }
  // Schwenkfahnen der Choreo (beständige immer, übrige in ihren Szenen)
  if (choreo) {
    for (const el of choreo.elements) {
      if (el.kind !== 'flags') continue;
      const fe = el as FlagsEl;
      const spans = regionSpans(layout, fe.regions, plan.home);
      if (!spans.length) continue;
      const n = Math.min(24, fe.count);
      for (let i = 0; i < n; i++) {
        const x = spans[i % spans.length]!;
        const fr = (Math.floor(i / spans.length) + 0.5) / Math.ceil(n / spans.length);
        flagSpecs.push({ design: { ...fe.flag, size: fe.size === 'swing_l' ? 'l' : fe.size === 'double' ? 'm' : 's' }, s: x.section, f: x.span.f0 + (x.span.f1 - x.span.f0) * fr, row: Math.floor(rnd() * rowsFor(x.section) * 0.7), side: 0, group: `el:${fe.id}` });
      }
    }
  }
  const flagsShown = flagSpecs.slice(0, FLAG_COLS * FLAG_ROWS * 4);
  let flagMesh: THREE.InstancedMesh | null = null;
  let flagVis: THREE.InstancedBufferAttribute | null = null;
  if (flagsShown.length) {
    // Atlas der Fahnenmotive (eine Zelle je Motiv, letzte Zelle = Stab)
    const cvs = document.createElement('canvas');
    cvs.width = 512; cvs.height = 512;
    const g = cvs.getContext('2d')!;
    const cw = 512 / FLAG_COLS, ch = 512 / FLAG_ROWS;
    const cell = new Map<string, number>();
    const cellOf = (d: FlagSpec['design']) => {
      const key = JSON.stringify([d.shape, d.pattern, d.colors, d.text ?? '']);
      let i = cell.get(key);
      if (i === undefined) {
        i = Math.min(cell.size, FLAG_COLS * FLAG_ROWS - 2);
        cell.set(key, i);
        paintFlag(g, (i % FLAG_COLS) * cw + 2, Math.floor(i / FLAG_COLS) * ch + 2, cw - 4, ch - 4, d);
      }
      return i;
    };
    const poleCell = FLAG_COLS * FLAG_ROWS - 1;
    g.fillStyle = '#3a3a3a'; g.fillRect((poleCell % FLAG_COLS) * cw, Math.floor(poleCell / FLAG_COLS) * ch, cw, ch);
    const geo = flagGeometry();
    const N = flagsShown.length;
    const aCell = new Float32Array(N), aSize = new Float32Array(N * 2), aPhase = new Float32Array(N), aSide = new Float32Array(N), aVis = new Float32Array(N).fill(1);
    flagsShown.forEach((f, i) => {
      aCell[i] = cellOf(f.design);
      const w = FLAG_W[f.design.size ?? 'm'] * (f.design.shape === 'banner' ? 1.5 : 1);
      aSize[i * 2] = w; aSize[i * 2 + 1] = w * (f.design.shape === 'square' ? 1 : f.design.shape === 'banner' ? 0.38 : 0.66);
      aPhase[i] = rnd() * 6.283; aSide[i] = f.side;
    });
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(aCell, 1));
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(aSize, 2));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(aPhase, 1));
    geo.setAttribute('aSideF', new THREE.InstancedBufferAttribute(aSide, 1));
    flagVis = new THREE.InstancedBufferAttribute(aVis, 1);
    geo.setAttribute('aVis', flagVis);
    const atlas = new THREE.CanvasTexture(cvs);
    atlas.colorSpace = THREE.SRGBColorSpace;
    textures.push(atlas);
    const mat = new THREE.MeshStandardMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
uniform float uTime; uniform vec2 uExcite;
attribute float aPart; attribute float aCell; attribute vec2 aSize; attribute float aPhase; attribute float aSideF; attribute float aVis;
vec2 fdRot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
{
  float cellX = mod(aCell, ${FLAG_COLS}.0), cellY = floor(aCell / ${FLAG_COLS}.0);
  vec2 cuv = aPart > 0.5 ? vec2(0.5) : uv;
  float ci = aPart > 0.5 ? ${FLAG_COLS * FLAG_ROWS - 1}.0 : aCell;
  cellX = mod(ci, ${FLAG_COLS}.0); cellY = floor(ci / ${FLAG_COLS}.0);
  vMapUv = vec2((cellX + 0.02 + cuv.x * 0.96) / ${FLAG_COLS}.0, 1.0 - (cellY + 0.02 + (1.0 - cuv.y) * 0.96) / ${FLAG_ROWS}.0);
}`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
float fdEx = aSideF > 0.5 ? uExcite.y : uExcite.x;
float fdA = sin(uTime * (1.5 + 1.2 * fdEx) + aPhase) * (0.5 + 0.45 * fdEx);
objectNormal.xy = fdRot(objectNormal.xy, fdA);`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float poleH = aSize.y + 1.5;
  vec3 p;
  if (aPart > 0.5) p = vec3(position.x, position.y * poleH, position.z);
  else {
    float x = position.x * aSize.x;
    p = vec3(x, poleH - aSize.y + position.y * aSize.y, sin(uTime * 7.0 + position.x * 4.0 + aPhase) * 0.14 * position.x * aSize.x);
  }
  vec2 piv = vec2(0.0, 0.3);
  p.xy = fdRot(p.xy - piv, fdA) + piv;
  transformed = p * step(0.5, aVis);
}`);
    };
    mat.customProgramCacheKey = () => 'fd-flags-v1';
    disposables.push(mat, geo);
    flagMesh = new THREE.InstancedMesh(geo, mat, N);
    flagMesh.name = 'crowd:flags';
    const m4 = new THREE.Matrix4(), xA = new THREE.Vector3(), yA = new THREE.Vector3(0, 1, 0), zA = new THREE.Vector3();
    flagsShown.forEach((f, i) => {
      const p = seatPoint(f.s, f.f, f.row, 0.9);
      zA.set(-p.nx, 0, -p.ny);
      xA.set(-p.ny, 0, p.nx);
      m4.makeBasis(xA, yA, zA).setPosition(p.x - PL / 2, p.h, p.y - PW / 2);
      flagMesh!.setMatrixAt(i, m4);
    });
    flagMesh.frustumCulled = false;
    group.add(flagMesh);
  }

  // ---------------- Banner an den Brüstungen
  const banners: BannerSpec[] = [];
  const front = (s: StandSection | null | undefined, sp: Span | undefined, len: number) => {
    if (!s || !sp) return null;
    const total = runLength(s, s.setback);
    const w = Math.min(len / total, (sp.f1 - sp.f0) * 0.95);
    const mid = (sp.f0 + sp.f1) / 2;
    return { f0: mid - w / 2, f1: mid + w / 2 };
  };
  const textLen = (t: string) => Math.max(6, Math.min(26, 2.2 + t.length * 0.85));
  if (fans) {
    const us = plan.ultras ? layout.sections.find((s) => s.id === plan.ultras!.section) : homeSec;
    const usp = plan.ultras?.span ?? plan.home?.span;
    const gs = fans.homeUltras.slice(0, 2);
    gs.forEach((g, i) => {
      const t = (g.banner || g.name).toUpperCase();
      const r = front(us, usp && (gs.length > 1 ? { ...usp, f0: i ? (usp.f0 + usp.f1) / 2 : usp.f0, f1: i ? usp.f1 : (usp.f0 + usp.f1) / 2 } : usp), textLen(t));
      if (us && r) banners.push({ text: t, colors: g.colors.length ? g.colors : hc, s: us, ...r, h: 1, group: 'ultras' });
    });
    if (awaySec && plan.away && fans.awayBanner) {
      const t = fans.awayBanner.toUpperCase();
      const r = front(awaySec, plan.away.span, textLen(t));
      if (r) banners.push({ text: t, colors: ac, s: awaySec, ...r, h: 1, group: 'away' });
    }
    for (const el of choreo?.elements ?? []) {
      if (el.kind !== 'fence') continue;
      const fe = el as FenceEl;
      const spans = regionSpans(layout, [{ side: fe.side, from: fe.from, to: fe.to, tiers: ['lower'] }], plan.home);
      const x = spans[0];
      if (!x) continue;
      banners.push({ text: fe.text.toUpperCase(), colors: fe.colors, s: x.section, f0: x.span.f0, f1: x.span.f1, h: Math.min(2.2, fe.h), group: `el:${fe.id}` });
    }
  }
  let bannerVisAttr: THREE.BufferAttribute | null = null;
  const bannerVerts: number[] = [];
  if (banners.length) {
    const rowsN = 16, cvs = document.createElement('canvas');
    cvs.width = 1024; cvs.height = 1024;
    const g = cvs.getContext('2d')!;
    const pos: number[] = [], uv: number[] = [], vis: number[] = [];
    banners.slice(0, rowsN).forEach((b, i) => {
      // Bild der Bannerzeile (Seitenverhältnis wie das Banner)
      const lenM = (b.f1 - b.f0) * runLength(b.s, b.s.setback);
      const tmp = document.createElement('canvas');
      tmp.height = 64; tmp.width = Math.max(64, Math.min(2048, Math.round(64 * lenM / b.h)));
      const t = tmp.getContext('2d')!;
      const cs = b.colors.length ? b.colors : ['#ffffff'];
      const bw = tmp.width;
      for (let k = 0; k < cs.length; k++) { t.fillStyle = cs[k]!; t.fillRect((bw * k) / cs.length, 0, bw / cs.length + 1, 64); }
      if (cs.length < 2) { t.fillStyle = 'rgba(0,0,0,0.25)'; t.fillRect(0, 54, bw, 10); }
      t.fillStyle = cs.length > 1 ? '#ffffff' : '#111111';
      t.strokeStyle = 'rgba(0,0,0,0.55)'; t.lineWidth = 4;
      t.font = '800 46px "Barlow Condensed", "Arial Narrow", sans-serif';
      t.textAlign = 'center'; t.textBaseline = 'middle';
      t.strokeText(b.text, bw / 2, 34, bw * 0.94); t.fillText(b.text, bw / 2, 34, bw * 0.94);
      const flip = readsMirrored(b.s);
      g.save();
      if (flip) { g.translate(1024, 0); g.scale(-1, 1); }
      g.drawImage(tmp, 0, i * 64, 1024, 64);
      g.restore();
      // Fläche vor der Brüstung (Unterrang: Brüstung 0…1,2 m; höhere Ränge an ihrer Front)
      const d = b.s.setback - 0.07;
      const h0 = b.s.tier === 0 ? 0.08 : b.s.base - 1.45, h1 = h0 + b.h;
      const seg = 8;
      for (let k = 0; k < seg; k++) {
        const fa = b.f0 + ((b.f1 - b.f0) * k) / seg, fb = b.f0 + ((b.f1 - b.f0) * (k + 1)) / seg;
        const A = frontPoint(b.s, fa, d), B = frontPoint(b.s, fb, d);
        const ua = k / seg, ub = (k + 1) / seg;
        const v0 = 1 - (i + 1) / rowsN + 0.002, v1 = 1 - i / rowsN - 0.002;
        const q = [[A, h0, ua, v0], [B, h0, ub, v0], [B, h1, ub, v1], [A, h0, ua, v0], [B, h1, ub, v1], [A, h1, ua, v1]] as const;
        for (const [P, hh, uu, vv] of q) { pos.push(P[0] - PL / 2, hh, P[1] - PW / 2); uv.push(uu, vv); vis.push(1); bannerVerts.push(i); }
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    bannerVisAttr = new THREE.Float32BufferAttribute(vis, 1);
    geo.setAttribute('aVis', bannerVisAttr);
    geo.computeVertexNormals();
    const atlas = new THREE.CanvasTexture(cvs);
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.anisotropy = 4;
    textures.push(atlas);
    const mat = new THREE.MeshStandardMaterial({ map: atlas, side: THREE.DoubleSide, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aVis;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed *= step(0.5, aVis);');
    };
    mat.customProgramCacheKey = () => 'fd-banner-v1';
    disposables.push(mat, geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'crowd:banners';
    group.add(mesh);
  }

  // ---------------- Rauch in Vereinsfarbe über dem Ultra-Block (Einlauf, nach Heimtoren stärker)
  const smoke: Array<{ sp: THREE.Sprite; base: THREE.Vector3; ph: number; size: number }> = [];
  let smokeMat: THREE.SpriteMaterial | null = null;
  {
    const us = plan.ultras ? layout.sections.find((s) => s.id === plan.ultras!.section) ?? null : null;
    if (us && plan.ultras && o.fill > 0.3) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d')!;
      const r = rngOf(4711);
      for (let k = 0; k < 9; k++) {
        const x = 34 + r() * 60, y = 34 + r() * 60, rad = 24 + r() * 30;
        const gr = g.createRadialGradient(x, y, 0, x, y, rad);
        gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      textures.push(tex);
      const tint = new THREE.Color(hc[0]).lerp(new THREE.Color('#ffffff'), 0.35);
      smokeMat = new THREE.SpriteMaterial({ map: tex, color: tint, transparent: true, depthWrite: false, opacity: 0, fog: true });
      disposables.push(smokeMat);
      const sp = plan.ultras.span, n = 7;
      for (let i = 0; i < n; i++) {
        const f = sp.f0 + (sp.f1 - sp.f0) * ((i + 0.5) / n);
        const p = seatPoint(us, f, Math.min(us.rows - 1, 3 + (i % 3) * 4));
        const sprite = new THREE.Sprite(smokeMat);
        const base = new THREE.Vector3(p.x - PL / 2, p.h + 1.5, p.y - PW / 2);
        sprite.position.copy(base);
        sprite.renderOrder = 6;
        sprite.name = 'crowd:smoke';
        group.add(sprite);
        smoke.push({ sp: sprite, base, ph: i * 0.37, size: 6 + (i % 3) * 2.5 });
      }
    }
  }

  const stats: CrowdStats = {
    attendance: plan.attendance, occupied: plan.occupied, soldOut: plan.soldOut,
    away: plan.away, ultras: plan.ultras, home: plan.home,
    flags: flagsShown.length, banners: Math.min(16, banners.length), choreo: [],
  };

  // ---------------- Stimmung
  const mood = { home: 0.1, away: 0.1, goalHome: 0, goalAway: 0 };
  let lastGroups = '';
  const setGroups = (visible: Set<string>) => {
    const key = [...visible].sort().join('|');
    if (key === lastGroups) return;
    lastGroups = key;
    const on = (g: string) => !g.startsWith('el:') || visible.has(g);
    if (flagVis) { flagsShown.forEach((f, i) => { flagVis!.setX(i, on(f.group) ? 1 : 0); }); flagVis.needsUpdate = true; }
    if (bannerVisAttr) { bannerVerts.forEach((bi, k) => bannerVisAttr!.setX(k, on(banners[bi]!.group) ? 1 : 0)); bannerVisAttr.needsUpdate = true; }
    fans3d?.setGroups(on);
  };
  const persistent = new Set((choreo?.elements ?? []).filter((e) => e.persist).map((e) => `el:${e.id}`));

  // ---------------- 3D-Fans (nach dem Laden der Modelle)
  let fans3d: Fans3D | null = null;
  const lastPart = new Map<string, ChoreoPart | null>();
  const partImg = new Map<ChoreoPart, ReturnType<typeof imageOf>>();
  const flagM = new THREE.Matrix4(), flagQ = new THREE.Quaternion(), flagS = new THREE.Vector3(1, 1, 1);

  return {
    group, plan, stats, textures,
    seatMaterial: (s) => seatMats.get(s.id)!,
    get fans() { return fans3d; },
    attachFans(meshes, gaps) {
      if (fans3d) return fans3d;
      fans3d = buildFans3D({
        layout, plan, meshes, gaps, reduced: o.reduced,
        palettes: { home: pal.home, mixed: pal.mixed, away: pal.away },
        flags: flagsShown.map((f) => ({ s: f.s, f: f.f, row: f.row, group: f.group })),
        // Spruchbänder der Choreo halten Fans der ersten Reihe; Zaunfahnen der Ultras/Gäste hängen
        banners: banners.slice(0, 16).filter((b) => b.group.startsWith('el:')).map((b) => ({ s: b.s, f0: b.f0, f1: b.f1, group: b.group })),
      });
      group.add(fans3d.group);
      for (const u of seatUniforms.values()) u.uPeople.value = 0;
      // Fahnen in die Hand des Trägers
      if (flagMesh) {
        flagsShown.forEach((_, i) => {
          const a = fans3d!.flagAnchor(i);
          if (!a) return;
          flagMesh!.getMatrixAt(i, flagM);
          flagM.decompose(new THREE.Vector3(), flagQ, flagS);
          flagM.compose(a, flagQ, flagS);
          flagMesh!.setMatrixAt(i, flagM);
        });
        flagMesh.instanceMatrix.needsUpdate = true;
      }
      stats.fans3d = fans3d.count;
      lastGroups = '';
      lastPart.clear();
      return fans3d;
    },
    choreoFocus() {
      let best: ChoreoPart | null = null, n = 0;
      for (const p of parts) { const k = (p.span.f1 - p.span.f0) * p.s.seats; if (k > n) { n = k; best = p; } }
      if (!best) return null;
      const sp = seatPoint(best.s, (best.span.f0 + best.span.f1) / 2, (best.span.r0 + best.span.r1) / 2);
      return { x: sp.x, y: sp.y, h: sp.h, nx: sp.nx, ny: sp.ny };
    },
    cheer(side) {
      if (side === 'home') { mood.goalHome = 1; mood.goalAway = 0; } else { mood.goalAway = 1; mood.goalHome = 0; }
    },
    update(t, dt, ctx) {
      shared.uTime.value = o.reduced ? 0 : t;
      const walk = !!ctx.walkout;
      mood.goalHome = Math.max(0, mood.goalHome - dt / 9);
      mood.goalAway = Math.max(0, mood.goalAway - dt / 9);
      // Grundstimmung: Einlauf laut, im Spiel ruhiger; nach einem Gegentor still
      const baseH = walk ? 0.42 : 0.1, baseA = walk ? 0.32 : 0.12;
      const quietH = mood.goalAway > 0 ? 1 - mood.goalAway * 0.9 : 1, quietA = mood.goalHome > 0 ? 1 - mood.goalHome * 0.9 : 1;
      mood.home = Math.max(baseH * quietH, mood.goalHome);
      mood.away = Math.max(baseA * quietA, mood.goalAway);
      shared.uExcite.value.set(mood.home, mood.away);
      if (smokeMat) {
        // ständig ein leichter Schleier, im Einlauf und nach Heimtoren dichter; steigt langsam auf und verweht
        const k = Math.max(walk ? 0.45 : 0.12, mood.goalHome * 0.6);
        smokeMat.opacity += (k - smokeMat.opacity) * Math.min(1, dt * 1.5);
        const tt = o.reduced ? 0 : t;
        for (const s of smoke) {
          const c = (tt * 0.07 + s.ph) % 1;
          s.sp.position.set(s.base.x + Math.sin(tt * 0.2 + s.ph * 9) * 1.5 + c * 3, s.base.y + c * 9, s.base.z);
          s.sp.scale.setScalar(s.size * (0.7 + c * 0.9));
        }
      }

      // Choreo: Szene im Einlauf (gleiche Zeitachse wie 2D), danach letzte Szene zu Spielbeginn und nach der Pause
      const visible = new Set<string>(persistent);
      let scene = -1, sceneT = 0, alpha = 0;
      if (choreo) {
        if (ctx.walkout) {
          const total = Math.max(1000, ctx.walkout.totalMs);
          const scale = D * 1000 > total ? (D * 1000) / total : 1;
          const ts = Math.min(D - 0.001, (ctx.walkout.elapsedMs / 1000) * scale);
          scene = Math.max(0, sceneStart.findIndex((a, i) => ts >= a && ts < a + choreo.scenes[i]!.dur));
          sceneT = ts - (sceneStart[scene] ?? 0);
          alpha = 1;
        } else {
          const m = ctx.minute;
          const end = fans?.legacy ? 8 : 5, end2 = fans?.legacy ? 48 : 47;
          alpha = m < end ? Math.min(1, end + 0.8 - m) : m >= 45 && m < end2 ? Math.min(1, end2 + 0.6 - m) : 0;
          if (alpha > 0) { scene = choreo.scenes.length - 1; sceneT = 99; }
        }
        if (scene >= 0) for (const e of choreo.elements) if (scene >= e.s0 && scene <= e.s1) visible.add(`el:${e.id}`);
      }
      setGroups(visible);
      stats.choreo.length = 0;
      // je Rang höchstens ein Kartenbild: das letzte aktive Element
      const active = new Map<string, ChoreoPart>();
      if (scene >= 0) for (const p of parts) if (scene >= p.el.s0 && scene <= p.el.s1) active.set(p.s.id, p);
      for (const [id, u] of seatUniforms) {
        const p = active.get(id);
        if (!p) { u.uChoreoFx.value.x = 0; continue; }
        const since = scene === p.el.s0 ? sceneT : 99;
        const rv = p.el.reveal ?? 'none';
        u.uChoreoMap.value = p.tex;
        u.uChoreo.value.set(p.span.f0, p.span.f1, p.span.r0, p.span.r1);
        const prog = rv === 'none' ? 1 : Math.min(1, since / 1.6);
        const fadeA = rv === 'fade' ? prog : 1;
        u.uChoreoFx.value.set(alpha * fadeA, p.el.kind === 'blockflag' ? 1 : 0, prog, rv === 'sweep' ? 1 : rv === 'down' ? 2 : rv === 'up' ? 3 : 0);
        stats.choreo.push({ el: p.el.id, section: id, fallback: p.fallback });
      }
      // 3D-Fans: Kartenfarben beim Wechsel des Choreo-Bilds je Rang, Aufdecken/Sichtbarkeit wie die Sitzfläche
      if (fans3d) {
        for (const [id, u] of seatUniforms) {
          const p = active.get(id) ?? null;
          if (lastPart.get(id) !== p) {
            lastPart.set(id, p);
            if (p && p.el.kind === 'cards') {
              let img = partImg.get(p);
              if (img === undefined) { img = imageOf(p.tex); partImg.set(p, img); }
              fans3d.setCards(id, img ? { ...img, flip: false } : null, p.span);
            } else fans3d.setCards(id, null, null);
          }
          const fx = u.uChoreoFx.value;
          fans3d.setChoreoFx(id, p ? p.span : null, p ? [fx.x, fx.y, fx.z, fx.w] : [0, 0, 1, 0]);
        }
        if (ctx.cam) fans3d.update(t, ctx.cam, { home: mood.home, away: mood.away, goalHome: mood.goalHome, goalAway: mood.goalAway, walkout: walk });
        stats.near = fans3d.nearCount(); stats.far = fans3d.farCount();
      }
    },
    dispose() {
      fans3d?.dispose();
      for (const t of textures) t.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

/** Länge der Front eines Rangs im Abstand d hinter der Front */
function runLength(s: StandSection, d: number): number {
  let L = 0;
  for (let i = 1; i < s.path.length; i++) {
    const a = s.path[i - 1]!, b = s.path[i]!, na = s.normals[i - 1]!, nb = s.normals[i]!;
    L += Math.hypot(b[0] + nb[0] * d - a[0] - na[0] * d, b[1] + nb[1] * d - a[1] - na[1] * d);
  }
  return L;
}

/** Punkt auf der (versetzten) Front bei Anteil f */
function frontPoint(s: StandSection, f: number, d: number): [number, number] {
  const p = seatPoint(s, f, (d - s.setback) / s.rowDepth - 0.5);
  return [p.x, p.y];
}
