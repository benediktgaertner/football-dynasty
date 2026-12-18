/**
 * Umgebung außerhalb des Stadions: Himmel (Verlauf, Sonne passend zum Hauptlicht, leichte Wolken), Gelände und – je
 * Stadiongröße – kleines Stadion mit Wiese, Bäumen, Zufahrt, Parkplatz und Häusern; große Arena mit Vorplatz, Wegen,
 * Laternen, Parkplätzen voller Autos und Skyline. Alles instanziert (wenige Draw-Calls, keine Schatten), stabil je
 * Stadion (Zufall aus dem Stadiontyp). Koordinaten wie die Stadiongruppe: x = Länge, z = Breite, Haupttribüne bei +z.
 */
import * as THREE from 'three';

export type Band = 'klein' | 'mittel' | 'groß';
export interface SurroundOptions {
  band: Band;
  seed: number;
  weather?: string | null;
  /** halbe Ausdehnung der Stadionfläche (Unterbau der Ränge) */
  halfX: number; halfZ: number;
  /** Richtung zur Sonne (Gruppenkoordinaten) */
  sunDir: THREE.Vector3;
  /** Abend unter Flutlicht: Himmelsfarben (Zenit, Horizont, Lichtglocke der Stadt); ohne ⇒ Tag mit Sonne */
  night?: { top: number; horizon: number; glow: number } | null;
}
export interface Surroundings {
  group: THREE.Group;
  /** Horizontfarbe (Nebel, Hintergrund) */
  horizon: THREE.Color;
  stats: { trees: number; cars: number; buildings: number; lamps: number };
}

function rng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rect { x0: number; x1: number; z0: number; z1: number }
const inRect = (r: Rect, x: number, z: number, m = 0) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;

/** Canvas-Textur (wiederholt) */
function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat: [number, number]): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d');
  if (!c) return null;
  draw(c);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Fläche (Boden) als waagrechtes Rechteck */
function slab(r: Rect, y: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r.x1 - r.x0, r.z1 - r.z0), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set((r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2);
  m.receiveShadow = false;
  return m;
}

