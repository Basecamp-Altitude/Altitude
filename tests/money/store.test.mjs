// Encrypted money storage on top of the real store, against the fake GitHub. All figures are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeGitHub, device, memStorage, memBlobs, TOKEN } from '../store/helpers.mjs';

const AltitudeMoney = createRequire(import.meta.url)('../../money-store.js');
const PASS = 'correct horse battery', PASS2 = 'another long phrase';
const code = c => e => e && e.code === c;
const memKeys = () => { const m = new Map(); return { map: m, get: async k => m.get(k), put: async (k, v) => { m.set(k, v); }, clear: async () => { m.clear(); } }; };
let clock = 1_700_000_000_000;

async function dev(gh, { sync = true, ...x } = {}) {
  const d = { storage: x.storage || memStorage(), blobs: x.blobs || memBlobs(), keys: x.keys || memKeys() };
  const s = await device(gh, { storage: d.storage, blobs: d.blobs });
  d.store = s.store;
  if (sync) await d.store.sync.configure({ token: TOKEN });
  d.money = await AltitudeMoney.open(d.store, { keys: d.keys, iterations: x.iterations || 1000, now: () => ++clock });
  d.sync = async () => { const st = await d.store.sync.syncNow(); await new Promise(r => setTimeout(r, 5)); await new Promise(r => setTimeout(r, 5)); return st; };
  d.close = () => { d.money.close(); d.store.close(); };
  return d;
}
const month = n => ({ balances: { acc1: n }, note: 'Zebra note' });
const wait = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 5)); } assert.fail('never happened: ' + what); };

test('set up, write, sync, open on a second device', async () => {
  const gh = fakeGitHub(), a = await dev(gh);
  assert.equal(a.money.status().state, 'none');
  await assert.rejects(a.money.set('months/2030-01', month(1)), code('locked'));
  await assert.rejects(a.money.create('short'), code('weak'));
  await a.money.create(PASS);
  assert.equal(a.money.status().state, 'open');
  await a.money.set('months/2030-01', month(123456)); await a.sync();
  const b = await dev(gh); await b.sync(); await wait(() => b.money.status().state === 'locked', 'locked');
  assert.deepEqual(b.money.list('months'), []);
  await assert.rejects(b.money.create(PASS2), code('exists'));
  await assert.rejects(b.money.unlock('wrong passphrase'), code('wrong'));
  await b.money.unlock(PASS);
  assert.deepEqual(b.money.list('months'), [{ ...month(123456), id: '2030-01' }]);
  a.close(); b.close();
});

test('nothing readable leaves the app or sits on the device', async () => {
  const gh = fakeGitHub(), a = await dev(gh);
  await a.money.create(PASS);
  await a.money.set('accounts/acc1', { name: 'Walrus Bank', group: 'cash' }); await a.money.set('months/2030-01', month(987654321)); await a.sync();
  const everything = [gh.text('data.json'), gh.log.map(l => l.url + (l.body ? Buffer.from(JSON.parse(l.body).content || '', 'base64') : '')).join(), a.storage.dump(), JSON.stringify(a.store.exportAll())].join('\n');
  for (const word of ['987654321', 'Walrus', 'Zebra', '2030-01', 'acc1', 'balances', 'accounts', PASS, 'battery']) assert.ok(!everything.includes(word), word);
  for (const k of a.keys.map.values()) for (const ck of [k.enc, k.mac]) { assert.equal(ck.extractable, false); await assert.rejects(crypto.subtle.exportKey('raw', ck)); }
  const docs = gh.json('data.json').docs, recs = Object.keys(docs).filter(p => /^money\/r/.test(p));
  assert.equal(recs.length, 2); assert.equal(docs[recs[0]].d.c.length, docs[recs[1]].d.c.length, 'padding hides small size differences');
  a.close();
});

