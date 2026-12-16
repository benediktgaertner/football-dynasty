/**
 * Nachbearbeitung der 3D-TV-Ansicht: leichtes Glühen (Bloom) nur für sehr helle Flächen – Flutlichtstrahler,
 * LED-Banden –, danach Tonwertabbildung und Farbraum wie beim direkten Zeichnen. Kantenglättung bleibt über
 * ein mehrfach abgetastetes Renderziel erhalten. Das Glühen rechnet in halber Auflösung (iPad).
 * Abschaltbar (zu langsam): dann entfällt nur das Glühen, gezeichnet wird weiter über dieselbe Zwischenfläche –
 * die Shader-Varianten bleiben gleich (kein Nachübersetzen mitten im Spiel). Ohne Nachbearbeitung (`?fx=0`,
 * reine Software-Grafik) wird von Anfang an direkt gezeichnet; das entscheidet sich einmal beim Start.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export interface PostFx {
  /** Glühen an/aus */
  enabled: boolean;
  /** Zwischenfläche, in die die Szene gezeichnet wird (Vorab-Übersetzen der Shader für genau diese Variante); null = direkt */
  readonly target: THREE.WebGLRenderTarget | null;
  render(): void;
  setSize(w: number, h: number, pixelRatio: number): void;
  dispose(): void;
}

/** reine Software-Grafik (z. B. SwiftShader, llvmpipe): zu langsam für Nachbearbeitung */
export function softwareRenderer(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  return /swiftshader|llvmpipe|software/i.test(name);
}

export function createPostFx(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, enabled = true): PostFx {
  if (!enabled) {
    return { enabled: false, target: null, render() { renderer.render(scene, cam); }, setSize() {}, dispose() {} };
  }
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, cam));
  // Schwelle hoch: nur Flächen deutlich über Weiß (Strahler, LED) glühen; Rasen, Trikots und Linien nicht
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.6, 1.05);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const fx: PostFx = {
    get enabled() { return bloom.enabled; },
    set enabled(v: boolean) { bloom.enabled = v; },
    get target() { return composer.renderTarget1; },
    render() { composer.render(); },
    setSize(w, h, pixelRatio) {
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      // Glühen in halber Auflösung (weich genug, spart Füllrate)
      bloom.setSize(Math.max(1, Math.round(w * pixelRatio * 0.5)), Math.max(1, Math.round(h * pixelRatio * 0.5)));
    },
    dispose() { bloom.dispose(); composer.dispose(); rt.dispose(); },
  };
  return fx;
}
