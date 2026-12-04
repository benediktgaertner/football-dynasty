import { describe, expect, it } from 'vitest';
import { crowdPlan, regionSpans } from './crowdPlan';
import { resolveDesign, stadiumLayout } from './stadiumLayout';

const ASYM = { style: 'classic' as const, shape: 'open' as const, sides: { main: { h: 5, tiers: 2 }, back: { h: 1, tiers: 1 }, home: { h: 3 }, away: { on: false } } };
const box = stadiumLayout(resolveDesign({ shape: 'box' }), 30000);
const asym = stadiumLayout(resolveDesign(ASYM), 30000);

describe('Zuschauer im 3D-Stadion', () => {
  it('gezeichnete Fans = echte Zuschauerzahl (auch Ultras und Gästeblock eingerechnet)', () => {
    for (const fill of [0.12, 0.35, 0.6, 0.87]) {
      for (const L of [box, asym]) {
        const p = crowdPlan(L, fill, { capacity: 30000 });
        expect(Math.abs(p.occupied - p.attendance) / p.attendance).toBeLessThan(0.01);
        expect(p.attendance).toBe(Math.round(L.seats * fill));
      }
    }
  });

  it('Blöcke unterschiedlich dicht: Heimkurve voller als Oberränge, Streuung > 0; ausverkauft = alles voll', () => {
    const p = crowdPlan(box, 0.5, { capacity: 30000 });
    const fills = Object.values(p.sections);
    const home = fills.find((s) => s.id === 'home#0')!, upperBack = fills.find((s) => s.id.startsWith('back#') && !s.id.endsWith('#0'));
    expect(home.fill).toBeGreaterThan(upperBack?.fill ?? 0);
    expect(fills.every((s) => s.spread > 0)).toBe(true);
    const full = crowdPlan(box, 1, { capacity: 30000 });
    expect(full.soldOut).toBe(true);
    expect(Object.values(full.sections).every((s) => s.fill === 1 && s.spread === 0 && s.awayFill === 1)).toBe(true);
  });

  it('Gästeblock: in der Gästekurve; fehlt sie, auf der Gegengerade an der Gästeseite (Ersatzblock)', () => {
    const p = crowdPlan(box, 0.6, { capacity: 30000 });
    expect(p.away?.side).toBe('away');
    expect(p.away?.fallback).toBe(false);
    // rund 8 % der Zuschauer, höchstens 10 % der Kapazität
    expect(p.away!.seats).toBeGreaterThan(p.attendance * 0.06);
    expect(p.away!.seats * 0.92).toBeLessThanOrEqual(3000 * 1.02);
    const q = crowdPlan(asym, 0.35, { capacity: 30000 });
    expect(q.away?.side).toBe('back');
    expect(q.away?.fallback).toBe(true);
    expect(q.away!.span.f1).toBeGreaterThan(0.9); // Ende zur Gästeseite
  });

  it('Ultras in der Heimkurve (oder im Block der Gruppe), Heimblock mit Ersatz, wenn die Heimkurve fehlt', () => {
    const p = crowdPlan(box, 0.6, { capacity: 30000 });
    expect(p.ultras?.side).toBe('home');
    expect(p.home?.side).toBe('home');
    const main = crowdPlan(box, 0.6, { capacity: 30000, ultrasBlock: 'main_stand' });
    expect(main.ultras?.side).toBe('main');
    const noHome = stadiumLayout(resolveDesign({ shape: 'open', sides: { home: { on: false } } }), 30000);
    const r = crowdPlan(noHome, 0.6, { capacity: 30000 });
    expect(r.home?.fallback).toBe(true);
    expect(r.home?.side).toBe('back');
    expect(r.home!.span.f0).toBeLessThan(0.1); // Heimseite der Gegengerade
  });

  it('Choreo-Bereiche: Seiten und Ränge wie im 2D-Editor; fehlende Tribüne ⇒ Ersatzblock', () => {
    const p = crowdPlan(box, 0.6, { capacity: 30000 });
    const all = regionSpans(box, [{ side: 'W' }], p.home);
    expect(all.map((x) => x.section.id).sort()).toEqual(['home#0', 'home#1']);
    const lower = regionSpans(box, [{ side: 'W', tiers: ['lower'] }], p.home);
    expect(lower.map((x) => x.section.id)).toEqual(['home#0']);
    const part = regionSpans(box, [{ side: 'S', from: 0.22, to: 0.78 }], p.home);
    expect(part[0]!.span).toMatchObject({ f0: 0.22, f1: 0.78 });
    const missing = regionSpans(asym, [{ side: 'E' }], crowdPlan(asym, 0.6).home);
    expect(missing.length).toBe(1);
    expect(missing[0]!.fallback).toBe(true);
    expect(missing[0]!.section.side).toBe('home');
  });
});
