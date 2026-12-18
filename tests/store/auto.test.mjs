// Automatic sync: pull on open, push soon after writes, pull when visible/online and on a timer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub, device, memStorage, list, tick, TOKEN } from './helpers.mjs';

const ev = (over = {}) => ({ track: 'career', date: '2020-05', type: 'win', title: 'A win', score: 2, ...over });
async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await tick(5); }
  throw new Error('timed out waiting');
}
const auto = { autoSync: true, debounceMs: 10, maxWaitMs: 50, pollMs: 60000 };

test('a write is pushed soon after, without calling syncNow', async () => {
  const gh = fakeGitHub();
  const a = await device(gh, { options: auto });
  await a.store.sync.configure({ token: TOKEN });
  await waitFor(() => a.store.sync.status().state === 'idle' && gh.log.length > 0);
  await a.store.doc('events/x').set(ev());
  await waitFor(() => gh.json('data.json') && gh.json('data.json').docs['events/x']);
  await waitFor(() => a.store.sync.status().pending === 0 && a.store.sync.status().state === 'idle');
  await a.store.close();
});

test('pull on open, and when the page becomes visible again', async () => {
  const gh = fakeGitHub();
  const writer = await device(gh);
  await writer.store.sync.configure({ token: TOKEN });
  await writer.store.doc('events/first').set(ev());
  await writer.store.sync.syncNow();

  // The reader has a token saved from an earlier session: opening pulls.
  const storage = memStorage();
  const setup = await device(gh, { storage });
  await setup.store.sync.configure({ token: TOKEN });
  setup.store.close();
  const r = await device(gh, { storage, options: auto });
  await waitFor(async () => (await list(r.store, 'events')).length === 1);

  await writer.store.doc('events/second').set(ev());
  await writer.store.sync.syncNow();
  r.events.emit('visible');
  await waitFor(async () => (await list(r.store, 'events')).length === 2);
  writer.store.close(); await r.store.close();
});

test('offline, then back online: the change goes up without user action', async () => {
  const gh = fakeGitHub();
  const a = await device(gh, { options: auto });
  a.setOnline(false);
  const states = [];
  a.store.sync.onStatus(s => states.push(s.state));
  await a.store.sync.configure({ token: TOKEN });
  await waitFor(() => a.store.sync.status().state === 'offline');
  await a.store.doc('events/x').set(ev());
  assert.equal(a.store.sync.status().pending, 1);
  a.setOnline(true);
  a.events.emit('online');
  await waitFor(() => a.store.sync.status().state === 'idle' && a.store.sync.status().pending === 0);
  assert.ok(gh.json('data.json').docs['events/x']);
  assert.ok(states.includes('local') && states.includes('offline') && states.includes('syncing') && states.includes('idle'), states.join(','));
  await a.store.close();
});

test('polling pulls about every pollMs while visible, and not while hidden', async () => {
  const gh = fakeGitHub();
  const writer = await device(gh);
  await writer.store.sync.configure({ token: TOKEN });
  let visible = true;
  const r = await device(gh, { options: { ...auto, pollMs: 30, isVisible: () => visible } });
  await r.store.sync.configure({ token: TOKEN });
  await writer.store.doc('events/a').set(ev()); await writer.store.sync.syncNow();
  await waitFor(async () => (await list(r.store, 'events')).length === 1);

  visible = false;
  await tick(60);
  const n = gh.log.length;
  await writer.store.doc('events/b').set(ev()); await writer.store.sync.syncNow();
  const afterWriter = gh.log.length;
  await tick(120);
  assert.equal(gh.log.length, afterWriter, 'no requests from the hidden page');
  assert.ok(afterWriter > n);
  visible = true;
  await waitFor(async () => (await list(r.store, 'events')).length === 2);
  writer.store.close(); await r.store.close();
});

test('after 401 automatic sync stops until a new token is configured', async () => {
  const gh = fakeGitHub();
  const a = await device(gh, { options: { ...auto, pollMs: 20 } });
  await a.store.sync.configure({ token: 'github_pat_WRONG_000000000000000000000' });
  await waitFor(() => a.store.sync.status().state === 'auth');
  const n = gh.log.length;
  await a.store.doc('events/x').set(ev());
  await tick(100);
  assert.equal(gh.log.length, n, 'no retries with a refused token');
  await a.store.sync.configure({ token: TOKEN });
  await waitFor(() => a.store.sync.status().state === 'idle' && a.store.sync.status().pending === 0);
  await a.store.close();
});
