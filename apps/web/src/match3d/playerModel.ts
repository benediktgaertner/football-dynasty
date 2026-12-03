/**
 * Baut einen Spieler aus Statur-Skelett, Kopf, Frisur, Bart und Rückennummer.
 * Kopf und Haare hängen starr am Kopfknochen; die Rückennummer am oberen Rücken (Spine2).
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Assets } from './assets';
import { BOOTS, HAIR_COLORS, SKIN, type PlayerType, type TeamKit } from './appearance';
import { makeBodyMaterial, makeHairMaterial, makeHeadMaterial } from './playerMaterial';

const HAIRLINE: Record<number, [number, number, number, number]> = {
  5: [0.142, 0.09, 0.02, 0], 6: [0.145, 0.118, 0.048, 0], 9: [0.146, 0.075, 0.0, 0], 11: [0.146, 0.118, 0.048, 0],
  12: [0.146, 0.118, 0.048, 0], 15: [0.175, 0.118, 0.048, 0.035],
};
const SCALP: Record<number, number> = { 0: 0, 1: 0.85, 10: 0.55, 13: 0.9, 15: 0.8 };
const STUBBLE = [0, 0.55, 0.9, 1, 0.35, 0.3, 1];

export interface PlayerInstance {
  root: THREE.Object3D;          // Spielerwurzel (Position/Drehung auf dem Platz)
  rig: THREE.Object3D;           // Skelett-Wurzel aus dem GLB
  bones: Map<string, THREE.Bone>;
  build: number;
  hipScale: number;              // Hüfthöhe relativ zur Grundstatur (für Hüft-Spuren)
  body: THREE.SkinnedMesh;
  setNumber(n: number | null): void;
  dispose(): void;
}

const attachCache = new WeakMap<THREE.Object3D, Map<string, THREE.Matrix4>>();

/** Matrix von kopf-/körperrelativen Modellkoordinaten in den lokalen Raum eines Knochens der Ruhepose. */
function bindLocal(rigProto: THREE.Object3D, boneName: string, offset: THREE.Vector3): THREE.Matrix4 {
  let per = attachCache.get(rigProto);
  if (!per) { per = new Map(); attachCache.set(rigProto, per); }
  const key = `${boneName}:${offset.x.toFixed(4)},${offset.y.toFixed(4)},${offset.z.toFixed(4)}`;
  const hit = per.get(key);
  if (hit) return hit;
  rigProto.updateMatrixWorld(true);
  const bone = rigProto.getObjectByName(boneName)!;
  // Ruhepose relativ zur Rig-Wurzel (die Wurzel selbst steht in der Szene bei Identität)
  const parentInv = new THREE.Matrix4().copy(rigProto.parent ? rigProto.parent.matrixWorld : new THREE.Matrix4()).invert();
  const boneRest = new THREE.Matrix4().multiplyMatrices(parentInv, bone.matrixWorld);
  const m = new THREE.Matrix4().copy(boneRest).invert().multiply(new THREE.Matrix4().makeTranslation(offset.x, offset.y, offset.z));
  per.set(key, m);
  return m;
}

