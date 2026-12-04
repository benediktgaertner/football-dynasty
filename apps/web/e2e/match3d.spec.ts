import { expect, test, type Page } from '@playwright/test';

/**
 * Spielbild der Match-Seite (MatchStage) gegen den echten Match-Server: Start in der 3D-TV-Ansicht,
 * „Simulation“ ⇄ „3D ansehen“ ohne Zustandsverlust, Tempo gegen die KI sofort, zwischen zwei Managern
 * nur gemeinsam schneller; beide Manager sehen denselben Spielstand im Gleichlauf.
 * Messwerte (Bildrate, Tick-Rate) werden ausgegeben – im Container nur Software-Rendering (SwiftShader).
 */
const SERVER = 'ws://127.0.0.1:8791/match';
let run = 0;
function fx(name: string) { run++; return `${name}#${Date.now()}-${run}`; }

async function open(page: Page, fixture: string, token = 'token-home-xxxx') {
  await page.goto(`/e2e/harness.html?fixture=${encodeURIComponent(fixture)}&token=${token}&server=${encodeURIComponent(SERVER)}&stage=1`);
  await page.waitForFunction(() => !!(window as any).__fd?.state().status);
}
const st = (p: Page) => p.evaluate(() => (window as any).__fd.state());
const v3 = (p: Page) => p.evaluate(() => (window as any).__fd.view3d());
async function kickoff(page: Page) {
  await page.waitForFunction(() => { const s = (window as any).__fd.state(); return s.status === 'waiting' && !!s.walkoutEndsAt; });
  await page.getByTestId('skip-walkout').click();
}
async function running(page: Page) {
  await page.waitForFunction(() => (window as any).__fd.state().status === 'running', null, { timeout: 8000 });
}
async function ready3d(page: Page) {
  await expect(page.getByTestId('match-3d-canvas')).toHaveCount(1);
  await page.waitForFunction(() => ((window as any).__fd.view3d()?.players ?? 0) >= 22, null, { timeout: 90_000 });
}
/** Tick-Rate (Ticks/s) über ms: Server-Uhr und gezeigtes 3D-Bild */
async function rates(page: Page, ms: number) {
  const [s0, v0, t0] = [await st(page), await v3(page), Date.now()];
  await page.waitForTimeout(ms);
  const [s1, v1, t1] = [await st(page), await v3(page), Date.now()];
  const sec = (t1 - t0) / 1000;
  return { server: (s1.tick - s0.tick) / sec, shown: v0 && v1 ? (v1.tick - v0.tick) / sec : null, lag: v1 ? s1.tick - v1.tick : null, fps: v1?.fps ?? null };
}

