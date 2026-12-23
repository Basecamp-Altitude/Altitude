// The Settings panel and the sync chip, driven by the fake store's small sync stand-in.
import { test, expect, openApp, stubShare, getShared, downloadText } from './fixtures.mjs';

const TOKEN = 'github_pat_TESTONLY_0123456789abcdefABCDEF';   // not a real token
const setSync = (page, patch) => page.evaluate(p => window.__store.sync._set(p), patch);
const chip = page => page.locator('#syncChip');
const open = async page => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await expect(page.locator('#settings')).toBeVisible(); };
async function connect(page, token = TOKEN) {
  await page.getByLabel('GitHub token').fill(token);
  await page.getByRole('button', { name: 'Connect' }).click();
}
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test.describe('sync chip and Settings button', () => {
  test('without a token the chip says "On this device only" and opens Settings', async ({ page }) => {
    await openApp(page);
    await expect(chip(page)).toHaveText('On this device only');
    await expect(chip(page).locator('xpath=ancestor-or-self::*[@aria-live]')).toHaveCount(0);   // no announcements
    await chip(page).click();
    await expect(page.locator('#settings')).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings')).toBeHidden();
    await expect(chip(page)).toBeFocused();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.locator('#settings')).toBeVisible();
    await page.locator('#stClose').click();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  });

  test('chip texts for every state, as words', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.__store.sync.configure({ token: 'github_pat_TESTONLY_0123456789abcdefABCDEF' }));
    const cases = [
      [{ state: 'idle', pending: 0, error: null }, 'Synced'],
      [{ state: 'syncing', pending: 0 }, 'Saving…'],
      [{ state: 'idle', pending: 2 }, 'Saving…'],
      [{ state: 'offline', pending: 2, error: null }, 'Offline · 2 waiting'],
      [{ state: 'offline', pending: 0 }, 'Offline'],
      [{ state: 'auth', pending: 0, error: 'token_refused' }, 'Sync needs attention'],
      [{ state: 'error', pending: 1, error: 'server' }, 'Sync needs attention'],
    ];
    for (const [patch, text] of cases) {
      await setSync(page, patch);
      await expect(chip(page), JSON.stringify(patch)).toHaveText(text);
    }
    await page.evaluate(() => window.__store.sync.clear());
    await expect(chip(page)).toHaveText('On this device only');
  });
});

test.describe('Settings: no token', () => {
  test('explains, offers the token field and the how-to', async ({ page }) => {
    await openApp(page);
    await open(page);
    const panel = page.locator('#settings');
    await expect(panel).toContainText('only on this device until you set up sync');
    const input = page.getByLabel('GitHub token');
    await expect(input).toHaveAttribute('type', 'password');
    await expect(input).toHaveAttribute('autocomplete', 'off');
    await expect(input).toHaveAttribute('autocapitalize', 'off');
    await expect(input).toHaveAttribute('spellcheck', 'false');
    await expect(input).toHaveValue('');
    await expect(panel).toContainText('Vibe-coder-Milo/altitude-data');
    await expect(page.getByRole('button', { name: 'Connect' })).toBeVisible();
    const link = panel.locator('a[href="https://github.com/settings/personal-access-tokens/new"]');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(panel.locator('ol.st-how li')).toHaveCount(4);
    await expect(panel).toContainText('Only select repositories');
    await expect(panel).toContainText('Contents to Read and write');
    await expect(panel).toContainText('home-screen app has its own storage');
  });

  test('Connect empties the field, never shows the token, and the chip becomes Synced', async ({ page }) => {
    await openApp(page);
    await open(page);
    await connect(page);
    await expect(page.getByLabel('GitHub token')).toBeHidden();   // the form is gone: we are connected
    await expect(chip(page)).toHaveText('Synced');
    await expect(page.locator('#stHint')).toHaveText('Ends in CDEF');
    await expect(page.locator('#stStatusLine')).toContainText('Synced');
    expect(await page.content()).not.toContain(TOKEN);
    expect(await page.evaluate(() => document.documentElement.outerHTML.includes('TESTONLY'))).toBe(false);
    expect(JSON.stringify(await page.evaluate(() => window.__store.exportAll()))).not.toContain(TOKEN);
    expect(JSON.stringify(await page.evaluate(() => window.__store.sync.status()))).not.toContain(TOKEN);
    // The field is empty again once the token is forgotten and the panel shows the form.
    await page.getByRole('button', { name: 'Forget token on this device' }).click();
    await page.getByRole('button', { name: 'Tap again to forget the token' }).click();
    await expect(page.getByLabel('GitHub token')).toHaveValue('');
  });

  test('a token that cannot be right is refused and the field is still emptied', async ({ page }) => {
    await openApp(page);
    await open(page);
    await connect(page, 'short');
    await expect(page.getByLabel('GitHub token')).toHaveValue('');
    await expect(page.locator('#stSyncMsg')).toContainText('does not look like a GitHub token');
    await expect(chip(page)).toHaveText('On this device only');
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.locator('#stSyncMsg')).toHaveText('Paste your token first.');
  });
});

