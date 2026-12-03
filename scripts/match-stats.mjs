/**
 * Kennzahlen-Vergleich der Engine (Schüsse, aufs Tor, Tore, xG, Ecken, Paraden, Abpraller) über N Partien mit festen Seeds.
 * Aufruf: npm run build -w @fd/shared -w @fd/engine && node scripts/match-stats.mjs [N] [ovrHome] [ovrAway]
 */
import { simulate, buildTestTeam, MatchEngine } from '../packages/engine/dist/index.js';
const N = Number(process.argv[2] ?? 120);
const oh = Number(process.argv[3] ?? 80), oa = Number(process.argv[4] ?? 80);
const acc = { shots: 0, onTarget: 0, goals: 0, xg: 0, corners: 0, fouls: 0, passes: 0, saves: 0, chances: 0, woodwork: 0, homeWin: 0, draw: 0, awayWin: 0, rebound: 0, events: {} };
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const setup = { seed: `stat-${oh}-${oa}-${i}`, home: buildTestTeam(`sh${i}`, oh), away: buildTestTeam(`sa${i}`, oa), homeAdvantage: 0.01 };
  const e = new MatchEngine(setup);
  while (!e.isFinished) e.step();
  const r = e.result();
  for (const s of ['home', 'away']) {
    const st = r.stats[s];
    acc.shots += st.shots; acc.onTarget += st.shotsOnTarget; acc.goals += st.goals; acc.xg += st.xg; acc.corners += st.corners; acc.fouls += st.fouls; acc.passes += st.passes;
  }
  for (const ev of e.events) acc.events[ev.type] = (acc.events[ev.type] ?? 0) + 1;
  if (r.score[0] > r.score[1]) acc.homeWin++; else if (r.score[0] < r.score[1]) acc.awayWin++; else acc.draw++;
}
const per = (x) => +(x / N).toFixed(2);
const ev = Object.fromEntries(Object.entries(acc.events).sort().map(([k, v]) => [k, per(v)]));
console.log(JSON.stringify({ N, ovr: [oh, oa], shots: per(acc.shots), onTarget: per(acc.onTarget), goals: per(acc.goals), xg: per(acc.xg), corners: per(acc.corners), fouls: per(acc.fouls), passes: per(acc.passes),
  homeWin: +(acc.homeWin / N).toFixed(3), draw: +(acc.draw / N).toFixed(3), awayWin: +(acc.awayWin / N).toFixed(3), eventsPerMatch: ev, secPerMatch: +((Date.now() - t0) / 1000 / N).toFixed(3) }));
