// The page-facing contract (docs/store-contract.md), without a token: local only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AltitudeStore, device, memStorage, watch, getDoc, list, tick } from './helpers.mjs';

const ev = (over = {}) => ({ track: 'career', date: '2019-03', type: 'promotion', title: 'Promoted', score: 3, story: 's', reflection: '', lesson: '', people: '', createdAt: 1, ...over });

test('opens without a token in local state and never throws', async () => {
  const { store } = await device(null);
  assert.equal(store.sync.status().state, 'local');
  assert.deepEqual(await list(store, 'events'), []);
  assert.deepEqual(await getDoc(store, 'journey/meta'), null);
  store.close();
});

test('open() with no options at all works under Node (in-memory defaults)', async () => {
  const store = await AltitudeStore.open({ autoSync: false });
  await store.doc('events/x').set(ev());
  assert.equal((await list(store, 'events')).length, 1);
  store.close();
});

test('set, update, delete and snapshots', async () => {
  const { store } = await device(null);
  await store.doc('events/e1').set(ev({ title: 'First' }));
  let d = await getDoc(store, 'events/e1');
  assert.equal(d.title, 'First');
  assert.equal(d.score, 3);
  assert.equal(typeof d.updatedAt, 'number', 'store adds updatedAt');
  assert.equal(d.createdAt, 1, 'caller fields kept');

  await store.doc('events/e1').update({ title: 'Changed', extraField: 'kept' });
  d = await getDoc(store, 'events/e1');
  assert.equal(d.title, 'Changed');
  assert.equal(d.story, 's', 'update is a shallow merge');
  assert.equal(d.extraField, 'kept', 'unknown fields are never removed');

  // set replaces fields
  await store.doc('events/e1').set({ title: 'Only title' });
  d = await getDoc(store, 'events/e1');
  assert.equal(d.story, undefined);

  await store.doc('events/e1').delete();
  assert.equal(await getDoc(store, 'events/e1'), null);
  assert.deepEqual(await list(store, 'events'), []);
  await assert.rejects(store.doc('events/e1').update({ title: 'x' }), { code: 'not_found' });
  await assert.rejects(store.doc('events/nope').update({ title: 'x' }), { code: 'not_found' });
  store.close();
});

test('bad ids are rejected with bad_id', async () => {
  const { store } = await device(null);
  for (const p of ['events/a b', 'events/', 'events', 'events/a/b', 'events/' + 'x'.repeat(81), 'ev ents/a', 'assets/a1', '../x/y', 'events/a.b']) {
    await assert.rejects(store.doc(p).set({ a: 1 }), { code: 'bad_id' }, p);
    await assert.rejects(store.doc(p).delete(), { code: 'bad_id' }, p);
  }
  const got = await new Promise(res => store.collection('bad name').onSnapshot(() => res('next'), e => res(e.code)));
  assert.equal(got, 'bad_id');
  const got2 = await new Promise(res => store.doc('events/a b').onSnapshot(() => res('next'), e => res(e.code)));
  assert.equal(got2, 'bad_id');
  await assert.rejects(store.doc('events/ok').set('not an object'), { code: 'invalid' });
  await assert.rejects(store.doc('events/ok').set([1, 2]), { code: 'invalid' });
  store.close();
});

test('listeners: first call is async, then fire after every write (before the write resolves)', async () => {
  const { store } = await device(null);
  let calls = 0, lastDocs = null;
  const unsub = store.collection('events').onSnapshot(s => { calls++; lastDocs = s.docs; });
  assert.equal(calls, 0, 'not called synchronously');
  await tick();
  assert.equal(calls, 1);
  assert.deepEqual(lastDocs, []);

  await store.doc('events/a').set(ev());
  assert.equal(calls, 2, 'fired before set() resolved');
  assert.equal(lastDocs[0].id, 'a');
  await store.doc('events/a').update({ score: -2 });
  assert.equal(calls, 3);
  assert.equal(lastDocs[0].data().score, -2);
  await store.doc('events/a').delete();
  assert.equal(calls, 4);
  assert.deepEqual(lastDocs, [], 'deleted docs are not in docs');

  // other collections do not fire this listener
  await store.doc('photos/p').set({ track: 'life', assetId: 'x1', caption: '', when: '', size: 'auto', order: 1 });
  assert.equal(calls, 4);

  unsub();
  await store.doc('events/b').set(ev());
  assert.equal(calls, 4, 'no calls after unsubscribe');

  // doc listener
  const seen = [];
  store.doc('journey/meta').onSnapshot(s => seen.push(s.exists ? s.data().title : null));
  await tick();
  await store.doc('journey/meta').set({ title: 'My journey', subtitle: 'x' });
  assert.deepEqual(seen, [null, 'My journey']);
  store.close();
});

