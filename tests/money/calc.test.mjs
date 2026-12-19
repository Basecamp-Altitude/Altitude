// Unit tests for money-calc.js (docs/money-contract.md). All figures are made up, in cents.
// Expected values are worked out by hand or from an independent formula, never copied from the function.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../../money-calc.js');

/* ---------- builders ---------- */
const acct = (id, group = 'cash', extra = {}) => ({ id, name: id, group, grows: false, order: 0, closedFrom: '', ...extra });
const month = (id, balances, extra = {}) => ({ id, balances, note: '', ...extra });
const prop = (id = 'p', extra = {}) => ({ id, name: 'Flat', price: 1000000, bookedOn: '2025-02-01', keysOn: '', keysExpected: '', values: [], loan: null, loanBalances: [], payFrom: '', ...extra });
const pay = (id, extra = {}) => ({ id, propertyId: 'p', date: '', due: '', label: id, amount: 1000, source: 'cash', accountId: 'c', kind: 'price', paid: true, ...extra });
const data = (o = {}) => ({ accounts: [], months: [], properties: [], payments: [], salary: [], bonuses: [], plan: [], settings: { rates: { low: 0, mid: 0, high: 0 }, years: 1 }, ...o });
const byMonth = rows => Object.fromEntries(rows.map(r => [r.month, r]));
const deepFreeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

// Small seeded random numbers so failures can be repeated.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---------- net worth ---------- */
test('buying a property moves money from liquid to property; net worth falls only by the costs', () => {
  const d = data({
    accounts: [acct('c'), acct('r', 'reserved')],
    months: [month('2025-01', { c: 5000000, r: 1000000 }), month('2025-02', { c: 4780000, r: 1000000 })],
    properties: [prop()],
    payments: [pay('a', { date: '2025-02-10', amount: 200000 }), pay('b', { date: '2025-02-10', amount: 20000, kind: 'cost' })]
  });
  const [jan, feb] = C.history(d, '2025-03');
  assert.deepEqual([jan.liquid, jan.reserved, jan.property, jan.total], [5000000, 1000000, 0, 6000000]);
  assert.deepEqual([feb.liquid, feb.reserved, feb.property, feb.total], [4780000, 1000000, 200000, 5980000]);
  const ch = C.change(d, '2025-01', '2025-02');
  assert.equal(ch.total, -20000);
  assert.deepEqual(ch.parts, [{ key: 'liquid', amount: -220000 }, { key: 'reserved', amount: 0 }, { key: 'property', amount: 200000 }]);
  assert.equal(ch.costs, 20000);
  assert.equal(ch.other, 0);
});

test('money set aside counts in net worth but not in liquid', () => {
  const d = data({ accounts: [acct('c'), acct('r', 'reserved'), acct('i', 'investments'), acct('f', 'cpf')], months: [month('2025-01', { c: 100, r: 700, i: 20, f: 3 })] });
  const [row] = C.history(d, '2025-01');
  assert.equal(row.liquid, 123);
  assert.equal(row.reserved, 700);
  assert.equal(row.total, 823);
  assert.deepEqual(row.groups, { cash: 100, investments: 20, cpf: 3 });
});

test('property before the keys, at the keys, and when a market estimate takes over', () => {
  const d = data({
    accounts: [acct('c')],
    months: ['2025-02', '2025-03', '2025-05', '2025-06', '2025-07'].map(m => month(m, { c: 0 })),
    properties: [prop('p', { keysOn: '2025-06-15', values: [{ month: '2025-03', value: 900000 }, { month: '2025-07', value: 1200000 }] })],
    payments: [pay('a', { date: '2025-02-10', amount: 200000 })]
  });
  const r = byMonth(C.history(d, '2025-12'));
  assert.equal(r['2025-03'].property, 200000); // estimate exists but the keys are not handed over yet
  assert.equal(r['2025-05'].property, 200000);
  assert.equal(r['2025-06'].property, 900000); // keys month: latest estimate up to then
  assert.equal(r['2025-07'].property, 1200000);
});

test('without any estimate, the property stays at the price paid so far after the keys', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-08', { c: 0 })], properties: [prop('p', { keysOn: '2025-06-15' })], payments: [pay('a', { date: '2025-02-10', amount: 200000 })] });
  assert.equal(C.history(d, '2025-12')[0].property, 200000);
});

/* ---------- loans ---------- */
const loanData = (extra = {}, loan = { ratePct: 0, termMonths: 10 }) => data({
  accounts: [acct('c')],
  months: ['2025-02', '2025-03', '2025-04', '2025-05', '2025-06'].map(m => month(m, { c: 0 })),
  properties: [prop('p', { loan, payFrom: 'c', ...extra })],
  payments: [pay('a', { date: '2025-02-10', amount: 200000 }), pay('b', { date: '2025-03-05', amount: 800000, source: 'loan', accountId: '' })]
});

test('a loan payment leaves net worth unchanged when it is drawn, and repayments then build equity', () => {
  const r = byMonth(C.history(loanData(), '2025-12'));
  assert.equal(r['2025-02'].property, 200000);
  assert.equal(r['2025-03'].property, 200000); // price paid 1,000,000 - loan 800,000
  assert.equal(r['2025-04'].property, 280000); // 0%, 10 months: 80,000 principal a month
  assert.equal(r['2025-05'].property, 360000);
  assert.equal(r['2025-06'].property, 440000);
});

