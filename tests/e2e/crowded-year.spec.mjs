import { test, expect, openApp, openKey } from './fixtures.mjs';

// The time axis is piecewise linear (layoutAxis in app.js). These tests check properties, not exact pixels:
// every marker lies inside its year column, past moments are left of Today and planned ones right of it,
// markers keep the minimum gap, and they stay in date order.

let n = 0;
const ev = (date, o = {}) => ({
  id: 'c-' + (++n), date, title: 'Moment ' + n, type: 'win', score: 0, track: 'career', story: '', reflection: '', createdAt: 1000 + n, ...o,
});
const many = (count, dateOf, o = {}) => Array.from({ length: count }, (_, i) => ev(dateOf(i), typeof o === 'function' ? o(i) : o));
const seedOf = events => ({ events, photos: [], meta: {} });

const geom = page => page.evaluate(() => {
  const svg = document.querySelector('#chart svg');
  const years = {};
  svg.querySelectorAll('text.ax').forEach(t => { if (/^\d{4}$/.test(t.textContent)) years[t.textContent] = +t.getAttribute('x'); });
  const x = {};
  document.querySelectorAll('.mk').forEach(g => { x[g.dataset.id] = +g.querySelector('circle.dot').getAttribute('cx'); });
  return { years, x, today: +svg.querySelector('line.today').getAttribute('x1'), W: +svg.getAttribute('width'), scrollW: document.getElementById('chartScroll').clientWidth };
});

const EPS = 0.01;
/** Properties every chart must have. `nowMonth` is 'YYYY-MM' (the app calls later months planned). */
function expectSound(g, events, { nowMonth, gap, both = false }) {
  expect(Object.keys(g.x)).toHaveLength(events.length);
  for (const e of events) {
    const x = g.x[e.id], y = +e.date.slice(0, 4);
    expect(Number.isFinite(x), e.id).toBe(true);
    expect(x, `${e.id} ${e.date} not left of its year`).toBeGreaterThanOrEqual(g.years[y] - EPS);
    expect(x, `${e.id} ${e.date} not right of its year`).toBeLessThanOrEqual(g.years[y + 1] + EPS);
    if (e.date > nowMonth) expect(x, `${e.id} planned is left of Today`).toBeGreaterThanOrEqual(g.today - EPS);
    else expect(x, `${e.id} past is right of Today`).toBeLessThanOrEqual(g.today + EPS);
  }
  const lanes = both ? ['career', 'life'] : [null];
  for (const lane of lanes) {
    const list = events.filter(e => !lane || e.track === lane)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    for (let i = 1; i < list.length; i++) {
      expect(g.x[list[i].id] - g.x[list[i - 1].id], `gap between ${list[i - 1].date} and ${list[i].date}`).toBeGreaterThanOrEqual(gap - EPS);
    }
  }
  expect(Math.min(...Object.values(g.x))).toBeGreaterThanOrEqual(92 - EPS);
  expect(Math.max(...Object.values(g.x))).toBeLessThanOrEqual(g.W - 40 + EPS);
}

const NOW_REAL = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();

