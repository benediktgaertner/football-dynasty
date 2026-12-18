import { expect, test, type Browser, type Page } from '@playwright/test';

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
const devices: Array<{ close(): Promise<void> }> = [];
test.afterEach(async () => { for (const b of devices.splice(0)) await b.close(); });
/**
 * Zweiter Manager auf eigenem „Gerät“: eigener Browserprozess mit eigenem GPU-Prozess. In einem gemeinsamen Browser teilen
 * sich beide 3D-Ansichten den Software-Renderer (SwiftShader): beide kamen auf ≈ 1–2 fps, und während der Gast lud, stand
 * das Bild des Gastgebers mehrere Sekunden still.
 */
async function secondDevice(browser: Browser) {
  const use = test.info().project.use;
  const b = await browser.browserType().launch(use.launchOptions);
  const page = await (await b.newContext({ baseURL: use.baseURL, viewport: use.viewport ?? null })).newPage();
  devices.push(b);
  return { page };
}
const st = (p: Page) => p.evaluate(() => (window as any).__fd.state());
const v3 = (p: Page) => p.evaluate(() => (window as any).__fd.view3d());
async function kickoff(page: Page) {
  // nach Zeit statt je Bild abfragen: beim Aufbau der 3D-Ansicht (Software-Rendering) kommen sekundenlang keine Bilder;
  // ist der Einlauf in der Zeit schon zu Ende gelaufen, gilt er als beendet (wie beim Klick unten)
  await page.waitForFunction(() => { const s = (window as any).__fd.state(); return (s.status === 'waiting' && !!s.walkoutEndsAt) || s.status === 'running'; }, null, { polling: 250 });
  // Lädt die 3D-Ansicht sehr langsam (Software-Rendering, zwei Geräte), kann der Einlauf schon von selbst zu Ende sein
  await page.getByTestId('skip-walkout').click({ timeout: 15_000 }).catch(async (e) => { if ((await st(page)).status === 'waiting') throw e; });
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
    const dev = await secondDevice(browser);
    const away = dev.page;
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

  test('Einstieg ab „Spiel starten“ in 3D: Totale, Tunnel, Übergang zur Fernsehkamera nach Wanduhr; eigenes Stadion, wenige Zuschauer', async ({ page }) => {
    await open(page, fx('walkout-custom'));
    await page.waitForFunction(() => { const s = (window as any).__fd.state(); return s.status === 'waiting' && !!s.walkoutEndsAt; });
    const box = () => page.evaluate(() => { const el = document.querySelector('[data-testid="match-3d-box"]'); return el ? getComputedStyle(el).display : 'none-mounted'; });
    const probe = () => page.evaluate(() => { const h = (window as any).__m3dMatch, s = (window as any).__fd.state(); return h ? { intro: h.probe.intro, pan: h.probe.pan, cam: h.probe.cam, crowd: h.crowd, stadium: h.stadium, wall: (Date.now() - (s.walkoutStartedAt ?? 0)) / 1000 } : null; });
    // 3D von Anfang an (keine 2D-Choreo mehr vorab)
    expect(await box()).not.toBe('none');
    expect(await box()).not.toBe('none-mounted');
    await page.waitForFunction(() => { const h = (window as any).__m3dMatch; return h && h.probe.intro && h.probe.intro.phase !== 'laden'; }, null, { timeout: 30_000 });
    const phases = new Set<string>();
    let mid: Awaited<ReturnType<typeof probe>> = null;
    while ((await st(page)).status === 'waiting') {
      const p = await probe();
      if (p?.intro) {
        phases.add(p.intro.phase);
        // Drehbuch nach Wanduhr (Multiplayer, später Einstieg): Einstiegszeit = Zeit seit Einlaufbeginn
        expect(Math.abs(p.intro.t - p.wall)).toBeLessThan(1.2);
        if (p.intro.phase === 'tunnel' || p.intro.phase === 'kickoff') mid = p;
      }
      await page.waitForTimeout(400);
    }
    expect(phases.has('kickoff')).toBe(true);
    expect(mid).not.toBeNull();
    // Baukasten (Tore aus Blender, Architektur) und 3D-Fans geladen; Stadiontyp stabil zum Verein
    expect(mid!.stadium.kit.goals).toBe(true);
    expect(mid!.stadium.kit.fans).toBeGreaterThan(3000);
    expect(mid!.stadium.type).toBeGreaterThanOrEqual(1);
    // echte Zuschauerzahl (35 % von 30.000), Gästekurve fehlt ⇒ Gäste-Ersatzblock auf der Gegengerade
    expect(Math.abs(mid!.crowd.attendance - 10500) / 10500).toBeLessThan(0.03);
    expect(mid!.crowd.soldOut).toBe(false);
    expect(mid!.crowd.away).toMatchObject({ side: 'back', fallback: true });
    // Anpfiff: Einstieg vorbei, Fernsehkamera auf der Haupttribüne
    await running(page);
    await page.waitForTimeout(800);
    const after = (await probe())!;
    expect(after.intro).toBeNull();
    expect(after.pan).toBe(-1);
    expect(after.cam[1]).toBeGreaterThan(90); // Platz-y der Kamera ≈ 68 + 30
    expect(after.cam[2]).toBeGreaterThan(15);
    expect(await box()).not.toBe('none');
  });

  test('Einstieg im Multiplayer: beide Manager sehen denselben Abschnitt, später Einstieg mitten im Einlauf', async ({ browser }) => {
    const f = fx('choreo-mp');
    const home = await (await browser.newContext()).newPage();
    await open(home, f, 'token-home-xxxx');
    await home.waitForFunction(() => { const s = (window as any).__fd.state(); return s.status === 'waiting' && !!s.walkoutEndsAt; });
    await home.waitForFunction(() => { const h = (window as any).__m3dMatch; return h?.probe.intro && h.probe.intro.phase !== 'laden'; }, null, { timeout: 60_000 });
    await home.waitForTimeout(3000);
    // Gast steigt später ein (eigenes Gerät)
    const dev = await secondDevice(browser);
    const away = dev.page;
    await open(away, f, 'token-away-xxxx');
    await away.waitForFunction(() => { const h = (window as any).__m3dMatch; return h?.probe.intro && h.probe.intro.phase !== 'laden'; }, null, { timeout: 60_000 });
    const at = (p: Page) => p.evaluate(() => { const h = (window as any).__m3dMatch; return { ...h.probe.intro, now: Date.now(), started: (window as any).__fd.state().walkoutStartedAt as number }; });
    const [a, b] = await Promise.all([at(home), at(away)]);
    expect(b.total).toBe(a.total);
    // gleiche Wanduhr ⇒ gleicher Einlaufbeginn (jeder Client schätzt ihn aus der Restzeit des Servers; eine verspätet
    // verarbeitete Nachricht verschiebt ihn nicht)
    expect(Math.abs(a.started - b.started)).toBeLessThan(500);
    // gezeigtes Bild: gleiche Einstiegszeit bis auf den Bildabstand (Software-Rendering unter Last: 1–2 fps)
    expect(Math.abs((a.t - a.now / 1000) - (b.t - b.now / 1000))).toBeLessThan(1.5);
    expect(b.t).toBeGreaterThan(2.5);
    // Der Einlauf (17,5 s) ist fast vorbei: kein Überspringen mehr, beide pfeifen zur selben Zeit an
    await Promise.all([home, away].map((p) => p.waitForFunction(() => (window as any).__fd.state().status === 'running', null, { timeout: 30_000 })));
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