test('a typed loan balance overrides the calculated one and the schedule carries on from it', () => {
  const r = byMonth(C.history(loanData({ loanBalances: [{ month: '2025-05', balance: 600000 }] }), '2025-12'));
  assert.equal(r['2025-04'].property, 280000);
  assert.equal(r['2025-05'].property, 400000); // 1,000,000 - 600,000
  assert.equal(r['2025-06'].property, 475000); // 600,000 / 8 months left = 75,000 -> 525,000 owed
});

test('property(): totals, loan balance and schedule order', () => {
  const d = loanData();
  d.payments.push(pay('u1', { paid: false, due: '2025-09', amount: 5000, kind: 'cost' }), pay('u2', { paid: false, amount: 6000, kind: 'cost' }), pay('u0', { date: '2025-01-05', amount: 7000, kind: 'cost' }));
  const p = C.property(d, 'p', '2025-04');
  assert.equal(p.price, 1000000);
  assert.equal(p.paidCash, 200000);
  assert.equal(p.paidLoan, 800000);
  assert.equal(p.paidCpf, 0);
  assert.equal(p.toPay, 0);
  assert.equal(p.pctPaid, 100);
  assert.equal(p.costs, 7000);
  assert.equal(p.loanBalance, 720000);
  assert.deepEqual(p.schedule.map(x => x.id), ['u0', 'a', 'b', 'u1', 'u2']); // unknown date last
  assert.equal(C.property(d, 'nope', '2025-04'), null);
});

test('a payment marked paid without a date counts nowhere and is listed under issues', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-03', { c: 0 })], properties: [prop()], payments: [pay('x', { amount: 500000 })] });
  assert.equal(C.property(d, 'p', '2025-03').paidCash, 0);
  assert.deepEqual(C.property(d, 'p', '2025-03').issues, [{ type: 'paidWithoutDate', paymentId: 'x' }]);
  assert.equal(C.history(d, '2025-03')[0].property, 0);
});

test('repayment matches the standard annuity formula, and the loan ends at exactly 0', () => {
  const B = 1200000, n = 12, r = 0.05 / 12;
  const P = B * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1); // independent form of the annuity formula
  const d = data({
    accounts: [acct('c')], months: [month('2025-01', { c: 10000000 })],
    properties: [prop('p', { price: B, loan: { ratePct: 5, termMonths: n }, payFrom: 'c' })],
    payments: [pay('a', { date: '2025-01-10', amount: B, source: 'loan', accountId: '' })],
    settings: { rates: { low: 0, mid: 0, high: 0 }, years: 1 }
  });
  const f = C.forecast(d, '2025-01');
  assert.equal(f.start, '2025-01');
  assert.equal(f.mid[0].repayment, Math.round(P));
  assert.equal(f.mid[0].interest, Math.round(B * r));
  assert.ok(Math.abs(f.mid[11].repayment - P) <= 1);
  // Balance after 3 months from a plain loop
  let bal = B; for (let i = 0; i < 3; i++) bal -= P - bal * r;
  assert.equal(C.property(d, 'p', '2025-04').loanBalance, Math.round(bal));
  // Paid off at the end of the term
  assert.equal(C.property(d, 'p', '2026-01').loanBalance, 0);
  assert.equal(f.mid[11].property, B);
  const paidTotal = f.mid.reduce((s, m) => s + m.repayment, 0);
  assert.ok(Math.abs(f.mid[11].byAccount.c - (10000000 - 12 * P)) <= 1);
  assert.ok(Math.abs(paidTotal - 12 * P) <= 12);
});

test('0% interest with staged loan payments: balance / remaining months, recalculated after each payment', () => {
  const d = data({
    properties: [prop('p', { price: 800000, loan: { ratePct: 0, termMonths: 8 } })],
    payments: [pay('a', { date: '2025-01-10', amount: 400000, source: 'loan', accountId: '' }), pay('b', { date: '2025-04-10', amount: 400000, source: 'loan', accountId: '' })]
  });
  const bal = m => C.property(d, 'p', m).loanBalance;
  assert.equal(bal('2025-01'), 400000);
  assert.equal(bal('2025-02'), 350000); // 400,000 / 8
  assert.equal(bal('2025-03'), 300000); // / 7
  assert.equal(bal('2025-04'), 650000); // 300,000 / 6 = 50,000 repaid, then 400,000 drawn
  assert.equal(bal('2025-05'), 520000); // 650,000 / 5 = 130,000
  assert.equal(bal('2025-08'), 130000);
  assert.equal(bal('2025-09'), 0);
  assert.equal(bal('2026-03'), 0);
});

/* ---------- as-of day ---------- */
const asOfData = (monthExtra = {}, payExtra = {}) => data({
  accounts: [acct('c')],
  months: [month('2025-01', { c: 5000000 }), month('2025-02', { c: 4000000 }, monthExtra), month('2025-03', { c: 3800000 })],
  properties: [prop()],
  payments: [pay('a', { date: '2025-02-20', amount: 200000, ...payExtra })]
});

test('asOf: a payment after the as-of day is already in the balances, so it does not create a false peak', () => {
  const r = byMonth(C.history(asOfData({ asOf: '2025-02-10' }), '2025-12'));
  assert.equal(r['2025-02'].property, 0);
  assert.equal(r['2025-02'].total, 4000000);
  assert.equal(r['2025-03'].property, 200000); // the next recorded month picks it up
  assert.equal(r['2025-03'].total, 4000000);
});

