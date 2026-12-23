import { test, expect, openApp, makeJpeg } from './fixtures.mjs';

test('photos: upload, caption, lightbox, delete', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#photoSec')).toBeVisible();
  await expect(page.locator('#collage .pt')).toHaveCount(0);

  // Upload a small generated JPEG.
  await page.locator('#photoFile').setInputFiles({ name: 'tiny.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page) });
  await expect(page.locator('#collage .pt')).toHaveCount(1);
  await expect(page.locator('#photoStatus')).toContainText('Photo added');
  // The picture really loads from the object URL the store gave for its asset id.
  const img = page.locator('#collage .pt img');
  await img.scrollIntoViewIfNeeded();            // a photo is fetched once it comes near the screen
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);

  // Edit its caption.
  await page.getByRole('button', { name: 'Edit caption for photo 1' }).click();
  await expect(page.locator('#photoEditor')).toBeVisible();
  await page.locator('#pCaption').fill('Summit at sunrise');
  await page.locator('#pSave').click();
  await expect(page.locator('#photoEditor')).toBeHidden();
  await expect(page.locator('#collage .pt-text')).toHaveText('Summit at sunrise');

  // Lightbox opens and closes with Escape.
  await page.locator('#collage .pt-main').click();
  await expect(page.locator('#lb')).toBeVisible();
  await expect(page.locator('#lbCap')).toContainText('Summit at sunrise');
  await page.keyboard.press('Escape');
  await expect(page.locator('#lb')).toBeHidden();

  // Delete needs a second tap.
  await page.getByRole('button', { name: 'Edit caption for photo 1' }).click();
  await page.locator('#pDelete').click();
  await expect(page.locator('#pDelete')).toHaveText('Tap again to delete');
  await expect(page.locator('#collage .pt')).toHaveCount(1);
  await page.locator('#pDelete').click();
  await expect(page.locator('#photoEditor')).toBeHidden();
  await expect(page.locator('#collage .pt')).toHaveCount(0);
  await expect(page.locator('#collage')).toContainText('No photos yet');
});
