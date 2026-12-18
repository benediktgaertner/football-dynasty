/**
 * Ball der 3D-Ansicht. Der Server bestimmt, wer wann den Ball spielt und wohin (Flug: Start-/Ankunftstick,
 * Ziel, Art, Ausgang). Die Darstellung legt die Kontaktpunkte an den Körper (Fuß/Kopf/Hände laut Clip)
 * und zeichnet dazwischen physikalisch plausible Bahnen:
 * - flach: rollend mit Reibung · hoch: Parabel (Schwerkraft), lange Bälle setzen vor dem Ziel auf und rollen aus
 * - Flanke: Bogen bis Kopfhöhe · Schuss: gestreckt, leicht steigend · Paraden: Abprall an den Händen
 * Ohne Flug: am Fuß (Einzelkontakte im Laufrhythmus), in den Händen des Torwarts oder frei (Serverball).
 */
import * as THREE from 'three';
import type { FlightInfo } from '../lib/matchClient';
import type { Director, PlayerCtl } from './director';
import type { Timeline } from './timeline';
import { TICK_S } from './timeline';
import { PL, PW } from './stadium';
import { loftZ, rollFrac } from '@fd/shared';

export const BALL_R = 0.11;

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** Abspiel zu einem Mitspieler (kein Schuss, keine Flanke/Standard): Ballweg kommt vollständig vom Server */
const isPass = (f: FlightInfo) => f.kind === 'ground' || f.kind === 'through' || f.kind === 'lofted';

export interface BallState { p: [number, number, number]; mode: 'flight' | 'feet' | 'hands' | 'loose'; flight: FlightInfo | null }

export class BallModel {
  readonly state: BallState = { p: [PL / 2, PW / 2, BALL_R], mode: 'loose', flight: null };
  /** Versatz beim Übergang in den freien Ball (klingt ab) */
  private carry: [number, number, number] = [0, 0, 0];
  private lastMode: BallState['mode'] = 'loose';
  private lastP: [number, number, number] = [PL / 2, PW / 2, BALL_R];
  private startCache = new Map<number, [number, number, number]>();
  /**
   * Ballführung als Folge von Ballkontakten: jeder Kontakt spielt den Ball vom tatsächlichen Ort (Flugende, letzter
   * Kontakt, freier Ball) zu dem Punkt vor dem Fuß, an dem der Spieler ihn beim nächsten Kontakt wieder erreicht
   * (vorhergesagte Serverposition). Dazwischen rollt der Ball mit Reibung (schnell vom Fuß weg, dann langsamer).
   * Langsam: kurze, enge Kontakte; im Sprint wird der Ball weiter vorgelegt und rollt frei. Das letzte Stück vor einem
   * Abspiel endet im Kontaktpunkt der Schussbewegung.
   */
  private drib: { id: string; t0: number; t1: number; from: [number, number, number]; to: [number, number, number]; r: number; kick: number } | null = null;
  private readonly tmpA: [number, number] = [0, 0];
  private readonly tmpB: [number, number] = [0, 0];
  readonly mesh: THREE.Mesh;
  /** Bodenschatten direkt unter dem Ball: kleiner und blasser, je höher der Ball ist (Höhe und Flugrichtung lesbar) */
  readonly shadow: THREE.Mesh;
  /** Darstellungsgröße (TV-Kamera etwas größer, damit der Ball aus der Entfernung erkennbar bleibt) */
  visualScale = 1;
  private spinAxis = new THREE.Vector3(1, 0, 0);

