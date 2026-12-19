// Playwright fixtures: install the fake store as the page's runtime BEFORE the page script runs.
//
// The page gets its data from `window.AltitudeStore.open()` (store.js). The real store.js would overwrite the fake,
// so the request for store.js is answered with fake-store.js plus one line that defines window.AltitudeStore.
// A read-only "viewer" test (canEdit: false) gets a page with a `<script type="application/json" id="snapshot">`
// element instead, which never opens the store.
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareMoneyPage } from './money-modules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeStoreSource = fs.readFileSync(path.join(here, 'fake-store.js'), 'utf8');
const rawSeed = JSON.parse(fs.readFileSync(path.join(here, 'seed.json'), 'utf8'));

// The seed file has planned moments in 2027. Keep them in the future whenever the tests run.
function futureProof(events) {
  const now = new Date();
  const thisMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  return events.map(e => {
    if (!/-exp$/.test(e.id) || e.date > thisMonth) return e;
    const y = now.getFullYear() + 1;
    return { ...e, date: y + e.date.slice(4) };
  });
}

export const seedEvents = futureProof(rawSeed);
export const defaultSeed = { events: seedEvents, photos: [], meta: {} };

function snapshotTag(seed) {
  const json = JSON.stringify({ meta: seed.meta || {}, events: seed.events || [], photos: seed.photos || [] }).replace(/</g, '\\u003c');
  return '<script type="application/json" id="snapshot">' + json + '</script>';
}

// Code that stands in for store.js: the fake, opened with the test's seed.
function fakeStoreScript(seed) {
  return fakeStoreSource + '\n;(function(){ const store = window.createFakeStore({ seed: ' + JSON.stringify(seed) + ' });' +
    ' window.__store = store; window.AltitudeStore = { open: async () => store }; })();';
}

export const test = base.extend({
  // Options (override per file with test.use({...})).
  canEdit: [true, { option: true }],   // false: the page is a read-only snapshot
  seed: [defaultSeed, { option: true }],   // {events, photos, meta}
  // colorScheme is a built-in Playwright option.

  page: async ({ page, canEdit, seed }, use) => {
    const problems = [];
    page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text() + ' @ ' + (m.location().url || '')); });
    page.on('pageerror', e => problems.push('pageerror: ' + e.message));

    await prepareMoneyPage(page);
    await page.route('**/store.js', route => route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fakeStoreScript(seed) }));
    if (!canEdit) {
      await page.route('**/index.html', async route => {
        const res = await route.fetch();
        const html = (await res.text()).replace('<script src="store.js">', () => snapshotTag(seed) + '<script src="store.js">');
        await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      });
    }
    // No network: answer web fonts etc. with an empty response so they cause no console errors.
    await page.route(u => !['127.0.0.1', 'localhost'].includes(u.hostname), route => {
      const u = route.request().url();
      return route.fulfill({ status: 200, contentType: /css/.test(u) ? 'text/css' : 'application/octet-stream', body: '' });
    });

    await use(page);
    expect(problems, 'console errors / page errors').toEqual([]);
  },
});

export { expect };

/** Open the app (optionally with a hash such as '#life') and wait until the data has loaded. */
export async function openApp(page, hash = '') {
  await page.goto('/index.html' + hash);
  await expect(page.locator('#chart')).not.toContainText('Loading your journey');
  await expect(page.locator('#chart')).toBeVisible();
}

/**
 * Make the page's file saving observable. On a desktop (mouse) page saveFile uses a download link: use
 * `page.waitForEvent('download')`. For the touch path, call this first: it installs a fake
 * navigator.share/canShare (mode 'ok' | 'abort' | 'expired' | 'unsupported') and reports the pointer as coarse.
 */
export async function stubShare(page, mode = 'ok') {
  await page.evaluate(m => {
    window.__shared = [];
    window.__shareMode = m;
    const real = window.matchMedia.bind(window);
    window.matchMedia = q => (/pointer:\s*coarse/.test(q)
      ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
      : real(q));
    navigator.canShare = m === 'unsupported' ? undefined : d => !!(d && d.files && d.files.length);
    navigator.share = async d => {
      const f = d.files[0], mode = window.__shareMode;
      if (mode === 'abort') throw new DOMException('cancelled', 'AbortError');
      if (mode === 'expired') throw new DOMException('no gesture', 'NotAllowedError');
      window.__shared.push({ name: f.name, type: f.type, size: f.size, text: f.type.includes('json') ? await f.text() : null });
    };
  }, mode);
}
export const setShareMode = (page, mode) => page.evaluate(m => { window.__shareMode = m; }, mode);
export const getShared = page => page.evaluate(() => window.__shared);

/** Read a Playwright download (a saved file) as text. */
export async function downloadText(download) {
  const fs = await import('node:fs');
  return fs.readFileSync(await download.path(), 'utf8');
}

/** Make the legend usable on narrow screens, where the Key panel starts closed. */
export async function openKey(page) {
  if (!(await page.locator('#keyBox').evaluate(d => d.open))) await page.locator('#keyLbl').click();
}

/** A real small JPEG, drawn in the browser. Returns a Buffer. */
export async function makeJpeg(page, colour = '#3a7bd5') {
  const b64 = await page.evaluate(async c => {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48;
    const g = cv.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 64, 48); g.fillStyle = '#fff'; g.fillRect(8, 8, 24, 16);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
    const u8 = new Uint8Array(await blob.arrayBuffer()); let s = '';
    for (const b of u8) s += String.fromCharCode(b);
    return btoa(s);
  }, colour);
  return Buffer.from(b64, 'base64');
}
