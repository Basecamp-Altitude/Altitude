// Undo after delete: the bar, restoring the stored document, the kept picture file, and the pending-drops list.
import { test as base } from '@playwright/test';
import { test, expect, openApp, makeJpeg, seedEvents } from './fixtures.mjs';
import { fakeGitHub, routeGitHub } from './github-route.mjs';
import { prepareMoneyPage } from './money-modules.mjs';

const KEY = 'altitude-pending-drops-v1';
const ID = '2022-01-s08';                       // "Led a flagship project", a career example
const mine = { id: 'mine-2021-06', date: '2021-06', title: 'My own moment', type: 'win', score: 2, track: 'career', story: 'Kept', reflection: '', lesson: 'L', people: 'P', createdAt: 5, extraField: { keep: ['me', 1] } };
const bar = page => page.locator('#undoCard');
const msg = page => page.locator('#undoMsg');
const ids = page => page.evaluate(() => window.__store.assets._ids().sort());   // a photo has two files: the picture and its small copy for the album
const stored = (page, path) => page.evaluate(p => { const d = window.__store._docs.get(p); return d === undefined ? null : JSON.parse(JSON.stringify(d)); }, path);
const pendingList = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), KEY);

// Time under the test's control: install before the page opens, then freeze it.
async function clockOpen(page, hash = '') {
  await page.clock.install({ time: new Date() });
  await openApp(page, hash);
  await page.clock.pauseAt(new Date(Date.now() + 5000));
}
async function deleteMoment(page, id) {
  await page.locator('.mk[data-id="' + id + '"]').click();
  await page.locator('#detail').getByRole('button', { name: 'Edit' }).click();
  await page.locator('#edDelete').click();
  await page.locator('#edDelete').click();
  await expect(page.locator('#editor')).toBeHidden();
}
async function addPhotos(page, n) {
  for (let i = 0; i < n; i++) {
    await page.locator('#photoFile').setInputFiles({ name: 'p' + i + '.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, ['#3a7bd5', '#d5693a', '#3ad58a'][i]) });
    await expect(page.locator('#collage .pt')).toHaveCount(i + 1);
  }
}
async function deletePhoto(page, n = 1) {
  await page.getByRole('button', { name: 'Edit caption for photo ' + n }).click();
  await page.locator('#pDelete').click();
  await page.locator('#pDelete').click();
  await expect(page.locator('#photoEditor')).toBeHidden();
}
const removeExamples = async page => { const b = page.locator('#banner').getByRole('button'); await b.click(); await b.click(); };
// Make the next n set() / delete() calls of the fake store reject. Every set() path is logged in window.__sets.
const failNext = (page, what, n = 1) => page.evaluate(([w, count]) => {
  const s = window.__store, orig = s.doc.bind(s);
  window.__fail = window.__fail || { set: 0, delete: 0 }; window.__fail[w] += count;
  if (!window.__sets) {
    window.__sets = [];
    s.doc = path => {
      const ref = orig(path);
      return Object.assign({}, ref, {
        set: async o => { window.__sets.push(path); if (window.__fail.set > 0) { window.__fail.set--; throw new Error('refused'); } return ref.set(o); },
        delete: async () => { if (window.__fail.delete > 0) { window.__fail.delete--; throw new Error('refused'); } return ref.delete(); },
      });
    };
  }
}, [what, n]);
const isOn = page => page.locator('#undoCard.on');

test.describe('moment', () => {
  test.use({ seed: { events: [...seedEvents, mine], photos: [], meta: {} } });

  test('Undo puts back the identical stored document and selects it again', async ({ page }) => {
    await clockOpen(page);
    const before = await stored(page, 'events/' + mine.id);
    expect(before.extraField).toEqual({ keep: ['me', 1] });
    await deleteMoment(page, mine.id);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await expect(bar(page)).not.toContainText('My own moment');
    await expect(page.locator('#undoX')).toHaveAccessibleName('Dismiss');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(await stored(page, 'events/' + mine.id)).toBeNull();
    await expect(page.locator('#list')).not.toContainText('My own moment');
    await expect(page.locator('#detail .d-title')).not.toHaveText('My own moment');

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeHidden();
    const { updatedAt, ...after } = (await stored(page, 'events/' + mine.id));   // the store adds updatedAt itself
    expect(after).toEqual(before);
    await expect(page.locator('#detail .d-title')).toHaveText('My own moment');
    await expect(page.locator('#list')).toContainText('My own moment');
    // "Restored." goes away after 3 seconds.
    await page.mouse.move(5, 5);
    await page.clock.runFor(2500);
    await expect(msg(page)).toHaveText('Restored.');
    await page.clock.runFor(700);
    await expect(msg(page)).toHaveText('');
    await expect(isOn(page)).toHaveCount(0);
  });

  test('without Undo the moment stays gone and the bar leaves after 10 seconds', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.mouse.move(5, 5);
    await page.clock.runFor(9500);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.clock.runFor(700);
    await expect(msg(page)).toHaveText('');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeHidden();
    expect(await stored(page, 'events/' + mine.id)).toBeNull();
  });

  test('the bar survives a change of view, and Undo works from another view', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.getByRole('tab', { name: 'Life' }).click();
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.getByRole('tab', { name: 'All', exact: true }).click();
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.getByRole('tab', { name: 'Life' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    expect(await stored(page, 'events/' + mine.id)).not.toBeNull();
    // It is a career moment: not in this view, so the Life selection did not move to it.
    await expect(page.locator('#list')).not.toContainText('My own moment');
    await page.getByRole('tab', { name: 'Career' }).click();
    await expect(page.locator('#list')).toContainText('My own moment');
  });

  test('a new delete replaces the old bar, and the first delete becomes final', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await deleteMoment(page, ID);
    await expect(isOn(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    expect(await stored(page, 'events/' + ID)).not.toBeNull();
    expect(await stored(page, 'events/' + mine.id)).toBeNull();
  });

  test('without exportAll, the delete works and no Undo is offered', async ({ page }) => {
    await clockOpen(page);
    await page.evaluate(() => { window.__store.exportAll = undefined; });
    await deleteMoment(page, mine.id);
    expect(await stored(page, 'events/' + mine.id)).toBeNull();
    await expect(page.locator('#list')).not.toContainText('My own moment');
    await expect(isOn(page)).toHaveCount(0);
  });

  test('a document missing from exportAll is deleted without Undo', async ({ page }) => {
    await clockOpen(page);
    await page.evaluate(() => { const s = window.__store, o = s.exportAll; s.exportAll = () => { const d = o(); d.events = []; return d; }; });
    await deleteMoment(page, mine.id);
    expect(await stored(page, 'events/' + mine.id)).toBeNull();
    await expect(isOn(page)).toHaveCount(0);
  });

  test('a failed Undo says so, keeps the button and starts the countdown again; retry works', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await failNext(page, 'set');
    await page.mouse.move(5, 5);
    await page.clock.runFor(8000);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Could not undo. Try again.');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(await stored(page, 'events/' + mine.id)).toBeNull();
    await page.mouse.move(5, 5);
    await page.clock.runFor(9000);                              // the full 10 seconds start again
    await expect(msg(page)).toHaveText('Could not undo. Try again.');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    expect(await stored(page, 'events/' + mine.id)).not.toBeNull();
  });
});

test.describe('pausing', () => {
  test.use({ seed: { events: [...seedEvents, mine], photos: [], meta: {} } });

  test('the pointer on the bar pauses it, and at least 3 seconds remain afterwards', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.mouse.move(5, 5);
    await page.clock.runFor(8000);
    await page.locator('#undoMsg').hover();
    await page.clock.runFor(30000);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.mouse.move(5, 5);
    await page.clock.runFor(2800);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.clock.runFor(400);
    await expect(msg(page)).toHaveText('');
  });

  test('focus inside the bar pauses it', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.mouse.move(5, 5);
    await page.locator('#undoBtn').focus();
    await page.clock.runFor(30000);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.locator('#tab-career').focus();
    await page.clock.runFor(9000);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.clock.runFor(1500);
    await expect(msg(page)).toHaveText('');
  });

  test('an open dialog pauses it and makes the bar inert', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.mouse.move(5, 5);
    await expect(page.locator('#undoBar')).toHaveJSProperty('inert', false);
    await page.clock.runFor(6000);
    await page.locator('#btnShare').click();
    await expect(page.locator('#shareSheet')).toBeVisible();
    await expect(page.locator('#undoBar')).toHaveJSProperty('inert', true);
    await expect(page.locator('.wrap')).toHaveJSProperty('inert', true);
    await page.clock.runFor(60000);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await page.locator('#shClose').click();
    await expect(page.locator('#undoBar')).toHaveJSProperty('inert', false);
    await page.clock.runFor(2800);
    await expect(msg(page)).toHaveText('Moment deleted.');      // at least 3 seconds were left
    await page.clock.runFor(7000);
    await expect(msg(page)).toHaveText('');
  });

  test('a hidden page pauses it', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.mouse.move(5, 5);
    const setHidden = v => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, v);
    await setHidden(true);
    await page.clock.runFor(60000);
    await expect(msg(page)).toHaveText('Moment deleted.');
    await setHidden(false);
    await page.clock.runFor(10500);
    await expect(msg(page)).toHaveText('');
  });

  test('when the bar closes with focus on its button, focus moves to the active view tab', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.getByRole('tab', { name: 'Life' }).click();
    await page.locator('#undoX').focus();
    await page.keyboard.press('Enter');
    await expect(msg(page)).toHaveText('');
    await expect(page.locator('#tab-life')).toBeFocused();

    await page.getByRole('tab', { name: 'Career' }).click();
    await deleteMoment(page, ID);
    await page.locator('#undoBtn').focus();
    await page.keyboard.press('Enter');                          // Undo: its button goes away
    await expect(msg(page)).toHaveText('Restored.');
    await expect(page.locator('#tab-career')).toBeFocused();
  });

  test('the bar does not take focus when it appears', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await expect(msg(page)).toHaveText('Moment deleted.');
    expect(await page.evaluate(() => !!document.activeElement.closest('#undoBar'))).toBe(false);
  });
});

