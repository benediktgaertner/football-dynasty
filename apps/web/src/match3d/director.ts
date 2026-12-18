/**
 * Bewegungsregie der 3D-Spieler. Positionen kommen vom Server (Zeitleiste); die Regie wählt daraus
 * Laufzyklen (im Gleichtakt überblendet, Abspieltempo = echte Geschwindigkeit ⇒ kein Rutschen) und
 * plant Aktionen so, dass der Kontaktzeitpunkt des Clips exakt auf den Kontakt-Tick des Servers fällt.
 * Auswahl der Aktion nach Ballhöhe, Tempo, Körperausrichtung, starkem Fuß, Druck und Situation.
 */
import * as THREE from 'three';
import type { FlightInfo, MatchEvent, Side } from '../lib/matchClient';
import type { Assets } from './assets';
import { clipsForBuild } from './animation';
import { clipInfoForBuild, rootAt, type ActionInfo, type BuildClipInfo } from './clipInfo';
import type { PlayerInstance } from './playerModel';
import { hashId } from './appearance';
import { LEAD_TICKS, TICK_S, type Frame, type Timeline, type Touch } from './timeline';
import { PL, PW } from './stadium';
import { Staging, type StageClip } from './staging';
import type { IntroPose } from './intro';
import { applyFootLock, footLockState, type FootLockState } from './footLock';

/** längste Ausholbewegung vor dem Kontakt (s) – muss in den Vorlauf passen */
const MAX_LEAD = (LEAD_TICKS - 1.5) * TICK_S;
const FADE_IN = 0.14;
const FADE_OUT = 0.32;
/** Weg zum Ball: Versatz klingt nach dem Kontakt mit dieser Zeitkonstante (s) zur Serverposition ab */
const REACH_BACK = 0.7;

export interface Scheduled {
  key: string;
  clip: string;
  info: ActionInfo;
  /** Tick, zu dem der Clip bei clipStart beginnt */
  startTick: number;
  clipStart: number;
  contactTick: number;
  /** Blickrichtung während der Aktion */
  yaw: number;
  /** vorhergesagter Kontaktpunkt (Platz x, y, Höhe) */
  contact: [number, number, number];
  kind: string;
  flightId: number | null;
  /** Ausblenden ab Clipzeit (s) statt des Clip-Ausstiegs; Gewicht 0…1 (Inszenierung) */
  exitT?: number;
  weight?: number;
}

export interface PlayerCtl {
  id: string;
  side: Side;
  keeper: boolean;
  inst: PlayerInstance;
  scale: number;
  info: BuildClipInfo;
  mixer: THREE.AnimationMixer;
  acts: Map<string, THREE.AnimationAction>;
  foot: 'R' | 'L';
  pos: [number, number];
  vel: [number, number];
  speed: number;
  yaw: number;
  phase: number;
  visible: boolean;
  scheduled: Scheduled[];
  offset: [number, number];
  holding: boolean;
  /** Einwurf: Ball in beiden Händen (bis zum Wurf) */
  throwHold: boolean;
  lastT: number;
  /** aktuell wirksame Aktion (für den Ball) */
  active: Scheduled | null;
  activeW: number;
  /** Gangart: geglättetes Tempo für die Wahl der Laufschleife (träge, gegen Flackern bei kurzen Korrekturen) */
  gait: number;
  /** leicht geglättetes Tempo für das Abspieltempo (Schritt passt zum tatsächlichen Weg) */
  rateS: number;
  /** Sprint mit Hysterese: Zustand und weich eingeblendeter Anteil 0…1 */
  sprinting: boolean;
  sprintW: number;
  /** zuletzt gezeigte Position (Platzkoordinaten, ohne Wurzelweg) */
  shown: [number, number];
  /** Aufholweg nach einem Versatz durch den Server (Neustart): Rest-Versatz klingt über dur Ticks ab */
  catchUp: { d: [number, number]; t0: number; dur: number } | null;
  /**
   * Weg zum Ball bei der Annahme/beim Abfangen eines Passes: der Ball läuft auf seiner Linie, der Spieler macht den
   * letzten Schritt dorthin (Versatz d bis zum Kontakt-Tick t1 eingeblendet, danach abklingend).
   */
  reach: Array<{ d: [number, number]; t0: number; t1: number }>;
  /** Standfuß fixieren (Bein-IK), null = Skelett ohne Beinknochen */
  feet: FootLockState | null;
}

/** Neuaufstellung: ab so vielen versetzten Spielern (> 2,5 m) wird geschnitten statt aufgeholt (Anstoß, Ecke) */
export const CUT_MOVED = 6;
/** Aufholtempo (m/s) und -dauer (s) für einzeln versetzte Spieler */
const CATCH_SPEED = 6, CATCH_MIN = 0.6, CATCH_MAX = 2;
/** weiter als in CATCH_MAX bei CATCH_SPEED erreichbar (12 m): Schnitt statt unnatürlich schnellem Hinlaufen (Spitze ≈ 1,5 × 6 m/s) */
export const CATCH_FAR = CATCH_SPEED * CATCH_MAX;

/** Laufschleifen vorwärts, aufsteigend nach Tempo; das natürliche Tempo kommt aus clips.json (Standfuß) */
const LOOPS_FWD = ['Walk', 'Jog_Forward', 'Run', 'Sprint'] as const;
/**
 * Gangart (Prüfstand: `record3d.mjs --gait`): Die Schleife folgt einem trägen Tempo (steigend 0,3 s, fallend 0,25 s),
 * damit zwei schnelle Schritte zum Ball keinen Sprint auslösen. Sprint erst ab 5,6 m/s geglättet, zurück unter
 * 4,9 m/s (Hysterese), weich über 0,35 s eingeblendet. Das Abspieltempo folgt dem tatsächlichen Tempo (0,12 s),
 * begrenzt auf 0,6…1,5 – schnelle Läufe zeigen damit längere Schritte statt Trippeln.
 */
const GAIT_UP = 0.3, GAIT_DOWN = 0.25, RATE_TAU = 0.12, SPRINT_IN = 5.6, SPRINT_OUT = 4.9, RATE_MIN = 0.6, RATE_MAX = 1.5;

