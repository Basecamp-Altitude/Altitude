// The Money tab. All figures here are made up. The real money-store.js, money-calc.js and money-charts.js run in the page
// and the passphrase key uses 1000 rounds through a test-only hook.
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import { test, openApp } from './fixtures.mjs';
import { fakeGitHub, routeGitHub, FAKE_TOKEN } from './github-route.mjs';
import { prepareMoneyPage } from './money-modules.mjs';

const PASS = 'correct horse battery';
const SHOTS = process.env.MONEY_SHOTS || '';

const pad = n => String(n).padStart(2, '0');
const monthAgo = k => { const d = new Date(new Date().getFullYear(), new Date().getMonth() - k, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const dayIn = (k, day = 5) => monthAgo(k) + '-' + pad(day);
const moneyTab = page => page.getByRole('tab', { name: 'Wealth', exact: true });
const journeyTab = page => page.getByRole('tab', { name: 'Journey', exact: true });
const sheet = page => page.locator('#moSheet');

async function openMoney(page, hash = '') {
  await openApp(page, hash);
  await moneyTab(page).click();
}
async function setPassphrase(page, pass = PASS) {
  await page.getByLabel('Passphrase', { exact: true }).fill(pass);
  await page.getByLabel('Type it again').fill(pass);
  await page.getByRole('button', { name: 'Set passphrase' }).click();
  await expect(page.getByText('Add your first month to see your net worth.')).toBeVisible();
}
async function unlock(page, pass = PASS) {
  await page.getByLabel('Passphrase', { exact: true }).fill(pass);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
}

/* Made-up records written through the opened store (the page keeps it as window.__money in tests). */
const SEED = {
  accounts: { a1: { name: 'Everyday', group: 'cash', grows: false, order: 0, closedFrom: '' }, a2: { name: 'Brokerage', group: 'investments', grows: true, order: 10, closedFrom: '' },
    a3: { name: 'CPF ordinary', group: 'cpf', grows: true, order: 20, closedFrom: '' }, a4: { name: 'Property reserve', group: 'reserved', grows: false, order: 30, closedFrom: '' } },
  balances: i => ({ a1: 1230000 + i * 50000, a2: 4870000 + i * 100000, a3: 2100000 + i * 150000, a4: 3000000 }),
};
async function seedMoney(page) {
  await page.evaluate(async ({ SEEDA, months, days, now }) => {
    const m = window.__money;
    for (const [id, a] of Object.entries(SEEDA)) await m.set('accounts/' + id, a);
    for (let i = 0; i < months.length; i++) {
      const b = { a1: 1230000 + i * 50000, a2: 4870000 + i * 100000, a3: 2100000 + i * 150000, a4: 3000000 };
      await m.set('months/' + months[i], { balances: b, asOf: '', note: i === 3 ? 'Tax refund' : '' });
    }
    await m.set('properties/h1', { name: 'New flat', price: 100000000, bookedOn: days.booked, keysOn: '', keysExpected: days.keys, values: [], loan: { ratePct: 3.5, termMonths: 300 }, loanBalances: [], payFrom: 'a1' });
    await m.set('payments/y1', { propertyId: 'h1', date: days.booked, due: '', label: 'Booking fee', amount: 5000000, source: 'cash', accountId: 'a1', kind: 'price', paid: true });
    await m.set('payments/y2', { propertyId: 'h1', date: days.booked, due: '', label: 'First stage', amount: 15000000, source: 'cpf', accountId: 'a3', kind: 'price', paid: true });
    await m.set('payments/y3', { propertyId: 'h1', date: '', due: days.due, label: 'Second stage', amount: 10000000, source: 'loan', accountId: '', kind: 'price', paid: false });
    await m.set('payments/y4', { propertyId: 'h1', date: days.booked, due: '', label: 'Stamp duty', amount: 4000000, source: 'cash', accountId: 'a1', kind: 'cost', paid: true });
    await m.set('payments/y5', { propertyId: 'h1', date: '', due: '', label: 'Third stage', amount: 20000000, source: 'cash', accountId: 'a1', kind: 'price', paid: false });
    await m.set('salary/s1', { from: '2022-01', title: 'Analyst', monthly: 600000, note: '' });
    await m.set('salary/s2', { from: '2024-07', title: 'Senior analyst', monthly: 800000, note: '' });
    await m.set('bonuses/b1', { paidOn: '2025-03', amount: 1500000, kind: 'cash', note: '' });
  }, { SEEDA: SEED.accounts, months: [5, 4, 3, 2, 1, 0].map(monthAgo), days: { booked: dayIn(4), keys: monthAgo(-14), due: monthAgo(-3) }, now: monthAgo(0) });
}
const SEED_AMOUNTS = ['12,300', '61,500', '48,700', '12300', '1230000', '4870000', '2100000', '3000000', '48,700', '21,000', '30,000', '1,000,000', '100000000', '600000', '800000', '5,000,000'];

async function openMoneyWithData(page) {
  await openMoney(page);
  await setPassphrase(page);
  await seedMoney(page);
  await expect(page.locator('.mo-big')).toBeVisible();
}
const noSideways = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/* ===== a second kind of "device": the real store.js with a fake GitHub, so reloads keep what was saved ===== */
const dev = base.extend({
  gh: async ({}, use) => { await use(fakeGitHub()); },
  device: async ({ browser, gh }, use) => {
    const made = [], problems = [];
    await use(async name => {
      const context = await browser.newContext({ baseURL: 'http://127.0.0.1:' + (process.env.E2E_PORT || 4173), viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      await prepareMoneyPage(context);
      const api = await routeGitHub(context, gh);
      await context.route(u => !['127.0.0.1', 'localhost', 'api.github.com'].includes(u.hostname), r => r.fulfill({ status: 200, contentType: /css/.test(r.request().url()) ? 'text/css' : 'application/octet-stream', body: '' }));
      const bodies = [];
      context.on('request', r => { const b = r.postData(); if (b) bodies.push(b); });
      const page = await context.newPage();
      page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
      page.on('pageerror', e => problems.push(e.message));
      const d = { context, page, api, bodies }; made.push(d); return d;
    });
    expect(problems).toEqual([]);
    for (const d of made) await d.context.close();
  },
});

dev.describe('real store', () => {
dev.skip(({ isMobile }) => isMobile, 'runs once, in the desktop project');

dev('first use: passphrase, accounts, first month, second month filled in, overview, reload, lock, unlock', async ({ device }) => {
  const { page } = await device();
  await openMoney(page);
  await expect(page.getByRole('heading', { name: 'Keep your finances beside your journey' })).toBeVisible();
  await expect(page.getByText('Your figures are encrypted on this device before they sync. Choose a passphrase that only you know.')).toBeVisible();
  await setPassphrase(page);
  // accounts
  await page.getByRole('button', { name: 'Add accounts' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  for (const [name, group] of [['Everyday', 'cash'], ['Brokerage', 'investments']]) {
    await sheet(page).getByRole('button', { name: 'Add an account' }).click();
    await sheet(page).getByLabel('Name').fill(name);
    await sheet(page).getByLabel('Group').selectOption(group);
    await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page).getByText(name, { exact: true })).toBeVisible();
  }
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await expect(sheet(page)).toBeHidden();
  // first month: two months back, so the next one can be filled in from it
  const first = monthAgo(2), second = monthAgo(1);
  await page.getByRole('button', { name: 'Update balances' }).first().click();
  await sheet(page).getByLabel('Month, month').selectOption(String(+first.slice(5)));
  await sheet(page).getByLabel('Month, year').fill(first.slice(0, 4));
  await sheet(page).getByLabel('Everyday').fill('12,300');
  await sheet(page).getByLabel('Brokerage', { exact: true }).fill('$48 700');
  await sheet(page).getByLabel('Brokerage', { exact: true }).blur();
  await expect(sheet(page).getByText('Total $61,000')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheet(page)).toBeHidden();
  await expect(page.locator('.mo-big')).toHaveText('$61,000');
  // second month: balances are filled in from the first
  await page.getByRole('button', { name: 'Update balances' }).first().click();
  await sheet(page).getByLabel('Month, month').selectOption(String(+second.slice(5)));
  await sheet(page).getByLabel('Month, year').fill(second.slice(0, 4));
  await expect(sheet(page).getByLabel('Everyday')).toHaveValue('12,300');
  await expect(sheet(page).getByLabel('Brokerage', { exact: true })).toHaveValue('48,700');
  await expect(sheet(page).getByText('Last month\u2019s balances are filled in. Change what has moved.')).toBeVisible();
  await sheet(page).getByLabel('Brokerage', { exact: true }).fill('49,700');
  await expect(sheet(page).getByText('Total $62,000, up $1,000')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.mo-big')).toHaveText('$62,000');
  await expect(page.locator('.mo-change')).toContainText('Up $1,000');
  await expect(page.locator('#moChart svg.mc-svg')).toBeVisible();
  // reload: the app opens on Career, Money opens without asking again
  await page.reload();
  await expect(page.locator('#chart')).not.toContainText('Loading your journey');
  await expect(page.getByRole('tab', { name: 'Career' })).toHaveAttribute('aria-selected', 'true');
  await moneyTab(page).click();
  await expect(page.locator('.mo-big')).toHaveText('$62,000');
  // lock, wrong passphrase, unlock
  await page.getByRole('button', { name: 'Lock and security' }).click();
  await sheet(page).getByRole('button', { name: 'Lock Wealth on this device' }).click();
  await expect(page.getByRole('heading', { name: 'Wealth is locked on this device' })).toBeVisible();
  await expect(page.locator('.mo-big')).toHaveCount(0);
  await unlock(page, 'not the passphrase');
  await expect(page.getByText('That passphrase is not correct. Try again.')).toBeVisible();
  await expect(page.getByLabel('Passphrase', { exact: true })).toHaveValue('');
  await unlock(page);
  await expect(page.locator('.mo-big')).toHaveText('$62,000');
});

dev('a second device: locked until the passphrase is typed, then shows the same figures', async ({ device }) => {
  const connect = async page => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByLabel('GitHub token').fill(FAKE_TOKEN);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.locator('#stClose').click();
    await expect(page.locator('#syncChip')).toHaveText('Synced', { timeout: 20000 });
  };
  const a = (await device()).page;
  await openMoney(a); await connect(a); await setPassphrase(a); await seedMoney(a);
  await expect(a.locator('.mo-big')).toBeVisible();
  const figure = await a.locator('.mo-big').textContent();
  await expect(a.locator('#syncChip')).toHaveText('Synced', { timeout: 20000 });
  await a.waitForTimeout(3500);   // the background sync is delayed a little after an edit
  const b = (await device()).page;
  await openMoney(b); await connect(b);
  await expect(b.getByRole('heading', { name: 'Wealth is locked on this device' })).toBeVisible();
  await unlock(b);
  await expect(b.locator('.mo-big')).toHaveText(figure);
  await expect(b.locator('.mo-note')).toHaveCount(0);
});

dev('nothing readable reaches storage or the network, and the passphrase never does', async ({ device, gh }) => {
  const d = await device(), { page } = d;
  await openMoney(page);
  await setPassphrase(page);
  await seedMoney(page);
  await journeyTab(page).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('GitHub token').fill(FAKE_TOKEN);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.locator('#stClose')).toBeVisible();
  await page.locator('#stClose').click();
  await expect(page.locator('#syncChip')).toHaveText('Synced', { timeout: 20000 });
  const dump = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)) + location.href + document.title);
  const sent = d.bodies.join('\n') + '\n' + gh.log.map(l => (l.body || '') + l.url).join('\n') + '\n' + [...gh.files.keys()].map(k => gh.text(k)).join('\n');
  for (const text of [dump, sent]) {
    for (const w of [PASS, 'correct horse', 'Everyday', 'Brokerage', 'New flat', 'Senior analyst', 'Stamp duty', ...SEED_AMOUNTS]) expect(text, w).not.toContain(w);
  }
  // the page itself shows them only on the Money tab
  await moneyTab(page).click();
  await expect(page.locator('.mo-big')).toBeVisible();
});

});

