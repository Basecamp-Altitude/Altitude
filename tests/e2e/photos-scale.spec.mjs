// Photos over the years: small copies for the album, fetched only near the screen and a few at a time, and a way to save every file.
import { test, expect, openApp, makeJpeg } from './fixtures.mjs';
import fs from 'node:fs';

test('a new photo gets a small copy for the album; the lightbox shows the full one; deleting removes both', async ({ page }) => {
  await openApp(page);
  await page.locator('#photoFile').setInputFiles({ name: 'tiny.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page) });
  await expect(page.locator('#photoStatus')).toContainText('Photo added');
  const doc = await page.evaluate(() => window.__store.exportAll().photos[0]);
  expect(doc.thumbId).toMatch(/^a/); expect(doc.thumbId).not.toBe(doc.assetId);
  await page.locator('#collage .pt').first().scrollIntoViewIfNeeded();      // fetched once it is near the screen
  const urls = await page.evaluate(async d => [await window.__store.assets.url(d.thumbId), await window.__store.assets.url(d.assetId)], doc);
  await expect(page.locator('#collage .pt img')).toHaveAttribute('src', urls[0]);
  await page.locator('#collage .pt-main').click();
  await expect(page.locator('#lbImg')).toHaveAttribute('src', urls[1]);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit caption for photo 1' }).click();
  await page.locator('#pDelete').click(); await page.locator('#pDelete').click();
  await page.locator('#undoX').click();          // no Undo: both files go
  await expect.poll(() => page.evaluate(d => window.__store.assets._ids().filter(i => i === d.thumbId || i === d.assetId).length, doc), { timeout: 10000 }).toBe(0);
});

test('a long album asks for photos only near the screen, at most four at a time', async ({ page }) => {
  await openApp(page);
  const n = await page.evaluate(async () => {
    const S = window.__store, c = document.createElement('canvas'); c.width = c.height = 8;
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'));
    for (let i = 0; i < 40; i++) { const { id } = await S.assets.upload(blob, { type: 'image/jpeg' }); await S.doc('photos/q' + i).set({ track: 'career', assetId: id, caption: 'P' + i, when: '', size: 'small', order: i + 1, createdAt: i }); }
    window.__asked = 0; window.__most = 0; let now = 0; const real = S.assets.url.bind(S.assets);
    S.assets.url = async id => { window.__asked++; now++; window.__most = Math.max(window.__most, now); await new Promise(r => setTimeout(r, 30)); try { return await real(id); } finally { now--; } };
    return 40;
  });
  await page.evaluate(() => { location.hash = '#life'; }); await page.evaluate(() => { location.hash = '#career'; });
  await page.locator('#collage .pt').first().waitFor();
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => window.__asked);
  expect(before).toBeLessThan(n);
  await page.locator('#collage .pt').last().scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => window.__asked), { timeout: 10000 }).toBeGreaterThan(before);
  expect(await page.evaluate(() => window.__most)).toBeLessThanOrEqual(4);
});

test('Download photos saves the files with a list of captions, in parts of 50', async ({ page, isMobile }) => {
  test.skip(isMobile, 'download link path is tested on the desktop project');
  await openApp(page);
  await page.evaluate(async () => {
    const S = window.__store, c = document.createElement('canvas'); c.width = c.height = 8;
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'));
    for (let i = 0; i < 52; i++) { const { id } = await S.assets.upload(blob, { type: 'image/jpeg' }); await S.doc('photos/z' + i).set({ track: 'career', assetId: id, caption: i === 0 ? 'First, on the hill' : '', when: '2024', size: 'small', order: i + 1, createdAt: i }); }
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  const [one] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download photos' }).click()]);
  expect(one.suggestedFilename()).toMatch(/^altitude-photos-\d{4}-\d{2}-\d{2}-part-1-of-2\.zip$/);
  const bytes = fs.readFileSync(await one.path()), text = bytes.toString('latin1');
  expect(text.slice(0, 2)).toBe('PK');
  expect((text.match(/career-\d{3}\.jpg/g) || []).length).toBe(150);           // each name three times: the file, the directory at the end, the list of captions
  expect(text).toContain('captions.txt'); expect(text).toContain('First, on the hill');
  await expect(page.locator('#stBackMsg')).toContainText('Part 1 of 2 saved. Tap Download photos for the next part.');
  const [two] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download photos' }).click()]);
  expect(two.suggestedFilename()).toMatch(/part-2-of-2\.zip$/);
  await expect(page.locator('#stBackMsg')).toContainText('That was the last part.');
});
