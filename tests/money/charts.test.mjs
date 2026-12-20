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

// a home bought in month 4 of n, with a second payment later; made-up
function home(n, o = {}) {
  return hist(n).map((r, k) => { const paid = k < 4 ? 0 : k < 8 ? 12000000 : 16000000, total = 30000000 + k * 300000; return { ...r, liquid: total - paid, property: paid, total, homePaid: paid, homeValued: false, homeFor: k === 4 ? { count: 2, label: 'Balance', pct: 15 } : k === 8 ? { count: 1, label: 'Second stage', pct: 5 } : null, ...(o[k] || {}) }; });
}
const labels = (svg) => [...svg.matchAll(/<text class="(mc-val|mc-note) [^>]*data-x0="([\d.]+)" data-x1="([\d.]+)" data-y0="([\d.]+)" data-y1="([\d.]+)">([^<]+)/g)].map((m) => ({ c: m[1], x0: +m[2], x1: +m[3], y0: +m[4], y1: +m[5], t: m[6] }));
const changes = (svg) => [...svg.matchAll(/<g class="mc-d mc-d-(up|dn|no)( mc-d-gap)?" data-month="([\d-]+)" data-x0="([\d.]+)" data-x1="([\d.]+)">.*?<text[^>]*>([^<]+)</g)].map((m) => ({ dir: m[1], gap: !!m[2], month: m[3], x0: +m[4], x1: +m[5], t: m[6] }));
const apart = (l, at) => l.forEach((a, i) => l.slice(i + 1).forEach((b) => assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, at + ': ' + a.t + ' on ' + b.t)));

test('overview: with a home, two lines that part when it is bought, and a shaded space between them', () => {
  const h = home(12), r = C.overview({ history: h, width: 1000 });
  assert.ok(r.svg.startsWith('<svg') && !bad.test(r.svg));
  const d = (c) => [...r.svg.matchAll(new RegExp('class="' + c + '" d="([^"]+)"', 'g'))].map((m) => [...m[1].matchAll(/([\d.]+) ([\d.]+)/g)].map((q) => [+q[1], +q[2]]));
  const net = d('mc-t-net'), cash = d('mc-t-cash');
  assert.equal(net.length, 1); assert.equal(net[0].length, 12); assert.equal(cash.length, 1); assert.equal(cash[0].length, 9);
  assert.deepEqual(cash[0][0], net[0][3]);                                          // the blue line leaves the navy one at the month before
  assert.equal((r.svg.match(/mc-t-home/g) || []).length, 1);
  assert.ok(r.legend.includes('Including home') && r.legend.includes('Cash, investments and CPF') && !r.legend.includes('Your home'));
  const l = labels(r.svg).map((x) => x.t);
  assert.ok(l.includes('$300k') && l.includes('$333k') && l.includes('$173k') && l.includes('New home secured') && l.includes('Second stage (5%)') && r.svg.includes('>Downpayment (15%)<') && r.svg.includes('>$120k<'));
  assert.deepEqual(r.notes.map((x) => [x.month, x.text]).sort(), [[ym(base + 4), 'new home secured, Downpayment (15%), $120k'], [ym(base + 8), 'Second stage (5%), $40k']]);
  assert.equal((r.svg.match(/mc-arrow/g) || []).length, 2);
});

test('overview: without a home there is one line, no shading and no arrow', () => {
  const r = C.overview({ history: moves([100000, 200000]), width: 600 });
  // money set aside is in the line without the home, and the key says so
  assert.ok(C.overview({ history: home(12).map((r) => ({ ...r, reserved: 100000 })), width: 700 }).legend.includes('Cash, investments, CPF and set aside'));
  assert.ok(!/mc-t-cash|mc-t-home|mc-arrow/.test(r.svg)); assert.ok(r.legend.includes('Net worth') && !r.legend.includes('Cash, investments'));
});

test('overview: money set aside for the home belongs to the blue line until it is paid', () => {
  const h = home(6); h[5].liquid -= 5000000; h[5].reserved = 5000000;
  assert.ok(labels(C.overview({ history: h, width: 800 }).svg).some((x) => x.t === '$195k'));   // 315,000 less the 120,000 paid
});

test('overview: small home payments have no arrow, and a market estimate is said in words', () => {
  const h = home(12); for (let k = 5; k < 8; k++) { h[k].homePaid += (k - 4) * 100000; }
  const r = C.overview({ history: h, width: 1000 }); assert.equal(r.notes.filter((x) => /Second stage/.test(x.text)).length, 1);
  const v = home(12, { 10: { property: 30000000, total: 47000000, homeValued: true }, 11: { property: 30000000, total: 47300000, homeValued: true } });
  const e = C.overview({ history: v, width: 1000 });
  assert.ok(e.notes.some((x) => x.month === ym(base + 10) && x.text === 'now at market estimate') && e.svg.includes('Now at'));
  assert.equal((e.svg.match(/mc-arrow/g) || []).length, 2);
});

test('overview: a home payment is named as its owner named it, safely', () => {
  const at = (homeFor) => C.overview({ history: home(8, { 4: { homeFor } }), width: 900 }), say = (f) => at(f).notes[0].text;
  assert.equal(say({ count: 1, label: 'Booking fee', pct: 5 }), 'new home secured, Booking fee (5%), $120k');
  assert.equal(say({ count: 1, label: 'Downpayment 15%', pct: 15 }), 'new home secured, Downpayment 15%, $120k');   // the share is not said twice
  assert.equal(say({ count: 1, label: '', pct: 0.5 }), 'new home secured, Downpayment (0.5%), $120k');
  for (const f of [null, 5, {}, { count: 1, label: 7, pct: NaN }]) assert.ok(!bad.test(at(f).svg));
  const evil = at({ count: 1, label: '<img src=x>"', pct: 5 }); assert.ok(!/<img/i.test(evil.svg) && evil.svg.includes('&lt;img'));
});

test('overview: a loan above the value of the home puts net worth below, still readable', () => {
  const h = home(8); h[7].total = h[7].liquid - 4000000; h[7].property = -4000000;
  const r = C.overview({ history: h, width: 700 }); assert.ok(!bad.test(r.svg)); apart(labels(r.svg), 'under water');
});

test('overview: the month compared with is marked, unless it is missing or the latest', () => {
  const h = hist(24), at = (o) => C.overview({ history: h, width: 820, ...o }), dot = (r) => /class="mc-dot-cmp" cx="([\d.]+)"/.exec(r.svg);
  const r = at({ compare: h[10].month });
  assert.ok(Math.abs(+dot(r)[1] - r.months[10].x) < 0.06);
  assert.equal((r.svg.match(/mc-dot-last/g) || []).length, 1);
  for (const compare of [undefined, '', 'x', h[23].month, '1990-01']) assert.equal(dot(at({ compare })), null);
});

test('overview: a missing month breaks the lines; the change after it is grey and reported', () => {
  const h = home(12); h[6] = { month: h[6].month, recorded: false, liquid: null, total: null };
  const r = C.overview({ history: h, width: 1000 });
  assert.equal(r.svg.match(/class="mc-t-net" d=/g).length, 2); assert.equal(r.svg.match(/class="mc-t-cash" d=/g).length, 2);
  assert.equal(r.months.length, 12); assert.equal(r.gap, true);
  const g = changes(r.svg).filter((x) => x.gap); assert.deepEqual(g.map((x) => [x.month, x.t]), [[h[7].month, '$6k']]);
  assert.equal(C.overview({ history: home(5), width: 800 }).gap, false);
});

// net worth from a list of monthly changes (cents), no home
function moves(d, start = 30000000) { let t = start; return [0, ...d].map((x, k) => { t += x; return { month: ym(base + k), recorded: true, liquid: t, reserved: 0, property: 0, total: t }; }); }

test('overview: every month after the first has its change, with its direction', () => {
  const r = C.overview({ history: moves([200000, -100000, 0, 420000, -300000]), width: 820 });
  assert.deepEqual(changes(r.svg).map((x) => [x.dir, x.t]), [['up', '$2k'], ['dn', '$1k'], ['no', 'Same'], ['up', '$4.2k'], ['dn', '$3k']]);
  assert.ok(r.svg.includes('The latest change is \u2212$3,000.'));
  // buying the home is not a loss: the change follows the line that includes it
  assert.equal(changes(C.overview({ history: home(6), width: 820 }).svg)[3].t, '$3k');
});

test('overview: figures never touch each other, at any width and length', () => {
  for (const n of [1, 2, 6, 13, 24, 60, 240]) for (const w of [254, 280, 324, 390, 600, 740, 1070]) for (const big of [1, 40]) {
    const h = home(n).map((r, k) => { const x = ((k * 7919) % 23 - 9) * 137000; return { ...r, liquid: (r.liquid + x) * big, property: r.property * big, homePaid: r.homePaid * big, total: (r.total + x) * big }; });
    const r = C.overview({ history: h, width: w }), at = [n, w, big].join(' '), l = labels(r.svg), c = changes(r.svg);
    assert.ok(!bad.test(r.svg), at); apart(l, at);
    for (const a of r.svg.matchAll(/class="mc-arrow" data-month="[\d-]+" d="M([\d.]+) ([\d.]+) L[\d.]+ ([\d.]+)/g)) l.forEach((b) => assert.ok(+a[1] <= b.x0 || +a[1] >= b.x1 || +a[2] <= b.y0 || +a[3] >= b.y1, at + ' arrow through ' + b.t));
    l.forEach((b) => assert.ok(b.x0 >= -0.1 && b.x1 <= r.W + 0.1 && b.y0 >= 0 && b.y1 <= r.H, at + ' inside ' + b.t));
    for (let i = 1; i < c.length; i++) assert.ok(c[i].x0 >= c[i - 1].x1 - 0.1, at + ' changes ' + c[i - 1].t + ' ' + c[i].t);
    assert.equal(c.length, n - 1); assert.equal(l.filter((x) => x.c === 'mc-val').length, n + Math.max(0, n - 4), at); assert.ok(r.W >= w);
  }
});

test('overview: month by month shows six whole months on a phone and more on an iPad', () => {
  for (const [w, k] of [[324, 6], [254, 4], [740, 12], [1070, 18]]) {
    const r = C.overview({ history: hist(40), width: w }), col = r.W / 40; assert.ok(Math.abs(w / col - k) < 0.05, w + ': ' + w / col);
  }
  assert.equal(C.overview({ history: hist(5), width: 740 }).W, 740);                // few months fill the width
});

test('overview: the line fills its chart, and almost no movement still looks like almost none', () => {
  const at = (d) => { const p = /class="mc-t-net" d="([^"]+)"/.exec(C.overview({ history: moves(d, 40000000), width: 820 }).svg)[1], y = [...p.matchAll(/[\d.]+ ([\d.]+)/g)].map((m) => +m[1]); return Math.max(...y) - Math.min(...y); };
  assert.ok(at([1500000, 1500000, 1500000]) > 100); assert.ok(at([1000, 1000]) < 3);
});

test('overview: negative net worth', () => {
  const r = C.overview({ history: moves([-2000000, -1500000, 4000000], 1000000), width: 820 });
  assert.ok(r.svg.includes('mc-zero') && r.svg.includes('\u2212$') && !bad.test(r.svg));
});

test('overview: one month, none, odd input', () => {
  const one = C.overview({ history: hist(1), width: 390 });
  assert.ok(one.svg.includes('mc-dot-last') && one.months.length === 1 && !bad.test(one.svg));
  for (const bads of [undefined, null, {}, { history: [] }, { history: 'x' }, { history: [null, 1, 'a', {}] }, { history: [{ month: '2026-13', recorded: true, liquid: 1, total: 1 }] }, { history: [{ month: '2026-01', recorded: false, liquid: null, total: null }] }]) {
    const r = C.overview(bads);
    assert.equal(r.svg, ''); assert.equal(r.legend, ''); assert.deepEqual(r.months, []); assert.deepEqual(r.notes, []); assert.ok(r.W >= 240);
  }
  const odd = C.overview({ history: [{ month: '2026-01', recorded: true, liquid: NaN, total: 5 }, { month: '2026-02', recorded: true, liquid: 100, total: Infinity }, { month: '2026-03', recorded: true, liquid: 100, total: 300, property: NaN, homePaid: 'x' }], width: 'wide', compare: {} });
  assert.ok(!bad.test(odd.svg) && odd.svg.length > 0);
  assert.ok(!bad.test(C.overview({ history: moves([0], 0), width: 320 }).svg));
});

test('overview: 480 months are drawn quickly', () => {
  const t0 = Date.now(), r = C.overview({ history: home(480), width: 390 });
  assert.ok(Date.now() - t0 < 2000); assert.ok(!bad.test(r.svg)); assert.equal(r.months.length, 480);
});

test('overview: hostile strings never reach the picture', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&', r = C.overview({ history: hist(12).map((x) => ({ ...x, note: evil, homeValued: evil })), width: 820, compare: evil });
  assert.ok(!/<img/i.test(r.svg + r.legend));
});

const E = (n, o = {}) => {
  const years = [], steps = [];
  for (let k = 0; k < n; k++) years.push({ year: 2026 - n + 1 + k, base: 8000000 + k * 500000, bonusCash: k % 3 === 0 ? 1500000 : 0, bonusShares: k % 5 === 0 ? 1000000 : 0, partial: k === n - 1 || (k === 0 && o.partialFirst), changePct: k ? 5 : null });
  for (let k = 0; k < n; k += Math.max(1, Math.floor(n / 6))) steps.push({ from: (2026 - n + 1 + k) + '-' + (k ? '01' : '04'), to: '', monthly: 600000 + k * 40000, title: 'Role number ' + Math.floor(k / 2) });
  steps.forEach((s, i) => { if (steps[i + 1]) { const nf = steps[i + 1].from, y = +nf.slice(0, 4); s.to = (y - 1) + '-12'; } });
  return { years, steps };
};

test('salary: 1 to 45 years, bars, percentages, no collisions', () => {
  for (const n of [1, 2, 5, 12, 45]) for (const w of [280, 320, 390, 820]) {
    const e = E(n); e.years.forEach((y, k) => { const p = e.years[k - 1]; y.changePct = !p || p.partial || y.partial ? null : 12.3; });
    const r = C.salary({ earnings: e, width: w }), at = n + '/' + w;
    assert.ok(r.svg.startsWith('<svg') && !bad.test(r.svg), at);
    assert.equal(r.years.length, n);
    assert.equal((r.svg.match(/class="mc-bar/g) || []).length, n);
    assert.equal((r.svg.match(/aria-pressed="true"/g) || []).length, 1);
    const val = [...r.svg.matchAll(/data-x0="([\d.]+)" data-x1="([\d.]+)" data-y0="(-?[\d.]+)" data-y1="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
    val.forEach((a, i) => { assert.ok(a[0] >= 0 && a[1] <= w + 0.1 && a[2] >= 0, 'inside ' + at); val.slice(i + 1).forEach((b) => assert.ok(a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2], 'apart ' + at)); });
    const yl = [...r.svg.matchAll(/<text class="mc-ax(?: mc-ax-on)?" pointer-events="none" x="([\d.]+)" y="[\d.]+" text-anchor="middle">(\u2019\d\d|\d{4})</g)].map((m) => [+m[1], m[2].length * 7.2]);
    assert.ok(yl.length >= 1);
    for (let i = 1; i < yl.length; i++) assert.ok(yl[i][0] - yl[i - 1][0] >= (yl[i][1] + yl[i - 1][1]) / 2 - 0.1, 'years apart ' + at);
  }
  const r = C.salary({ earnings: E(5), width: 820 });
  assert.ok(r.svg.includes('Part year') && r.svg.includes('mc-b-shares'));
});

test('salary: the chosen year is the pressed one, the change is said and shown', () => {
  const e = { years: [{ year: 2023, base: 100, changePct: null }, { year: 2024, base: 120, changePct: 20 }, { year: 2025, base: 110, changePct: -8.3 }], steps: [] };
  const on = (s) => /class="mc-bar mc-sel" data-year="(\d+)"/.exec(C.salary({ earnings: e, width: 820, selected: s }).svg)[1];
  assert.deepEqual([on(2024), on(undefined), on(1999), on('x')], ['2024', '2025', '2025', '2025']);
  const svg = C.salary({ earnings: e, width: 820 }).svg;
  assert.ok(svg.includes('>+20.0%<') && svg.includes('>\u22128.3%<') && svg.includes('up 20%') && svg.includes('down 8.3%'));
});

test('salary: the roles are one line of arrows, with every name inside, apart and in order', () => {
  const sets = {
    few: [['2018-04', 'Trainee'], ['2019-01', 'Analyst'], ['2020-01', 'Analyst'], ['2021-07', 'Senior Analyst'], ['2025-01', 'Manager']],
    short: [['2017-03', 'Contract'], ['2017-11', 'Analyst'], ['2020-01', 'Associate'], ['2022-01', 'Senior Associate'], ['2024-01', 'AVP'], ['2026-01', 'VP']],
    many: Array.from({ length: 30 }, (_, k) => [(2017 + Math.floor(k / 3)) + '-0' + (1 + k % 3 * 3), 'Regional Vice President number ' + k])
  };
  const years = Array.from({ length: 10 }, (_, k) => ({ year: 2017 + k, base: 100 }));
  for (const [set, at] of Object.entries(sets)) for (const w of [254, 280, 324, 390, 740, 1070]) {
    const { svg } = C.salary({ earnings: { years, steps: at.map(([from, title], k) => ({ from, title, to: '', monthly: 10 + k })) }, width: w }), say = set + ' ' + w;
    const arrows = [...svg.matchAll(/class="mc-role" data-a="([\d.]+)" data-b="([\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
    assert.equal(arrows.length, new Set(at.map((q) => q[1])).size, 'a raise in the same role adds no arrow ' + say);
    for (let k = 1; k < arrows.length; k++) assert.ok(arrows[k - 1][1] <= arrows[k][0] + 1.1, 'one after the other ' + say);
    assert.equal(new Set([...svg.matchAll(/class="mc-role".*?<path d="M[\d.]+ ([\d.]+) H/g)].map((m) => m[1])).size, 1, 'one line ' + say);
    const names = [...new Map([...svg.matchAll(/class="mc-role-n"[^>]* data-l="([\d.]+)" data-r="([\d.]+)">/g)].map((m) => [m[1], [+m[1], +m[2]]])).values()];
    for (const [l, r] of names) assert.ok(l >= 0 && r <= w, 'inside ' + say);
    for (let k = 1; k < names.length; k++) assert.ok(names[k][0] - names[k - 1][1] >= 5, 'apart ' + say);
    if (set !== 'many') { assert.equal(names.length, arrows.length, say); if (w >= 324) assert.ok(!svg.includes('\u2026'), 'in full ' + say); }
    if (w >= 740 && set !== 'many') names.forEach(([l, r], k) => assert.ok(l < arrows[k][1] && r > arrows[k][0], 'over its own arrow ' + say));
    if (set === 'short') for (const [, s] of svg.matchAll(/class="mc-role-n"[^>]*>([^<]+)</g)) assert.ok(s.endsWith('\u2026') || ['Contract', 'Analyst', 'Associate', 'Senior', 'Senior Associate', 'AVP', 'VP'].includes(s), 'a shortened name says so: ' + s);
    assert.ok(!bad.test(svg), say);
  }
  assert.ok(!C.salary({ earnings: { years, steps: [{ from: '2018-04', title: '', monthly: 5 }] }, width: 390 }).svg.includes('mc-role'));
  assert.ok(!C.salary({ earnings: { years, steps: [{ from: '2018-04', title: '<b>x', monthly: 5 }] }, width: 390 }).svg.includes('<b>'));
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
  assert.ok(h.includes('>$100,000<') && h.includes('>10.00%<') && h.includes('>$50,000<') && h.includes('>5.00%<') && h.includes('Set aside') && h.includes('Still to pay'));
  assert.ok(!h.includes('Bank loan'));
  assert.ok(!/ style=/.test(h) && !bad.test(h));
  assert.equal(C.propertyBar({}), '');
  assert.equal(C.propertyBar(null), '');
  assert.ok(!bad.test(C.propertyBar({ paidCash: NaN, paidCpf: -5, setAside: 'x', loan: 5, price: Infinity })));
  assert.ok(C.propertyBar({ paidCash: 1, price: 1000000000 }).includes('&lt;0.01%'));
  const part = { paidCash: 1651, paidCpf: 349, price: 10000 };   // two decimals, in the bar and in the table
  for (const x of [C.propertyBar(part), C.table({ kind: 'property', ...part })]) assert.ok(x.includes('>16.51%<') && x.includes('>3.49%<') && x.includes('>80.00%<'));
});

test('what net worth is made of', () => {
  const h = C.mix({ groups: { cash: 1000000, investments: 3000000, cpf: 2000000 }, property: 3000000, reserved: 1000000, liquid: 6000000 });
  assert.deepEqual([...h.matchAll(/mc-lg-name">([^<]+)<\/span><span class="mc-lg-val">([^<]+)<\/span><span class="mc-lg-pct">([^<]+)</g)].map((m) => m.slice(1)),
    [['Cash savings', '$10,000', '10%'], ['Investments', '$30,000', '30%'], ['CPF', '$20,000', '20%'], ['Set aside for property', '$10,000', '10%'], ['Home', '$30,000', '30%']]);
  assert.deepEqual([...h.matchAll(/mc-mix-v" width="([\d.]+)%/g)].map((m) => +m[1]), [10, 30, 20, 10, 30]);
  assert.ok(!C.mix({ groups: { cash: 100, investments: 0, cpf: 0 }, property: 0 }).match(/Home|CPF|Investments/));
  const neg = C.mix({ groups: { cash: -100, investments: 0, cpf: 0 }, property: 500 });   // a part below zero has no share of a whole
  assert.ok(!neg.includes('mc-mix-bar') && neg.includes('Home') && !bad.test(neg));
  for (const x of [undefined, null, {}, { groups: { cash: NaN }, property: 'x' }, { groups: 5, liquid: 100 }]) assert.ok(!bad.test(C.mix(x)) && C.mix(x).includes('<li>'));
});

test('tables', () => {
  const h = hist(6); h[2] = { month: h[2].month, recorded: false, liquid: null, total: null };
  const t = C.table({ kind: 'overview', history: h });
  assert.ok(t.includes('<table') && t.includes('Not recorded') && t.includes('scope="col"') && t.includes('>Change</th>') && !bad.test(t));
  const s = C.table({ kind: 'salary', earnings: E(4) });
  assert.ok(s.includes('part year') && s.includes('Monthly base pay'));
  assert.ok(C.table({ kind: 'property', paidCash: 100, price: 1000 }).includes('<table'));
  assert.equal(C.table({ kind: 'overview', history: [] }), '');
  assert.equal(C.table(), '');
});

// index series as AltitudeCalc.shape would give them
const idx = (arr) => { const b = arr.find((v) => v) ; return arr.map((v) => (v == null ? null : Math.round((100 + (v - b) / Math.abs(b) * 100) * 10) / 10)); };
function shapeOv(n) {
  const t = hist(n).map((r) => r.total), s = hist(n).map((r) => r.liquid);
  const o = { kind: 'overview', width: 820, months: hist(n).map((r) => r.month), net: idx(t), savings: s.map((v) => Math.round(v / t[0] * 1000) / 10), property: s.map((v, i) => Math.round((t[i] - v) / t[0] * 1000) / 10) };
  return o;
}

test('shared overview: index only, no dollars', () => {
  for (const w of [320, 820]) {
    const r = C.shared({ ...shapeOv(24), width: w });
    assert.ok(r.svg.startsWith('<svg') && !r.svg.includes('$') && !bad.test(r.svg));
    assert.ok(r.svg.includes('Index: net worth in the first month = 100'));
  }
  const n = shapeOv(12); n.net[4] = n.savings[4] = n.property[4] = null;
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
  const ok = shapeOv(6);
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
  const months = [{ month: '2026-01', x: 50 }, { month: '2026-02', x: 150 }, { month: '2026-03', x: 250 }];
  const off = C.attachReadout(svg, { months, onMove: (i) => got.push(i) });
  ls.pointermove({ clientX: 140, target: {} });
  ls.pointermove({ clientX: 260, target: {} });
  ls.pointerleave({ pointerType: 'mouse' });
  assert.deepEqual(got, [1, 2, null]);
  const key = (k, t = svg) => { let p = false; ls.keydown({ key: k, target: t, preventDefault: () => { p = true; } }); return p; };
  assert.equal(key('ArrowLeft'), true);           // first press goes to the last month
  key('ArrowLeft'); key('ArrowRight'); key('End'); key('Home'); key('Escape');
  assert.deepEqual(got.slice(3), [2, 1, 2, 0, null]);
  assert.equal(key('x'), false); assert.equal(key('ArrowRight', {}), false);
  assert.equal(kids.length, 1);
  off();
  assert.equal(Object.keys(ls).length, 0); assert.equal(kids.length, 0);
  assert.doesNotThrow(() => C.attachReadout(null, {})());
});