test('the key stays on the device across restarts; lock() forgets it', async () => {
  const gh = fakeGitHub(), a = await dev(gh);
  await a.money.create(PASS); await a.money.set('months/2030-01', month(5)); a.close();
  const b = await dev(gh, { storage: a.storage, blobs: a.blobs, keys: a.keys });
  assert.equal(b.money.status().state, 'open'); assert.equal(b.money.list('months')[0].balances.acc1, 5);
  await b.money.lock();
  assert.equal(b.money.status().state, 'locked'); assert.equal(b.money.list('months').length, 0); assert.equal(a.keys.map.size, 0);
  await b.money.unlock(PASS); assert.equal(b.money.list('months').length, 1); b.close();
});

test('two devices: different months merge, the same month takes the later one', async () => {
  const gh = fakeGitHub(), a = await dev(gh); await a.money.create(PASS); await a.sync();
  const b = await dev(gh); await b.sync(); await b.money.unlock(PASS);
  await a.money.set('months/2030-01', month(1)); await b.money.set('months/2030-02', month(2));
  await a.sync(); await b.sync(); await a.sync();
  await a.money.set('months/2030-03', month(10)); await new Promise(r => setTimeout(r, 5)); await b.money.set('months/2030-03', month(20));
  await a.sync(); await b.sync(); await a.sync();
  for (const d of [a, b]) await wait(() => d.money.list('months').length === 3 && d.money.list('months').find(m => m.id === '2030-03').balances.acc1 === 20, 'merged');
  await a.money.delete('months/2030-01'); await a.sync(); await b.sync();
  await wait(() => b.money.list('months').length === 2, 'deleted');
  a.close(); b.close();
});

test('saving the same thing again writes nothing', async () => {
  const gh = fakeGitHub(), a = await dev(gh); await a.money.create(PASS); await a.money.set('months/2030-01', month(1)); await a.sync();
  const n = gh.putCount; await a.money.set('months/2030-01', month(1)); await a.sync(); assert.equal(gh.putCount, n); a.close();
});

test('offline or with a failing sync, no second key can be made', async () => {
  const gh = fakeGitHub(), a = await dev(gh); gh.offline = true;
  await assert.rejects(a.money.create(PASS), code('sync_first')); gh.offline = false;
  await a.money.create(PASS); a.close();
});

test('two devices set up apart before syncing: both passphrases open their part, then all moves to one key', async () => {
  for (const second of [PASS, PASS2]) {
    const gh = fakeGitHub(), a = await dev(gh, { sync: false }), b = await dev(gh, { sync: false });
    await a.money.create(PASS); await a.money.set('months/2030-01', month(1)); await a.money.set('months/2030-03', month(3));
    await b.money.create(second); await b.money.set('months/2030-02', month(2)); await b.money.set('months/2030-03', month(3));
    for (const d of [a, b]) await d.store.sync.configure({ token: TOKEN });
    await a.sync(); await b.sync(); await a.sync();
    await wait(() => b.money.status().state === 'locked', 'b sees the older key');
    assert.equal(a.money.status().foreign, 2);
    await b.money.unlock(PASS);
    if (second === PASS2) { assert.equal(b.money.status().foreign, 0); }
    await wait(() => b.money.list('months').length === 3, 'all months on b'); assert.equal(b.money.copies().length, 0);
    await b.sync(); await a.sync();
    await wait(() => a.money.list('months').length === 3 && a.money.status().foreign === 0, 'all months on a');
    a.close(); b.close();
  }
});

