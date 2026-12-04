import { describe, expect, it } from 'vitest';
import { autoTiers, resolveDesign, stadiumLayout, toStoredDesign } from './stadiumLayout';

const ASYM = { style: 'classic' as const, shape: 'open' as const, sides: { main: { h: 5, tiers: 2 }, back: { h: 1, tiers: 1 }, home: { h: 3 }, away: { on: false } } };

describe('Stadionbau aus Design und Kapazität', () => {
  it('gezeichnete Sitze entsprechen der Kapazität (kein Zusatzplatz durch das Design)', () => {
    for (const cap of [8000, 15000, 25000, 45000, 80000]) {
      for (const shape of ['bowl', 'box', 'open'] as const) {
        const l = stadiumLayout(resolveDesign({ shape }), cap);
        expect(Math.abs(l.seats - cap) / cap).toBeLessThan(0.03);
      }
      const a = stadiumLayout(resolveDesign(ASYM), cap);
      expect(Math.abs(a.seats - cap) / cap).toBeLessThan(0.03);
    }
  });

  it('Ausbau macht die Tribünen sichtbar größer', () => {
    const d = resolveDesign({ shape: 'box' });
    const small = stadiumLayout(d, 20000), big = stadiumLayout(d, 25000);
    expect(big.rows.main).toBeGreaterThan(small.rows.main);
    expect(big.height).toBeGreaterThan(small.height);
  });

  it('asymmetrisch: hohe Haupttribüne, niedrige Gegengerade, eine Kurve, offene Ecken', () => {
    const l = stadiumLayout(resolveDesign(ASYM), 30000);
    expect(l.rows.main).toBeGreaterThan(l.rows.back * 2.5);
    expect(l.rows.away).toBe(0);
    expect(l.tiers.main).toBe(2);
    expect(l.tiers.back).toBe(1);
    expect(l.sections.some((s) => s.corner)).toBe(false);
    expect(l.sections.some((s) => s.side === 'away')).toBe(false);
    expect(l.added).toEqual([]);
  });

  it('reichen die Seiten nicht für die Kapazität, wird eine Seite ergänzt (Plätze bleiben sichtbar)', () => {
    const l = stadiumLayout(resolveDesign(ASYM), 80000);
    expect(l.added).toEqual(['away']);
    expect(l.rows.away).toBeGreaterThan(0);
    const one = stadiumLayout(resolveDesign({ sides: { back: { on: false }, home: { on: false }, away: { on: false } } }), 60000);
    expect(one.added.length).toBeGreaterThan(0);
    expect(Math.abs(one.seats - 60000) / 60000).toBeLessThan(0.03);
  });

  it('Arena: Ecken nur zwischen zwei vorhandenen Seiten', () => {
    const full = stadiumLayout(resolveDesign({ shape: 'bowl' }), 40000);
    expect(new Set(full.sections.filter((s) => s.corner).map((s) => s.side)).size).toBe(4);
    const noAway = stadiumLayout(resolveDesign({ shape: 'bowl', sides: { away: { on: false } } }), 40000);
    expect(noAway.sections.filter((s) => s.corner).every((s) => !s.side.includes('away'))).toBe(true);
    expect(new Set(noAway.sections.filter((s) => s.corner).map((s) => s.side)).size).toBe(2);
  });

  it('Tribünenfronten halten Abstand für die Eckkamera (≥ 8,5 m hinter der Fahne)', () => {
    for (const shape of ['bowl', 'box', 'open'] as const) {
      const l = stadiumLayout(resolveDesign({ shape }), 80000);
      for (const s of l.sections) for (const p of s.path) {
        const dx = Math.max(0, -p[0], p[0] - 105), dy = Math.max(0, -p[1], p[1] - 68);
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(8.9);
      }
    }
  });

  it('alte Designs: Form und Höhen aus dem Stil, Farben bleiben', () => {
    const old = resolveDesign({ style: 'traditional', stand: '#334455', seat: '#aa0000', accent: '#ffcc00', club_colors: false, roof: true });
    expect(old.shape).toBe('open');
    expect(old.sides.main.h).toBeGreaterThan(old.sides.home.h);
    expect(old.stand).toBe('#334455');
    expect(resolveDesign({ style: 'arena' }).shape).toBe('bowl');
    expect(resolveDesign({ style: 'modern' }).shape).toBe('box');
    expect(resolveDesign(null).mow).toBe('cross');
    // Ränge automatisch nach Größe
    expect(autoTiers(15000)).toBe(1);
    expect(autoTiers(30000)).toBe(2);
    expect(autoTiers(60000)).toBe(3);
  });

  it('Speicherform enthält nur erlaubte Schlüssel und bleibt stabil', () => {
    const r = resolveDesign({ ...ASYM, net2: '#c8102e', mow: 'check' });
    const st = toStoredDesign(r);
    expect(Object.keys(st).sort()).toEqual(['accent', 'club_colors', 'grass', 'lines', 'mow', 'net', 'net2', 'roof', 'seat', 'shape', 'sides', 'stand', 'style']);
    expect(toStoredDesign(resolveDesign(st))).toEqual(st);
    expect(toStoredDesign(resolveDesign({})).net2).toBeUndefined();
  });

  it('mindestens eine Tribüne bleibt stehen', () => {
    const r = resolveDesign({ sides: { main: { on: false }, back: { on: false }, home: { on: false }, away: { on: false } } });
    expect(r.sides.main.on).toBe(true);
  });
});
