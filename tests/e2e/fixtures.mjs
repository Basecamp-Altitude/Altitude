// Playwright fixtures: install the fake store as the page's runtime BEFORE the page script runs.
//
// TODAY the page talks to `window.claude.use('db'|'assets'|'user'|'downloads')`.
// This file installs a fake of that runtime on top of fake-store.js.
// To move to `window.AltitudeStore`, see tests/README.md ("Switching the fixture").
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

// Runs inside the page. Receives {seed, canEdit}. Uses createFakeStore from fake-store.js.
function installClaudeRuntime(cfg) {
  const store = window.createFakeStore({ seed: cfg.seed });
  window.__store = store;
  window.__downloads = [];
  // Bytes of an uploaded asset, so the Node side can answer GET /_blob/<id>.
  window.__blobBytes = async id => {
    const b = store.assets._blob(id);
    if (!b) return null;
    const u8 = new Uint8Array(await b.arrayBuffer());
    let s = '';
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return { type: b.type || 'image/jpeg', b64: btoa(s) };
  };
  const db = { collection: n => store.collection(n), doc: p => store.doc(p) };
  const assets = {
    upload: (blob, o) => store.assets.upload(blob, o),
    delete: id => store.assets.delete(id),
  };
  const user = { canEdit: () => cfg.canEdit };
  const downloads = {
    async save(arg) {
      const data = arg.data;
      const rec = { filename: arg.filename };
      if (typeof data === 'string') { rec.kind = 'string'; rec.text = data; rec.size = data.length; }
      else {
        rec.kind = 'blob'; rec.type = data.type; rec.size = data.size;
        rec.head = Array.from(new Uint8Array(await data.arrayBuffer()).slice(0, 8));
      }
      window.__downloads.push(rec);
    },
  };
  const services = { db, assets, user, downloads };
  window.claude = {
    use: async name => {
      if (!(name in services)) throw new Error('unknown service ' + name);
      return services[name];
    },
  };
}

export const test = base.extend({
  // Options (override per file with test.use({...})).
  canEdit: [true, { option: true }],
  seed: [defaultSeed, { option: true }],   // {events, photos, meta}
  // colorScheme is a built-in Playwright option.


  page: async ({ page, canEdit, seed }, use) => {
    const problems = [];
    page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text() + ' @ ' + (m.location().url || '')); });
    page.on('pageerror', e => problems.push('pageerror: ' + e.message));

    await page.addInitScript({
      content: fakeStoreSource + '\n;(' + installClaudeRuntime.toString() + ')(' + JSON.stringify({ seed, canEdit }) + ');',
    });

    // Serve /_blob/<id> from the bytes uploaded to the fake assets service.
    await page.route('**/_blob/*', async route => {
      const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
      try {
        const r = await page.evaluate(i => window.__blobBytes(i), id);
        if (!r) return route.fulfill({ status: 404, body: 'not found' });
        return route.fulfill({ status: 200, contentType: r.type, body: Buffer.from(r.b64, 'base64') });
      } catch { return route.fulfill({ status: 404, body: 'not found' }); }
    });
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

/** Downloads recorded by the fake `downloads.save`. */
export const getDownloads = page => page.evaluate(() => window.__downloads);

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
