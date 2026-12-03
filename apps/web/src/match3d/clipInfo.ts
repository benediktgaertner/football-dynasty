/**
 * Auswertung der Bewegungs-Clips je Statur (einmal beim Laden):
 * - Laufzyklen: Phase, in der der linke Fuß am weitesten vorn aufsetzt (Gleichtakt beim Überblenden)
 * - Aktionen: Kontaktpunkt (Fuß/Kopf/Hände) im Modellraum zum Kontaktzeitpunkt, inkl. Wurzelweg
 * - Haltepose des Torwarts (Oberkörper aus dem Fang-Clip)
 * Modellraum: Y nach oben, Blick +Z, links = +X, Größe 1 (Spielergröße skaliert später).
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Assets, ClipMeta } from './assets';
import { clipsForBuild } from './animation';

export interface ActionInfo {
  name: string;
  duration: number;
  contactT: number;
  part: string;
  /** Kontaktpunkt im Modellraum (Größe 1) */
  contact: THREE.Vector3;
  exitT: number;
  /** Wurzelweg verwenden (Hechtsprung, Grätsche): seitliche/vordere Verschiebung in Metern je Zeit */
  root: Array<[number, number]> | null;
  rootHz: number;
}
export interface LoopInfo { name: string; duration: number; speed: number; vel: [number, number]; phase0: number }

export interface BuildClipInfo {
  loops: Map<string, LoopInfo>;
  actions: Map<string, ActionInfo>;
  /** Oberkörperpose „Ball halten“ (Knochenname → Drehung) */
  hold: Map<string, THREE.Quaternion>;
  /** Ballposition beim Halten im Modellraum */
  holdBall: THREE.Vector3;
}

/** Clips mit sichtbarer Körperverschiebung, die der Server nicht kennt */
const ROOT_CLIPS = /Diving_Save|Soccer_Tackle(_M)?$|Scissor/;

const cache = new WeakMap<Assets, Map<number, BuildClipInfo>>();

function partPoint(bones: Map<string, THREE.Bone>, part: string, out: THREE.Vector3): THREE.Vector3 {
  const w = (n: string) => bones.get(n)!.getWorldPosition(new THREE.Vector3());
  switch (part) {
    case 'foot_R': case 'foot_L': {
      const s = part === 'foot_R' ? 'Right' : 'Left';
      out.copy(w(`${s}Foot`)).lerp(w(`${s}ToeBase`), 0.6);
      out.y = Math.max(0.11, out.y);
      return out;
    }
    case 'head': return out.copy(w('Head')).add(new THREE.Vector3(0, 0.11, 0.07));
    case 'hands': return out.copy(w('LeftHand')).lerp(w('RightHand'), 0.5);
    case 'hand_R': return out.copy(w('RightHand'));
    case 'chest': return out.copy(w('Spine2')).add(new THREE.Vector3(0, 0, 0.17));
    case 'body': return out.copy(w('Spine1')).add(new THREE.Vector3(0, 0, 0.2));
    default: return out.copy(w('Hips'));
  }
}

export function rootAt(info: ActionInfo, t: number, out: [number, number] = [0, 0]): [number, number] {
  const r = info.root;
  if (!r || !r.length) { out[0] = 0; out[1] = 0; return out; }
  const f = Math.max(0, Math.min(r.length - 1, t * info.rootHz));
  const i = Math.floor(f), k = f - i;
  const a = r[i]!, b = r[Math.min(r.length - 1, i + 1)]!;
  out[0] = a[0] + (b[0] - a[0]) * k; out[1] = a[1] + (b[1] - a[1]) * k;
  return out;
}

export function clipInfoForBuild(a: Assets, build: number): BuildClipInfo {
  let per = cache.get(a);
  if (!per) { per = new Map(); cache.set(a, per); }
  const hit = per.get(build);
  if (hit) return hit;
  const set = clipsForBuild(a, build);
  const root = new THREE.Group();
  const rig = cloneSkinned(a.rigs[build]!);
  root.add(rig);
  const bones = new Map<string, THREE.Bone>();
  rig.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name.replace('mixamorig', ''), o as THREE.Bone); });
  const mixer = new THREE.AnimationMixer(rig);
  const pose = (clip: THREE.AnimationClip, t: number) => {
    mixer.stopAllAction();
    const act = mixer.clipAction(clip);
    act.reset(); act.play(); act.setEffectiveWeight(1);
    mixer.setTime(t);
    root.updateMatrixWorld(true);
  };
  const loops = new Map<string, LoopInfo>();
  const actions = new Map<string, ActionInfo>();
  const v = new THREE.Vector3();
  for (const [name, meta] of set.meta as Map<string, ClipMeta & { velocity?: [number, number]; root?: Array<[number, number]>; rootHz?: number }>) {
    const clip = set.clips.get(name);
    if (!clip) continue;
    if (meta.loop) {
      // Phase: linker Fuß am weitesten vorn (Fersenaufsatz)
      let best = -Infinity, bestT = 0;
      const n = 24;
      for (let i = 0; i < n; i++) {
        const t = (i / n) * clip.duration;
        pose(clip, t);
        const z = bones.get('LeftFoot')!.getWorldPosition(v).z - bones.get('Hips')!.getWorldPosition(new THREE.Vector3()).z;
        if (z > best) { best = z; bestT = t; }
      }
      loops.set(name, { name, duration: clip.duration, speed: meta.speed ?? 0, vel: (meta.velocity ?? [0, meta.speed ?? 0]) as [number, number], phase0: bestT / clip.duration });
      continue;
    }
    const c = meta.contacts?.[0];
    const contactT = c?.t ?? clip.duration * 0.4;
    const part = c?.part ?? 'body';
    pose(clip, contactT);
    const p = partPoint(bones, part, new THREE.Vector3());
    const useRoot = ROOT_CLIPS.test(name) && Array.isArray(meta.root);
    const info: ActionInfo = { name, duration: clip.duration, contactT, part, contact: p, exitT: meta.exitT ?? Math.min(clip.duration, contactT + 0.45), root: useRoot ? meta.root! : null, rootHz: meta.rootHz ?? 30 };
    if (useRoot) { const r = rootAt(info, contactT); p.x += r[0]; p.z += r[1]; }
    actions.set(name, info);
  }
  // Haltepose: Fang-Clip kurz nach dem Kontakt (Ball an der Brust)
  const hold = new Map<string, THREE.Quaternion>();
  const holdBall = new THREE.Vector3(0, 1.15, 0.3);
  const catchClip = set.clips.get('Goalkeeper_Catch');
  if (catchClip) {
    pose(catchClip, Math.min(catchClip.duration - 0.05, 2.0));
    for (const b of ['Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand']) {
      const bone = bones.get(b); if (bone) hold.set(b, bone.quaternion.clone());
    }
    partPoint(bones, 'hands', holdBall);
    holdBall.y -= bones.get('Hips')!.getWorldPosition(new THREE.Vector3()).y - (a.meta.builds[build]?.hips[1] ?? 1);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(rig);
  const out = { loops, actions, hold, holdBall };
  per.set(build, out);
  return out;
}