/* ===== the page with the in-memory store ===== */
test.describe('locked states', () => {
  test('first visit, mismatch, weak passphrase, wrong passphrase, unlock', async ({ page }) => {
    await openMoney(page);
    await expect(page.getByRole('heading', { name: 'Keep your finances beside your journey' })).toBeVisible();
    await expect(page.getByText('Use at least 10 characters. A few unrelated words work well.')).toBeVisible();
    await expect(page.getByText('If you forget this passphrase, nobody can recover your figures. Keep a copy somewhere safe.')).toBeVisible();
    const f1 = page.getByLabel('Passphrase', { exact: true });
    await expect(f1).toHaveAttribute('type', 'password');
    await expect(f1).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.getByLabel('Type it again')).toHaveAttribute('autocomplete', 'new-password');
    await page.getByRole('button', { name: 'Show', exact: true }).first().click();
    await expect(f1).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Hide', exact: true }).first().click();
    await expect(f1).toHaveAttribute('type', 'password');
    await f1.fill(PASS); await page.getByLabel('Type it again').fill(PASS + 'x');
    await page.getByRole('button', { name: 'Set passphrase' }).click();
    await expect(page.getByText('The two passphrases do not match.')).toBeVisible();
    await expect(f1).toHaveValue('');
    await f1.fill('short'); await page.getByLabel('Type it again').fill('short');
    await page.getByRole('button', { name: 'Set passphrase' }).click();
    await expect(page.locator('.status').filter({ hasText: 'Use at least 10 characters.' })).toBeVisible();
    await setPassphrase(page);
    await page.getByRole('button', { name: 'Lock and security' }).click();
    await sheet(page).getByRole('button', { name: 'Lock Wealth on this device' }).click();
    await expect(page.getByRole('heading', { name: 'Wealth is locked on this device' })).toBeVisible();
    await expect(page.getByText('Enter your passphrase. Wealth locks itself after 15 minutes away.')).toBeVisible();
    await expect(page.getByLabel('Passphrase', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
    await unlock(page, 'wrong wrong wrong');
    await expect(page.getByText('That passphrase is not correct. Try again.')).toBeVisible();
    await unlock(page);
    await expect(page.getByText('Add your first month to see your net worth.')).toBeVisible();
  });

  test('unlocking shows "Unlocking…" and a second tap does nothing', async ({ page }) => {
    await openMoney(page);
    await setPassphrase(page);
    await page.evaluate(() => { const m = window.__money, u = m.unlock; window.__unlocks = 0; m.unlock = async p => { window.__unlocks++; await new Promise(r => setTimeout(r, 700)); return u.call(m, p); }; });
    await page.getByRole('button', { name: 'Lock and security' }).click();
    await sheet(page).getByRole('button', { name: 'Lock Wealth on this device' }).click();
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    const busy = page.getByRole('button', { name: 'Unlocking…' });
    await expect(busy).toBeDisabled();
    await busy.click({ force: true }).catch(() => {});
    await expect(page.getByText('Add your first month to see your net worth.')).toBeVisible();
    expect(await page.evaluate(() => window.__unlocks)).toBe(1);
  });

  test('Money must sync before it can be set up', async ({ page }) => {
    await openApp(page);
    await page.evaluate(async () => { await window.__store.sync.configure({ token: 'a'.repeat(30) }); window.__store.sync.syncNow = async () => ({ state: 'offline' }); });
    await moneyTab(page).click();
    await setPassphrase(page).catch(() => {});
    await expect(page.getByText('Altitude must sync before Wealth can be set up. Check your connection and try again.')).toBeVisible();
    await expect(page.getByLabel('Passphrase', { exact: true })).toHaveValue('');
  });

  test('figures saved under another passphrase, and records that cannot be read', async ({ page }) => {
    await openMoney(page);
    await setPassphrase(page);
    await page.evaluate(async () => {
      await window.__store.doc('money/r' + 'a'.repeat(32)).set({ v: 1, k: 'zzzzzzzzzzzzzzzz', c: 'AAAA' });
      await window.__store.doc('money/r' + 'b'.repeat(32)).set({ v: 2, k: 'zzzzzzzzzzzzzzzz', c: 'AAAA' });
    });
    await expect(page.getByText('Some figures were saved with a different passphrase. Enter it to bring them together.')).toBeVisible();
    await expect(page.getByText('1 saved record could not be read and was left out. Your other figures are not affected.')).toBeVisible();
  });

  test('change passphrase, then erase in two steps', async ({ page }) => {
    await openMoney(page);
    await setPassphrase(page);
    await page.getByRole('button', { name: 'Lock and security' }).click();
    await sheet(page).getByRole('button', { name: 'Change passphrase' }).click();
    await sheet(page).getByLabel('Current passphrase').fill('totally wrong one');
    await sheet(page).getByLabel('New passphrase', { exact: true }).fill('another long phrase');
    await sheet(page).getByLabel('Type the new passphrase again').fill('another long phrase');
    await sheet(page).getByRole('button', { name: 'Change passphrase' }).click();
    await expect(sheet(page).getByText('That passphrase is not correct. Try again.')).toBeVisible();
    await sheet(page).getByLabel('Current passphrase').fill(PASS);
    await sheet(page).getByLabel('New passphrase', { exact: true }).fill('another long phrase');
    await sheet(page).getByLabel('Type the new passphrase again').fill('another long phrase');
    await sheet(page).getByRole('button', { name: 'Change passphrase' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Passphrase changed' })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Done' }).click();
    // erase
    await page.getByRole('button', { name: 'Lock and security' }).click();
    await sheet(page).getByRole('button', { name: 'Erase all Wealth data' }).click();
    await expect(sheet(page).getByText('Erase all Wealth data. This removes your figures from every device and cannot be undone.')).toBeVisible();
    await expect(sheet(page)).toContainText('your accounts and monthly balances');
    await expect(sheet(page)).toContainText('Your career and life moments and photos are not touched.');
    await sheet(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(page.getByText('Add your first month to see your net worth.')).toBeVisible();
    await page.getByRole('button', { name: 'Lock and security' }).click().catch(() => {});
  });

  test('erase from the locked screen goes back to the first visit', async ({ page }) => {
    await openMoney(page);
    await setPassphrase(page);
    await page.getByRole('button', { name: 'Lock and security' }).click();
    await sheet(page).getByRole('button', { name: 'Lock Wealth on this device' }).click();
    await page.getByRole('button', { name: 'Forgot your passphrase?' }).click();
    await sheet(page).getByRole('button', { name: 'Continue' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Erase everything?' })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Erase all Wealth data' }).click();
    await expect(page.getByRole('heading', { name: 'Keep your finances beside your journey' })).toBeVisible();
  });
});

test.describe('the tab in the page', () => {
  test('the app never opens on Money, whatever was stored or typed in the address', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('journeyView', 'money'); } catch (e) {} });
    await openApp(page, '#money');
    await expect(page.getByRole('tab', { name: 'Career' })).toHaveAttribute('aria-selected', 'true');
    await moneyTab(page).click();
    await expect(moneyTab(page)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#tabs')).toBeHidden();
    await journeyTab(page).click(); await page.getByRole('tab', { name: 'Life' }).click();
    await moneyTab(page).click(); await journeyTab(page).click();
    await expect(page.getByRole('tab', { name: 'Life' })).toHaveAttribute('aria-selected', 'true');
    await moneyTab(page).click();
    expect(await page.evaluate(() => localStorage.getItem('journeyView'))).toBe('life');
  });

  test('Hide Wealth removes the tab; nothing mentions it but Settings; it can be shown again', async ({ page }) => {
    await openMoney(page);
    await expect(page.locator('#detail')).toBeHidden();
    await expect(page.locator('#chart')).toBeHidden();
    await page.getByRole('button', { name: 'Hide Wealth' }).click();
    await expect(moneyTab(page)).toHaveCount(0);
    for (let i = 0; i < 2; i++) {
      expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/money|wealth/i);
      await page.reload();
      await expect(page.locator('#chart')).not.toContainText('Loading your journey');
    }
    await expect(page.locator('#detail')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Show Wealth' }).click();
    await page.locator('#stClose').click();
    await expect(moneyTab(page)).toBeVisible();
    await moneyTab(page).click();
    await expect(page.getByRole('heading', { name: 'Keep your finances beside your journey' })).toBeVisible();
  });

  test('Settings only mentions Money while the tab is hidden', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('button', { name: 'Show Wealth' })).toHaveCount(0);
  });

  test('read-only copies have no Money tab', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: 'http://127.0.0.1:' + (process.env.E2E_PORT || 4173) });
    const page = await ctx.newPage();
    await prepareMoneyPage(page);
    await page.route('**/index.html', async route => {
      const res = await route.fetch();
      const html = (await res.text()).replace('<script src="store.js">', () => '<script type="application/json" id="snapshot">{"meta":{},"events":[],"photos":[]}</script><script src="store.js">');
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    });
    await page.route(u => !['127.0.0.1', 'localhost'].includes(u.hostname), r => r.fulfill({ status: 200, body: '' }));
    await page.goto('/index.html');
    await expect(page.locator('#tabs .tab')).toHaveCount(3);
    await expect(page.locator('#areas')).toBeHidden();
    await ctx.close();
  });

  test('Career, Life and All are unchanged by Wealth: same picture and same text', async ({ page }) => {
    await openApp(page);
    const snap = async () => {
      const out = {};
      for (const v of ['Career', 'Life', 'All']) {
        await page.getByRole('tab', { name: v }).click();
        await page.locator('#btnShare').click();
        out[v] = { svg: await page.locator('#chart').innerHTML(), text: await page.locator('#shText').inputValue() };
        await page.locator('#shClose').click();
      }
      return out;
    };
    const before = await snap();
    await openMoneyWithData(page);
    await journeyTab(page).click();
    const after = await snap();
    expect(after).toEqual(before);
  });

  test('arrow keys do not move the career selection while Money is open', async ({ page }) => {
    await openApp(page);
    const sel = () => page.locator('.mk.sel').getAttribute('data-id');
    const was = await sel();
    await moneyTab(page).click();
    await page.locator('body').click({ position: { x: 2, y: 2 } });
    await page.keyboard.press('ArrowLeft');
    await journeyTab(page).click();
    expect(await sel()).toBe(was);
  });
});