test.describe('crowded year', () => {
  const events = Array.from({ length: 40 }, (_, i) => ({
    id: 'crowd-' + i, date: '2020-' + String((i % 12) + 1).padStart(2, '0'), title: 'Crowded moment ' + (i + 1),
    type: 'win', score: (i % 7) - 3, track: 'career', story: '', reflection: '', createdAt: 1000 + i,
  }));
  test.use({ seed: seedOf(events) });

  test('with 40 events in one year every marker stays within that year column', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(40);
    const g = await geom(page);
    expectSound(g, events, { nowMonth: NOW_REAL, gap: 42 });
  });

  test('the year gets wider instead of spilling; other years keep their width', async ({ page }) => {
    await openApp(page);
    const g = await geom(page);
    expect(g.years['2021'] - g.years['2020']).toBeGreaterThanOrEqual(39 * 42 - EPS);
    expect(g.years['2022'] - g.years['2021']).toBeCloseTo(g.years['2023'] - g.years['2022'], 3);
  });

  test('arrow keys still step through the moments and the selected label stays visible', async ({ page }) => {
    await openApp(page);
    await page.locator('.mk').first().click();
    const first = await page.locator('#detail .d-title').textContent();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#detail .d-title')).not.toHaveText(first);
    await expect(page.locator('#chart text.lbl.sel')).toHaveCount(1);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#detail .d-title')).toHaveText(first);
    await expect(page.locator('#chart text.lbl.sel')).toHaveCount(1);
  });

  test('filter dimming still works on a crowded chart', async ({ page, isMobile }) => {
    await openApp(page);
    if (isMobile) await page.locator('#keyLbl').click();
    await openKey(page); await page.locator('#legend').getByRole('button', { name: 'Promotion', exact: true }).click();
    await expect(page.locator('.mk.dim')).toHaveCount(40);
    await page.locator('#legend').getByRole('button', { name: 'Show all' }).click();
    await expect(page.locator('.mk.dim')).toHaveCount(0);
  });
});

test.describe('edge cases (real clock)', () => {
  test.describe('a single moment', () => {
    const events = [ev('2022-06', { score: 3 })];
    test.use({ seed: seedOf(events) });
    test('is placed in its year', async ({ page }) => {
      await openApp(page);
      expectSound(await geom(page), events, { nowMonth: NOW_REAL, gap: 42 });
    });
  });

  test.describe('40 moments in one month', () => {
    const events = many(40, () => '2021-05', i => ({ score: (i % 5) - 2 }));
    test.use({ seed: seedOf(events) });
    test('keep the gap and stay in the year', async ({ page }) => {
      await openApp(page);
      expectSound(await geom(page), events, { nowMonth: NOW_REAL, gap: 42 });
    });
  });

  test.describe('December followed by many in January', () => {
    const events = [ev('2019-11'), ev('2019-12'), ev('2019-12'), ...many(15, () => '2020-01'), ev('2020-02'), ev('2021-03')];
    test.use({ seed: seedOf(events) });
    test('December stays in its year and January in the next', async ({ page }) => {
      await openApp(page);
      expectSound(await geom(page), events, { nowMonth: NOW_REAL, gap: 42 });
    });
  });

  test.describe('only planned moments', () => {
    const y = new Date().getFullYear() + 1;
    const events = [ev(y + '-03'), ev(y + '-03'), ev(y + '-09'), ev((y + 1) + '-01')];
    test.use({ seed: seedOf(events) });
    test('are all right of Today and Today is on the chart', async ({ page }) => {
      await openApp(page);
      const g = await geom(page);
      expectSound(g, events, { nowMonth: NOW_REAL, gap: 42 });
      expect(g.today).toBeGreaterThanOrEqual(92 - EPS);
    });
  });

  test.describe('a 40-year span', () => {
    const events = Array.from({ length: 40 }, (_, i) => ev((1990 + i) + '-' + String((i % 12) + 1).padStart(2, '0'), { score: (i % 11) - 5 }));
    test.use({ seed: seedOf(events) });
    test('every marker is in its year', async ({ page }) => {
      await openApp(page);
      const g = await geom(page);
      expectSound(g, events, { nowMonth: NOW_REAL, gap: 42 });
      expect(g.W).toBeGreaterThan(g.scrollW);   // scrolls sideways, at the minimum scale
    });
  });

  test.describe('the same month and the same score in Both', () => {
    const events = [
      ...many(6, () => '2021-04', { score: 2, track: 'career' }),
      ...many(6, () => '2021-04', { score: 2, track: 'life' }),
      ev('2023-01', { track: 'career' }), ev('2023-01', { track: 'life' }),
    ];
    test.use({ seed: seedOf(events) });
    test('each journey is spaced on its own', async ({ page }) => {
      await openApp(page);
      await page.getByRole('tab', { name: 'All', exact: true }).click();
      await expect(page.locator('.mk')).toHaveCount(events.length);
      expectSound(await geom(page), events, { nowMonth: NOW_REAL, gap: 26, both: true });
    });
  });
});