test('a throwing listener does not break the store or other listeners', async () => {
  const { store } = await device(null);
  store.collection('events').onSnapshot(() => { throw new Error('boom'); });
  const w = watch(store, 'events');
  await tick();
  await store.doc('events/a').set(ev());
  assert.equal(w.last().length, 1);
  store.close();
});

test('data() returns a fresh copy every time', async () => {
  const { store } = await device(null);
  await store.doc('events/a').set(ev({ title: 'T' }));
  const snap = await new Promise(res => store.collection('events').onSnapshot(res));
  const d1 = snap.docs[0].data(); d1.title = 'mutated';
  assert.equal(snap.docs[0].data().title, 'T');
  const obj = ev({ title: 'caller' });
  await store.doc('events/b').set(obj);
  obj.title = 'changed after set';
  assert.equal((await getDoc(store, 'events/b')).title, 'caller');
  store.close();
});

test('local writes are repaired to the data model', async () => {
  const { store } = await device(null);
  await store.doc('events/a').set(JSON.parse('{"track":"moon","date":"2019-13","type":"bad type!","title":42,"score":99,"sample":"yes","__proto__":{"polluted":true}}'));
  const d = await getDoc(store, 'events/a');
  assert.equal(d.track, 'career');
  assert.equal(d.date, '');
  assert.equal(d.type, 'win');
  assert.equal(d.title, '42');
  assert.equal(d.score, 5);
  assert.equal(d.sample, false);
  assert.equal({}.polluted, undefined);
  await assert.rejects(store.doc('events/big').set({ story: 'x'.repeat(70000) }), { code: 'too_large' });
  store.close();
});

test('writes persist across a restart (same storage)', async () => {
  const storage = memStorage();
  const a = await device(null, { storage });
  await a.store.doc('events/a').set(ev());
  await a.store.doc('journey/meta').set({ title: 'T', subtitle: 'S' });
  a.store.close();
  const b = await device(null, { storage });
  assert.equal((await list(b.store, 'events')).length, 1);
  assert.equal((await getDoc(b.store, 'journey/meta')).title, 'T');
  b.store.close();
});

test('a failed save on the device rejects and leaves nothing half-written', async () => {
  const { store, storage } = await device(null);
  await store.doc('events/a').set(ev({ title: 'before' }));
  storage.failWrites = true;
  await assert.rejects(store.doc('events/a').set(ev({ title: 'after' })), { code: 'quota_or_state' });
  assert.equal((await getDoc(store, 'events/a')).title, 'before');
  storage.failWrites = false;
  store.close();
});

test('unreadable local state is kept aside, not overwritten', async () => {
  const storage = memStorage();
  storage.setItem(AltitudeStore._internals.STATE_KEY, '{not json');
  const { store } = await device(null, { storage });
  await store.doc('events/a').set(ev());
  const aside = [...storage.map.keys()].find(k => k.includes('unreadable'));
  assert.ok(aside, 'the unreadable copy was kept');
  assert.equal(storage.getItem(aside), '{not json');
  store.close();
});

test('two tabs on one device never overwrite each other', async () => {
  const storage = memStorage();
  const t1 = await device(null, { storage });
  const t2 = await device(null, { storage });
  await t1.store.doc('events/a').set(ev({ title: 'from tab 1' }));
  await t2.store.doc('events/b').set(ev({ title: 'from tab 2' }));
  const t3 = await device(null, { storage });
  assert.deepEqual((await list(t3.store, 'events')).map(e => e.id), ['a', 'b']);
  // a storage event lets tab 1 see tab 2's write without writing itself
  const w = watch(t1.store, 'events');
  await tick();
  t1.events.emit('storage', AltitudeStore._internals.STATE_KEY);
  await tick(5);
  assert.deepEqual(w.last().map(e => e.id), ['a', 'b']);
  [t1, t2, t3].forEach(t => t.store.close());
});

test('exportAll has the contract shape and never the token', async () => {
  const { store } = await device(null);
  await store.sync.configure({ token: 'github_pat_SECRET_abcdefghijklmnopqrstuvwxyz' });
  await store.doc('events/a').set(ev());
  await store.doc('photos/p').set({ track: 'life', assetId: 'a1', caption: 'c', when: '2020', size: 'wide', order: 1 });
  await store.doc('eras/e').set({ name: 'Team A', from: '2019-01' });
  await store.doc('journey/meta').set({ title: 'T', subtitle: 'S' });
  const out = store.exportAll();
  assert.deepEqual(Object.keys(out).sort(), ['eras', 'events', 'exportedAt', 'meta', 'photos', 'version']);
  assert.equal(out.events[0].id, 'a');
  assert.equal(out.photos[0].size, 'wide');
  assert.equal(out.eras[0].name, 'Team A');
  assert.equal(out.meta.title, 'T');
  assert.ok(!JSON.stringify(out).includes('SECRET'));
  store.close();
});