test.describe('forms', () => {
  test('amount fields: what is accepted, how it is shown, and what is refused', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Update balances' }).first().click();
    const f = sheet(page).getByLabel('Everyday'), err = sheet(page).locator('#' + await sheet(page).getByLabel('Everyday').getAttribute('id') + '-e');
    const table = [
      ['1,234.50', '1,234.50', ''], ['$1 234', '1,234', ''], ['1234.00', '1,234', ''], ['0', '0', ''], ['0.1', '0.10', ''], ['1234.5', '1,234.50', ''], ['\u22125', '\u22125', ''],
      ['-1,000', '\u22121,000', ''],
      ['12,34', null, 'Check the commas'], ['1,2345', null, 'Check the commas'], ['1.234', null, 'at most two decimal places'], ['abc', null, 'Use digits only'], ['1e3', null, 'Use digits only'],
      ['', null, 'Enter an amount, or 0.'], ['1.2.3', null, 'Use digits only'], ['99999999999999', null, 'too large'], ['$', null, 'Use digits only'], ['.5', null, 'Use digits only']
    ];
    for (const [typed, shown, msg] of table) {
      await f.fill(typed); await f.blur();
      if (shown !== null) { await expect(f, typed).toHaveValue(shown); await expect(err, typed).toHaveText(''); }
      else await expect(err, typed).toContainText(msg);
    }
    // a negative amount is refused where it makes no sense
    const inv = sheet(page).getByLabel('Brokerage', { exact: true });
    await inv.fill('-5'); await inv.blur();
    await expect(sheet(page).getByText('This amount cannot be negative.')).toBeVisible();
    // converted without floating point errors: 0.29 is 29 cents, 1.15 is 115 cents
    await f.fill('0.29'); await sheet(page).getByLabel('Brokerage', { exact: true }).fill('1.15'); await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page)).toBeHidden();
    const cents = await page.evaluate(() => { const m = window.__money.list('months'); const cur = m.sort((a, b) => a.id < b.id ? 1 : -1)[0]; return [cur.balances.a1, cur.balances.a2]; });
    expect(cents).toEqual([29, 115]);
  });

  test('the "as of" day stays inside its month and not in the future; an existing month opens for editing', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Update balances' }).first().click();
    const cur = monthAgo(0), today = new Date().toISOString().slice(0, 10);
    const day = sheet(page).getByLabel('Balances as of');
    await expect(sheet(page).getByText('Payments made after the date above are counted next month.')).toBeVisible();
    await expect(sheet(page).getByText('is already recorded. You are editing it.')).toBeVisible();
    await expect(sheet(page).getByLabel('Everyday')).toHaveValue('14,800');   // the stored value, not an empty form
    await expect(day).toHaveAttribute('min', cur + '-01');
    // an earlier month defaults to its last day
    const prev = monthAgo(2);
    await sheet(page).getByLabel('Month, month').selectOption(String(+prev.slice(5)));
    await sheet(page).getByLabel('Month, year').fill(prev.slice(0, 4));
    const last = new Date(+prev.slice(0, 4), +prev.slice(5), 0).getDate();
    await expect(day).toHaveValue(prev + '-' + pad(last));
    await day.fill(cur + '-01'); await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page).getByText('Choose a day in')).toBeVisible();
    // a day that has not happened yet
    await sheet(page).getByLabel('Month, month').selectOption(String(+cur.slice(5)));
    await sheet(page).getByLabel('Month, year').fill(cur.slice(0, 4));
    const t = new Date(); t.setDate(t.getDate() + 1);
    if (t.getMonth() === new Date().getMonth()) {
      await day.fill(t.toISOString().slice(0, 10)); await sheet(page).getByRole('button', { name: 'Save' }).click();
      await expect(sheet(page).getByText('Balances cannot be taken on a day that has not happened yet.')).toBeVisible();
    }
    await expect(day).toHaveAttribute('max', today);
    // the future month is refused
    await sheet(page).getByLabel('Month, year').fill(String(new Date().getFullYear() + 1));
    await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page).getByText('Choose the current month or an earlier one.')).toBeVisible();
  });

  test('a closed account leaves the form after its month; closing with a balance asks first', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Manage', exact: true }).click();
    await sheet(page).getByRole('button', { name: 'Edit Brokerage' }).click();
    await expect(sheet(page).getByText('Close account. Its history is kept, and you can reopen it at any time.')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Close account' }).click();
    await expect(sheet(page).getByText(/still holds \$\d/)).toBeVisible();
    await expect(sheet(page).getByText(/Closing it records 0 from/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Record 0 and close' }).click();
    await expect(sheet(page).getByText(/Closed from/)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Update balances' }).first().click();
    await expect(sheet(page).getByLabel('Brokerage', { exact: true })).toHaveCount(0);
    await expect(sheet(page).getByLabel('Everyday')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Cancel' }).click();
    // reopen
    await page.getByRole('button', { name: 'Manage', exact: true }).click();
    await sheet(page).getByRole('button', { name: 'Edit Brokerage' }).click();
    await sheet(page).getByRole('button', { name: 'Reopen account' }).click();
    await expect(sheet(page).getByText('Brokerage')).toBeVisible();
  });

  test('values typed in a form survive new data arriving', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Update balances' }).first().click();
    await sheet(page).getByLabel('Everyday').fill('777.25');
    await sheet(page).getByLabel('Note (optional)').fill('half typed');
    await page.evaluate(() => window.__money.set('accounts/a9', { name: 'Holiday pot', group: 'cash', grows: false, order: 40, closedFrom: '' }));
    await expect(sheet(page).getByLabel('Holiday pot')).toBeVisible();
    await expect(sheet(page).getByLabel('Everyday')).toHaveValue('777.25');
    await expect(sheet(page).getByLabel('Note (optional)')).toHaveValue('half typed');
  });

  test('deleting a month uses the undo bar, which brings it back; the bar shows no amount', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Show all 6' }).click();
    await page.getByRole('button', { name: 'Edit ' + new Date(monthAgo(5) + '-01').toLocaleString('en', { month: 'short' }) + ' ' + monthAgo(5).slice(0, 4) }).click();
    await sheet(page).getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#undoMsg')).toHaveText('Month deleted.');
    expect(await page.evaluate(() => window.__money.list('months').length)).toBe(5);
    await page.locator('#undoBtn').click();
    await expect(page.locator('#undoMsg')).toHaveText('Restored.');
    expect(await page.evaluate(() => window.__money.list('months').length)).toBe(6);
  });

  test('payments: expected payments can be added one after another', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('tab', { name: 'Property' }).click();
    await page.getByRole('button', { name: 'Add payment' }).click();
    await sheet(page).getByLabel('Name').fill('Stage A');
    await sheet(page).getByLabel('Amount').fill('50,000');
    await sheet(page).getByText('Bank loan', { exact: true }).click();
    await sheet(page).getByLabel('Expected in, month').selectOption('12');
    await sheet(page).getByLabel('Expected in, year').fill(String(new Date().getFullYear() + 3));
    await sheet(page).getByRole('button', { name: 'Save and add another' }).click();
    await expect(sheet(page).getByText('Saved. Add the next payment.')).toBeVisible();
    await expect(sheet(page).getByRole('radio', { name: 'Bank loan' })).toBeChecked();
    await expect(sheet(page).getByLabel('Name')).toHaveValue('');
    await sheet(page).getByLabel('Name').fill('Stage B');
    await sheet(page).getByLabel('Amount').fill('50,000');
    await sheet(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Stage A')).toBeVisible();
    await expect(page.getByText('Stage B')).toBeVisible();
  });
});

