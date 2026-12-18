/**
 * Standfuß fixieren (Fuß-IK): Während der Standphase bleibt der aufgesetzte Fuß an seinem Punkt auf dem Rasen stehen,
 * auch wenn Körperweg und Laufschleife nicht exakt zusammenpassen (Tempo zwischen zwei Schleifen, Seitwärts-/Rückwärts-
 * mischung, Drehung im Lauf). Der Körper bleibt auf der Serverposition; nur die Beinkette (Oberschenkel, Unterschenkel)
 * wird analytisch gebeugt (Zwei-Gelenk-IK), der Fuß behält die Ausrichtung aus der Animation.
 *
 * Standphase = der tiefere Fuß, wenn sein Knöchel höchstens 3 cm über dem tiefsten Wert der letzten Schritte liegt.
 * Beim Abheben wird die Fixierung über ≈ 0,1 s ausgeblendet (der Fuß ist dann ohnehin in der Schwungphase).
 * Ist der fixierte Punkt zu weit weg (> 0,4 m, z. B. nach einem Schnitt), wird losgelassen.
 */
import * as THREE from 'three';

interface Leg {
  up: THREE.Bone; knee: THREE.Bone; foot: THREE.Bone;
  /** fixierter Knöchelpunkt (Welt), Gewicht 0…1, tiefster Knöchelwert */
  lock: THREE.Vector3; locked: boolean; w: number; minH: number;
}
export interface FootLockState { legs: [Leg, Leg]; last: THREE.Vector3; init: boolean }

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), T = new THREE.Vector3();
const B2 = new THREE.Vector3(), C2 = new THREE.Vector3(), P = new THREE.Vector3(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3();
const Q = new THREE.Quaternion(), QW = new THREE.Quaternion(), QP = new THREE.Quaternion(), QF = new THREE.Quaternion();
const ROOT = new THREE.Vector3(), GOAL = new THREE.Vector3();

/** Grenzen */
const LIFT = 0.03, MAX_SLIDE = 0.4, FADE = 0.1;

export function footLockState(bones: Map<string, THREE.Bone>): FootLockState | null {
  const leg = (s: 'Left' | 'Right'): Leg | null => {
    const up = bones.get(`${s}UpLeg`), knee = bones.get(`${s}Leg`), foot = bones.get(`${s}Foot`);
    return up && knee && foot ? { up, knee, foot, lock: new THREE.Vector3(), locked: false, w: 0, minH: 1 } : null;
  };
  const l = leg('Left'), r = leg('Right');
  return l && r ? { legs: [l, r], last: new THREE.Vector3(), init: false } : null;
}

/** Weltdrehung q auf einen Knochen anwenden (lokale Drehung relativ zum Elternknochen) */
function rotateWorld(b: THREE.Bone, q: THREE.Quaternion): void {
  b.getWorldQuaternion(QW);
  (b.parent as THREE.Object3D).getWorldQuaternion(QP);
  b.quaternion.copy(QP.invert().multiply(Q.copy(q).multiply(QW)));
  b.updateMatrixWorld(true);
}

/** Knöchel → Zielpunkt (Zwei-Gelenk-IK, Beugeebene wie in der Animation) */
function solve(g: Leg, target: THREE.Vector3): void {
  g.up.getWorldPosition(A); g.knee.getWorldPosition(B); g.foot.getWorldPosition(C);
  g.foot.getWorldQuaternion(QF);
  const a = A.distanceTo(B), b = B.distanceTo(C);
  T.copy(target);
  let c = A.distanceTo(T);
  const cMax = (a + b) * 0.995, cMin = Math.abs(a - b) + 0.02;
  if (c > cMax) { T.sub(A).multiplyScalar(cMax / c).add(A); c = cMax; }
  else if (c < cMin) { T.sub(A).multiplyScalar(cMin / Math.max(1e-4, c)).add(A); c = cMin; }
  const dir = V1.copy(T).sub(A).divideScalar(c);
  // Beugerichtung: Kniepunkt quer zur Linie Hüfte–Knöchel (wie in der Animation), senkrecht zur neuen Linie
  P.copy(B).sub(A);
  P.addScaledVector(dir, -P.dot(dir));
  if (P.lengthSq() < 1e-8) return;
  P.normalize();
  const cosA = Math.max(-1, Math.min(1, (a * a + c * c - b * b) / (2 * a * c)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  B2.copy(A).addScaledVector(dir, a * cosA).addScaledVector(P, a * sinA);
  // Oberschenkel: Knie B → B2
  rotateWorld(g.up, Q.setFromUnitVectors(V2.copy(B).sub(A).normalize(), V1.copy(B2).sub(A).normalize()));
  // Unterschenkel: Knöchel → Ziel
  g.knee.getWorldPosition(B); g.foot.getWorldPosition(C2);
  rotateWorld(g.knee, Q.setFromUnitVectors(V2.copy(C2).sub(B).normalize(), V1.copy(T).sub(B).normalize()));
  // Fuß behält die Ausrichtung aus der Animation
  (g.foot.parent as THREE.Object3D).getWorldQuaternion(QP);
  g.foot.quaternion.copy(QP.invert().multiply(QF));
  g.foot.updateMatrixWorld(true);
}

/**
 * Nach dem Setzen von Pose und Wurzel aufrufen. `on` = Fortbewegung (keine Aktion, sichtbar); dt in s.
 * Liefert die Summe der Korrekturen (m) – für Messungen.
 */
export function applyFootLock(st: FootLockState, root: THREE.Object3D, dt: number, on: boolean, scale: number): number {
  root.updateMatrixWorld(true);
  root.getWorldPosition(ROOT);
  // Schnitt/Versatz: alles loslassen
  const jumped = st.init && ROOT.distanceTo(st.last) > 1.5;
  st.last.copy(ROOT); st.init = true;
  const [l, r] = st.legs;
  l.foot.getWorldPosition(A); const hl = A.y, lx = A.x, lz = A.z;
  r.foot.getWorldPosition(A); const hr = A.y, rx = A.x, rz = A.z;
  let moved = 0;
  for (let i = 0; i < 2; i++) {
    const g = st.legs[i]!;
    const h = i === 0 ? hl : hr, other = i === 0 ? hr : hl;
    const x = i === 0 ? lx : rx, z = i === 0 ? lz : rz;
    g.minH = Math.min(g.minH + dt * 0.05, h);
    const stance = on && !jumped && h <= other + 0.004 && h < g.minH + LIFT * scale;
    if (stance && !g.locked) { g.lock.set(x, h, z); g.locked = true; }
    if (g.locked && (!stance || Math.hypot(g.lock.x - x, g.lock.z - z) > MAX_SLIDE * scale)) g.locked = false;
    g.w = g.locked ? 1 : Math.max(0, g.w - dt / FADE);
    if (!on || jumped) g.w = 0;
    if (g.w <= 0.001) continue;
    // Ziel: fixierter Punkt (Höhe aus der Animation, damit Abrollen sichtbar bleibt), beim Loslassen eingeblendet
    // eigener Vektor: solve() benutzt A/B/C als Zwischenspeicher
    GOAL.set(x + (g.lock.x - x) * g.w, h, z + (g.lock.z - z) * g.w);
    moved += Math.hypot(GOAL.x - x, GOAL.z - z);
    solve(g, GOAL);
  }
  return moved;
}
