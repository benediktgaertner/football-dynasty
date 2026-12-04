import { describe, expect, it } from 'vitest';
import { LEAD_TICKS, RenderClock, Timeline, type Frame } from './timeline';
import type { Snapshot } from '../lib/matchClient';

/**
 * Renderuhr der 3D-Ansicht: gleichmäßiger Lauf auch bei gebündelt eintreffenden Bildern (langsames Gerät, Netz),
 * Vorlauf wird nur bei echten Pausen (Halbzeit, Haltezeit) abgebaut.
 */
const snap = (tick: number): Snapshot => ({ tick, minute: 0, clock: 0, score: [0, 0], ball: [tick * 0.1, 34, 0], players: [], possession: 'home', carrier: null } as unknown as Snapshot);

/** Server: 11 Ticks/s, Bild alle 2 Ticks; Client verarbeitet Nachrichten nur zwischen den Bildern (renderMs) */
function simulate(opts: { renderMs: number; jitterMs: number; pauseAtTick?: number; pauseMs?: number; seconds: number; tempo?: number; tempoAt?: Array<[number, number]> }) {
  const hist: Frame[] = [];
  const tl = new Timeline({ history: hist });
  const clock = new RenderClock();
  const msPerTick = 1000 / (11 * (opts.tempo ?? 1));
  const sent: Array<{ at: number; tick: number }> = [];
  let t = 0, tick = 0, pauseLeft = opts.pauseMs ?? 0;
  while (t < opts.seconds * 1000) {
    if (opts.pauseAtTick !== undefined && tick === opts.pauseAtTick && pauseLeft > 0) { t += msPerTick; pauseLeft -= msPerTick; continue; }
    const tp = (opts.tempoAt ?? []).filter(([s]) => t >= s * 1000).at(-1)?.[1] ?? (opts.tempo ?? 1);
    tick++; t += 1000 / (11 * tp);
    if (tick % 2 === 0) sent.push({ at: t, tick });
  }
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out: Array<{ now: number; T: number; latest: number }> = [];
  let i = 0;
  for (let now = 0; now < opts.seconds * 1000; now += opts.renderMs) {
    // Empfang: alles, was bis (jetzt − zufällige Verzögerung) gesendet wurde, kommt gebündelt an
    const lag = rnd() * opts.jitterMs;
    while (i < sent.length && sent[i]!.at + lag <= now) { hist.push({ at: now, s: snap(sent[i]!.tick), scene: 0 }); i++; }
    if (!hist.length) continue;
    tl.sync();
    out.push({ now, T: clock.update(now, tl), latest: tl.lastTick });
  }
  return out;
}

describe('Renderuhr (3D)', () => {
  it('läuft bei gebündeltem Empfang gleichmäßig weiter: kein Bild ohne Fortschritt, Vorlauf bleibt erhalten', () => {
    const r = simulate({ renderMs: 125, jitterMs: 90, seconds: 30 }).filter((x) => x.now > 3000);
    const expected = 125 * 0.011;
    const steps = r.slice(1).map((x, k) => x.T - r[k]!.T);
    const stalls = steps.filter((d) => d < expected * 0.35).length;
    expect(stalls).toBe(0);
    const lead = r.reduce((a, x) => a + (x.latest - x.T), 0) / r.length;
    // gebündelter Empfang: Bildzeit = Empfangszeit, ein Teil des Vorlaufs steckt in der Hochrechnung (≤ 2 Ticks)
    expect(lead).toBeGreaterThan(LEAD_TICKS - 4.5);
    expect(lead).toBeLessThan(LEAD_TICKS + 2);
  });

  it('bei 60 Bildern/s und gleichmäßigem Empfang: gleichmäßige Schritte', () => {
    const r = simulate({ renderMs: 1000 / 60, jitterMs: 15, seconds: 20 }).filter((x) => x.now > 3000);
    const steps = r.slice(1).map((x, k) => x.T - r[k]!.T);
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    expect(Math.min(...steps)).toBeGreaterThan(mean * 0.5);
    expect(Math.max(...steps)).toBeLessThan(mean * 1.6);
  });

  it('Tempo 4× auf langsamem Gerät (5 Bilder/s, Bilder kommen gebündelt): Darstellung hält mit dem Server Schritt', () => {
    const r = simulate({ renderMs: 200, jitterMs: 60, tempo: 4, seconds: 20 }).filter((x) => x.now > 4000);
    const a = r[0]!, b = r.at(-1)!;
    const shown = (b.T - a.T) / ((b.now - a.now) / 1000), server = (b.latest - a.latest) / ((b.now - a.now) / 1000);
    expect(server).toBeGreaterThan(40);
    expect(shown).toBeGreaterThan(server * 0.95);
    expect(Math.max(...r.map((x) => x.latest - x.T))).toBeLessThan(LEAD_TICKS + 12);
  });

  it('Tempowechsel 1× → 4× → 1× bei 5 Bildern/s: holt schnell auf, kein langes Stehen beim Verlangsamen', () => {
    const r = simulate({ renderMs: 200, jitterMs: 60, tempoAt: [[0, 1], [10, 4], [20, 1]], seconds: 32 }).filter((x) => x.now > 3000);
    const lag = r.map((x) => x.latest - x.T);
    let run = 0, worst = 0;
    for (let k = 1; k < r.length; k++) { if (r[k]!.T - r[k - 1]!.T < 0.05) { run += 200; worst = Math.max(worst, run); } else run = 0; }
    expect(Math.max(...lag)).toBeLessThan(LEAD_TICKS + 14);
    expect(lag[r.findIndex((x) => x.now >= 13000)]!).toBeLessThan(LEAD_TICKS + 4);
    expect(worst).toBeLessThanOrEqual(400);
  });

  it('Haltezeit auf langsamem Gerät (5 Bilder/s): das letzte Bild wird erreicht', () => {
    const r = simulate({ renderMs: 200, jitterMs: 60, pauseAtTick: 200, pauseMs: 2000, seconds: 25 });
    const inPause = r.filter((x) => x.latest === 200);
    expect(inPause.at(-1)!.T).toBeGreaterThan(199.4);
  });

  it('echte Pause des Servers (Haltezeit): Vorlauf wird abgebaut, das letzte Bild wird erreicht', () => {
    const r = simulate({ renderMs: 1000 / 60, jitterMs: 10, pauseAtTick: 200, pauseMs: 2000, seconds: 25 });
    const inPause = r.filter((x) => x.latest === 200);
    expect(inPause.length).toBeGreaterThan(60);
    expect(inPause.at(-1)!.T).toBeGreaterThan(199.4);
  });
});
