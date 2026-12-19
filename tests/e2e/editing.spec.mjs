import { test, expect, openApp, seedEvents } from './fixtures.mjs';

test.describe('editor (canEdit)', () => {
  test('add a moment: it appears in the list and the chart', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(12);
    await page.getByRole('button', { name: 'Add a moment' }).click();
    await expect(page.locator('#editor')).toBeVisible();
    await page.locator('#edName').fill('Won the big account');
    await page.locator('#edMonth').selectOption({ label: 'Mar' });
    await page.locator('#edYear').fill('2021');
    await page.locator('#edStory').fill('A story about it.');
    await page.locator('#edSave').click();
    await expect(page.locator('#editor')).toBeHidden();
    await expect(page.locator('.mk')).toHaveCount(13);
    await expect(page.locator('#list')).toContainText('Won the big account');
    await expect(page.locator('.mk[aria-label^="Won the big account"]')).toHaveCount(1);
  });

  test('after adding, the new moment is the selected one in the detail', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Add a moment' }).click();
    await page.locator('#edName').fill('Won the big account');
    await page.locator('#edYear').fill('2021');
    await page.locator('#edSave').click();
    await expect(page.locator('#detail .d-title')).toHaveText('Won the big account');
  });

  test('edit a moment', async ({ page }) => {
    await openApp(page);
    await page.locator('.mk[data-id="2022-01-s08"]').click();
    await expect(page.locator('#detail .d-title')).toHaveText('Led a flagship project');
    await page.locator('#detail').getByRole('button', { name: 'Edit' }).click();
    await expect(page.locator('#edHead')).toHaveText('Edit moment');
    await expect(page.locator('#edName')).toHaveValue('Led a flagship project');
    await page.locator('#edName').fill('Led the flagship launch');
    await page.locator('#edSave').click();
    await expect(page.locator('#editor')).toBeHidden();
    await expect(page.locator('#detail .d-title')).toHaveText('Led the flagship launch');
    await expect(page.locator('#list')).toContainText('Led the flagship launch');
    await expect(page.locator('#list')).not.toContainText('Led a flagship project');
    await expect(page.locator('.mk')).toHaveCount(12);
  });

  test('delete needs a second tap to confirm', async ({ page }) => {
    await openApp(page);
    await page.locator('.mk[data-id="2022-01-s08"]').click();
    await page.locator('#detail').getByRole('button', { name: 'Edit' }).click();
    await page.locator('#edDelete').click();
    await expect(page.locator('#edDelete')).toHaveText('Tap again to delete');
    await expect(page.locator('#editor')).toBeVisible();
    await expect(page.locator('.mk')).toHaveCount(12);
    await page.locator('#edDelete').click();
    await expect(page.locator('#editor')).toBeHidden();
    await expect(page.locator('.mk')).toHaveCount(11);
    await expect(page.locator('#list')).not.toContainText('Led a flagship project');
  });

  test('an empty headline shows a validation message and does not save', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Add a moment' }).click();
    await page.locator('#edSave').click();
    await expect(page.locator('#edStatus')).toHaveText('Give this moment a headline.');
    await expect(page.locator('#editor')).toBeVisible();
    await expect(page.locator('.mk')).toHaveCount(12);
  });
});

test.describe('viewer (canEdit false)', () => {
  test.use({ canEdit: false });
  test('no Add, Edit or Delete controls', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(12);
    await expect(page.getByRole('button', { name: 'Add a moment' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Edit title' })).toBeHidden();
    await expect(page.locator('#detail').getByRole('button', { name: 'Edit' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove examples' })).toHaveCount(0);
    await expect(page.locator('#edDelete')).toBeHidden();
    await expect(page.locator('#photoActions')).toBeHidden();
    await expect(page.getByRole('button', { name: /Delete/ })).toHaveCount(0);
  });
});

test.describe('remove examples', () => {
  const mine = { id: 'mine-2020-05', date: '2020-05', title: 'My own moment', type: 'win', score: 2, track: 'career', story: '', reflection: '' };
  test.use({ seed: { events: [...seedEvents, mine], photos: [], meta: {} } });

  test('two taps remove the sample events in the current view only', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(13);
    const btn = page.locator('#banner').getByRole('button');
    await expect(btn).toHaveText('Remove examples');
    await expect(page.locator('#banner')).not.toContainText('null');
    await btn.click();
    await expect(btn).toHaveText('Tap again to remove all examples');
    await expect(page.locator('.mk')).toHaveCount(13);
    await btn.click();
    await expect(page.locator('.mk')).toHaveCount(1);
    await expect(page.locator('#detail .d-title')).toHaveText('My own moment');
    // Life examples are untouched.
    await page.getByRole('tab', { name: 'Life' }).click();
    await expect(page.locator('.mk')).toHaveCount(6);
    await expect(page.locator('#banner')).toBeVisible();
  });
});

test.describe('remove examples that fail', () => {
  test('a failed delete is reported, and trying again removes the rest', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(12);
    // The next delete through the fake store rejects once.
    await page.evaluate(() => {
      const s = window.__store, orig = s.doc.bind(s);
      window.__failDeletes = 1;
      s.doc = path => {
        const ref = orig(path);
        return Object.assign({}, ref, { delete: async () => { if (window.__failDeletes > 0) { window.__failDeletes--; throw new Error('refused'); } return ref.delete(); } });
      };
    });
    const btn = page.locator('#banner').getByRole('button');
    await btn.click();
    await btn.click();
    await expect(page.locator('#banner .status')).toHaveText('1 example could not be removed. Try again.');
    await expect(page.locator('.mk')).toHaveCount(1);
    await expect(page.locator('#banner')).toBeVisible();

    // Second attempt: the remaining example is removed and the banner goes away with the message.
    await btn.click();
    await btn.click();
    await expect(page.locator('#banner')).toBeHidden();
    await expect(page.locator('.mk')).toHaveCount(0);
  });
});
