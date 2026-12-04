/**
 * Prüfszenen für die 3D-Ansicht finden (Tor, Foul, Ecke je Eckfahne) – gleiche Teams wie der Prüfstand (e2e/localMatch.ts).
 * Aufruf: npm run build -w @fd/shared -w @fd/engine && node scripts/find-scenes.mjs [anzahlSeeds] [präfix]
 */
import { MatchEngine, buildTestTeam } from '../packages/engine/dist/index.js';
const N = Number(process.argv[2] ?? 10), prefix = process.argv[3] ?? 'm3d-';
for (let i = 1; i <= N; i++) {
  const seed = `${prefix}${i}`;
  const e = new MatchEngine({ seed, home: buildTestTeam(`h-${seed}`, 80), away: buildTestTeam(`a-${seed}`, 80), homeAdvantage: 0.01 });
  const out = { seed, goals: [], fouls: [], corners: [] };
  let seen = 0;
  const pendingCorner = [];
  while (!e.isFinished) {
    e.step();
    for (; seen < e.events.length; seen++) {
      const ev = e.events[seen];
      if (ev.type === 'goal') out.goals.push(`${ev.tick}${ev.side[0]}`);
      if (ev.type === 'foul') out.fouls.push(ev.tick);
      if (ev.type === 'corner') pendingCorner.push(ev.tick);
    }
    // Ecke: Ballposition kurz vor der Ausführung (Eckfahne)
    for (let k = pendingCorner.length - 1; k >= 0; k--) {
      if (e.tick === pendingCorner[k] + 30) {
        const s = e.snapshot(); const [bx, by] = s.ball;
        out.corners.push(`${pendingCorner[k]}:${bx < 52 ? 'L' : 'R'}${by < 34 ? 'o' : 'u'}`); // o = Gegengerade (fern), u = Kameraseite
        pendingCorner.splice(k, 1);
      }
    }
  }
  console.log(JSON.stringify({ ...out, fouls: out.fouls.slice(0, 6) }));
}
