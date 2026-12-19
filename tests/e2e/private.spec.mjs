// "Hide when sharing": a moment marked hidden must leave no trace in the picture or the copied text.
import { test, expect, openApp, downloadText } from './fixtures.mjs';

const mk = (id, date, title, type, score, extra) => ({ id, track: 'career', date, title, type, score, story: '', reflection: '', lesson: '', people: '', createdAt: 1000, ...extra });
const doc = (page, id) => page.evaluate(i => { const d = window.__store._docs.get('events/' + i); return d ? JSON.parse(JSON.stringify(d)) : null; }, id);
const patch = (page, id, partial) => page.evaluate(([i, p]) => window.__store.doc('events/' + i).update(p), [id, partial]);
const edit = async (page, id) => {
  await page.locator(`.mk[data-id="${id}"]`).click();
  await page.locator('#detail').getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#editor')).toBeVisible();
};
const save = async page => { await page.locator('#edSave').click(); await expect(page.locator('#editor')).toBeHidden(); };
const openShare = page => page.getByRole('button', { name: 'Share' }).click();

/* ---------------- the switch in the editor ---------------- */
test.describe('the hide switch', () => {
  test.use({
    seed: {
      meta: {},
      photos: [],
      events: [
        mk('a1', '2016-03', 'Plain moment', 'win', 2),
        mk('h1', '2017-05', 'Secret moment', 'win', 3, { private: true, privateAt: 5, mood: 'keep me' }),
        mk('x1', '2018-07', 'Example moment', 'win', 1, { sample: true, mood: 'keep me too' }),
        mk('f1', '2019-01', 'Future stamp', 'win', 1, { private: false, privateAt: 4102444800000 }),
      ],
    },
  });

  test('not touching it writes neither field, and unknown fields survive', async ({ page }) => {
    await openApp(page);
    await edit(page, 'a1');
    await expect(page.locator('#edPrivate')).not.toBeChecked();
    await page.locator('#edName').fill('Plain moment, edited');
    await save(page);
    const d = await doc(page, 'a1');
    expect(d.title).toBe('Plain moment, edited');
    expect(d).not.toHaveProperty('private');
    expect(d).not.toHaveProperty('privateAt');
    expect(d.createdAt).toBe(1000);
  });

  test('a new moment with the switch off writes neither field; with it on writes both', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Add moment' }).click();
    await expect(page.locator('#edPrivate')).not.toBeChecked();
    await page.locator('#edName').fill('Brand new');
    await page.locator('#edYear').fill('2020');
    await save(page);
    const id1 = await page.evaluate(() => Array.from(window.__store._docs.keys()).find(k => /^events\/2020-/.test(k)).slice(7));
    const d1 = await doc(page, id1);
    expect(d1).not.toHaveProperty('private');
    expect(d1).not.toHaveProperty('privateAt');
    const before = Date.now();
    await page.getByRole('button', { name: 'Add moment' }).click();
    await page.locator('#edName').fill('Brand new and hidden');
    await page.locator('#edYear').fill('2020');
    await page.locator('#edPrivate').check();
    await save(page);
    const id2 = await page.evaluate(() => Array.from(window.__store._docs.entries()).find(([, v]) => v.title === 'Brand new and hidden')[0].slice(7));
    const d2 = await doc(page, id2);
    expect(d2.private).toBe(true);
    expect(d2.privateAt).toBeGreaterThanOrEqual(before);
  });

  test('toggling writes both fields, and the moment shows as hidden after saving', async ({ page }) => {
    await openApp(page);
    await edit(page, 'a1');
    const before = Date.now();
    await page.locator('#edPrivate').check();
    await save(page);
    let d = await doc(page, 'a1');
    expect(d.private).toBe(true);
    expect(d.privateAt).toBeGreaterThanOrEqual(before);
    await expect(page.locator('#detail .d-kicker')).toContainText('Hidden when sharing');
    await expect(page.locator('#list .row[aria-current="true"] .trk.p')).toHaveText('Hidden');
    await expect(page.locator('.mk[data-id="a1"]')).toHaveAttribute('aria-label', /, hidden when sharing$/);
    // opening it again shows the switch on; turning it off writes false and a later time
    await page.locator('#detail').getByRole('button', { name: 'Edit' }).click();
    await expect(page.locator('#edPrivate')).toBeChecked();
    await page.locator('#edPrivate').uncheck();
    await save(page);
    const d2 = await doc(page, 'a1');
    expect(d2.private).toBe(false);
    expect(d2.privateAt).toBeGreaterThan(d.privateAt);
    await expect(page.locator('#detail .d-kicker')).not.toContainText('Hidden');
  });

  test('editing another field of a hidden moment keeps it hidden and privateAt unchanged', async ({ page }) => {
    await openApp(page);
    await edit(page, 'h1');
    await expect(page.locator('#edPrivate')).toBeChecked();
    await page.locator('#edStory').fill('New story');
    await save(page);
    const d = await doc(page, 'h1');
    expect(d.private).toBe(true);
    expect(d.privateAt).toBe(5);
    expect(d.story).toBe('New story');
    expect(d.mood).toBe('keep me');   // a field this page does not know about survives the edit
  });

  test('privateAt always moves forward, even when the old one is in the future', async ({ page }) => {
    await openApp(page);
    await edit(page, 'f1');
    await page.locator('#edPrivate').check();
    await save(page);
    const d = await doc(page, 'f1');
    expect(d.private).toBe(true);
    expect(d.privateAt).toBe(4102444800001);
  });

  test('editing an example still turns it into a real moment', async ({ page }) => {
    await openApp(page);
    await edit(page, 'x1');
    await page.locator('#edName').fill('Now mine');
    await save(page);
    const d = await doc(page, 'x1');
    expect(d.sample).toBe(false);
    expect(d.title).toBe('Now mine');
    expect(d.mood).toBe('keep me too');
    await expect(page.locator('#banner')).toBeHidden();
  });

  test('if the moment was deleted on another device meanwhile, it is written whole', async ({ page }) => {
    await openApp(page);
    await edit(page, 'h1');
    await page.evaluate(() => {
      const s = window.__store, orig = s.doc.bind(s);
      s.doc = path => { const r = orig(path); r.update = async () => { const e = new Error('gone'); e.code = 'not_found'; throw e; }; return r; };
    });
    await page.locator('#edName').fill('Rewritten');
    await save(page);
    const d = await doc(page, 'h1');
    expect(d.title).toBe('Rewritten');
    expect(d.private).toBe(true);
    expect(d.privateAt).toBe(5);
    expect(d.createdAt).toBe(1000);
  });

  test('another error from update still shows the save error', async ({ page }) => {
    await openApp(page);
    await edit(page, 'a1');
    await page.evaluate(() => {
      const s = window.__store, orig = s.doc.bind(s);
      s.doc = path => { const r = orig(path); r.update = async () => { throw new Error('offline'); }; return r; };
    });
    await page.locator('#edName').fill('Will not save');
    await page.locator('#edSave').click();
    await expect(page.locator('#edStatus')).toContainText('Could not save');
    expect((await doc(page, 'a1')).title).toBe('Plain moment');
  });

  test('the switch is a labelled checkbox with help text and a 44 px tap target', async ({ page }) => {
    await openApp(page);
    await edit(page, 'a1');
    const box = page.getByLabel('Hide when sharing');
    await expect(box).toHaveAttribute('aria-describedby', 'edPrivateHelp');
    await expect(page.locator('#edPrivateHelp')).toHaveText('Left out of the chart picture and the copied text. You still see it here.');
    const h = await page.locator('label[for="edPrivate"]').evaluate(l => l.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(44);
  });

  test('a backup still holds the hidden moment', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the phone project is a touch device');
    await openApp(page);
    await openShare(page);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up data' }).click()]);
    const json = JSON.parse(await downloadText(dl));
    const h1 = json.events.find(e => e.id === 'h1');
    expect(h1.title).toBe('Secret moment');
    expect(h1.private).toBe(true);
    await expect(page.locator('#shStatus')).toHaveText('Backup ready. It holds your moments and captions, hidden ones included, not the photo files.');
  });
});

