import { test, expect, openApp, seedEvents } from './fixtures.mjs';

// A small photo so the collage and its edit buttons exist. The data is a 1x1 GIF.
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const photo = { id: 'focus-photo-1', track: 'career', order: 1, caption: 'Summit', when: '', size: 'auto', data: GIF, createdAt: 1 };

test.describe('keyboard focus stays in an open dialog', () => {
  test.use({ seed: { events: seedEvents, photos: [photo], meta: {} } });

  const dialogs = [
    { name: 'editor', open: page => page.locator('#btnAdd'), dialog: '#editor' },
    { name: 'title editor', open: page => page.locator('#btnMeta'), dialog: '#metaEditor' },
    { name: 'share sheet', open: page => page.locator('#btnShare'), dialog: '#shareSheet' },
    { name: 'settings', open: page => page.locator('#btnSettings'), dialog: '#settings' },
    { name: 'photo editor', open: page => page.locator('#collage .pt-edit').first(), dialog: '#photoEditor' },
    { name: 'lightbox', open: page => page.locator('#collage .pt-main').first(), dialog: '#lb' },
  ];

  for (const d of dialogs) {
    test(`${d.name}: .wrap is inert, Tab stays inside, Escape restores focus`, async ({ page }) => {
      await openApp(page);
      const opener = d.open(page);
      await opener.focus();
      await opener.click();
      await expect(page.locator(d.dialog)).toBeVisible();
      await expect(page.locator('.wrap')).toHaveJSProperty('inert', true);

      for (let i = 0; i < 30; i++) {
        await page.keyboard.press('Tab');
        const inWrap = await page.evaluate(() => !!(document.activeElement && document.activeElement.closest('.wrap')));
        expect(inWrap, 'focus reached the page behind the dialog on Tab ' + (i + 1)).toBe(false);
      }

      await page.keyboard.press('Escape');
      await expect(page.locator(d.dialog)).toBeHidden();
      await expect(page.locator('.wrap')).toHaveJSProperty('inert', false);
      await expect(opener).toBeFocused();
    });
  }
});
