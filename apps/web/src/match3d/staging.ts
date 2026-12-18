/**
 * Inszenierung von Spielunterbrechungen in der 3D-Ansicht (nur Darstellung, keine Spiellogik):
 *
 * - Torjubel: Der Torschütze reagiert sofort (läuft ein paar Meter Richtung Eckfahne/Kamera und jubelt),
 *   nahe Mitspieler laufen zu ihm und klatschen/jubeln, weiter entfernte bleiben stehen und reißen die Arme
 *   hoch, der Gegner lässt die Köpfe hängen. Läuft bis zum Schnitt vor dem Wiederanstoß (Engine-Pause 6 s).
 * - Foul: Täter grätscht bzw. stellt sich in den Zweikampf, das Opfer stolpert (leichtes Foul) oder fällt,
 *   bleibt kurz liegen und steht auf (Karte/Verletzung ⇒ hartes Foul). Führt es den Freistoß selbst aus, bleibt
 *   es am Tatort (Freistoß ohne sichtbaren Sprung); führt ein anderer aus (direkter Freistoß, Elfmeter), läuft es
 *   wie beim Server gleich in den Strafraum (leichtes Foul: nur Stolpern).
 * - Ecke: Regiekamera an der Eckfahne (Fahne, Ball, Schütze und Strafraum im Bild), nach dem Schuss
 *   fährt sie in die Fernsehkamera zurück und folgt dem Flug.
 *
 * Positionen während der Inszenierung: Hermite-Bahnen zwischen Schlüsselpunkten (Position + Tempo),
 * danach weiche Rückkehr zur Serverposition (bzw. Schnitt beim Wiederanstoß) – in natürlichem Tempo: je weiter der
 * Server den Spieler inzwischen gezogen hat, desto länger der Rückweg (höchstens REL_SPEED m/s zusätzlich).
 */
import type { MatchEvent } from '../lib/matchClient';
import { hashId } from './appearance';
import { TICK_S, type Timeline } from './timeline';
import { PL, PW } from './stadium';

type V2 = [number, number];
interface Key { t: number; p: V2; v: V2 }
/** Bahn eines Spielers während einer Inszenierung */
interface Path {
  keys: Key[];
  /** ab hier weich zur Serverposition zurück (Ticks) */
  release: number;
  /** Ende (nach release + Überblendung bzw. am Schnitt) */
  end: number;
  /** Dauer der Rückkehr zur Serverposition (Ticks), beim ersten Bild nach release aus dem Abstand bestimmt */
  relDur?: number;
  /** vorherige, beim Setzen noch laufende Bahn: gilt bis zum Start dieser Bahn weiter */
  prev?: Path;
  /** Übernahme von der vorherigen Bahn: Versatz am Start (dort stand der Spieler), klingt in natürlichem Tempo ab */
  entry?: { d: V2; dur: number };
  /** nur gültig in dieser Szene (Schnitt beendet die Inszenierung) */
  scene: number | null;
}
export interface StageClip {
  id: string; key: string; clip: string; yaw: number;
  /** Clipbeginn (Tick) und Startzeit im Clip (s) – bei `contact` ist startTick der Kontakt-Tick (Ausholbewegung davor) */
  startTick: number; clipStart?: number; contact?: boolean;
  /** Ausblenden ab Clipzeit (s), Standard: Ausstieg des Clips; Gewicht 0…1 (Standard 1) */
  exitT?: number; weight?: number;
}
export interface CornerShot {
  flag: V2; spot: V2; from: number;
  /** Ball liegt (sichtbar) an der Fahne: ab hier Regiekamera */
  live: number | null;
  /** Schuss (Abflug) und Landung des Eckballs */
  kick: number | null; land: number | null;
  /** vorgesehener Schütze (Server ab Schützen-Angabe), sonst erst beim Schuss bekannt */
  taker: string | null;
  /** Schuss-Tick, für den die Bahn des Schützen geplant ist */
  planned: number | null;
}
/** Engine: Ecke wird 3 s nach dem Aus ausgeführt (`STOP.corner`; Schätzung, bis der Flug bekannt ist) */
const CORNER_DELAY = 30;

