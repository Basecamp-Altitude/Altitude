// Sync between devices through the fake GitHub repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub, device, memStorage, memBlobs, getDoc, list, TOKEN } from './helpers.mjs';

const ev = (over = {}) => ({ track: 'career', date: '2020-05', type: 'win', title: 'A win', score: 2, story: '', createdAt: 1, ...over });

// A clock shared by the devices in one test, so "later" is deterministic.
function clock(start = 1_700_000_000_000) {
  const c = { t: start, now: () => c.t, at(t) { c.t = t; } };
  return c;
}
async function pair(gh, c) {
  const a = await device(gh, { options: c ? { now: c.now } : {} });
  const b = await device(gh, { options: c ? { now: c.now } : {} });
  await a.store.sync.configure({ token: TOKEN });
  await b.store.sync.configure({ token: TOKEN });
  return [a, b];
}
const close = (...ds) => ds.forEach(d => d.store.close());

test('writes resolve offline, survive a restart, then reach GitHub', async () => {
  const gh = fakeGitHub();
  gh.offline = true;
  const storage = memStorage(), blobs = memBlobs();
  const a = await device(gh, { storage, blobs });
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/e1').set(ev({ title: 'Written offline' }));
  assert.equal(a.store.sync.status().pending, 1);
  assert.equal((await a.store.sync.syncNow()).state, 'offline');
  assert.equal(a.store.sync.status().pending, 1);
  a.store.close();

  gh.offline = false;
  const b = await device(gh, { storage, blobs });                // "restart" the app
  assert.equal(b.store.sync.status().state, 'idle', 'the token is remembered on this device');
  assert.equal(b.store.sync.status().pending, 1, 'pending changes survived the restart');
  const st = await b.store.sync.syncNow();
  assert.equal(st.state, 'idle');
  assert.equal(st.pending, 0);
  assert.equal(typeof st.lastSyncedAt, 'number');
  assert.equal(gh.json('data.json').docs['events/e1'].d.title, 'Written offline');
  b.store.close();
});

test('two devices editing different docs both end up with both', async () => {
  const gh = fakeGitHub();
  const [a, b] = await pair(gh);
  await a.store.doc('events/fromA').set(ev({ title: 'A' }));
  await b.store.doc('events/fromB').set(ev({ title: 'B' }));
  await b.store.doc('journey/meta').set({ title: 'Journey', subtitle: '' });
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  await a.store.sync.syncNow();
  for (const d of [a, b]) {
    assert.deepEqual((await list(d.store, 'events')).map(e => e.id), ['fromA', 'fromB']);
    assert.equal((await getDoc(d.store, 'journey/meta')).title, 'Journey');
    assert.equal(d.store.sync.status().pending, 0);
  }
  close(a, b);
});

test('changes arriving from sync fire listeners', async () => {
  const gh = fakeGitHub();
  const [a, b] = await pair(gh);
  const seen = [];
  b.store.collection('events').onSnapshot(s => seen.push(s.docs.map(d => d.id)));
  await a.store.doc('events/x').set(ev());
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.deepEqual(seen[seen.length - 1], ['x']);
  close(a, b);
});

test('same doc edited on two devices: the later edit wins, the other is kept in conflicts()', async () => {
  const gh = fakeGitHub(), c = clock();
  const [a, b] = await pair(gh, c);
  await a.store.doc('events/e').set(ev({ title: 'Original' }));
  await a.store.sync.syncNow(); await b.store.sync.syncNow();

  c.at(c.t + 1000); await a.store.doc('events/e').update({ title: 'Edited on A (earlier)' });
  c.at(c.t + 1000); await b.store.doc('events/e').update({ title: 'Edited on B (later)' });
  await b.store.sync.syncNow();   // B pushes first
  await a.store.sync.syncNow();   // A's older edit loses
  await b.store.sync.syncNow();
  for (const d of [a, b]) assert.equal((await getDoc(d.store, 'events/e')).title, 'Edited on B (later)');
  const lost = a.store.sync.conflicts();
  assert.equal(lost.length, 1);
  assert.equal(lost[0].reason, 'newer_elsewhere');
  assert.equal(lost[0].data.title, 'Edited on A (earlier)');
  assert.ok(!JSON.stringify(gh.json('data.json')).includes('conflicts'), 'the conflict log stays on the device');
  close(a, b);
});

