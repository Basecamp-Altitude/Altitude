import { test, expect, openApp, stubShare, setShareMode, getShared, downloadText } from './fixtures.mjs';

const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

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

  // On a mouse device (the desktop project) the picture is saved with a download link.
  test('Save chart as image downloads a PNG', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the phone project is a touch device: see the share tests below');
    await openApp(page);
    await page.getByRole('button', { name: 'Share' }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save chart as image' }).click()]);
    expect(dl.suggestedFilename()).toBe('journey-career.png');
    const fs = await import('node:fs');
    const bytes = fs.readFileSync(await dl.path());
    expect(bytes.length).toBeGreaterThan(1000);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
  });

  test('Back up data downloads altitude-backup-YYYY-MM-DD.json with exportAll()', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the phone project is a touch device');
    await openApp(page);
    await page.getByRole('button', { name: 'Share' }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up data' }).click()]);
    expect(dl.suggestedFilename()).toBe('altitude-backup-' + today() + '.json');
    const json = JSON.parse(await downloadText(dl));
    expect(json.events).toHaveLength(18);
    expect(json.events.map(e => e.id)).toContain('2018-07-s03');
    expect(json).toHaveProperty('exportedAt');
  });

  test.describe('on a touch device that can share files', () => {
    test('shares the PNG with the share sheet', async ({ page }) => {
      await openApp(page);
      await stubShare(page, 'ok');
      await page.getByRole('button', { name: 'Share' }).click();
      await page.getByRole('button', { name: 'Save chart as image' }).click();
      await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
      const [f] = await getShared(page);
      expect(f).toMatchObject({ name: 'journey-career.png', type: 'image/png' });
      expect(f.size).toBeGreaterThan(1000);
    });

    test('a cancelled share says "Not saved."', async ({ page }) => {
      await openApp(page);
      await stubShare(page, 'abort');
      await page.getByRole('button', { name: 'Share' }).click();
      await page.getByRole('button', { name: 'Save chart as image' }).click();
      await expect(page.locator('#shStatus')).toHaveText('Not saved.');
      expect(await getShared(page)).toHaveLength(0);
    });

    test('an expired tap keeps the picture; the next tap shares it at once', async ({ page }) => {
      await openApp(page);
      await stubShare(page, 'expired');
      await page.getByRole('button', { name: 'Share' }).click();
      await page.getByRole('button', { name: 'Save chart as image' }).click();
      await expect(page.locator('#shStatus')).toHaveText('Ready. Tap Save chart as image again.');
      await setShareMode(page, 'ok');
      // Make "making the picture" impossible: only the kept file can be shared now.
      await page.evaluate(() => { window.XMLSerializer = class { serializeToString() { throw new Error('should not rebuild'); } }; });
      await page.getByRole('button', { name: 'Save chart as image' }).click();
      await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
      expect((await getShared(page))[0].name).toBe('journey-career.png');
    });

    test('a touch device that cannot share files falls back to a download', async ({ page }) => {
      await openApp(page);
      await stubShare(page, 'unsupported');
      await page.getByRole('button', { name: 'Share' }).click();
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save chart as image' }).click()]);
      expect(dl.suggestedFilename()).toBe('journey-career.png');
      await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
    });

    test('the backup is shared as JSON', async ({ page }) => {
      await openApp(page);
      await stubShare(page, 'ok');
      await page.getByRole('button', { name: 'Share' }).click();
      await page.getByRole('button', { name: 'Back up data' }).click();
      await expect.poll(async () => (await getShared(page)).length).toBe(1);
      const [f] = await getShared(page);
      expect(f.name).toBe('altitude-backup-' + today() + '.json');
      expect(JSON.parse(f.text).events).toHaveLength(18);
    });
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
