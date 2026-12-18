/**
 * Einstieg ab „Spiel starten“: Totale des eigenen Stadions mit Choreo, Einlauf aus dem Spielertunnel, Aufstellung zur
 * Hymne, Übergang in die Fernsehkamera und Anstoß.
 *
 * Alles ist eine reine Funktion der Einlaufzeit (Sekunden seit Einlaufbeginn) und der Gesamtdauer, die der Match-Server
 * vorgibt (Hymnenlänge bzw. 12 s). Damit sehen im Multiplayer alle Teilnehmer dasselbe Bild zur selben Zeit, und wer
 * später dazukommt, steigt direkt in der laufenden Phase ein. Ohne three.js (testbar).
 *
 * Platzkoordinaten wie im Spiel: x = Länge 0–105 (Heimtor bei x = 0), y = Breite 0–68, Haupttribüne bei y = 68.
 * Kamerapunkte: [x, y, Höhe].
 */
const PL = 105, PW = 68;

export type IntroPhase = 'totale' | 'tunnel' | 'line' | 'kickoff';
export interface IntroMember { id: string; side: 'home' | 'away'; keeper: boolean; shirt: number; referee?: boolean }
export interface IntroShot { pos: [number, number, number]; look: [number, number, number]; fov: number }
export interface IntroPose {
  x: number; y: number;
  /** Geschwindigkeit (m/s, Platzkoordinaten) */
  vx: number; vy: number;
  /** gewünschte Blickrichtung (Director-Konvention atan2(dx, dy)); null = aus der Bewegung */
  yaw: number | null;
  visible: boolean;
}
/** Choreo im Bild: Mitte des größten Choreo-Bereichs und Richtung der Tribüne (nach außen) */
export interface IntroFocus { x: number; y: number; h: number; nx: number; ny: number }

export interface IntroTimes {
  /** Ende der Totale, Ende des Einlaufs, Ende der Aufstellung, Gesamtdauer (s) */
  a: number; b: number; c: number; total: number;
  /** Gehtempo im Einlauf (m/s) */
  walk: number;
}

/** Tunnelmund (Mitte der Haupttribüne, Tribünenfront) und Aufstellungslinie (8 m vor der Seitenlinie) */
export const TUNNEL: [number, number] = [PL / 2, PW + 9];
export const LINE_Y = PW - 8;
const QUEUE_GAP = 1.7, SLOT_GAP = 0.92, LANE = 0.9, CORNER_R = 1.4;
/** Laufzeit zur Anstoßposition (Ende des Einstiegs) */
const KICKOFF_RUN = 1.6;

/** Phasen für eine Einlaufdauer (Server: 12 s ohne Hymne, sonst Hymnenlänge + 2,5 s) */
export function introTimes(totalMs: number): IntroTimes {
  const s = Math.max(6, totalMs / 1000);
  if (s >= 45) {
    const a = 7, b = a + 26;
    return { a, b, c: s - 6.5, total: s, walk: 1.45 };
  }
  // kurz: Totale, Einlauf aus dem Tunnel (Aufstellung nur, wenn Zeit bleibt), Übergang
  const a = Math.max(3, Math.min(7, s * 0.2));
  const e = Math.max(4.5, Math.min(6.5, s * 0.22));
  const b = Math.max(a + 3, s - e);
  return { a, b, c: b, total: s, walk: Math.min(1.9, 1.45 + Math.max(0, 30 - s) * 0.025) };
}

interface Path { pts: Array<[number, number]>; len: number[]; total: number }

function polyPath(raw: Array<[number, number]>): Path {
  // Ecken abrunden (Kreisbogen), damit die Gehrichtung nicht springt
  const pts: Array<[number, number]> = [raw[0]!];
  for (let i = 1; i < raw.length - 1; i++) {
    const a = raw[i - 1]!, b = raw[i]!, c = raw[i + 1]!;
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const r = Math.min(CORNER_R, l1 * 0.45, l2 * 0.45);
    if (r < 0.05) { pts.push(b); continue; }
    const p0: [number, number] = [b[0] + (a[0] - b[0]) * r / l1, b[1] + (a[1] - b[1]) * r / l1];
    const p1: [number, number] = [b[0] + (c[0] - b[0]) * r / l2, b[1] + (c[1] - b[1]) * r / l2];
    for (let k = 0; k <= 6; k++) {
      const u = k / 6;
      // quadratische Bézierkurve p0 → b → p1
      pts.push([(1 - u) * (1 - u) * p0[0] + 2 * u * (1 - u) * b[0] + u * u * p1[0], (1 - u) * (1 - u) * p0[1] + 2 * u * (1 - u) * b[1] + u * u * p1[1]]);
    }
  }
  pts.push(raw[raw.length - 1]!);
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return { pts, len, total: len[len.length - 1]! };
}