test('a later edit made after seeing the other device wins even if its clock is behind', async () => {
  const gh = fakeGitHub();
  const ca = clock(2_000_000_000_000), cb = clock(1_000_000_000_000);  // B's clock is far behind
  const a = await device(gh, { options: { now: ca.now } }), b = await device(gh, { options: { now: cb.now } });
  await a.store.sync.configure({ token: TOKEN }); await b.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/e').set(ev({ title: 'From A' }));
  await a.store.sync.syncNow(); await b.store.sync.syncNow();
  await b.store.doc('events/e').update({ title: 'B edited after seeing A' });
  await b.store.sync.syncNow(); await a.store.sync.syncNow();
  assert.equal((await getDoc(a.store, 'events/e')).title, 'B edited after seeing A');
  close(a, b);
});

test('delete on one device while the other edits: the delete wins, and the deleted moment never comes back', async () => {
  const gh = fakeGitHub(), c = clock();
  const [a, b] = await pair(gh, c);
  await a.store.doc('events/e').set(ev({ title: 'Original' }));
  await a.store.doc('events/stale').set(ev({ title: 'Stale copy on B' }));
  await a.store.sync.syncNow(); await b.store.sync.syncNow();

  c.at(c.t + 1000);
  await a.store.doc('events/e').delete();
  await a.store.doc('events/stale').delete();
  c.at(c.t + 1000);
  await b.store.doc('events/e').update({ title: 'B edited it later, not knowing it was deleted' });
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  await a.store.sync.syncNow();
  for (const d of [a, b]) {
    assert.deepEqual(await list(d.store, 'events'), [], 'neither the edited nor the stale copy came back');
  }
  const remote = gh.json('data.json');
  assert.ok(remote.deleted['events/e'] && remote.deleted['events/stale']);
  assert.equal(b.store.sync.conflicts()[0].reason, 'deleted_elsewhere');
  assert.equal(b.store.sync.conflicts()[0].data.title, 'B edited it later, not knowing it was deleted');

  // Re-creating the same id on purpose, after the delete has been seen, does bring it back everywhere.
  c.at(c.t + 1000);
  await b.store.doc('events/e').set(ev({ title: 'Re-created on purpose' }));
  await b.store.sync.syncNow(); await a.store.sync.syncNow();
  assert.equal((await getDoc(a.store, 'events/e')).title, 'Re-created on purpose');
  close(a, b);
});

test('a conflicting write on GitHub (409) is re-fetched, merged and retried', async () => {
  const gh = fakeGitHub();
  const [a, other] = await pair(gh);
  await a.store.doc('events/base').set(ev());
  await a.store.sync.syncNow();

  await a.store.doc('events/mine').set(ev({ title: 'Mine' }));
  let injected = false;
  gh.beforePut = async path => {
    if (path !== 'data.json' || injected) return;
    injected = true;
    // Another device saves between our read and our write.
    const f = gh.json('data.json');
    f.docs['events/theirs'] = { u: Date.now(), d: { title: 'Theirs', track: 'life', date: '2021-01', type: 'travel', score: 4 } };
    gh.setText('data.json', JSON.stringify(f));
  };
  const puts = () => gh.log.filter(r => r.method === 'PUT' && r.url.includes('data.json')).length;
  const before = puts();
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'idle');
  assert.equal(puts() - before, 2, 'first PUT conflicted, second succeeded');
  assert.deepEqual(Object.keys(gh.json('data.json').docs).sort(), ['events/base', 'events/mine', 'events/theirs']);
  assert.deepEqual((await list(a.store, 'events')).map(e => e.id), ['base', 'mine', 'theirs']);
  close(a, other);
});

