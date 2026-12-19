// "Hide when sharing": the switch is merged on its own, so no stale edit can un-hide a moment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AltitudeStore, fakeGitHub, device, getDoc, list, TOKEN } from './helpers.mjs';

const { mergeEntry, cleanDoc } = AltitudeStore._internals;
const ev = (over = {}) => ({ track: 'career', date: '2020-05', type: 'win', title: 'A win', score: 2, createdAt: 1, ...over });
const T0 = 1_700_000_000_000;

async function pair(gh, c) {
  const out = [];
  for (let i = 0; i < 2; i++) { const d = await device(gh, { options: { now: () => c.t } }); await d.store.sync.configure({ token: TOKEN }); out.push(d); }
  return out;
}

test('merge: the latest flip wins, whichever edit wins; ties count as hidden', () => {
  const hid = { u: 10, d: { t: 1, private: true, privateAt: 10 } }, stale = { u: 20, d: { t: 2 } };
  for (const m of [mergeEntry(hid, stale), mergeEntry(stale, hid)]) assert.deepEqual(m, { u: 20, d: { t: 2, private: true, privateAt: 10 } });
  const shown = { u: 15, d: { t: 3, private: false, privateAt: 15 } };
  assert.equal(mergeEntry(hid, shown).d.private, false, 'un-hiding on purpose works');
  assert.equal(mergeEntry(shown, stale).d.private, false);
  const tie = mergeEntry({ u: 1, d: { private: false, privateAt: 5 } }, { u: 2, d: { private: true, privateAt: 5 } });
  assert.equal(tie.d.private, true);
  assert.equal(mergeEntry({ u: 1, d: { private: true } }, { u: 2, d: {} }).d.private, true, 'hidden without a time still counts');
  assert.equal(mergeEntry(stale, { u: 20, d: { t: 2 } }).u, 20);
});

test('merge: same result in any order and grouping', () => {
  const pool = [];
  for (const u of [1, 2]) for (const t of ['a', 'b']) for (const p of [{}, { private: true, privateAt: 1 }, { private: false, privateAt: 2 }, { private: true, privateAt: 2 }, { private: true }, { private: false }, { private: false, privateAt: 1 }]) pool.push({ u, d: { t, ...p } });
  for (const a of pool) for (const b of pool) {
    assert.deepEqual(mergeEntry(a, b), mergeEntry(b, a));
    assert.deepEqual(mergeEntry(a, a), a);
    for (const c of pool) assert.deepEqual(mergeEntry(mergeEntry(a, b), c), mergeEntry(a, mergeEntry(b, c)));
  }
});

test('cleaning: odd values count as hidden, bad times are dropped', () => {
  assert.equal(cleanDoc('events', 'e', { private: 'yes' }).private, true);
  assert.equal(cleanDoc('events', 'e', { private: false }).private, false);
  assert.equal('private' in cleanDoc('events', 'e', {}), false);
  assert.equal('privateAt' in cleanDoc('events', 'e', { privateAt: 'x' }), false);
  assert.equal('privateAt' in cleanDoc('events', 'e', { privateAt: 0 }), false);
});

test('a device that missed the flip edits later: its text wins and the moment stays hidden everywhere', async () => {
  const gh = fakeGitHub(), c = { t: T0 }, [a, b] = await pair(gh, c);
  await a.store.doc('events/e').set(ev()); await a.store.sync.syncNow(); await b.store.sync.syncNow();
  c.t = T0 + 1000; await a.store.doc('events/e').update({ private: true, privateAt: c.t }); await a.store.sync.syncNow();
  c.t = T0 + 2000; await b.store.doc('events/e').set(ev({ title: 'Edited on B' }));   // even a page that drops the fields
  await b.store.sync.syncNow(); await a.store.sync.syncNow();
  for (const d of [a, b]) { const s = await getDoc(d.store, 'events/e'); const x = s.data ? s.data() : s; assert.equal(x.title, 'Edited on B'); assert.equal(x.private, true); }
  const remote = gh.json('data.json').docs['events/e'].d;
  assert.equal(remote.private, true, 'and the merged result reached GitHub'); assert.equal(remote.title, 'Edited on B');
  assert.equal(b.store.sync.status().pending, 0); assert.equal(b.store.sync.conflicts().length, 0, 'B lost nothing');
  const puts = gh.putCount; await a.store.sync.syncNow(); await b.store.sync.syncNow(); assert.equal(gh.putCount, puts, 'and it settles');
  c.t = T0 + 3000; await b.store.doc('events/e').update({ private: false, privateAt: c.t }); await b.store.sync.syncNow(); await a.store.sync.syncNow();
  const back = await getDoc(a.store, 'events/e'); assert.equal((back.data ? back.data() : back).private, false, 'un-hiding on purpose syncs');
  a.store.close(); b.store.close();
});

test('first sync of a device with its own version: the extra copy is hidden as well', async () => {
  const gh = fakeGitHub(), c = { t: T0 };
  const a = await device(gh, { options: { now: () => c.t } }); await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/e').set(ev({ private: true, privateAt: T0 })); await a.store.sync.syncNow();
  const b = await device(gh, { options: { now: () => c.t } });
  c.t = T0 + 5; await b.store.doc('events/e').set(ev({ title: 'Other text' }));
  await b.store.sync.configure({ token: TOKEN }); await b.store.sync.syncNow();
  const docs = Object.values(gh.json('data.json').docs).map(x => x.d);
  assert.equal(docs.length, 2); assert.ok(docs.every(d => d.private === true));
  a.store.close(); b.store.close();
});

test('restoring an older backup does not un-hide a moment', async () => {
  const gh = fakeGitHub(), c = { t: T0 };
  for (const mode of ['merge', 'replace']) {
    const a = await device(gh, { options: { now: () => c.t } });
    await a.store.doc('events/e').set(ev()); const old = a.store.exportAll();
    old.events[0].title = 'From backup'; old.events[0].updatedAt = c.t + 10_000;
    c.t += 1000; await a.store.doc('events/e').update({ private: true, privateAt: c.t });
    await a.store.importAll(old, { mode });
    const x = a.store.exportAll().events[0];
    assert.equal(x.title, 'From backup'); assert.equal(x.private, true, mode);
    a.store.close();
  }
});

test('a backup whose only news is the hide switch hides the moment, and changes nothing else', async () => {
  const gh = fakeGitHub(), c = { t: T0 }, a = await device(gh, { options: { now: () => c.t } });
  await a.store.doc('events/e').set(ev());
  const b = a.store.exportAll(); Object.assign(b.events[0], { title: 'Old text', updatedAt: 1, private: true, privateAt: T0 + 1 });
  assert.equal((await a.store.importAll(b, { mode: 'merge' })).imported, 1);
  const x = a.store.exportAll().events[0]; assert.equal(x.private, true); assert.equal(x.title, 'A win');
  assert.equal((await a.store.importAll(b, { mode: 'merge' })).imported, 0, 'twice does nothing more');
  a.store.close();
});