// Dates near "today" need a fixed clock.
const CLOCKS = [
  ['first days of January', '2027-01-03T12:00:00', '2027-01'],
  ['last days of December', '2026-12-30T12:00:00', '2026-12'],
  ['middle of the year', '2026-06-15T12:00:00', '2026-06'],
];
for (const [name, iso, nowMonth] of CLOCKS) {
  test.describe(`fixed clock: ${name}`, () => {
    const y = +nowMonth.slice(0, 4), m = +nowMonth.slice(5);
    const mon = (dy, mm) => (y + dy) + '-' + String(mm).padStart(2, '0');
    const next = m === 12 ? mon(1, 1) : mon(0, m + 1);
    const events = [
      ev(mon(-2, 5)), ev(mon(-1, 12)), ev(mon(-1, 12)), ev(mon(-1, 12)),
      ...(m === 1 ? [] : [ev(mon(0, 1)), ev(mon(0, 1))]),
      ...many(5, () => nowMonth, i => ({ score: i - 2 })),      // a crowd in the current month
      ...many(4, () => next), ev(mon(1, 8)), ev(mon(1, 8)),    // planned
    ];
    test.use({ seed: seedOf(events) });
    for (const view of ['Career', 'All']) {
      test(`${view}: past left of Today, planned right of it, in year, gap and order`, async ({ page }) => {
        await page.clock.setFixedTime(new Date(iso));
        await openApp(page);
        if (view === 'All') await page.getByRole('tab', { name: 'All', exact: true }).click();
        await expect(page.locator('.mk')).toHaveCount(events.length);
        expectSound(await geom(page), events, { nowMonth, gap: view === 'All' ? 26 : 42 });
      });
    }
  });
}

test.describe('a moment in the current month', () => {
  const nowMonth = '2026-06';
  const events = [ev('2026-03'), ev(nowMonth), ev('2026-07')];
  test.use({ seed: seedOf(events) });
  test('is left of Today; next month is right of it', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-02T12:00:00'));
    await openApp(page);
    expectSound(await geom(page), events, { nowMonth, gap: 42 });
  });
});

test.describe('the selected moment always has a label', () => {
  const events = [...many(30, i => '2022-' + String((i % 12) + 1).padStart(2, '0'), i => ({ score: (i % 9) - 4 })), ...many(10, () => '2022-07', { score: 4 })];
  test.use({ seed: seedOf(events) });
  test('in a crowded chart, in Career and in All', async ({ page }) => {
    await openApp(page);
    for (const view of ['Career', 'All']) {
      await page.getByRole('tab', { name: view }).click();
      const ids = await page.locator('.mk').evaluateAll(gs => gs.map(g => g.dataset.id));
      for (const id of ids.filter((_, i) => i % 4 === 0)) {
        await page.locator(`.mk[data-id="${id}"]`).dispatchEvent('click');
        await expect(page.locator('#chart text.lbl.sel')).toHaveCount(1);
      }
    }
  });
});

