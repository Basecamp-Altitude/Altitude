// The graph titles only its key moments; the rest show their title when tapped. The shared picture still titles every moment.
import { test, expect, openApp } from './fixtures.mjs';

const labels = page => page.locator('#chart text.lbl');

test.describe('graph labels', () => {
  test('only the key moments are titled, and long titles are shortened', async ({ page }) => {
    await openApp(page);
    const all = await page.locator('#chart .mk').count();
    const n = await labels(page).count();
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(4);      // highest, lowest, next planned, selected
    expect(n).toBeLessThan(all);
    for (const t of await labels(page).allTextContents()) expect(t.length).toBeLessThanOrEqual(26);
  });

  test('tapping an untitled icon shows its title', async ({ page }) => {
    await openApp(page);
    const titled = new Set(await labels(page).allTextContents());
    const marks = page.locator('#chart .mk');
    let target = null;
    for (let i = 0; i < await marks.count() && !target; i++) {
      const name = (await marks.nth(i).locator('title').textContent()).split(' · ')[0];
      if (!titled.has(name) && name.length <= 26) target = { i, name };
    }
    expect(target).not.toBeNull();
    await marks.nth(target.i).click({ force: true });
    await expect(page.locator('#chart text.lbl.sel')).toHaveText(target.name);
  });
});