/* ---------------- the copied text, the sheet line ---------------- */
const SECRET = { title: 'ZQtitle', story: 'ZQstory', reflection: 'ZQreflect', lesson: 'ZQlesson', people: 'ZQpeople' };
const secretEv = (id, date, track) => mk(id, date, SECRET.title + id, 'win', 3, { track, story: SECRET.story + id, reflection: SECRET.reflection + id, lesson: SECRET.lesson + id, people: SECRET.people + id, private: true, privateAt: 9 });

test.describe('a hide that arrives while the editor is open', () => {
  test.use({ seed: { meta: {}, photos: [], events: [mk('r1', '2020-03', 'Race one', 'win', 2), mk('r2', '2021-03', 'Race two', 'win', 2, { private: true, privateAt: 5 })] } });

  test('saving without touching the switch keeps the moment hidden', async ({ page }) => {
    await openApp(page);
    await edit(page, 'r1');
    await expect(page.locator('#edPrivate')).not.toBeChecked();
    await patch(page, 'r1', { private: true, privateAt: 777 });   // the other device hides it now
    await page.locator('#edName').fill('Race one edited');
    await save(page);
    const d = await doc(page, 'r1');
    expect([d.title, d.private, d.privateAt]).toEqual(['Race one edited', true, 777]);
  });

  test('a hidden moment deleted elsewhere while open comes back hidden', async ({ page }) => {
    await openApp(page);
    await edit(page, 'r2');
    await page.evaluate(() => window.__store.doc('events/r2').delete());
    await page.locator('#edName').fill('Race two edited');
    await save(page);
    const d = await doc(page, 'r2');
    expect([d.title, d.private]).toEqual(['Race two edited', true]);
  });
});

