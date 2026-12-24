import { test, expect, openApp, openKey } from './fixtures.mjs';

const CAREER = 12, LIFE = 6, BOTH = 18;   // events per view in seed.json

for (const scheme of ['light', 'dark']) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });
    test('loads with no console errors and shows the chart', async ({ page }) => {
      await openApp(page);
      await expect(page.locator('#title')).toHaveText('My journey');
      await expect(page.locator('.mk')).toHaveCount(CAREER);
      await expect(page.locator('#detail')).toBeVisible();
      expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(scheme === 'dark');
    });
  });
}

test.describe('tabs and views', () => {
  test('Career, Life and Both tabs switch the view', async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole('tab', { name: 'Career' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Life' }).click();
    await expect(page.getByRole('tab', { name: 'Life' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#eyebrow')).toContainText('Life');
    await expect(page.locator('.mk')).toHaveCount(LIFE);
    await page.getByRole('tab', { name: 'All', exact: true }).click();
    await expect(page.locator('#eyebrow')).toHaveText('Career and life together');
    await expect(page.locator('.mk')).toHaveCount(BOTH);
    await page.getByRole('tab', { name: 'Career' }).click();
    await expect(page.locator('.mk')).toHaveCount(CAREER);
  });

  test('#life in the address opens the Life view', async ({ page }) => {
    await openApp(page, '#life');
    await expect(page.getByRole('tab', { name: 'Life' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.mk')).toHaveCount(LIFE);
  });

  test('the last view is remembered after reload', async ({ page }) => {
    await openApp(page);
    await page.getByRole('tab', { name: 'All', exact: true }).click();
    await expect(page.locator('.mk')).toHaveCount(BOTH);
    // Open the plain URL again (no hash), as a returning visitor would.
    await openApp(page);
    await expect(page.getByRole('tab', { name: 'All', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.mk')).toHaveCount(BOTH);
    await page.reload();
    await expect(page.getByRole('tab', { name: 'All', exact: true })).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('chart', () => {
  test('one marker per event; clicking a marker shows its title in the detail', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(CAREER);
    await page.locator('.mk[data-id="2018-07-s03"]').click();
    await expect(page.locator('#detail')).toContainText('Promoted to Senior Analyst');
    await expect(page.locator('#detail .d-title')).toHaveText('Promoted to Senior Analyst');
    await page.locator('.mk[data-id="2019-12-s05"]').click();
    await expect(page.locator('#detail .d-title')).toHaveText('Rating dropped one band');
  });

  test('ArrowRight and ArrowLeft step through moments', async ({ page }) => {
    await openApp(page);
    await page.locator('.mk[data-id="2017-01-s01"]').click();
    await expect(page.locator('#detail .d-title')).toHaveText('Joined as Analyst');
    await expect(page.locator('#detail .count')).toHaveText(`1 of ${CAREER}`);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#detail .d-title')).toHaveText('Year-end rating: Exceeds');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#detail .d-title')).toHaveText('Promoted to Senior Analyst');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#detail .d-title')).toHaveText('Year-end rating: Exceeds');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#detail .d-title')).toHaveText('Joined as Analyst');
  });

  test('planned moments (date after today) render with class plan', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk.plan')).toHaveCount(1);
    await expect(page.locator('.mk.plan')).toHaveAttribute('aria-label', /Next role begins.*planned/);
    await expect(page.locator('.mk:not(.plan)')).toHaveCount(CAREER - 1);
    await page.getByRole('tab', { name: 'All', exact: true }).click();
    await expect(page.locator('.mk.plan')).toHaveCount(2);
  });
});

test.describe('key filter', () => {
  test('clicking a type dims the others and filters the list; Show all clears it', async ({ page }) => {
    await openApp(page);
    await openKey(page);
    const promo = page.locator('#legend').getByRole('button', { name: 'Promotion', exact: true });
    await expect(promo).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#list .row')).toHaveCount(CAREER);
    await promo.click();
    await expect(promo).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.mk.dim')).toHaveCount(CAREER - 2);
    await expect(page.locator('#list .row')).toHaveCount(2);
    await expect(page.locator('#listH')).toHaveText('Promotion moments');
    await expect(page.locator('#list')).toContainText('Promoted to Manager');
    await expect(page.locator('#list')).not.toContainText('Joined as Analyst');
    await page.locator('#legend').getByRole('button', { name: 'Show all' }).click();
    await expect(page.locator('.mk.dim')).toHaveCount(0);
    await expect(page.locator('#list .row')).toHaveCount(CAREER);
    await expect(page.locator('#listH')).toHaveText('All moments');
  });
});

test.describe('phone layout', () => {
  test('no horizontal page scroll; the chart scrolls inside its own box', async ({ page }, testInfo) => {
    await openApp(page);
    for (const hash of ['career', 'life', 'both']) {
      await page.locator('#tab-' + hash).click();
      const ok = await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth);
      expect(ok, `page overflows horizontally in ${hash}`).toBe(true);
    }
    await page.getByRole('tab', { name: 'Career' }).click();
    const box = await page.locator('#chartScroll').evaluate(el => {
      const before = el.scrollLeft; el.scrollLeft = before + 120;
      return { wider: el.scrollWidth > el.clientWidth, moved: el.scrollLeft !== before };
    });
    if (testInfo.project.name === 'phone') {
      expect(box.wider, 'chart is wider than its box on a phone').toBe(true);
      expect(box.moved).toBe(true);
    }
  });
});

test('the whole chart fits one screen, with the key behind a button', async ({ page }) => {
  for (const [width, height] of [[1180, 820], [390, 844]]) {
    await page.setViewportSize({ width, height }); await openApp(page, '#career');
    await page.evaluate(() => { document.getElementById('banner').hidden = true; });                 // the note about example moments
    expect((await page.locator('.chart-card').boundingBox()).y).toBeLessThan(270);
    expect(await page.locator('.chart-card').evaluate(e => e.getBoundingClientRect().bottom)).toBeLessThan(height);
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const key = page.locator('#keyBtn'); await expect(key).toHaveAttribute('aria-expanded', 'false'); await expect(page.locator('#legend')).toBeHidden();
  await key.click(); await expect(page.locator('#legend')).toBeVisible();
  await page.locator('#legend').getByRole('button', { name: 'Promotion', exact: true }).click();
  await key.click(); await expect(page.locator('#legend')).toBeHidden(); await expect(key).toHaveText('Key · Promotion only');   // a filter in use is never hidden
});
test('all moments: planned first, then the newest, each under its year', async ({ page }) => {
  await openApp(page, '#career');
  const years = await page.locator('#list .yr h3').allTextContents(), dates = await page.locator('#list .yr').evaluateAll(l => l.map(y => [y.querySelector('h3').textContent, [...y.querySelectorAll('.when')].map(w => w.textContent)]));
  expect(years[0]).toBe('Next'); expect(years.slice(1)).toEqual([...years.slice(1)].sort().reverse()); expect(new Set(years).size).toBe(years.length);
  dates.slice(1).forEach(([y, w]) => w.forEach(d => expect(d).toContain(y)));
  await expect(page.locator('#list .row').last()).toContainText('Joined as Analyst');
  await page.locator('#list .row').last().click(); await expect(page.locator('#detail')).toContainText('Joined as Analyst');
});