test('importAll merge and replace, with bad items dropped', async () => {
  const { store } = await device(null);
  await store.doc('events/keep').set(ev({ title: 'Keep me' }));
  await store.doc('events/both').set(ev({ title: 'Mine is newer' }));
  const backup = {
    version: 1, meta: { title: 'Imported', subtitle: '' },
    events: [
      { id: 'new1', ...ev({ title: 'New' }) },
      { id: 'both', ...ev({ title: 'Older backup copy' }), updatedAt: 5 },
      { id: 'bad id!', title: 'x' }, 'not an object', { title: 'no id' },
      JSON.parse('{"id":"evil","__proto__":{"x":1},"score":"NaN","title":"ok"}'),
    ],
    photos: [{ id: 'p1', track: 'life', assetId: 'aaa', caption: 'c', when: '', size: 'nonsense', order: 'x' }],
    eras: [{ id: 'era1', name: 'Team' }],
  };
  const r = await store.importAll(backup, { mode: 'merge' });
  assert.equal(r.skipped, 3);
  const evs = await list(store, 'events');
  assert.deepEqual(evs.map(e => e.id), ['both', 'evil', 'keep', 'new1']);
  assert.equal(evs.find(e => e.id === 'both').title, 'Mine is newer', 'merge keeps the newer copy on the device');
  assert.equal(evs.find(e => e.id === 'evil').score, 0);
  const p = (await list(store, 'photos'))[0];
  assert.equal(p.size, 'auto'); assert.equal(p.order, 0);
  assert.equal((await getDoc(store, 'journey/meta')).title, 'Imported');

  await store.importAll({ events: [{ id: 'only', ...ev() }] }, { mode: 'replace' });
  assert.deepEqual((await list(store, 'events')).map(e => e.id), ['only']);
  assert.deepEqual(await list(store, 'photos'), []);
  assert.equal(await getDoc(store, 'journey/meta'), null);

  await assert.rejects(store.importAll('nope'), { code: 'invalid' });
  await assert.rejects(store.importAll({ hello: 1 }), { code: 'invalid' });
  await assert.rejects(store.importAll({ events: [] }, { mode: 'wipe' }), { code: 'invalid' });
  store.close();
});

test('importAll accepts the old artifact backup (journey-backup.json)', async () => {
  const { store } = await device(null);
  const old = {
    exportedAt: '2026-11-06T10:00:00.000Z', meta: { title: 'My Journey', subtitle: 'x' },
    events: [{ id: '2017-01-s01', track: 'career', date: '2017-01', type: 'role', title: 'Joined as Analyst', score: 1, story: 'First role.', reflection: '', lesson: '', people: '', sample: true, createdAt: 0 }],
    photos: [{ id: 'ph1', track: 'career', assetId: 'blob123', caption: '', when: '', size: 'auto', order: 1 }],
  };
  const r = await store.importAll(old, { mode: 'merge' });
  assert.equal(r.imported, 3);
  assert.equal((await list(store, 'events'))[0].title, 'Joined as Analyst');
  store.close();
});

test('photos: upload, url, delete, and upload errors', async () => {
  const { store, blobs, urls } = await device(null);
  const bytes = new Uint8Array(4096).fill(1); bytes[0] = 0xFF; bytes[1] = 0xD8; bytes[2] = 0xFF;
  const { id } = await store.assets.upload(new Blob([bytes], { type: 'image/jpeg' }), { type: 'image/jpeg' });
  assert.match(id, /^[A-Za-z0-9_-]{1,80}$/);
  assert.ok(blobs.map.has(id));
  const u1 = await store.assets.url(id);
  assert.equal(await store.assets.url(id), u1, 'cached object URL');
  assert.equal(urls.get(u1).size, 4096);
  assert.equal(store.sync.status().pending, 1, 'upload waits for a token');
  await store.assets.delete(id);
  assert.ok(!urls.has(u1), 'object URL revoked');
  await assert.rejects(store.assets.url(id), { code: 'not_found' });
  await assert.rejects(store.assets.url('never'), { code: 'not_found' });

  await assert.rejects(store.assets.upload(new Blob([bytes], { type: 'image/png' }), { type: 'image/png' }), { code: 'unsupported_type' });
  await assert.rejects(store.assets.upload(new Blob(['hello'], { type: 'image/jpeg' })), { code: 'unsupported_type' });
  const big = new Uint8Array(10 * 1024 * 1024 + 1); big[0] = 0xFF; big[1] = 0xD8; big[2] = 0xFF;
  await assert.rejects(store.assets.upload(new Blob([big], { type: 'image/jpeg' })), { code: 'too_large' });
  store.close();
});