function along(p: Path, s: number, out: [number, number, number, number]): void {
  const d = Math.max(0, Math.min(p.total, s));
  let i = 1;
  while (i < p.pts.length - 1 && p.len[i]! < d) i++;
  const a = p.pts[i - 1]!, b = p.pts[i]!, seg = Math.max(1e-6, p.len[i]! - p.len[i - 1]!);
  const t = (d - p.len[i - 1]!) / seg;
  out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = (b[0] - a[0]) / seg; out[3] = (b[1] - a[1]) / seg;
}

/** Blick zum Anstoßpunkt (Director-Konvention atan2(dx, dy)) */
const yawToCenter = (x: number, y: number) => Math.atan2(PL / 2 - x, PW / 2 - y);
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export interface IntroOptions {
  /** Eröffnungskamera des Stadiontyps (Richtung/Höhe in Grad, Abstand × Stadiongröße) */
  opening: { yaw: number; pitch: number; dist: number };
  /** Tribünentiefe und -höhe (m) für die Totale */
  depth: number; height: number;
  choreo: IntroFocus | null;
  /** Tunnelmund des Stadions (Baukasten); fehlt er, die Standardlage TUNNEL */
  tunnel?: [number, number] | null;
}

export class IntroScript {
  readonly times: IntroTimes;
  private paths = new Map<string, { path: Path; member: IntroMember; queue: number }>();
  private readonly tmp: [number, number, number, number] = [0, 0, 0, 0];
  private readonly tmp2: [number, number, number, number] = [0, 0, 0, 0];
  /** Vorlauf: Weg, den die Spieler zu Beginn des Einlaufs schon zurückgelegt haben (kurzer Einlauf) */
  private readonly lead: number;
  /** Beginn des Gehens: langer Einlauf nach der Totale, kurzer schon während der Totale (noch im Tunnel) */
  private readonly walkStart: number;
  /** Tunnelmund (Platzkoordinaten) */
  private readonly tun: [number, number];

  constructor(totalMs: number, cast: readonly IntroMember[], private kickoff: (id: string) => [number, number] | null, private o: IntroOptions) {
    this.times = introTimes(totalMs);
    this.tun = o.tunnel ? [o.tunnel[0], Math.max(PW + 4, Math.min(PW + 14, o.tunnel[1]))] : TUNNEL;
    for (const side of ['home', 'away'] as const) {
      // Reihenfolge: Torwart hinter dem Kapitän (niedrigste Nummer vorn), sonst nach Rückennummer
      const team = cast.filter((m) => m.side === side && !m.referee).sort((p, q) => p.shirt - q.shirt);
      const gk = team.findIndex((m) => m.keeper);
      if (gk > 1) team.splice(1, 0, team.splice(gk, 1)[0]!);
      const n = team.length, sg = side === 'home' ? -1 : 1;
      const lane = this.tun[0] + sg * LANE;
      team.forEach((m, k) => {
        const slot = this.tun[0] + sg * (1.25 + (n - 1 - k) * SLOT_GAP);
        const raw: Array<[number, number]> = [[lane, this.tun[1] + 1.2 + k * QUEUE_GAP], [lane, LINE_Y], [slot, LINE_Y]];
        this.paths.set(m.id, { path: polyPath(raw), member: m, queue: k });
      });
    }
    // Schiedsrichter führt beide Mannschaften an: mittig vor den beiden Spitzen, steht in der Aufstellung zwischen den Reihen
    const ref = cast.find((m) => m.referee);
    if (ref) this.paths.set(ref.id, { path: polyPath([[this.tun[0], this.tun[1] + 1.2 - QUEUE_GAP], [this.tun[0], LINE_Y]]), member: ref, queue: -1 });
    const t = this.times;
    let longest = 0;
    for (const p of this.paths.values()) longest = Math.max(longest, p.path.total);
    // kurzer Einlauf: nicht vorspulen – die Spieler kommen sichtbar aus dem Tunnel, die Aufstellung entfällt
    const full = t.c > t.b + 1;
    this.walkStart = full ? t.a + 0.8 : Math.max(0, t.a - 2.5);
    this.lead = full ? Math.max(0, longest - t.walk * (t.b - this.walkStart)) : 0;
  }

  phase(t: number): IntroPhase {
    const s = this.times;
    return t < s.a ? 'totale' : t < s.b ? 'tunnel' : t < s.c ? 'line' : 'kickoff';
  }