test('asOf: a payment exactly on the as-of day counts; no asOf means the whole month counts', () => {
  assert.equal(byMonth(C.history(asOfData({ asOf: '2025-02-20' }), '2025-12'))['2025-02'].property, 200000);
  assert.equal(byMonth(C.history(asOfData({}, { date: '2025-02-28' }), '2025-12'))['2025-02'].property, 200000);
});

test('asOf: an invalid as-of day is dropped', () => {
  for (const bad of ['2025-03-10', '2025-02-30', 'x', 5, null, '2025-02']) {
    const c = C.clean(asOfData({ asOf: bad }));
    assert.equal(c.data.months.find(m => m.id === '2025-02').asOf, '');
  }
  assert.equal(C.clean(asOfData({ asOf: '2025-02-10' })).data.months[1].asOf, '2025-02-10');
});

test('asOf: keys handed over after the as-of day are not yet counted, and costs follow the same rule', () => {
  const d = asOfData({ asOf: '2025-02-10' }, {});
  d.properties[0].keysOn = '2025-02-25';
  d.properties[0].values = [{ month: '2025-02', value: 900000 }];
  d.payments.push(pay('k', { date: '2025-02-21', amount: 20000, kind: 'cost' }));
  const r = byMonth(C.history(d, '2025-12'));
  assert.equal(r['2025-02'].property, 0);
  assert.equal(r['2025-03'].property, 900000);
  assert.equal(C.change(d, '2025-01', '2025-02').costs, 0);
  assert.equal(C.change(d, '2025-02', '2025-03').costs, 20000);
  assert.equal(C.change(d, '2025-01', '2025-03').costs, 20000);
});

test('asOf in the forecast: a paid payment after the last as-of day comes out of its account in the first forecast month', () => {
  const d = asOfData({}, {});
  d.months = [month('2025-02', { c: 4000000 }, { asOf: '2025-02-10' })];
  d.payments.push(pay('early', { date: '2025-02-05', amount: 90000 })); // already inside the balance
  const f = C.forecast(d, '2025-02');
  assert.equal(f.months[0], '2025-03');
  assert.equal(f.mid[0].byAccount.c, 3800000);
  assert.equal(f.mid[0].property, 290000); // 90,000 already counted at the start (before asOf) + 200,000 paid after it
  // without an account it is reported, and nothing is taken out
  d.payments[0].accountId = '';
  const g = C.forecast(d, '2025-02');
  assert.deepEqual(g.issues, [{ type: 'noAccount', paymentId: 'a' }]);
  assert.equal(g.mid[0].byAccount.c, 4000000);
});

/* ---------- earnings ---------- */
test('earnings: mid-year raises, two raises in a year, partial years, a year without a bonus, shares', () => {
  const d = data({
    salary: [
      { id: 's1', from: '2021-04', title: 'Analyst', monthly: 800000, note: '' }, { id: 's2', from: '2021-07', title: 'Analyst', monthly: 900000, note: '' },
      { id: 's3', from: '2022-03', title: 'Senior', monthly: 1000000, note: '' }, { id: 's4', from: '2022-09', title: 'Senior', monthly: 1100000, note: '' }
    ],
    bonuses: [
      { id: 'b1', paidOn: '2021-12', amount: 500000, kind: 'cash', note: '' },
      { id: 'b2', paidOn: '2022-12', amount: 600000, kind: 'cash', note: '' }, { id: 'b3', paidOn: '2022-12', amount: 1300000, kind: 'shares', note: '' }
    ]
  });
  const e = C.earnings(d, '2024-06');
  const y = Object.fromEntries(e.years.map(x => [x.year, x]));
  assert.equal(y[2021].base, 3 * 800000 + 6 * 900000);
  assert.equal(y[2021].partial, true); // first record starts in April
  assert.equal(y[2021].total, 7800000 + 500000);
  assert.equal(y[2022].base, 2 * 900000 + 6 * 1000000 + 4 * 1100000);
  assert.deepEqual([y[2022].bonusCash, y[2022].bonusShares, y[2022].total, y[2022].partial], [600000, 1300000, 12200000 + 1900000, false]);
  assert.equal(y[2022].changePct, null); // 2021 is partial
  assert.equal(y[2023].total, 12 * 1100000); // a year without a bonus
  assert.equal(y[2023].changePct, Math.round((13200000 - 14100000) / 14100000 * 1000) / 10); // -6.4
  assert.equal(y[2023].changePct, -6.4);
  assert.equal(y[2024].base, 6 * 1100000);
  assert.equal(y[2024].partial, true);
  assert.equal(y[2024].changePct, null); // current year
  assert.deepEqual(e.steps.map(s => [s.from, s.to, s.monthly, s.changePct]), [
    ['2021-04', '2021-06', 800000, null], ['2021-07', '2022-02', 900000, 12.5], ['2022-03', '2022-08', 1000000, 11.1], ['2022-09', null, 1100000, 10]
  ]);
});

