/**
 * Zeitleiste der 3D-Ansicht: Bildverlauf des Match-Servers (alle 2 Ticks ein Snapshot) als tickgenaue
 * Funktion der Zeit. Die Darstellung läuft einige Ticks hinter dem neuesten Bild her (Vorlauf für
 * Ausholbewegungen vor dem Ballkontakt) und folgt dem Server-Tempo (1×/2×/4×) ohne eigene Uhr.
 */
import type { FlightInfo, Snapshot, TouchKind } from '../lib/matchClient';

export interface Frame { at: number; s: Snapshot; scene: number }
/** Quelle der Bilder: MatchClient oder ein vorbereitetes Szenario */
export interface FrameSource { history: Frame[] }
export interface Touch { tick: number; id: string; kind: TouchKind }

/** Vorlauf in Ticks: so weit liegt die Darstellung hinter dem neuesten Bild */
export const LEAD_TICKS = 8;
/**
 * Erst wenn so lange kein Bild kam, gilt der Server als pausiert (Halbzeit, Haltezeit vor dem Wiederanstoß, Verbindungs-
 * stocken) und der Vorlauf wird abgebaut (≈ 4 Ticks bei 1×). Darunter ist es nur ungleichmäßiger Empfang (Bilder kommen
 * gebündelt, z. B. bei langsamem Gerät): Abbauen und Wiederaufbauen des Vorlaufs ließe die Darstellung abwechselnd springen
 * und stehen. In Millisekunden statt Ticks, damit es bei 4× nicht schon innerhalb eines Renderschritts greift.
 */
const DRAIN_AFTER_MS = 360;
/** Zeitfenster für die Tempo-Schätzung der Renderuhr */
const RATE_WINDOW_MS = 1200;
export const TICK_S = 0.1;

export class Timeline {
  readonly flights = new Map<number, FlightInfo>();
  readonly touches: Touch[] = [];
  private seenTouch = new Set<string>();
  private lastRef: Frame | null = null;
  frames: Frame[] = [];

  constructor(private src: FrameSource) {}

  /** Neue Bilder übernehmen (Flüge und Kontakte sammeln) */
  sync(): void {
    const h = this.src.history;
    this.frames = h;
    // ab dem zuletzt verarbeiteten Bild weiterlesen (Verlauf wird vorn gekürzt oder nach Wiederverbindung neu begonnen)
    let from = 0;
    if (this.lastRef) { const i = h.lastIndexOf(this.lastRef); from = i >= 0 ? i + 1 : 0; }
    this.lastRef = h[h.length - 1] ?? null;
    for (let i = from; i < h.length; i++) {
      const s = h[i]!.s;
      if (s.flight) this.flights.set(s.flight.id, s.flight);
      for (const [tick, id, kind] of s.touches ?? []) {
        const k = `${tick}|${id}|${kind}`;
        if (this.seenTouch.has(k)) continue;
        this.seenTouch.add(k);
        this.touches.push({ tick, id, kind });
      }
    }
    if (this.touches.length > 400) {
      const drop = this.touches.splice(0, this.touches.length - 300);
      for (const t of drop) this.seenTouch.delete(`${t.tick}|${t.id}|${t.kind}`);
    }
    if (this.flights.size > 120) { const keys = [...this.flights.keys()].sort((a, b) => a - b); for (const k of keys.slice(0, keys.length - 80)) this.flights.delete(k); }
    this.touches.sort((a, b) => a.tick - b.tick);
  }

  get lastTick(): number { return this.frames.length ? this.frames[this.frames.length - 1]!.s.tick : 0; }
  get firstTick(): number { return this.frames.length ? this.frames[0]!.s.tick : 0; }