test.describe('photo', () => {
  test('the file is kept while Undo is offered; Undo shows the picture again', async ({ page }) => {
    await clockOpen(page);
    await addPhotos(page, 1);
    const files = await ids(page); expect(files).toHaveLength(2);
    await deletePhoto(page);
    await expect(msg(page)).toHaveText('Photo deleted.');
    await expect(page.locator('#collage')).toContainText('No photos yet');
    expect(await ids(page)).toEqual(files);
    const pending = await pendingList(page);
    expect(pending.map(x => x.assetId).sort()).toEqual(files);
    expect(pending.every(x => typeof x.at === 'number')).toBe(true);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    const img = page.locator('#collage .pt img');
    await expect(img).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
    expect(await ids(page)).toEqual(files);
    expect(await pendingList(page)).toBeNull();
    await page.mouse.move(5, 5);
    await page.clock.runFor(20000);
    expect(await ids(page)).toEqual(files);                      // restored: the files are never deleted
  });

  test('the file is deleted after the time', async ({ page }) => {
    await clockOpen(page);
    await addPhotos(page, 1);
    await deletePhoto(page);
    await page.mouse.move(5, 5);
    await page.clock.runFor(9000);
    expect(await ids(page)).toHaveLength(2);
    await page.clock.runFor(1500);
    await expect.poll(() => ids(page)).toEqual([]);
    await expect.poll(() => pendingList(page)).toBeNull();
  });

  test('the file is deleted after Dismiss', async ({ page }) => {
    await clockOpen(page);
    await addPhotos(page, 1);
    await deletePhoto(page);
    expect(await ids(page)).toHaveLength(2);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect.poll(() => ids(page)).toEqual([]);
    await expect.poll(() => pendingList(page)).toBeNull();
  });

  test('a second delete replaces the bar and the first file goes', async ({ page }) => {
    await clockOpen(page);
    await addPhotos(page, 2);
    const both = await ids(page);
    await deletePhoto(page, 1);
    expect(await ids(page)).toHaveLength(4);
    await deletePhoto(page, 1);
    await expect.poll(() => ids(page)).toHaveLength(2);
    await expect(msg(page)).toHaveText('Photo deleted.');
    const left = await ids(page);
    left.forEach(x => expect(both).toContain(x));
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    await expect(page.locator('#collage .pt')).toHaveCount(1);
    expect(await ids(page)).toEqual(left);
  });

  test('a file that cannot be deleted keeps its entry', async ({ page }) => {
    await clockOpen(page);
    await addPhotos(page, 1);
    await page.evaluate(() => { window.__store.assets.delete = async () => { throw new Error('offline'); }; });
    await deletePhoto(page);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(msg(page)).toHaveText('');
    await page.clock.runFor(100);
    expect(await pendingList(page)).toHaveLength(2);
    expect(await ids(page)).toHaveLength(2);
  });

  test('deleting a moment while a photo bar is open makes the photo final', async ({ page }) => {
    await clockOpen(page);
    await addPhotos(page, 1);
    await deletePhoto(page);
    await deleteMoment(page, ID);
    await expect.poll(() => ids(page)).toEqual([]);
    await expect(msg(page)).toHaveText('Moment deleted.');
  });
});