test.describe('Settings: with a token', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await page.evaluate(t => window.__store.sync.configure({ token: t }), TOKEN);
    await setSync(page, { state: 'idle', pending: 0, lastSyncedAt: Date.now() - 120000, error: null });
  });

  test('status in words, last synced, waiting changes, token hint', async ({ page }) => {
    await open(page);
    await expect(page.locator('#stStatusLine')).toHaveText('Synced. Your journey is up to date on GitHub.');
    await expect(page.locator('#stLast')).toHaveText('2 min ago');
    await expect(page.locator('#stPending')).toHaveText('Nothing');
    await expect(page.locator('#stHint')).toHaveText('Ends in CDEF');
    await setSync(page, { pending: 1 });
    await expect(page.locator('#stPending')).toHaveText('1 change');
    await setSync(page, { pending: 3, state: 'offline' });
    await expect(page.locator('#stPending')).toHaveText('3 changes');
    await expect(page.locator('#stStatusLine')).toContainText('Offline');
  });

  test('Sync now updates "Last synced"', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Sync now' }).click();
    await expect(page.locator('#stLast')).toHaveText('Just now');
  });

  // Every status and error in docs/sync-design.md has its own plain sentence.
  const sentences = {
    token_refused: ['auth', 'GitHub refused the token. It may have expired. Paste a new one.'],
    no_permission: ['auth', 'not allowed to use the altitude-data repository'],
    repo_not_found: ['auth', 'cannot find the altitude-data repository'],
    read_only: ['auth', 'can only read'],
    rate_limited: ['error', 'asked Altitude to slow down'],
    server: ['error', 'GitHub is having trouble'],
    conflict: ['error', 'Another device kept saving'],
    public_repo: ['error', 'repository is public'],
    remote_corrupt: ['error', 'could not be read'],
    remote_newer: ['error', 'Your data was saved by a newer version of Altitude. Reload the app to update.'],
    quota_or_state: ['error', 'no room left'],
    something_new: ['error', 'Syncing hit a problem'],
  };
  for (const [code, [state, text]] of Object.entries(sentences)) {
    test('error ' + code + ' has a plain sentence', async ({ page }) => {
      await open(page);
      await setSync(page, { state, error: code });
      await expect(page.locator('#stStatusLine')).toContainText(text);
      await expect(chip(page)).toHaveText('Sync needs attention');
    });
  }

  test('"Last synced" keeps counting while the panel is open', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-18T10:00:00Z') });
    await page.reload();
    await expect(page.locator('#chart')).not.toContainText('Loading your journey');
    await page.evaluate(t => window.__store.sync.configure({ token: t }), TOKEN);
    await page.evaluate(() => window.__store.sync._set({ state: 'idle', lastSyncedAt: Date.now() }));
    await open(page);
    await expect(page.locator('#stLast')).toHaveText('Just now');
    await page.clock.runFor(130000);
    await expect(page.locator('#stLast')).toHaveText('2 min ago');
  });

  test('Forget token needs a second tap and keeps the data', async ({ page }) => {
    await open(page);
    const before = await page.locator('.mk').count();
    const forget = page.getByRole('button', { name: 'Forget token on this device' });
    await expect(page.locator('#stOn')).toContainText('keeps your data on this device');
    await forget.click();
    await expect(page.locator('#stOn')).toBeVisible();
    await expect(page.locator('#stForget')).toHaveText('Tap again to forget the token');
    await page.locator('#stForget').click();
    await expect(page.locator('#stOff')).toBeVisible();
    await expect(page.locator('#stSyncMsg')).toContainText('Your data stays on this device');
    await expect(chip(page)).toHaveText('On this device only');
    await expect(page.locator('.mk')).toHaveCount(before);
  });

  test('overwritten edits are counted and can be downloaded', async ({ page }) => {
    await page.evaluate(() => window.__store.sync._setConflicts([{ at: 1, path: 'events/x', reason: 'newer_remote', data: { title: 'Mine' } }, { at: 2, path: 'events/y', reason: 'deleted_remote', data: { title: 'Other' } }]));
    await open(page);
    await expect(page.locator('#stConflictLine')).toHaveText('2 overwritten edits are kept on this device, in case you want one back.');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download them' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^altitude-overwritten-edits-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(await downloadText(dl))).toHaveLength(2);
  });

  test('no conflicts, no line', async ({ page }) => {
    await open(page);
    await expect(page.locator('#stConflicts')).toBeHidden();
  });
});