  /** Index des letzten Bildes mit tick ≤ T */
  index(T: number): number {
    const f = this.frames;
    let lo = 0, hi = f.length - 1;
    if (hi < 0) return -1;
    if (f[0]!.s.tick > T) return 0;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (f[mid]!.s.tick <= T) lo = mid; else hi = mid - 1; }
    return lo;
  }

  frameAt(T: number): Frame | null { const i = this.index(T); return i >= 0 ? this.frames[i]! : null; }

  /** Spielerposition zum (gebrochenen) Tick T: Catmull-Rom über die Bilder, ohne über Schnitte zu glätten */
  /** Vor dem Anpfiff (Einlauf) meldet der Server alle Spieler auf (0, 0): Platzhalter, nicht zeigen */
  private placeholder = new WeakMap<Frame, boolean>();
  isPlaceholder(fr: Frame): boolean {
    let v = this.placeholder.get(fr);
    if (v === undefined) { v = fr.s.players.length > 0 && fr.s.players.every((p) => p[1] === 0 && p[2] === 0); this.placeholder.set(fr, v); }
    return v;
  }

  playerPos(id: string, T: number, out: [number, number] = [0, 0]): [number, number] | null {
    const f = this.frames;
    const i = this.index(T);
    if (i < 0) return null;
    const a = f[i]!, b = f[Math.min(f.length - 1, i + 1)]!;
    if (this.isPlaceholder(a)) return null;
    const pa = find(a.s, id), pb = find(b.s, id);
    if (!pa) return pb ? (out[0] = pb[0], out[1] = pb[1], out) : null;
    // Schnitt: nur wer wirklich versetzt wurde, springt (wer sichtbar weiterläuft, wird weiter geglättet)
    const cut = (x: [number, number] | null, y: [number, number] | null) => !x || !y || Math.hypot(x[0] - y[0], x[1] - y[1]) > 2.5;
    if (!pb || b === a || (b.scene !== a.scene && cut(pa, pb))) { out[0] = pa[0]; out[1] = pa[1]; return out; }
    const span = b.s.tick - a.s.tick;
    const k = span > 0 ? Math.max(0, Math.min(1, (T - a.s.tick) / span)) : 0;
    const p0c = i > 0 ? find(f[i - 1]!.s, id) : null;
    const p3c = i + 2 < f.length ? find(f[i + 2]!.s, id) : null;
    const p0f = p0c && !cut(p0c, pa) ? p0c : null;
    const p3f = p3c && !cut(p3c, pb) ? p3c : null;
    const p0 = p0f ?? pa, p3 = p3f ?? pb;
    out[0] = cr(p0[0], pa[0], pb[0], p3[0], k);
    out[1] = cr(p0[1], pa[1], pb[1], p3[1], k);
    return out;
  }

  /**
   * Größter Sprung (m) beim Szenenwechsel bis T (Spieler außer `skip`, Ball) – 0 ohne Wechsel.
   * Kleine Wechsel (alle laufen sichtbar weiter) brauchen keine Abblende.
   */
  sceneJump(T: number, skip: (id: string) => boolean, withBall = true): number {
    const i = this.index(T);
    if (i <= 0) return 0;
    const a = this.frames[i - 1]!, b = this.frames[i]!;
    if (a.scene === b.scene) return 0;
    let m = withBall ? Math.hypot(a.s.ball[0] - b.s.ball[0], a.s.ball[1] - b.s.ball[1]) : 0;
    for (const p of b.s.players) {
      if (skip(p[0])) continue;
      const q = find(a.s, p[0]);
      if (q) m = Math.max(m, Math.hypot(q[0] - p[1], q[1] - p[2]));
    }
    return m;
  }

  /** Geschwindigkeit (m/s) aus der Positionsänderung um T */
  playerVel(id: string, T: number, out: [number, number] = [0, 0]): [number, number] {
    const a = this.playerPos(id, T - 1, [0, 0]), b = this.playerPos(id, T + 1, [0, 0]);
    if (!a || !b) { out[0] = 0; out[1] = 0; return out; }
    out[0] = (b[0] - a[0]) / (2 * TICK_S); out[1] = (b[1] - a[1]) / (2 * TICK_S);
    // Schnitt (Neuaufstellung): keine Fantasiegeschwindigkeit
    if (Math.hypot(out[0], out[1]) > 12) { out[0] = 0; out[1] = 0; }
    return out;
  }

  /** Serverball (linear zwischen den Bildern) */
  ball(T: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
    const f = this.frames;
    const i = this.index(T);
    if (i < 0) return out;
    const a = f[i]!, b = f[Math.min(f.length - 1, i + 1)]!;
    const span = b.s.tick - a.s.tick;
    const k = span > 0 && b.scene === a.scene ? Math.max(0, Math.min(1, (T - a.s.tick) / span)) : 0;
    out[0] = a.s.ball[0] + (b.s.ball[0] - a.s.ball[0]) * k;
    out[1] = a.s.ball[1] + (b.s.ball[1] - a.s.ball[1]) * k;
    out[2] = (a.s.ball[2] ?? 0) + ((b.s.ball[2] ?? 0) - (a.s.ball[2] ?? 0)) * k;
    return out;
  }

  carrierAt(T: number): string | null {
    const fr = this.frameAt(T);
    return fr?.s.carrier ?? null;
  }

  /** Flug, der zum Tick T läuft (t0 ≤ T < t1) */
  flightAt(T: number): FlightInfo | null {
    let best: FlightInfo | null = null;
    for (const f of this.flights.values()) if (f.t0 <= T && T < f.t1 && (!best || f.t0 > best.t0)) best = f;
    return best;
  }

  /** Letzter Flug, der vor T geendet hat (innerhalb von maxAge Ticks) */
  lastFlightBefore(T: number, maxAge = 30): FlightInfo | null {
    let best: FlightInfo | null = null;
    for (const f of this.flights.values()) if (f.t1 <= T && T - f.t1 <= maxAge && (!best || f.t1 > best.t1)) best = f;
    return best;
  }

  /** Nächster Flug, der nach T (höchstens maxAhead Ticks später) beginnt */
  nextFlightAfter(T: number, maxAhead = 8): FlightInfo | null {
    let best: FlightInfo | null = null;
    for (const f of this.flights.values()) if (f.t0 > T && f.t0 - T <= maxAhead && (!best || f.t0 < best.t0)) best = f;
    return best;
  }

  /**
   * Abspielfaktor für Torschüsse bei 2×/4×: die letzte Flugphase läuft höchstens in Echtzeit, damit der Treffer
   * erkennbar bleibt (weiche Rampe, kein Sprung). Aufgeholt wird danach in der Unterbrechung bis zum Wiederanstoß.
   */
  goalSlow(T: number, tempo: number): number {
    if (tempo <= 1.01) return 1;
    let w = 0;
    for (const f of this.flights.values()) {
      if (f.kind !== 'shot' || f.result !== 'goal') continue;
      const a = f.t0 - 3, b = f.t1 + 3;
      if (T < a || T > b) continue;
      const ramp = Math.min(1, (T - a) / 3, (b - T) / 3);
      w = Math.max(w, ramp);
    }
    return 1 - w * (1 - 1 / tempo);
  }

  touchesIn(t0: number, t1: number): Touch[] {
    const out: Touch[] = [];
    for (const t of this.touches) if (t.tick >= t0 && t.tick <= t1) out.push(t);
    return out;
  }

  /** Letzter Kontakt eines Spielers bis T */
  lastTouchOf(id: string, T: number): Touch | null {
    for (let i = this.touches.length - 1; i >= 0; i--) { const t = this.touches[i]!; if (t.tick <= T && t.id === id) return t; }
    return null;
  }
}