test('earnings: first record in January is not partial; bonuses after the current month are left out', () => {
  const d = data({ salary: [{ id: 's', from: '2023-01', title: '', monthly: 100000, note: '' }], bonuses: [{ id: 'b', paidOn: '2024-12', amount: 5, kind: 'cash', note: '' }] });
  const e = C.earnings(d, '2024-03');
  assert.deepEqual(e.years.map(y => [y.year, y.partial, y.total]), [[2023, false, 1200000], [2024, true, 300000]]);
  assert.equal(e.years[1].changePct, null);
  assert.deepEqual(C.earnings(data(), '2024-03'), { years: [], steps: [] });
});

/* ---------- gaps and closed accounts ---------- */
test('gaps in the months stay gaps; change() across a gap works', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-01', { c: 100 }), month('2025-04', { c: 160 })] });
  const rows = C.history(d, '2025-12');
  assert.deepEqual(rows.map(r => [r.month, r.recorded, r.total]), [['2025-01', true, 100], ['2025-02', false, null], ['2025-03', false, null], ['2025-04', true, 160]]);
  assert.equal(rows[1].liquid, null);
  assert.equal(rows[1].byAccount, null);
  assert.equal(C.change(d, '2025-01', '2025-04').total, 60);
  assert.equal(C.change(d, '2025-01', '2025-02'), null);
});

test('history stops at the current month', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-01', { c: 1 }), month('2025-06', { c: 2 })] });
  assert.equal(C.history(d, '2025-03').length, 1);
});

test('a closed account counts as 0 from its closing month; reopening brings the stored balance back', () => {
  const mk = closedFrom => data({ accounts: [acct('a'), acct('b', 'cash', { closedFrom })], months: [month('2025-01', { a: 100, b: 50 }), month('2025-04', { a: 120, b: 70 })] });
  let rows = C.history(mk('2025-03'), '2025-12');
  assert.deepEqual([rows[0].liquid, rows[3].liquid, rows[3].byAccount.b], [150, 120, 0]);
  rows = C.history(mk(''), '2025-12');
  assert.deepEqual([rows[0].liquid, rows[3].liquid, rows[3].byAccount.b], [150, 190, 70]);
});

test('a balance for an account that does not exist is kept, left out of the totals and reported', () => {
  const d = data({ accounts: [acct('a')], months: [month('2025-01', { a: 10, ghost: 99 })] });
  const [row] = C.history(d, '2025-01');
  assert.equal(row.total, 10);
  assert.deepEqual(row.issues, [{ type: 'missingAccount', accountId: 'ghost' }]);
});

/* ---------- forecast ---------- */
const fcBase = (o = {}) => data({
  accounts: [acct('c'), acct('i', 'investments', { grows: true }), acct('r', 'reserved')],
  months: [month('2025-01', { c: 1000000, i: 1000000, r: 500000 })],
  ...o
});
const withRates = (d, low, mid, high, years = 1) => ({ ...d, settings: { rates: { low, mid, high }, years } });
const plan = (id, extra) => ({ id, label: id, accountId: 'c', dir: 'out', amount: 10000, every: 'month', start: '2025-02', end: '', ...extra });

test('forecast at 0% growth equals simple sums', () => {
  const d = fcBase({ plan: [plan('in', { dir: 'in', amount: 100000 }), plan('out', { amount: 30000 })] });
  const f = C.forecast(d, '2025-01');
  assert.equal(f.months.length, 12);
  assert.equal(f.months[0], '2025-02');
  assert.equal(f.months[11], '2026-01');
  for (const c of ['low', 'mid', 'high']) {
    assert.equal(f[c][11].byAccount.c, 1000000 + 12 * 70000);
    assert.equal(f[c][11].byAccount.i, 1000000);
    assert.equal(f[c][11].total, 1840000 + 1000000 + 500000);
    assert.equal(f[c][0].liquid, 1070000 + 1000000);
  }
});

test('growth compounds to exactly the yearly rate after 12 months, and ordered rates give low <= mid <= high', () => {
  const f = C.forecast(withRates(fcBase(), 0, 10, 20), '2025-01');
  assert.equal(f.low[11].byAccount.i, 1000000);
  assert.equal(f.mid[11].byAccount.i, 1100000);
  assert.equal(f.high[11].byAccount.i, 1200000);
  assert.equal(f.mid[5].byAccount.i, Math.round(1000000 * Math.sqrt(1.1))); // half a year
  for (let k = 0; k < 12; k++) assert.ok(f.low[k].total <= f.mid[k].total && f.mid[k].total <= f.high[k].total);
  assert.equal(f.mid[11].byAccount.c, 1000000); // cash does not grow
});

test('a negative growth rate shrinks the account', () => {
  const f = C.forecast(withRates(fcBase(), -10, -10, -10), '2025-01');
  assert.equal(f.mid[11].byAccount.i, 900000);
});

test('forecast rows add up: liquid + reserved + property = total', () => {
  const f = C.forecast(withRates(fcBase({ plan: [plan('x', { amount: 3333 })] }), 1, 3.3, 7.7, 3), '2025-01');
  for (const c of ['low', 'mid', 'high']) for (const m of f[c]) {
    assert.equal(m.total, m.liquid + m.reserved + m.property);
    assert.equal(m.liquid, m.byAccount.c + m.byAccount.i);
  }
});

test('yearly items fall in the month of their start, every year', () => {
  const f = C.forecast(withRates(fcBase({ plan: [plan('y', { every: 'year', amount: 120000, start: '2025-03' })] }), 0, 0, 0, 2), '2025-01');
  const c = f.mid.map(m => m.byAccount.c);
  assert.equal(c[0], 1000000); // 2025-02
  assert.equal(c[1], 880000); // 2025-03
  assert.equal(c[12], 880000); // 2026-02
  assert.equal(c[13], 760000); // 2026-03
  assert.equal(c[23], 760000);
});