test.describe('the copied text and the share sheet', () => {
  test.use({
    seed: {
      meta: {}, photos: [],
      events: [
        mk('c1', '2016-03', 'Open career one', 'win', 2, { story: 'Visible story' }),
        mk('c2', '2018-06', 'Open career two', 'promotion', 3),
        secretEv('sc1', '2014-07', 'career'),
        mk('l1', '2017-02', 'Open life one', 'home', 2, { track: 'life' }),
        secretEv('sl1', '2015-09', 'life'),
      ],
    },
  });

  for (const view of ['career', 'life', 'both']) {
    test(`${view}: nothing of a hidden moment is in the text`, async ({ page }) => {
      await openApp(page, '#' + view);
      await openShare(page);
      const text = await page.locator('#shText').inputValue();
      expect(text).toContain(view === 'life' ? 'Open life one' : 'Open career one');
      for (const bad of ['ZQ', 'Jul 2014', 'Sep 2015']) expect(text).not.toContain(bad);
      // Copy as text fills it again from the same source
      await page.locator('#shText').evaluate(t => { t.value = ''; });
      await page.getByRole('button', { name: 'Copy as text' }).click();
      const again = await page.locator('#shText').inputValue();
      for (const bad of ['ZQ', 'Jul 2014', 'Sep 2015']) expect(again).not.toContain(bad);
      expect(again).toBe(text);
    });
  }

  test('the sheet says how many are hidden in the current view', async ({ page }) => {
    await openApp(page, '#career');
    await openShare(page);
    await expect(page.locator('#shHidden')).toHaveText('1 moment is hidden and left out.');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'All', exact: true }).click();
    await openShare(page);
    await expect(page.locator('#shHidden')).toHaveText('2 moments are hidden and left out.');
  });

  test('the line is hidden when nothing is hidden', async ({ page }) => {
    await openApp(page, '#career');
    await patch(page, 'sc1', { private: false });
    await openShare(page);
    await expect(page.locator('#shHidden')).toBeHidden();
    await expect(page.locator('#shImage')).toBeVisible();
    await expect(page.locator('#shCopy')).toBeVisible();
    await expect(page.locator('#shText')).toBeVisible();
  });

  test('when every moment in the view is hidden, only the line is left', async ({ page }) => {
    await openApp(page, '#life');
    await patch(page, 'l1', { private: true });
    await openShare(page);
    await expect(page.locator('#shHidden')).toHaveText('Every moment in this view is set to hide when sharing.');
    await expect(page.locator('#shImage')).toBeHidden();
    await expect(page.locator('#shCopy')).toBeHidden();
    await expect(page.locator('#shText')).toBeHidden();
    expect(await page.locator('#shText').inputValue()).toBe('');
  });

  test('data changing while the sheet is open refreshes the text, the count and the buttons', async ({ page }) => {
    await openApp(page, '#life');
    await openShare(page);
    await expect(page.locator('#shHidden')).toHaveText('1 moment is hidden and left out.');
    await expect(page.locator('#shText')).toHaveValue(/Open life one/);
    await patch(page, 'l1', { private: true });
    await expect(page.locator('#shHidden')).toHaveText('Every moment in this view is set to hide when sharing.');
    await expect(page.locator('#shImage')).toBeHidden();
    await expect(page.locator('#shText')).toBeHidden();
    await expect(page.locator('#shText')).toHaveValue('');
    await patch(page, 'l1', { private: false });
    await expect(page.locator('#shHidden')).toHaveText('1 moment is hidden and left out.');
    await expect(page.locator('#shImage')).toBeVisible();
    await expect(page.locator('#shText')).toHaveValue(/Open life one/);
    await patch(page, 'sl1', { private: false });
    await expect(page.locator('#shHidden')).toBeHidden();
    await expect(page.locator('#shText')).toHaveValue(/ZQtitlesl1/);   // now it is shared on purpose
  });

  test('the page shows the hidden moment to its owner', async ({ page }) => {
    await openApp(page, '#career');
    await expect(page.locator('.mk[data-id="sc1"]')).toHaveAttribute('aria-label', /^ZQtitlesc1, Jul 2014, \+3, hidden when sharing$/);
    await expect(page.locator('#list .row', { hasText: 'ZQtitlesc1' }).locator('.trk.p')).toHaveText('Hidden');
    await page.locator('.mk[data-id="sc1"]').click();
    await expect(page.locator('#detail .d-kicker')).toHaveText('Win · Jul 2014 · Hidden when sharing');
    await expect(page.locator('#detail')).toContainText('ZQstorysc1');
  });
});

