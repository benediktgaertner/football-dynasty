import {
  PLAYBACK_MS_PER_TICK,
  TICKS_PER_HALF,
  type MatchEngine,
  type MatchEvent,
  type Snapshot,
} from '@fd/engine';

/**
 * Wiedergabe: Die komplette Partie wird durchgehend gezeigt – ohne Szenensprünge.
 * Je Tick 0,1 s Bewegungszeit, abgespielt mit PLAYBACK_SPEED 1,1 (90,9 ms je Tick, Tempo 2×/4× über den Raum).
 * Die Spieluhr läuft unabhängig davon schneller (1,5 s je Tick ⇒ ca. 2:45 min Echtzeit je Halbzeit).
 *
 * Tore: Die Übertragung hält beim Treffer nicht an. Der Schuss fliegt bei allen Clients ohne Unterbrechung über die
 * Linie; Jubel und Rückweg sind die Unterbrechung der Engine bis zum Wiederanstoß (60 Ticks ⇒ 5,5 s bei 1×). Danach
 * steht die Neuaufstellung kurz (RESTART_HOLD_MS), bis angepfiffen wird. Clients, die mit Vorlauf hinter dem Server
 * laufen (3D), zeigen den Jubel damit erst nach dem sichtbaren Treffer.
 *
 * Die Engine rechnet im Gleichschritt mit der Anzeige: Was gezeigt wird, ist der aktuelle Zustand,
 * und jeder Eingriff (Taktik, Wechsel) wirkt ab dem nächsten Tick. Alle Clients bekommen denselben
 * Nachrichtenstrom ⇒ identische Partie für alle.
 */

export type PresenterMessage =
  | { t: 'frame'; s: Snapshot; scene: number }
  /** from = Index des ersten Ereignisses im Gesamtprotokoll (Client erkennt Duplikate und Lücken) */
  | { t: 'ev'; events: MatchEvent[]; from: number }
  | { t: 'skip'; from: number; to: number; scene: number }
  | { t: 'status'; status: 'running' | 'halftime' }
  | { t: 'done' };

const FRAME_EVERY = 2; // jeder 2. Tick ⇒ 10 Bilder je Sekunde
const HALFTIME_MS = 3000;
/**
 * Wiederanstoß nach einem Tor: Die Mannschaften stehen nach dem Schnitt aufgestellt, angepfiffen wird nach 2 s.
 * Zusammen mit der Unterbrechung der Engine dauert Tor → Wiederanstoß ≈ 7,5 s Echtzeit (Torjubel-Ton 7–8 s).
 * Gehalten wird an einem ruhenden Bild, nie im Torflug. Die Simulation (Ticks, Zufall, Spieluhr) bleibt unverändert.
 */
export const RESTART_HOLD_MS = 2000;

export interface PresenterOptions {
  /** bereits verstrichene Echtzeit (bei Wiederaufnahme) – nur für die Anzeige */
  startRealMs?: number;
}

export class Presenter {
  state: 'play' | 'pause' | 'done' = 'play';
  realMs: number;
  shownTick: number;
  /** wechselt bei Schnitten (Anstoß, Standard-Neuaufstellung, Wechsel), damit nicht über Neuaufstellungen interpoliert wird */
  scene = 0;
  lastFrame: Snapshot;
  readonly released: MatchEvent[] = [];
  private pauseMs = 0;
  private acc = 0;
  /** Tor gefallen, Wiederanstoß steht aus */
  private goalRestart = false;
  private holdMs = 0;
  /** gehaltene Wiederanstöße (für Messungen) */
  restartHolds = 0;
  private halftimeShown: boolean;

  constructor(private engine: MatchEngine, opts: PresenterOptions = {}) {
    this.realMs = opts.startRealMs ?? 0;
    this.shownTick = engine.tick;
    this.released.push(...engine.events);
    this.lastFrame = engine.snapshot();
    this.halftimeShown = engine.tick >= TICKS_PER_HALF;
  }

  private release(out: PresenterMessage[]): void {
    const ev = this.engine.events;
    if (ev.length > this.released.length) {
      const from = this.released.length;
      const fresh = ev.slice(from);
      this.released.push(...fresh);
      out.push({ t: 'ev', events: fresh, from });
    }
  }

  /** Echtzeit fortschreiben (ms, ggf. mit Testgeschwindigkeit skaliert). Liefert die zu sendenden Nachrichten. */
  advance(dtMs: number): PresenterMessage[] {
    const out: PresenterMessage[] = [];
    if (this.state === 'done') return out;
    this.realMs += dtMs;
    if (this.holdMs > 0) {
      this.holdMs -= dtMs;
      if (this.holdMs > 0) return out;
      this.holdMs = 0;
      this.acc = 0;
      this.release(out); // Pfiff: Wiederanstoß freigeben
      return out;
    }
    if (this.state === 'pause') {
      this.pauseMs -= dtMs;
      if (this.pauseMs > 0) return out;
      this.state = 'play';
      this.acc = 0;
      out.push({ t: 'status', status: 'running' });
      return out;
    }
    this.acc += dtMs;
    while (this.acc >= PLAYBACK_MS_PER_TICK) {
      this.acc -= PLAYBACK_MS_PER_TICK;
      const restartNow = this.goalRestart && this.engine.ticksToRestart === 1;
      this.engine.step();
      this.shownTick = this.engine.tick;
      if (this.engine.takeCut()) this.scene++;
      if (this.shownTick % FRAME_EVERY === 0 || this.engine.isFinished) {
        this.lastFrame = this.engine.snapshot();
        out.push({ t: 'frame', s: this.lastFrame, scene: this.scene });
      }
      if (restartNow && !this.engine.isFinished) {
        // Neuaufstellung zeigen, Pfiff (Ereignis) und Weiterspiel erst nach der Haltezeit
        this.goalRestart = false;
        if (this.shownTick % FRAME_EVERY !== 0) {
          this.lastFrame = this.engine.snapshot();
          out.push({ t: 'frame', s: this.lastFrame, scene: this.scene });
        }
        this.holdMs = RESTART_HOLD_MS;
        this.restartHolds++;
        return out;
      }
      const before = this.released.length;
      this.release(out);
      // Tor: Bild genau im Tor-Tick (Ball hinter der Linie), damit jeder Client den Treffer sieht – ohne Anhalten
      if (this.released.slice(before).some((e) => e.type === 'goal')) {
        this.goalRestart = true;
        if (this.shownTick % FRAME_EVERY !== 0) {
          this.lastFrame = this.engine.snapshot();
          out.push({ t: 'frame', s: this.lastFrame, scene: this.scene });
        }
      }
      if (this.engine.isFinished) {
        this.state = 'done';
        out.push({ t: 'done' });
        return out;
      }
      if (!this.halftimeShown && this.shownTick >= TICKS_PER_HALF) {
        this.halftimeShown = true;
        this.goalRestart = false; // Tor kurz vor der Pause: angepfiffen wird zur 2. Halbzeit
        this.scene++;
        this.lastFrame = this.engine.snapshot();
        out.push({ t: 'frame', s: this.lastFrame, scene: this.scene });
        out.push({ t: 'status', status: 'halftime' });
        this.state = 'pause';
        this.pauseMs = HALFTIME_MS;
        return out;
      }
    }
    return out;
  }
}