test('start and end months are inclusive', () => {
  const f = C.forecast(fcBase({ plan: [plan('m', { start: '2025-03', end: '2025-05' })] }), '2025-01');
  const c = f.mid.map(m => m.byAccount.c);
  assert.deepEqual([c[0], c[1], c[2], c[3], c[4], c[11]], [1000000, 990000, 980000, 970000, 970000, 970000]);
});

test('an unpaid payment without a due month is reported, not guessed', () => {
  const d = fcBase({ properties: [prop()], payments: [pay('u', { paid: false, amount: 50000 })] });
  const f = C.forecast(d, '2025-01');
  assert.deepEqual(f.issues, [{ type: 'noDueMonth', paymentId: 'u' }]);
  assert.equal(f.mid[11].byAccount.c, 1000000);
});

test('unpaid payments fall in their due month: cash comes out of the account, a loan payment raises the loan', () => {
  const d = fcBase({
    properties: [prop('p', { price: 1000000 })],
    payments: [pay('u1', { paid: false, due: '2025-04', amount: 200000 }), pay('u2', { paid: false, due: '2025-06', amount: 800000, source: 'loan', accountId: '' })]
  });
  const f = C.forecast(d, '2025-01');
  const at = m => f.mid[f.months.indexOf(m)];
  assert.equal(at('2025-03').byAccount.c, 1000000);
  assert.equal(at('2025-04').byAccount.c, 800000);
  assert.equal(at('2025-04').property, 200000);
  assert.equal(at('2025-04').total, 800000 + 1000000 + 500000 + 200000); // moved, not lost
  assert.equal(at('2025-06').property, 200000); // 1,000,000 paid in less 800,000 borrowed
  assert.deepEqual(f.issues, []);
});

test('a payment without an account is reported and left out', () => {
  const d = fcBase({ properties: [prop()], payments: [pay('u', { paid: false, due: '2025-04', accountId: '' })] });
  const f = C.forecast(d, '2025-01');
  assert.deepEqual(f.issues, [{ type: 'noAccount', paymentId: 'u' }]);
});

test('shortfall: the first month an account goes below zero, and by how much', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-01', { c: 100000 })], plan: [plan('o', { amount: 60000 })] });
  const f = C.forecast(d, '2025-01');
  assert.equal(f.mid[0].byAccount.c, 40000);
  assert.equal(f.mid[1].byAccount.c, -20000); // not clamped
  assert.equal(f.shortfalls.length, 3); // one per case, not one per month
  assert.deepEqual(f.shortfalls.find(s => s.case === 'mid'), { case: 'mid', accountId: 'c', month: '2025-03', amount: 20000 });
});

test('a plan item on a closed account is skipped and reported', () => {
  const d = data({ accounts: [acct('c'), acct('x', 'cash', { closedFrom: '2025-01' })], months: [month('2025-01', { c: 10, x: 500 })], plan: [plan('p1', { accountId: 'x', dir: 'in' })] });
  const f = C.forecast(d, '2025-01');
  assert.equal(f.mid[11].byAccount.x, 0);
  assert.deepEqual(f.issues, [{ type: 'planOnClosedAccount', planId: 'p1' }]);
});

test('forecast with no recorded month says so', () => {
  const f = C.forecast(data(), '2025-01');
  assert.equal(f.start, null);
  assert.deepEqual(f.mid, []);
  assert.deepEqual(f.issues, [{ type: 'noData' }]);
});

/* ---------- change() on random data ---------- */
test('change(): the parts always add up to the total, on random data', () => {
  const rnd = rng(7);
  const int = n => Math.floor(rnd() * n);
  for (let round = 0; round < 60; round++) {
    const accounts = ['a', 'b', 'c', 'd'].map((id, k) => acct(id, ['cash', 'investments', 'cpf', 'reserved'][k], { closedFrom: rnd() < 0.2 ? '2025-0' + (1 + int(9)) : '' }));
    const months = [];
    for (let m = 1; m <= 12; m++) if (rnd() < 0.7) months.push(month('2025-' + String(m).padStart(2, '0'), Object.fromEntries(accounts.filter(() => rnd() < 0.8).map(a => [a.id, int(2000000) - 500000])), rnd() < 0.3 ? { asOf: '2025-' + String(m).padStart(2, '0') + '-1' + int(9) } : {}));
    const payments = [];
    for (let k = 0; k < 8; k++) payments.push(pay('p' + k, { date: rnd() < 0.9 ? '2025-' + String(1 + int(12)).padStart(2, '0') + '-' + String(10 + int(18)) : '', amount: int(300000), source: ['cash', 'cpf', 'loan'][int(3)], kind: rnd() < 0.7 ? 'price' : 'cost', paid: rnd() < 0.8 }));
    const d = data({ accounts, months, properties: [prop('p', { keysOn: rnd() < 0.5 ? '2025-07-01' : '', values: [{ month: '2025-06', value: int(2000000) }], loan: rnd() < 0.5 ? { ratePct: int(6), termMonths: 1 + int(30) } : null })], payments });
    const rec = C.history(d, '2026-01').filter(r => r.recorded);
    for (const a of rec) for (const b of rec) {
      const ch = C.change(d, a.month, b.month);
      assert.equal(ch.parts.reduce((s, p) => s + p.amount, 0), ch.total);
      assert.equal(ch.total, b.total - a.total);
      assert.equal(ch.other, ch.total + ch.costs);
    }
  }
});