  /** Spielerposition im Einstieg; false = Spieler nicht Teil des Einlaufs (Director nutzt dann das Serverbild) */
  pose(id: string, t: number, out: IntroPose): boolean {
    const e = this.paths.get(id);
    if (!e) return false;
    const s = this.times;
    const walked = (tt: number) => this.lead + s.walk * Math.max(0, tt - this.walkStart);
    // Abbremsen: die letzten 0,7 m weich auslaufen (Tempo fällt linear auf 0, kein Anhalten aus vollem Lauf)
    const D = 0.7, L = e.path.total;
    const brakeU = (d: number) => Math.max(0, Math.min(1, (d - (L - D)) / (2 * D)));
    const brake = (d: number) => { if (d <= L - D) return d; const u = brakeU(d); return L - D + 2 * D * (u - u * u / 2); };
    if (t < s.c) {
      const d0 = walked(Math.min(t, s.c)), d = brake(d0);
      along(e.path, d, this.tmp);
      const moving = t >= this.walkStart;
      const v = moving ? s.walk * (1 - brakeU(d0)) : 0;
      out.x = this.tmp[0]; out.y = this.tmp[1];
      out.vx = this.tmp[2] * v; out.vy = this.tmp[3] * v;
      // im Tunnel (hinter der Tribünenfront) unsichtbar; in der Reihe zur Haupttribüne gedreht
      out.visible = out.y < this.tun[1] + 0.25;
      out.yaw = d0 >= L + D - 0.05 ? 0 : null;
      return true;
    }
    // Übergang: harter Schnitt, Spieler schon fast am Platz (82 %), dann locker auf die Anstoßposition
    const ko = this.kickoff(id);
    const d0 = brake(walked(s.c)); along(e.path, d0, this.tmp2);
    const sx = this.tmp2[0], sy = this.tmp2[1];
    const tx = ko ? ko[0] : sx, ty = ko ? ko[1] : sy;
    const ax = mix(sx, tx, 0.82), ay = mix(sy, ty, 0.82);
    const run = Math.max(1, s.total - s.c - KICKOFF_RUN);
    const u = Math.max(0, Math.min(1, (t - s.c) / run));
    const k = smooth(u), dk = u > 0 && u < 1 ? 6 * u * (1 - u) / run : 0;
    out.x = mix(ax, tx, k); out.y = mix(ay, ty, k);
    out.vx = (tx - ax) * dk; out.vy = (ty - ay) * dk;
    out.visible = true;
    // am Platz: zum Gegner (Heim spielt nach +x)
    out.yaw = u >= 1 ? (e.member.referee ? yawToCenter(out.x, out.y) : e.member.side === 'home' ? Math.PI / 2 : -Math.PI / 2) : null;
    return true;
  }

  /** Spitze einer Mannschaft (für die Tunnelkamera) */
  private head(side: 'home' | 'away', t: number, out: [number, number]): void {
    for (const e of this.paths.values()) {
      if (e.member.side !== side || e.queue !== 0) continue;
      const p: IntroPose = { x: 0, y: 0, vx: 0, vy: 0, yaw: null, visible: true };
      this.pose(e.member.id, t, p);
      out[0] = p.x; out[1] = p.y;
      return;
    }
    out[0] = this.tun[0]; out[1] = this.tun[1];
  }