export function buildSurroundings(o: SurroundOptions): Surroundings {
  const g = new THREE.Group();
  g.name = 'surroundings';
  const R = rng(o.seed * 7919 + (o.band === 'klein' ? 1 : o.band === 'mittel' ? 2 : 3));
  const wet = o.weather === 'rain' || o.weather === 'heavy_rain';
  const grey = wet || o.weather === 'cloudy' || o.weather === 'fog';
  const stats = { trees: 0, cars: 0, buildings: 0, lamps: 0 };
  const { halfX: hx, halfZ: hz } = o;
  const accessX = -hx * 0.45;

  // ---------------- Himmel: Verlauf zum Zenit, Sonnenscheibe und Hof in Richtung des Hauptlichts, leichte Wolken
  const night = o.night ?? null;
  const horizon = new THREE.Color(night ? night.horizon : grey ? (o.weather === 'fog' ? 0x9aa1a6 : 0xa9b2b9) : 0xb4cde4);
  const top = new THREE.Color(night ? night.top : grey ? 0x76848f : 0x2560b4);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(640, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: {
        top: { value: top }, horizon: { value: horizon }, sunDir: { value: o.sunDir.clone().normalize() },
        sunCol: { value: new THREE.Color(night ? 0x000000 : grey ? 0x9a9a92 : 0xfff1d6) },
        clouds: { value: grey ? 0.75 : o.weather === 'sunny' ? 0.18 : 0.3 },
        cloudCol: { value: night ? horizon.clone().multiplyScalar(1.25) : new THREE.Color(0.92, 0.92, 0.92).lerp(horizon, 0.25) },
        glow: { value: new THREE.Color(night ? night.glow : 0x000000) },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunCol; uniform float clouds; uniform vec3 cloudCol; uniform vec3 glow;
        varying vec3 vDir;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
        void main(){
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          vec3 c = mix(horizon, top, pow(h, 0.55));
          // Wolken: Rauschen auf der Himmelsebene, zum Horizont flacher und dunstiger
          vec2 q = d.xz / (d.y + 0.12) * 1.6;
          float n = vn(q) * 0.55 + vn(q * 2.3 + 7.0) * 0.3 + vn(q * 5.1 + 3.0) * 0.15;
          float cl = smoothstep(1.0 - clouds, 1.0 - clouds + 0.35, n) * smoothstep(0.0, 0.18, d.y);
          c = mix(c, cloudCol, cl * 0.75);
          // abends: Lichtglocke der Stadt über dem Horizont
          c += glow * pow(1.0 - h, 8.0) * 0.6;
          float s = max(dot(d, normalize(sunDir)), 0.0);
          c += sunCol * (pow(s, 900.0) * 6.0 + pow(s, 24.0) * 0.22 + pow(s, 4.0) * 0.06) * (1.0 - cl * 0.7);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    }),
  );
  sky.name = 'sky';
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  // folgt der Kamera (Himmel immer vollständig innerhalb der Sichtweite)
  sky.onBeforeRender = (_r, _s, cam) => { sky.position.copy(cam.position); if (sky.parent) sky.parent.worldToLocal(sky.position); sky.updateMatrixWorld(); };
  g.add(sky);

  // ---------------- Gelände: Wiese mit Farbspiel, außen sanfte Hügel (kleines Stadion) bzw. flach (Stadt)
  const T = 1100, seg = 72;
  const tg = new THREE.PlaneGeometry(T, T, seg, seg);
  tg.rotateX(-Math.PI / 2);
  const pos = tg.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const base = new THREE.Color(wet ? 0x46602f : o.band === 'groß' ? 0x5d7440 : 0x5f8038), tmp = new THREE.Color();
  const ph: [number, number, number] = [R() * 6, R() * 6, R() * 6];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    // Straßen bleiben eben: Zufahrt (Haupttribünenseite) und Ausfallstraße (Gegenseite)
    const corridor = Math.min(z > 0 ? Math.abs(x - accessX) : 1e9, z < 0 && o.band !== 'klein' ? Math.abs(x - hx * 0.3) : 1e9);
    const hill = (o.band === 'groß' ? 0.25 : o.band === 'mittel' ? 0.5 : 1) * THREE.MathUtils.smoothstep(corridor, 10, 60);
    const y = THREE.MathUtils.smoothstep(r, 230, 420) * hill * (9 + 7 * Math.sin(x * 0.011 + ph[0]) * Math.cos(z * 0.013 + ph[1]) + 5 * Math.sin((x + z) * 0.021 + ph[2]));
    pos.setY(i, y - 0.08);
    const v = 0.86 + 0.14 * Math.sin(x * 0.045 + ph[1]) * Math.sin(z * 0.05 + ph[2]) + 0.08 * Math.sin(x * 0.17 + z * 0.13);
    tmp.copy(base).multiplyScalar(v);
    col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  tg.computeVertexNormals();
  const terrain = new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true }));
  terrain.name = 'terrain';
  g.add(terrain);

  // ---------------- Flächen: Zufahrt, Parkplätze, Vorplatz, Wege
  const asphalt = canvasTex(128, 512, (c) => {
    c.fillStyle = '#3b3e42'; c.fillRect(0, 0, 128, 512);
    for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${R() < 0.5 ? 255 : 0},${R() < 0.5 ? 255 : 0},${R() < 0.5 ? 255 : 0},0.05)`; c.fillRect(R() * 128, R() * 512, 2, 2); }
    c.fillStyle = '#d8d8d0'; c.fillRect(2, 0, 3, 512); c.fillRect(123, 0, 3, 512);
    for (let y = 0; y < 512; y += 128) c.fillRect(62, y, 4, 64);
  }, [1, 1]);
  const roadMat = (len: number) => {
    const t = asphalt ? asphalt.clone() : null;
    if (t) { t.needsUpdate = true; t.repeat.set(1, len / 40); }
    return new THREE.MeshLambertMaterial({ color: 0xffffff, map: t ?? undefined, ...(t ? {} : { color: 0x3b3e42 }) });
  };
  const roads: Rect[] = [];
  const road = (r: Rect, along: 'x' | 'z') => {
    roads.push(r);
    const len = along === 'z' ? r.z1 - r.z0 : r.x1 - r.x0;
    const m = slab(r, -0.035, roadMat(len));
    if (along === 'x') { m.geometry.dispose(); m.geometry = new THREE.PlaneGeometry(r.z1 - r.z0, r.x1 - r.x0); m.rotation.z = Math.PI / 2; }
    g.add(m);
  };
  // Zufahrt von der Haupttribünenseite nach außen (Haupteingang), dazu ein Ring um das Stadion (größere Stadien)
  const ringD = o.band === 'klein' ? 22 : o.band === 'mittel' ? 46 : 62;
  const rw = o.band === 'klein' ? 6 : 9;
  road({ x0: accessX - rw / 2, x1: accessX + rw / 2, z0: hz + (o.band === 'klein' ? 2 : ringD), z1: 560 }, 'z');
  if (o.band !== 'klein') {
    road({ x0: -hx - ringD - rw, x1: hx + ringD + rw, z0: hz + ringD, z1: hz + ringD + rw }, 'x');
    road({ x0: -hx - ringD - rw, x1: hx + ringD + rw, z0: -hz - ringD - rw, z1: -hz - ringD }, 'x');
    road({ x0: -hx - ringD - rw, x1: -hx - ringD, z0: -hz - ringD, z1: hz + ringD }, 'z');
    road({ x0: hx + ringD, x1: hx + ringD + rw, z0: -hz - ringD, z1: hz + ringD }, 'z');
    // Ausfallstraße zur Stadt (Gegenseite)
    road({ x0: hx * 0.3 - rw / 2, x1: hx * 0.3 + rw / 2, z0: -560, z1: -hz - ringD - rw }, 'z');
  }

  // Vorplatz (mittel/groß): heller Plattenbelag rund um das Stadion, Wege zu den Parkplätzen
  const plaza: Rect = { x0: -hx - ringD + 2, x1: hx + ringD - 2, z0: -hz - ringD + 2, z1: hz + ringD - 2 };
  if (o.band !== 'klein') {
    const pave = canvasTex(256, 256, (c) => {
      c.fillStyle = o.band === 'groß' ? '#a7a69f' : '#9b9a93'; c.fillRect(0, 0, 256, 256);
      c.strokeStyle = 'rgba(60,60,55,0.35)'; c.lineWidth = 1;
      for (let i = 0; i <= 256; i += 32) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 256); c.stroke(); c.beginPath(); c.moveTo(0, i); c.lineTo(256, i); c.stroke(); }
      for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(0,0,0,${0.03 + R() * 0.04})`; c.fillRect(R() * 256, R() * 256, 3, 3); }
    }, [(plaza.x1 - plaza.x0) / 16, (plaza.z1 - plaza.z0) / 16]);
    g.add(slab(plaza, -0.045, new THREE.MeshLambertMaterial({ color: pave ? 0xffffff : 0xa7a69f, map: pave ?? undefined })));
  } else {
    // kleiner Vorplatz am Haupteingang (Schotter)
    g.add(slab({ x0: accessX - 14, x1: accessX + 14, z0: hz - 2, z1: hz + 10 }, -0.045, new THREE.MeshLambertMaterial({ color: 0x8d8576 })));
  }

  // Parkplätze: Asphalt mit Stellplatzmarkierung, voll mit Autos (instanziert)
  const lots: Rect[] = [];
  if (o.band === 'klein') lots.push({ x0: accessX + 8, x1: accessX + 58, z0: hz + 6, z1: hz + 46 });
  else {
    const L0 = hx + ringD + rw + 6, depth = o.band === 'groß' ? 80 : 60;
    lots.push({ x0: -hx * 0.9, x1: accessX - 10, z0: hz + ringD + rw + 6, z1: hz + ringD + rw + 6 + depth });
    lots.push({ x0: L0, x1: L0 + depth, z0: -hz * 0.8, z1: hz * 0.8 });
    if (o.band === 'groß') {
      lots.push({ x0: -L0 - depth, x1: -L0, z0: -hz * 0.8, z1: hz * 0.8 });
      lots.push({ x0: accessX + 10, x1: hx * 0.95, z0: hz + ringD + rw + 6, z1: hz + ringD + rw + 6 + depth });
    }
  }
  // Stellplatzraster (20 m): Tiefe auf ganze Blöcke kürzen, damit Markierung und Autos übereinstimmen
  for (const r of lots) { const n = Math.max(1, Math.floor((r.z1 - r.z0) / 20)); r.z1 = r.z0 + n * 20; }
  const stall = canvasTex(256, 256, (c) => {
    c.fillStyle = '#44474b'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 600; i++) { c.fillStyle = `rgba(255,255,255,${R() * 0.04})`; c.fillRect(R() * 256, R() * 256, 2, 2); }
    // 20 m × 20 m: zwei Reihen à 8 Stellplätze (2,5 m × 5 m), Fahrgasse 10 m
    c.fillStyle = '#d6d6cc';
    for (let k = 0; k <= 8; k++) { const x = (k * 2.5 / 20) * 256; c.fillRect(x - 1, 0, 2, 64); c.fillRect(x - 1, 192, 2, 64); }
    c.fillRect(0, 63, 256, 2); c.fillRect(0, 191, 256, 2);
  }, [1, 1]);
  const carBody = new THREE.BoxGeometry(1, 1, 1); carBody.translate(0, 0.5, 0);
  const carCab = new THREE.BoxGeometry(1, 1, 1); carCab.translate(0, 0.5, 0);
  const cars: THREE.Matrix4[] = [], carCols: THREE.Color[] = [], cabs: THREE.Matrix4[] = [];
  const CAR = [0xe8e8e8, 0xb9bdc2, 0x1d1f22, 0x24324f, 0x8a1d22, 0x5a5f66, 0x2f5a3a, 0xd8c9a3, 0x2b6fb3];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  for (const r of lots) {
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    let t: THREE.CanvasTexture | null = null;
    if (stall) { t = stall.clone(); t.needsUpdate = true; t.repeat.set(w / 20, d / 20); }
    g.add(slab(r, -0.04, new THREE.MeshLambertMaterial({ color: t ? 0xffffff : 0x44474b, map: t ?? undefined })));
    // Stellplätze: Reihen entlang x (Plätze 2,5 m breit), je 20 m zwei Reihen (z 0–5 und 15–20 m)
    for (let bz = 0; bz + 20 <= d + 0.01; bz += 20) for (const rowZ of [2.5, 17.5]) for (let x = 1.25; x < w; x += 2.5) {
      if (R() > 0.82) continue;
      const cz = r.z0 + bz + rowZ, cx = r.x0 + x;
      const len = 4.1 + R() * 0.6, wid = 1.75 + R() * 0.15, hgt = 0.75 + R() * 0.25, yaw = (R() - 0.5) * 0.08 + Math.PI / 2;
      q.setFromAxisAngle(v3.set(0, 1, 0), yaw);
      // Längsachse der Autos quer zur Fahrgasse (z)
      m4.compose(v3.set(cx, 0.25, cz), q, s3.set(len, hgt, wid)); cars.push(m4.clone());
      m4.compose(v3.set(cx, 0.25 + hgt, cz), q, s3.set(len * 0.52, 0.55, wid * 0.9)); cabs.push(m4.clone());
      carCols.push(new THREE.Color(CAR[Math.floor(R() * CAR.length)]!));
    }
  }
  if (cars.length) {
    const body = new THREE.InstancedMesh(carBody, new THREE.MeshLambertMaterial({ color: 0xffffff }), cars.length);
    const cab = new THREE.InstancedMesh(carCab, new THREE.MeshLambertMaterial({ color: 0x252b31 }), cabs.length);
    cars.forEach((m, i) => { body.setMatrixAt(i, m); body.setColorAt(i, carCols[i]!); cab.setMatrixAt(i, cabs[i]!); });
    body.name = 'cars'; cab.name = 'carCabins';
    g.add(body, cab);
    stats.cars = cars.length;
  }

  // ---------------- Laternen (Vorplatz, Wege, Parkplätze)
  const lampPts: Array<[number, number]> = [];
  if (o.band !== 'klein') {
    const step = 24;
    for (let x = plaza.x0 + 6; x < plaza.x1; x += step) { lampPts.push([x, plaza.z0 + 3]); lampPts.push([x, plaza.z1 - 3]); }
    for (let z = plaza.z0 + 6 + step; z < plaza.z1 - step; z += step) { lampPts.push([plaza.x0 + 3, z]); lampPts.push([plaza.x1 - 3, z]); }
    for (const r of lots) for (let x = r.x0 + 10; x < r.x1; x += 30) for (let z = r.z0 + 10; z < r.z1; z += 20) lampPts.push([x, z]);
  }
  for (let z = hz + 14; z < 300; z += 30) lampPts.push([accessX + rw / 2 + 1.2, z]);
  if (lampPts.length) {
    const pole = new THREE.CylinderGeometry(0.09, 0.14, 1, 6); pole.translate(0, 0.5, 0);
    const head = new THREE.BoxGeometry(0.5, 0.18, 1.0);
    const poles = new THREE.InstancedMesh(pole, new THREE.MeshLambertMaterial({ color: 0x4a4f55 }), lampPts.length);
    const heads = new THREE.InstancedMesh(head, new THREE.MeshLambertMaterial({ color: 0xfff3d8, emissive: 0xffe2a8, emissiveIntensity: night ? 1.6 : grey ? 0.9 : 0.35 }), lampPts.length);
    lampPts.forEach(([x, z], i) => {
      const h = o.band === 'groß' ? 9 : 7.5;
      m4.compose(v3.set(x, 0, z), q.identity(), s3.set(1, h, 1)); poles.setMatrixAt(i, m4);
      m4.compose(v3.set(x, h, z), q.identity(), s3.set(1, 1, 1)); heads.setMatrixAt(i, m4);
    });
    poles.name = 'lampPoles'; heads.name = 'lampHeads';
    g.add(poles, heads);
    stats.lamps = lampPts.length;
  }

  // ---------------- Bäume: Laub- und Nadelbäume in Gruppen, Baumreihe an der Zufahrt; nicht auf Straßen/Plätzen
  const blocked = (x: number, z: number, m: number) =>
    roads.some((r) => inRect(r, x, z, m)) || lots.some((r) => inRect(r, x, z, m)) || (o.band !== 'klein' ? inRect(plaza, x, z, m) : Math.abs(x) < hx + m && Math.abs(z) < hz + m);
  const trees: Array<[number, number, number, number, boolean]> = [];
  const want = o.band === 'klein' ? 340 : o.band === 'mittel' ? 190 : 90;
  const minR = Math.max(hx, hz) + (o.band === 'klein' ? 12 : ringD + 14);
  for (let cl = 0, guard = 0; trees.length < want && guard < 4000; guard++) {
    // Gruppen: Mittelpunkt, darum 6–18 Bäume
    const a = R() * Math.PI * 2, rr = minR + Math.pow(R(), 0.8) * (o.band === 'klein' ? 230 : 300);
    const cx = Math.cos(a) * rr * 1.1, cz = Math.sin(a) * rr * 0.85;
    const n = 6 + Math.floor(R() * 13);
    const conifer = R() < (o.band === 'klein' ? 0.35 : 0.2);
    for (let k = 0; k < n && trees.length < want; k++) {
      const x = cx + (R() - 0.5) * 34, z = cz + (R() - 0.5) * 34;
      if (blocked(x, z, 4)) continue;
      trees.push([x, z, 0.75 + R() * 0.6, R() * Math.PI, conifer ? R() < 0.85 : R() < 0.1]);
    }
    cl++;
  }
  for (let z = hz + 16; z < 330; z += 11) for (const side of [-1, 1]) {
    const x = accessX + side * (rw / 2 + 4 + R() * 1.5);
    if (!blocked(x, z, 1.5)) trees.push([x, z, 0.8 + R() * 0.3, R() * Math.PI, false]);
  }
  if (trees.length) {
    const trunkG = new THREE.CylinderGeometry(0.16, 0.26, 1, 5); trunkG.translate(0, 0.5, 0);
    const leafG = new THREE.IcosahedronGeometry(1, 1);
    const coneG = new THREE.ConeGeometry(1, 1, 7); coneG.translate(0, 0.5, 0);
    const leafy = trees.filter((t) => !t[4]), firs = trees.filter((t) => t[4]);
    const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshLambertMaterial({ color: 0x5a4532 }), trees.length);
    const crowns = new THREE.InstancedMesh(leafG, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), Math.max(1, leafy.length));
    const cones = new THREE.InstancedMesh(coneG, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), Math.max(1, firs.length));
    const green = [0x3f6a2c, 0x4d7a33, 0x56823a, 0x355d29, 0x5f8a3f, 0x6b8e3a], dark = [0x2c4a2a, 0x30513a, 0x274331];
    const c = new THREE.Color();
    trees.forEach(([x, z, s, rot, fir], i) => {
      const h = (fir ? 9 : 7.5) * s;
      q.setFromAxisAngle(v3.set(0, 1, 0), rot);
      m4.compose(v3.set(x, 0, z), q, s3.set(s, fir ? h * 0.3 : h * 0.45, s)); trunks.setMatrixAt(i, m4);
    });
    leafy.forEach(([x, z, s, rot], i) => {
      const h = 7.5 * s;
      q.setFromAxisAngle(v3.set(0, 1, 0), rot);
      m4.compose(v3.set(x, h * 0.62, z), q, s3.set(2.6 * s, 2.3 * s, 2.5 * s)); crowns.setMatrixAt(i, m4);
      crowns.setColorAt(i, c.setHex(green[Math.floor(R() * green.length)]!).multiplyScalar(wet ? 0.85 : 1));
    });
    firs.forEach(([x, z, s, rot], i) => {
      const h = 9 * s;
      q.setFromAxisAngle(v3.set(0, 1, 0), rot);
      m4.compose(v3.set(x, h * 0.18, z), q, s3.set(2.1 * s, h * 0.9, 2.1 * s)); cones.setMatrixAt(i, m4);
      cones.setColorAt(i, c.setHex(dark[Math.floor(R() * dark.length)]!));
    });
    trunks.name = 'treeTrunks'; crowns.name = 'treeCrowns'; cones.name = 'treeConifers';
    crowns.count = leafy.length; cones.count = firs.length;
    g.add(trunks, crowns, cones);
    stats.trees = trees.length;
  }

  // ---------------- Gebäude: Häuser (kleines Stadion) bzw. Stadtteile und Skyline (mittel/groß)
  const bld: Array<[number, number, number, number, number, number, number]> = []; // x, z, w, d, h, yaw, Farbe
  const facade = [0xd9d4c8, 0xc9c2b4, 0xb7b2aa, 0x9aa3ad, 0x7f8c99, 0x6a7784, 0xa59a8a, 0x8e9aa4];
  if (o.band === 'klein') {
    // Dorf: verstreute Häuser hinter der Zufahrt und an einer Seite
    for (let i = 0, guard = 0; i < 34 && guard < 600; guard++) {
      const a = (R() < 0.6 ? Math.PI / 2 : R() * Math.PI * 2) + (R() - 0.5) * 1.2, rr = minR + 70 + R() * 180;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (blocked(x, z, 8)) continue;
      bld.push([x, z, 8 + R() * 5, 9 + R() * 5, 5 + R() * 3, Math.round(R() * 4) * Math.PI / 2 + (R() - 0.5) * 0.2, [0xe8e2d4, 0xd8cdb8, 0xf0ece2, 0xcdb79a][Math.floor(R() * 4)]!]);
      i++;
    }
  } else {
    const n = o.band === 'groß' ? 150 : 70;
    for (let i = 0, guard = 0; i < n && guard < 3000; guard++) {
      // Schwerpunkt hinter der Gegengerade (im Fernsehbild über dem Dach), dazu die Enden
      const a = -Math.PI / 2 + (R() - 0.5) * (R() < 0.7 ? 2.2 : 5.5);
      const rr = (o.band === 'groß' ? 250 : 220) + R() * 210;
      const x = Math.cos(a) * rr * 1.15, z = Math.sin(a) * rr;
      if (blocked(x, z, 14)) continue;
      const tall = o.band === 'groß' ? (R() < 0.18 ? 70 + R() * 70 : 18 + R() * 40) : 12 + R() * (R() < 0.15 ? 40 : 22);
      bld.push([x, z, 16 + R() * 22, 16 + R() * 22, tall, (R() - 0.5) * 0.5, facade[Math.floor(R() * facade.length)]!]);
      i++;
    }
  }
  if (bld.length) {
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    // Fenster aus der Weltlage (Etagen 3,4 m, Achsen 3 m): keine verzerrten Texturen bei unterschiedlich großen Gebäuden
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying float vWNy;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n  { vec4 wp = vec4(transformed, 1.0);\n  #ifdef USE_INSTANCING\n  wp = instanceMatrix * wp;\n  #endif\n  vWPos = (modelMatrix * wp).xyz;\n  vWNy = normal.y; }');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying float vWNy;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (abs(vWNy) < 0.5 && vWPos.y > 2.0) {
            float fl = step(0.42, fract(vWPos.y / 3.4));
            float ax = step(0.38, fract((vWPos.x + vWPos.z) / 3.0));
            diffuseColor.rgb *= 1.0 - 0.42 * fl * ax;
          }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          // abends: ein Teil der Fenster erleuchtet (zufällig je Fenster)
          if (uLit > 0.0 && abs(vWNy) < 0.5 && vWPos.y > 2.0) {
            vec2 cell = floor(vec2((vWPos.x + vWPos.z) / 3.0, vWPos.y / 3.4));
            float on = step(0.62, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
            totalEmissiveRadiance += vec3(1.0, 0.82, 0.55) * uLit * on * step(0.42, fract(vWPos.y / 3.4)) * step(0.38, fract((vWPos.x + vWPos.z) / 3.0));
          }`)
        .replace('#include <common>', '#include <common>\nuniform float uLit;');
      sh.uniforms.uLit = { value: night ? 0.55 : 0 };
    };
    mat.customProgramCacheKey = () => 'fd-windows-v2';
    const walls = new THREE.InstancedMesh(box, mat, bld.length);
    const c = new THREE.Color();
    bld.forEach(([x, z, w, d, h, yaw, colr], i) => {
      q.setFromAxisAngle(v3.set(0, 1, 0), yaw);
      m4.compose(v3.set(x, 0, z), q, s3.set(w, h, d)); walls.setMatrixAt(i, m4);
      walls.setColorAt(i, c.setHex(colr));
    });
    walls.name = 'buildings';
    g.add(walls);
    if (o.band === 'klein') {
      // Satteldächer (Prisma)
      // dreiseitiges Prisma: First oben, Achse längs der Hausseite (z)
      const roofG = new THREE.CylinderGeometry(1, 1, 1, 3, 1); roofG.rotateX(-Math.PI / 2); roofG.translate(0, 0.5, 0);
      const roofs = new THREE.InstancedMesh(roofG, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), bld.length);
      bld.forEach(([x, z, w, d, h, yaw], i) => {
        q.setFromAxisAngle(v3.set(0, 1, 0), yaw);
        m4.compose(v3.set(x, h, z), q, s3.set(w * 0.6, 2.0, d * 1.05)); roofs.setMatrixAt(i, m4);
        roofs.setColorAt(i, c.setHex([0x8a3b2a, 0x6b3326, 0x4c4f55, 0x7a4a33][i % 4]!));
      });
      roofs.name = 'roofs';
      g.add(roofs);
    }
    stats.buildings = bld.length;
  }

  // nichts davon wirft oder empfängt Schatten (Schattenkarte bleibt auf das Stadion konzentriert)
  g.traverse((x) => { const m = x as THREE.Mesh; if (m.isMesh) { m.castShadow = false; m.receiveShadow = false; } });
  // abends: Gelände, Straßen, Bäume und Häuser liegen im Dunkeln (das Licht der Szene gilt dem Stadion)
  if (night) {
    g.traverse((x) => {
      const m = x as THREE.Mesh;
      if (!m.isMesh || m.name === 'lampHeads') return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        if (mat instanceof THREE.MeshLambertMaterial) mat.color.multiplyScalar(0.28);
      }
    });
  }
  return { group: g, horizon, stats };
}