/* ---------------- the read-only copy ---------------- */
test.describe('the read-only copy page', () => {
  test.use({
    canEdit: false,
    seed: { meta: {}, photos: [], events: [mk('c1', '2016-03', 'Open one', 'win', 2), secretEv('sc1', '2014-07', 'career'), mk('odd', '2015-01', 'ZQoddtitle', 'win', 1, { private: 'yes' })] },
  });
  test('drops moments marked hidden', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.mk')).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText('ZQ');
    await expect(page.locator('#eyebrow')).toHaveText('Career since 2016');
    await openShare(page);
    expect(await page.locator('#shText').inputValue()).not.toContain('ZQ');
    await expect(page.locator('#shHidden')).toBeHidden();
  });
});

/* ---------------- the picture ---------------- */
// Look at what is really handed to the picture: the SVG set as an image source, and the texts drawn on the canvas.
async function spy(page) {
  await page.addInitScript(() => {
    window.__svg = []; window.__texts = []; window.__hold = false; window.__held = null;
    const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true, get() { return d.get.call(this); },
      set(v) {
        if (/^data:image\/svg/.test(v)) {
          window.__svg.push(decodeURIComponent(v.replace(/^data:image\/svg\+xml;charset=utf-8,/, '')));
          if (window.__hold) { window.__hold = false; window.__held = () => d.set.call(this, v); return; }
        }
        d.set.call(this, v);
      },
    });
    const ft = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, ...r) { window.__texts.push(String(t)); return ft.call(this, t, ...r); };
  });
}
// Make the picture; resolves with the svg and the drawn texts of that one picture.
async function makePicture(page) {
  await page.evaluate(() => { window.__svg.length = 0; window.__texts.length = 0; });
  if (await page.locator('#shareSheet').isHidden()) await openShare(page);
  await page.locator('#shStatus').evaluate(s => { s.textContent = ''; });
  await page.locator('#shImage').click();
  await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
  return page.evaluate(() => ({ svg: window.__svg[window.__svg.length - 1], texts: window.__texts.slice() }));
}
const closeSheet = page => page.keyboard.press('Escape');

