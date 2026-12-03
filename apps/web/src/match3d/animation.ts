/**
 * Bewegungs-Clips für die Spieler: Spuren auf die Körperknochen beschränken (nur Drehungen + Hüftweg),
 * Hüftweg je Statur skalieren. Clips und Metadaten stammen aus scripts/blender/build_anims.py.
 */
import * as THREE from 'three';
import type { Assets, ClipMeta } from './assets';

export const DEFORM = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg',
  'RightLeg', 'RightFoot', 'RightToeBase'];

export interface ClipSet {
  clips: Map<string, THREE.AnimationClip>;
  meta: Map<string, ClipMeta>;
}

const perBuild = new WeakMap<Assets, Map<number, ClipSet>>();

function hipsRest(rig: THREE.Object3D): THREE.Vector3 {
  const h = rig.getObjectByName('mixamorigHips');
  return h ? h.position.clone() : new THREE.Vector3();
}

/** Clips für eine Statur (Hüftweg relativ zur Ruhepose mit der Beinlänge skaliert). */
export function clipsForBuild(a: Assets, build: number): ClipSet {
  let m = perBuild.get(a);
  if (!m) { m = new Map(); perBuild.set(a, m); }
  const hit = m.get(build);
  if (hit) return hit;
  const keep = new Set(DEFORM.map((b) => `mixamorig${b}.quaternion`));
  const rest0 = hipsRest(a.rigs[0]!);
  const restB = hipsRest(a.rigs[build]!);
  const s = a.meta.builds[build]!.hipJoint / a.meta.builds[0]!.hipJoint;
  const clips = new Map<string, THREE.AnimationClip>();
  for (const [name, c] of a.clips) {
    const tracks: THREE.KeyframeTrack[] = [];
    for (const t of c.tracks) {
      if (keep.has(t.name)) tracks.push(t);
      else if (t.name === 'mixamorigHips.position') {
        const v = Float32Array.from(t.values);
        for (let i = 0; i < v.length; i += 3) {
          v[i] = restB.x + (v[i]! - rest0.x) * s;
          v[i + 1] = restB.y + (v[i + 1]! - rest0.y) * s;
          v[i + 2] = restB.z + (v[i + 2]! - rest0.z) * s;
        }
        tracks.push(new THREE.VectorKeyframeTrack(t.name, Float32Array.from(t.times), v));
      }
    }
    clips.set(name, new THREE.AnimationClip(name, c.duration, tracks));
  }
  const set = { clips, meta: a.clipMeta };
  m.set(build, set);
  return set;
}