  constructor(private tl: Timeline, private dir: Director) {
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 24, 16), new THREE.MeshStandardMaterial({
      map: ballTexture(), roughness: 0.38, metalness: 0, color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.22,
    }));
    this.mesh.castShadow = false; // eigener Bodenschatten (die Schattenkarte ist für den Ball zu grob)
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.6, color: 0x000000 }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = 1;
  }

  /** Startpunkt eines Flugs: Kontaktpunkt des Schützen (einmal festgelegt, damit die Bahn nicht springt) */
  private start(f: FlightInfo, T: number): [number, number, number] {
    const hit = this.startCache.get(f.id);
    if (hit) return hit;
    const k = this.dir.kickPoint(f.id);
    let p: [number, number, number] = k ? [...k] : [f.from[0], f.from[1], f.part === 'head' ? 2.0 : f.part === 'hand' ? 1.9 : BALL_R];
    // Abpraller (Parade, Block): ohne eigene Schussbewegung setzt der Ball dort fort, wo der vorige Flug endete (Hände/Körper)
    if (!k) {
      const prev = this.tl.lastFlightBefore(f.t0 + 0.5, 1.5);
      if (prev && prev.id !== f.id && prev.target === f.by) p = this.end(prev, prev.t1);
    }
    if (f.part === 'foot') p[2] = Math.max(BALL_R, Math.min(p[2], this.prevFlightEndHeight(f) ?? p[2]));
    // Erst festschreiben, wenn der Kontakt erreicht ist (vorher kann die Planung noch nachziehen)
    if (T >= f.t0) this.startCache.set(f.id, p);
    if (this.startCache.size > 80) this.startCache.delete(this.startCache.keys().next().value as number);
    return p;
  }

  private prevFlightEndHeight(f: FlightInfo): number | null {
    const prev = this.tl.lastFlightBefore(f.t0 + 0.5, 2);
    if (!prev || prev.t1 < f.t0 - 1) return null;
    return this.endHeight(prev);
  }

  /** Endhöhe je Flug: wechselt sie im Flug (Annahme wird bekannt), wird über 4 Ticks übergeblendet */
  private endZs = new Map<number, { from: number; to: number; at: number }>();
  private endZ(f: FlightInfo, T: number): number {
    const z = this.endHeight(f);
    let e = this.endZs.get(f.id);
    if (!e) { e = { from: z, to: z, at: T }; this.endZs.set(f.id, e); if (this.endZs.size > 64) this.endZs.delete(this.endZs.keys().next().value!); }
    else if (Math.abs(e.to - z) > 1e-3) { const w = ease((T - e.at) / 4); e.from = e.from + (e.to - e.from) * w; e.to = z; e.at = T; }
    return e.from + (e.to - e.from) * ease((T - e.at) / 4);
  }

  /** Höhe am Flugende (Annahme): Kopfball-/Volleyhöhe bei Flanken, Brust bei hohen Pässen, sonst am Boden */
  private endHeight(f: FlightInfo): number {
    if (f.kind === 'shot') return f.result === 'wide' && f.h > 2 ? 2.9 : Math.min(2.1, Math.max(BALL_R, f.h));
    if (f.kind === 'cross' || (f.kind === 'set_piece' && f.h > 2)) {
      // tatsächliche Annahme am Flugende, sobald bekannt (Vorlauf ≈ 0,8 s): Kopfball in Kopfhöhe, Volley/Annahme mit dem
      // Fuß tief – sonst bliebe der Ball beim Weiterspielen in 1,9 m Höhe hängen und sänke erst im nächsten Pass ab
      const nx = this.tl.nextFlightAfter(f.t1 - 0.5, 2);
      if (nx && nx.t0 <= f.t1 + 2 && nx.id !== f.id) return nx.part === 'head' ? 1.9 : nx.kind === 'shot' ? 0.6 : 0.45;
      for (const t of this.tl.touchesIn(f.t1 - 1, f.t1 + 1)) {
        if (t.kind === 'control' || t.kind === 'intercept' || t.kind === 'tackle') return 0.45;
      }
      return f.h > 2 ? 1.9 : 0.45;
    }
    return BALL_R;
  }

  /**
   * Endpunkt: bei Pässen fest das Serverziel (dort trifft der Ball den Annehmenden bzw. wird abgefangen – der Ball läuft auf
   * seiner Linie, der Spieler kommt zum Ball). Schüsse, Flanken, Standards: Kontaktpunkt des Torwarts/Kopfballspielers,
   * sobald geplant (weich eingeblendet), sonst Serverziel.
   */
  private end(f: FlightInfo, T: number): [number, number, number] {
    const base: [number, number, number] = [f.to[0], f.to[1], this.endZ(f, T)];
    // Tor: Ball fliegt bis ins Netz
    if (f.result === 'goal') { base[0] = f.to[0] > PL / 2 ? PL + 0.9 : -0.9; base[2] = Math.min(2.0, Math.max(0.25, f.h)); return base; }
    if (isPass(f)) return base;
    const c = this.dir.catchPoint(f.id);
    if (!c) return base;
    const w = ease((T - c.known) / 4);
    const z = c.p[2];
    return [base[0] + (c.p[0] - base[0]) * w, base[1] + (c.p[1] - base[1]) * w, base[2] + (z - base[2]) * w];
  }

  private flightPos(f: FlightInfo, T: number, out: [number, number, number]): [number, number, number] {
    const S = this.start(f, T), E = this.end(f, T);
    const dur = Math.max(1, f.t1 - f.t0);
    const tau = Math.max(0, Math.min(1, (T - f.t0) / dur));
    const dx = E[0] - S[0], dy = E[1] - S[1];
    let fx = tau, z: number;
    const Tsec = dur * TICK_S;
    if (f.kind === 'shot') {
      // gestreckt: kaum Verzögerung, leichter Bogen (Schusshöhe am Ziel)
      fx = tau * (1.08 - 0.08 * tau);
      const arc = f.part === 'head' ? 0.25 : Math.min(1.2, Math.max(0.1, (f.h > 2 ? 1.6 : 0.35) * Tsec));
      z = S[2] + (E[2] - S[2]) * tau + 4 * arc * tau * (1 - tau);
    } else if (isPass(f) && f.land !== undefined) {
      // hoher Pass (Server-Ballweg): Bogen bis zur Landung, kleiner Aufsetzer, rollt dem Empfänger entgegen
      fx = rollFrac(tau, f.r ?? 1);
      z = loftZ(tau, Math.max(f.h, 1.2), f.land, BALL_R) + (S[2] - BALL_R) * Math.max(0, 1 - tau / Math.max(0.05, f.land));
    } else if (isPass(f) && f.r !== undefined && f.h <= 0.6) {
      // flacher Pass (Server-Ballweg): Tempo vom Fußkontakt, gleichmäßige Reibung – identisch mit der Simulation
      fx = rollFrac(tau, f.r);
      z = BALL_R + (S[2] - BALL_R) * Math.max(0, 1 - tau * 6);
    } else if (f.h > 1.8 || f.kind === 'cross' || f.kind === 'lofted') {
      // hoher Ball: Parabel; lange Bälle ohne Kopfball-/Brustannahme setzen kurz vor dem Ziel auf und rollen aus
      const apex = Math.max(f.h, 1.2);
      const bounce = E[2] <= BALL_R + 0.05 && f.kind !== 'cross' && Tsec > 1.2;
      const tl = bounce ? 0.82 : 1;
      fx = tau * (1.04 - 0.04 * tau);
      if (tau <= tl) {
        const u = tau / tl;
        const zEnd = bounce ? BALL_R : E[2];
        // Scheitel wie in der Simulation (Flughöhe über dem Rasen, nicht über der Verbindungslinie Abspiel–Kopfball)
        z = S[2] + (zEnd - S[2]) * u + 4 * Math.max(0.3, apex - (S[2] + zEnd) / 2) * u * (1 - u);
      } else {
        const u = (tau - tl) / (1 - tl);
        z = BALL_R + 4 * apex * 0.07 * u * (1 - u);
      }
    } else if (f.h > 0.6) {
      // halbhoch gespielter Ball (scharf, flach über den Rasen; Abwurf)
      fx = isPass(f) && f.r !== undefined ? rollFrac(tau, f.r) : tau * (1.12 - 0.12 * tau);
      z = S[2] + (E[2] - S[2]) * tau + 4 * f.h * 0.6 * tau * (1 - tau);
    } else {
      // flach (Server ohne Ballweg): rollt mit gleichmäßiger Verzögerung, Endtempo ≈ 0,62 × Durchschnitt
      fx = rollFrac(tau, f.r ?? 0.62);
      z = BALL_R + (S[2] - BALL_R) * Math.max(0, 1 - tau * 6);
    }
    out[0] = S[0] + dx * fx; out[1] = S[1] + dy * fx; out[2] = Math.max(BALL_R, z);
    return out;
  }

  /**
   * Nach dem Flug: Abpraller und Bälle ins Aus sichtbar zu Ende spielen, bevor der Server den Ball für den
   * Neustart versetzt (Parade über die Latte/um den Pfosten, Schuss neben das Tor, Ball zappelt im Netz).
   */
  private aftermath(T: number, out: [number, number, number]): boolean {
    const lf = this.tl.lastFlightBefore(T, 70);
    if (!lf || !lf.result) return false;
    const age = (T - lf.t1) * TICK_S;
    const E = this.end(lf, lf.t1);
    const S = this.start(lf, lf.t1);
    const dirx = E[0] - S[0], diry = E[1] - S[1];
    const len = Math.hypot(dirx, diry) || 1;
    const ux = dirx / len, uy = diry / len;
    const goalX = E[0] > PL / 2 ? PL : 0;
    const sgn = goalX > 0 ? 1 : -1;
    if (lf.result === 'goal') {
      // ins Netz, fällt herunter und bleibt liegen (bis zum Wiederanstoß)
      if (this.tl.frameAt(T)?.scene !== this.tl.frameAt(lf.t1)?.scene && age > 1.5) return false;
      const back = goalX + sgn * 1.9;
      const k = Math.min(1, age / 0.25);
      out[0] = E[0] + (back - E[0]) * ease(k);
      out[1] = E[1] + uy * 0.4 * ease(k);
      const g = 9.81, t = age;
      const z0 = E[2];
      const zf = z0 - 0.5 * g * t * t;
      out[2] = zf > BALL_R ? zf : BALL_R + Math.abs(Math.sin(t * 9)) * Math.max(0, 0.35 - t * 0.25);
      return true;
    }
    if (age > 1.3) return false;
    if (lf.result === 'parry') {
      // über die Latte (hoch) oder um den Pfosten (flach) ins Toraus
      const over = E[2] > 1.3;
      const side = E[1] >= PW / 2 ? 1 : -1;
      const vx = sgn * 6, vy = over ? uy * 2 : side * 7, vz = over ? 6.5 : 2.5;
      out[0] = E[0] + vx * age; out[1] = E[1] + vy * age;
      out[2] = Math.max(BALL_R, E[2] + vz * age - 4.9 * age * age);
      return true;
    }
    if (lf.result === 'wide' || lf.result === 'post') {
      // weiter ins Aus (Pfosten: zurück ins Feld, dann Neustart); daneben: höchstens bis zur Bande hinter dem Tor
      // (≈ 5 m), danach wird der Ball zum Abstoß in den Torraum gebracht
      if (lf.result === 'wide' && age > 0.8) return false;
      const sp = (len / Math.max(1, lf.t1 - lf.t0)) / TICK_S;
      const rv = lf.result === 'post' ? -0.35 : 0.8;
      const d = sp * rv * age * (1 - Math.min(0.9, age / 2.6));
      out[0] = Math.max(-5, Math.min(PL + 5, E[0] + ux * d)); out[1] = Math.max(-5, Math.min(PW + 5, E[1] + uy * d));
      out[2] = Math.max(BALL_R, E[2] + (lf.result === 'post' ? 1.5 : 0.5) * age - 4.9 * age * age);
      return true;
    }
    if (lf.result === 'block' || lf.result === 'save') {
      // nur wenn der Server danach neu aufsetzt (Ecke): Ball springt vom Körper ab
      const jumped = Math.hypot(this.tl.ball(lf.t1 + 2, [0, 0, 0])[0] - lf.to[0], this.tl.ball(lf.t1 + 2, [0, 0, 0])[1] - lf.to[1]) > 5;
      if (!jumped || this.tl.carrierAt(T)) return false;
      out[0] = E[0] - ux * 5 * age + sgn * 3 * age; out[1] = E[1] + (E[1] >= PW / 2 ? 1 : -1) * 6 * age;
      out[2] = Math.max(BALL_R, E[2] + 3 * age - 4.9 * age * age);
      return true;
    }
    return false;
  }

  /** Ball am Fuß (siehe drib): Kontaktfolge im Laufrhythmus, rollend zwischen den Kontakten */
  private dribble(c: PlayerCtl, T: number, out: [number, number, number]): void {
    let seg = this.drib;
    const k = this.dir.pendingKick(c.id, T);
    // Ein neuer Abschnitt beginnt am Ort des letzten Bildes und zur Zeit des letzten Bildes: sonst stünde der Ball im
    // ersten Bild jedes Abschnitts genau an seinem Startpunkt still (ein Bild Stillstand je Berührung)
    const t0 = this.lastT >= 0 && T - this.lastT > 0 && T - this.lastT < 1 ? this.lastT : T;
    // Startpunkt: der zuletzt gezeigte Ball – außer bei Schnitt/Neuaufstellung (Anstoß nach Tor, Freistoß) oder wenn er
    // weit vom Fuß entfernt ist: dann beginnt der Abschnitt am Fuß (Schnitt bzw. Überblendung übernimmt update())
    const fx0 = c.pos[0] + c.offset[0] + Math.sin(c.yaw) * 0.3, fy0 = c.pos[1] + c.offset[1] + Math.cos(c.yaw) * 0.3;
    // vorgelegter Ball im Sprint liegt legitim einige Meter vor dem Spieler (bis ≈ Tempo × Abschnittsdauer)
    const far = this.cut || Math.hypot(this.lastP[0] - fx0, this.lastP[1] - fy0) > 2.5 + c.speed * 0.8;
    const from = (): [number, number, number] => (far ? [fx0, fy0, BALL_R] : [this.lastP[0], this.lastP[1], this.lastP[2]]);
    // Laufender Abschnitt gilt weiter, solange derselbe Spieler den Ball führt und nichts versetzt wurde
    const cont = !!seg && seg.id === c.id && this.lastMode === 'feet' && !far;
    if (k && !(cont && seg!.kick === k.contactTick)) {
      // Letzter Kontakt vor dem Abspiel: Ball in den Kontaktpunkt der Schuss-/Passbewegung (endet genau im Kontakt)
      const z = Math.max(BALL_R, Math.min(k.contact[2], 0.4));
      seg = this.drib = { id: c.id, t0, t1: Math.max(T + 0.5, k.contactTick), from: from(), to: [k.contact[0], k.contact[1], z], r: 0.75, kick: k.contactTick };
    } else if (!k) {
      const s = c.speed;
      // Kontakt bevorzugt, wenn der starke Fuß vorn ist (Laufphase), spätestens am geplanten Ende des Abschnitts
      const touchPh = c.foot === 'L' ? 0 : 0.5;
      const phOk = Math.abs((((c.phase - touchPh) % 1) + 1.5) % 1 - 0.5) < 0.12;
      const need = !cont || seg!.kick >= 0 || T >= seg!.t1 - (phOk ? 1.5 : 0);
      if (need) {
        const durS = s < 1.5 ? 0.42 : s < 4.5 ? 0.5 : 0.62;
        const r = s < 1.5 ? 0.6 : s < 4.5 ? 0.45 : 0.3;
        const t1 = T + durS / TICK_S;
        const fp = this.tl.playerPos(c.id, t1, this.tmpA);
        let fx: number, fy: number;
        if (fp) { fx = fp[0] + c.offset[0]; fy = fp[1] + c.offset[1]; }
        else { fx = c.pos[0] + c.offset[0]; fy = c.pos[1] + c.offset[1]; }
        // Laufrichtung zum Kontaktzeitpunkt (Serverbahn), im Stand die Blickrichtung
        let hx = Math.sin(c.yaw), hy = Math.cos(c.yaw);
        const a = this.tl.playerPos(c.id, t1 - 1, this.tmpA), b = this.tl.playerPos(c.id, t1 + 1, this.tmpB);
        if (a && b) { const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy); if (n > 0.1) { hx = dx / n; hy = dy / n; } }
        const lat = (c.foot === 'R' ? -0.09 : 0.09) * c.scale;
        const d = 0.36 * c.scale;
        // lat: links der Blickachse (gleiche Konvention wie die Kontaktpunkte: x·cos(yaw), −x·sin(yaw))
        const to: [number, number, number] = [fx + hx * d + lat * hy, fy + hy * d - lat * hx, BALL_R];
        seg = this.drib = { id: c.id, t0, t1, from: from(), to, r, kick: -1 };
      }
    }
    const sg = seg!;
    const tau = Math.max(0, Math.min(1, (T - sg.t0) / Math.max(0.01, sg.t1 - sg.t0)));
    const fr = sg.kick >= 0 ? ease(tau) * 0.35 + rollFrac(tau, sg.r) * 0.65 : rollFrac(tau, sg.r);
    out[0] = sg.from[0] + (sg.to[0] - sg.from[0]) * fr;
    out[1] = sg.from[1] + (sg.to[1] - sg.from[1]) * fr;
    // Höhe: aus Annahme (Brust/Kopf) fällt der Ball rasch zu Boden, sonst rollt er
    out[2] = Math.max(BALL_R, sg.to[2] + (sg.from[2] - sg.to[2]) * Math.max(0, 1 - tau * 2.5) ** 2);
  }

  /** wurde der Ball im letzten Bild versetzt (Neustart, Schnitt)? */
  jumped = false;
  /** Schnitt in diesem Bild (Neuaufstellung): Ball ohne Überleitung an den neuen Ort */
  cut = false;
  /**
   * Ball wird an den Ausführungsort gebracht (zugeworfen statt Sprung): flacher Bogen vom zuletzt gezeigten Ort,
   * Dauer nach Entfernung (0,35…1,1 s). Die Kamera folgt dem gezeigten Ball und damit dem Weg zur nächsten Szene.
   */
  private reloc: { from: [number, number, number]; t: number; dur: number; h: number } | null = null;
  private lastT = -1;

  update(T: number, dtSec: number): BallState {
    const st = this.state;
    const p = st.p;
    const f = this.tl.flightAt(T);
    let carrier = this.tl.carrierAt(T);
    // Pass gerade angekommen, das nächste Serverbild (alle 2 Ticks) meldet den Annehmenden noch nicht: Ball bleibt
    // am Fuß des Annehmenden statt kurz als „freier Ball“ dem Serverweg zu folgen
    if (!f && !carrier) {
      const lf = this.tl.lastFlightBefore(T, 2.5);
      const nx = lf && isPass(lf) && lf.target ? this.tl.carrierAt(T + 2) : null;
      if (nx && nx === lf!.target) carrier = nx;
    }
    const cc = carrier ? this.dir.players.get(carrier) : null;
    this.jumped = false;
    if (!f && !(cc && cc.visible) && this.aftermath(T, p)) {
      st.flight = null;
      st.mode = 'loose';
      this.lastMode = 'loose';
    } else if (f) {
      this.flightPos(f, T, p);
      st.mode = 'flight'; st.flight = f;
    } else if (cc && cc.visible) {
      st.flight = null;
      const spot = this.dir.restartBall(T);
      if (cc.holding) { this.dir.heldBall(cc, p); st.mode = 'hands'; }
      // Einwurf: Ball in beiden Händen (folgt der Wurfbewegung bis zum Abwurf)
      else if (cc.throwHold && this.dir.handsBall(cc, p)) st.mode = 'hands';
      // Abstoß: Ball liegt am Abstoßpunkt, der Torwart läuft an; zum Schuss in den Kontaktpunkt
      else if (spot) {
        p[0] = spot[0]; p[1] = spot[1]; p[2] = BALL_R;
        st.mode = 'feet';
        const k = this.dir.pendingKick(cc.id, T);
        if (k) {
          const w = ease((T - k.startTick) / Math.max(1, k.contactTick - k.startTick));
          p[0] += (k.contact[0] - p[0]) * w; p[1] += (k.contact[1] - p[1]) * w;
        }
      } else {
        this.dribble(cc, T, p);
        st.mode = 'feet';
      }
    } else {
      st.flight = null;
      this.tl.ball(T, p);
      // Im nächsten Serverbild hat ihn ein Spieler: Ball bleibt bis dahin liegen (nicht zum Spieler hin interpolieren –
      // der Spieler macht den Schritt zum Ball, siehe Director.reachTo)
      const fr = this.tl.frameAt(T);
      if (fr && !fr.s.carrier && this.tl.carrierAt(T + 2)) { p[0] = fr.s.ball[0]; p[1] = fr.s.ball[1]; p[2] = fr.s.ball[2] ?? 0; }
      // Neustart: Ball wird an den Ausführungsort gelegt (Serverbild springt) – nicht dorthin rollen (z. B. durchs Tornetz),
      // sondern übernehmen; der Bogen dafür kommt aus der Sprung-Glättung unten
      else if (fr?.s.restart) {
        const nb = this.tl.frameAt(T + 2);
        if (nb && nb !== fr && Math.hypot(nb.s.ball[0] - fr.s.ball[0], nb.s.ball[1] - fr.s.ball[1]) > 4) {
          const src = T - fr.s.tick > 0.05 ? nb : fr;
          p[0] = src.s.ball[0]; p[1] = src.s.ball[1]; p[2] = src.s.ball[2] ?? 0;
        }
      }
      p[2] = Math.max(BALL_R, p[2]);
      st.mode = 'loose';
      // freier Ball, den gleich jemand spielt (zweiter Ball, Abpraller): Ball läuft in dessen Kontaktpunkt
      const nf = this.tl.nextFlightAfter(T, 8);
      const k = nf?.by ? this.dir.pendingKick(nf.by, T) : null;
      if (k) {
        const w = ease((T - k.startTick) / Math.max(1, k.contactTick - k.startTick));
        p[0] += (k.contact[0] - p[0]) * w; p[1] += (k.contact[1] - p[1]) * w; p[2] += (Math.max(BALL_R, Math.min(k.contact[2], 0.4)) - p[2]) * w;
      }
    }
    // Übergänge glätten: Sprung zwischen Modellen klingt in ~0,25 s ab (außer bei Schnitten)
    // Sprungschwelle: was der Ball seit dem letzten Bild regulär zurücklegen kann (bis 45 m/s), plus 4 m –
    // sonst blendet ein schneller Schuss bei niedriger Bildrate oder 4×-Tempo fälschlich ab
    const dT = this.lastT < 0 ? 0 : Math.min(6, Math.abs(T - this.lastT));
    const jumpLim = 4 + 45 * dT * TICK_S;
    this.lastT = T;
    if (st.mode !== this.lastMode) {
      const jump = Math.hypot(p[0] - this.lastP[0], p[1] - this.lastP[1]);
      if (jump < jumpLim) { this.carry[0] = this.lastP[0] - p[0]; this.carry[1] = this.lastP[1] - p[1]; this.carry[2] = this.lastP[2] - p[2]; }
      else this.carry = [0, 0, 0];
      this.lastMode = st.mode;
    }
    const jump = Math.hypot(p[0] - this.lastP[0], p[1] - this.lastP[1]);
    if (this.cut) this.reloc = null;
    else if (!this.reloc && jump > jumpLim) {
      this.jumped = true; this.carry = [0, 0, 0];
      // Ball hinter der Torlinie: Bogen über die Latte, nicht durchs Netz
      const behind = this.lastP[0] < 0 || this.lastP[0] > PL;
      if (dT > 0 && jump < 90) this.reloc = { from: [this.lastP[0], this.lastP[1], this.lastP[2]], t: 0, dur: Math.max(behind ? 0.8 : 0.35, Math.min(1.1, jump / 18)), h: Math.max(behind ? 3.6 : 0, Math.min(4, 0.6 + jump * 0.08)) };
    }
    if (this.cut && jump > jumpLim) { this.jumped = true; this.carry = [0, 0, 0]; }
    const r = this.reloc;
    if (r) {
      r.t += Math.max(0, dtSec);
      if (r.t >= r.dur) this.reloc = null;
      else {
        const u = r.t / r.dur, e = ease(u);
        p[0] = r.from[0] + (p[0] - r.from[0]) * e; p[1] = r.from[1] + (p[1] - r.from[1]) * e;
        p[2] = r.from[2] + (p[2] - r.from[2]) * e + 4 * r.h * u * (1 - u);
      }
    }
    const k = Math.exp(-Math.max(0, dtSec) / 0.09);
    this.carry[0] *= k; this.carry[1] *= k; this.carry[2] *= k;
    p[0] += this.carry[0]; p[1] += this.carry[1]; p[2] = Math.max(BALL_R, p[2] + this.carry[2]);
    // Drehung: rollen (Boden) bzw. Drall (Flug)
    const mx = p[0] - this.lastP[0], my = p[1] - this.lastP[1];
    const d = Math.hypot(mx, my);
    if (d > 1e-4 && d < 5) {
      this.spinAxis.set(my, 0, -mx).normalize();
      this.mesh.rotateOnWorldAxis(this.spinAxis, d / BALL_R);
    }
    this.lastP[0] = p[0]; this.lastP[1] = p[1]; this.lastP[2] = p[2];
    const vs = this.visualScale;
    this.mesh.scale.setScalar(vs);
    this.mesh.position.set(p[0] - PL / 2, Math.max(p[2], BALL_R * vs), p[1] - PW / 2);
    // Schatten: am Boden 0,5 m breit und kräftig, in 3 m Höhe deutlich kleiner und blasser
    const hgt = Math.max(0, p[2] - BALL_R);
    const k2 = 1 / (1 + hgt * 0.45);
    this.shadow.position.set(p[0] - PL / 2, 0.025, p[1] - PW / 2);
    this.shadow.scale.setScalar(BALL_R * vs * 4.2 * (0.55 + 0.45 * k2));
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.62 * k2;
    this.shadow.visible = this.mesh.visible && p[0] > -6 && p[0] < PL + 6;
    return st;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const m = this.mesh.material as THREE.MeshStandardMaterial;
    m.map?.dispose(); m.dispose();
    this.shadow.geometry.dispose();
    const sm = this.shadow.material as THREE.MeshBasicMaterial;
    sm.map?.dispose(); sm.dispose();
  }
}

/** Ballmuster: hell weiß mit dezenten dunklen Details (kleine Felder + feine Nähte), äquirektangulär */
function ballTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 128);
  // feine Nähte (gebogene Bahnen)
  g.strokeStyle = 'rgba(40,44,52,0.55)'; g.lineWidth = 1.4;
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    for (let x = 0; x <= 256; x += 4) { const y = 64 + Math.sin((x / 256) * Math.PI * 2 + k) * 34 * Math.cos(k * 0.7); if (x) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
  }
  g.fillStyle = '#20242c';
  const spots: Array<[number, number]> = [[0.5, 0.5], [0, 0.5], [0.25, 0.2], [0.75, 0.2], [0.25, 0.8], [0.75, 0.8], [1, 0.5]];
  for (const [u, v] of spots) {
    g.beginPath();
    const cx = u * 256, cy = v * 128, r = 7.5;
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5; const x = cx + Math.cos(a) * r * (1 / Math.max(0.35, Math.cos((v - 0.5) * Math.PI))), y = cy + Math.sin(a) * r; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** weicher runder Schatten (radialer Verlauf) */
function blobTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}