test.describe('the four views', () => {
  test('overview: figures, chart, table, the home as an arrow', async ({ page }) => {
    await openMoneyWithData(page);
    await expect(page.locator('.mo-kicker')).toContainText('Net worth');
    await expect(page.locator('.mo-change')).toContainText('compared with');
    await expect(page.locator('#moChart g.mc-d')).toHaveCount(5);   // six months, five changes
    await page.locator('#moChart svg.mc-svg').focus(); await page.keyboard.press('End');
    for (const x of ['Cash', 'Investments', 'CPF']) await expect(page.locator('#moReadout dt').getByText(x, { exact: true })).toBeVisible();
    for (const x of ['Cash savings', 'Investments', 'CPF', 'Home']) await expect(page.locator('.mo-parts').getByText(x, { exact: true })).toBeVisible();
    await expect(page.locator('#moReadout')).toContainText('Change'); await expect(page.locator('#moReadout')).toContainText('+$3,000');
    await expect(page.getByText(/forecast|growth rate/i)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show as table' }).click();
    await expect(page.locator('.mc-table').first()).toBeVisible();
    // one list: each group with its share, amount and change; a group with more than one account opens with a tap
    await expect(page.locator('.mo-part-n b')).toHaveText(['Cash savings', 'Investments', 'CPF', 'Set aside for property', 'Home']);
    await expect(page.locator('button.mo-part')).toHaveCount(0);                                                       // one account each: nothing to open
    await page.evaluate(async ([a, b]) => { const m = window.__money; await m.set('accounts/a5', { name: 'Index fund', group: 'investments', grows: false, order: 15, closedFrom: '' }); for (const [id, v] of [[a, 500000], [b, 480000]]) { const { id: _, ...x } = m.list('months').find(q => q.id === id); await m.set('months/' + id, { ...x, balances: { ...x.balances, a5: v } }); } }, [monthAgo(1), monthAgo(0)]);
    const inv = page.getByRole('button', { name: /^Investments/ }), box = page.locator('#moPart-investments');
    await expect(inv).toContainText('$58,500'); await expect(inv).toContainText('$800'); await expect(box).toBeHidden();
    await inv.focus(); await page.keyboard.press('Enter'); await expect(inv).toHaveAttribute('aria-expanded', 'true');
    await expect(box.locator('li')).toHaveCount(2); await expect(box.locator('li').last()).toContainText('Index fund'); await expect(box.locator('.mo-chip.dn')).toContainText('$200');
    await page.getByRole('button', { name: 'Since start' }).click(); await expect(box).toBeVisible(); await expect(page.locator('.mo-two')).toContainText('Arrows show the change from ');   // stays open when the page is drawn again
    await inv.click(); await expect(box).toBeHidden(); expect(await noSideways(page)).toBe(true);
    // an account that went up has the same green arrow as the months under the graph
    const paint = (sel, prop) => page.locator(sel).first().evaluate((e, k) => getComputedStyle(e)[k], prop);
    expect(await paint('.mo-chg .mo-chip.up svg', 'color')).toBe(await paint('#moChart .mc-d-up path', 'fill'));
    await expect(page.getByText('Set aside for property').first()).toBeVisible();
    // the home is told by an arrow on the chart, not by an entry in the key
    await expect(page.locator('#moChart .mc-arrow').first()).toBeVisible(); await expect(page.locator('#moChart .mc-note').first()).toContainText('New home secured');
    await expect(page.locator('.mc-key')).toContainText('Cash, investments, CPF and set aside'); await expect(page.locator('.mc-key')).not.toContainText('Your home');
    await expect(page.locator('#moChart .mc-mk')).toHaveCount(0);
  });

  test('property: percentage, steps with their state, costs apart', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('tab', { name: 'Property' }).click();
    await expect(page.locator('.mo-big')).toContainText('% paid');
    await expect(page.locator('.mc-prop')).toBeVisible();
    await expect(page.getByText('Date to be confirmed').first()).toBeVisible();
    // the booking opens the timeline, and the keys stand among the payments by date
    const line = page.locator('.mo-card').filter({ has: page.getByRole('heading', { name: 'Payments' }) }).locator('.mo-step');
    await expect(line.first()).toContainText('New home secured'); await expect(line.nth(1).getByText('Paid', { exact: true })).toBeVisible(); await expect(line.nth(1)).toContainText(', Cash');
    await expect(line.nth(4)).toContainText('Keys expected'); await expect(line.nth(5)).toContainText('Date to be confirmed'); await expect(page.locator('.mo-facts')).toHaveCount(0);
    // once the keys are in hand the line changes
    const setKeys = on => page.evaluate(d => { const { id, ...h } = window.__money.list('properties')[0]; return window.__money.set('properties/' + id, { ...h, keysOn: d }); }, on);
    await setKeys(monthAgo(0) + '-01'); await expect(line.filter({ hasText: 'Welcome home' })).toHaveCount(1); await expect(line.filter({ hasText: 'Keys expected' })).toHaveCount(0); await setKeys('');
    await expect(page.locator('.mo-step .mo-chip.next')).toBeVisible();
    await expect(page.locator('.mc-prop')).toContainText('5.00%');
    await expect(page.getByText('Already spent, loan interest included. Not counted in net worth.')).toBeVisible();
    // loan interest is typed, never worked out: nothing at first, then one row with its total, part of the costs
    const row = page.locator('.mo-step').filter({ hasText: 'Loan interest' }), total = page.locator('.mo-card').filter({ has: page.getByRole('heading', { name: 'Costs' }) }).locator('.mo-num').first();
    await expect(row).toContainText('Add what your bank has charged'); await expect(total).toHaveText('$40,000');
    await row.getByRole('button', { name: 'Add loan interest' }).click();
    await sheet(page).getByLabel('Interest paid').fill('300.50'); await sheet(page).getByRole('button', { name: 'Add a row' }).click();
    await expect(sheet(page).getByLabel('Interest paid').nth(1)).toBeFocused(); await page.keyboard.type('200');        // the second row takes another month by itself
    await expect(sheet(page).getByText('Total $501', { exact: true })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Save' }).click(); await expect(sheet(page)).toBeHidden();
    await expect(row).toContainText('$501'); await expect(total).toHaveText('$40,501');
    const kept = await page.evaluate(() => window.__money.list('properties')[0]); expect(kept.interest.map(e => e.amount).sort()).toEqual([20000, 30050]); expect(kept.price).toBe(100000000);
    await page.getByRole('button', { name: 'Edit property' }).click(); await sheet(page).getByRole('button', { name: 'Save' }).click(); await expect(row).toContainText('$501');   // other edits keep it
    await row.getByRole('button', { name: 'Edit loan interest' }).click(); for (const i of [0, 1]) await sheet(page).getByRole('button', { name: 'Remove this row' }).first().click();
    await sheet(page).getByRole('button', { name: 'Save' }).click(); await expect(total).toHaveText('$40,000');
    await page.getByRole('button', { name: 'Market estimates' }).click();
    await sheet(page).getByLabel('Estimated value').fill('1,100,000');
    await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page)).toBeHidden();
  });

  test('salary: headline, chart, records and bonuses', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('tab', { name: 'Salary' }).click();
    await expect(page.locator('.mo-kicker')).toContainText('Total pay, ');
    await expect(page.locator('#moChart svg.mc-svg')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Monthly base pay' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bonuses' })).toBeVisible();
    const pay = page.locator('.mo-card').filter({ has: page.getByRole('heading', { name: 'Monthly base pay' }) }); await expect(pay.getByRole('button', { name: 'Add raise' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Add raise' })).toHaveCount(1);
    await expect(page.locator('#moChart .mc-role-n')).toHaveText(['Analyst', 'Senior analyst']);
    // a year without a bonus record is not a bonus of $0; past bars keep the colours of the key; every row says Edit
    const y = +monthAgo(0).slice(0, 4), tiles = page.locator('.mo-tiles'), yearBar = n => page.locator('.mc-bar[data-year="' + n + '"]');
    await expect(tiles).toContainText(y === 2025 ? '$15,000' : 'Not added yet'); await expect(tiles).not.toContainText('100');
    await expect(pay.locator('.mo-pay-e')).toHaveText(['Edit', 'Edit']); await expect(page.locator('#money')).not.toContainText('Select a row');
    expect(await page.locator('.mc-segs').evaluateAll(s => s.every(e => getComputedStyle(e).opacity === '1'))).toBe(true);
    await expect(page.locator('.mo-cap')).toContainText('Select a year'); await yearBar(2023).locator('.mc-seg').first().click();
    await expect(tiles).toContainText('None added'); await expect(page.locator('.mo-cap')).not.toContainText('Select a year'); await yearBar(y).locator('.mc-col').click({ position: { x: 5, y: 5 } });
    // bonuses look like the pay rows: bar, amount, change from the one before
    await page.evaluate(() => window.__money.set('bonuses/b2', { paidOn: '2026-03', amount: 1800000, kind: 'cash', note: '' }));
    const rows = page.locator('.mo-card').filter({ has: page.getByRole('heading', { name: 'Bonuses' }) }).locator('.mo-pay');
    await expect(rows).toHaveCount(2); await expect(rows.first()).toContainText('+20.0%'); await expect(rows.last()).toContainText('Start'); await expect(rows.locator('.mo-pay-bar')).toHaveCount(2);
    await page.getByRole('button', { name: 'Edit bonus from Mar 2026: $18,000, up 20%' }).click(); await expect(sheet(page)).toBeVisible(); await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add bonus' }).first().click();
    await sheet(page).getByLabel('Amount').fill('2,000');
    await sheet(page).getByLabel('Paid in, month').selectOption('6');
    await sheet(page).getByLabel('Paid in, year').fill('2025');
    await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page)).toBeHidden();
  });
});

