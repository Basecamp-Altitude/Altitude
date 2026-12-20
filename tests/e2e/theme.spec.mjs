// Light / Dark / Auto in Settings, and the graph drawn in one tone.
import { test, expect, openApp } from './fixtures.mjs';

const open = async page => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await expect(page.locator('#settings')).toBeVisible(); };
const attr = page => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
const bg = page => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe('theme choice in Settings', () => {
  test.use({ colorScheme: 'light' });

  test('Dark and Light override the device, and Auto goes back to following it', async ({ page }) => {
    await openApp(page);
    await open(page);
    await expect(page.getByLabel('Auto')).toBeChecked();
    expect(await attr(page)).toBeNull();
    const lightBg = await bg(page);

    await page.getByText('Dark', { exact: true }).click();
    expect(await attr(page)).toBe('dark');
    expect(await bg(page)).not.toBe(lightBg);
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#0E141B');

    await page.getByText('Light', { exact: true }).click();
    expect(await attr(page)).toBe('light');
    expect(await bg(page)).toBe(lightBg);

    await page.getByText('Auto', { exact: true }).click();
    expect(await attr(page)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('altitudeTheme'))).toBeNull();
  });

  test('the choice is kept on a reload, before the page is drawn', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.getByText('Dark', { exact: true }).click();
    await page.reload();
    await expect(page.locator('.mk').first()).toBeVisible();
    expect(await attr(page)).toBe('dark');
    await open(page);
    await expect(page.getByLabel('Dark')).toBeChecked();
  });
});

test.describe('the graph is one tone', () => {
  test('line, tint and every marker use the same blue, in light and dark', async ({ page }) => {
    await openApp(page);
    const read = () => page.evaluate(() => {
      const c = s => getComputedStyle(document.querySelector(s));
      const dots = [...document.querySelectorAll('#chart .mk:not(.plan) .dot')].map(d => getComputedStyle(d).fill);
      return {
        line: c('#chart .curve').stroke, up: c('#chart .area-up').fill, down: c('#chart .area-dn').fill,
        dots: [...new Set(dots)], hasLow: !!document.querySelector('#chart .mk.neg'),
        upOp: c('#chart .area-up').fillOpacity, dnOp: c('#chart .area-dn').fillOpacity,
      };
    });
    for (const mode of ['light', 'dark']) {
      await page.evaluate(m => window.AltitudeTheme.set(m), mode);
      const r = await read();
      expect(r.hasLow).toBe(true);
      expect(r.up).toBe(r.line);
      expect(r.down).toBe(r.line);
      expect(r.dots).toEqual([r.line]);
      expect(r.dnOp).toBe(r.upOp);   // same strength above and below zero
    }
  });
});
