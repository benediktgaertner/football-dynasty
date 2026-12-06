import { describe, expect, it } from 'vitest';
import { MatchEngine, buildTestTeam } from '../src/index.js';
import { rollDist, rollFrac, rollRatio, rollVel } from '@fd/shared';

/**
 * Ballweg eines Passes (gemeinsames Modell @fd/shared ballPath): Der Fußkontakt legt Richtung und Tempo fest, danach
 * rollt der Ball mit Reibung auf seiner Linie, bis ihn jemand berührt. Eine neue Richtung entsteht nur durch einen Kontakt;
 * ein liegender Ball bewegt sich nicht von selbst (kein „Heranrollen“ zum Spieler).
 */
type Fl = { id: number; t0: number; t1: number; from: [number, number]; to: [number, number]; kind: string; by: string | null; r?: number } | null;
type X = { bx: number; by: number; flight: unknown; flightInfo: Fl; carrier: unknown; chase: unknown; deadBall: boolean };

function trace(seed: string, ticks: number) {
  const e = new MatchEngine({ seed, home: buildTestTeam(`${seed}h`, 72), away: buildTestTeam(`${seed}a`, 72), homeAdvantage: 0 });
  const x = e as unknown as X;
  const out: Array<{ tick: number; b: [number, number]; f: Fl; carrier: boolean; chase: boolean; dead: boolean; cut: boolean }> = [];
  for (let i = 0; i < ticks && !e.isFinished; i++) {
    e.step();
    out.push({ tick: e.tick, b: [x.bx, x.by], f: x.flight ? x.flightInfo : null, carrier: !!x.carrier, chase: !!x.chase, dead: x.deadBall, cut: e.takeCut() });
  }
  return out;
}
const PASS = new Set(['ground', 'through', 'lofted']);

describe('Ballweg-Modell', () => {
  it('Teilstück eines verzögerten Laufs hat wieder dieselbe Form (Abfangen = früher beendet)', () => {
    const m = { v0: 2.4, a: 0.12 };
    const k = 9, total = 14;
    const D = rollDist(m, total), Dk = rollDist(m, k);
    const r = rollRatio(m, 0, total), rk = rollRatio(m, 0, k);
    for (let j = 0; j <= k; j++) {
      // gleiche Position nach j Ticks: im ganzen Pass und im abgefangenen Teilstück
      expect(rollFrac(j / total, r) * D).toBeCloseTo(rollDist(m, j), 6);
      expect(rollFrac(j / k, rk) * Dk).toBeCloseTo(rollDist(m, j), 6);
    }
    expect(rollVel(m, 30)).toBe(0);
    expect(rollDist(m, 30)).toBeCloseTo(rollDist(m, 20), 6); // liegt nach dem Stillstand
  });
});

describe('Pässe in der Simulation', () => {
  const runs = ['pf-1', 'pf-2', 'pf-3'].map((s) => trace(s, 1800));

  it('Pass läuft nie rückwärts, wird nur langsamer und bleibt auf seiner Linie', () => {
    let checked = 0;
    for (const tr of runs) {
      for (let i = 2; i < tr.length; i++) {
        const a = tr[i - 2]!, b = tr[i - 1]!, c = tr[i]!;
        const f = c.f;
        if (!f || !PASS.has(f.kind) || b.f?.id !== f.id || a.f?.id !== f.id || c.cut) continue;
        const ux = f.to[0] - f.from[0], uy = f.to[1] - f.from[1], L = Math.hypot(ux, uy) || 1;
        const d1x = b.b[0] - a.b[0], d1y = b.b[1] - a.b[1], d2x = c.b[0] - b.b[0], d2y = c.b[1] - b.b[1];
        // vorwärts entlang der Passlinie, keine Querbewegung
        expect((d2x * ux + d2y * uy) / L).toBeGreaterThanOrEqual(-1e-9);
        // (Richtung aus den auf 0,1 m gerundeten Fluginfos: Winkelfehler bis ≈ 0,15 m / Passlänge)
        expect(Math.abs(d2x * uy - d2y * ux) / L).toBeLessThan(Math.hypot(d2x, d2y) * (0.15 / L) + 1e-6);
        // Tempo nimmt nicht zu (außer beim gerundeten Auslaufen am Boden)
        expect(Math.hypot(d2x, d2y)).toBeLessThanOrEqual(Math.hypot(d1x, d1y) + 1e-6);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('Weiterrollen ohne Kontakt (Empfänger verpasst): gleiche Richtung, gleiches Tempo an der Nahtstelle', () => {
    let seams = 0;
    for (const tr of runs) {
      for (let i = 2; i < tr.length - 1; i++) {
        // c: Tick, in dem der Pass endet und das Weiterrollen beginnt (c.b = Ende des Passes), d: erster Tick des Weiterrollens
        const a = tr[i - 2]!, b = tr[i - 1]!, c = tr[i]!, d = tr[i + 1]!;
        if (!c.f || c.f.by !== null || !b.f || b.f.id === c.f.id || !PASS.has(b.f.kind) || d.f?.id !== c.f.id) continue;
        const d1 = [c.b[0] - b.b[0], c.b[1] - b.b[1]], d2 = [d.b[0] - c.b[0], d.b[1] - c.b[1]];
        const l1 = Math.hypot(d1[0]!, d1[1]!), l2 = Math.hypot(d2[0]!, d2[1]!);
        if (l1 < 0.05) continue;
        const cos = (d1[0]! * d2[0]! + d1[1]! * d2[1]!) / (l1 * l2);
        expect(cos).toBeGreaterThan(0.999);
        // gleichmäßige Verzögerung über die Nahtstelle: Tempoabnahme je Tick wie davor
        const l0 = Math.hypot(b.b[0] - a.b[0], b.b[1] - a.b[1]);
        // (Verzögerung beim Weiterrollen auf ganze Ticks bis zum Stillstand gerundet: wenige cm/Tick)
        if (a.f?.id === b.f.id) expect(Math.abs((l1 - l2) - (l0 - l1))).toBeLessThan(0.04);
        expect(l2).toBeLessThanOrEqual(l1 + 1e-6);
        seams++;
      }
    }
    expect(seams).toBeGreaterThan(3);
  });

  it('Liegender Ball bewegt sich nicht von selbst (Spieler läuft hin, kein Heranrollen)', () => {
    let still = 0;
    for (const tr of runs) {
      for (let i = 1; i < tr.length; i++) {
        const p = tr[i - 1]!, c = tr[i]!;
        if (!p.chase || !c.chase || c.f || p.f || c.dead || c.cut) continue;
        expect(Math.hypot(c.b[0] - p.b[0], c.b[1] - p.b[1])).toBeLessThan(1e-9);
        still++;
      }
    }
    expect(still).toBeGreaterThan(20);
  });
});