// "The app was closed during the 10 seconds": the entries left in localStorage are dealt with at the next start.
test.describe('pending drops at start', () => {
  // Before the page starts: upload one file for each entry, optionally give one a photo, and write the list.
  const prepare = (page, spec) => page.addInitScript(sp => {
    let real;
    Object.defineProperty(window, 'AltitudeStore', {
      configurable: true, get: () => real,
      set(v) {
        real = { open: async (...a) => {
          const s = await v.open(...a), out = {}, list = [];
          for (const e of sp.entries) {
            const { id } = await s.assets.upload(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), { type: 'image/jpeg' });
            out[e.name] = id; list.push({ assetId: id, at: Date.now() - e.age });
            if (e.used) await s.doc('photos/ph-' + e.name).set({ assetId: id, track: 'career', order: 1, caption: '', when: '', size: 'auto', createdAt: 1 });
          }
          if (sp.failDelete) s.assets.delete = async () => { throw new Error('offline'); };
          localStorage.setItem('altitude-pending-drops-v1', sp.raw === undefined ? JSON.stringify(list) : sp.raw);
          window.__ids = out; return s;
        } };
      },
    });
  }, spec);

  test('an old entry deletes its file, a recent one waits, one whose photo exists again only loses its entry', async ({ page }) => {
    await prepare(page, { entries: [{ name: 'old', age: 5 * 60000 }, { name: 'recent', age: 30000 }, { name: 'used', age: 5 * 60000, used: true }] });
    await page.clock.install({ time: new Date() });
    await openApp(page);
    const map = await page.evaluate(() => window.__ids);
    await expect.poll(() => ids(page)).not.toContain(map.old);
    expect(await ids(page)).toEqual(expect.arrayContaining([map.recent, map.used]));
    await expect.poll(async () => ((await pendingList(page)) || []).map(e => e.assetId)).toEqual([map.recent]);
    await expect(page.locator('#collage .pt')).toHaveCount(1);
    // The recent one is dealt with when it reaches two minutes, if the page is still open.
    await page.clock.runFor(60000);
    expect(await ids(page)).toContain(map.recent);
    await page.clock.runFor(40000);
    await expect.poll(() => ids(page)).toEqual([map.used]);
    expect(await pendingList(page)).toBeNull();
  });

  test('a file that cannot be deleted keeps its entry for the next start', async ({ page }) => {
    await prepare(page, { entries: [{ name: 'old', age: 5 * 60000 }], failDelete: true });
    await openApp(page);
    const map = await page.evaluate(() => window.__ids);
    await page.waitForTimeout(300);
    expect((await pendingList(page)).map(e => e.assetId)).toEqual([map.old]);
    expect(await ids(page)).toContain(map.old);
  });

  for (const [name, raw] of [
    ['not JSON', 'this is {not json'],
    ['an object', '{"assetId":"abc","at":1}'],
    ['bad entries', JSON.stringify([null, 5, 'x', { assetId: 'bad id!', at: 1 }, { assetId: '../x', at: 1 }, { assetId: 'okid', at: 'soon' }, { assetId: 'okid2' }, { assetId: 'okid3', at: null }])],
    ['too many entries', JSON.stringify(Array.from({ length: 500 }, (_, i) => ({ assetId: 'x' + i, at: 1 })))],
  ]) {
    test('damaged localStorage does no harm: ' + name, async ({ page }) => {
      await prepare(page, { entries: [{ name: 'keep', age: 10 }], raw });
      await openApp(page);
      await page.waitForTimeout(200);
      const map = await page.evaluate(() => window.__ids);
      expect(await ids(page)).toContain(map.keep);
      await expect(page.locator('.mk')).toHaveCount(12);
      await deleteMoment(page, ID);                              // deleting still works
      await expect(msg(page)).toHaveText('Moment deleted.');
    });
  }
});

