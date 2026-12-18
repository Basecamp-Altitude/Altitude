import { test, expect, openApp } from './fixtures.mjs';

const events = Array.from({ length: 40 }, (_, i) => ({
  id: 'crowd-' + i,
  date: '2020-' + String((i % 12) + 1).padStart(2, '0'),
  title: 'Crowded moment ' + (i + 1),
  type: 'win', score: (i % 7) - 3, track: 'career', story: '', reflection: '',
  createdAt: 1000 + i,
}));

test.describe('crowded year', () => {
  test.use({ seed: { events, photos: [], meta: {} } });

  // bug 2.2: markers are pushed right by the 42px minimum gap, so with 40 events in one year
  // they spill past that year's column on the axis. Expected to fail until the fix lands.
  test.fail('bug 2.2: with 40 events in one year every marker stays within that year column', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(40);
    const axisX = label => page.locator('#chart svg text.ax', { hasText: new RegExp('^' + label + '$') })
      .evaluate(t => +t.getAttribute('x'));
    const x2020 = await axisX('2020'), x2021 = await axisX('2021');
    const xs = await page.locator('.mk circle.dot').evaluateAll(cs => cs.map(c => +c.getAttribute('cx')));
    expect(xs).toHaveLength(40);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(x2020);
      expect(x).toBeLessThanOrEqual(x2021);
    }
  });
});