test.describe('units, raise months and promotions', () => {
  const money = (page, c) => page.evaluate(x => window.__money.list(x), c);
  test('units held are kept with the month, filled in, checked, and shown with the change', async ({ page }) => {
    await openMoneyWithData(page);
    const box = sheet(page), add = box.getByRole('button', { name: 'Add units held in Brokerage' }), account = page.locator('.mo-parts>li').filter({ hasText: 'Investments' });
    await page.evaluate(async id => { const { id: _, ...m } = window.__money.list('months').find(x => x.id === id); await window.__money.set('months/' + id, { ...m, holdings: { a2: [{ name: 'World fund', units: 100 }] } }); }, monthAgo(1));
    await page.getByRole('button', { name: 'Update balances' }).click();
    await expect(box.getByRole('button', { name: /^Add units held/ })).toHaveCount(1);        // investments only
    await add.click(); await expect(box.getByPlaceholder('Name')).toBeFocused();
    await box.getByPlaceholder('Name').fill('World fund'); await box.getByPlaceholder('Units').fill('lots'); await box.getByRole('button', { name: 'Save' }).click();
    await expect(box.getByText('Enter units, such as 120 or 0.5.')).toBeVisible(); await expect(box.getByPlaceholder('Units')).toBeFocused();
    await box.getByPlaceholder('Units').fill('1,120.5');
    await page.evaluate(() => window.__money.set('bonuses/zz', { paidOn: '2025-04', amount: 100, kind: 'cash', note: '' }));
    await expect(box.getByPlaceholder('Units')).toHaveValue('1,120.5');                        // new data arriving does not lose what was typed
    await box.getByRole('button', { name: 'Save' }).click(); await expect(box).toBeHidden();
    await account.getByRole('button').click(); await expect(account.locator('.mo-part-in')).toBeVisible(); await expect(account.locator('.mo-part-in')).toContainText('Brokerage');
    await expect(account).toContainText('World fund: 1,120.5 units (+1,020.5)'); await expect(account).toContainText('$53,700');
    expect((await money(page, 'months')).find(m => m.id === monthAgo(0)).holdings).toEqual({ a2: [{ name: 'World fund', units: 1120.5 }] });
    await page.getByRole('button', { name: 'Update balances' }).click(); await expect(box.getByPlaceholder('Units')).toHaveValue('1,120.5');
    await box.getByRole('button', { name: 'Remove this holding' }).click(); await box.getByRole('button', { name: 'Save' }).click(); await expect(box).toBeHidden();
    await expect(account).not.toContainText('units'); expect((await money(page, 'months')).find(m => m.id === monthAgo(0)).holdings).toEqual({});
  });
  test('January raises move to March together, and promotions go to the Journey without any pay', async ({ page }) => {
    await openMoneyWithData(page);
    await page.evaluate(() => window.__money.set('salary/s3', { from: '2026-01', title: 'Manager', monthly: 950000, note: 'Kept' }));
    await page.getByRole('tab', { name: 'Salary' }).click();
    const box = sheet(page), before = await page.evaluate(() => window.__store.exportAll().events.length);
    await page.getByRole('button', { name: 'Add promotions to Journey' }).click(); await expect(box.getByRole('checkbox')).toHaveCount(2);
    await box.getByLabel('Promoted to Senior analyst, Jul 2024').uncheck(); await box.getByRole('button', { name: 'Add to Journey' }).click();
    await expect(box.getByText('1 moment is now on your Career chart.')).toBeVisible(); await box.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Change raise months' }).click(); await box.getByRole('button', { name: 'Move all January raises to March' }).click();
    await expect(box.getByText('2 raises moved to March. Save to keep the change.')).toBeVisible();
    await box.getByLabel('Senior analyst from Jul 2024, month').selectOption('3'); await box.getByLabel('Senior analyst from Jul 2024, year').fill('2026'); await box.getByRole('button', { name: 'Save' }).click();
    await expect(box.getByText('Another raise already has this month.')).toBeVisible();
    await box.getByLabel('Senior analyst from Jul 2024, month').selectOption('7'); await box.getByLabel('Senior analyst from Jul 2024, year').fill('2024'); await box.getByRole('button', { name: 'Save' }).click(); await expect(box).toBeHidden();
    expect((await money(page, 'salary')).map(s => [s.id, s.from, s.monthly, s.note]).sort()).toEqual([['s1', '2022-03', 600000, ''], ['s2', '2024-07', 800000, ''], ['s3', '2026-03', 950000, 'Kept']]);
    await page.getByRole('button', { name: 'Add promotions to Journey' }).click(); await expect(box.getByText('Moves from Jan 2026.')).toBeVisible(); await box.getByRole('button', { name: 'Add to Journey' }).click();
    await box.getByRole('button', { name: 'Open Journey' }).click(); await expect(page.locator('#chart')).toBeVisible(); await expect(page.locator('#money')).toBeHidden();
    const ev = await page.evaluate(() => window.__store.exportAll().events); expect(ev.length).toBe(before + 2);
    const mine = ev.filter(e => e.id.startsWith('promo-')); expect(mine.map(e => [e.date, e.type, e.title]).sort()).toEqual([['2024-07', 'promotion', 'Promoted to Senior analyst'], ['2026-03', 'promotion', 'Promoted to Manager']]);
    expect(JSON.stringify(mine)).not.toMatch(/950000|800000|9,500|8,000/);
    await moneyTab(page).click(); await page.getByRole('tab', { name: 'Salary' }).click(); await expect(page.getByRole('button', { name: /promotions/ })).toHaveCount(0);   // nothing left to add
  });
});