test.describe('examples', () => {
  test('all of them come back with Undo', async ({ page }) => {
    await clockOpen(page);
    const docs = () => page.evaluate(() => JSON.stringify(Array.from(window.__store._docs).filter(([k]) => k.startsWith('events/')).map(([k, v]) => { const { updatedAt, ...r } = v; return [k, r]; }).sort((a, b) => a[0].localeCompare(b[0]))));
    const before = await docs();
    await removeExamples(page);
    await expect(msg(page)).toHaveText('12 examples removed.');
    await expect(page.locator('.mk')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    await expect(page.locator('.mk')).toHaveCount(12);
    expect(await docs()).toBe(before);
  });

  test('an example that failed to delete is not touched; only deleted ones are restored', async ({ page }) => {
    await clockOpen(page);
    await failNext(page, 'delete');
    await removeExamples(page);
    await expect(page.locator('#banner .status')).toHaveText('1 example could not be removed. Try again.');
    await expect(msg(page)).toHaveText('11 examples removed.');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    expect(await page.evaluate(() => window.__sets)).toHaveLength(11);
    await expect(page.locator('.mk')).toHaveCount(12);
  });

  test('a partial undo failure keeps the rest; the retry writes only what is still missing', async ({ page }) => {
    await clockOpen(page);
    await failNext(page, 'set');
    await removeExamples(page);
    await expect(msg(page)).toHaveText('12 examples removed.');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Could not undo. Try again.');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(page.locator('.mk')).toHaveCount(11);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(msg(page)).toHaveText('Restored.');
    await expect(page.locator('.mk')).toHaveCount(12);
    const sets = await page.evaluate(() => window.__sets);
    expect(sets).toHaveLength(13);                               // 12 tries, then only the one that was missing
    expect(new Set(sets).size).toBe(12);
  });
});

test.describe('layout', () => {
  test.use({ seed: { events: [...seedEvents, mine], photos: [], meta: {} } });

  test('the bar fits the screen, has big buttons and causes no sideways scroll', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await expect(msg(page)).toHaveText('Moment deleted.');
    const m = await page.evaluate(() => {
      const r = el => document.querySelector(el).getBoundingClientRect(), c = r('#undoCard');
      return { vw: innerWidth, vh: innerHeight, left: c.left, right: c.right, bottom: c.bottom, width: c.width, undoH: r('#undoBtn').height, xH: r('#undoX').height, xW: r('#undoX').width,
        scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth, z: +getComputedStyle(document.querySelector('#undoBar')).zIndex };
    });
    expect(m.width).toBeLessThanOrEqual(480.5);
    expect(m.left).toBeGreaterThanOrEqual(15.5);
    expect(m.vw - m.right).toBeGreaterThanOrEqual(15.5);
    expect(m.bottom).toBeLessThanOrEqual(m.vh - 7);       // the 8px slide-in may be mid-way while the test clock is frozen
    expect(m.undoH).toBeGreaterThanOrEqual(44);
    expect(m.xH).toBeGreaterThanOrEqual(44); expect(m.xW).toBeGreaterThanOrEqual(44);
    expect(m.scrollW).toBeLessThanOrEqual(m.vw);
    expect(m.bodyScrollW).toBeLessThanOrEqual(m.vw);
    expect(m.z).toBeLessThan(50);
  });

  test('dialogs are above the bar', async ({ page }) => {
    await clockOpen(page);
    await deleteMoment(page, mine.id);
    await page.locator('#btnShare').click();
    const covered = await page.evaluate(() => { const c = document.querySelector('#undoCard').getBoundingClientRect(); const e = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2); return !!e.closest('#shareSheet'); });
    expect(covered).toBe(true);
  });
});

