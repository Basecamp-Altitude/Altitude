import { test, expect, openApp } from './fixtures.mjs';

const shown = page => page.locator('#chart text.lbl:not(.off)');
test.describe('fewer titles on the chart', () => {
  test('the latest three, the best and the toughest of the others; the rest on tap; every title in the picture', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await openApp(page, '#career');
    await expect(page.locator('#chart text.lbl')).toHaveText(['Selected for HiPo programme', 'Dropped off the HiPo list', 'Re-entered the HiPo list', 'Moved to a new function', 'Next role begins']);
    const mk = page.locator('#chart .mk', { has: page.locator('title', { hasText: 'Joined as Analyst' }) });
    await expect(mk.locator('title')).toHaveText(/Joined as Analyst · /);           // hover shows it
    await mk.click(); await expect(page.locator('#chart text.lbl.sel')).toHaveText('Joined as Analyst');
    await expect(page.locator('#chart text.lbl')).toHaveCount(6);
  });
  test('the high and low point chips take you to the moment', async ({ page }) => {
    await openApp(page, '#career');
    await page.getByRole('button', { name: /^Low point, Dropped off the HiPo list/ }).click();
    await expect(page.locator('#chart text.lbl.sel')).toHaveText('Dropped off the HiPo list');
    await page.getByRole('button', { name: /^High point, / }).click();
    await expect(page.locator('#chart .mk.sel')).toHaveCount(1);
  });
  test('on a phone: no title is ever cut at an edge, and the scale stays in view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, '#career');
    const sc = page.locator('#chartScroll'), pin = page.locator('#chartPin');
    const cut = () => page.evaluate(() => { const r = document.getElementById('chartScroll').getBoundingClientRect(); return [...document.querySelectorAll('#chart text.lbl:not(.off)')].map(t => t.getBoundingClientRect()).filter(b => b.left < r.left || b.right > r.right).length; });
    for (const x of [0, 150, 300, 450, 600, 900, 99999]) {
      await sc.evaluate((s, v) => { s.scrollLeft = v; }, x); await page.waitForTimeout(60);
      expect(await cut(), 'at ' + x).toBe(0);
      const l = await sc.evaluate(s => s.scrollLeft);
      await expect(pin).toHaveClass(l > 62 ? /\bon\b/ : /^chart-pin$/);
    }
    await expect(pin).toContainText('Best +5'); await expect(pin).toContainText('Toughest −5');
    await expect(shown(page).filter({ hasText: 'Moved to a new function' })).toHaveCount(1);   // the selected one shows when it opens
  });
});