test.describe('Settings: backup and restore', () => {
  const evt = (id, over = {}) => ({ id, track: 'career', date: '2020-05', type: 'win', title: 'Backup moment ' + id, score: 2, story: '', reflection: '', lesson: '', people: '', ...over });
  const file = (name, content) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content)) });
  const backup = { exportedAt: '2026-11-02T09:00:00.000Z', meta: { title: 'Restored title', subtitle: '' }, events: [evt('2018-07-s03'), evt('new-one'), evt('new-two')], photos: [{ id: 'ph1', track: 'career', assetId: 'a1', caption: 'c', when: '', size: 'auto', order: 1 }] };

  test('Back up data in Settings saves altitude-backup-YYYY-MM-DD.json', async ({ page, isMobile }) => {
    test.skip(isMobile, 'download link path is tested on the desktop project');
    await openApp(page);
    await open(page);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up data' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^altitude-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const json = JSON.parse(await downloadText(dl));
    expect(json.events).toHaveLength(18);
    await expect(page.locator('#stBackMsg')).toContainText('hidden ones included, not the photo files');
  });

  test('on a touch device the backup goes through the share sheet', async ({ page }) => {
    await openApp(page);
    await stubShare(page, 'ok');
    await open(page);
    await page.getByRole('button', { name: 'Back up data' }).click();
    await expect.poll(async () => (await getShared(page)).length).toBe(1);
  });

  test('preview, then "Add to what I have" merges', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.locator('#stFile').setInputFiles(file('b.json', backup));
    const prev = page.locator('#stPreview');
    await expect(prev).toBeVisible();
    await expect(page.locator('#stPrevInfo')).toContainText('3 moments and 1 photo');
    await expect(page.locator('#stPrevInfo')).toContainText('2026');
    await expect(page.locator('#stPrevNew')).toHaveText('2 moments and 1 photo in it are new compared with this device.');
    await expect(prev).toContainText('Photo files are not inside a backup');
    await expect(prev).toContainText('also replaces the synced copy on your other devices');
    await page.getByRole('button', { name: 'Add to what I have' }).click();
    await expect(page.locator('#stBackMsg')).toContainText('imported');
    await expect(page.locator('#stBackMsg')).toContainText('0 skipped');
    await expect(prev).toBeHidden();
    const ids = await page.evaluate(() => window.__store.exportAll().events.map(e => e.id));
    expect(ids).toHaveLength(20);
    expect(ids).toContain('new-one');
    await expect(page.locator('#stFile')).toHaveValue('');
  });

  test('"Replace everything" needs a second tap and leaves only the backup', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.locator('#stFile').setInputFiles(file('b.json', backup));
    const replace = page.getByRole('button', { name: 'Replace everything' });
    await replace.click();
    await expect(page.locator('#stReplace')).toHaveText('Tap again to replace everything');
    expect(await page.evaluate(() => window.__store.exportAll().events.length)).toBe(18);
    await page.locator('#stReplace').click();
    await expect(page.locator('#stBackMsg')).toContainText('Restored');
    await expect(page.locator('#stBackMsg')).toContainText('The copy of what was here before is in your files.');
    const ids = await page.evaluate(() => window.__store.exportAll().events.map(e => e.id).sort());
    expect(ids).toEqual(['2018-07-s03', 'new-one', 'new-two']);
  });

  test('Replace everything first saves a copy of what is here, and warns when the backup is older than the latest change', async ({ page, isMobile }) => {
    test.skip(isMobile, 'download link path is tested on the desktop project');
    await openApp(page);
    await page.evaluate(() => window.__store.doc('events/fresh').set({ track: 'career', date: '2026-01', type: 'win', title: 'Fresh', score: 2, story: '', reflection: '', lesson: '', people: '' }));
    await open(page);
    await page.locator('#stFile').setInputFiles(file('b.json', Object.assign({}, backup, { exportedAt: '2020-01-02T09:00:00.000Z' })));
    await expect(page.locator('#stPrevOld')).toContainText('This backup is older than your latest change here');
    await page.locator('#stReplace').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#stReplace').click()]);
    expect(dl.suggestedFilename()).toMatch(/^altitude-before-restore-\d{4}-\d{2}-\d{2}\.json$/);
    const before = JSON.parse(await downloadText(dl));
    expect(before.events.map(e => e.id)).toContain('fresh');
    await expect(page.locator('#stBackMsg')).toContainText('Restored');
  });

  test('Cancel closes the preview and changes nothing', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.locator('#stFile').setInputFiles(file('b.json', backup));
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#stPreview')).toBeHidden();
    expect(await page.evaluate(() => window.__store.exportAll().events.length)).toBe(18);
  });

  for (const [label, content] of [['not JSON', 'this is not json'], ['a JSON list', '[1,2,3]'], ['JSON of another kind', '{"hello":"world"}'], ['events that are not a list', '{"events":"nope"}']]) {
    test('a bad file (' + label + ') gives a clear message and changes nothing', async ({ page }) => {
      await openApp(page);
      await open(page);
      await page.locator('#stFile').setInputFiles(file('bad.json', content));
      await expect(page.locator('#stBackMsg')).toContainText('not an Altitude backup');
      await expect(page.locator('#stBackMsg')).toContainText('nothing was changed');
      await expect(page.locator('#stPreview')).toBeHidden();
      expect(await page.evaluate(() => window.__store.exportAll().events.length)).toBe(18);
    });
  }

  test('a file over 20 MB is refused without reading it', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.locator('#stFile').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(21 * 1024 * 1024, 32) });
    await expect(page.locator('#stBackMsg')).toContainText('larger than 20 MB');
    await expect(page.locator('#stPreview')).toBeHidden();
  });

  test('items the store cannot read are counted as skipped', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.locator('#stFile').setInputFiles(file('b.json', { events: [evt('ok-1'), { id: 'bad id!' }, 'junk'], photos: [] }));
    await expect(page.locator('#stPrevInfo')).toContainText('1 moment and 0 photos');
    await page.getByRole('button', { name: 'Add to what I have' }).click();
    await expect(page.locator('#stBackMsg')).toContainText('1 item imported, 2 skipped');
  });
});

