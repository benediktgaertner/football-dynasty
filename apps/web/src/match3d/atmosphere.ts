/**
 * TV-Abendstimmung: Himmelskuppel (Verlauf), Flutlichtstrahler an den Dachkanten (leuchtend, für das Glühen
 * im Nachbearbeitungsschritt) und Lichtkegel im Dunst. Reine Darstellung – keine Spiellogik.
 *
 * Leistung (iPad): Strahler = 1 Instanz-Zeichenaufruf je Gruppe, Lichtkegel = wenige transparente Kegel
 * ohne Tiefenschreiben, Himmel = 1 Kugel.
 */
import * as THREE from 'three';
import type { StadiumLayout, StandSection } from './stadiumLayout';

const PL = 105, PW = 68;

export interface SkyColors { top: number; horizon: number; glow: number }

/** Himmel je Wetter: klarer Abend (blau, Restlicht am Horizont), bewölkt/Regen dunkler, Nebel grau */
export function skyColors(weather: string | null | undefined): SkyColors {
  if (weather === 'sunny') return { top: 0x0d1a33, horizon: 0x3b4f72, glow: 0x8a6a52 };
  if (weather === 'fog') return { top: 0x2a3036, horizon: 0x59626a, glow: 0x6d7378 };
  if (weather === 'rain' || weather === 'heavy_rain') return { top: 0x0b0f15, horizon: 0x252d38, glow: 0x3a4250 };
  return { top: 0x0a1222, horizon: 0x2a3548, glow: 0x4a4e5a };
}

/** Himmelskuppel mit Verlauf und hellem Schein über dem Stadion (Streulicht des Flutlichts) */
export function buildSky(c: SkyColors): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTop: { value: new THREE.Color(c.top) }, uHor: { value: new THREE.Color(c.horizon) }, uGlow: { value: new THREE.Color(c.glow) } },
    vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uGlow; varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 c = mix(uHor, uTop, smoothstep(0.0, 0.55, h));
        c = mix(c, uGlow, exp(-max(h, 0.0) * 9.0) * 0.55);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(480, 32, 16), mat);
  m.name = 'sky';
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

const W = (x: number, y: number, h: number) => new THREE.Vector3(x - PL / 2, h, y - PW / 2);

/** Punkt auf der Dachkante eines Rangs (Anteil f entlang der Front) */
function along(s: StandSection, f: number, d: number): { p: [number, number]; n: [number, number] } {
  const pts = s.path.map((p, i) => [p[0] + s.normals[i]![0] * d, p[1] + s.normals[i]![1] * d] as [number, number]);
  const seg = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const at = Math.max(0, Math.min(1, f)) * seg[seg.length - 1]!;
  let i = 1;
  while (i < pts.length - 1 && seg[i]! < at) i++;
  const t = (at - seg[i - 1]!) / Math.max(1e-6, seg[i]! - seg[i - 1]!);
  const a = pts[i - 1]!, b = pts[i]!, na = s.normals[i - 1]!, nb = s.normals[i]!;
  const nx = na[0] + (nb[0] - na[0]) * t, ny = na[1] + (nb[1] - na[1]) * t, nl = Math.hypot(nx, ny) || 1;
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], n: [nx / nl, ny / nl] };
}

export interface Floodlights {
  group: THREE.Group;
  /** Teile an der Haupttribüne (werden mit ihr ausgeblendet, wenn die Kamera darunter steht) */
  main: THREE.Object3D[];
  /** Zahl der Strahler (Prüfwert) */
  fixtures: number;
  dispose(): void;
}