/* ---------- shape ---------- */
test('shape(): index numbers with the first value at 100, nulls kept', () => {
  assert.deepEqual(C.shape([200, 300, null, 100]), [100, 150, null, 50]);
  assert.deepEqual(C.shape([null, 400, 500]), [null, 100, 125]);
  assert.deepEqual(C.shape([]), []);
  assert.deepEqual(C.shape('x'), []);
});

test('shape(): contains no original amount', () => {
  const input = [7654321, 9876543, null, 8123457];
  const out = JSON.stringify(C.shape(input));
  for (const v of input) if (v !== null) assert.ok(!out.includes(String(v)));
  assert.deepEqual(C.shape(input), input.map(v => v === null ? null : Math.round(v / 7654321 * 1000) / 10));
});

test('shape(): a zero first value uses the first non-zero value as the base; a negative base keeps the direction', () => {
  assert.deepEqual(C.shape([0, 100, 200]), [0, 100, 200]);
  assert.deepEqual(C.shape([0, 0]), [null, null]);
  assert.deepEqual(C.shape([null, null]), [null, null]);
  assert.deepEqual(C.shape([-100, -50, -150]), [100, 150, 50]); // less debt shows as a rise
  assert.deepEqual(C.shape([100, NaN, Infinity, 'x']), [100, null, null, null]);
});

/* ---------- clean ---------- */
test('clean(): checks ids, dates, kinds and lengths, drops unknown fields, last duplicate wins', () => {
  const raw = {
    accounts: [
      { id: 'ok', name: 'x'.repeat(500), group: 'cash', grows: 'yes', extra: 1 }, { id: 'bad id!', group: 'cash' }, { id: 'g', group: 'nope' },
      { id: 'dup', group: 'cash', name: 'first' }, { id: 'dup', group: 'cpf', name: 'second' }
    ],
    months: [{ id: '2025-13', balances: {} }, { id: '2025-01', balances: { a: 1.5, b: 2, 'bad key': 3, c: 1e14, d: '5' }, note: 'n'.repeat(5000) }],
    payments: [
      pay('p31', { date: '2025-02-31' }), pay('pok', { date: '2024-02-29' }), pay('p29', { date: '2025-02-29' }), pay('pamt', { amount: 1.5 }), pay('psrc', { source: 'gift' })
    ],
    properties: [prop('p', { loan: { ratePct: 5, termMonths: 0 } }), prop('p2', { price: 5, loan: null }), { id: 'p3', price: 'x', bookedOn: '2025-01-01' }],
    salary: [{ id: 's', from: '2025-1', monthly: 1 }], bonuses: [{ id: 'b', paidOn: '2025-01', amount: 5, kind: 'stock' }],
    plan: [plan('ok'), plan('bad', { every: 'week' })],
    settings: { rates: { low: -150, mid: 3, high: 'x' }, years: 99, token: 'secret' }
  };
  const { data: d, skipped } = C.clean(raw);
  assert.deepEqual(d.accounts.map(a => a.id), ['ok', 'dup']);
  assert.equal(d.accounts[0].name.length, 120);
  assert.equal(d.accounts[0].grows, false);
  assert.equal(Object.hasOwn(d.accounts[0], 'extra'), false);
  assert.deepEqual([d.accounts[1].group, d.accounts[1].name], ['cpf', 'second']);
  assert.deepEqual(d.months.map(m => m.id), ['2025-01']);
  assert.deepEqual(d.months[0].balances, { b: 2 });
  assert.equal(d.months[0].note.length, 2000);
  assert.deepEqual(d.payments.map(p => p.id), ['pok']);
  assert.deepEqual(d.properties.map(p => p.id), ['p2']);
  assert.deepEqual([d.salary.length, d.bonuses.length], [0, 0]);
  assert.deepEqual(d.plan.map(p => p.id), ['ok']);
  assert.deepEqual(d.settings, { rates: { low: 0, mid: 3, high: 8 }, years: 10 });
  assert.ok(skipped.length >= 10);
  assert.ok(skipped.every(s => typeof s.coll === 'string' && typeof s.why === 'string'));
});

test('clean(): prototype keys are plain data and nothing is polluted', () => {
  const raw = JSON.parse('{"__proto__":{"polluted":1},"accounts":[{"id":"__proto__","group":"cash"},{"id":"constructor","group":"cash"}],"months":[{"id":"2025-01","balances":{"__proto__":5,"constructor":7}}]}');
  const { data: d } = C.clean(raw);
  assert.deepEqual(d.accounts.map(a => a.id), ['__proto__', 'constructor']);
  assert.equal(Object.getPrototypeOf(d.months[0].balances), Object.prototype);
  assert.equal(Object.hasOwn(d.months[0].balances, '__proto__'), true);
  assert.equal(d.months[0].balances['__proto__'], 5);
  assert.equal({}.polluted, undefined);
  const [row] = C.history(raw, '2025-01');
  assert.equal(row.liquid, 12);
  assert.equal(Object.getPrototypeOf(row.byAccount), Object.prototype);
});

