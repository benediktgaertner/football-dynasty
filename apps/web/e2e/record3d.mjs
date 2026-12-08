/**
 * Aufnahme der 3D-Ansicht Bild für Bild (nur Dev-Server, `npm run dev -w @fd/web -- --port 5199`).
 * Lokaler Match mit Engine + Presenter des Match-Servers auf eigener Uhr: jedes Bild wird zu einer festen Zeit
 * gerendert – flüssiges Video und exakte Messwerte unabhängig von der Bildrate des Rechners.
 *
 *   node e2e/record3d.mjs --seed m3d-1 --start 120 --dur 14000 --fps 30 --out /tmp/goal [--tempo 2] [--tempoAt 5000:1]
 *        [--cam tv] [--w 1280] [--h 720] [--every 1] [--video goal.mp4] [--gait] [--nofootlock] [--intro 60000] [--tape band.json]
 *
 * Ausgabe: <out>/f_00000.png …, <out>/trace.json (je Bild: Uhr, gezeigter Tick, neuester Tick, Ball, Modus, Kamera,
 * Abblendung), optional ein MP4 (ffmpeg). Mit --gait zusätzlich gait.json (Sprintwechsel, Schrittfrequenz/-länge,
 * Rutschen des Standfußes je Tempo-Klasse). Mit --intro <ms> beginnt die Aufnahme mit dem Einstieg wie nach
 * „Spiel starten“ (Totale, Choreo, Einlauf, Aufstellung, Übergang; Anpfiff nach <ms>). Mit --tape spielt die Ansicht
 * aufgezeichnete Serverbilder ab (gleicher Ablauf für Vorher/Nachher-Vergleiche der Darstellung).
 */
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const seed = arg('seed', 'm3d-1'), start = arg('start', '0'), dur = Number(arg('dur', '10000')), fps = Number(arg('fps', '30'));
const out = arg('out', '/tmp/rec3d'), W = Number(arg('w', '1280')), H = Number(arg('h', '720')), cam = arg('cam', 'tv');
const tempo = Number(arg('tempo', '1')), every = Number(arg('every', '1')), video = arg('video', null), extra = arg('params', '');
const tempoAt = (arg('tempoAt', '') || '').split(',').filter(Boolean).map((x) => x.split(':').map(Number));
const base = arg('base', 'http://127.0.0.1:5199');
mkdirSync(out, { recursive: true });

const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
const tapeFile = arg('tape', null);
if (tapeFile) await p.route('**/__tape.json', (r) => r.fulfill({ path: tapeFile, contentType: 'application/json' }));
await p.goto(`${base}/e2e/m3d.html?view=match&seed=${encodeURIComponent(seed)}&start=${tapeFile ? 0 : start}${tapeFile ? '&tape=/__tape.json' : ''}&tempo=${tempo}&rec=1&hud=0&cam=${cam}&w=${W}&h=${H}${extra ? `&${extra}` : ''}`);
await p.waitForFunction(() => window.__m3d?.rec && window.__m3d.handle.current, null, { timeout: 60000 });
// Aufwärmen: Modelle laden, Uhr läuft, Partie steht (pausiert)
await p.evaluate(() => { window.__m3d.lm.source.paused = true; });
for (let i = 0; i < 600; i++) {
  const ok = await p.evaluate(() => { const m = window.__m3d; m.rec.step(50); const h = m.handle.current; return h.stats.players >= 22 || (h.probe.latest > 0 && document.querySelector('[data-testid=match-3d-canvas]') && h.stats.drawCalls > 60); });
  if (ok) break;
  await p.waitForTimeout(50);
}
const introMs = Number(arg('intro', '0'));
if (introMs > 0) await p.evaluate((ms) => { const m = window.__m3d; m.rec.step(1500); m.startIntro(ms); }, introMs);
else await p.evaluate(() => { const m = window.__m3d; m.rec.step(1500); m.lm.source.paused = false; m.lm.pump(); });
// --nofootlock: Standfuß-Fixierung aus (Vergleich vorher/nachher)
if (process.argv.includes('--nofootlock')) await p.evaluate(() => { window.__m3d.handle.current.debug.director.footLock = false; });
const gait = process.argv.includes('--gait');
if (gait) await p.evaluate(() => { window.__m3d.handle.current.debug.director.probe = { frames: 0, sprintEntries: 0, playerSec: 0, shortSprints: 0, slip: [[0, 0], [0, 0], [0, 0]], cadence: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] }; });
const trace = [];
const frames = Math.round((dur / 1000) * fps);
const raf = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
let n = 0;
for (let i = 0; i < frames; i++) {
  const t = (i * 1000) / fps;
  for (const [at, v] of tempoAt) if (Math.abs(at - t) < 500 / fps) await p.evaluate((v) => { window.__m3d.lm.source.tempo = v; }, v);
  await p.evaluate((ms) => window.__m3d.rec.step(ms), 1000 / fps);
  await raf();
  const s = await p.evaluate(() => { const m = window.__m3d, h = m.handle.current, pr = h.probe; return { tick: +h.tick.toFixed(2), latest: pr.latest, ball: pr.ball.map((x) => +x.toFixed(2)), mode: pr.mode, cam: pr.cam.map((x) => +x.toFixed(1)), fade: +pr.fade.toFixed(2), step: +(pr.step ?? 0).toFixed(2), who: pr.stepId ?? null, cut: pr.cut ?? null, cuts: h.stats.cuts, ballCuts: h.stats.ballCuts, intro: pr.intro ? pr.intro.phase : null, it: pr.intro ? +pr.intro.t.toFixed(2) : null, net: pr.net ?? null, pr: h.stats.pixelRatio ?? null, buf: h.stats.buffer ?? null, status: m.lm.status, ev: m.lm.events.length }; });
  trace.push({ t: +t.toFixed(1), ...s });
  if (i % every === 0) await p.screenshot({ path: `${out}/f_${String(n++).padStart(5, '0')}.png` });
  if (i > 0 && i % 500 === 0) console.log('Bild', i, 'von', frames);
}
writeFileSync(`${out}/trace.json`, JSON.stringify(trace));
if (gait) {
  const g = await p.evaluate(() => window.__m3d.handle.current.debug.director.probe);
  const cls = ['<3 m/s', '3–6 m/s', '>6 m/s'];
  const res = {
    playerMin: +(g.playerSec / 60).toFixed(1),
    sprintEntriesPerPlayerMin: +(g.sprintEntries / (g.playerSec / 60)).toFixed(2),
    shortSprintShare: +(g.shortSprints / Math.max(1, g.sprintEntries)).toFixed(2),
    slip: Object.fromEntries(g.slip.map(([s, n], i) => [cls[i], +(s / Math.max(1, n)).toFixed(2)])),
    cadence: Object.fromEntries(g.cadence.map(([f, l, n], i) => [cls[i], { stepsPerSec: +(f / Math.max(1, n)).toFixed(2), strideM: +(l / Math.max(1, n)).toFixed(2), n }])),
  };
  writeFileSync(`${out}/gait.json`, JSON.stringify(res, null, 1));
  console.log('gait', JSON.stringify(res));
}
const events = await p.evaluate(() => window.__m3d.lm.events.map((e) => ({ tick: e.tick, type: e.type, side: e.side, playerId: e.playerId, otherId: e.otherId })));
writeFileSync(`${out}/events.json`, JSON.stringify(events));
await b.close();
if (video) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps / every), '-i', `${out}/f_%05d.png`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'veryfast', video]);
  console.log('video', video);
}
console.log('frames', n, 'trace', trace.length);