test.describe('PNG of a very wide chart', () => {
  const events = many(420, () => '2020-05', i => ({ score: (i % 9) - 4 }));
  test.use({ seed: seedOf(events) });
  test('is still a valid PNG within the canvas limits', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the phone project is a touch device and shares through the share sheet');
    await openApp(page);
    expect(+(await page.locator('#chart svg').getAttribute('width'))).toBeGreaterThan(16384);
    await page.getByRole('button', { name: 'Share' }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save chart as image' }).click()]);
    const fs = await import('node:fs');
    const bytes = fs.readFileSync(await dl.path());
    expect(Array.from(bytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
    expect(w).toBeLessThanOrEqual(16384);
    expect(h).toBeLessThanOrEqual(16384);
    expect(w * h).toBeLessThanOrEqual(16.7e6);
    await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
  });
});

test.describe('layoutAxis (pure layout)', () => {
  test('stays equal to a plain linear axis when nothing needs widening', async ({ page }) => {
    await openApp(page);
    const r = await page.evaluate(() => {
      const l = layoutAxis({ groups: [[{ id: 'a', t: 2020.5, planned: false }, { id: 'b', t: 2022.25, planned: false }]], start: 2020, end: 2024, now: 2023.4, gap: 42, cw: 800, padL: 92, padR: 40 });
      return { l, ppy: l.ppy };
    });
    expect(r.l.widened).toBe(false);
    expect(r.l.x.a).toBeCloseTo(92 + 0.5 * r.ppy, 6);
    expect(r.l.x.b).toBeCloseTo(92 + 2.25 * r.ppy, 6);
    expect(r.l.nowX).toBeCloseTo(92 + 3.4 * r.ppy, 6);
    expect(r.l.yearX[4]).toBeCloseTo(92 + 4 * r.ppy, 6);
  });

  test('gives up scale before it scrolls, then scrolls at the minimum', async ({ page }) => {
    await openApp(page);
    const [fit, wide] = await page.evaluate(() => {
      const crowd = (c, y) => Array.from({ length: c }, (_, i) => ({ id: y + '-' + i, t: y + 0.5, planned: false }));
      const run = (cnt, cw) => { const l = layoutAxis({ groups: [crowd(cnt, 2020)], start: 2020, end: 2026, now: 2025.5, gap: 42, cw, padL: 92, padR: 40 }); return { ppy: l.ppy, W: l.W }; };
      return [run(8, 1000), run(40, 1000)];
    });
    expect(fit.W).toBeLessThanOrEqual(1000);
    expect(fit.ppy).toBeLessThan(Math.floor((1000 - 132) / 6));
    expect(wide.ppy).toBe(56);
    expect(wide.W).toBeGreaterThan(1000);
  });

  test('random inputs keep every invariant', async ({ page }) => {
    await openApp(page);
    const bad = await page.evaluate(() => {
      let s = 12345; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
      const problems = [];
      for (let run = 0; run < 300; run++) {
        const start = 2000 + Math.floor(rnd() * 20), years = 2 + Math.floor(rnd() * 8), end = start + years;
        const now = start + rnd() * years * 0.999 + (rnd() < 0.15 ? 0 : 0);
        const nowT = rnd() < 0.2 ? Math.floor(now) : now;
        const nGroups = rnd() < 0.5 ? 1 : 2, gap = nGroups === 1 ? 42 : 26;
        const groups = Array.from({ length: nGroups }, (_, gi) => {
          const cnt = 1 + Math.floor(rnd() * (rnd() < 0.3 ? 40 : 8));
          return Array.from({ length: cnt }, (_, i) => { const t = start + Math.floor(rnd() * years * 12) / 12; return { id: gi + '-' + i, t, planned: t > nowT }; })
            .sort((a, b) => a.t - b.t);
        });
        const cw = 360 + Math.floor(rnd() * 1000), l = layoutAxis({ groups, start, end, now: nowT, gap, cw, padL: 92, padR: 40 });
        groups.forEach(g => g.forEach((m, i) => {
          const x = l.x[m.id], yi = Math.floor(m.t) - start;
          if (!(x >= l.yearX[yi] - 1e-6 && x <= l.yearX[yi + 1] + 1e-6)) problems.push(['year', run, m.id]);
          if (m.planned ? x < l.nowX - 1e-6 : x > l.nowX + 1e-6) problems.push(['today', run, m.id]);
          if (i > 0 && x - l.x[g[i - 1].id] < gap - 1e-6) problems.push(['gap', run, m.id]);
        }));
        if (l.ppy < 56 || (l.W > cw && l.ppy !== 56)) problems.push(['ppy', run, l.ppy, l.W, cw]);
        if (l.edges.some((e, i) => i && e < l.edges[i - 1])) problems.push(['edges', run]);
      }
      return problems.slice(0, 5);
    });
    expect(bad).toEqual([]);
  });
});