test.describe('what changed', () => {
  const pick = (page, name) => page.getByRole('group', { name: 'Compare with' }).getByRole('button', { name }).click();
  test('overview: the month to compare with is the reader\u2019s choice, for the headline, the accounts and the chart', async ({ page }) => {
    await openMoneyWithData(page);
    const label = k => new Date(monthAgo(k) + '-01T12:00').toLocaleString('en', { month: 'short' }) + ' ' + monthAgo(k).slice(0, 4), said = page.locator('.mo-vs').first();
    await expect(page.getByRole('button', { name: 'Last month' })).toHaveAttribute('aria-pressed', 'true'); await expect(said).toHaveText('compared with ' + label(1));   // it opens month on month
    await pick(page, 'Last month'); await expect(said).toHaveText('compared with ' + label(1)); await expect(page.locator('.mo-change')).toContainText('Up $3,000');
    const step = page.getByText('Arrows show the change from ' + label(1) + '.'); await expect(step).toBeVisible();
    await pick(page, 'Since start'); await expect(said).toHaveText('compared with ' + label(5)); await expect(step).toBeVisible();   // the accounts stay month on month
    await expect(page.getByRole('button', { name: 'Since start' })).toBeFocused();
    await page.getByLabel('Compare with another month').selectOption(monthAgo(2)); await expect(said).toHaveText('compared with ' + label(2));
    await expect(page.locator('.mo-change')).toContainText('Up $6,000');
    await expect(page.locator('.mc-dot-cmp')).toHaveCount(1);
    // "This year" starts from the last month recorded before the year, or else from the first one
    await pick(page, 'This year');
    const months = [5, 4, 3, 2, 1].map(monthAgo), y = monthAgo(0).slice(0, 4), old = months.filter(m => m.slice(0, 4) < y);
    await expect(said).toHaveText('compared with ' + label(months.length - months.indexOf(old.length ? old[old.length - 1] : months[0])));
  });

  test('overview: many months scroll inside the chart, latest first, with a bar that always shows', async ({ page }) => {
    await openMoneyWithData(page);
    await page.evaluate(async ms => { for (const [i, m] of ms.entries()) await window.__money.set('months/' + m, { balances: { a1: 900000 + i * 30000, a2: 4000000, a3: 2000000, a4: 1000000 }, asOf: '', note: '' }); }, Array.from({ length: 24 }, (_, i) => monthAgo(30 - i)));
    const sc = page.locator('#moChart .mc-scroll'), place = () => sc.evaluate(e => Math.round(e.scrollWidth - e.clientWidth - e.scrollLeft));
    await expect(page.locator('#moChart g.mc-d')).toHaveCount(30 - 1);
    expect(await sc.evaluate(e => e.scrollWidth > e.clientWidth + 100)).toBe(true); expect(await place()).toBeLessThanOrEqual(1);
    expect(await noSideways(page)).toBe(true);
    await expect(page.locator('#moReadout')).toContainText('for earlier months.');
    await sc.evaluate(e => { e.scrollLeft = 120; }); await page.waitForTimeout(100); const was = await place();
    await pick(page, 'Last month'); expect(Math.abs(await place() - was)).toBeLessThanOrEqual(2);      // choosing a month to compare with keeps the place
    await page.locator('#moChart svg.mc-svg').focus(); await page.keyboard.press('End'); expect(await place()).toBeLessThan(60);
    await page.keyboard.press('Escape'); await expect(page.locator('#moReadout')).toContainText('Net worth'); await expect(page.locator('#moReadout')).not.toContainText('Swipe');   // used once: the latest month instead of the hint
    const bar = page.getByRole('slider', { name: 'Scroll through the months' }); await expect(bar).toBeVisible();
    await bar.evaluate(e => { e.value = '0'; e.dispatchEvent(new Event('input', { bubbles: true })); }); expect(await sc.evaluate(e => e.scrollLeft)).toBe(0);
    await expect(bar).toHaveAttribute('aria-valuetext', /^\w{3} \d{4} to \w{3} \d{4}$/);
    await sc.evaluate(e => { e.scrollLeft = 200; }); await expect(bar).toHaveValue('200');                      // swiping moves the bar too
    await bar.focus(); await page.keyboard.press('ArrowRight'); await expect.poll(() => sc.evaluate(e => e.scrollLeft)).toBeGreaterThan(240);
    await pick(page, 'Since start'); await expect(page.locator('#moChart g.mc-d')).toHaveCount(29); await expect(bar).toBeVisible();   // never squeezed
  });

  test('overview: a fall is said and shown as a fall', async ({ page }) => {
    await openMoneyWithData(page);
    await page.evaluate(m => window.__money.set('months/' + m, { balances: { a1: 100, a2: 100, a3: 100, a4: 100 }, asOf: '', note: '' }), monthAgo(0));
    await pick(page, 'Last month');
    await expect(page.locator('.mo-change .mo-chip.dn')).toContainText('Down $');
    await expect(page.locator('#moChart .mc-d-dn')).toHaveCount(2);   // the month and the key
  });

  test('salary: any year can be chosen, by tap and by arrow key, and a raise opens for editing', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('tab', { name: 'Salary' }).click();
    const year = y => page.locator('.mc-bar[data-year="' + y + '"]');
    await year(2025).locator('.mc-seg').first().click();
    await expect(page.locator('.mo-kicker')).toHaveText('Total pay, 2025');
    await expect(page.locator('.mo-change')).toContainText('compared with 2024');
    await expect(page.locator('.mo-tiles')).toContainText('First bonus');
    await expect(year(2025)).toBeFocused(); await expect(year(2025)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowLeft'); await expect(page.locator('.mo-kicker')).toHaveText('Total pay, 2024'); await expect(year(2024)).toBeFocused();
    await page.getByRole('button', { name: 'Edit pay from Jul 2024: Senior analyst, $8,000 a month, up 33.3%' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Edit pay' })).toBeVisible();
    await expect(sheet(page).getByLabel('Role')).toHaveValue('Senior analyst');
  });
});

test.describe('load figures from a file', () => {
  const file = (data, name = 'figures.json') => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
  const good = () => ({ altitudeMoney: 1, data: {
    accounts: [{ id: 'f1', name: 'Pot', group: 'cash', grows: false, order: 0, closedFrom: '' }],
    months: [2, 1, 0].map((k, i) => ({ id: monthAgo(k), balances: { f1: 100000 * (i + 1) }, asOf: '', note: '' })),
    salary: [{ id: 'fs', from: '2024-01', title: 'Analyst', monthly: 100000, note: '' }], plan: [{ id: 'old' }], settings: { years: 5 } } });   // a file from an older version still loads
  const open = async page => { await page.getByRole('button', { name: 'Load figures from a file' }).click(); await expect(sheet(page).getByRole('heading', { name: 'Load figures from a file' })).toBeVisible(); };
  const pick = (page, f) => sheet(page).locator('input[type=file]').setInputFiles(f);

  test('shows what is inside, saves only after a yes, and loading again changes nothing', async ({ page }) => {
    await openMoney(page); await setPassphrase(page); await open(page); await pick(page, file(good()));
    await expect(sheet(page).getByText('$3,000')).toBeVisible();
    await expect(sheet(page).getByText('Nothing you already have will be replaced.')).toBeVisible();
    expect(await page.evaluate(() => window.__money.list('months').length)).toBe(0);
    await sheet(page).getByRole('button', { name: 'Load these figures' }).click();
    await expect(sheet(page)).toBeHidden(); await expect(page.locator('.mo-big')).toHaveText('$3,000');
    expect(await page.evaluate(() => [window.__money.list('months').length, window.__money.list('salary').length, window.__money.list('settings').length, window.__money.list('plan').length])).toEqual([3, 1, 0, 0]);
    await open(page); await pick(page, file(good()));
    await expect(sheet(page).getByText('Everything in this file is already here.')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Load these figures' })).toHaveCount(0);
  });

  test('says how many records it replaces and leaves the others', async ({ page }) => {
    await openMoneyWithData(page); const g = good(); g.data.accounts[0].id = 'a1'; g.data.months = [];
    await open(page); await pick(page, file(g));
    await expect(sheet(page).getByText('1 record you already have will be replaced by the file. The rest of your figures stay.')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Load these figures' }).click(); await expect(sheet(page)).toBeHidden();
    expect(await page.evaluate(() => [window.__money.list('accounts').length, window.__money.list('accounts').find(a => a.id === 'a1').name, window.__money.list('months').length])).toEqual([4, 'Pot', 6]);
  });

  test('refuses anything else, and one bad record refuses the whole file', async ({ page }) => {
    await openMoney(page); await setPassphrase(page); await open(page);
    const bad = 'That file does not hold Altitude figures, so nothing was changed.';
    for (const x of ['not json', '[]', 'null', { altitudeMoney: 2, data: {} }, { altitudeMoney: 1, data: [] }, { altitudeMoney: 1, data: { months: {} } }, { altitudeMoney: 1, data: {} }, { events: [] }]) { await pick(page, file(x)); await expect(sheet(page).getByText(bad), JSON.stringify(x)).toBeVisible(); }
    const g = good(); g.data.salary.push({ id: 'x"><img>', from: '2024-01', monthly: 1, title: '' }); await pick(page, file(g));
    await expect(sheet(page).getByText('1 record in this file is not valid, so nothing was changed.')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Load these figures' })).toHaveCount(0);
    expect(await page.evaluate(() => window.__money.list('accounts').length)).toBe(0);
  });
});

test.describe('sharing', () => {
  test('the picture and the file name hold no amount', async ({ page }) => {
    await openMoneyWithData(page);
    await page.evaluate(() => { window.__pics = []; const mc = window.AltitudeMoneyCharts, real = mc.shared; mc.shared = o => { const r = real(o); window.__pics.push(r.svg + JSON.stringify(o)); return r; }; });
    await page.getByRole('button', { name: 'Share' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Share without amounts' })).toBeVisible();
    await expect(sheet(page).getByText('The picture shows the trend and percentages only. Dollar amounts are never included.')).toBeVisible();
    await expect(sheet(page).getByText('Someone who knows one of your figures could work out the others.')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: /copy/i })).toHaveCount(0);
    for (const kind of ['Net worth trend', 'Pay growth']) {
      await sheet(page).getByText(kind, { exact: true }).click();
      const [dl] = await Promise.all([page.waitForEvent('download'), sheet(page).getByRole('button', { name: 'Save picture' }).click()]);
      expect(dl.suggestedFilename()).toMatch(kind === 'Pay growth' ? /^altitude-pay-\d{4}-\d{2}-\d{2}\.png$/ : /^altitude-trend-\d{4}-\d{2}-\d{2}\.png$/);
      expect(dl.suggestedFilename()).not.toContain('$');
      // the picture really shows the drawing: count the different colours inside the card
      const png = fs.readFileSync(await dl.path()).toString('base64');
      const colours = await page.evaluate(async b64 => {
        const img = new Image(); await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = 'data:image/png;base64,' + b64; });
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const d = g.getImageData(90, 230, img.width - 180, img.height - 320).data, seen = new Set();
        for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4));
        return seen.size;
      }, png);
      expect(colours, kind).toBeGreaterThan(12);
      await expect(sheet(page).getByText('Picture ready.')).toBeVisible();
    }
    const pics = (await page.evaluate(() => window.__pics)).join('\n');
    expect(pics.length).toBeGreaterThan(500);
    expect(pics).not.toContain('$');
    expect(pics).toContain('Index: first');
    for (const a of SEED_AMOUNTS) expect(pics, a).not.toContain(a);
    expect(await page.locator('#shText').inputValue()).not.toMatch(/\$/);
  });
});

test.describe('layout and keyboard', () => {
  for (const width of [320, 390, 820, 1280]) {
    test(`no sideways scrolling at ${width} px, three tabs fit`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openMoneyWithData(page);
      for (const v of ['Overview', 'Property', 'Salary']) {
        await page.getByRole('tab', { name: v, exact: true }).click();
        expect(await noSideways(page), v).toBe(true);
      }
      const box = await page.locator('.topbar').boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await page.getByRole('tab', { name: 'Overview', exact: true }).click();
      await page.getByRole('button', { name: 'Update balances' }).first().click();
      expect(await noSideways(page), 'month form').toBe(true);
      const s = await page.locator('#moSheet .sheet').boundingBox();
      expect(s.x + s.width).toBeLessThanOrEqual(width);
    });
  }

  test('focus stays in a sheet, Escape closes it and gives focus back', async ({ page }) => {
    await openMoneyWithData(page);
    const opener = page.getByRole('button', { name: 'Update balances' }).first();
    await opener.focus(); await opener.click();
    await expect(sheet(page)).toBeVisible();
    await expect(page.locator('.wrap')).toHaveJSProperty('inert', true);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!(document.activeElement && document.activeElement.closest('.wrap'))), 'Tab ' + i).toBe(false);
    }
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator('.wrap')).toHaveJSProperty('inert', false);
    await expect(opener).toBeFocused();
  });
});

