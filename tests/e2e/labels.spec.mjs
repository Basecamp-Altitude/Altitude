import { test, expect, openApp } from './fixtures.mjs';

const shown = page => page.locator('#chart text.lbl:not(.off)');
test.describe('fewer titles on the chart', () => {
  test('the latest three, the best and the toughest of the others; the rest on tap; every title in the picture', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await openApp(page, '#career');
    await expect(page.locator('#chart text.lbl')).toHaveText(['Selected for HiPo programme', 'Dropped off the HiPo list', 'Re-entered the HiPo list', 'Moved to a new function', 'Next role begins']);
    const mk = page.locator('#chart .mk', { has: page.locator('title', { hasText: 'Joined as Analyst' }) });
    await expect(mk.locator('title')).toHaveText(/Joined as Analyst · /);           // hover shows it
    await mk.click(); await expect(page.locator('#chart text.lbl.sel')).toHaveText('Joined as Analyst');
    await expect(page.locator('#chart text.lbl')).toHaveCount(6);
  });
  test('the high and low point chips take you to the moment', async ({ page }) => {
    await openApp(page, '#career');
    await page.getByRole('button', { name: /^Low point, Dropped off the HiPo list/ }).click();
    await expect(page.locator('#chart text.lbl.sel')).toHaveText('Dropped off the HiPo list');
    await page.getByRole('button', { name: /^High point, / }).click();
    await expect(page.locator('#chart .mk.sel')).toHaveCount(1);
  });
  test('on a phone: no title is ever cut at an edge, and the scale stays in view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, '#career');
    const sc = page.locator('#chartScroll'), pin = page.locator('#chartPin');
    await expect(shown(page).filter({ hasText: 'Moved to a new function' })).toHaveCount(1);   // the selected one shows when it opens
    const cut = () => page.evaluate(() => { const r = document.getElementById('chartScroll').getBoundingClientRect(); return [...document.querySelectorAll('#chart text.lbl:not(.off)')].map(t => t.getBoundingClientRect()).filter(b => b.left < r.left || b.right > r.right).length; });
    for (const x of [0, 150, 300, 450, 600, 900, 99999]) {
      await sc.evaluate((s, v) => { s.scrollLeft = v; }, x); await page.waitForTimeout(60);
      expect(await cut(), 'at ' + x).toBe(0);
      const l = await sc.evaluate(s => s.scrollLeft);
      await expect(pin).toHaveClass(l > 62 ? /\bon\b/ : /^chart-pin$/);
    }
    await expect(pin).toContainText('Best +5'); await expect(pin).toContainText('Toughest −5');
  });
  test('a long title with an emoji is cut whole, and the shared picture still works', async ({ page }) => {
    await openApp(page, '#career');
    const title = 'Celebrated launchdaypartyfun\u{1F389}\u{1F389} with the team';   // the emoji sits across the cut
    await page.evaluate(t => window.__store.doc('events/emo').set({ track: 'career', date: '2025-06', type: 'win', title: t, score: 4, story: '', reflection: '', lesson: '', people: '' }), title);
    await page.locator('#chart .mk', { has: page.locator('title', { hasText: 'Celebrated' }) }).click();
    const shown = await page.locator('#chart text.lbl.sel').textContent();
    expect(shown.endsWith('\u2026')).toBe(true);
    expect(shown).toBe('Celebrated launchdaypartyfun\u{1F389}\u2026');           // the whole emoji, never half of one (which shows as a broken character)
  });
  test('choosing a moment with the keyboard keeps the keyboard on it', async ({ page }) => {
    await openApp(page, '#career');
    const mk = page.locator('#chart .mk', { has: page.locator('title', { hasText: 'Joined as Analyst' }) });
    await mk.focus(); await page.keyboard.press('Enter');
    await expect(page.locator('#chart text.lbl.sel')).toHaveText('Joined as Analyst');
    expect(await page.evaluate(() => document.activeElement.closest('.mk') && document.activeElement.closest('.mk').textContent)).toContain('Joined as Analyst');
  });
});