test('versions that clash on a first sync are kept, equal ones are tidied away', async () => {
  const gh = fakeGitHub(), a = await dev(gh); await a.money.create(PASS);
  await a.money.set('months/2030-01', month(1)); await a.money.set('months/2030-02', month(2)); await a.sync();
  const b = await dev(gh, { sync: false }); await b.store.importAll(a.store.exportAll(), { mode: 'merge' }); await b.money.unlock(PASS);
  await b.money.set('months/2030-01', month(100)); await b.money.delete('months/2030-02'); await b.money.set('months/2030-02', month(2));
  await b.store.sync.configure({ token: TOKEN }); await b.sync();
  await wait(() => b.money.copies().length === 1, 'one clash');
  const c = b.money.copies()[0]; assert.equal(c.path, 'months/2030-01');
  const both = [c.data.balances.acc1, b.money.list('months').find(m => m.id === '2030-01').balances.acc1].sort((x, y) => x - y); assert.deepEqual(both, [1, 100]);
  await b.money.useCopy(c.id); assert.equal(b.money.copies().length, 0);
  assert.equal(b.money.list('months').find(m => m.id === '2030-01').balances.acc1, c.data.balances.acc1);
  a.close(); b.close();
});

test('tampering: changed, swapped, cut or junk records are refused, the rest still opens', async () => {
  const gh = fakeGitHub(), a = await dev(gh, { sync: false }); await a.money.create(PASS);
  for (const i of [1, 2, 3]) await a.money.set('months/2030-0' + i, month(i));
  const recs = a.store.exportAll().other.money.filter(d => d.id[0] === 'r'), put = (id, d) => { const { id: _, ...x } = d; return a.store.doc('money/' + id).set(x); };
  const flip = c => { const b = Buffer.from(c, 'base64'); b[40] ^= 1; return b.toString('base64'); };
  await put(recs[0].id, { ...recs[0], c: flip(recs[0].c) });
  await put(recs[1].id, recs[2]);                                 // a valid record under somebody else's id
  await put('r' + '0'.repeat(32), { v: 1, k: recs[0].k, c: '<script>' });
  await wait(() => a.money.status().unreadable === 3, 'three refused');
  assert.equal(a.money.list('months').length, 1);
  a.close();
});

test('changing the passphrase: the new one opens, the old one does not, the data is untouched', async () => {
  const gh = fakeGitHub(), a = await dev(gh); await a.money.create(PASS); await a.money.set('months/2030-01', month(7));
  await assert.rejects(a.money.changePassphrase('not this one at all', PASS2), code('wrong'));
  await assert.rejects(a.money.changePassphrase(PASS, 'short'), code('weak'));
  await a.money.changePassphrase(PASS, PASS2); assert.equal(a.money.status().state, 'open'); await a.sync();
  const b = await dev(gh); await b.sync(); await assert.rejects(b.money.unlock(PASS), code('wrong')); await b.money.unlock(PASS2);
  assert.equal(b.money.list('months')[0].balances.acc1, 7); a.close(); b.close();
});

test('a backup restores on an empty device, with the passphrase only', async () => {
  const gh = fakeGitHub(), a = await dev(gh, { sync: false }); await a.money.create(PASS); await a.money.set('months/2030-01', month(9));
  const file = JSON.parse(JSON.stringify(a.store.exportAll())), b = await dev(fakeGitHub(), { sync: false });
  await b.store.importAll(file, { mode: 'replace' }); await wait(() => b.money.status().state === 'locked', 'locked'); await b.money.unlock(PASS);
  assert.equal(b.money.list('months')[0].balances.acc1, 9); a.close(); b.close();
});

test('restoring an older backup without money leaves the money alone, in both modes', async () => {
  for (const mode of ['merge', 'replace']) {
    const a = await dev(fakeGitHub(), { sync: false });
    await a.store.doc('events/e1').set({ title: 'A', date: '2020-01' }); const old = a.store.exportAll(); assert.equal(old.other, undefined);
    await a.money.create(PASS); await a.money.set('months/2030-01', month(9));
    await a.store.importAll(old, { mode }); await new Promise(r => setTimeout(r, 10));
    assert.equal(a.money.status().state, 'open'); assert.equal(a.money.list('months')[0].balances.acc1, 9); a.close();
  }
});