test('clean(): inherited properties are ignored', () => {
  const rec = Object.create({ id: 'inherited', group: 'cash' });
  assert.deepEqual(C.clean({ accounts: [rec] }).data.accounts, []);
  assert.deepEqual(C.clean(Object.create({ accounts: [{ id: 'a', group: 'cash' }] })).data.accounts, []);
});

test('no function changes its input', () => {
  const d = deepFreeze(JSON.parse(JSON.stringify(fcBase({
    properties: [prop('p', { loan: { ratePct: 3, termMonths: 24 }, payFrom: 'c', values: [{ month: '2025-01', value: 5 }] })],
    payments: [pay('a', { date: '2025-01-05', amount: 1000, source: 'loan', accountId: '' }), pay('u', { paid: false, due: '2025-05' })],
    plan: [plan('x')], salary: [{ id: 's', from: '2024-01', title: 't', monthly: 5, note: '' }], bonuses: []
  }))));
  C.clean(d); C.history(d, '2025-06'); C.change(d, '2025-01', '2025-01'); C.earnings(d, '2025-06'); C.property(d, 'p', '2025-06'); C.forecast(d, '2025-06'); C.shape([1, 2]);
});

function junk(rnd, depth = 0) {
  const keys = ['id', 'accounts', 'months', 'balances', '__proto__', 'constructor', 'group', 'amount', 'date', 'from', 'values', 'loan', 'settings', 'rates', 'paid', 'a'];
  const k = Math.floor(rnd() * (depth > 3 ? 8 : 12));
  switch (k) {
    case 0: return null;
    case 1: return undefined;
    case 2: return Math.floor(rnd() * 1e6) - 5e5;
    case 3: return [NaN, Infinity, -Infinity, 1e300, 0.1, -0][Math.floor(rnd() * 6)];
    case 4: return ['', 'cash', '2025-01', '2025-02-31', '__proto__', 'x'.repeat(3000), '2025-01-15', 'in', 'month'][Math.floor(rnd() * 9)];
    case 5: return rnd() < 0.5;
    case 6: return Symbol.iterator.description;
    case 7: return new Date(0).toISOString();
    case 8: case 9: return Array.from({ length: Math.floor(rnd() * 5) }, () => junk(rnd, depth + 1));
    default: {
      const o = {};
      for (let i = 0, n = Math.floor(rnd() * 6); i < n; i++) Object.defineProperty(o, keys[Math.floor(rnd() * keys.length)], { value: junk(rnd, depth + 1), enumerable: true, configurable: true, writable: true });
      return o;
    }
  }
}

test('clean(): random junk never throws, and cleaning twice gives the same result', () => {
  const rnd = rng(42);
  const roots = [null, undefined, 5, 'x', [], [1, 2], true, Symbol('s'), () => 1, new Map(), Object.create(null)];
  for (const r of roots) { assert.doesNotThrow(() => C.clean(r)); assert.deepEqual(C.clean(r).data, C.clean(undefined).data); }
  for (let i = 0; i < 1500; i++) {
    let raw = junk(rnd);
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && rnd() < 0.7) {
      // make some of it plausible so more records get through
      raw = { accounts: [{ id: 'a', group: 'cash', closedFrom: junk(rnd) }, junk(rnd)], months: [{ id: '2025-01', balances: junk(rnd), asOf: junk(rnd) }, junk(rnd)], properties: [junk(rnd)], payments: [junk(rnd)], plan: [junk(rnd)], settings: junk(rnd), ...raw };
    }
    const once = C.clean(raw);
    assert.deepEqual(C.clean(once.data).data, once.data);
    assert.deepEqual(C.clean(once.data).skipped, []);
    assert.doesNotThrow(() => { C.history(raw, '2025-06'); C.change(raw, '2025-01', '2025-02'); C.earnings(raw, '2025-06'); C.property(raw, 'a', '2025-06'); C.forecast(raw, '2025-06'); C.shape(raw); });
  }
});

test('clean(): a record that throws when read is skipped, not fatal', () => {
  const nasty = { accounts: [{ get id() { throw new Error('boom'); }, group: 'cash' }, { id: 'fine', group: 'cash' }] };
  const r = C.clean(nasty);
  assert.deepEqual(r.data.accounts.map(a => a.id), ['fine']);
  assert.equal(r.skipped[0].why, 'unreadable');
  assert.doesNotThrow(() => C.clean(new Proxy({}, { get() { throw new Error('boom'); }, getOwnPropertyDescriptor() { throw new Error('boom'); }, has() { throw new Error('boom'); } })));
});