// The real store.js (against a fake GitHub): the restored documents are really stored.
const real = base.extend({
  gh: async ({}, use) => { await use(fakeGitHub()); },
  dev: async ({ browser, gh }, use) => {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:' + (process.env.E2E_PORT || 4173), viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await prepareMoneyPage(context);
    await routeGitHub(context, gh);
    await context.route(u => !['127.0.0.1', 'localhost', 'api.github.com'].includes(u.hostname), route => route.fulfill({ status: 200, contentType: /css/.test(route.request().url()) ? 'text/css' : 'application/octet-stream', body: '' }));
    const page = await context.newPage(), problems = [];
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
    page.on('pageerror', e => problems.push(e.message));
    await use(page);
    expect(problems).toEqual([]);
    await context.close();
  },
});
real.describe('real store', () => {
real.skip(({ isMobile }) => isMobile, 'runs once, in the desktop project');

real('delete and undo a moment and a photo, reload, both are still there', async ({ dev: page }) => {
  await page.goto('/index.html');
  await expect(page.locator('#btnAdd')).toBeVisible();
  await page.locator('#btnAdd').click();
  await page.locator('#edName').fill('Real moment');
  await page.locator('#edStory').fill('A story');
  await page.locator('#edSave').click();
  await expect(page.locator('#list')).toContainText('Real moment');
  await page.locator('#photoFile').setInputFiles({ name: 'p.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page) });
  await expect(page.locator('#collage .pt img')).toHaveCount(1);

  await page.locator('#detail').getByRole('button', { name: 'Edit' }).click();
  await page.locator('#edDelete').click(); await page.locator('#edDelete').click();
  await expect(msg(page)).toHaveText('Moment deleted.');
  await expect(page.locator('#list')).not.toContainText('Real moment');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(msg(page)).toHaveText('Restored.');
  await expect(page.locator('#list')).toContainText('Real moment');
  await expect(page.locator('#detail .d-title')).toHaveText('Real moment');

  await deletePhoto(page);
  await expect(msg(page)).toHaveText('Photo deleted.');
  await expect(page.locator('#collage .pt')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(msg(page)).toHaveText('Restored.');
  await expect(page.locator('#collage .pt img')).toHaveCount(1);

  await page.reload();
  await expect(page.locator('#list')).toContainText('Real moment');
  await expect(page.locator('#detail')).toContainText('A story');
  const img = page.locator('#collage .pt img');
  await expect(img).toHaveCount(1);
  await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
  expect(await pendingList(page)).toBeNull();
});
});
