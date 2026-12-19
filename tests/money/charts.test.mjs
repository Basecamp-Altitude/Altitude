import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const C = createRequire(import.meta.url)('../../money-charts.js');

const ym = (i) => { const y = Math.floor(i / 12), m = i % 12 + 1; return y + '-' + String(m).padStart(2, '0'); };
const base = 2025 * 12;
// made-up: savings 400,000 falling to 60,000 while property rises to 300,000 (cents)
function hist(n, o = {}) {
  const rows = [];
  for (let k = 0; k < n; k++) {
    const t = n > 1 ? k / (n - 1) : 0;
    const liquid = Math.round((40000000 - t * 34000000) / 100) * 100, prop = Math.round(t * 30000000 / 100) * 100;
    rows.push({ month: ym(base + k), recorded: true, liquid, reserved: 0, property: prop, total: liquid + prop });
  }
  return rows;
}
function fcOf(h, n = 36) {
  const last = h[h.length - 1], start = base + h.length - 1, months = [], low = [], mid = [], high = [];
  for (let k = 1; k <= n; k++) { months.push(ym(start + k)); const t = last.total; low.push({ total: t - k * 20000 }); mid.push({ total: t + k * 30000 }); high.push({ total: t + k * 90000 }); }
  return { start: ym(start), months, low, mid, high };
}
const nowOf = (n) => ym(base + n - 1);
const bad = /NaN|undefined|Infinity|\[object/;
const nums = (s, re) => [...s.matchAll(re)].map((m) => +m[1]);

test('money formats', () => {
  assert.equal(C.money(123456), '$1,235');
  assert.equal(C.money(25000000, { short: true }), '$250k');
  assert.equal(C.money(120000000, { short: true }), '$1.2M');
  assert.equal(C.money(520000, { sign: true }), '+$5,200');
  assert.equal(C.money(-520000, { sign: true }), '\u2212$5,200');
  assert.equal(C.money(-520000), '\u2212$5,200');
  assert.equal(C.money(0, { sign: true }), '$0');
  assert.equal(C.money(99999900, { short: true }), '$1M');
  assert.equal(C.money(NaN), '\u2013');
  assert.equal(C.money(Infinity), '\u2013');
  assert.equal(C.money('5'), '\u2013');
});

test('ticks are round and about four or five', () => {
  for (const [lo, hi] of [[0, 40000000], [0, 42000000], [-5000000, 12000000], [0, 1], [0, 100000]]) {
    const t = C.niceTicks(lo, hi, 4);
    assert.ok(t.length >= 3 && t.length <= 7, t.join());
    assert.ok(t[0] <= lo && t[t.length - 1] >= hi);
  }
});

test('overview: stacking order and sums', () => {
  const h = hist(24), r = C.overview({ history: h, width: 820, now: nowOf(24) });
  assert.ok(r.svg.startsWith('<svg'));
  // blue area is drawn before the gold one, both before the net-worth line
  const b = r.svg.indexOf('mc-a-save'), g = r.svg.indexOf('mc-a-prop'), n = r.svg.indexOf('mc-l-net');
  assert.ok(b > 0 && b < g && g < n);
  // gold's top edge is the net-worth line: same y values
  const d = (cls) => new RegExp('class="' + cls + '" d="([^"]+)"').exec(r.svg)[1];
  const netYs = [...d('mc-l-net').matchAll(/[\d.]+ ([\d.]+)/g)].map((m) => m[1]);
  const goldYs = [...d('mc-a-prop').split(' Z')[0].matchAll(/[\d.]+ ([\d.]+)/g)].map((m) => m[1]).slice(1, netYs.length + 1);
  assert.deepEqual(goldYs, netYs);
  // legend carries the latest values that add up
  const last = h[23];
  assert.ok(r.svg.includes(C.money(last.liquid, { short: true })) && r.svg.includes(C.money(last.total, { short: true })));
  assert.equal(r.months.length, 24);
  assert.ok(r.months.every((m, i) => i === 0 || m.x > r.months[i - 1].x));
});

test('overview: gaps break areas and lines', () => {
  const h = hist(12);
  h[5] = { month: h[5].month, recorded: false, liquid: null, total: null };
  const r = C.overview({ history: h, width: 820, now: nowOf(12) });
  const lines = r.svg.match(/class="mc-l-net" d="[^"]+"/g);
  assert.equal(lines.length, 2);
  assert.equal(r.svg.match(/class="mc-a-save" d="/g).length, 2);
  assert.equal(r.svg.match(/class="mc-a-prop" d="/g).length, 2);
  assert.equal(r.months.length, 12); // the gap is still a month in the readout
});

test('overview: forecast starts at the last point, halves, band order', () => {
  const h = hist(24), f = fcOf(h), r = C.overview({ history: h, forecast: f, width: 820, now: nowOf(24) });
  const lastX = r.months[23].x;
  const band = /class="mc-band" d="M([\d.]+) ([\d.]+)/.exec(r.svg), mid = /class="mc-mid" d="M([\d.]+) ([\d.]+)/.exec(r.svg);
  assert.equal(+band[1], +mid[1]);
  assert.ok(Math.abs(+band[1] - lastX) < 0.06);
  assert.equal(band[2], mid[2]);
  const netEnd = [...r.svg.match(/class="mc-l-net" d="([^"]+)"/)[1].matchAll(/([\d.]+) ([\d.]+)/g)].pop();
  assert.ok(Math.abs(+netEnd[1] - +band[1]) < 0.06 && Math.abs(+netEnd[2] - +band[2]) < 0.06);
  // halves
  const plotL = r.months[0].x, plotR = r.months[r.months.length - 1].x, mid_ = (plotL + plotR) / 2;
  assert.ok(Math.abs(lastX - mid_) < 1);
  assert.ok(r.months.slice(24).every((m) => m.planned) && r.months.slice(0, 24).every((m) => !m.planned));
  // band has low below high
  assert.ok(r.svg.includes('Forecast, low to high'));
});

test('overview: ranges', () => {
  const h = hist(120), a = C.overview({ history: h, width: 820, now: nowOf(120), range: 'all' }), y = C.overview({ history: h, width: 820, now: nowOf(120), range: '1y' }), f = C.overview({ history: h, width: 820, now: nowOf(120), range: '5y' });
  assert.equal(a.months.length, 120); assert.equal(f.months.length, 60); assert.equal(y.months.length, 12);
});

function xlabels(svg) { return [...svg.matchAll(/<text class="mc-ax" x="([\d.]+)" y="[\d.]+" text-anchor="(\w+)">([^<]+)<\/text>/g)].filter((m) => !/^\$|^−\$|^Today$/.test(m[3])).map((m) => ({ x: +m[1], a: m[2], t: m[3] })); }
function box(l) { const w = l.t.length * 7.2; return l.a === 'start' ? [l.x, l.x + w] : l.a === 'end' ? [l.x - w, l.x] : [l.x - w / 2, l.x + w / 2]; }

test('overview: x labels never collide and show first and last month', () => {
  for (const [n, w, fc] of [[24, 320, true], [24, 1280, false], [6, 320, false], [120, 390, true], [480, 820, true], [2, 320, false]]) {
    const h = hist(n), r = C.overview({ history: h, forecast: fc ? fcOf(h, 60) : null, width: w, now: nowOf(n) });
    const ls = xlabels(r.svg).filter((l) => /\d{4}/.test(l.t)).sort((a, b) => a.x - b.x);
    for (let i = 1; i < ls.length; i++) assert.ok(box(ls[i])[0] >= box(ls[i - 1])[1] + 8, `${n}/${w}: ${ls[i - 1].t} vs ${ls[i].t}`);
    const first = r.months[0].month, lastM = r.months[r.months.length - 1].month;
    const fm = (s) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+s.slice(5) - 1] + ' ' + s.slice(0, 4);
    assert.equal(ls[0].t, fm(first)); assert.equal(ls[ls.length - 1].t, fm(lastM));
    ls.forEach((l) => { const b = box(l); assert.ok(b[0] >= 0 && b[1] <= w, 'label inside'); });
  }
});

test('overview: markers keep labels apart, or show only the icon', () => {
  const h = hist(36);
  const mk = [];
  for (let k = 0; k < 14; k++) mk.push({ id: 'm' + k, month: ym(base + 2 + k * 2), icon: 'up', label: 'Promotion number ' + k, kind: k % 2 ? 'property' : 'career' });
  for (const w of [320, 390, 820, 1280]) {
    const r = C.overview({ history: h, width: w, now: nowOf(36), markers: mk });
    assert.equal(r.markers.length, 14);
    const lb = [...r.svg.matchAll(/class="mc-mk-lbl" data-x0="([\d.]+)" data-x1="([\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
    for (let i = 1; i < lb.length; i++) assert.ok(lb[i][0] > lb[i - 1][1] + 4, 'labels apart at ' + w);
    lb.forEach((b) => assert.ok(b[1] <= w));
    // every marker has a title, label shown or not
    assert.equal((r.svg.match(/class="mc-mk /g) || []).length, 14);
    assert.equal(new Set([...r.svg.matchAll(/class="mc-mk-lbl" [^>]*y="([\d.]+)"/g)].map((m) => m[1])).size <= 1, true, 'one label row');
  }
  const one = C.overview({ history: h, width: 820, now: nowOf(36), markers: [mk[0]] });
  assert.ok(one.svg.includes('mc-mk-lbl'));
  const outside = C.overview({ history: h, width: 820, now: nowOf(36), markers: [{ id: 'z', month: '1990-01', icon: 'up', label: 'old', kind: 'career' }, { id: 'y', month: 'junk', label: 'x' }] });
  assert.equal(outside.markers.length, 0);
});

test('overview: negative net worth, no stacking below zero', () => {
  const h = hist(12);
  h[8].total = -3000000; h[9].total = -5000000; h[10].total = -1000000; h[11].total = 2000000;
  const r = C.overview({ history: h, width: 820, now: nowOf(12) });
  assert.ok(!r.svg.includes('mc-a-save') && !r.svg.includes('mc-a-prop'));
  assert.ok(r.svg.includes('mc-l-net') && r.svg.includes('mc-l-save') && r.svg.includes('mc-zero'));
  assert.ok(r.svg.includes('\u2212$'));
  assert.ok(!bad.test(r.svg));
});

test('overview: one month, none, odd input', () => {
  const one = C.overview({ history: hist(1), width: 390, now: nowOf(1) });
  assert.ok(one.svg.includes('mc-dot-net') && one.months.length === 1 && !bad.test(one.svg));
  for (const bads of [undefined, null, {}, { history: [] }, { history: 'x' }, { history: [null, 1, 'a', {}] }, { history: [{ month: '2026-13', recorded: true, liquid: 1, total: 1 }] }, { history: [{ month: '2026-01', recorded: false, liquid: null, total: null }] }]) {
    const r = C.overview(bads);
    assert.equal(r.svg, ''); assert.deepEqual(r.months, []); assert.deepEqual(r.markers, []); assert.ok(r.W >= 240);
  }
  const odd = C.overview({ history: [{ month: '2026-01', recorded: true, liquid: NaN, total: 5 }, { month: '2026-02', recorded: true, liquid: 100, total: Infinity }, { month: '2026-03', recorded: true, liquid: 100, total: 300 }], width: 'wide', forecast: { months: ['2026-04'], low: [NaN], mid: [1], high: [2] }, range: 'x', markers: 5 });
  assert.ok(!bad.test(odd.svg) && odd.svg.length > 0);
  const zero = C.overview({ history: [{ month: '2026-01', recorded: true, liquid: 0, total: 0 }, { month: '2026-02', recorded: true, liquid: 0, total: 0 }], width: 320 });
  assert.ok(!bad.test(zero.svg));
});

test('overview: 480 months, no bad numbers, readable', () => {
  const h = hist(480), t0 = Date.now(), r = C.overview({ history: h, forecast: fcOf(h, 360), width: 390, now: nowOf(480) });
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(!bad.test(r.svg));
  assert.equal(r.months.length, 480 + 360);
});

test('overview: hostile strings are escaped', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const r = C.overview({ history: hist(12), width: 820, now: nowOf(12), markers: [{ id: evil, month: ym(base + 3), icon: evil, label: evil, kind: evil }] });
  assert.ok(!/<img/i.test(r.svg));
  assert.ok(!/ on\w+=/i.test(r.svg.replace(/&quot;|&#39;/g, '')) || !/<[^>]+\son\w+=["']/i.test(r.svg));
  assert.ok(r.svg.includes('&lt;img'));
  assert.ok(!/javascript:/i.test(r.svg));
  assert.equal(r.markers[0].id, evil.slice(0, 80)); // returned as given for the caller to escape
  assert.equal(C.esc(evil).includes('<'), false);
  const s = C.salary({ earnings: { years: [{ year: 2025, base: 1, bonusCash: 0, bonusShares: 0 }], steps: [{ from: '2025-01', to: '', monthly: 1, title: evil }] }, width: 390 });
  assert.ok(!/<img/i.test(s.svg));
  const t = C.table({ kind: 'salary', earnings: { years: [{ year: 2025, base: 1 }], steps: [{ from: '2025-01', monthly: 1, title: evil }] } });
  assert.ok(!/<img/i.test(t));
});

const E = (n, o = {}) => {
  const years = [], steps = [];
  for (let k = 0; k < n; k++) years.push({ year: 2026 - n + 1 + k, base: 8000000 + k * 500000, bonusCash: k % 3 === 0 ? 1500000 : 0, bonusShares: k % 5 === 0 ? 1000000 : 0, partial: k === n - 1 || (k === 0 && o.partialFirst), changePct: k ? 5 : null });
  for (let k = 0; k < n; k += Math.max(1, Math.floor(n / 6))) steps.push({ from: (2026 - n + 1 + k) + '-' + (k ? '01' : '04'), to: '', monthly: 600000 + k * 40000, title: 'Role number ' + Math.floor(k / 2) });
  steps.forEach((s, i) => { if (steps[i + 1]) { const nf = steps[i + 1].from, y = +nf.slice(0, 4); s.to = (y - 1) + '-12'; } });
  return { years, steps };
};

test('salary: 1 to 45 years, bars, labels, no collisions', () => {
  for (const n of [1, 2, 5, 12, 45]) for (const w of [320, 390, 820]) {
    const r = C.salary({ earnings: E(n), width: w });
    assert.ok(r.svg.startsWith('<svg') && !bad.test(r.svg), n + '/' + w);
    assert.equal(r.years.length, n);
    // bar width cap
    const bars = [...r.svg.matchAll(/class="mc-seg mc-b-(?:base|cash)[^"]*" (?:x="([\d.]+)" y="[\d.]+" width="([\d.]+)"|d="M([\d.]+) )/g)];
    bars.forEach((b) => { if (b[2]) assert.ok(+b[2] <= 24.01); });
    const vals = [...r.svg.matchAll(/class="mc-val mc-halo"[^>]*data-x0="([\d.]+)" data-x1="([\d.]+)"/g)];
    assert.ok(vals.length <= 3);
    const lb = [...r.svg.matchAll(/class="mc-role" [^>]*data-row="(\d)" data-x0="([\d.]+)" data-x1="([\d.]+)"/g)].map((m) => [+m[2], +m[3], +m[1]]);
    for (const row of [0, 1]) { const rr = lb.filter((b) => b[2] === row); for (let i = 1; i < rr.length; i++) assert.ok(rr[i][0] >= rr[i - 1][1] + 2, 'role labels apart ' + n + '/' + w); }
    lb.forEach((b) => assert.ok(b[1] <= w));
    const yl = [...r.svg.matchAll(/<text class="mc-ax" x="([\d.]+)" y="[\d.]+" text-anchor="middle">(\d{4})<\/text>/g)].map((m) => +m[1]);
    for (let i = 1; i < yl.length; i++) assert.ok(yl[i] - yl[i - 1] >= 29 + 10 - 0.1);
    const ys = [...r.svg.matchAll(/text-anchor="middle">(\d{4})</g)].map((m) => +m[1]);
    assert.equal(ys[0], r.years[0].year); assert.equal(ys[ys.length - 1], r.years[n - 1].year);
  }
  const r = C.salary({ earnings: E(5), width: 820 });
  assert.ok(r.svg.includes('Part year') && r.svg.includes('mc-b-shares'));
  assert.ok(r.svg.includes('Monthly base pay'));
});

test('salary: empty and odd', () => {
  for (const x of [undefined, {}, { earnings: {} }, { earnings: { years: [] } }, { earnings: { years: [{ year: 'x' }, null, { year: 2025.5 }] } }]) {
    const r = C.salary(x); assert.equal(r.svg, ''); assert.deepEqual(r.years, []);
  }
  const r = C.salary({ earnings: { years: [{ year: 2020, base: NaN, bonusCash: -5, bonusShares: Infinity }, { year: 2024, base: 5 }], steps: [{ from: 'bad', monthly: 1 }, { from: '2020-01', to: '', monthly: NaN }] }, width: 320 });
  assert.ok(!bad.test(r.svg) && r.years.length === 2);
});

test('property bar', () => {
  const h = C.propertyBar({ paidCash: 10000000, paidCpf: 5000000, setAside: 2500000, loan: 0, price: 100000000 });
  assert.ok(h.includes('10% \u00b7 $100,000') && h.includes('5% \u00b7 $50,000') && h.includes('Set aside') && h.includes('Still to pay'));
  assert.ok(!h.includes('Bank loan'));
  assert.ok(!/ style=/.test(h) && !bad.test(h));
  assert.equal(C.propertyBar({}), '');
  assert.equal(C.propertyBar(null), '');
  assert.ok(!bad.test(C.propertyBar({ paidCash: NaN, paidCpf: -5, setAside: 'x', loan: 5, price: Infinity })));
  assert.ok(C.propertyBar({ paidCash: 1, price: 1000000000 }).includes('<1%') || C.propertyBar({ paidCash: 1, price: 1000000000 }).includes('&lt;1%'));
});

test('tables', () => {
  const h = hist(6); h[2] = { month: h[2].month, recorded: false, liquid: null, total: null };
  const t = C.table({ kind: 'overview', history: h, forecast: fcOf(h, 24), now: nowOf(6) });
  assert.ok(t.includes('<table') && t.includes('Not recorded') && t.includes('scope="col"') && t.includes('(an estimate)') && !bad.test(t));
  const s = C.table({ kind: 'salary', earnings: E(4) });
  assert.ok(s.includes('part year') && s.includes('Monthly base pay'));
  assert.ok(C.table({ kind: 'property', paidCash: 100, price: 1000 }).includes('<table'));
  assert.equal(C.table({ kind: 'overview', history: [] }), '');
  assert.equal(C.table(), '');
});

// index series as AltitudeCalc.shape would give them
const idx = (arr) => { const b = arr.find((v) => v) ; return arr.map((v) => (v == null ? null : Math.round((100 + (v - b) / Math.abs(b) * 100) * 10) / 10)); };
function shapeOv(n, fc) {
  const t = hist(n).map((r) => r.total), s = hist(n).map((r) => r.liquid);
  const o = { kind: 'overview', width: 820, months: hist(n).map((r) => r.month), net: idx(t), savings: s.map((v) => Math.round(v / t[0] * 1000) / 10), property: s.map((v, i) => Math.round((t[i] - v) / t[0] * 1000) / 10) };
  if (fc) { const f = fcOf(hist(n), 24), all = [...t, ...f.mid.map((m) => m.total)], ia = idx(all); o.fcMonths = f.months; o.mid = ia.slice(n); o.low = idx([...t, ...f.low.map((m) => m.total)]).slice(n); o.high = idx([...t, ...f.high.map((m) => m.total)]).slice(n); }
  return o;
}

test('shared overview: index only, no dollars', () => {
  for (const w of [320, 820]) {
    const r = C.shared({ ...shapeOv(24, true), width: w });
    assert.ok(r.svg.startsWith('<svg') && !r.svg.includes('$') && !bad.test(r.svg));
    assert.ok(r.svg.includes('Index: net worth in the first month = 100'));
    assert.ok(r.svg.includes('mc-band'));
  }
  const n = shapeOv(12, false); n.net[4] = n.savings[4] = n.property[4] = null;
  assert.equal(C.shared(n).svg.match(/class="mc-l-net" d=/g).length, 2);
  assert.equal(C.shared({ kind: 'overview', months: [] }).svg, '');
});

test('shared salary: index and percentages', () => {
  const yrs = [2022, 2023, 2024, 2025, 2026], tot = [100, 110.5, 118, 140, 150];
  const r = C.shared({ kind: 'salary', width: 390, years: yrs, total: tot, base: [100, 105, 110, 115, 120], change: [null, 10.5, 6.8, 18.6, 7.1], partial: [false, false, false, false, true] });
  assert.ok(!r.svg.includes('$') && r.svg.includes('Index: first year = 100') && r.svg.includes('+7.1%') && r.svg.includes('Part year') && !bad.test(r.svg));
  assert.equal(r.years.length, 5);
});

test('shared refuses amounts and anything outside the shape form', () => {
  const ok = shapeOv(6, false);
  assert.throws(() => C.shared({ ...ok, balances: [1] }), TypeError);
  assert.throws(() => C.shared({ ...ok, history: hist(6) }), TypeError);
  assert.throws(() => C.shared({ ...ok, net: hist(6).map((r) => r.total) }), TypeError);      // cents, not an index
  assert.throws(() => C.shared({ ...ok, net: [100, 'x', 3, 4, 5, 6] }), TypeError);
  assert.throws(() => C.shared({ ...ok, net: [100, 101.23, 3, 4, 5, 6] }), TypeError);        // more than one decimal
  assert.throws(() => C.shared({ ...ok, net: [250000, 2, 3, 4, 5, 6] }), TypeError);
  assert.throws(() => C.shared({ ...ok, months: ['x', ...ok.months.slice(1)] }), TypeError);
  assert.throws(() => C.shared({ ...ok, savings: [100, 101] }), TypeError);
  assert.throws(() => C.shared({ ...ok, shape: { amount: 5 } }), TypeError);
  assert.throws(() => C.shared({ kind: 'money' }), TypeError);
  assert.throws(() => C.shared(null), TypeError);
  assert.throws(() => C.shared({ kind: 'salary', years: [2025], total: [100], earnings: {} }), TypeError);
  assert.throws(() => C.shared({ kind: 'salary', years: [2025, 2026], total: [100, 120], change: [null, '20%'] }), TypeError);
  assert.throws(() => C.shared({ ...ok, property: undefined }), TypeError);                       // one part alone
  assert.throws(() => C.shared({ ...ok, savings: ok.savings.map((v) => v + 1) }), TypeError);      // parts that do not add up
  assert.throws(() => C.shared({ kind: 'salary', years: [2025, 2026], total: [100, 120], base: [100, 130] }), TypeError);
  // the same shape may come nested
  assert.doesNotThrow(() => C.shared({ kind: 'overview', width: 400, shape: { months: ok.months, net: ok.net } }));
});

test('salary: the latest role is always named in full, also on a phone', () => {
  const t = (from, to, title, i) => ({ from, to, title, monthly: 200000 + i * 50000 });
  const steps = [t('2017-03', '2017-10', 'Contract', 0), t('2017-11', '2019-12', 'Analyst', 1), t('2020-01', '2021-12', 'Associate', 2), t('2022-01', '2023-12', 'Senior Associate', 3), t('2024-01', '2025-12', 'Manager', 4), t('2026-01', null, 'Senior Manager', 5)];
  const years = Array.from({ length: 10 }, (_, i) => ({ year: 2017 + i, base: 3000000, bonusCash: 0, bonusShares: 0, total: 3000000, partial: i === 0, changePct: null }));
  for (const w of [280, 330, 600, 900]) {
    const svg = C.salary({ earnings: { years, steps }, width: w }).svg;
    assert.match(svg, /<\/title>Senior Manager<\/text>/, 'width ' + w);
    const lb = [...svg.matchAll(/class="mc-role" [^>]*data-row="(\d)" data-x0="([\d.]+)" data-x1="([\d.]+)"/g)].map((m) => [+m[2], +m[3], +m[1]]);
    for (const row of [0, 1]) { const rr = lb.filter((b) => b[2] === row); for (let i = 1; i < rr.length; i++) assert.ok(rr[i][0] >= rr[i - 1][1], 'apart at ' + w); }
    assert.ok(lb.every((b) => b[1] <= w), 'inside at ' + w);
  }
});

test('attachReadout: pointer, keys, detach (fake svg)', () => {
  const ls = {}, kids = [];
  const svg = {
    ownerDocument: { createElementNS: () => { const a = {}; return { setAttribute: (k, v) => { a[k] = v; }, a, parentNode: svg }; } },
    getAttribute: (k) => ({ 'data-y0': '10', 'data-y1': '200' }[k]),
    addEventListener: (t, f) => { ls[t] = f; }, removeEventListener: (t) => { delete ls[t]; },
    getBoundingClientRect: () => ({ left: 0, width: 400 }), viewBox: { baseVal: { width: 400 } },
    appendChild: (c) => kids.push(c), removeChild: (c) => kids.splice(kids.indexOf(c), 1)
  };
  const got = [];
  const months = [{ month: '2026-01', x: 50, planned: false }, { month: '2026-02', x: 150, planned: false }, { month: '2026-03', x: 250, planned: true }];
  const off = C.attachReadout(svg, { months, onMove: (i) => got.push(i) });
  ls.pointermove({ clientX: 140, target: {} });
  ls.pointermove({ clientX: 260, target: {} });
  ls.pointerleave({ pointerType: 'mouse' });
  assert.deepEqual(got, [1, 2, null]);
  const key = (k, t = svg) => { let p = false; ls.keydown({ key: k, target: t, preventDefault: () => { p = true; } }); return p; };
  assert.equal(key('ArrowLeft'), true);           // first press goes to the last recorded month
  key('ArrowLeft'); key('ArrowRight'); key('End'); key('Home'); key('Escape');
  assert.deepEqual(got.slice(3), [1, 0, 1, 2, 0, null]);
  assert.equal(key('x'), false); assert.equal(key('ArrowRight', {}), false);
  assert.equal(kids.length, 1);
  off();
  assert.equal(Object.keys(ls).length, 0); assert.equal(kids.length, 0);
  assert.doesNotThrow(() => C.attachReadout(null, {})());
});