test('when conflicts never stop, sync gives up with error and keeps the change pending', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  gh.beforePut = async () => { const t = gh.text('data.json') || JSON.stringify({ format: 'altitude-data', version: 1, docs: {}, deleted: {} }); const f = JSON.parse(t); f.n = (f.n || 0) + 1; gh.setText('data.json', JSON.stringify(f)); };
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'error');
  assert.equal(st.error, 'conflict');
  assert.equal(st.pending, 1);
  gh.beforePut = null;
  assert.equal((await a.store.sync.syncNow()).state, 'idle');
  assert.ok(gh.json('data.json').docs['events/x']);
  assert.ok(gh.json('data.json').n >= 1, 'unknown top-level fields are kept');
  a.store.close();
});

test('first token on a device that already has local data merges both sides, dropping neither', async () => {
  const gh = fakeGitHub(), c = clock();
  // Device A has been syncing for a while.
  const a = await device(gh, { options: { now: c.now } });
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/shared').set(ev({ title: 'Version on GitHub' }));
  await a.store.doc('events/onlyRemote').set(ev({ title: 'Only on GitHub' }));
  await a.store.doc('events/sample1').set(ev({ title: 'Same example', sample: true }));
  await a.store.doc('journey/meta').set({ title: 'Remote title', subtitle: '' });
  await a.store.sync.syncNow();

  // Device B was used without a token.
  c.at(c.t + 5000);
  const b = await device(gh, { options: { now: c.now } });
  await b.store.doc('events/shared').set(ev({ title: 'Version on this device' }));
  await b.store.doc('events/onlyLocal').set(ev({ title: 'Only on this device' }));
  await b.store.doc('events/sample1').set(ev({ title: 'Same example', sample: true }));
  await b.store.doc('journey/meta').set({ title: 'Local title', subtitle: '' });
  assert.equal(b.store.sync.status().state, 'local');

  await b.store.sync.configure({ token: TOKEN });
  assert.equal((await b.store.sync.syncNow()).state, 'idle');
  await a.store.sync.syncNow();

  for (const d of [a, b]) {
    const evs = await list(d.store, 'events');
    const titles = evs.map(e => e.title).sort();
    assert.deepEqual(titles, ['Only on GitHub', 'Only on this device', 'Same example', 'Version on GitHub', 'Version on this device']);
    const copy = evs.find(e => e.copyOf === 'shared');
    assert.ok(copy && copy.id.startsWith('shared-copy'), 'the other version is kept as a copy');
    assert.equal(evs.find(e => e.id === 'shared').title, 'Version on this device', 'the newer one keeps the id');
    assert.equal((await getDoc(d.store, 'journey/meta')).title, 'Local title', 'meta: the newer one wins');
  }
  close(a, b);
});

test('first token on an empty device just downloads', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  await a.store.sync.syncNow();
  const putsBefore = gh.putCount;
  const b = await device(gh);
  await b.store.sync.configure({ token: TOKEN });
  await b.store.sync.syncNow();
  assert.deepEqual((await list(b.store, 'events')).map(e => e.id), ['x']);
  assert.equal(gh.putCount, putsBefore, 'nothing to push');
  close(a, b);
});

test('loading is cheap: one request per sync once the repo has been checked', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  await a.store.sync.syncNow();
  const n = gh.log.length;
  await a.store.sync.syncNow();
  assert.equal(gh.log.length - n, 1, 'a quiet sync is a single GET of data.json');
  assert.match(gh.log[gh.log.length - 1].url, /\/contents\/data\.json\?ref=main$/);
  a.store.close();
});

test('data.json over 1 MB is read through the blob API', async () => {
  const gh = fakeGitHub();
  gh.largeThreshold = 100;
  const [a, b] = await pair(gh);
  await a.store.doc('events/x').set(ev({ story: 'long '.repeat(100) }));
  await a.store.sync.syncNow();
  assert.equal((await b.store.sync.syncNow()).state, 'idle');
  assert.equal((await getDoc(b.store, 'events/x')).story.length, 500);
  assert.ok(gh.log.some(r => r.url.includes('/git/blobs/')));
  close(a, b);
});

test('basePath keeps all files under a folder', async () => {
  const gh = fakeGitHub();
  const a = await device(gh, { options: { basePath: 'test-run/' } });
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  await a.store.sync.syncNow();
  assert.deepEqual([...gh.files.keys()], ['test-run/data.json']);
  a.store.close();
});
