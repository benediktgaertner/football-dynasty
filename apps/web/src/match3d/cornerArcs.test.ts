import { describe, expect, it } from 'vitest';
import { lineGeometry, PL, PW } from './stadium';

/** Die vier Eckviertelkreise (r = 1 m) müssen ins Spielfeld zeigen, nicht nach außen. */
describe('Eckviertelkreise', () => {
  it('liegen an allen vier Ecken innerhalb des Spielfelds', () => {
    const pos = lineGeometry().getAttribute('position');
    const corners: [number, number][] = [[0, 0], [0, PW], [PL, 0], [PL, PW]];
    for (const [cx, cy] of corners) {
      let inside = 0, outside = 0;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) + PL / 2, y = pos.getZ(i) + PW / 2;
        const d = Math.hypot(x - cx, y - cy);
        if (d < 0.8 || d > 1.2) continue; // nur Punkte auf dem Bogen, nicht die Seiten-/Torlinie
        const dx = x - cx, dy = y - cy;
        // Linienpunkte auf den Außenlinien selbst (|dx| oder |dy| ≈ 0) zählen nicht
        if (Math.abs(dx) < 0.1 || Math.abs(dy) < 0.1) continue;
        const inX = cx === 0 ? dx > 0 : dx < 0, inY = cy === 0 ? dy > 0 : dy < 0;
        if (inX && inY) inside++; else outside++;
      }
      expect(inside, `Ecke ${cx}/${cy}`).toBeGreaterThan(50);
      expect(outside, `Ecke ${cx}/${cy}`).toBe(0);
    }
  });
});
