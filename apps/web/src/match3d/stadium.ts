/**
 * 3D-Stadion: Rasen (105 × 68 m, Mähstreifen), Linien nach Regelwerk, Tore mit Netz, einfache Tribünen
 * mit Zuschauern in Vereinsfarben, Werbebanden und Flutlicht. Platzkoordinaten: x = Länge (0–105),
 * y = Breite (0–68); Welt: X = x − 52,5, Z = y − 34, Y nach oben (Kamera auf der Seite y = 68).
 */
import * as THREE from 'three';

export const PL = 105;
export const PW = 68;
export const GOAL_W = 7.32;
export const GOAL_H = 2.44;

export interface StadiumOptions {
  homeColor: string;
  awayColor: string;
  /** Tribünenfarbe / Sitzfarbe / Akzent (Stadiondesign) */
  stand?: string;
  seat?: string;
  accent?: string;
  roof?: boolean;
  /** 0–1: Füllgrad der Ränge */
  fill?: number;
  weather?: string | null;
}

export function toWorld(x: number, y: number, h = 0, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x - PL / 2, h, y - PW / 2);
}

function grassMaterial(weather: string | null | undefined): THREE.MeshStandardMaterial {
  const dark = weather === 'rain' || weather === 'heavy_rain' ? 0.82 : 1;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uDark = { value: dark };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWp;
uniform float uDark;
float fdH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fdN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(fdH(i), fdH(i+vec2(1,0)), f.x), mix(fdH(i+vec2(0,1)), fdH(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  // Mähstreifen quer zur Spielrichtung (5,25 m), feines Rauschen, leichter Abrieb im Torraum
  float stripe = mod(floor((vWp.x + 52.5) / 5.25), 2.0);
  float n = fdN(vWp.xz * 0.9) * 0.6 + fdN(vWp.xz * 4.0) * 0.4;
  vec3 g1 = vec3(0.155, 0.36, 0.14);
  vec3 g2 = vec3(0.13, 0.31, 0.12);
  vec3 g = mix(g1, g2, stripe) * (0.9 + 0.2 * n);
  float wear = smoothstep(9.0, 2.0, abs(abs(vWp.x) - 50.0)) * smoothstep(9.0, 3.0, abs(vWp.z)) * 0.35;
  g = mix(g, vec3(0.30, 0.27, 0.17), wear * fdN(vWp.xz * 2.0));
  bool outside = abs(vWp.x) > 52.5 || abs(vWp.z) > 34.0;
  if (outside) g *= 0.9;
  diffuseColor.rgb = g * uDark;
}`);
  };
  mat.customProgramCacheKey = () => 'fd-grass-v1';
  return mat;
}

/** Spielfeldlinien als flache Geometrie (scharf in jeder Entfernung) */
function lineGeometry(): THREE.BufferGeometry {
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
      const start = side ? (cy ? 0 : -Math.PI / 2) : (cy ? Math.PI / 2 : Math.PI);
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

function netTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 3;
  // Rautennetz (Sechseck-Optik genügt aus TV-Entfernung als Raute)
  g.beginPath(); g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath(); g.stroke();
  const t = new THREE.CanvasTexture(c);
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
    const t = net.clone(); t.needsUpdate = true; t.repeat.set(repeatU, repeatV);
    return new THREE.MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.02, opacity: 0.85, side: THREE.DoubleSide, roughness: 0.9, color: 0xffffff, depthWrite: false });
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

function crowdTexture(colors: string[], fill: number, seat: string, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = seat; g.fillRect(0, 0, 512, 256);
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const skin = ['#f1c9a5', '#e0ac85', '#c68d63', '#8d5a3b', '#5e3b26'];
  const shirts = [...colors, ...colors, '#2b2b2b', '#e8e8e8', '#5a6470', '#1d3557', '#7a2e2e'];
  // Reihen: je Reihe 8 px, Zuschauer 6 px breit
  for (let row = 0; row < 32; row++) {
    for (let col = 0; col < 85; col++) {
      if (rnd() > fill) continue;
      const x = col * 6 + (row % 2) * 3 + rnd() * 1.5, y = row * 8 + 1;
      g.fillStyle = shirts[Math.floor(rnd() * shirts.length)]!;
      g.fillRect(x, y + 3, 5, 5);
      g.fillStyle = skin[Math.floor(rnd() * skin.length)]!;
      g.fillRect(x + 1, y, 3, 3);
    }
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, row * 8 + 7.5, 512, 0.8);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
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
  dispose(): void;
}

/** Baut Platz, Tore, Ränge, Banden und Licht in die Szene. */
export function buildStadium(scene: THREE.Scene, o: StadiumOptions): Stadium {
  const group = new THREE.Group();
  group.name = 'stadium';
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(x: T) => { disposables.push(x); return x; };

  // Rasen mit Auslauf
  const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(PL + 16, PW + 14, 1, 1)), track(grassMaterial(o.weather)));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);
  const lines = new THREE.Mesh(track(lineGeometry()), track(new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
  lines.position.y = 0.004;
  lines.receiveShadow = true;
  group.add(lines);
  // Eckfahnen
  const flagMat = track(new THREE.MeshStandardMaterial({ color: o.accent ?? '#f0c419', roughness: 0.6, side: THREE.DoubleSide }));
  const poleMat = track(new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 }));
  for (const [x, y] of [[0, 0], [PL, 0], [0, PW], [PL, PW]] as const) {
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.02, 0.02, 1.5, 6)), poleMat);
    pole.position.copy(toWorld(x, y, 0.75)); pole.castShadow = true; group.add(pole);
    const flag = new THREE.Mesh(track(new THREE.PlaneGeometry(0.4, 0.3)), flagMat);
    flag.position.copy(toWorld(x, y, 1.35)).add(new THREE.Vector3(0.2, 0, 0)); group.add(flag);
  }
  // Tore
  const net = track(netTexture());
  group.add(buildGoal(0, net), buildGoal(1, net));

  // Werbebanden (4 m hinter den Seitenlinien, 6 m hinter den Torlinien; Lücke hinter den Toren)
  const adTex = track(adTexture(o.accent ?? '#c8102e', o.homeColor));
  const adMat = track(new THREE.MeshStandardMaterial({ map: adTex, emissive: 0xffffff, emissiveMap: adTex, emissiveIntensity: 0.35, roughness: 0.6 }));
  const boardGeo = (len: number) => {
    const g = track(new THREE.BoxGeometry(len, 0.9, 0.12));
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len / 30);
    return g;
  };
  const addBoard = (len: number, x: number, z: number, ry: number) => {
    const m = new THREE.Mesh(boardGeo(len), adMat);
    m.position.set(x, 0.45, z); m.rotation.y = ry; m.castShadow = true; group.add(m);
  };
  addBoard(PL + 6, 0, -(PW / 2 + 4), 0);
  addBoard(PL + 6, 0, PW / 2 + 4, Math.PI);
  for (const s of [-1, 1]) { addBoard(PW / 2 - 6, s * (PL / 2 + 6), -(PW / 4 + 3), s * Math.PI / 2); addBoard(PW / 2 - 6, s * (PL / 2 + 6), PW / 4 + 3, s * Math.PI / 2); }

  // Tribünen: geneigte Ränge mit Zuschauertextur, Rückwand und optionalem Dach
  const standColor = new THREE.Color(o.stand ?? '#3b4148');
  const seat = o.seat ?? '#5d6670';
  const fill = Math.max(0.15, Math.min(1, o.fill ?? 0.85));
  const concrete = track(new THREE.MeshStandardMaterial({ color: standColor, roughness: 0.9 }));
  const roofMat = track(new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide }));
  const stand = (len: number, dist: number, rot: number, colors: string[], seed: number, rows = 22, camSide = false) => {
    const sg = new THREE.Group();
    const depth = rows * 0.8, rise = rows * 0.42;
    const tex = track(crowdTexture(colors, fill, seat, seed));
    tex.repeat.set(len / 26, 1);
    const crowdMat = track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
    const slope = new THREE.Mesh(track(new THREE.PlaneGeometry(len, Math.hypot(depth, rise))), crowdMat);
    slope.rotation.x = -Math.PI / 2 + Math.atan2(rise, depth);
    slope.position.set(0, 1.2 + rise / 2, -(dist + depth / 2));
    slope.receiveShadow = true;
    sg.add(slope);
    // Unterbau und Rückwand
    const front = new THREE.Mesh(track(new THREE.BoxGeometry(len, 1.2, 0.3)), concrete);
    front.position.set(0, 0.6, -dist); sg.add(front);
    // Kameraseite: niedrige Rückwand, kein Dach (Kamerapodest liegt dahinter)
    const wallH = camSide ? rise + 1.2 : rise + 6;
    const backWall = new THREE.Mesh(track(new THREE.BoxGeometry(len, wallH, 0.6)), concrete);
    backWall.position.set(0, wallH / 2, -(dist + depth + 0.3)); sg.add(backWall);
    for (const s of [-1, 1]) {
      const sideG = new THREE.BufferGeometry();
      const v = new Float32Array([0, 0, 0, 0, 1.2, 0, 0, 1.2 + rise, -depth, 0, 0, -depth]);
      sideG.setAttribute('position', new THREE.BufferAttribute(v, 3)); sideG.setIndex([0, 1, 2, 0, 2, 3]); sideG.computeVertexNormals();
      const sm = new THREE.Mesh(track(sideG), track(new THREE.MeshStandardMaterial({ color: standColor, roughness: 0.9, side: THREE.DoubleSide })));
      sm.position.set(s * len / 2, 0, -dist); sg.add(sm);
    }
    if (o.roof !== false && !camSide) {
      const roof = new THREE.Mesh(track(new THREE.PlaneGeometry(len + 2, depth + 6)), roofMat);
      roof.rotation.x = -Math.PI / 2 - 0.08;
      roof.position.set(0, rise + 7.5, -(dist + depth / 2 - 2));
      sg.add(roof);
    }
    sg.rotation.y = rot;
    group.add(sg);
  };
  const homeCols = [o.homeColor, o.homeColor, '#ffffff'];
  const mixed = [o.homeColor, o.awayColor, '#ffffff'];
  // Gegengerade (im Bild), Haupttribüne (hinter der Kamera), Hintertortribünen (Heimkurve links, Gäste rechts gemischt)
  stand(PL + 10, PW / 2 + 9, 0, mixed, 11, 26);
  stand(PL + 10, PW / 2 + 9, Math.PI, mixed, 23, 14, true);
  stand(PW + 4, PL / 2 + 10, -Math.PI / 2, homeCols, 37, 24);
  stand(PW + 4, PL / 2 + 10, Math.PI / 2, [o.awayColor, o.homeColor, '#ffffff'], 41, 24);
  // Umgebung unterhalb der Ränge
  const apron = new THREE.Mesh(track(new THREE.PlaneGeometry(PL + 70, PW + 70)), track(new THREE.MeshStandardMaterial({ color: 0x3a4044, roughness: 1 })));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02; group.add(apron);

  // Licht: Himmel/Boden, Hauptlicht mit Schatten, leichtes Gegenlicht
  const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x3a4a2a, o.weather === 'sunny' ? 1.1 : 0.95);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, o.weather === 'sunny' ? 2.6 : o.weather === 'fog' ? 1.2 : 1.8);
  sun.position.set(-40, 75, 30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -62; sc.right = 62; sc.top = 44; sc.bottom = -44; sc.near = 20; sc.far = 180;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  group.add(sun, sun.target);
  const fillLight = new THREE.DirectionalLight(0xbfd2ff, 0.45);
  fillLight.position.set(50, 40, -40);
  group.add(fillLight);
  scene.add(group);
  scene.background = new THREE.Color(o.weather === 'fog' ? 0x8c949a : o.weather === 'sunny' ? 0x88b4e0 : 0x6f8396);
  if (o.weather === 'fog') scene.fog = new THREE.Fog(0x8c949a, 40, 160);

  return {
    group, sun,
    dispose() {
      scene.remove(group);
      for (const d of disposables) d.dispose();
    },
  };
}