/* ---------- speed ---------- */
test('40 years of months, 30 accounts and a 30-year forecast run well under 100 ms', () => {
  const accounts = Array.from({ length: 30 }, (_, k) => acct('acc' + k, ['cash', 'investments', 'cpf', 'reserved'][k % 4], { grows: k % 4 === 1, order: k }));
  const months = [];
  for (let k = 0; k < 480; k++) {
    const y = 1986 + Math.floor(k / 12), m = (k % 12) + 1;
    months.push(month(y + '-' + String(m).padStart(2, '0'), Object.fromEntries(accounts.map((a, j) => [a.id, 100000 + k * 100 + j]))));
  }
  const properties = [prop('p', { loan: { ratePct: 3.5, termMonths: 300 }, payFrom: 'acc0', keysOn: '2005-06-01', values: [{ month: '2010-01', value: 1500000 }] }), prop('q', { loan: { ratePct: 0, termMonths: 120 }, payFrom: 'acc0' })];
  const payments = [];
  for (let k = 0; k < 60; k++) payments.push(pay('pay' + k, { propertyId: k % 2 ? 'p' : 'q', date: (1990 + k) + '-03-01', amount: 10000, source: k % 3 ? 'loan' : 'cash', accountId: 'acc0', paid: k < 40, due: '2030-01' }));
  const planItems = Array.from({ length: 20 }, (_, k) => plan('pl' + k, { accountId: 'acc' + k, dir: k % 2 ? 'in' : 'out', amount: 1000, start: '2020-01', every: k % 5 ? 'month' : 'year' }));
  const d = data({ accounts, months, properties, payments, plan: planItems, settings: { rates: { low: 1, mid: 4, high: 7 }, years: 30 } });
  C.history(d, '2026-01'); C.forecast(d, '2026-01'); // warm up
  let t = performance.now();
  const rows = C.history(d, '2026-01');
  const tHistory = performance.now() - t;
  t = performance.now();
  const f = C.forecast(d, '2026-01');
  const tForecast = performance.now() - t;
  t = performance.now();
  C.clean(d);
  const tClean = performance.now() - t;
  console.log(`# clean ${tClean.toFixed(1)} ms, history ${tHistory.toFixed(1)} ms, forecast ${tForecast.toFixed(1)} ms`);
  assert.equal(rows.length, 480);
  assert.equal(f.mid.length, 360);
  assert.ok(tHistory < 100 && tForecast < 100 && tClean < 100);
});

test('after the keys the market estimate is held, so the forecast starts where history ends', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-06', { c: 500000 })],
    properties: [prop('p', { keysOn: '2025-05-10', values: [{ month: '2025-06', value: 1300000 }] })],
    payments: [pay('a', { amount: 900000, date: '2025-02-01' }), pay('b', { amount: 100000, paid: false, due: '2025-08' })] });
  const h = C.history(d, '2025-06')[0], f = C.forecast(d, '2025-06');
  assert.equal(h.property, 1300000); assert.equal(f.mid[0].property, 1300000); assert.equal(f.mid[0].total, h.total);
  assert.equal(f.mid[1].property, 1300000); assert.equal(f.mid[1].liquid, 400000); // the last payment does not raise the estimate
});

test('a payment due this month is not overdue, one from an earlier month is', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-06', { c: 500000 })], properties: [prop()],
    payments: [pay('now', { paid: false, due: '2025-06' }), pay('late', { paid: false, due: '2025-05' })] });
  const f = C.forecast(d, '2025-06');
  assert.deepEqual(f.issues, [{ type: 'overdue', paymentId: 'late' }]); assert.equal(f.mid[0].liquid, 498000);
});

test('a year counts as complete in December, and then compares with the year before', () => {
  const d = data({ salary: [{ id: 's', from: '2024-01', monthly: 1000, title: '', note: '' }], bonuses: [{ id: 'b', paidOn: '2025-03', amount: 6000, kind: 'cash', note: '' }] });
  const last = now => C.earnings(d, now).years.at(-1);
  assert.deepEqual([last('2025-11').partial, last('2025-11').changePct], [true, null]);
  assert.deepEqual([last('2025-12').partial, last('2025-12').changePct], [false, 50]);
});

test('a loan whose first payment lies in the forecast is repaid from the month after, in full', () => {
  const d = data({ accounts: [acct('c')], months: [month('2025-01', { c: 100000000 })], properties: [prop('p', { price: 100000000, loan: { ratePct: 1, termMonths: 360 }, payFrom: 'c' })],
    payments: [pay('l', { source: 'loan', accountId: '', amount: 60000000, paid: false, due: '2025-03' })], settings: { rates: { low: 0, mid: 0, high: 0 }, years: 30 } });
  const f = C.forecast(d, '2025-01').mid, r = 1 / 1200, pm = Math.round(60000000 * r / (1 - Math.pow(1 + r, -360)));
  assert.deepEqual(f.slice(0, 3).map(m => m.repayment), [0, 0, pm]);
  assert.ok(f.slice(2).every(m => m.repayment === pm));
  const paid = 100000000 - f.at(-1).liquid; assert.ok(Math.abs(paid - f.length * pm + 2 * pm) <= f.length / 2, 'every repayment left the account');
  // one month before the last two repayments the loan is nearly gone: the property is then almost fully owned
  assert.ok(f.at(-1).property > 60000000 - 3 * pm);
});

test('earnings: base pay and bonus have their own yearly change', () => {
  const y = C.earnings(data({ salary: [{ id: 's1', from: '2022-01', title: '', monthly: 100000, note: '' }, { id: 's2', from: '2024-01', title: '', monthly: 150000, note: '' }],
    bonuses: [{ id: 'b1', paidOn: '2023-03', amount: 200000, kind: 'cash', note: '' }, { id: 'b2', paidOn: '2024-03', amount: 300000, kind: 'cash', note: '' }] }), '2025-12').years;
  assert.deepEqual(y.map(x => [x.year, x.changePct, x.baseChangePct, x.bonusChangePct]), [
    [2022, null, null, null],
    [2023, 16.7, 0, null],            // a first bonus has nothing to be compared with
    [2024, 50, 50, 50],
    [2025, -14.3, 0, -100]]);
});
