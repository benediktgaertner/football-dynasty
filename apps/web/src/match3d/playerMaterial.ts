/**
 * Spieler-Shader: Regionen (Trikot, Hose, Stutzen, Schuhe, Haut, Handschuhe) werden pro Pixel aus der
 * Ruhepose-Position bestimmt – saubere Säume ohne Texturen, ein Draw-Call pro Körper.
 * Grenzen je Statur kommen aus players.json (in Blender erzeugt).
 */
import * as THREE from 'three';

export interface BuildRegions {
  soleTop: number; bootTop: number; sockTop: number; sockBand: number; shortsHem: number; waist: number;
  collar: number; sleeve: number; wrist: number; shoulderX: number; shoulderY: number;
}

export interface BodyLook {
  skin: string; shirt: string; shirt2: string; pattern: string; shorts: string; socks: string; sockBand: string;
  trim: string; boot: string; sole: string; hand: string; glove: boolean; longSleeves: boolean;
  socksStyle: 'band' | 'plain' | 'low'; fit: number;
}

const PATTERN: Record<string, number> = { solid: 0, stripes: 1, hoops: 2, halves: 3, sash: 4 };
const SOCKS: Record<string, number> = { plain: 0, band: 1, low: 2 };

const REGION_GLSL = /* glsl */ `
uniform vec4 uR0; // soleTop, bootTop, sockTop, sockBand
uniform vec4 uR1; // shortsHem, waist, collar, sleeve
uniform vec4 uR2; // wrist, shoulderX, shoulderY, -
uniform float uLong, uFit, uGlove, uSockStyle;
bool fdArm(vec3 p) { return abs(p.x) > uR2.y + 0.035 && p.y > uR2.z - 0.16; }
`;