test.describe('Settings: dialog behaviour', () => {
  test('arrow keys do not move the chart and Escape closes only Settings', async ({ page }) => {
    await openApp(page);
    const before = await page.locator('#detail .d-title').textContent();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#detail .d-title')).toHaveText(before);
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings')).toBeHidden();
    await expect(page.locator('#detail .d-title')).toHaveText(before);
  });

  test('typing in the token field is not lost to shortcuts and closing clears it', async ({ page }) => {
    await openApp(page);
    await open(page);
    await page.getByLabel('GitHub token').fill('abc');
    await page.keyboard.press('ArrowLeft');
    await page.locator('#stClose').click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByLabel('GitHub token')).toHaveValue('');
  });

  test('fits the screen and touch targets are at least 44 px', async ({ page }) => {
    await openApp(page);
    await expect(chip(page).locator('.chip')).toBeVisible();
    const hit = await chip(page).boundingBox();
    expect(hit.height).toBeGreaterThanOrEqual(44);
    await open(page);
    expect(await noOverflow(page)).toBe(true);
    const sheet = await page.locator('#settings .sheet').boundingBox();
    const vw = page.viewportSize().width;
    expect(sheet.x).toBeGreaterThanOrEqual(0);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(vw);
    for (const sel of ['#stClose', '#stToken', '#stConnect', '#stBackup', '#stRestore']) {
      const b = await page.locator(sel).boundingBox();
      expect(b.height, sel).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('Settings: dark', () => {
  test.use({ colorScheme: 'dark' });
  test('opens in dark mode', async ({ page }) => {
    await openApp(page);
    await open(page);
    await expect(page.locator('#settings .sheet')).toBeVisible();
    const bg = await page.locator('#settings .sheet').evaluate(e => getComputedStyle(e).backgroundColor);
    expect(bg).toBe('rgb(21, 29, 38)');
  });
});

test.describe('Settings: a read-only snapshot page', () => {
  test.use({ canEdit: false });
  test('has no Settings button and no sync chip, and never opens the store', async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(window, 'AltitudeStore', { get() { window.__storeTouched = true; return undefined; }, configurable: true }); });
    await openApp(page);
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeHidden();
    await expect(chip(page)).toBeHidden();
    expect(await page.evaluate(() => !!window.__storeTouched)).toBe(false);
    await expect(page.locator('.mk')).toHaveCount(12);
  });
});

test.describe('appearance', () => {
  const bg = page => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  test('Dark and Light override the device; Match device follows it; the choice survives a reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    expect(await bg(page)).toBe('rgb(246, 247, 249)');
    await open(page);
    await expect(page.getByRole('radio', { name: 'Match device' })).toBeChecked();
    await page.locator('label[for="thDark"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await bg(page)).toBe('rgb(14, 20, 27)');
    expect(await page.locator('meta[name="theme-color"]').first().getAttribute('content')).toBe('#0E141B');
    await page.reload(); await page.locator('#chart').waitFor();
    expect(await bg(page)).toBe('rgb(14, 20, 27)');                 // set before the page draws
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
    await page.locator('label[for="thLight"]').click();
    expect(await bg(page)).toBe('rgb(246, 247, 249)');               // light even on a dark device
    await page.locator('label[for="thAuto"]').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./);
    expect(await bg(page)).toBe('rgb(14, 20, 27)');                 // back to the device
    expect(await page.evaluate(() => localStorage.getItem('altitude-theme'))).toBeNull();
    await page.getByRole('radio', { name: 'Light' }).focus();       // keyboard works too
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
});