test('each year gets at least 180 px on screen and the chart scrolls sideways', async ({ page }) => {
  await openApp(page);
  const xs = await page.locator('#chart text.ax:not(.ax-y)').evaluateAll(ts => ts.filter(t => /^\d{4}$/.test(t.textContent)).map(t => +t.getAttribute('x')));
  expect(xs.length).toBeGreaterThan(3);
  for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(179.5);
  expect(await page.locator('#chartScroll').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(page.locator('#chartHint')).toBeVisible();
});

test.describe('the strip with the whole journey', () => {
  const at = page => page.evaluate(() => { const s = document.getElementById('chartScroll'), w = document.getElementById('mapWin').getBoundingClientRect(), t = document.getElementById('mapTrack').getBoundingClientRect(); return { l: s.scrollLeft / s.scrollWidth, r: (s.scrollLeft + s.clientWidth) / s.scrollWidth, wl: (w.left - t.left) / t.width, wr: (w.right - t.left) / t.width }; });
  const same = async page => { await page.waitForTimeout(80); const p = await at(page); expect(Math.abs(p.l - p.wl)).toBeLessThan(.01); expect(Math.abs(p.r - p.wr)).toBeLessThan(.01); return p; };
  test('the box is exactly the part in view, and dragging or tapping moves the chart', async ({ page }) => {
    await openApp(page, '#career'); await same(page);
    const track = page.locator('#mapTrack'); await track.scrollIntoViewIfNeeded(); const b = await track.boundingBox(), y = b.y + b.height / 2;
    await page.mouse.click(b.x + 4, y); expect((await same(page)).l).toBe(0);
    await page.mouse.move(b.x + 20, y); await page.mouse.down(); await page.mouse.move(b.x + 60, y, { steps: 3 }); await page.mouse.up();
    expect(Math.abs((await same(page)).l * b.width - 40)).toBeLessThan(3);                                       // the box follows the finger one to one
    await page.mouse.move(b.x + 200, y); const still = (await at(page)).l; expect((await at(page)).l).toBe(still);   // let go: it stays
    await page.reload(); await expect(page.locator('#chartMap')).toBeVisible(); await expect(page.locator('#chartHint')).toBeHidden();   // the hint has done its work
  });
  test('works with the keyboard, says the years, and shows every moment', async ({ page }) => {
    await openApp(page, '#career');
    const bar = page.getByRole('slider', { name: 'Move through the years' });
    await expect(bar).toHaveAttribute('aria-valuetext', /^\d{4} to \d{4}$/);
    const was = (await same(page)).l; await bar.focus(); await page.keyboard.press('ArrowLeft'); expect((await same(page)).l).toBeLessThan(was);
    expect(await page.locator('#mapLine .map-dot').first().evaluate(e => e.getAttribute('d').split('M').length - 1)).toBe(await page.locator('#chart .mk').count());
    expect(await page.locator('#mapYears span').evaluateAll(s => { const r = s.map(x => x.getBoundingClientRect()); return r.every((x, i) => !i || x.left > r[i - 1].right); })).toBe(true);
  });
  test('opens with the past in view, and the first moment clear of the faded edge', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await openApp(page, '#career');
    const p = await page.evaluate(() => { const r = document.getElementById('chartScroll').getBoundingClientRect(), m = document.querySelector('#chart .mk.sel .dot').getBoundingClientRect(), t = document.querySelector('#chart text.lbl.sel').getBoundingClientRect(); return { x: (m.left + m.width / 2 - r.left) / r.width, l: t.left - r.left, r: r.right - t.right }; });
    expect(p.x).toBeGreaterThan(.55); expect(p.l).toBeGreaterThan(24); expect(p.r).toBeGreaterThan(24);
  });
});

test('Add moment keeps Save in view', async ({ page }) => {
  await openApp(page, '#career'); await page.locator('#btnAdd').click();
  for (const [width, height] of [[1180, 820], [390, 700]]) {
    await page.setViewportSize({ width, height }); await page.locator('#editor').evaluate(e => { e.scrollTop = 0; }); await expect(page.locator('#edSave')).toBeInViewport({ ratio: 1 });
    await page.locator('#editor').evaluate(e => { e.scrollTop = e.scrollHeight; }); await expect(page.locator('#edSave')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.getElementById('edStatus').getBoundingClientRect().bottom <= document.querySelector('#editor .sheet-actions').getBoundingClientRect().top + 1)).toBe(true);
  }
});
