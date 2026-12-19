import { test, expect, openApp } from './fixtures.mjs';

test.describe('hidden attribute', () => {
  // Regression: closed dialogs once stayed on screen because .overlay{display:flex} beat [hidden].
  test('closed dialogs and hidden controls are really hidden', async ({ page }) => {
    await openApp(page);
    for (const id of ['editor', 'metaEditor', 'shareSheet', 'photoEditor', 'lb']) {
      await expect(page.locator('#' + id), id).toBeHidden();
    }
    await page.getByRole('tab', { name: 'All', exact: true }).click({ timeout: 2000 });
  });
});
