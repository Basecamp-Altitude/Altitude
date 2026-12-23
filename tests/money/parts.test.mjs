// A property typed month by month for decades is kept in parts (money-calc.js splitProperty / joinProperties). Made-up figures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const C = createRequire(import.meta.url)('../../money-calc.js');

const months = n => Array.from({ length: n }, (_, i) => (2026 + Math.floor(i / 12)) + '-' + String(i % 12 + 1).padStart(2, '0'));
const prop = n => ({ name: 'Home', price: 100000000, bookedOn: '2026-04-24', keysOn: '', keysExpected: '2028-06', loan: { ratePct: 2.6, termMonths: 300 }, payFrom: '',
  values: months(n).map((m, i) => ({ month: m, value: 110000000 + i })), loanBalances: months(n).map((m, i) => ({ month: m, balance: 80000000 - i * 1000 })), interest: months(n).map((m, i) => ({ month: m, amount: 150000 + i })) });
const asList = (id, s) => [Object.assign({ id }, s.main)].concat(s.parts.map(p => Object.assign({ id: p.id }, p.data)));

test('a small property stays in one record', () => {
  const s = C.splitProperty('h1', prop(24));
  assert.equal(s.parts.length, 0);
  assert.equal(s.main.interest.length, 24);
});

test('30 years month by month: oldest years move out, each part small, and it joins back the same', () => {
  const p = prop(360), s = C.splitProperty('h1', p);
  assert.ok(s.parts.length > 10);
  assert.ok(JSON.stringify(s.main).length <= 9000);
  s.parts.forEach(x => { assert.match(x.id, /^h1--y\d{4}$/); assert.ok(JSON.stringify(x.data).length < 2500); });
  assert.equal(s.parts[0].id, 'h1--y2026');                                     // the oldest go first
  const j = C.joinProperties(asList('h1', s));
  assert.equal(j.length, 1);
  ['values', 'loanBalances', 'interest'].forEach(k => assert.deepEqual(j[0][k], p[k]));
  const c = C.clean({ accounts: [], months: [], properties: j, payments: [], salary: [], bonuses: [] });
  assert.equal(c.skipped.length, 0);
  assert.equal(c.data.properties[0].interest.length, 360);
});

test('the main record wins a month both hold, parts of a missing property are dropped, other records pass through', () => {
  const j = C.joinProperties([
    { id: 'h1', name: 'Home', interest: [{ month: '2030-01', amount: 2 }] },
    { id: 'h1--y2030', partOf: 'h1', year: '2030', interest: [{ month: '2030-01', amount: 1 }, { month: '2030-02', amount: 3 }] },
    { id: 'h9--y2030', partOf: 'h9', year: '2030', interest: [{ month: '2030-01', amount: 9 }] },
    { id: 'h2', name: 'Other' }]);
  assert.deepEqual(j.map(x => x.id), ['h1', 'h2']);
  assert.deepEqual(j[0].interest, [{ month: '2030-01', amount: 2 }, { month: '2030-02', amount: 3 }]);
  assert.equal(C.partOf('h1--y2030'), 'h1'); assert.equal(C.partOf('h1'), null);
});

test('a record whose own fields are too large still says so', () => {
  assert.throws(() => C.splitProperty('h1', Object.assign(prop(0), { name: 'n'.repeat(20000) })), e => e.code === 'too_large');
});
