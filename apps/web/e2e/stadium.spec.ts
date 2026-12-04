import { expect, test, type Page } from '@playwright/test';

/**
 * Stadioneditor (echter StadiumDesigner im Prüfstand /e2e/stadium.html, Speichern je Verein in localStorage):
 * 3D-Modell startet schräg, dreht/zoomt mit Maus, Änderungen erscheinen sofort; asymmetrisches Stadion
 * (hohe Haupttribüne, niedrige Gegengerade, eine Kurve, offene Ecken) speichern → neu laden → gleich;
 * zweiter Verein speichert unabhängig. Das Design ändert die Sitzzahl nicht (nur der Ausbau).
 */
const canvasShot = (p: Page) => p.getByTestId('stadium-3d-canvas').screenshot();
const stats = (p: Page) => p.getByTestId('stadium-editor-stats').innerText();
const seats = async (p: Page) => Number((/gezeichnet ([\d.]+) Sitze/.exec(await stats(p))?.[1] ?? '0').replace(/\./g, ''));
const stored = async (p: Page, club: string) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), `fd-e2e-stadium-${club}`);

async function open(page: Page, club: string, cap = 30000) {
  await page.goto(`/e2e/stadium.html?club=${club}&cap=${cap}&att=21000`);
  await expect(page.getByTestId('stadium-3d-canvas')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId('stadium-editor-stats')).toContainText('gezeichnet');
  await page.waitForTimeout(800); // erstes Bild
}
async function height(page: Page, label: string, h: 1 | 5) {
  const r = page.getByLabel(`Höhe ${label}`);
  await r.focus();
  await page.keyboard.press(h === 5 ? 'End' : 'Home');
}

test.describe('Stadioneditor 3D', () => {
  test.setTimeout(120_000);

  test('asymmetrisches Stadion bauen, drehen, speichern, neu laden; zweiter Verein unabhängig', async ({ page }) => {
    await page.goto('/e2e/stadium.html');
    await page.evaluate(() => { localStorage.removeItem('fd-e2e-stadium-a'); localStorage.removeItem('fd-e2e-stadium-b'); });
    await open(page, 'a');
    const seats0 = await seats(page);
    expect(Math.abs(seats0 - 30000) / 30000).toBeLessThan(0.03);

    // Drehen mit der Maus ändert das Bild; Zoomen mit dem Rad ebenso
    const c = page.getByTestId('stadium-3d-canvas');
    const box = (await c.boundingBox())!;
    const before = await canvasShot(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 180, box.y + box.height / 2 + 20, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const rotated = await canvasShot(page);
    expect(rotated.equals(before)).toBe(false);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(300);
    expect((await canvasShot(page)).equals(rotated)).toBe(false);
    await page.getByRole('button', { name: 'Schräg' }).click();

    // Asymmetrisch: offene Ecken, Gästekurve fehlt, Haupttribüne sehr hoch, Gegengerade niedrig
    await page.getByTestId('shape-open').click();
    const s1 = await canvasShot(page);
    await page.getByTestId('side-away').getByRole('checkbox').uncheck();
    await height(page, 'Haupttribüne', 5);
    await height(page, 'Gegengerade', 1);
    await page.getByLabel('Ränge Haupttribüne').selectOption('2');
    await page.getByTestId('mow-check').click();
    await page.getByLabel('zweifarbig gestreift').check();
    await page.waitForTimeout(400);
    expect((await canvasShot(page)).equals(s1)).toBe(false); // sofort sichtbar
    const st = await stats(page);
    expect(st).not.toContain('Gästekurve');
    const rows = (k: string) => Number(new RegExp(`${k} (\\d+) Reihen`).exec(st)?.[1] ?? 0);
    expect(rows('Haupttribüne')).toBeGreaterThan(rows('Gegengerade') * 2.5);
    expect(st).toMatch(/Haupttribüne \d+ Reihen\/2 Ränge/);
    // Design schafft keine Plätze
    expect(Math.abs((await seats(page)) - 30000) / 30000).toBeLessThan(0.03);

    await page.getByTestId('stadium-save').click();
    await expect(page.getByTestId('stadium-save-msg')).toBeVisible();
    const saved = await stored(page, 'a');
    expect(saved.design.shape).toBe('open');
    expect(saved.design.sides.away.on).toBe(false);
    expect(saved.design.sides.main).toMatchObject({ h: 5, tiers: 2 });
    expect(saved.design.sides.back.h).toBe(1);
    expect(saved.design.mow).toBe('check');
    expect(saved.design.net2).toMatch(/^#[0-9a-f]{6}$/i);
    expect(saved.design).not.toHaveProperty('capacity');

    // Neu laden: gleicher Entwurf, gleiche Tribünen
    await page.reload();
    await open(page, 'a');
    expect(await stats(page)).toBe(st);
    await expect(page.getByTestId('side-away').getByRole('checkbox')).not.toBeChecked();
    await expect(page.getByLabel('Höhe Haupttribüne')).toHaveValue('5');

    // Zweiter Verein: eigenes Design, Verein A bleibt unverändert
    await open(page, 'b', 45000);
    await page.getByTestId('shape-bowl').click();
    await page.getByTestId('mow-length').click();
    await page.getByTestId('stadium-save').click();
    await expect(page.getByTestId('stadium-save-msg')).toBeVisible();
    const b = await stored(page, 'b');
    expect(b.design.shape).toBe('bowl');
    expect(Math.abs((await seats(page)) - 45000) / 45000).toBeLessThan(0.03);
    expect(await stored(page, 'a')).toEqual(saved);
  });

  test('Ausbau-Vorschau zeigt mehr Reihen; zu wenige Tribünen für die Plätze ⇒ Seite wird ergänzt', async ({ page }) => {
    await page.goto('/e2e/stadium.html');
    await page.evaluate(() => localStorage.removeItem('fd-e2e-stadium-c'));
    await open(page, 'c', 30000);
    const rowsMain = async () => Number(/Haupttribüne (\d+) Reihen/.exec(await stats(page))?.[1] ?? 0);
    const r0 = await rowsMain();
    await page.getByLabel(/Nach dem nächsten Ausbau ansehen/).check();
    await expect(page.getByTestId('stadium-editor-stats')).toContainText('nach Ausbau');
    expect(await rowsMain()).toBeGreaterThan(r0);
    expect(Math.abs((await seats(page)) - 35000) / 35000).toBeLessThan(0.03);
    await page.getByLabel(/Nach dem nächsten Ausbau ansehen/).uncheck();
    // nur Haupttribüne bei 30.000 Plätzen: reicht nicht ⇒ Hinweis und ergänzte Seite
    for (const k of ['back', 'home', 'away']) await page.getByTestId(`side-${k}`).getByRole('checkbox').uncheck();
    await expect(page.getByTestId('stadium-editor-added')).toBeVisible();
    expect(Math.abs((await seats(page)) - 30000) / 30000).toBeLessThan(0.03);
  });
});
