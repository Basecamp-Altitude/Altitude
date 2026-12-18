import { test, expect, openApp, getDownloads } from './fixtures.mjs';

test.describe('share sheet (editor)', () => {
  test('Copy as text fills the timeline text', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Share' }).click();
    await expect(page.locator('#shareSheet')).toBeVisible();
    // Blank the field so we can see "Copy as text" refill it.
    await page.locator('#shText').evaluate(t => { t.value = ''; });
    await page.getByRole('button', { name: 'Copy as text' }).click();
    const text = page.locator('#shText');
    await expect(text).toHaveValue(/My journey · Career/);
    await expect(text).toHaveValue(/Jul 2018 · Promotion: Promoted to Senior Analyst \(\+3\)/);
    await expect(text).toHaveValue(/\(planned\): Next role begins/);
    await expect(page.locator('#shStatus')).not.toHaveText('');
  });

  test('Save chart as image calls downloads.save with a PNG blob', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Share' }).click();
    await page.getByRole('button', { name: 'Save chart as image' }).click();
    await expect.poll(async () => (await getDownloads(page)).length).toBe(1);
    const [d] = await getDownloads(page);
    expect(d.filename).toBe('journey-career.png');
    expect(d.kind).toBe('blob');
    expect(d.type).toBe('image/png');
    expect(d.size).toBeGreaterThan(1000);
    expect(d.head.slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
  });

  test('Back up data saves JSON', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Share' }).click();
    await page.getByRole('button', { name: 'Back up data' }).click();
    await expect.poll(async () => (await getDownloads(page)).length).toBe(1);
    const [d] = await getDownloads(page);
    expect(d.filename).toBe('journey-backup.json');
    const json = JSON.parse(d.text);
    expect(json.events).toHaveLength(18);
    expect(json.events.map(e => e.id)).toContain('2018-07-s03');
    expect(json).toHaveProperty('exportedAt');
  });
});

test.describe('share sheet (viewer)', () => {
  test.use({ canEdit: false });
  test('Back up data is hidden', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Share' }).click();
    await expect(page.locator('#shareSheet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy as text' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back up data' })).toBeHidden();
  });
});