  /** Kamera des Einstiegs; tv = aktuelle Fernsehkamera (Ziel des Übergangs zum Anstoß) */
  shot(t: number, tv: IntroShot | null, out: IntroShot): IntroShot {
    const s = this.times;
    const ph = this.phase(t);
    if (ph === 'totale') {
      this.totale(t, out);
      if (this.o.choreo && s.a >= 4) {
        // zweite Hälfte der Totale: Gleitflug auf die Choreo (einige Sekunden ruhig im Bild)
        const w = smooth((t - s.a * 0.35) / (s.a * 0.3));
        if (w > 0) { const c = this.choreoShot(t, 34, { pos: [0, 0, 0], look: [0, 0, 0], fov: 0 }); blend(out, c, w); }
      }
      return out;
    }
    if (ph === 'tunnel') {
      const u = t - s.a;
      const head: [number, number] = [0, 0];
      this.head('home', t, head);
      // B1: flach am Spielfeldrand, Blick in den Tunnel, folgt der Spitze
      const hx = Math.min(this.tun[0], head[0]), hy = Math.min(this.tun[1], head[1]);
      const b1: IntroShot = {
        pos: [this.tun[0] - 8.5 - u * 0.15, PW - 3.5, 2.1],
        look: [mix(this.tun[0], hx, 0.8), mix(this.tun[1] - 2, hy, 0.85), 1.35],
        fov: 34,
      };
      const lineReady = s.c > s.b + 1;
      if (!lineReady) { copy(out, b1); return out; }
      // B2: vor der entstehenden Reihe, Haupttribüne im Hintergrund
      const b2: IntroShot = { pos: [this.tun[0], LINE_Y - 13 + Math.min(3, u * 0.08), 3.2], look: [this.tun[0], LINE_Y + 2.5, 1.5], fov: 44 };
      copy(out, b1);
      blend(out, b2, smooth((u - (s.b - s.a) * 0.55) / 3));
      return out;
    }
    if (ph === 'line') {
      // Aufstellung zur Hymne: Kamerafahrten an den Reihen entlang, dazwischen Choreo und Totale (harte Schnitte)
      const u = t - s.b, k = Math.floor(u / 9), f = (u - k * 9) / 9;
      switch (k % 4) {
        // Fahrt an den Gesichtern entlang (Kamera zwischen Reihe und Haupttribüne, die Spieler blicken zur Tribüne)
        case 0: { const x = mix(this.tun[0] - 12, this.tun[0] - 1, f); out.pos = [x, LINE_Y + 4.6, 1.75]; out.look = [x + 1.8, LINE_Y, 1.45]; out.fov = 32; break; }
        case 1: if (this.o.choreo) { this.choreoShot(t, 26, out); break; } this.totale(t, out); break;
        case 2: { const x = mix(this.tun[0] + 12, this.tun[0] + 1, f); out.pos = [x, LINE_Y + 4.6, 1.75]; out.look = [x - 1.8, LINE_Y, 1.45]; out.fov = 32; break; }
        // beide Reihen von der Haupttribüne, dahinter Spielfeld und Gegengerade
        default: { out.pos = [this.tun[0] - 14 + f * 5, PW + 2, 8]; out.look = [this.tun[0], LINE_Y - 3, 1.2]; out.fov = 42; }
      }
      return out;
    }
    // Übergang: Weitwinkel von der Haupttribüne, Spieler laufen auf ihre Positionen, weich in die Fernsehkamera
    const u = t - s.c, E = s.total - s.c;
    const wide: IntroShot = { pos: [PL / 2 - 6 + u * 1.2, PW + 46, 30], look: [PL / 2, PW / 2 - 2, 0], fov: 46 };
    copy(out, wide);
    if (tv) blend(out, tv, smooth((u - (E - 2.6)) / 2.6));
    return out;
  }

  /**
   * Totale: Luftbild schräg über dem Stadion (Richtung und Neigung je Stadiontyp), Blick in die Schüssel – Rasen,
   * Ränge und Fans der Gegenseite im Bild, die nahe Tribüne nur mit Dach/Oberkante am unteren Rand. Langsamer Bogen.
   */
  private totale(t: number, out: IntroShot): IntroShot {
    const op = this.o.opening;
    const R = PL / 2 + this.o.depth;
    const D = op.dist * R * 1.12 + this.o.height * 0.5;
    const yaw = ((op.yaw + 7 * (t / Math.max(1, this.times.a))) * Math.PI) / 180;
    const pit = (Math.max(36, Math.min(50, op.pitch + 12)) * Math.PI) / 180;
    const sx = Math.sin(yaw), sy = Math.cos(yaw);
    out.pos = [PL / 2 + sx * Math.cos(pit) * D, PW / 2 + sy * Math.cos(pit) * D, Math.sin(pit) * D];
    // Blickpunkt etwas jenseits der Mitte: Gegenseite höher im Bild
    const off = 0.18 * R;
    out.look = [PL / 2 - sx * off, PW / 2 - sy * off, 4];
    out.fov = 46;
    return out;
  }

  private choreoShot(t: number, fov: number, out: IntroShot): IntroShot {
    const c = this.o.choreo!;
    // gegenüber der Choreo, erhöht, leichtes Gleiten
    const dist = 70 + this.o.depth * 0.4, drift = Math.sin(t * 0.07) * 4;
    out.pos = [c.x - c.nx * dist + c.ny * drift, c.y - c.ny * dist - c.nx * drift, 18 + c.h * 0.5];
    out.look = [c.x, c.y, c.h];
    out.fov = fov;
    return out;
  }
}

function copy(o: IntroShot, a: IntroShot): void {
  o.pos = [a.pos[0], a.pos[1], a.pos[2]]; o.look = [a.look[0], a.look[1], a.look[2]]; o.fov = a.fov;
}
function blend(o: IntroShot, b: IntroShot, w: number): void {
  if (w <= 0) return;
  const k = Math.min(1, w);
  o.pos = [mix(o.pos[0], b.pos[0], k), mix(o.pos[1], b.pos[1], k), mix(o.pos[2], b.pos[2], k)];
  o.look = [mix(o.look[0], b.look[0], k), mix(o.look[1], b.look[1], k), mix(o.look[2], b.look[2], k)];
  o.fov = mix(o.fov, b.fov, k);
}
