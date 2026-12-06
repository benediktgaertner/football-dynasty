/**
 * Drehbares 3D-Stadionmodell für den Stadioneditor – derselbe Bau wie im Live-Spiel (buildStadium).
 * Start in schräger Seitenansicht; drehen/zoomen mit Maus (ziehen, Rad) und Touch (ein Finger drehen,
 * zwei Finger zoomen/verschieben). Änderungen am Design werden sofort neu gebaut; gerendert wird nur
 * bei Bewegung oder Änderung (schont den Akku auf dem iPad).
 */
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { StadiumDesign } from '../lib/matchClient';
import type { CrowdFans } from './crowd';
import { buildStadium, PW, type Stadium } from './stadium';
import { loadKit } from './stadiumKit';
import { loadFanMeshes } from './fans3d';

export interface Stadium3DProps {
  design: StadiumDesign;
  capacity: number;
  /** Auslastung 0–1 (Vorschau) */
  fill: number;
  homeColor: string;
  awayColor?: string;
  className?: string;
  /** Fankultur (Fahnen, Banner, Choreo) – optional */
  fans?: CrowdFans | null;
  /** Verein (Stadiontyp und Rasenprofil wie im Spiel) */
  clubId?: string | null;
  /** Kamera-Voreinstellung (n zählt Klicks, damit dieselbe Ansicht erneut gewählt werden kann) */
  view?: { kind: 'oblique' | 'top' | 'tv'; n: number };
  /** Prüfstand: Zugriff auf Stadion/Kamera */
  onStadium?: (s: Stadium, api: { camera: THREE.PerspectiveCamera; render: () => void }) => void;
}

/** schräge Seitenansicht */
export function obliqueView(depth: number): { pos: THREE.Vector3; target: THREE.Vector3 } {
  // von der Gegengerade aus (Haupttribüne zeigt zur Kamera), erhöht, leicht seitlich über der Heimkurve
  const r = 120 + depth * 1.8;
  return { pos: new THREE.Vector3(-r * 0.42, r * 0.62, -r * 0.72), target: new THREE.Vector3(0, -4, 6) };
}

export function Stadium3D({ design, capacity, fill, homeColor, awayColor = '#e5e7eb', className, view, fans = null, clubId = null, onStadium }: Stadium3DProps) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{ scene: THREE.Scene; renderer: THREE.WebGLRenderer; cam: THREE.PerspectiveCamera; controls: OrbitControls; stadium: Stadium | null; render: () => void; framed: boolean; tv: boolean } | null>(null);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      el.textContent = 'Die 3D-Vorschau benötigt WebGL.';
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'stadium-3d-canvas');
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(38, 16 / 9, 1, 1500);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = false;
    controls.minDistance = 30;
    controls.maxDistance = 420;
    controls.maxPolarAngle = Math.PI * 0.47; // nicht unter den Rasen
    controls.screenSpacePanning = false;
    let pending = false;
    const render = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        // TV-Ansicht wie im Spiel: Haupttribüne hinter der Kamera ausblenden; sonst alles zeigen
        const c = ctx.current;
        // 3D-Fans: Detailstufen nach Kamera (Standbild, Zeit 0)
        if (c?.stadium?.crowd.fans) c.stadium.crowd.update(0, 0, { walkout: null, minute: 0, cam });
        c?.stadium?.cull(c.tv ? cam : null);
        renderer.render(scene, cam);
      });
    };
    controls.addEventListener('change', render);
    controls.addEventListener('start', () => { if (ctx.current) ctx.current.tv = false; });
    const resize = () => {
      const w = el.clientWidth || 800, h = el.clientHeight || 450;
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    ctx.current = { scene, renderer, cam, controls, stadium: null, render, framed: false, tv: false };
    return () => {
      ro.disconnect();
      controls.dispose();
      ctx.current?.stadium?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      ctx.current = null;
    };
  }, []);

  // Design, Größe oder Auslastung geändert ⇒ Stadion sofort neu bauen (gleicher Bau wie im Spiel)
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.stadium?.dispose();
    const st = buildStadium(c.scene, { clubId, homeColor, awayColor, design, capacity, fill, weather: 'cloudy', fans });
    // Standbild: Fans in Ruhe, Choreo der Heimkurve als Vorschau
    st.crowd.update(0, 0, { walkout: null, minute: 0 });
    c.stadium = st;
    // Baukasten (Tore, Architektur des Typs) und 3D-Fans wie im Spiel, sobald geladen
    let live = true;
    void Promise.all([loadKit().catch(() => null), loadFanMeshes().catch(() => null)]).then(([kit, fm]) => {
      if (!live || ctx.current?.stadium !== st) return;
      st.upgrade(kit, fm);
      st.crowd.update(0, 0, { walkout: null, minute: 0, cam: c.cam });
      ctx.current.render();
    });
    if (!c.framed) {
      const v = obliqueView(st.layout.depth);
      c.cam.position.copy(v.pos);
      c.controls.target.copy(v.target);
      c.controls.update();
      c.framed = true;
    }
    c.render();
    onStadium?.(st, { camera: c.cam, render: c.render });
    return () => { live = false; };
  }, [design, capacity, fill, homeColor, awayColor, fans, clubId, onStadium]);

  // Ansicht wählen: schräg (Start), von oben, Fernsehkamera (wie im Spiel)
  useEffect(() => {
    const c = ctx.current;
    if (!c || !c.stadium || !view) return;
    const depth = c.stadium.layout.depth;
    if (view.kind === 'oblique') { const v = obliqueView(depth); c.cam.position.copy(v.pos); c.controls.target.copy(v.target); }
    else if (view.kind === 'top') { c.cam.position.set(0, 150 + depth * 2.2, 1); c.controls.target.set(0, 0, 0); }
    else { c.cam.position.set(0, 19, PW / 2 + 30); c.controls.target.set(0, 0, 2); }
    c.tv = view.kind === 'tv';
    c.cam.fov = c.tv ? 28 : 38; c.cam.updateProjectionMatrix();
    c.controls.update();
    c.render();
  }, [view]);

  return <div ref={host} className={className} style={{ touchAction: 'none', width: '100%', height: '100%' }} aria-label="3D-Stadionmodell (drehen und zoomen)" />;
}

export default Stadium3D;
