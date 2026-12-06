import { describe, expect, it } from 'vitest';
import { STADIUM_TYPES, sizeBand, stadiumTypeFor, typedDesign } from './stadiumTypes';
import { PITCH_GREENS, pitchProfile } from './pitchProfile';
import { resolveDesign, stadiumLayout } from './stadiumLayout';

describe('Stadiontypen', () => {
  it('20 Typen, je Größenklasse mehrere, eindeutige Namen und IDs', () => {
    expect(STADIUM_TYPES).toHaveLength(20);
    expect(new Set(STADIUM_TYPES.map((t) => t.id)).size).toBe(20);
    expect(new Set(STADIUM_TYPES.map((t) => t.name)).size).toBe(20);
    for (const b of ['klein', 'mittel', 'groß'] as const) expect(STADIUM_TYPES.filter((t) => t.band === b).length).toBeGreaterThanOrEqual(6);
  });
  it('Zuordnung nach Kapazität, stabil je Verein (bestehende Spielstände ohne Datenänderung)', () => {
    expect(sizeBand(8000)).toBe('klein');
    expect(sizeBand(30000)).toBe('mittel');
    expect(sizeBand(81000)).toBe('groß');
    const a = stadiumTypeFor('club-123', 30000, null), b = stadiumTypeFor('club-123', 30000, { style: 'modern' });
    expect(a.id).toBe(b.id);
    expect(a.band).toBe('mittel');
    expect(stadiumTypeFor('club-123', 81000, null).band).toBe('groß');
    // viele Vereine verteilen sich über die Typen der Klasse
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(stadiumTypeFor(`verein-${i}`, 60000, null).id);
    expect(seen.size).toBe(7);
  });
  it('im Editor gewählter Typ hat Vorrang', () => {
    expect(stadiumTypeFor('x', 10000, { type: 17 } as never).id).toBe(17);
  });
  it('Typ füllt nur, was der Verein nicht gesetzt hat; Plätze = Kapazität', () => {
    const t = STADIUM_TYPES.find((x) => x.id === 15)!;
    const d = resolveDesign(typedDesign(null, t));
    expect(d.shape).toBe(t.shape);
    expect(d.seat).toBe(t.seat);
    const own = resolveDesign(typedDesign({ shape: 'open', seat: '#123456', sides: { main: { on: true, h: 2, tiers: 1 } } }, t));
    expect(own.shape).toBe('open');
    expect(own.seat).toBe('#123456');
    expect(own.sides.main.h).toBe(2);
    expect(own.sides.back.h).toBe(t.sides.back);
    const lay = stadiumLayout(d, 81000);
    expect(Math.abs(lay.seats - 81000) / 81000).toBeLessThan(0.03);
  });
});

describe('Rasenprofil je Heimverein', () => {
  it('stabil aus der Vereins-ID, natürliche Grüntöne, ruhige Streifen', () => {
    const p = pitchProfile('club-a', null);
    expect(pitchProfile('club-a', { style: 'modern' })).toEqual(p);
    expect(PITCH_GREENS).toContain(p.grass);
    expect(p.stripe).toBeGreaterThanOrEqual(4.5);
    expect(p.contrast).toBeLessThanOrEqual(0.16);
    expect(p.derived).toBe(true);
  });
  it('Vereine mit demselben Stadiontyp bekommen unterschiedliche Plätze', () => {
    const byType = new Map<number, string[]>();
    for (let i = 0; i < 400; i++) { const id = `v-${i}`; const t = stadiumTypeFor(id, 30000, null).id; byType.set(t, [...(byType.get(t) ?? []), id]); }
    for (const ids of byType.values()) {
      const kinds = new Set(ids.map((id) => JSON.stringify(pitchProfile(id, null))));
      expect(kinds.size).toBeGreaterThan(Math.min(10, ids.length / 3));
    }
  });
  it('Einstellung im Stadioneditor hat Vorrang', () => {
    const p = pitchProfile('club-a', { grass: '#334455', mow: 'check' });
    expect(p.grass).toBe('#334455');
    expect(p.mow).toBe('check');
    expect(p.derived).toBe(false);
  });
});