test.describe('the picture', () => {
  test.skip(({ isMobile }) => isMobile, 'the phone project is a touch device: the picture is checked on the desktop project');
  const base = [
    mk('e1', '2016-03', 'First visible', 'promotion', 3),
    mk('e2', '2018-06', 'Middle one', 'win', 4, { story: 'x' }),
    mk('e3', '2019-02', 'Third one', 'setback', -3),
    mk('e4', '2021-09', 'Last one', 'rating_up', 2),
  ];
  const life = [mk('k1', '2017-04', 'Life one', 'home', 3, { track: 'life' }), mk('k2', '2020-08', 'Life two', 'travel', 2, { track: 'life' })];

  test.describe('a hidden moment in the middle', () => {
    test.use({ seed: { meta: {}, photos: [], events: [...base, ...life, secretEv('s1', '2017-11', 'career')] } });
    for (const view of ['career', 'both', 'life']) {
      test(`${view}: the drawing is the same as if the moment did not exist`, async ({ page }) => {
        await spy(page);
        await openApp(page, '#' + view);
        await page.locator(`.mk[data-id="${view === 'life' ? 'k1' : 'e1'}"]`).click();
        const hidden = await makePicture(page);
        await closeSheet(page);
        expect(hidden.svg).not.toContain('ZQ');
        expect(hidden.svg).not.toContain('data-id="s1"');
        for (const t of hidden.texts) expect(t).not.toContain('ZQ');
        // now remove the moment for real and draw again
        await page.evaluate(() => window.__store.doc('events/s1').delete());
        const gone = await makePicture(page);
        expect(hidden.svg).toBe(gone.svg);
        expect(hidden.texts).toEqual(gone.texts);
      });
    }
  });

  test.describe('a hidden first moment in an early year', () => {
    test.use({ seed: { meta: {}, photos: [], events: [...base, secretEv('s0', '2009-05', 'career')] } });
    test('leaves no earlier year on the axis and no earlier year above the title', async ({ page }) => {
      await spy(page);
      await openApp(page);
      await expect(page.locator('#eyebrow')).toHaveText('Career since 2009');   // the owner still sees it
      await expect(page.locator('#chart')).toContainText('2009');
      const p = await makePicture(page);
      expect(p.svg).not.toMatch(/>(2009|2010|2011|2012|2013|2014|2015)</);
      expect(p.svg).toMatch(/>2016</);
      expect(p.texts.some(t => /CAREER SINCE 2016/.test(t))).toBe(true);
      expect(p.texts.join('|')).not.toContain('2009');
      expect(p.texts.join('|')).not.toContain('ZQ');
    });
  });

  test.describe('a hidden selected moment', () => {
    test.use({ seed: { meta: {}, photos: [], events: [...base, secretEv('s1', '2017-11', 'career')] } });
    for (const view of ['career', 'both']) {
      test(`${view}: the picture has no selection at all`, async ({ page }) => {
        await spy(page);
        await openApp(page, '#' + view);
        await page.locator('.mk[data-id="s1"]').click();
        await expect(page.locator('#detail .d-title')).toHaveText('ZQtitles1');
        const p = await makePicture(page);
        expect(p.svg).not.toContain('ZQ');
        expect(p.svg).not.toMatch(/class="halo"|class="guide"|lbl sel|mk[^"]* sel/);
        expect(p.texts.join('|')).not.toContain('ZQ');
      });
    }
    test('a visible selected moment still gets its ring, guide line and bold label', async ({ page }) => {
      await spy(page);
      await openApp(page);
      await page.locator('.mk[data-id="e2"]').click();
      const p = await makePicture(page);
      expect(p.svg).toMatch(/class="halo"/);
      expect(p.svg).toMatch(/class="guide"/);
      expect(p.svg).toMatch(/class="lbl sel"/);
    });
  });

  test.describe('HiPo bands', () => {
    const hip = (inHidden, outHidden) => [
      mk('b1', '2016-03', 'Start', 'win', 2),
      mk('hi', '2017-02', 'Joined list', 'hipo_in', 4, inHidden ? { private: true } : {}),
      mk('ho', '2019-05', 'Left list', 'hipo_out', -2, outHidden ? { private: true } : {}),
      mk('b2', '2021-04', 'Later', 'win', 2),
    ];
    for (const [name, a, b, drawn] of [['nothing hidden', false, false, true], ['the join is hidden', true, false, false], ['the leave is hidden', false, true, false], ['both are hidden', true, true, false]]) {
      test.describe(name, () => {
        test.use({ seed: { meta: {}, photos: [], events: hip(a, b) } });
        test(drawn ? 'the band is drawn' : 'no band, and not a band that claims they are still on the list', async ({ page }) => {
          await spy(page);
          await openApp(page);
          await expect(page.locator('#chart .hipo-band')).toHaveCount(1);   // on screen nothing changes
          const p = await makePicture(page);
          expect(/hipo-band/.test(p.svg)).toBe(drawn);
          expect(/hipo-lbl|hipo-edge/.test(p.svg)).toBe(drawn);
        });
      });
    }
    test.describe('an unrelated hidden moment keeps the band', () => {
      test.use({ seed: { meta: {}, photos: [], events: [...hip(false, false), secretEv('s1', '2018-01', 'career')] } });
      test('the band is drawn', async ({ page }) => {
        await spy(page);
        await openApp(page);
        const p = await makePicture(page);
        expect(p.svg).toMatch(/hipo-band/);
      });
    });
  });

  test.describe('data changing while the picture is being made', () => {
    test.use({ seed: { meta: {}, photos: [], events: [...base, mk('late', '2020-01', 'ZQlatetitle', 'win', 2)] } });
    test('the picture is thrown away and made again, and only the new one is saved', async ({ page }) => {
      await spy(page);
      await openApp(page);
      await openShare(page);
      const downloads = [];
      page.on('download', d => downloads.push(d));
      await page.evaluate(() => { window.__svg.length = 0; window.__hold = true; });
      await page.locator('#shImage').click();
      await expect.poll(() => page.evaluate(() => !!window.__held)).toBe(true);
      // while the first picture is waiting, a sync arrives and hides a moment
      await patch(page, 'late', { private: true, privateAt: 10 });
      await page.evaluate(() => window.__held());
      await expect(page.locator('#shStatus')).toHaveText('Picture ready.');
      const svgs = await page.evaluate(() => window.__svg);
      expect(svgs).toHaveLength(2);
      expect(svgs[0]).toContain('ZQlatetitle');
      expect(svgs[1]).not.toContain('ZQlatetitle');
      await expect.poll(() => downloads.length).toBe(1);
      await page.waitForTimeout(300);
      expect(downloads).toHaveLength(1);
    });
  });
});