function find(s: Snapshot, id: string): [number, number] | null {
  for (const p of s.players) if (p[0] === id) return [p[1], p[2]];
  return null;
}

function cr(p0: number, p1: number, p2: number, p3: number, t: number): number {
  // zentripetal genügt hier nicht: gleichmäßige Abstände (2 Ticks) ⇒ uniforme Catmull-Rom-Spline
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/**
 * Renderuhr in Ticks: läuft LEAD_TICKS hinter dem neuesten Bild, im gemessenen Server-Tempo.
 * Pausen (Halbzeit, Torjubel) halten die Uhr an, weil keine neuen Bilder kommen.
 */
/** Glättung des Abspieltempos (ms) */
const CLOCK_SMOOTH_MS = 250;

export class RenderClock {
  tick = -1;
  private rate = 0.01; // Ticks je ms
  /** tatsächliches Abspieltempo (Ticks je ms): folgt dem Sollwert weich, damit Flugkurven bei unregelmäßig eintreffenden
   *  Serverbildern nicht bei jedem Bild knicken (Tempo sprang je Bild um bis zu ±15 %) */
  private speed = -1;
  private lastNow = 0;
  /** Zeitlupe (z. B. 0,5) – nur lokal, holt danach wieder auf */
  slow = 1;

  update(now: number, tl: Timeline, lead = LEAD_TICKS): number {
    const f = tl.frames;
    if (!f.length) return this.tick;
    const last = f[f.length - 1]!;
    // Tempo aus den letzten ≈ 1,2 s schätzen: Tickfortschritt ÷ Empfangszeit. Einzelne Abstände taugen nicht, weil Bilder
    // auf langsamen Geräten gebündelt ankommen (Abstände ≈ 0 ms bzw. ein ganzer Renderschritt für nur 2 Ticks; bei 4× und
    // 5 Bildern/s schätzte der Median ≈ ¼ des Tempos und die Darstellung fiel zurück). Pausen (≥ 1 s ohne Bild: Halbzeit,
    // Haltezeit vor dem Wiederanstoß, Verbindungsstocken) und Sprünge zählen nicht.
    let sk = 0, sdt = 0;
    for (let i = f.length - 1, n = 0; i > 0 && sdt < RATE_WINDOW_MS && n < 48; i--, n++) {
      const dt = f[i]!.at - f[i - 1]!.at, dk = f[i]!.s.tick - f[i - 1]!.s.tick;
      if (dk <= 0 || dk > 4 || dt >= 1000) continue;
      sk += dk; sdt += dt;
    }
    if (sdt >= 150 && sk >= 4) this.rate = sk / sdt;
    const idle = Math.max(0, now - last.at);
    const ext = Math.min(2, idle * this.rate);
    // Server pausiert (Halbzeit, Verbindungsstocken): Vorlauf aufbrauchen und bis zum letzten Bild weiterspielen,
    // statt einige Ticks davor stehen zu bleiben (sonst friert z. B. ein Schuss kurz vor der Linie ein)
    const drain = Math.max(0, (idle - DRAIN_AFTER_MS) * this.rate);
    const target = last.s.tick + ext - Math.max(0, lead - drain);
    const dt = this.lastNow ? Math.min(250, now - this.lastNow) : 0;
    this.lastNow = now;
    if (this.tick < 0 || Math.abs(target - this.tick) > 90) { this.tick = Math.max(f[0]!.s.tick, target); return this.tick; }
    // Abweichung nach dem normalen Schritt dieses Bildes: Bei niedriger Bildrate rückt das Ziel je Bild um viele Ticks vor.
    // Ohne diesen Abzug würde das als Rückstand gewertet, die Uhr liefe zu schnell und der Vorlauf ginge verloren.
    const step = dt * this.rate * this.slow;
    const err = target - (this.tick + step);
    // dahinter: aufholen (bis 3-fach); davor: weich abbremsen (kleine Abweichung ⇒ nur langsamer, nie Stillstand),
    // erst bei großem Vorsprung (nach einer Pause) warten – nie rückwärts springen
    let gain = err >= 0 ? Math.min(3, 1 + err * 0.15) : Math.max(0, 1 + err * 0.2);
    if (this.slow < 0.999) gain = Math.min(gain, 1); // Zeitlupe wirkt voll, aufgeholt wird danach
    // Sollgeschwindigkeit weich annehmen (≈ 0,25 s); großer Rückstand (> 3 Ticks) wird sofort aufgeholt
    const want = this.rate * this.slow * gain;
    if (this.speed < 0 || Math.abs(err) > 3) this.speed = want;
    else this.speed += (want - this.speed) * (1 - Math.exp(-dt / CLOCK_SMOOTH_MS));
    this.tick += dt * this.speed;
    this.tick = Math.min(this.tick, last.s.tick + Math.min(ext, 0.5)); // nicht über das neueste Bild hinaus
    return this.tick;
  }

  get ticksPerSecond(): number { return this.rate * 1000; }
}
