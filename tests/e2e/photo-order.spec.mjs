import { test, expect, openApp } from './fixtures.mjs';

// A 1x1 GIF, used as the picture data of each seeded photo.
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const photo = (id, track, order, caption) => ({ id, track, order, caption, when: '', size: 'auto', data: GIF, createdAt: 1 });
// Interleaved orders: career 1 and 3, life 2 and 4. Combined (Both view) order is C1, L1, C2, L2.
const photos = [
  photo('ord-c1', 'career', 1, 'Career A'),
  photo('ord-l1', 'life', 2, 'Life X'),
  photo('ord-c2', 'career', 3, 'Career B'),
  photo('ord-l2', 'life', 4, 'Life Y'),
];

test.describe('photo order in Both view', () => {
  test.use({ seed: { events: [], photos, meta: {} } });

  test('moving a career photo earlier in Both view changes only the career order', async ({ page }) => {
    await openApp(page, '#both');
    const captions = () => page.locator('#collage .pt-text').allTextContents();
    await expect(page.locator('#collage .pt-text')).toHaveCount(4);
    expect(await captions()).toEqual(['Career A', 'Life X', 'Career B', 'Life Y']);

    // Career B is the second career photo, and it is 3rd in the Both list.
    await page.getByRole('button', { name: 'Edit caption for photo 3' }).click();
    await expect(page.locator('#photoEditor')).toBeVisible();
    await expect(page.locator('#pEarlier')).toBeEnabled();
    await expect(page.locator('#pLater')).toBeDisabled();
    await page.locator('#pEarlier').click();
    await expect(page.locator('#pStatus')).toHaveText('');
    await page.locator('#pCancel').click();
    await expect(page.locator('#photoEditor')).toBeHidden();

    await page.getByRole('tab', { name: 'Career' }).click();
    await expect(page.locator('#collage .pt-text')).toHaveText(['Career B', 'Career A']);
    await page.getByRole('tab', { name: 'Life' }).click();
    await expect(page.locator('#collage .pt-text')).toHaveText(['Life X', 'Life Y']);

    // The stored orders: career renumbered within its own track, life untouched.
    const orders = await page.evaluate(() => Object.fromEntries(['ord-c1', 'ord-c2', 'ord-l1', 'ord-l2'].map(id => [id, window.__store._docs.get('photos/' + id).order])));
    expect(orders).toEqual({ 'ord-c1': 2, 'ord-c2': 1, 'ord-l1': 2, 'ord-l2': 4 });
  });

  test('move is disabled at the ends of its own track', async ({ page }) => {
    await openApp(page, '#career');
    // In Career view the first career photo cannot move earlier, the last cannot move later.
    await page.getByRole('button', { name: 'Edit caption for photo 1' }).click();
    await expect(page.locator('#pEarlier')).toBeDisabled();
    await expect(page.locator('#pLater')).toBeEnabled();
    await page.locator('#pCancel').click();
    await page.getByRole('button', { name: 'Edit caption for photo 2' }).click();
    await expect(page.locator('#pEarlier')).toBeEnabled();
    await expect(page.locator('#pLater')).toBeDisabled();
    await page.locator('#pCancel').click();
  });
});