test.describe('screenshots', () => {
  test.skip(!SHOTS, 'set MONEY_SHOTS to a folder to write the screenshots');
  const shot = (page, name) => page.screenshot({ path: SHOTS + '/' + name, fullPage: true });
  test('setup, overview, month form, property', async ({ page, browserName }, info) => {
    const phone = info.project.name === 'phone';
    if (!phone) await page.setViewportSize({ width: 820, height: 1100 });
    await page.emulateMedia({ colorScheme: 'light' });
    await openMoney(page);
    if (phone) await shot(page, 'mo-setup-390-light.png');
    await setPassphrase(page);
    await seedMoney(page);
    await expect(page.locator('#moChart svg')).toBeVisible();
    if (!phone) { await shot(page, 'mo-overview-820-light.png'); }
    if (phone) {
      await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(300);
      await shot(page, 'mo-overview-390-dark.png');
      await page.emulateMedia({ colorScheme: 'light' }); await page.waitForTimeout(300);
      await page.getByRole('button', { name: 'Update balances' }).first().click();
      await shot(page, 'mo-month-form-390-light.png');
    } else {
      await page.getByRole('tab', { name: 'Property' }).click();
      await shot(page, 'mo-property-820-light.png');
    }
  });
});

test.describe('safety over the years', () => {
  test('Wealth locks itself after 15 minutes away, and the passphrase opens it again', async ({ page }) => {
    await openMoneyWithData(page);
    await page.evaluate(() => { localStorage.setItem('altitude-money-active', String(Date.now() - 16 * 60 * 1000)); document.dispatchEvent(new Event('visibilitychange')); });
    await expect(page.getByText('Enter your passphrase. Wealth locks itself after 15 minutes away.')).toBeVisible();
    await expect(page.locator('.mo-big')).toHaveCount(0);
    await unlock(page);
    await expect(page.locator('.mo-big')).toBeVisible();
    await page.evaluate(() => { localStorage.setItem('altitude-money-active', String(Date.now() - 5 * 60 * 1000)); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(300); await expect(page.locator('.mo-big')).toBeVisible();        // 5 minutes away: still open
  });

  test('a property typed month by month for 25 years is kept in parts and reads back whole', async ({ page }) => {
    await openMoney(page); await setPassphrase(page);
    const interest = Array.from({ length: 300 }, (_, i) => ({ month: (2000 + Math.floor(i / 12)) + '-' + String(i % 12 + 1).padStart(2, '0'), amount: 100000 }));
    const loanBalances = interest.map((e, i) => ({ month: e.month, balance: 90000000 - i * 100000 }));
    const data = { altitudeMoney: 1, data: { accounts: [{ id: 'f1', name: 'Pot', group: 'cash', grows: false, order: 0, closedFrom: '' }],
      months: [{ id: monthAgo(0), balances: { f1: 100000 }, asOf: '', note: '' }],
      properties: [{ id: 'h1', name: 'Old flat', price: 100000000, bookedOn: '1999-06-01', keysOn: '1999-12-01', keysExpected: '', values: [], loan: { ratePct: 3, termMonths: 300 }, loanBalances, interest, payFrom: '' }] } };
    await page.getByRole('button', { name: 'Load figures from a file' }).click();
    await sheet(page).locator('input[type=file]').setInputFiles({ name: 'f.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await sheet(page).getByRole('button', { name: 'Load these figures' }).click(); await expect(sheet(page)).toBeHidden({ timeout: 30000 });
    const ids = await page.evaluate(() => window.__money.list('properties').map(x => x.id));
    expect(ids.filter(i => /^h1--y\d{4}$/.test(i)).length).toBeGreaterThan(5);
    await page.getByRole('tab', { name: 'Property' }).click();
    await expect(page.locator('.mo-step', { hasText: 'Loan interest' })).toContainText('$300,000');
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('button', { name: 'Load figures from a file' }).click();      // loading the same file again: nothing to change
    await sheet(page).locator('input[type=file]').setInputFiles({ name: 'f.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await expect(sheet(page).getByText('Everything in this file is already here.')).toBeVisible();
  });

  const editMonth = (page, k) => page.getByRole('button', { name: 'Edit ' + new Date(monthAgo(k) + '-01').toLocaleString('en', { month: 'short' }) + ' ' + monthAgo(k).slice(0, 4) });
  test('Delete removes the month the form was opened for, and goes away once another month is picked', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Show all 6' }).click();
    await editMonth(page, 2).click();
    await expect(sheet(page).getByRole('button', { name: /^Delete / })).toBeVisible();
    const mf = sheet(page).locator('select').first(), was = await mf.inputValue();
    await mf.selectOption(String(+was === 1 ? 2 : +was - 1));
    await expect(sheet(page).getByRole('button', { name: /^Delete / })).toBeHidden();
    await mf.selectOption(was);
    await expect(sheet(page).getByRole('button', { name: /^Delete / })).toBeVisible();
    await sheet(page).getByRole('button', { name: /^Delete / }).click();
    const left = await page.evaluate(() => window.__money.list('months').map(m => m.id));
    expect(left).not.toContain(monthAgo(2)); expect(left).toHaveLength(5);
  });

  test('new data arriving while a balance is typed keeps the field in focus', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Update balances' }).first().click();
    const f = sheet(page).getByLabel('Everyday'); await f.fill('5,000'); await f.focus();
    const id = await f.getAttribute('id');
    await page.evaluate(() => window.__money.set('bonuses/zz', { paidOn: '2024-03', amount: 100000, kind: 'cash', note: '' }));
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe(id);
    await expect(f).toHaveValue('5,000');
  });

  test('a raise for a month that already has one is refused with a clear message', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('tab', { name: 'Salary' }).click();
    await page.getByRole('button', { name: 'Add raise' }).click();
    await sheet(page).getByLabel('Monthly base pay').fill('9,000');
    const mf = sheet(page).locator('select').first(); await mf.selectOption('7');
    await sheet(page).locator('input[inputmode=numeric]').first().fill('2024');
    await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page)).toContainText('You already have pay from Jul 2024 (Senior analyst).');
    expect(await page.evaluate(() => window.__money.list('salary').length)).toBe(2);
  });

  test('after saving, the keyboard is back on the button that opened the form', async ({ page }) => {
    await openMoneyWithData(page);
    await page.getByRole('button', { name: 'Show all 6' }).click();
    const b = editMonth(page, 3); await b.focus(); await page.keyboard.press('Enter');
    await sheet(page).getByRole('button', { name: 'Save' }).click(); await expect(sheet(page)).toBeHidden();
    await expect(editMonth(page, 3)).toBeFocused();
  });
});