function numberTexture(n: number, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.font = '900 92px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = color === '#FFFFFF' ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.25)';
  g.strokeText(String(n), 64, 70);
  g.fillStyle = color;
  g.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildPlayer(a: Assets, type: PlayerType, kit: TeamKit, opts: { keeper?: boolean; number?: number | null; gloves?: string } = {}): PlayerInstance {
  const proto = a.rigs[type.build]!;
  const b = a.meta.builds[type.build]!;
  const rig = cloneSkinned(proto);
  rig.name = 'rig';
  const root = new THREE.Group();
  root.add(rig);
  root.scale.setScalar(type.height);
  const bones = new Map<string, THREE.Bone>();
  let body: THREE.SkinnedMesh | null = null;
  rig.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.set(o.name.replace('mixamorig', ''), o as THREE.Bone);
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) body = o as THREE.SkinnedMesh;
  });
  if (!body) throw new Error('Körper fehlt');
  const skin = SKIN[type.skin]!;
  const hairC = HAIR_COLORS[type.hairColor]!;
  const [boot, sole] = BOOTS[type.boots]!;
  const keeper = !!opts.keeper;
  const bodyMat = makeBodyMaterial(b.regions, {
    skin, shirt: kit.shirt, shirt2: kit.shirt2, pattern: kit.pattern, shorts: kit.shorts, socks: kit.socks, sockBand: kit.sockBand,
    trim: kit.trim, boot, sole, hand: keeper ? (opts.gloves ?? '#f2f2f2') : skin, glove: keeper,
    longSleeves: keeper || type.sleeves === 'long', socksStyle: keeper ? 'plain' : type.socks, fit: keeper ? 0.6 : type.fit,
  });
  (body as THREE.SkinnedMesh).material = bodyMat;
  (body as THREE.SkinnedMesh).castShadow = true;
  (body as THREE.SkinnedMesh).frustumCulled = false;

  // Kopf, Haare, Bart
  const headBone = bones.get('Head')!;
  const headJoint = new THREE.Vector3(...b.head);
  const mHead = bindLocal(proto, headBone.name, headJoint);
  const headGroup = new THREE.Group();
  headGroup.matrixAutoUpdate = false;
  headGroup.matrix.copy(mHead).multiply(new THREE.Matrix4().makeScale(type.headScale, type.headScale, type.headScale));
  headBone.add(headGroup);
  const hairMeta = a.meta.hair[type.hair];
  const headMat = makeHeadMaterial(a.face, {
    skin, hair: hairC, beard: type.hairColor === 5 ? HAIR_COLORS[4]! : hairC, face: type.face,
    scalp: SCALP[type.hair] ?? (hairMeta?.mesh ? 1 : 0), stubble: STUBBLE[type.beard] ?? 0,
    hairline: HAIRLINE[type.hair] ?? [0.15, 0.118, 0.048, 0],
  });
  const head = new THREE.Mesh(a.heads[type.head]!, headMat);
  head.castShadow = true;
  headGroup.add(head);
  const hairMat = makeHairMaterial(hairC);
  const hg = a.hair.get(type.hair);
  if (hg) { const h = new THREE.Mesh(hg, hairMat); h.castShadow = true; headGroup.add(h); }
  const bg = a.beards.get(`${type.beard}_${type.head}`);
  if (bg) headGroup.add(new THREE.Mesh(bg, type.hairColor === 5 ? makeHairMaterial(HAIR_COLORS[4]!) : hairMat));

  // Rückennummer am Spine2
  const spine2 = bones.get('Spine2')!;
  const sy = b.regions.shoulderY;
  const backZ = -(0.13 + 0.006 + (keeper ? 0.6 : type.fit) * 0.01) * (b.id === 3 || b.id === 5 ? 1.12 : b.id === 1 || b.id === 4 ? 0.92 : 1);
  const mNum = bindLocal(proto, spine2.name, new THREE.Vector3(0, sy - 0.17, backZ));
  const numGroup = new THREE.Group();
  numGroup.matrixAutoUpdate = false;
  numGroup.matrix.copy(mNum);
  spine2.add(numGroup);
  const numMat = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const numMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), numMat);
  numMesh.rotation.y = Math.PI;
  numMesh.renderOrder = 2;
  numGroup.add(numMesh);
  let numTex: THREE.CanvasTexture | null = null;
  const setNumber = (n: number | null) => {
    numTex?.dispose();
    numTex = n == null ? null : numberTexture(n, kit.number);
    numMat.map = numTex;
    numMesh.visible = !!numTex;
    numMat.needsUpdate = true;
  };
  setNumber(opts.number ?? null);

  return {
    root, rig, bones, build: type.build, hipScale: b.hipJoint / a.meta.builds[0]!.hipJoint, body: body as THREE.SkinnedMesh, setNumber,
    dispose() {
      numTex?.dispose(); numMat.dispose(); bodyMat.dispose(); headMat.dispose(); hairMat.dispose();
      (numMesh.geometry as THREE.BufferGeometry).dispose();
    },
  };
}