export function makeBodyMaterial(regions: BuildRegions, look: BodyLook): THREE.MeshStandardMaterial {
  const c = (h: string) => new THREE.Color(h);
  const u = {
    uR0: { value: new THREE.Vector4(regions.soleTop, regions.bootTop, regions.sockTop, regions.sockBand) },
    uR1: { value: new THREE.Vector4(regions.shortsHem, regions.waist, regions.collar, regions.sleeve) },
    uR2: { value: new THREE.Vector4(regions.wrist, regions.shoulderX, regions.shoulderY, 0) },
    uSkin: { value: c(look.skin) }, uShirt: { value: c(look.shirt) }, uShirt2: { value: c(look.shirt2) },
    uShorts: { value: c(look.shorts) }, uSocks: { value: c(look.socks) }, uSockBand: { value: c(look.sockBand) },
    uTrim: { value: c(look.trim) }, uBoot: { value: c(look.boot) }, uSole: { value: c(look.sole) }, uHand: { value: c(look.hand) },
    uPattern: { value: PATTERN[look.pattern] ?? 0 }, uLong: { value: look.longSleeves ? 1 : 0 },
    uFit: { value: 0.004 + look.fit * 0.01 }, uGlove: { value: look.glove ? 0.009 : 0 }, uSockStyle: { value: SOCKS[look.socksStyle] ?? 1 },
  };
  const m = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0 });
  m.userData.uniforms = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRest;\n${REGION_GLSL}`)
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vRest = position;
        {
          vec3 p = position; float ax = abs(p.x); float inf = 0.0;
          if (fdArm(p)) { if (ax > uR2.x) inf = uGlove; else if (ax < uR1.w || uLong > 0.5) inf = uFit * 0.55; }
          else if (p.y > uR1.y && !(p.y > uR1.z && ax < 0.1)) inf = uFit;
          else if (p.y > uR1.x && p.y < uR1.y) inf = uFit * 0.8;
          transformed += normal * inf;
        }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vRest;
        ${REGION_GLSL}
        uniform vec3 uSkin, uShirt, uShirt2, uShorts, uSocks, uSockBand, uTrim, uBoot, uSole, uHand;
        uniform float uPattern;
        float fdBand(float x, float w) { float f = fwidth(x) * 1.5; return smoothstep(0.5 - f, 0.5 + f, fract(x)) * (1.0 - smoothstep(1.0 - f, 1.0, fract(x))) ; }
        vec3 fdShirt(vec3 p) {
          if (uPattern < 0.5) return uShirt;
          if (uPattern < 1.5) return mix(uShirt, uShirt2, step(0.5, fract(p.x / 0.105 + 0.25)));
          if (uPattern < 2.5) return mix(uShirt, uShirt2, step(0.5, fract(p.y / 0.11)));
          if (uPattern < 3.5) return p.x < 0.0 ? uShirt : uShirt2;
          float d = abs((p.y - 1.2) + p.x * 1.5);
          return d < 0.075 ? uShirt2 : uShirt;
        }`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', /* glsl */ `
        vec3 p = vRest; float ax = abs(p.x); vec3 col; float rgh = 0.8;
        float sockTop = uSockStyle > 1.5 ? uR0.z - 0.07 : uR0.z;
        if (fdArm(p)) {
          if (ax > uR2.x) { col = uHand; rgh = 0.7; }
          else if (ax > uR1.w) { col = uLong > 0.5 ? (ax > uR2.x - 0.035 ? uTrim : fdShirt(p)) : uSkin; rgh = uLong > 0.5 ? 0.8 : 0.6; }
          else if (ax > uR1.w - 0.013 && uLong < 0.5) col = uTrim;
          else col = fdShirt(p);
        }
        else if (p.y < uR0.x) { col = uSole; rgh = 0.5; }
        else if (p.y < uR0.y) { col = uBoot; rgh = 0.32; }
        else if (p.y < sockTop) { col = (uSockStyle > 0.5 && uSockStyle < 1.5 && p.y > uR0.w) ? uSockBand : uSocks; }
        else if (p.y < uR1.x) { col = uSkin; rgh = 0.6; }
        else if (p.y < uR1.x + 0.012) { col = uTrim; }
        else if (p.y < uR1.y) { col = uShorts; rgh = 0.7; }
        else if (p.y > uR1.z && ax < 0.1) { col = uSkin; rgh = 0.6; }
        else if (p.y > uR1.z - 0.014 && ax < 0.11) { col = uTrim; }
        else col = fdShirt(p);
        vec4 diffuseColor = vec4( col, opacity );`)
      .replace('float roughnessFactor = roughness;', 'float roughnessFactor = rgh;');
  };
  m.customProgramCacheKey = () => 'fd-body-v1';
  return m;
}

export interface HeadLook { skin: string; hair: string; beard: string; face: number; scalp: number; stubble: number; hairline: [number, number, number, number] }

export function makeHeadMaterial(face: THREE.Texture, look: HeadLook): THREE.MeshStandardMaterial {
  const c = (h: string) => new THREE.Color(h);
  const u = {
    uFace: { value: face }, uFaceIdx: { value: look.face }, uSkin: { value: c(look.skin) }, uHair: { value: c(look.hair) },
    uBeard: { value: c(look.beard) }, uScalp: { value: look.scalp }, uStubble: { value: look.stubble },
    uHairline: { value: new THREE.Vector4(...look.hairline) },
  };
  const m = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0 });
  m.userData.uniforms = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 rest;\nattribute vec2 faceUv;\nvarying vec3 vRest;\nvarying vec2 vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = rest; vFace = faceUv;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vRest; varying vec2 vFace;
        uniform sampler2D uFace; uniform float uFaceIdx, uScalp, uStubble; uniform vec3 uSkin, uHair, uBeard; uniform vec4 uHairline;
        float fdHairline(vec3 p) {
          float r = max(1e-4, length(p.xz));
          float f = (1.0 - p.z / r) * 0.5;
          if (f < 0.5) { float u = f / 0.5; return uHairline.x + (uHairline.y - uHairline.x) * pow(u, 0.9) + uHairline.w * exp(-pow((u - 0.35) / 0.18, 2.0)); }
          float u = (f - 0.5) / 0.5; return uHairline.y + (uHairline.z - uHairline.y) * pow(u, 1.4);
        }`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', /* glsl */ `
        vec4 fm = texture2D(uFace, vec2((uFaceIdx + clamp(vFace.x, 0.002, 0.998)) / 4.0, vFace.y));
        vec3 col = uSkin;
        float hl = fdHairline(vRest);
        float scalp = smoothstep(hl - 0.003, hl + 0.004, vRest.y) * uScalp;
        col = mix(col, uHair * 0.85, scalp * 0.9);
        col = mix(col, uBeard * 0.8, fm.b * uStubble * 0.6);
        col = mix(col, uHair * 0.7, fm.r * 0.92);
        col *= 1.0 - fm.g * 0.78;
        vec4 diffuseColor = vec4( col, opacity );`);
  };
  m.customProgramCacheKey = () => 'fd-head-v1';
  return m;
}

export function makeHairMaterial(color: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.9, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = rest;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nfloat fdH(vec3 p){ return fract(sin(dot(floor(p), vec3(12.9898,78.233,37.719))) * 43758.5453); }')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'float n = fdH(vRest * vec3(260.0, 90.0, 260.0)); vec4 diffuseColor = vec4( diffuse * (0.82 + 0.3 * n), opacity );');
  };
  m.customProgramCacheKey = () => 'fd-hair-v1';
  return m;
}