const BLEND = 8; // Ticks Rückkehr zur Serverposition (mindestens)
/** Rückweg zur Serverposition: höchstens so schnell (m/s, mittel) zusätzlich zum Lauf des Spielers beim Server */
const REL_SPEED = 4;

function hermite(a: Key, b: Key, t: number, out: V2): V2 {
  const d = (b.t - a.t) * TICK_S;
  const s = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1)));
  const s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  out[0] = h00 * a.p[0] + h10 * d * a.v[0] + h01 * b.p[0] + h11 * d * b.v[0];
  out[1] = h00 * a.p[1] + h10 * d * a.v[1] + h01 * b.p[1] + h11 * d * b.v[1];
  return out;
}
const clampPitch = (p: V2): V2 => [Math.max(1, Math.min(PL - 1, p[0])), Math.max(1, Math.min(PW - 1, p[1]))];
const yawTo = (dx: number, dy: number) => Math.atan2(dx, dy);
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class Staging {
  private paths = new Map<string, Path>();
  private seen = new Set<string>();
  private corners: CornerShot[] = [];
  /** Kamera-Schwerpunkt während des Torjubels (Torschütze) */
  private focus: { id: string; from: number; to: number; scene: number | null } | null = null;
  private readonly tmp: V2 = [0, 0];

  constructor(private tl: Timeline, private sideOf: (id: string) => 'home' | 'away' | null, private isKeeper: (id: string) => boolean) {}

  /**
   * Neue Ereignisse im Vorlauffenster auswerten. `players` = sichtbare Spieler-IDs,
   * `schedule` plant einen Clip (Regie). Liefert nichts zurück; Wirkung über pos()/camera().
   */
  ingest(events: readonly MatchEvent[], T: number, horizon: number, players: readonly string[], schedule: (c: StageClip) => void): void {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.tick < T - 30) break;
      if (e.tick > horizon) continue;
      const key = `${e.type}|${e.tick}|${e.playerId ?? ''}`;
      if (this.seen.has(key)) continue;
      if (e.type === 'goal' && e.playerId) { this.seen.add(key); this.goal(e, events, players, schedule); }
      else if (e.type === 'foul' && e.playerId && e.otherId) { this.seen.add(key); this.foul(e, events, schedule); }
      else if (e.type === 'corner') { this.seen.add(key); this.addCorner(e); }
    }
    if (this.seen.size > 400) this.seen = new Set([...this.seen].slice(-200));
    for (const [id, p] of this.paths) if (p.end < T - 5) this.paths.delete(id);
    this.corners = this.corners.filter((c) => T < c.from + 140);
  }

  /** Eckstoß: erster Flug von der Eckfahne (auch kurz ausgeführt) nachtragen, sobald er bekannt ist (vor der Abspielplanung) */
  cornerKicks(T: number): void {
    for (const c of this.corners) {
      if (c.kick !== null || T > c.from + 80) continue;
      let best: { t0: number; t1: number; by?: string | null } | null = null;
      for (const f of this.tl.flights.values()) {
        if (f.t0 > c.from && f.t0 < c.from + 80 && Math.hypot(f.from[0] - c.flag[0], f.from[1] - c.flag[1]) < 4 && (!best || f.t0 < best.t0)) best = f;
      }
      if (best) {
        c.kick = best.t0; c.land = best.t1;
        const by = best.by ?? c.taker;
        if (by !== c.taker) {
          // anderer Schütze als vorgesehen: bisherige Bahn in natürlichem Tempo zurück zum Server (kein Sprung)
          const old = c.taker ? this.paths.get(c.taker) : null;
          if (old && T < old.release) { old.release = Math.max(old.keys[0]!.t, T); old.relDur = undefined; }
          c.taker = by; c.planned = null;
        }
        // Bahn nur neu planen, wenn der Schuss anders liegt als geschätzt (oder noch keine Bahn besteht)
        if (c.live !== null && c.planned !== c.kick) this.takerPath(c, T);
      }
    }
  }

  /** inszenierte Position (Platzkoordinaten) – false, wenn der Spieler der Serverposition folgt */
  pos(id: string, T: number, server: V2 | null, out: V2): boolean {
    let p = this.paths.get(id);
    if (p && T < p.keys[0]!.t && p.prev) p = p.prev;
    return !!p && this.posOf(p, id, T, server, out);
  }

  private posOf(p: Path, id: string, T: number, server: V2 | null, out: V2): boolean {
    // Rückweg: Dauer aus dem Abstand zur Serverposition bei der Freigabe (kein Gleiten mit 20–40 m/s); 2 Ticks danach
    // gemessen, weil der Server den Spieler im Freigabe-Tick oft versetzt (Eckenschütze an die Fahne)
    if (p.relDur === undefined && T > p.release && p.end >= p.release) {
      const sv = this.tl.playerPos(id, p.release + 2, [0, 0]);
      const d = sv ? Math.hypot(sv[0] - this.pathPos(p, p.release, this.tmp)[0], sv[1] - this.tmp[1]) : 0;
      p.relDur = Math.max(BLEND, Math.ceil(d / REL_SPEED / TICK_S));
      p.end = p.release + p.relDur;
    }
    if (T < p.keys[0]!.t || T > p.end) return false;
    if (p.scene !== null && (this.tl.frameAt(T)?.scene ?? p.scene) !== p.scene) return false;
    this.pathPos(p, T, out);
    if (T > p.release && server) {
      const w = smooth((T - p.release) / (p.relDur ?? BLEND));
      out[0] += (server[0] - out[0]) * w; out[1] += (server[1] - out[1]) * w;
    }
    return true;
  }

  /**
   * Neue Bahn (Jubel, Foul). Läuft noch eine (z. B. Rückweg nach Foul oder Ecke), gilt sie bis zum Start der neuen
   * weiter; die neue beginnt dort, wo die alte dann steht, und gleicht den Versatz zu ihren eigenen Punkten in
   * natürlichem Tempo aus (höchstens REL_SPEED m/s zusätzlich) – kein Sprung und kein Hinhetzen beim Ersetzen.
   */
  private setPath(id: string, np: Path): void {
    const old = this.paths.get(id);
    if (old && old !== np) {
      old.prev = undefined;
      const t0 = np.keys[0]!.t;
      if (old.end >= t0 - 40) np.prev = old;
      const at: V2 = [0, 0];
      if (t0 >= old.keys[0]!.t && this.posOf(old, id, t0, this.tl.playerPos(id, t0, [0, 0]), at)) {
        const k0 = np.keys[0]!.p, d: V2 = [at[0] - k0[0], at[1] - k0[1]], len = Math.hypot(d[0], d[1]);
        if (len > 0.05) np.entry = { d, dur: Math.max(BLEND, Math.ceil(len / REL_SPEED / TICK_S)) };
      }
    }
    this.paths.set(id, np);
  }

  /** Position auf der Bahn samt Übernahme-Versatz (ohne Rückweg zum Server) */
  private pathPos(p: Path, T: number, out: V2): V2 {
    this.keyPos(p, T, out);
    if (p.entry) {
      const w = 1 - smooth((T - p.keys[0]!.t) / p.entry.dur);
      out[0] += p.entry.d[0] * w; out[1] += p.entry.d[1] * w;
    }
    return out;
  }

  /** Position auf der Bahn (ohne Rückweg zum Server) */
  private keyPos(p: Path, T: number, out: V2): V2 {
    const k = p.keys;
    let i = 0;
    while (i < k.length - 2 && T > k[i + 1]!.t) i++;
    const a = k[i]!, b = k[Math.min(k.length - 1, i + 1)]!;
    if (T >= k[k.length - 1]!.t) { out[0] = k[k.length - 1]!.p[0]; out[1] = k[k.length - 1]!.p[1]; }
    else hermite(a, b, T, out);
    return out;
  }

  /** wird gerade inszeniert (für die Schnitt-Erkennung) */
  staged(id: string, T: number): boolean {
    const p = this.paths.get(id);
    return !!p && T >= p.keys[0]!.t && T <= p.end + 2;
  }

  private addCorner(e: MatchEvent): void {
    const b = this.tl.ball(e.tick + 1, [0, 0, 0]);
    const flag: V2 = [b[0] < PL / 2 ? 0 : PL, b[1] < PW / 2 ? 0 : PW];
    const spot: V2 = [flag[0] === 0 ? 11 : PL - 11, PW / 2];
    const sp = this.tl.frameAt(e.tick + 1)?.s.setPiece;
    this.corners.push({ flag, spot, from: e.tick, live: null, kick: null, land: null, taker: sp?.kind === 'corner' && sp.taker ? sp.taker : null, planned: null });
  }

  /**
   * Ecke „scharf“ schalten, sobald der gezeigte Ball an der Fahne liegt (nach dem Ausball) – dann Schnitt auf die
   * Eckfahnen-Kamera. `now`: Schnitt sofort (Neuaufstellung im Strafraum, Ball liegt beim Server schon an der Fahne).
   * Liefert true im Bild des Schnitts.
   */
  cornerLive(T: number, ball: readonly number[], now = false): boolean {
    for (const c of this.corners) {
      if (c.live !== null || T < c.from || (c.kick !== null && T > c.kick)) continue;
      const at = this.tl.ball(T, [0, 0, 0]);
      const placed = Math.hypot(at[0] - c.flag[0], at[1] - c.flag[1]) < 3;
      if (!placed) continue;
      if (!now && Math.hypot(ball[0]! - at[0], ball[1]! - at[1]) > 1.5 && T < c.from + 22) continue;
      c.live = T;
      // Schütze: im Bild direkt nach dem Aus fehlt die Standard-Angabe oft noch – jetzt liegt der Ball, der Server kennt ihn
      if (!c.taker) { const sp = this.tl.frameAt(T)?.s.setPiece; if (sp?.kind === 'corner' && sp.taker) c.taker = sp.taker; }
      this.takerPath(c, T);
      return true;
    }
    return false;
  }

  /**
   * Schütze: steht beim Schnitt schon nahe der Fahne (die Engine holt ihn erst beim Schuss dorthin),
   * legt den Ball zurecht, geht ein paar Schritte zurück und läuft an – Fußkontakt im Schuss-Tick.
   */
  private takerPath(c: CornerShot, T: number): void {
    const id = c.taker;
    if (!id || c.live === null) return;
    const K = c.kick ?? c.from + CORNER_DELAY;
    if (K <= T + 1) return;
    const ball = this.tl.ball(c.live, [0, 0, 0]);
    const bp: V2 = [ball[0], ball[1]];
    // Schussrichtung (Strafraum bzw. Ziel des Flugs) und Anlaufpunkt schräg dahinter, außerhalb des Feldes
    let tx = c.spot[0], ty = c.spot[1];
    for (const f of this.tl.flights.values()) if (f.t0 === c.kick) { tx = f.to[0]; ty = f.to[1]; }
    const dl = Math.hypot(tx - bp[0], ty - bp[1]) || 1;
    const kx = (tx - bp[0]) / dl, ky = (ty - bp[1]) / dl;
    const inX = c.spot[0] - c.flag[0], inY = c.spot[1] - c.flag[1], il = Math.hypot(inX, inY) || 1;
    const ang = 0.6;
    const cand = [ang, -ang].map((a): V2 => {
      const cs = Math.cos(a), sn = Math.sin(a);
      const rx = -kx * cs + ky * sn, ry = -kx * sn - ky * cs;
      return [bp[0] + rx * 2.7, bp[1] + ry * 2.7];
    });
    // die Seite, die von der Eckkamera (hinter der Fahne, Diagonale nach außen) weiter weg liegt: Schütze bleibt im Bild
    const away = (p: V2) => (p[0] - bp[0]) * inX + (p[1] - bp[1]) * inY;
    const R = away(cand[0]!) >= away(cand[1]!) ? cand[0]! : cand[1]!;
    const atBall: V2 = [bp[0] + (inX / il) * 0.9, bp[1] + (inY / il) * 0.9];
    const runV: V2 = [kx * 4.5, ky * 4.5];
    const cur = this.paths.get(id);
    const keys: Key[] = [];
    if (cur && T >= cur.keys[0]!.t && T <= cur.end) {
      // laufende Bahn: ab jetzt neu planen (Schusszeit hat sich geändert)
      const p: V2 = [0, 0], p0: V2 = [0, 0], p1: V2 = [0, 0];
      this.pos(id, T, null, p); this.pos(id, T - 1, null, p0); this.pos(id, T + 1, null, p1);
      keys.push({ t: T, p, v: [(p1[0] - p0[0]) / (2 * TICK_S), (p1[1] - p0[1]) / (2 * TICK_S)] });
      if (K - 7 > T + 3) keys.push({ t: K - 7, p: R, v: [0, 0] });
    } else if (T > c.live + 1) {
      // erst jetzt bekannt (Ecke läuft schon im Bild): von der aktuellen Position zum Anlaufpunkt, kein Sprung
      const p0 = this.tl.playerPos(id, T, [0, 0]), v0 = this.tl.playerVel(id, T, [0, 0]);
      if (p0) keys.push({ t: T, p: [p0[0], p0[1]], v: [v0[0], v0[1]] });
      if (!p0 || K - 3 > T + 3) keys.push({ t: Math.max(T + 3, K - 3), p: R, v: [0, 0] });
    } else {
      const avail = K - T;
      if (avail >= 22) {
        // kommt ins Bild, legt den Ball zurecht, geht zurück
        const A: V2 = [bp[0] + (inX / il) * 5, bp[1] + (inY / il) * 5];
        const tPlace = T + 8, tBack = Math.min(K - 9, Math.max(tPlace + 6, K - 16));
        keys.push({ t: T, p: A, v: [(-inX / il) * 1.2, (-inY / il) * 1.2] }, { t: tPlace, p: atBall, v: [0, 0] });
        if (tBack - 3 > tPlace) keys.push({ t: tBack - 3, p: atBall, v: [0, 0] });
        keys.push({ t: tBack + 3, p: R, v: [0, 0] });
      } else if (avail >= 12) {
        keys.push({ t: T, p: atBall, v: [0, 0] }, { t: T + 3, p: atBall, v: [0, 0] }, { t: K - 7, p: R, v: [0, 0] });
      } else keys.push({ t: T, p: R, v: [0, 0] });
      if (keys[keys.length - 1]!.t < K - 7) keys.push({ t: K - 7, p: R, v: [0, 0] });
    }
    // Anlauf: Kontakt am Ball (Server stellt den Schützen beim Schuss genau dorthin)
    keys.push({ t: K, p: bp, v: runV });
    this.paths.set(id, { keys, release: K, end: K + BLEND, scene: null });
    c.planned = K;
  }

  /** Regiekamera Eckstoß: Gewicht 0…1 (Eckfahnen-Kamera ⇄ Fernsehkamera), follow 0…1 (Blick folgt dem Ball) */
  cornerShot(T: number): { shot: CornerShot; w: number; follow: number } | null {
    for (const c of this.corners) {
      if (c.live === null || T < c.live) continue;
      // bis zur Landung des Eckballs (kurz ausgeführt: kurz nach dem Pass), dann 1,6 s Rückfahrt in die Fernsehkamera
      const end = c.kick !== null ? Math.max(c.kick + 4, Math.min(c.land ?? c.kick, c.kick + 24)) : c.from + 60;
      if (T > end + 16) continue;
      const w = T <= end ? 1 : 1 - smooth((T - end) / 16);
      const follow = c.kick !== null ? smooth((T - c.kick) / 5) : 0;
      return { shot: c, w, follow };
    }
    return null;
  }

  /** Jubel: Torschütze im Bild halten (0…1) */
  celebration(T: number): { id: string; w: number } | null {
    const f = this.focus;
    if (!f || T < f.from || T > f.to) return null;
    if (f.scene !== null && (this.tl.frameAt(T)?.scene ?? f.scene) !== f.scene) return null;
    return { id: f.id, w: smooth((T - f.from) / 8) };
  }

  // ───────────────────────── Tor ─────────────────────────

  private goal(e: MatchEvent, events: readonly MatchEvent[], players: readonly string[], schedule: (c: StageClip) => void): void {
    const g = e.tick;
    const side = e.side ?? this.sideOf(e.playerId!);
    const scene = this.tl.frameAt(g)?.scene ?? null;
    // Ende: Wiederanstoß (Schnitt) – sonst 6 s
    const ko = events.find((x) => x.type === 'kickoff' && x.tick > g);
    const end = ko ? ko.tick : g + 60;
    // angegriffenes Tor aus dem Torschuss
    let goalX = PL;
    for (const f of this.tl.flights.values()) if (f.kind === 'shot' && f.result === 'goal' && Math.abs(f.t1 - g) <= 3) goalX = f.to[0] > PL / 2 ? PL : 0;
    const p0 = this.tl.playerPos(e.playerId!, g, [0, 0]);
    if (!p0) return;
    const v0 = this.tl.playerVel(e.playerId!, g, [0, 0]);
    // Torschütze: Richtung Eckfahne auf der Kameraseite (bzw. seiner Seite, wenn er weit außen steht)
    const cy = Math.abs(p0[1] - PW / 2) < 14 ? PW - 6 : p0[1] < PW / 2 ? 6 : PW - 6;
    const cx = goalX === PL ? PL - 9 : 9;
    const dx = cx - p0[0], dy = cy - p0[1];
    const dist = Math.hypot(dx, dy);
    const run = Math.min(13, dist);
    const target = clampPitch([p0[0] + (dx / (dist || 1)) * run, p0[1] + (dy / (dist || 1)) * run]);
    const runT = Math.max(12, Math.round((run / 6.2) / TICK_S) + 4);
    const arrive = g + 2 + runT;
    const h = hashId(`${e.playerId}|${g}`);
    this.setPath(e.playerId!, { keys: [{ t: g, p: [p0[0], p0[1]], v: [v0[0], v0[1]] }, { t: arrive, p: target, v: [0, 0] }], release: end + 99, end, scene });
    const toCam = yawTo(0, 1) + (h % 2 ? 0.35 : -0.35);
    const first = h % 3 === 0 ? 'Point_Sky' : 'Cheer';
    schedule({ id: e.playerId!, key: `cel${g}a`, clip: first, startTick: arrive - 1, yaw: toCam });
    if (end - arrive > 26) schedule({ id: e.playerId!, key: `cel${g}b`, clip: first === 'Cheer' ? 'Point_Sky' : 'Cheer', startTick: arrive + 23, yaw: toCam });
    this.focus = { id: e.playerId!, from: g + 4, to: end, scene };
    // Mitspieler: die nächsten laufen zum Torschützen, die anderen bleiben stehen und jubeln
    const mates: Array<{ id: string; d: number; p: V2; v: V2 }> = [];
    const opps: Array<{ id: string; p: V2; v: V2 }> = [];
    for (const id of players) {
      if (id === e.playerId) continue;
      const p = this.tl.playerPos(id, g, [0, 0]);
      if (!p) continue;
      const v = this.tl.playerVel(id, g, [0, 0]);
      if (this.sideOf(id) === side) mates.push({ id, d: Math.hypot(p[0] - p0[0], p[1] - p0[1]), p: [p[0], p[1]], v: [v[0], v[1]] });
      else opps.push({ id, p: [p[0], p[1]], v: [v[0], v[1]] });
    }
    mates.sort((a, b) => a.d - b.d);
    let ring = 0;
    for (const m of mates) {
      const hm = hashId(`${m.id}|${g}`);
      const stop = clampPitch([m.p[0] + m.v[0] * 0.35, m.p[1] + m.v[1] * 0.35]);
      if (!this.isKeeper(m.id) && ring < 4 && m.d < 32) {
        // Ring um den Torschützen (Lücke zur Kamera hin, damit er sichtbar bleibt)
        const ang = Math.PI + (ring - 1.5) * 0.75 + (hm % 7) * 0.03;
        const r = 1.3 + (ring % 2) * 0.5;
        const slot = clampPitch([target[0] + Math.sin(ang) * r, target[1] + Math.cos(ang) * r]);
        const start = g + 5 + ring * 3 + (hm % 4);
        const len = Math.hypot(slot[0] - m.p[0], slot[1] - m.p[1]);
        const t1 = Math.max(arrive + 2, start + Math.round(len / 6.4 / TICK_S) + 4);
        this.setPath(m.id, { keys: [{ t: g, p: m.p, v: m.v }, { t: start, p: stop, v: [0, 0] }, { t: t1, p: slot, v: [0, 0] }], release: end + 99, end, scene });
        const face = yawTo(target[0] - slot[0], target[1] - slot[1]);
        schedule({ id: m.id, key: `cel${g}m`, clip: hm % 2 ? 'Clap' : 'Cheer', startTick: t1, yaw: face });
        ring++;
      } else {
        this.setPath(m.id, { keys: [{ t: g, p: m.p, v: m.v }, { t: g + 7, p: stop, v: [0, 0] }], release: end + 99, end, scene });
        if (hm % 5 < 3) schedule({ id: m.id, key: `cel${g}m`, clip: hm % 2 ? 'Cheer' : 'Clap', startTick: g + 8 + (hm % 6), yaw: yawTo(p0[0] - stop[0], p0[1] - stop[1]) });
      }
    }
    for (const o of opps) {
      const ho = hashId(`${o.id}|${g}`);
      const stop = clampPitch([o.p[0] + o.v[0] * 0.4, o.p[1] + o.v[1] * 0.4]);
      // Torwart: Hechtsprung läuft noch – erst danach stehen bleiben
      const t0 = this.isKeeper(o.id) ? g + 14 : g + 8;
      this.setPath(o.id, { keys: [{ t: g, p: o.p, v: o.v }, { t: t0, p: stop, v: [0, 0] }], release: end + 99, end, scene });
      if (ho % 3 !== 0) schedule({ id: o.id, key: `cel${g}o`, clip: 'Dejected', startTick: t0 + (ho % 8), yaw: yawTo(goalX - stop[0], PW / 2 - stop[1]) + Math.PI });
    }
  }

  // ───────────────────────── Foul ─────────────────────────

  private foul(e: MatchEvent, events: readonly MatchEvent[], schedule: (c: StageClip) => void): void {
    const f = e.tick;
    const off = e.playerId!, vic = e.otherId!;
    const near = (x: MatchEvent) => Math.abs(x.tick - f) <= 1;
    const card = events.some((x) => near(x) && (x.type === 'yellow' || x.type === 'red') && x.playerId === off);
    const injury = events.some((x) => near(x) && x.type === 'injury' && x.playerId === vic);
    const penalty = events.some((x) => near(x) && x.type === 'penalty');
    const h = hashId(`${off}|${vic}|${f}`);
    // Schwere: Karte/Verletzung/Elfmeter ⇒ hart (Fallen, liegen, aufstehen); sonst meist Stolpern, ab und zu ein leichter Fall
    const hard = card || injury || penalty;
    // Führt ein anderer den Freistoß aus (direkter Freistoß, Elfmeter), schickt der Server das Opfer gleich in den Strafraum
    const fr = this.tl.frameAt(f + 1);
    const sp = fr && fr.s.tick >= f ? fr.s.setPiece : null;
    const elsewhere = !!sp?.taker && sp.taker !== vic;
    const fall = hard || (!elsewhere && h % 100 < 35);
    const pv = this.tl.playerPos(vic, f, [0, 0]);
    const po = this.tl.playerPos(off, f, [0, 0]);
    if (!pv || !po) return;
    const vv = this.tl.playerVel(vic, f, [0, 0]);
    const run = Math.hypot(vv[0], vv[1]) > 0.5 ? yawTo(vv[0], vv[1]) : yawTo(pv[0] - po[0], pv[1] - po[1]);
    // Täter: Zweikampf im Stand; Grätsche nur, wenn er dem Gegner im vollen Lauf von hinten nachsetzt und hart einsteigt
    // (Rot, Karte mit Verletzung) – Kontakt genau im Foul-Tick
    const toVic = yawTo(pv[0] - po[0], pv[1] - po[1]);
    const vo = this.tl.playerVel(off, f, [0, 0]);
    const vs = Math.hypot(vv[0], vv[1]);
    const fromBehind = vs > 0.5 && ((po[0] - pv[0]) * vv[0] + (po[1] - pv[1]) * vv[1]) / vs < -0.3;
    const red = events.some((x) => near(x) && x.type === 'red' && x.playerId === off);
    const slideIn = (red || (card && injury)) && fromBehind && Math.hypot(vo[0], vo[1]) > 3.5;
    schedule({ id: off, key: `foul${f}o`, clip: slideIn ? 'Soccer_Tackle' : 'Soccer_Tackle_1', startTick: f, contact: true, yaw: toVic });
    if (!fall) {
      // Stolpern: kurzer Ausfallschritt, dann weiter
      schedule({ id: vic, key: `foul${f}v`, clip: 'Soccer_Trip', startTick: f - 1, exitT: 0.34, weight: 0.7, yaw: run });
      return;
    }
    // Fallen (Soccer_Trip bis zum Liegen), liegen bleiben, aufstehen (zweite Hälfte der Grätsche: vom Boden hoch)
    const lie = hard ? (injury ? 9 : 5) : 1;
    const down = f + 12;               // liegt
    const up = down + lie;              // steht auf (≈ 1,25 s)
    const stand = up + 13;
    schedule({ id: vic, key: `foul${f}v`, clip: 'Soccer_Trip', startTick: f - 1, exitT: 1.25 + lie * TICK_S, yaw: run });
    schedule({ id: vic, key: `foul${f}u`, clip: 'Soccer_Tackle', startTick: up, clipStart: 1.45, exitT: 2.6, yaw: run });
    // Opfer bleibt am Tatort, wenn es selbst ausführt (der Freistoß beginnt dort); sonst läuft es nach dem Aufstehen los
    const slide: V2 = clampPitch([pv[0] + vv[0] * 0.12, pv[1] + vv[1] * 0.12]);
    const release = elsewhere ? stand : Math.max(stand, f + 31);
    this.setPath(vic, { keys: [{ t: f, p: [pv[0], pv[1]], v: [vv[0], vv[1]] }, { t: f + 4, p: slide, v: [0, 0] }], release, end: release + BLEND, scene: null });
  }
}
