// The REAL store.js in the browser, against a fake api.github.com (page routes). No real token, no real GitHub.
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import { fakeGitHub, routeGitHub, FAKE_TOKEN } from './github-route.mjs';
import { makeJpeg } from './fixtures.mjs';
import { prepareMoneyPage } from './money-modules.mjs';

const REPO_URL = 'https://api.github.com/repos/Vibe-coder-Milo/altitude-data';

const test = base.extend({
  // Several browser contexts ("devices") that share one fake GitHub repo.
  gh: async ({}, use) => { await use(fakeGitHub()); },
  device: async ({ browser, gh }, use) => {
    const made = [];
    const problems = [];
    async function newDevice(name = 'device') {
      const context = await browser.newContext({ baseURL: 'http://127.0.0.1:' + (process.env.E2E_PORT || 4173), viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', acceptDownloads: true });
      await prepareMoneyPage(context);
      const api = await routeGitHub(context, gh);
      await context.route(u => !['127.0.0.1', 'localhost', 'api.github.com'].includes(u.hostname), route =>
        route.fulfill({ status: 200, contentType: /css/.test(route.request().url()) ? 'text/css' : 'application/octet-stream', body: '' }));
      const everyRequest = [];
      context.on('request', r => { everyRequest.push(r.allHeaders().then(h => ({ url: r.url(), authorization: h.authorization || null }))); });
      const page = await context.newPage();
      // CSP violations and script errors always fail. Failed HTTP loads (the 404 of a first data.json, the 401 test) are expected noise.
      page.on('console', m => {
        if (m.type() !== 'error') return;
        if (/Failed to load resource/.test(m.text())) return;
        problems.push(name + ' console.error: ' + m.text());
      });
      page.on('pageerror', e => problems.push(name + ' pageerror: ' + e.message));
      const dev = { name, context, page, api, everyRequest };
      made.push(dev);
      return dev;
    }
    newDevice.problems = problems;
    await use(newDevice);
    expect(problems, 'console errors, page errors and CSP violations').toEqual([]);
    for (const d of made) await d.context.close();
  },
});

test.skip(({ isMobile }) => isMobile, 'runs once, in the desktop project');

const chip = page => page.locator('#syncChip');
async function openApp(page) {
  await page.goto('/index.html');
  await expect(page.locator('#chart')).not.toContainText('Loading your journey');
  await expect(page.locator('#btnAdd')).toBeVisible();
}
async function addMoment(page, title) {
  await page.locator('#btnAdd').click();
  await page.locator('#edName').fill(title);
  await page.locator('#edSave').click();
  await expect(page.locator('#editor')).toBeHidden();
  await expect(page.locator('#list')).toContainText(title);
}
async function connect(page, token = FAKE_TOKEN) {
  if (!(await page.locator('#settings').isVisible())) await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('GitHub token').fill(token);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByLabel('GitHub token')).toHaveValue('');
}
const closeSettings = async page => { await page.locator('#stClose').click(); await expect(page.locator('#settings')).toBeHidden(); };
const titles = gh => Object.values((gh.json('data.json') || { docs: {} }).docs).map(x => x.d.title);
const synced = page => expect(chip(page)).toHaveText('Synced', { timeout: 20000 });

test('without a token: add a moment, reload, it is still there', async ({ device }) => {
  const { page } = await device();
  await openApp(page);
  await expect(chip(page)).toHaveText('On this device only');
  await expect(page.locator('#chart')).toContainText('No moments here yet');
  await addMoment(page, 'First real moment');
  await page.reload();
  await expect(page.locator('#chart')).not.toContainText('Loading your journey');
  await expect(page.locator('#list')).toContainText('First real moment');
  await expect(page.locator('.mk')).toHaveCount(1);
  await expect(chip(page)).toHaveText('On this device only');
});

test('connect a fake token: the chip reaches "Synced"; the repo holds the moment and never the token', async ({ device, gh }) => {
  const d = await device();
  const { page } = d;
  await openApp(page);
  await addMoment(page, 'Moment for GitHub');
  await connect(page);
  await synced(page);
  await expect(page.locator('#stHint')).toHaveText('Ends in ' + FAKE_TOKEN.slice(-4));
  await expect(page.locator('#stLast')).toHaveText('Just now');

  const data = gh.json('data.json');
  expect(Object.values(data.docs).map(x => x.d.title)).toContain('Moment for GitHub');
  for (const [path] of gh.files) expect(gh.text(path), path).not.toContain(FAKE_TOKEN);
  expect(gh.text('data.json')).not.toContain(FAKE_TOKEN.slice(0, 20));

  // The token is nowhere in the page, in the backup, or in what we send besides the Authorization header.
  expect(await page.content()).not.toContain(FAKE_TOKEN);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up data' }).click()]);
  expect(fs.readFileSync(await dl.path(), 'utf8')).not.toContain(FAKE_TOKEN);
  for (const r of gh.log) if (r.body) expect(r.body).not.toContain(FAKE_TOKEN);
  expect(await page.evaluate(() => JSON.stringify(window.AltitudeStore) + document.documentElement.outerHTML)).not.toContain(FAKE_TOKEN);
  // The page script never reads the token key itself.
  const appSource = await (await page.request.get('/app.js')).text();
  expect(appSource).not.toContain('altitude-sync-token');
  expect(appSource).not.toMatch(/localStorage\.getItem\(['"]altitude/);

  // Authorization goes only to api.github.com, and only for the data repo.
  await closeSettings(page);
  const all = await Promise.all(d.everyRequest);
  const withAuth = all.filter(r => r.authorization);
  expect(withAuth.length).toBeGreaterThan(0);
  for (const r of withAuth) expect(r.url === REPO_URL || r.url.startsWith(REPO_URL + '/'), r.url).toBe(true);
  for (const r of all.filter(r => !r.url.startsWith('https://api.github.com/'))) expect(r.authorization, r.url).toBeNull();
});

test('a second device with the same repo sees the moment, and its photo', async ({ device, gh }) => {
  const a = await device('A');
  await openApp(a.page);
  await addMoment(a.page, 'Shared moment');
  await a.page.locator('#photoFile').setInputFiles({ name: 'p.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(a.page) });
  await expect(a.page.locator('#collage .pt img')).toHaveCount(1);
  await connect(a.page);
  await synced(a.page);
  await expect(a.page.locator('#stPending')).toHaveText('Nothing');
  expect([...gh.files.keys()].some(p => /^assets\/.+\.jpg$/.test(p)), 'the photo file is in the repo').toBe(true);

  const b = await device('B');
  await openApp(b.page);
  await expect(b.page.locator('#list')).not.toContainText('Shared moment');
  await connect(b.page, FAKE_TOKEN);
  await synced(b.page);
  await expect(b.page.locator('#list')).toContainText('Shared moment');
  const img = b.page.locator('#collage .pt img');
  await expect(img).toHaveCount(1);
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
});

test('a refused token (401) says so in plain words and nothing is lost', async ({ device, gh }) => {
  gh.token = 'a_different_token_0123456789abcdef';
  const { page } = await device();
  await openApp(page);
  await addMoment(page, 'Kept locally');
  await connect(page);
  await expect(chip(page)).toHaveText('Sync needs attention', { timeout: 20000 });
  await expect(page.locator('#stStatusLine')).toHaveText('GitHub refused the token. It may have expired. Paste a new one.');
  await expect(page.locator('#list')).toContainText('Kept locally');
  // The paste field is right there, so pasting the right token fixes it without forgetting the old one first.
  gh.token = FAKE_TOKEN;
  await expect(page.locator('#stSyncMsg')).toBeHidden();      // no stale 'Syncing now' next to the error
  await page.locator('#stToken').fill(FAKE_TOKEN);
  await page.locator('#stConnect').click();
  await synced(page);
  await expect(page.locator('#stOff')).toBeHidden();
  expect(titles(gh)).toContain('Kept locally');
});

test('an edit made offline survives a restart and syncs once GitHub is reachable', async ({ device, gh }) => {
  test.setTimeout(60000);
  const { page, context } = await device();
  await openApp(page);
  await connect(page);
  await synced(page);
  await closeSettings(page);

  gh.offline = true; await context.setOffline(true);
  await addMoment(page, 'Written offline');
  await expect(chip(page)).toHaveText('Offline · 1 waiting', { timeout: 20000 });
  expect(titles(gh)).not.toContain('Written offline');

  await context.setOffline(false);          // the page can load again, GitHub still cannot be reached
  await page.reload();
  await expect(page.locator('#list')).toContainText('Written offline');
  gh.offline = false;                        // and now GitHub can
  await synced(page);
  expect(titles(gh)).toContain('Written offline');
});

test('going back online without a reload also syncs', async ({ device, gh }) => {
  const { page, context } = await device();
  await openApp(page);
  await connect(page);
  await synced(page);
  await closeSettings(page);
  gh.offline = true; await context.setOffline(true);
  await addMoment(page, 'Back online soon');
  await expect(chip(page)).toHaveText('Offline · 1 waiting', { timeout: 20000 });
  await context.setOffline(false); gh.offline = false;
  await synced(page);
  expect(titles(gh)).toContain('Back online soon');
});

test('the CSP stops injected script, inline handlers and other hosts', async ({ device }) => {
  const { page } = await device();
  await openApp(page);
  const seen = await page.evaluate(async () => {
    const violations = [];
    document.addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective));
    const s = document.createElement('script'); s.textContent = 'window.__injected = 1'; document.head.append(s);
    const b = document.createElement('button'); b.setAttribute('onclick', 'window.__clicked = 1'); document.body.append(b); b.click();
    let fetched = 'ok'; try { await fetch('https://example.com/x'); } catch (e) { fetched = 'blocked'; }
    await new Promise(r => setTimeout(r, 50));
    return { violations, injected: window.__injected, clicked: window.__clicked, fetched };
  });
  expect(seen.injected).toBeUndefined();
  expect(seen.clicked).toBeUndefined();
  expect(seen.fetched).toBe('blocked');
  expect(seen.violations.join(' ')).toMatch(/script-src/);
  expect(seen.violations.join(' ')).toMatch(/connect-src/);
  // The page has no inline script of its own.
  const html = await (await page.request.get('/index.html')).text();
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/json")[^>]*>/);
  expect(html).toContain('Content-Security-Policy');
  // The violations above are the point of this test; any other console error still fails it.
  const expected = device.problems.filter(p => /Content Security Policy/.test(p));
  expect(expected.length).toBeGreaterThan(0);
  device.problems.splice(0, device.problems.length, ...device.problems.filter(p => !/Content Security Policy/.test(p)));
});
