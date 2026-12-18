/**
 * Lädt die in Blender erzeugten Spielerteile (players.glb/json), den Gesichtsatlas und die Bewegungen.
 * Alles wird einmal geladen und zwischen 3D-Ansichten geteilt.
 */
import { modelUrl } from './modelUrl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface PlayersMeta {
  version: number;
  headJoint: [number, number, number];
  builds: Array<{ id: number; name: string; hipJoint: number; hips: [number, number, number]; head: [number, number, number]; tris: number; regions: import('./playerMaterial').BuildRegions }>;
  heads: Array<{ id: number; name: string }>;
  hair: Array<{ id: number; name: string; scalp: number; mesh: boolean }>;
  beards: Array<{ id: number; name: string; stubble: number; mesh: boolean }>;
}

export interface ClipMeta {
  name: string; duration: number; loop: boolean; speed: number; // m/s Vorwärtsbewegung (Lauf-Clips)
  contacts: Array<{ t: number; part: string }>; // Kontaktzeitpunkte (Fuß/Kopf/Hand)
  plant?: Array<{ t0: number; t1: number; foot: 'L' | 'R' }>;
  exitT?: number; // ab hier darf in die nächste Bewegung übergeblendet werden
  tags?: string[];
}

export interface Assets {
  meta: PlayersMeta;
  rigs: THREE.Object3D[];
  heads: THREE.BufferGeometry[];
  hair: Map<number, THREE.BufferGeometry>;
  beards: Map<string, THREE.BufferGeometry>;
  face: THREE.Texture;
  clips: Map<string, THREE.AnimationClip>;
  clipMeta: Map<string, ClipMeta>;
}

let cache: Promise<Assets> | null = null;

function stripSuffixes(root: THREE.Object3D) {
  root.traverse((o) => { o.name = o.name.replace(/_\d+$/, ''); });
}

/** Kopf-/Haar-Geometrie in kopfrelative Koordinaten bringen und Ruhepose als Attribut sichern. */
function headRelative(g: THREE.BufferGeometry, joint: [number, number, number]) {
  g.translate(-joint[0], -joint[1], -joint[2]);
  g.setAttribute('rest', g.getAttribute('position').clone());
  const uv = g.getAttribute('uv');
  if (uv) { g.setAttribute('faceUv', uv); g.deleteAttribute('uv'); }
  g.computeBoundingSphere();
  return g;
}

export function loadAssets(base = '/models/'): Promise<Assets> {
  if (cache) return cache;
  cache = (async () => {
    const loader = new GLTFLoader();
    const [meta, gltf, face, anims, clipMetaList] = await Promise.all([
      fetch(modelUrl(base, 'players.json')).then((r) => r.json() as Promise<PlayersMeta>),
      loader.loadAsync(modelUrl(base, 'players.glb')),
      new THREE.TextureLoader().loadAsync(modelUrl(base, 'faces.png')),
      loader.loadAsync(modelUrl(base, 'anims.glb')).catch(() => null),
      fetch(modelUrl(base, 'clips.json')).then((r) => (r.ok ? (r.json() as Promise<ClipMeta[]>) : [])).catch(() => [] as ClipMeta[]),
    ]);
    face.flipY = false;
    face.colorSpace = THREE.NoColorSpace;
    face.anisotropy = 4;
    const byName = new Map<string, THREE.Object3D>();
    for (const c of gltf.scene.children) byName.set(c.name.replace(/\.\d+$/, ''), c);
    const rigs: THREE.Object3D[] = [];
    for (const b of meta.builds) {
      const r = gltf.scene.getObjectByName(`rig_${b.id}`);
      if (!r) throw new Error(`rig_${b.id} fehlt in players.glb`);
      stripSuffixes(r);
      r.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) { o.frustumCulled = false; (o as THREE.Mesh).castShadow = true; } });
      rigs.push(r);
    }
    const exact = (name: string) => {
      let found: THREE.Mesh | null = null;
      gltf.scene.traverse((o) => { if (!found && (o as THREE.Mesh).isMesh && (o.name === name || o.parent?.name === name)) found = o as THREE.Mesh; });
      return found ? (found as THREE.Mesh).geometry.clone() : null;
    };
    const heads = meta.heads.map((h) => {
      const g = exact(`head_${h.id}`);
      if (!g) throw new Error(`head_${h.id} fehlt`);
      return headRelative(g, meta.headJoint);
    });
    const hair = new Map<number, THREE.BufferGeometry>();
    for (const h of meta.hair) if (h.mesh) { const g = exact(`hair_${h.id}`); if (g) hair.set(h.id, headRelative(g, meta.headJoint)); }
    const beards = new Map<string, THREE.BufferGeometry>();
    for (const b of meta.beards) if (b.mesh) for (const h of meta.heads) { const g = exact(`beard_${b.id}_${h.id}`); if (g) beards.set(`${b.id}_${h.id}`, headRelative(g, meta.headJoint)); }
    const clips = new Map<string, THREE.AnimationClip>();
    if (anims) for (const c of anims.animations) clips.set(c.name, c);
    const clipMeta = new Map<string, ClipMeta>();
    for (const c of clipMetaList) clipMeta.set(c.name, c);
    return { meta, rigs, heads, hair, beards, face, clips, clipMeta };
  })();
  cache.catch(() => { cache = null; });
  return cache;
}