function ang(a: number): number { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
const yawTo = (dx: number, dy: number) => Math.atan2(dx, dy);
/** Schiedsrichter: reine Darstellung (kein Teil des Serverbilds) */
export const REF_ID = '__referee';
/** Standort des Schiedsrichters beim Anstoß: am Mittelkreis, Seite der Gegengerade */
export const REF_KICKOFF: [number, number] = [PL / 2 + 3, PW / 2 - 11];
const REF_MAX = 7, REF_K = 1.1;
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Messsonde der Fortbewegung (nur Prüfstand): Schrittfrequenz, Sprintwechsel, Rutschen des Standfußes */
export interface GaitProbe {
  frames: number;
  /** Wechsel in den Sprint (Sprint-Gewicht steigt über 0,5) und Spielerzeit in s */
  sprintEntries: number; playerSec: number;
  /** Standfuß: Summe der Horizontalgeschwindigkeit (m/s) und Anzahl Messungen, getrennt nach Tempo (<3, 3–6, >6 m/s) */
  slip: Array<[number, number]>;
  /** Schritte je Sekunde und Schrittlänge (m) je Tempo-Klasse: [Summe Frequenz, Summe Länge, n] */
  cadence: Array<[number, number, number]>;
  /** kurze Sprints: Sprint-Phasen kürzer als 0,6 s */
  shortSprints: number;
}
const TMP_V = new THREE.Vector3();

export class Director {
  readonly players = new Map<string, PlayerCtl>();
  /** Inszenierung von Tor, Foul und Ecke (Ereignisse über setEvents) */
  readonly staging: Staging;
  private events: readonly MatchEvent[] = [];
  private readonly stageTmp: [number, number] = [0, 0];
  private readonly stageTmp2: [number, number] = [0, 0];
  private readonly stageTmp3: [number, number] = [0, 0];
  /** Prüfstand: Messsonde einschalten (null = aus, keine Kosten) */
  probe: GaitProbe | null = null;
  /** Standfuß fixieren (Bein-IK) – abschaltbar für Vergleichsmessungen */
  footLock = true;
  private probeState = new Map<string, { sprint: boolean; since: number; feet: [number, number, number, number, number, number] | null; minH: number }>();
  private byFlightStart = new Map<number, Scheduled>();
  private byFlightEnd = new Map<number, { s: Scheduled; known: number }>();
  private scheduledKeys = new Set<string>();
  private ballAt: [number, number, number] = [PL / 2, PW / 2, 0];
  private scene = -1;
  private sceneT = -1;
  /**
   * Szenenwechsel im zuletzt ausgewerteten Bild: 'big' = Neuaufstellung (Schnitt), 'small' = einzelne Spieler
   * versetzt (laufen sichtbar hin), null = kein Wechsel
   */
  cut: 'big' | 'small' | null = null;
  /** Prüfstand: größte Bewegung eines sichtbaren Spielers seit dem letzten Bild (m) – Sprünge erkennen */
  stepMax = 0;
  /** Prüfstand: Spieler mit der größten Bewegung (stepMax) */
  stepId: string | null = null;
  /**
   * Einstieg (Einlauf aus dem Tunnel, Aufstellung, Weg zur Anstoßposition): Position, Tempo und Blick kommen aus dem
   * Drehbuch (intro.ts) statt aus dem Serverbild; dt = Wanduhr-Schritt in s (das Serverbild steht still).
   */
  intro: { dt: number; pose: (id: string, out: IntroPose) => boolean } | null = null;
  private readonly introPose: IntroPose = { x: 0, y: 0, vx: 0, vy: 0, yaw: null, visible: true };
  /** Schiedsrichter: eigener Zustand (folgt dem Ball auf der Diagonale) */
  private readonly refS = { p: [REF_KICKOFF[0], REF_KICKOFF[1]] as [number, number], v: [0, 0] as [number, number], T: -1 };

  constructor(private a: Assets, private tl: Timeline) {
    this.staging = new Staging(tl, (id) => this.players.get(id)?.side ?? null, (id) => this.players.get(id)?.keeper ?? false);
  }

  /** freigegebene Spielereignisse (Tor, Foul, Karte, Ecke …) für die Inszenierung */
  setEvents(ev: readonly MatchEvent[]): void { this.events = ev; }

  /** Clip der Inszenierung einplanen (fester Beginn statt Kontakt-Tick) */
  private stageClip(sc: StageClip): void {
    const c = this.players.get(sc.id);
    if (!c || this.scheduledKeys.has(sc.key)) return;
    this.scheduledKeys.add(sc.key);
    if (sc.contact) { const s = this.schedule(c, sc.key, sc.clip, sc.startTick, sc.yaw, 'stage', null); if (s) { s.exitT = sc.exitT; s.weight = sc.weight; } return; }
    const info = c.info.actions.get(sc.clip);
    if (!info || !this.act(c, sc.clip)) return;
    const clipStart = sc.clipStart ?? 0;
    const s: Scheduled = { key: sc.key, clip: sc.clip, info, startTick: sc.startTick, clipStart, contactTick: sc.startTick, yaw: sc.yaw, contact: [c.pos[0], c.pos[1], 0], kind: 'stage', flightId: null, exitT: sc.exitT, weight: sc.weight };
    // noch nicht begonnene, sich überschneidende Aktionen desselben Spielers verwerfen
    c.scheduled = c.scheduled.filter((o) => o.startTick < sc.startTick - 1 || o.kind === 'stage');
    c.scheduled.push(s);
  }

  add(id: string, side: Side, keeper: boolean, inst: PlayerInstance, scale: number): PlayerCtl {
    const info = clipInfoForBuild(this.a, inst.build);
    const mixer = new THREE.AnimationMixer(inst.rig);
    const h = hashId(id);
    const ctl: PlayerCtl = {
      id, side, keeper, inst, scale, info, mixer, acts: new Map(), foot: h % 100 < 22 ? 'L' : 'R',
      pos: [PL / 2, PW / 2], vel: [0, 0], speed: 0, yaw: side === 'home' ? Math.PI / 2 : -Math.PI / 2, phase: (h % 997) / 997,
      visible: true, scheduled: [], offset: [0, 0], holding: false, throwHold: false, lastT: -1, active: null, activeW: 0,
      gait: 0, rateS: 0, sprinting: false, sprintW: 0, shown: [PL / 2, PW / 2], catchUp: null, reach: [], feet: footLockState(inst.bones),
    };
    this.players.set(id, ctl);
    return ctl;
  }

  remove(id: string): void {
    const c = this.players.get(id);
    if (!c) return;
    c.mixer.stopAllAction();
    c.mixer.uncacheRoot(c.inst.rig);
    this.players.delete(id);
  }

  private act(c: PlayerCtl, name: string): THREE.AnimationAction | null {
    let a = c.acts.get(name);
    if (a) return a;
    const clip = clipsForBuild(this.a, c.inst.build).clips.get(name);
    if (!clip) return null;
    a = c.mixer.clipAction(clip);
    a.setLoop(THREE.LoopRepeat, Infinity);
    a.timeScale = 0;
    a.play();
    a.setEffectiveWeight(0);
    c.acts.set(name, a);
    return a;
  }

  /** Kontaktpunkt eines geplanten Abspiels (Ballstart) bzw. einer Annahme/Parade (Ballziel) */
  kickPoint(flightId: number): [number, number, number] | null { return this.byFlightStart.get(flightId)?.contact ?? null; }
  catchPoint(flightId: number): { p: [number, number, number]; known: number } | null {
    const e = this.byFlightEnd.get(flightId);
    return e ? { p: e.s.contact, known: e.known } : null;
  }
  /** geplante Abspielaktion eines Spielers, die bald (oder gerade) den Ball trifft */
  pendingKick(id: string, T: number): Scheduled | null {
    const c = this.players.get(id);
    if (!c) return null;
    for (const s of c.scheduled) if (s.flightId !== null && this.byFlightStart.get(s.flightId) === s && s.startTick <= T && T <= s.contactTick + 0.01) return s;
    return null;
  }

  // ───────────────────────── Planung ─────────────────────────

  private predictPos(id: string, tick: number): [number, number] | null {
    const p = this.tl.playerPos(id, tick, [0, 0]);
    // inszenierte Bahn (z. B. Eckenschütze an der Fahne) statt Serverposition
    if (this.staging.pos(id, tick, p, this.stageTmp3)) return [this.stageTmp3[0], this.stageTmp3[1]];
    return p;
  }

  private schedule(c: PlayerCtl, key: string, clip: string, contactTick: number, yaw: number, kind: string, flightId: number | null): Scheduled | null {
    const info = c.info.actions.get(clip);
    if (!info || !this.act(c, clip)) return null;
    const lead = Math.min(info.contactT, MAX_LEAD);
    const clipStart = info.contactT - lead;
    const startTick = contactTick - lead / TICK_S;
    const p = this.predictPos(c.id, contactTick) ?? c.pos;
    // Kontaktpunkt: Modellraum (links = +X, vorn = +Z) gedreht um die Blickrichtung
    const sx = info.contact.x * c.scale, sz = info.contact.z * c.scale;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const contact: [number, number, number] = [p[0] + sx * cs + sz * sn, p[1] - sx * sn + sz * cs, info.contact.y * c.scale];
    const s: Scheduled = { key, clip, info, startTick, clipStart, contactTick, yaw, contact, kind, flightId };
    // Überschneidung: frühere, noch nicht begonnene Aktion desselben Spielers verwerfen
    c.scheduled = c.scheduled.filter((o) => o.contactTick < startTick - 1 || o.startTick < startTick - 6);
    c.scheduled.push(s);
    return s;
  }

  private mirror(name: string, foot: 'R' | 'L', native: 'R' | 'L'): string {
    return foot === native ? name : `${name}_M`;
  }

  /** Abspielaktion (Pass, Schuss, Flanke, Kopfball, Abwurf) zum Flugbeginn */
  private planKick(c: PlayerCtl, f: FlightInfo, kind: string): void {
    const key = `k${f.id}`;
    if (this.scheduledKeys.has(key)) return;
    this.scheduledKeys.add(key);
    const p = this.predictPos(c.id, f.t0) ?? c.pos;
    const yaw = yawTo(f.to[0] - p[0], f.to[1] - p[1]);
    const v = this.tl.playerVel(c.id, f.t0, [0, 0]);
    const speed = Math.hypot(v[0], v[1]);
    const h = hashId(key);
    const weak = h % 100 < 14;
    const foot: 'R' | 'L' = weak ? (c.foot === 'R' ? 'L' : 'R') : c.foot;
    const dist = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]);
    // Ball kam gerade hoch an (Flanke/hoher Ball) ⇒ Volley bzw. Kopfball
    const prev = this.tl.lastFlightBefore(f.t0 + 0.5, 3);
    const arrivingHigh = prev && prev.t1 >= f.t0 - 1 && (prev.kind === 'cross' || prev.kind === 'lofted' || prev.kind === 'set_piece') && prev.h > 1.2;
    let clip: string;
    // Abstoß: Ball liegt, Torwart spielt mit dem Fuß (kein Dropkick aus der Hand)
    const rs = this.tl.frameAt(f.t0 - 1)?.s.restart;
    const goalKick = rs?.kind === 'goal_kick' && rs.taker === c.id;
    if (kind === 'header' || f.part === 'head') clip = h % 3 === 0 ? 'Soccer_Header' : this.mirror('Header', h % 2 ? 'R' : 'L', 'R');
    // Einwurf (Feldspieler): beidhändig über den Kopf; Torwart: Abwurf
    else if (kind === 'throw' || f.part === 'hand') clip = !c.keeper ? 'Throw_In' : dist > 25 ? 'Goalie_Throw' : 'Goalkeeper_Pass';
    else if (goalKick) clip = dist > 30 ? this.mirror('Strike_Foward_Jog', foot, 'R') : this.mirror('Soccer_Pass', foot, 'R');
    else if (c.keeper && f.kind === 'lofted' && dist > 30) clip = this.mirror('Goalkeeper_Drop_Kick', foot, 'R');
    else if (kind === 'shot') {
      if (arrivingHigh) clip = h % 7 === 0 ? 'Scissor_Kick' : this.mirror('Volley', foot, 'R');
      else if (speed > 2.6) clip = this.mirror('Strike_Foward_Jog', foot, 'R');
      else clip = h % 3 === 0 ? this.mirror('Kick_Soccerball', foot, 'L') : this.mirror('Soccer_Penalty_Kick', foot, 'R');
    } else if (kind === 'cross' || f.kind === 'lofted' || f.kind === 'set_piece' && f.h > 2) {
      clip = speed > 3 ? this.mirror('Strike_Foward_Jog', foot, 'R') : this.mirror('Soccer_Penalty_Kick', foot, 'R');
    } else if (arrivingHigh) {
      clip = this.mirror('Volley', foot, 'R');
    } else {
      // flacher Pass: Innenseite; direkt/kurz ⇒ schnelle Bewegung, im Lauf ⇒ Lauf-Schuss-Clip mit Innenseite
      const quick = this.tl.lastFlightBefore(f.t0 + 0.5, 2)?.target === c.id;
      clip = quick || dist < 12 ? this.mirror('Kick_Soccerball', foot, 'L') : speed > 3.4 && dist > 25 ? this.mirror('Strike_Foward_Jog', foot, 'R') : this.mirror('Soccer_Pass', foot, 'R');
    }
    const s = this.schedule(c, key, clip, f.t0, yaw, kind, f.id);
    if (s) this.byFlightStart.set(f.id, s);
  }

  /** Annahme/Abwehr am Flugende bzw. beim Kontakt-Tick */
  private planReceive(c: PlayerCtl, t: Touch, f: FlightInfo | null): void {
    const key = `r${t.tick}|${t.id}|${t.kind}`;
    if (this.scheduledKeys.has(key)) return;
    this.scheduledKeys.add(key);
    const p = this.predictPos(c.id, t.tick) ?? c.pos;
    const v = this.tl.playerVel(c.id, t.tick, [0, 0]);
    const speed = Math.hypot(v[0], v[1]);
    const h = hashId(key);
    const from = f ? f.from : null;
    const faceBall = from ? yawTo(from[0] - p[0], from[1] - p[1]) : c.yaw;
    const end = f ? f.to : null;
    let clip: string | null = null;
    let yaw = faceBall;
    let openRecv = false;
    const high = f ? f.h > 1.4 && (f.kind === 'cross' || f.kind === 'lofted' || f.kind === 'set_piece') : false;
    switch (t.kind) {
      case 'save': case 'parry': case 'catch': {
        if (!c.keeper) { clip = this.mirror('Header', h % 2 ? 'R' : 'L', 'R'); break; }
        if (t.kind === 'catch' && high) { clip = 'Goalkeeper_Catch'; break; }
        const lat = end ? lateral(p, faceBall, end) : 0;
        const zEnd = f?.kind === 'shot' ? Math.min(2.2, f.h) : 0.5;
        if (Math.abs(lat) > 1.0) clip = lat > 0 ? 'Goalkeeper_Diving_Save_M' : 'Goalkeeper_Diving_Save';
        else clip = zEnd > 1.3 ? 'Goalkeeper_Catch' : 'Goalkeeper_Scoop';
        break;
      }
      case 'block': clip = 'Center_Block'; break;
      // Grätschblock im letzten Moment: wirft sich dem Schuss entgegen (Blick zum Schützen)
      case 'slide_block': clip = this.mirror('Soccer_Tackle', c.foot, 'R'); break;
      // Ballgewinn im Stand (Fuß dazwischen, Körper zwischen Gegner und Ball); Grätsche nur, wenn der Server sie meldet
      // (freier Ball nach zu weiter Mitnahme)
      case 'tackle': case 'slide': {
        const victim = this.tl.frameAt(t.tick - 1)?.s.carrier;
        const vp = victim ? this.predictPos(victim, t.tick) : null;
        if (vp) yaw = yawTo(vp[0] - p[0], vp[1] - p[1]);
        clip = t.kind === 'slide' ? this.mirror('Soccer_Tackle', c.foot, 'R') : this.mirror('Soccer_Tackle_1', c.foot === 'R' ? 'L' : 'R', 'L');
        break;
      }
      case 'intercept':
        clip = high ? this.mirror('Header', h % 2 ? 'R' : 'L', 'R') : this.mirror('Soccer_Tackle_1', c.foot === 'R' ? 'L' : 'R', 'L');
        break;
      case 'clear':
        clip = high ? (h % 2 ? 'Soccer_Header' : 'Header') : this.mirror('Kick_Soccerball', c.foot, 'L');
        break;
      case 'control': {
        if (high && !c.keeper) clip = h % 2 ? 'Receive' : 'Receive_M';
        else if (c.keeper && f && (f.kind === 'shot' || high)) clip = 'Goalkeeper_Catch';
        else if (speed > 3.6) clip = null; // Mitnahme im Lauf: kein eigener Clip, Ball springt in den Laufweg
        else if (f) {
          clip = this.mirror('Receive_Soccerball', c.foot, 'R');
          // Körperausrichtung: mit Raum vor sich öffnet der Empfänger vor dem Kontakt die Hüfte zur Richtung, in die er den Ball
          // mitnimmt (offene Stellung, erster Kontakt in den Lauf); mit Gegner im Rücken oder einem Ball in den Rücken bleibt er
          // zum Ball gedreht, bremst ab und schirmt bzw. legt ab
          const open = this.openYaw(c, t.tick, p, v, faceBall);
          if (open !== null) { yaw = open; openRecv = true; }
        }
        break;
      }
      default: clip = null;
    }
    // Pass (Ballweg vom Server, endet am Treffpunkt) bzw. liegender Ball: Spieler kommt mit dem Fuß dorthin, nicht der Ball zum Spieler
    let ballPt: [number, number] | null = null;
    if (!c.keeper && (t.kind === 'control' || t.kind === 'intercept')) {
      if (f && (f.kind === 'ground' || f.kind === 'through' || f.kind === 'lofted')) ballPt = [f.to[0], f.to[1]];
      else if (!f && t.kind === 'control') { const b = this.tl.ball(t.tick - 1, [0, 0, 0]); ballPt = [b[0], b[1]]; }
    }
    if (!clip) {
      // Mitnahme im Lauf: Fuß etwa 0,45 m vor dem Körper in Laufrichtung
      if (ballPt) {
        const fwd: [number, number] = speed > 0.5 ? [v[0] / speed, v[1] / speed] : [Math.sin(c.yaw), Math.cos(c.yaw)];
        this.reachTo(c, ballPt, t.tick, [p[0] + fwd[0] * 0.45, p[1] + fwd[1] * 0.45]);
      }
      return;
    }
    const s = this.schedule(c, key, clip, t.tick, yaw, t.kind, f?.id ?? null);
    // Offene Annahme: nach dem ersten Kontakt gleich in den Lauf übergehen (Fortbewegung in Blickrichtung übernimmt)
    if (s && openRecv) s.exitT = s.info.contactT + 0.3;
    if (s && ballPt && this.reachTo(c, ballPt, t.tick, [s.contact[0], s.contact[1]])) { s.contact[0] = ballPt[0]; s.contact[1] = ballPt[1]; }
    if (s && f) this.byFlightEnd.set(f.id, { s, known: this.lastPlanT });
  }

  /**
   * Blickrichtung bei offener Ballannahme oder null (geschlossen: zum Ball gedreht). Offen, wenn der Empfänger danach in eine
   * andere Richtung weiterläuft (Serverweg nach dem Kontakt), kein Gegner dicht hinter ihm steht und der Ball nicht in seinen
   * Rücken kommt. Die Hüfte dreht dann etwa zwei Drittel von der Ballrichtung zur neuen Laufrichtung (höchstens 80°).
   */
  private openYaw(c: PlayerCtl, tick: number, p: [number, number], v: [number, number], faceBall: number): number | null {
    const q = this.tl.playerPos(c.id, tick + 6, [0, 0]);
    let dx = 0, dy = 0;
    if (q) { dx = q[0] - p[0]; dy = q[1] - p[1]; }
    if (Math.hypot(dx, dy) < 0.8) { dx = v[0]; dy = v[1]; }
    if (Math.hypot(dx, dy) < 0.5) return null;
    const runYaw = yawTo(dx, dy);
    const turn = ang(runYaw - faceBall);
    // Ball in den Rücken (Laufrichtung fast entgegen der Ballrichtung): abbremsen statt aufdrehen
    if (Math.abs(turn) < 0.35 || Math.abs(turn) > 2.6) return null;
    // Gegner dicht hinter dem Empfänger (von der Ballseite abgewandt): abschirmen
    for (const o of this.players.values()) {
      if (o.side === c.side || o.id === REF_ID || !o.visible) continue;
      const op = this.tl.playerPos(o.id, tick, [0, 0]);
      if (!op) continue;
      const ox = op[0] - p[0], oy = op[1] - p[1], d = Math.hypot(ox, oy);
      if (d < 2.5 && (ox * Math.sin(faceBall) + oy * Math.cos(faceBall)) / Math.max(d, 0.01) < 0.2) return null;
    }
    return ang(faceBall + Math.sign(turn) * Math.min(1.4, Math.abs(turn) * 0.65));
  }

  /** Letzter Schritt zum Ball: Fußpunkt `foot` → Ball `to` (bis 2,5 m; Einblendung ≈ 3,5 m/s) */
  private reachTo(c: PlayerCtl, to: [number, number], tick: number, foot: [number, number]): boolean {
    const d: [number, number] = [to[0] - foot[0], to[1] - foot[1]];
    const len = Math.hypot(d[0], d[1]);
    if (len < 0.1 || len > 2.5) return false;
    c.reach = c.reach.filter((r) => r.t1 !== tick);
    c.reach.push({ d, t0: tick - Math.max(3, len / 0.35), t1: tick });
    return true;
  }

  private lastPlanT = 0;

  /** Neue Kontakte im Vorlauffenster einplanen */
  plan(T: number): void {
    this.lastPlanT = T;
    const horizon = T + LEAD_TICKS + 2;
    // Eckstoß zuerst: das Abspiel des Schützen braucht dessen inszenierte Position
    this.staging.cornerKicks(T);
    for (const t of this.tl.touchesIn(T - 2, horizon)) {
      const c = this.players.get(t.id);
      if (!c) continue;
      if (t.kind === 'pass' || t.kind === 'shot' || t.kind === 'header' || t.kind === 'cross' || t.kind === 'throw') {
        const f = [...this.tl.flights.values()].find((x) => x.t0 === t.tick && x.by === t.id);
        if (f) this.planKick(c, f, t.kind);
      } else {
        const f = [...this.tl.flights.values()].filter((x) => x.t1 <= t.tick && x.t1 >= t.tick - 3).sort((a, b) => b.t1 - a.t1)[0] ?? null;
        this.planReceive(c, t, f && (f.target === t.id || t.kind !== 'control') ? f : null);
      }
    }
    this.staging.ingest(this.events, T, horizon, [...this.players.keys()], (sc) => this.stageClip(sc));
    // Torwart bei Toren: Hechtsprung in die Ecke, der Ball geht vorbei (kein Kontakt)
    for (const f of this.tl.flights.values()) {
      if (f.kind !== 'shot' || f.result !== 'goal' || !f.target || f.t1 < T - 2 || f.t1 > horizon) continue;
      const gk = this.players.get(f.target);
      const key = `g${f.id}`;
      if (!gk || this.scheduledKeys.has(key)) continue;
      this.scheduledKeys.add(key);
      const p = this.predictPos(gk.id, f.t1) ?? gk.pos;
      const yaw = yawTo(f.from[0] - p[0], f.from[1] - p[1]);
      const lat = lateral(p, yaw, f.to);
      this.schedule(gk, key, lat > 0 ? 'Goalkeeper_Diving_Save_M' : 'Goalkeeper_Diving_Save', f.t1 - 1, yaw, 'beaten', null);
    }
    if (this.scheduledKeys.size > 600) this.scheduledKeys = new Set([...this.scheduledKeys].slice(-300));
    for (const [id, s] of this.byFlightStart) if (s.contactTick < T - 60) this.byFlightStart.delete(id);
    for (const [id, s] of this.byFlightEnd) if (s.s.contactTick < T - 60) this.byFlightEnd.delete(id);
  }

  // ───────────────────────── Auswertung je Bild ─────────────────────────

  setBall(b: [number, number, number]): void { this.ballAt = b; }

  /**
   * Schiedsrichter im Spiel: läuft die Diagonale (links hinten ↔ rechts vorn aus Sicht der Fernsehkamera) mit, hält
   * 10–20 m Abstand zum Ball, beim Anstoß am Mittelkreis. Gedämpfte Feder, höchstens 7 m/s; bei einer Neuaufstellung
   * (harter Schnitt) steht er sofort am Ziel. Vor dem Anpfiff (Platzhalterbild) unsichtbar.
   */
  private refPos(T: number, fr: Frame | null, out: [number, number]): [number, number] | null {
    if (!fr || this.tl.isPlaceholder(fr)) { this.refS.T = -1; return null; }
    const r = this.refS, b = this.ballAt;
    let tx: number, ty: number;
    if (fr?.s.restart?.kind === 'kickoff') { tx = REF_KICKOFF[0]; ty = REF_KICKOFF[1]; }
    else {
      tx = Math.max(18, Math.min(PL - 18, PL / 2 + (b[0] - PL / 2) * 0.8));
      ty = (58 - ((tx - 16) / 73) * 48) * 0.7 + Math.max(0, Math.min(PW, b[1])) * 0.3;
      let dx = tx - b[0], dy = ty - b[1], d = Math.hypot(dx, dy);
      if (d < 10) { if (d < 0.1) { dx = 0; dy = -1; d = 1; } tx = b[0] + (dx / d) * 10; ty = b[1] + (dy / d) * 10; }
      tx = Math.max(3, Math.min(PL - 3, tx)); ty = Math.max(2, Math.min(PW - 2, ty));
    }
    const dT = r.T < 0 ? -1 : T - r.T;
    if (dT < 0 || dT > 30 || this.cut === 'big') { r.p[0] = tx; r.p[1] = ty; r.v[0] = 0; r.v[1] = 0; }
    else {
      // in kleinen Schritten integrieren (stabil auch bei 4× und niedriger Bildrate)
      let rest = dT * TICK_S;
      const damp = 2 * Math.sqrt(REF_K);
      while (rest > 1e-4) {
        const h = Math.min(0.05, rest); rest -= h;
        r.v[0] += (REF_K * (tx - r.p[0]) - damp * r.v[0]) * h; r.v[1] += (REF_K * (ty - r.p[1]) - damp * r.v[1]) * h;
        const sp = Math.hypot(r.v[0], r.v[1]);
        if (sp > REF_MAX) { r.v[0] *= REF_MAX / sp; r.v[1] *= REF_MAX / sp; }
        r.p[0] += r.v[0] * h; r.p[1] += r.v[1] * h;
      }
    }
    r.T = T;
    out[0] = r.p[0]; out[1] = r.p[1];
    return out;
  }

  /**
   * Szenenwechsel (Server versetzt Spieler beim Neustart): Neuaufstellungen werden geschnitten, einzelne versetzte
   * Spieler laufen dagegen sichtbar an ihren neuen Platz (kein Abblenden mitten im Spiel).
   */
  private sceneChange(T: number, scene: number): void {
    const forward = this.sceneT >= 0 && T > this.sceneT && T - this.sceneT < 30;
    const moved: Array<[PlayerCtl, number, number]> = [];
    const tmp: [number, number] = [0, 0], st: [number, number] = [0, 0];
    for (const c of this.players.values()) {
      if (c.lastT < 0) continue;
      const p = this.tl.playerPos(c.id, T, tmp);
      if (!p) continue;
      // Inszenierung läuft über den Wechsel weiter (Eckenschütze): kein Versatz; endet sie hier (Jubel), zählt der Sprung
      if (this.staging.pos(c.id, T, p, st)) continue;
      const dx = c.shown[0] - p[0], dy = c.shown[1] - p[1];
      if (Math.hypot(dx, dy) > 0.6) moved.push([c, dx, dy]);
    }
    // Neuaufstellung oder ein Spieler, der zu weit weg steht, um in natürlichem Tempo hinzulaufen ⇒ Schnitt
    const big = moved.filter(([, dx, dy]) => Math.hypot(dx, dy) > 2.5).length >= CUT_MOVED
      || moved.some(([, dx, dy]) => Math.hypot(dx, dy) > CATCH_FAR);
    this.cut = !forward || big ? (moved.length ? 'big' : null) : moved.length ? 'small' : null;
    for (const c of this.players.values()) c.catchUp = null;
    if (this.cut === 'small') {
      for (const [c, dx, dy] of moved) {
        const d = Math.hypot(dx, dy);
        const dur = Math.max(CATCH_MIN, Math.min(CATCH_MAX, d / CATCH_SPEED)) / TICK_S;
        c.catchUp = { d: [dx, dy], t0: T, dur };
      }
    }
    this.scene = scene;
  }

  update(T: number): void {
    const fr = this.tl.frameAt(T);
    const carrier = fr?.s.carrier ?? null;
    const carrierCtl = carrier ? this.players.get(carrier) : null;
    this.cut = null;
    this.stepMax = 0;
    this.stepId = null;
    const scene = fr?.scene ?? 0;
    if (scene !== this.scene) this.sceneChange(T, scene);
    this.sceneT = T;
    // Ecke wird „scharf“ (Ball liegt an der Fahne; bei einer Neuaufstellung sofort): harter Schnitt auf die
    // Eckfahnen-Kamera – die Inszenierung startet vor den Positionen, der Schütze steht schon im Schnittbild an der Fahne
    if (this.staging.cornerLive(T, this.ballAt, this.cut === 'big')) this.cut = 'big';
    for (const c of this.players.values()) {
      const ip = this.intro && this.intro.pose(c.id, this.introPose) ? this.introPose : null;
      const isRef = c.id === REF_ID;
      const p = ip ? c.pos : isRef ? this.refPos(T, fr, c.pos) : this.tl.playerPos(c.id, T, c.pos);
      if (ip) { c.pos[0] = ip.x; c.pos[1] = ip.y; }
      c.visible = ip ? ip.visible : !!p;
      // Nicht (mehr) auf dem Platz (Platzverweis, ausgewechselt): Modell samt Schatten sofort ausblenden, geplante Aktionen
      // verwerfen – sonst bliebe die letzte Pose eingefroren stehen
      if (!p) { c.inst.root.visible = false; c.scheduled.length = 0; c.active = null; c.activeW = 0; continue; }
      if (ip) {
        c.vel[0] = ip.vx; c.vel[1] = ip.vy; c.catchUp = null; c.reach.length = 0; c.scheduled.length = 0;
        if (isRef) { this.refS.p[0] = ip.x; this.refS.p[1] = ip.y; this.refS.v[0] = ip.vx; this.refS.v[1] = ip.vy; this.refS.T = T; }
      } else if (isRef) { c.vel[0] = this.refS.v[0]; c.vel[1] = this.refS.v[1]; }
      else this.tl.playerVel(c.id, T, c.vel);
      // Aufholweg: Rest-Versatz abklingen lassen, Tempo daraus (Laufanimation statt Sprung)
      const cu = ip ? null : c.catchUp;
      if (cu) {
        const u = (T - cu.t0) / cu.dur;
        if (u >= 1 || u < 0) c.catchUp = null;
        else {
          const k = 1 - smooth(u), dk = 6 * u * (1 - u) / (cu.dur * TICK_S);
          p[0] += cu.d[0] * k; p[1] += cu.d[1] * k;
          c.vel[0] -= cu.d[0] * dk; c.vel[1] -= cu.d[1] * dk;
        }
      }
      // Weg zum Ball (Annahme/Abfangen eines Passes)
      if (!ip && c.reach.length) {
        c.reach = c.reach.filter((r) => T < r.t1 + REACH_BACK * 5 / TICK_S && T > r.t0 - 200);
        for (const rc of c.reach) {
          if (T < rc.t0) continue;
          let w: number, dw: number;
          if (T <= rc.t1) { const u = (T - rc.t0) / (rc.t1 - rc.t0); w = smooth(u); dw = 6 * u * (1 - u) / ((rc.t1 - rc.t0) * TICK_S); }
          else { w = Math.exp(-(T - rc.t1) * TICK_S / REACH_BACK); dw = -w / REACH_BACK; }
          p[0] += rc.d[0] * w; p[1] += rc.d[1] * w; c.vel[0] += rc.d[0] * dw; c.vel[1] += rc.d[1] * dw;
        }
      }
      // Inszenierung (Jubel, Foulopfer): eigene Bahn, Tempo aus der Bahn
      if (!ip && this.staging.pos(c.id, T, p, this.stageTmp)) {
        const a0 = this.tl.playerPos(c.id, T - 1, [0, 0]), b0 = this.tl.playerPos(c.id, T + 1, [0, 0]);
        const okA = this.staging.pos(c.id, T - 1, a0, this.stageTmp2);
        const ax = okA ? this.stageTmp2[0] : this.stageTmp[0], ay = okA ? this.stageTmp2[1] : this.stageTmp[1];
        const okB = this.staging.pos(c.id, T + 1, b0, this.stageTmp2);
        const bx = okB ? this.stageTmp2[0] : this.stageTmp[0], by = okB ? this.stageTmp2[1] : this.stageTmp[1];
        c.vel[0] = (bx - ax) / ((okA ? 1 : 0) + (okB ? 1 : 0) || 1) / TICK_S; c.vel[1] = (by - ay) / ((okA ? 1 : 0) + (okB ? 1 : 0) || 1) / TICK_S;
        p[0] = this.stageTmp[0]; p[1] = this.stageTmp[1];
      }
      // Abstoß: Torwart steht hinter dem hingelegten Ball und läuft an (Kontakt im Abstoß-Tick)
      if (!ip && this.goalKickPos(c.id, T, p)) {
        const a = this.tl.playerPos(c.id, T - 1, [0, 0]), b = this.tl.playerPos(c.id, T + 1, [0, 0]);
        if (a && b) {
          this.goalKickPos(c.id, T - 1, a); this.goalKickPos(c.id, T + 1, b);
          c.vel[0] = (b[0] - a[0]) / (2 * TICK_S); c.vel[1] = (b[1] - a[1]) / (2 * TICK_S);
        }
      }
      const dtT = ip ? Math.min(2, this.intro!.dt / TICK_S) : c.lastT < 0 ? 0 : Math.max(-2, Math.min(4, T - c.lastT));
      c.lastT = T;
      const dt = dtT * TICK_S;
      c.speed = Math.hypot(c.vel[0], c.vel[1]);

      // aktive Aktion
      c.scheduled = c.scheduled.filter((s) => T < s.startTick + ((s.exitT ?? s.info.exitT) - s.clipStart + FADE_OUT) / TICK_S);
      let act: Scheduled | null = null; let aw = 0; let at = 0;
      for (const s of c.scheduled) {
        if (T < s.startTick) continue;
        const tl = s.clipStart + (T - s.startTick) * TICK_S;
        const fi = smooth((T - s.startTick) * TICK_S / FADE_IN);
        const ex = s.exitT ?? s.info.exitT;
        const fo = tl > ex ? 1 - smooth((tl - ex) / FADE_OUT) : 1;
        const w = Math.min(fi, fo) * (s.weight ?? 1);
        if (w > aw) { act = s; aw = w; at = Math.min(s.info.duration - 0.001, tl); }
      }
      c.active = act; c.activeW = aw;

      // Halten (Torwart mit Ball in den Händen)
      const last = carrier === c.id ? this.tl.lastTouchOf(c.id, T) : null;
      c.holding = carrier === c.id && c.keeper && !!last && (last.kind === 'save' || last.kind === 'catch' || (last.kind === 'control' && this.cameFromShotOrCross(last.tick)));
      const rsT = fr?.s.restart;
      c.throwHold = carrier === c.id && rsT?.kind === 'throw_in' && rsT.taker === c.id;

      // Blickrichtung
      let want = c.yaw;
      const bx = this.ballAt[0] - p[0], by = this.ballAt[1] - p[1];
      const ballYaw = Math.hypot(bx, by) > 0.3 ? yawTo(bx, by) : c.yaw;
      const velYaw = yawTo(c.vel[0], c.vel[1]);
      const jockey = !c.keeper && !isRef && carrierCtl && carrierCtl.side !== c.side && carrier !== c.id
        && Math.hypot(carrierCtl.pos[0] - p[0], carrierCtl.pos[1] - p[1]) < 7 && c.speed < 4.2;
      if (act && aw > 0.05) want = act.yaw;
      else if (ip) want = ip.yaw ?? (c.speed > 0.3 ? velYaw : c.yaw);
      else if (c.keeper) want = c.speed > 3.2 ? velYaw : ballYaw;
      else if (jockey) want = yawTo(carrierCtl!.pos[0] - p[0], carrierCtl!.pos[1] - p[1]);
      else if (c.speed > 1.4) want = velYaw;
      else if (carrier === c.id) want = c.speed > 0.4 ? velYaw : c.yaw;
      else want = ballYaw;
      const maxTurn = (act ? 10 : c.speed > 5 ? 4.5 : 8) * Math.max(dt, 0);
      c.yaw = ang(c.yaw + Math.max(-maxTurn, Math.min(maxTurn, ang(want - c.yaw))));

      // Fortbewegung relativ zur Blickrichtung
      const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
      const fwd = c.vel[0] * sn + c.vel[1] * cs;      // entlang Blickrichtung
      const left = c.vel[0] * cs - c.vel[1] * sn;     // positiv = nach links (Modell +X)
      const s = c.speed;
      // Gangart glätten (nur vorwärts in der Zeit; nach Sprüngen/Schnitten direkt übernehmen)
      if (dtT > 0 && dtT < 4) {
        c.gait += (s - c.gait) * (1 - Math.exp(-dt / (s > c.gait ? GAIT_UP : GAIT_DOWN)));
        c.rateS += (s - c.rateS) * (1 - Math.exp(-dt / RATE_TAU));
        if (!c.sprinting && c.gait > SPRINT_IN) c.sprinting = true;
        else if (c.sprinting && c.gait < SPRINT_OUT) c.sprinting = false;
        c.sprintW = Math.max(0, Math.min(1, c.sprintW + (c.sprinting ? dt / 0.35 : -dt / 0.3)));
      } else if (dtT !== 0) { c.gait = s; c.rateS = s; c.sprinting = s > SPRINT_IN; c.sprintW = c.sprinting ? 1 : 0; }
      const nat = (n: string) => (c.info.loops.get(n)?.speed ?? 0) * c.scale;
      const vRun = nat('Run');
      // Tempo für die Schleifenwahl: bis Run das geglättete Tempo, darüber nur mit (weichem) Sprint-Anteil
      const sb = c.gait <= vRun ? c.gait : vRun + (c.gait - vRun) * c.sprintW;
      const wF = s < 0.05 ? 1 : Math.max(0, fwd / s) ** 2;
      const wB = s < 0.05 ? 0 : Math.max(0, -fwd / s) ** 2;
      const wL = s < 0.05 ? 0 : Math.max(0, left / s) ** 2;
      const wR = s < 0.05 ? 0 : Math.max(0, -left / s) ** 2;
      const moving = smooth((c.rateS - 0.15) / 0.7);
      const weights = new Map<string, number>();
      const add = (n: string, w: number) => { if (w > 0.001) weights.set(n, (weights.get(n) ?? 0) + w); };
      // vorwärts: Geschwindigkeitsstufen (Ballführender im Trab: Dribbling statt Jog)
      const dribbling = carrier === c.id && sb > 1.2 && sb < 3.8;
      const fwdSet: Array<[string, number]> = LOOPS_FWD.map((n) => (n === 'Jog_Forward' && dribbling ? ['Dribble', nat('Dribble')] : [n, nat(n)]));
      let natural = 0;
      {
        const sp = Math.max(fwdSet[0]![1], Math.min(fwdSet[fwdSet.length - 1]![1], sb));
        for (let i = 0; i < fwdSet.length; i++) {
          const [n, v] = fwdSet[i]!;
          const lo = i > 0 ? fwdSet[i - 1]![1] : -Infinity, hi = i < fwdSet.length - 1 ? fwdSet[i + 1]![1] : Infinity;
          let w = 0;
          if (sp === v) w = 1;
          else if (sp < v && sp > lo) w = (sp - lo) / (v - lo);
          else if (sp > v && sp < hi) w = (hi - sp) / (hi - v);
          if (w > 0) { add(n, w * wF * moving); natural += w * wF * v; }
        }
      }
      const fast = sb > 3.2;
      const side = c.keeper ? 'Goalkeeper_Sidestep' : fast ? 'Jog_Strafe_Left' : 'Jockey';
      add(side, wL * moving); natural += wL * nat(side);
      const sideR = c.keeper ? 'Goalkeeper_Sidestep_M' : fast ? 'Jog_Strafe_Right' : 'Jockey_M';
      add(sideR, wR * moving); natural += wR * nat(sideR);
      add('Jog_Backward', wB * moving); natural += wB * nat('Jog_Backward');
      natural *= moving; // gleiche Gewichte wie die Schleifen (ohne Stand)
      // Stand: Torwart in Bereitschaft, Ballführender unter Druck schirmt ab
      const near = carrier === c.id ? this.nearestOpp(c) : 99;
      const idle = ip ? 'Idle' : c.keeper && Math.abs(this.ballAt[0] - (c.side === 'home' ? 0 : PL)) < 45 ? 'GK_Ready' : carrier === c.id && near < 2.5 ? 'Shield' : 'Idle';
      add(idle, 1 - moving);
      // Zyklus: gemeinsame Phase; Abspieltempo = tatsächliches Tempo / natürliches Tempo der gemischten Schleifen
      let cyc = 0, wsum = 0;
      // (Dribble enthält zwei Schrittzyklen und läuft mit halber Phase)
      for (const [n, w] of weights) { const li = c.info.loops.get(n); if (li && li.speed > 0.05) { cyc += (n === 'Dribble' ? li.duration / 2 : li.duration) * w; wsum += w; } }
      if (wsum > 0.01) {
        cyc /= wsum;
        const rate = natural > 0.1 ? Math.max(RATE_MIN, Math.min(RATE_MAX, c.rateS / (natural / wsum))) : 1;
        c.phase = (c.phase + (dt * rate) / cyc + 10) % 1;
        if (this.probe) this.lastCycle.set(c.id, { rate, cyc });
      }
      const locoW = 1 - aw;
      for (const [n, a] of c.acts) {
        const li = c.info.loops.get(n);
        if (!li) continue;
        const w = (weights.get(n) ?? 0) * locoW;
        a.setEffectiveWeight(w);
        if (w > 0) {
          const ph = li.speed > 0.05 ? (n === 'Dribble' ? c.phase * 0.5 : c.phase) + li.phase0 : (T * TICK_S) / li.duration + (hashId(c.id) % 100) / 100;
          a.time = (((ph % 1) + 1) % 1) * li.duration;
        }
      }
      for (const n of weights.keys()) if (!c.acts.has(n)) { const a = this.act(c, n); if (a) a.setEffectiveWeight(0); }
      // Aktionen
      for (const [n, a] of c.acts) {
        if (c.info.loops.has(n)) continue;
        if (act && n === act.clip) { a.setEffectiveWeight(aw); a.time = at; } else a.setEffectiveWeight(0);
      }
      c.mixer.update(0);

      // Haltepose (Oberkörper) über die Fortbewegung legen
      if (c.holding && aw < 0.5) {
        const k = 1 - aw * 2;
        for (const [b, q] of c.info.hold) { const bone = c.inst.bones.get(b); if (bone) bone.quaternion.slerp(q, k); }
      }

      // Wurzelweg (Hechtsprung, Grätsche): sichtbare Verschiebung, danach langsam zurück zur Serverposition
      if (act && act.info.root && aw > 0.01) {
        const r0 = rootAt(act.info, act.clipStart), r1 = rootAt(act.info, at);
        const dx = (r1[0] - r0[0]) * c.scale, dz = (r1[1] - r0[1]) * c.scale;
        const ys = Math.cos(act.yaw), yn = Math.sin(act.yaw);
        const tx = dx * ys + dz * yn, ty = -dx * yn + dz * ys;
        c.offset[0] += (tx - c.offset[0]) * Math.min(1, aw * 2);
        c.offset[1] += (ty - c.offset[1]) * Math.min(1, aw * 2);
      } else if (dt > 0) {
        const k = Math.exp(-dt / 0.6);
        c.offset[0] *= k; c.offset[1] *= k;
      }
      const root = c.inst.root;
      root.visible = c.visible;
      root.position.set(p[0] + c.offset[0] - PL / 2, 0, p[1] + c.offset[1] - PW / 2);
      if (dt > 0 && c.visible) {
        const st = Math.hypot(p[0] - c.shown[0], p[1] - c.shown[1]);
        if (st > this.stepMax) { this.stepMax = st; this.stepId = c.id; }
      }
      c.shown[0] = p[0]; c.shown[1] = p[1];
      root.rotation.y = c.yaw;
      // Standfuß: aufgesetzter Fuß bleibt stehen (nur Fortbewegung, keine Aktion, nicht im Stand)
      if (c.feet && c.visible && this.footLock) applyFootLock(c.feet, root, dt, aw < 0.05 && c.speed > 0.4 && !c.holding, c.scale);
      if (this.probe && dt > 0) this.measure(c, dt, T);
    }
  }

  private measure(c: PlayerCtl, dt: number, T: number): void {
    const pr = this.probe!;
    let st = this.probeState.get(c.id);
    if (!st) { st = { sprint: false, since: T, feet: null, minH: 1 }; this.probeState.set(c.id, st); }
    pr.playerSec += dt;
    const sw = c.acts.get('Sprint')?.getEffectiveWeight() ?? 0;
    if (!st.sprint && sw > 0.5) { st.sprint = true; st.since = T; pr.sprintEntries++; }
    else if (st.sprint && sw < 0.3) { st.sprint = false; if ((T - st.since) * TICK_S < 0.6) pr.shortSprints++; }
    if (c.activeW > 0.05) { st.feet = null; return; }
    c.inst.root.updateMatrixWorld(true);
    const l = c.inst.bones.get('LeftToeBase') ?? c.inst.bones.get('LeftFoot');
    const r = c.inst.bones.get('RightToeBase') ?? c.inst.bones.get('RightFoot');
    if (!l || !r) return;
    l.getWorldPosition(TMP_V); const lx = TMP_V.x, ly = TMP_V.y, lz = TMP_V.z;
    r.getWorldPosition(TMP_V); const rx = TMP_V.x, ry = TMP_V.y, rz = TMP_V.z;
    const cls = c.speed < 3 ? 0 : c.speed < 6 ? 1 : 2;
    if (st.feet && c.speed > 0.8) {
      const [plx, ply, plz, prx, pry, prz] = st.feet;
      st.minH = Math.min(st.minH + dt * 0.02, ly, ry);
      // Standfuß = der tiefere Fuß, wenn er höchstens 2,5 cm über dem tiefsten Wert liegt
      const stanceL = ly <= ry && ly < st.minH + 0.025, stanceR = ry < ly && ry < st.minH + 0.025;
      const v = stanceL ? Math.hypot(lx - plx, lz - plz) / dt : stanceR ? Math.hypot(rx - prx, rz - prz) / dt : -1;
      if (v >= 0) { pr.slip[cls]![0] += v; pr.slip[cls]![1]++; }
      void ply; void pry;
      // Schrittfrequenz aus dem Abspieltempo: 2 Schritte je Zyklus
      const cyc = this.lastCycle.get(c.id);
      if (cyc) { const f = cyc.rate * 2 / cyc.cyc; pr.cadence[cls]![0] += f; pr.cadence[cls]![1] += c.speed / f; pr.cadence[cls]![2]++; }
    }
    st.feet = [lx, ly, lz, rx, ry, rz];
    pr.frames++;
  }
  private lastCycle = new Map<string, { rate: number; cyc: number }>();

  private cameFromShotOrCross(tick: number): boolean {
    const f = this.tl.lastFlightBefore(tick + 0.5, 12);
    return !!f && (f.kind === 'shot' || f.kind === 'cross' || (f.kind === 'set_piece' && f.h > 2));
  }

  private nearestOpp(c: PlayerCtl): number {
    let d = 99;
    for (const o of this.players.values()) if (o.side !== c.side && o.visible && o.id !== REF_ID) d = Math.min(d, Math.hypot(o.pos[0] - c.pos[0], o.pos[1] - c.pos[1]));
    return d;
  }

  /** Ball am Fuß: Position des Balls im Modellraum je Laufphase (Ballberührung im Takt des starken Fußes) */
  dribbleBall(c: PlayerCtl, out: [number, number, number]): [number, number, number] {
    const s = c.speed;
    const li = c.info.loops.get(s > 4.2 ? 'Run' : 'Jog_Forward');
    const cyc = li?.duration ?? 0.8;
    const A = Math.max(0, Math.min(1.1, s * cyc * 0.32));
    // Berührung, wenn der starke Fuß vorn ist (links: Phase 0, rechts: 0,5)
    const touchPh = c.foot === 'L' ? 0 : 0.5;
    const d = 0.36 * c.scale + A * (1 - Math.cos(2 * Math.PI * (c.phase - touchPh))) / 2;
    const lat = (c.foot === 'R' ? -0.09 : 0.09) * c.scale;
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    out[0] = c.pos[0] + c.offset[0] + lat * cs + d * sn;
    out[1] = c.pos[1] + c.offset[1] - lat * sn + d * cs;
    out[2] = 0.11;
    return out;
  }

  /**
   * Abstoß (nur Darstellung): Kommt der Torwart zum Abstoßpunkt, stellt er sich ≈ 2,5 m hinter den Ball; mit dem Ball
   * (Ausführung) wartet er kurz und läuft dann beschleunigend an – im Abstoß-Tick steht er wieder an der Serverposition.
   * `p` = Serverposition (wird ersetzt). false, wenn kein Abstoß dieses Spielers läuft.
   */
  goalKickPos(id: string, t: number, p: [number, number]): boolean {
    const fr = this.tl.frameAt(t);
    const rs = fr?.s.restart;
    if (!rs || rs.kind !== 'goal_kick' || rs.taker !== id) return false;
    const kx = rs.spot[0] < PL / 2 ? 1 : -1;
    const B = 2.5;
    if (fr!.s.carrier !== id) {
      // Unterbrechung: auf dem Weg zum Ball – je näher am Abstoßpunkt, desto mehr hinter den Ball
      const d = Math.hypot(p[0] - rs.spot[0], p[1] - rs.spot[1]);
      const w = smooth(1 - (d - 1) / 4);
      p[0] -= kx * B * w;
      return w > 0;
    }
    // Ausführung: Beginn (Ball beim Torwart) und Abstoß-Tick (geplanter Flug, sonst Schätzung)
    let r0 = Math.floor(t);
    for (let k = 0; k < 30; k++) {
      const f = this.tl.frameAt(r0 - 1);
      if (f && f.s.carrier === id && f.s.restart?.kind === 'goal_kick') r0--; else break;
    }
    let K = r0 + 12;
    for (const f of this.tl.flights.values()) if (f.by === id && f.t0 > r0 && f.t0 < r0 + 40) { K = f.t0; break; }
    const u = Math.max(0, Math.min(1, ((t - r0) / Math.max(1, K - r0) - 0.3) / 0.7));
    p[0] -= kx * B * (1 - u * u);
    return true;
  }

  /** Abstoß: Ball liegt bis zum Schuss am Abstoßpunkt (null, wenn kein Abstoß mit Ball beim Ausführenden läuft) */
  restartBall(T: number): [number, number] | null {
    const fr = this.tl.frameAt(T);
    const rs = fr?.s.restart;
    return rs && rs.kind === 'goal_kick' && rs.taker && fr!.s.carrier === rs.taker ? rs.spot : null;
  }

  /** Einwurf: Ball zwischen beiden Händen (Handknochen des Modells), leicht vor den Handgelenken */
  handsBall(c: PlayerCtl, out: [number, number, number]): boolean {
    const l = c.inst.bones.get('LeftHand'), r = c.inst.bones.get('RightHand');
    if (!l || !r) return false;
    c.inst.root.updateMatrixWorld(true);
    l.getWorldPosition(this.hA); r.getWorldPosition(this.hB);
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    out[0] = (this.hA.x + this.hB.x) / 2 + PL / 2 + sn * 0.05;
    out[1] = (this.hA.z + this.hB.z) / 2 + PW / 2 + cs * 0.05;
    out[2] = (this.hA.y + this.hB.y) / 2 + 0.07;
    return true;
  }
  private readonly hA = new THREE.Vector3();
  private readonly hB = new THREE.Vector3();

  /** Ball in den Händen des Torwarts */
  heldBall(c: PlayerCtl, out: [number, number, number]): [number, number, number] {
    const h = c.info.holdBall;
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    const x = h.x * c.scale, z = Math.max(0.25, h.z) * c.scale;
    out[0] = c.pos[0] + c.offset[0] + x * cs + z * sn;
    out[1] = c.pos[1] + c.offset[1] - x * sn + z * cs;
    out[2] = Math.max(0.9, h.y) * c.scale;
    return out;
  }
}

/** seitlicher Abstand eines Punkts von der Blickachse (positiv = links des Spielers) */
function lateral(p: [number, number], yaw: number, q: [number, number]): number {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  return dx * Math.cos(yaw) - dy * Math.sin(yaw);
}