test.describe('3D-Ansicht & Tempo', () => {
  test.setTimeout(180_000);

  test('gegen die KI: Start in 3D, Simulation ⇄ 3D ohne Zustandsverlust, Tempo sofort und im Gleichlauf', async ({ page }) => {
    await open(page, fx('home-noanthem-ai'));
    await kickoff(page);
    await running(page);
    // Start in der 3D-TV-Ansicht mit allen 22 Spielern
    await ready3d(page);
    await expect(page.getByTestId('view-toggle')).toHaveText(/Simulation/);
    const r1 = await rates(page, 3000);
    console.log('[3D 1×]', JSON.stringify(r1));
    expect(r1.server).toBeGreaterThan(7); // Echtzeit: 10 Ticks/s (Regie-Sprünge nur nach oben)
    expect(r1.shown!).toBeGreaterThan(6);
    expect(r1.lag!).toBeLessThan(20); // Bild läuft knapp hinter dem Server (Vorlauf für Ausholbewegungen)

    // Simulation (2D): gleicher Spielstand, Ticker und Uhr laufen weiter
    const before = await st(page);
    await page.getByTestId('view-toggle').click();
    await expect(page.getByTestId('match-3d-canvas')).toHaveCount(0);
    await page.waitForFunction(() => (window as any).__fd.pitch()?.mode === 'play', null, { timeout: 5000 });
    const mid = await st(page);
    expect(mid.tick).toBeGreaterThanOrEqual(before.tick);
    expect(mid.events.slice(0, before.events.length)).toEqual(before.events);
    expect(mid.score[0]).toBeGreaterThanOrEqual(before.score[0]);
    await expect(page.getByTestId('view-toggle')).toHaveText(/3D ansehen/);
    // Tempo in der Simulation: gegen die KI sofort
    await page.getByTestId('tempo-4').click();
    await page.waitForFunction(() => (window as any).__fd.state().tempo.value === 4, null, { timeout: 2000 });
    const r4s = await rates(page, 2000);
    console.log('[2D 4×]', JSON.stringify(r4s));
    expect(r4s.server).toBeGreaterThan(28);

    // zurück in 3D: Bild folgt dem 4×-Tempo
    await page.getByTestId('view-toggle').click();
    await ready3d(page);
    await page.waitForTimeout(1500);
    const r4 = await rates(page, 3000);
    console.log('[3D 4×]', JSON.stringify(r4));
    expect(r4.server).toBeGreaterThan(28);
    expect(r4.shown!).toBeGreaterThan(r4.server * 0.75);
    expect(r4.lag!).toBeLessThan(40);
    await page.getByTestId('tempo-2').click();
    await page.waitForFunction(() => (window as any).__fd.state().tempo.value === 2, null, { timeout: 2000 });
    await page.waitForTimeout(1500);
    const r2 = await rates(page, 3000);
    console.log('[3D 2×]', JSON.stringify(r2));
    expect(r2.server).toBeGreaterThan(14);
    expect(r2.shown!).toBeGreaterThan(r2.server * 0.75);
    await page.getByTestId('tempo-1').click();
    await page.waitForFunction(() => (window as any).__fd.state().tempo.value === 1, null, { timeout: 2000 });
  });

  test('zwei Manager: gleicher Spielstand im Gleichlauf, schneller nur gemeinsam, langsamer sofort, Ansicht lokal', async ({ browser }) => {
    const f = fx('mp-anthem');
    const home = await (await browser.newContext()).newPage();
    const away = await (await browser.newContext()).newPage();
    await open(home, f, 'token-home-xxxx');
    await open(away, f, 'token-away-xxxx');
    await kickoff(home); await kickoff(away);
    await running(home); await running(away);
    await ready3d(home); await ready3d(away);
    await home.waitForTimeout(1500);
    // Gleichlauf: Server-Uhr und gezeigtes 3D-Bild beider Manager
    const [sh, sa, vh, va] = [await st(home), await st(away), await v3(home), await v3(away)];
    console.log('[sync]', JSON.stringify({ server: [sh.tick, sa.tick], shown: [vh.tick, va.tick], fps: [vh.fps, va.fps] }));
    expect(Math.abs(sh.tick - sa.tick)).toBeLessThan(10);
    expect(Math.abs(vh.tick - va.tick)).toBeLessThan(15);
    expect(sh.score).toEqual(sa.score);

    // Heim möchte 4× – ohne Zustimmung bleibt es bei 1×
    await home.getByTestId('tempo-4').click();
    await expect(home.getByText('4× – wartet auf den Gegner')).toBeVisible({ timeout: 3000 });
    await home.waitForTimeout(1200);
    expect((await st(home)).tempo.value).toBe(1);
    expect((await st(away)).tempo.value).toBe(1);
    // Gast sieht den Wunsch und stimmt zu ⇒ beide 4×
    await expect(away.getByTestId('tempo-accept')).toHaveText(/Gegner möchte 4×/, { timeout: 3000 });
    await away.getByTestId('tempo-accept').click();
    await home.waitForFunction(() => (window as any).__fd.state().tempo.value === 4, null, { timeout: 3000 });
    await away.waitForFunction(() => (window as any).__fd.state().tempo.value === 4, null, { timeout: 3000 });
    await home.waitForTimeout(1500);
    const [rh, ra] = await Promise.all([rates(home, 2500), rates(away, 2500)]);
    console.log('[mp 4×]', JSON.stringify({ home: rh, away: ra }));
    expect(rh.server).toBeGreaterThan(28);
    expect(ra.server).toBeGreaterThan(28);
    const [vh4, va4] = [await v3(home), await v3(away)];
    expect(Math.abs(vh4.tick - va4.tick)).toBeLessThan(40);

    // Verlangsamen: ein Manager genügt, sofort für beide
    await away.getByTestId('tempo-1').click();
    await home.waitForFunction(() => (window as any).__fd.state().tempo.value === 1, null, { timeout: 2000 });
    await away.waitForFunction(() => (window as any).__fd.state().tempo.value === 1, null, { timeout: 2000 });

    // Ansicht ist lokal: Heim schaltet auf Simulation, Gast bleibt in 3D
    await home.getByTestId('view-toggle').click();
    await expect(home.getByTestId('match-3d-canvas')).toHaveCount(0);
    await expect(away.getByTestId('match-3d-canvas')).toHaveCount(1);
    expect((await st(away)).tempo.value).toBe(1);
  });

  test('Einlauf: 2D-Choreo, dann 3D-Schwenk (Schrägtotale → Heimtribüne → TV) bis zum Anpfiff; eigenes Stadion, wenige Zuschauer', async ({ page }) => {
    await open(page, fx('walkout-custom'));
    await page.waitForFunction(() => { const s = (window as any).__fd.state(); return s.status === 'waiting' && !!s.walkoutEndsAt; });
    const rem = () => page.evaluate(() => ((window as any).__fd.state().walkoutEndsAt ?? 0) - Date.now());
    const box = () => page.evaluate(() => { const el = document.querySelector('[data-testid="match-3d-box"]'); return el ? getComputedStyle(el).display : 'none-mounted'; });
    const probe = () => page.evaluate(() => { const h = (window as any).__m3dMatch; return h ? { pan: h.probe.pan, cam: h.probe.cam, crowd: h.crowd } : null; });
    // erst 2D (Choreo, Aufstellung), 3D schon vorgeladen, aber unsichtbar
    expect(await rem()).toBeGreaterThan(6000);
    expect(await box()).toBe('none');
    // vor dem Umschalten: alle Shader schon übersetzt (kein Hänger beim Sichtbarwerden)
    await page.waitForFunction(() => ((window as any).__fd.state().walkoutEndsAt ?? 0) - Date.now() < 5900, null, { timeout: 20_000 });
    const progs0 = await page.evaluate(() => (window as any).__m3dMatch.stats.programs as number);
    expect(progs0).toBeGreaterThan(10);
    // die letzten 5,5 s: 3D-Schwenk
    await page.waitForFunction(() => ((window as any).__fd.state().walkoutEndsAt ?? 0) - Date.now() < 4000, null, { timeout: 20_000 });
    expect(await box()).not.toBe('none');
    await page.waitForFunction(() => { const h = (window as any).__m3dMatch; return h && h.probe.pan > 0 && h.probe.pan < 1; }, null, { timeout: 10_000 });
    const mid = (await probe())!;
    // echte Zuschauerzahl (35 % von 30.000), Gästekurve fehlt ⇒ Gäste-Ersatzblock auf der Gegengerade
    expect(Math.abs(mid.crowd.attendance - 10500) / 10500).toBeLessThan(0.03);
    expect(mid.crowd.soldOut).toBe(false);
    expect(mid.crowd.away).toMatchObject({ side: 'back', fallback: true });
    // Choreo zur richtigen Zeit im richtigen Block: im Schwenk steht die Blockfahne (2. Szene) in der Heimkurve
    expect(mid.crowd.choreo.map((c: { el: string; section: string }) => `${c.el}@${c.section.split('#')[0]}`)).toContain('db@home');
    // Anpfiff: Schwenk vorbei, Fernsehkamera auf der Haupttribüne
    await running(page);
    await page.waitForTimeout(800);
    const after = (await probe())!;
    expect(after.pan).toBe(-1);
    expect(await page.evaluate(() => (window as any).__m3dMatch.stats.programs)).toBe(progs0);
    expect(after.cam[1]).toBeGreaterThan(90); // Platz-y der Kamera ≈ 68 + 30
    expect(after.cam[2]).toBeGreaterThan(15);
    expect(await box()).not.toBe('none');
  });

  test('Einlauf überspringen: kein Schwenk, sofort Fernsehkamera', async ({ page }) => {
    await open(page, fx('walkout-full'));
    await kickoff(page);
    await running(page);
    await ready3d(page);
    await page.waitForTimeout(500);
    const pr = await page.evaluate(() => { const h = (window as any).__m3dMatch; return { pan: h.probe.pan, cam: h.probe.cam, crowd: h.crowd }; });
    expect(pr.pan).toBe(-1);
    expect(pr.cam[1]).toBeGreaterThan(90);
    expect(pr.crowd.soldOut).toBe(true);
  });
});
