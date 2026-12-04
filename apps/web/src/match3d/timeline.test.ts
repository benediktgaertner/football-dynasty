import { describe, expect, it } from 'vitest';
import { LEAD_TICKS, RenderClock, Timeline, type Frame } from './timeline';
import type { Snapshot } from '../lib/matchClient';

/**
 * Renderuhr der 3D-Ansicht: gleichmäßiger Lauf auch bei gebündelt eintreffenden Bildern (langsames Gerät, Netz),
 * Vorlauf wird nur bei echten Pausen (Halbzeit, Haltezeit) abgebaut.
 */
const snap = (tick: number): Snapshot => ({ tick, minute: 0, clock: 0, score: [0, 0], ball: [tick * 0.1, 34, 0], players: [], possession: 'home', carrier: null } as unknown as Snapshot);

/** Server: 11 Ticks/s, Bild alle 2 Ticks; Client verarbeitet Nachrichten nur zwischen den Bildern (renderMs) */
function simulate(opts: { renderMs: number; jitterMs: number; pauseAtTick?: number; pauseMs?: number; seconds: number }) {
  const hist: Frame[] = [];
  const tl = new Timeline({ history: hist });
  const clock = new RenderClock();
  const msPerTick = 1000 / 11;
  const sent: Array<{ at: number; tick: number }> = [];
  let t = 0, tick = 0, pauseLeft = opts.pauseMs ?? 0;
  while (t < opts.seconds * 1000) {
    if (opts.pauseAtTick !== undefined && tick === opts.pauseAtTick && pauseLeft > 0) { t += msPerTick; pauseLeft -= msPerTick; continue; }
    tick++; t += msPerTick;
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

  it('echte Pause des Servers (Haltezeit): Vorlauf wird abgebaut, das letzte Bild wird erreicht', () => {
    const r = simulate({ renderMs: 1000 / 60, jitterMs: 10, pauseAtTick: 200, pauseMs: 2000, seconds: 25 });
    const inPause = r.filter((x) => x.latest === 200);
    expect(inPause.length).toBeGreaterThan(60);
    expect(inPause.at(-1)!.T).toBeGreaterThan(199.4);
  });
});