/** Lichtkegel: additiv, zur Spitze (Strahler) heller, an den Rändern weich – wirkt wie Licht im Dunst */
function beamMaterial(strength: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uStrength: { value: strength } },
    vertexShader: /* glsl */`
      varying float vH; varying vec3 vN; varying vec3 vV;
      void main(){
        vH = uv.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uStrength; varying float vH; varying vec3 vN; varying vec3 vV;
      void main(){
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float a = uStrength * edge * pow(vH, 1.8);
        gl_FragColor = vec4(vec3(1.0, 0.97, 0.9) * a, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}

/**
 * Strahlerreihen an der Dachvorderkante jedes überdachten Rangs (alle ~6 m), mit Lichtkegeln zum Spielfeld.
 * Ohne Dach: vier Eckmasten.
 */
export function buildFloodlights(layout: StadiumLayout, weather: string | null | undefined): Floodlights {
  const group = new THREE.Group();
  group.name = 'floodlights';
  const main: THREE.Object3D[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  // Strahler leuchten über 1 (ohne Tonwertabbildung) ⇒ das Glühen greift nur hier und an den LED-Banden
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.98, 0.92).multiplyScalar(6), toneMapped: false });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x2b2f34, roughness: 0.7, metalness: 0.4 });
  const lampGeo = new THREE.PlaneGeometry(1.5, 0.5);
  const housingGeo = new THREE.BoxGeometry(1.7, 0.7, 0.35);
  disposables.push(lampMat, housingMat, lampGeo, housingGeo);
  const haze = weather === 'fog' ? 0.09 : weather === 'rain' || weather === 'heavy_rain' ? 0.075 : 0.045;
  const beamMat = beamMaterial(haze);
  disposables.push(beamMat);

  type Fx = { pos: THREE.Vector3; aim: THREE.Vector3; main: boolean };
  const fixtures: Fx[] = [];
  const centre = new THREE.Vector3(0, 0, 0);
  for (const s of layout.sections) {
    if (!s.top || s.roofH === null) continue;
    const front = Math.max(-1, s.setback - (s.tiers > 1 ? 3 : 1.5));
    const len = Math.hypot(...[0, 1].map((k) => s.path[s.path.length - 1]![k]! - s.path[0]![k]!) as [number, number]) + 1;
    const n = Math.max(2, Math.round(len / 6));
    const isMain = s.side === 'main' || s.side.startsWith('corner:main');
    for (let i = 0; i < n; i++) {
      const { p, n: nn } = along(s, (i + 0.5) / n, front + 0.4);
      const pos = W(p[0], p[1], s.roofH - 0.3);
      // Ziel: Spielfeld, leicht zur Mitte gezogen
      const aim = W(p[0] - nn[0] * 30, p[1] - nn[1] * 30, 0).lerp(centre, 0.25);
      fixtures.push({ pos, aim, main: isMain });
    }
  }
  if (!fixtures.length) {
    // Eckmasten (offene Stadien ohne Dach)
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x8d9399, roughness: 0.6, metalness: 0.5 });
    const H = Math.max(28, layout.height + 12);
    const mastGeo = new THREE.CylinderGeometry(0.35, 0.6, H, 10);
    disposables.push(mastMat, mastGeo);
    for (const [x, y] of [[-14, -14], [PL + 14, -14], [-14, PW + 14], [PL + 14, PW + 14]] as const) {
      const base = W(x, y, 0);
      const mast = new THREE.Mesh(mastGeo, mastMat);
      mast.position.copy(base).setY(H / 2);
      group.add(mast);
      for (let k = 0; k < 6; k++) {
        const pos = base.clone().setY(H + 0.5 + (k % 2) * 0.8).add(new THREE.Vector3(((k >> 1) - 1) * 1.8, 0, 0));
        fixtures.push({ pos, aim: W(x < PL / 2 ? 30 : PL - 30, y < PW / 2 ? 22 : PW - 22, 0), main: y > PW / 2 });
      }
    }
  }

  const dummy = new THREE.Object3D();
  for (const isMain of [false, true]) {
    const list = fixtures.filter((f) => f.main === isMain);
    if (!list.length) continue;
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, list.length);
    const housings = new THREE.InstancedMesh(housingGeo, housingMat, list.length);
    list.forEach((f, i) => {
      dummy.position.copy(f.pos);
      dummy.lookAt(f.aim);
      dummy.updateMatrix();
      housings.setMatrixAt(i, dummy.matrix);
      dummy.translateZ(0.19);
      dummy.updateMatrix();
      lamps.setMatrixAt(i, dummy.matrix);
    });
    lamps.name = isMain ? 'floodlights:main' : 'floodlights';
    group.add(housings, lamps);
    if (isMain) main.push(housings, lamps);
    // Lichtkegel nur von den Rängen gegenüber und hinter den Toren (im Bild), jeder dritte Strahler
    if (!isMain) {
      list.forEach((f, i) => {
        if (i % 3 !== 1) return;
        const dir = new THREE.Vector3().subVectors(f.aim, f.pos);
        const L = dir.length() * 0.72;
        const geo = new THREE.ConeGeometry(L * 0.16, L, 20, 1, true);
        geo.translate(0, -L / 2, 0); // Spitze im Ursprung
        disposables.push(geo);
        const cone = new THREE.Mesh(geo, beamMat);
        cone.position.copy(f.pos);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
        cone.renderOrder = 5;
        cone.name = 'beam';
        group.add(cone);
      });
    }
  }
  return {
    group, main, fixtures: fixtures.length,
    dispose() { for (const d of disposables) d.dispose(); },
  };
}