test('erase removes records and keys everywhere, and a new start works', async () => {
  const gh = fakeGitHub(), a = await dev(gh); await a.money.create(PASS); await a.money.set('months/2030-01', month(9)); await a.sync();
  const b = await dev(gh); await b.sync(); await b.money.unlock(PASS);
  await a.money.erase(); assert.equal(a.money.status().state, 'none'); await a.sync(); await b.sync();
  await wait(() => b.money.status().state === 'none', 'gone on b'); assert.ok(!Object.keys(gh.json('data.json').docs).some(p => p.startsWith('money/')));
  await a.money.create(PASS2); assert.deepEqual(a.money.list('months'), []); a.close(); b.close();
});

test('limits and odd input', async () => {
  const gh = fakeGitHub(), a = await dev(gh, { sync: false }); await a.money.create(PASS);
  for (const p of ['months', 'secrets/x', 'months/../x', 'months/a b', '', null]) await assert.rejects(a.money.set(p, {}), code('bad_path'));
  for (const d of [null, [], 'x', 5]) await assert.rejects(a.money.set('plan/x', d), code('invalid'));
  await assert.rejects(a.money.set('plan/x', { label: 'x'.repeat(20000) }), code('too_large'));
  const big = { label: 'é'.repeat(6000) }; await a.money.set('plan/x', big); assert.equal(a.money.list('plan')[0].label, big.label);
  const got = a.money.list('plan')[0]; got.label = 'changed'; assert.equal(a.money.list('plan')[0].label, big.label, 'callers get copies');
  let n = 0; const off = a.money.onChange(() => n++); await a.money.set('plan/y', { label: 'y' }); assert.equal(n, 1); off(); await a.money.delete('plan/y'); assert.equal(n, 1);
  a.close();
});

test('the real key strength is used by default', async () => {
  assert.equal(AltitudeMoney._internals.ITER, 600000);
  const gh = fakeGitHub(), d = await device(gh, { storage: memStorage(), blobs: memBlobs() }), m = await AltitudeMoney.open(d.store, { keys: memKeys() });
  const t = Date.now(); await m.create(PASS); assert.equal(d.store.exportAll().other.money[0].iter, 600000); assert.ok(Date.now() - t < 5000);
  m.close(); d.store.close();
});

test('changing the passphrase with a new key: records move to the new key, the old key is gone, other devices need the new passphrase', async () => {
  const gh = fakeGitHub(), a = await dev(gh); await a.money.create(PASS); await a.money.set('months/2030-01', month(7)); await a.money.set('months/2030-02', month(8)); await a.sync();
  const b = await dev(gh); await b.sync(); await b.money.unlock(PASS);
  const oldKeys = [...a.store.exportAll().other.money.map(d => d.id)].filter(i => /^key-/.test(i));
  await assert.rejects(a.money.changePassphrase('not this one at all', PASS2, { newKey: true }), code('wrong'));
  await a.money.changePassphrase(PASS, PASS2, { newKey: true });
  assert.equal(a.money.status().state, 'open');
  assert.deepEqual(a.money.list('months').map(m => m.balances.acc1).sort(), [7, 8]);
  const docs = a.store.exportAll().other.money, keysNow = docs.filter(d => /^key-/.test(d.id));
  assert.equal(keysNow.length, 1); assert.ok(!oldKeys.includes(keysNow[0].id));
  assert.ok(docs.filter(d => !/^key-/.test(d.id)).every(d => d.k === keysNow[0].id.slice(4)), 'every record is under the new key');
  await a.sync(); await b.sync(); await wait(() => b.money.status().state === 'locked', 'b locked');
  await assert.rejects(b.money.unlock(PASS), code('wrong')); await b.money.unlock(PASS2);
  assert.deepEqual(b.money.list('months').map(m => m.balances.acc1).sort(), [7, 8]);
  const c = await dev(gh); await c.sync(); await assert.rejects(c.money.unlock(PASS), code('wrong')); await c.money.unlock(PASS2);
  a.close(); b.close(); c.close();
});
