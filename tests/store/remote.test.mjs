// What comes from GitHub is checked; the token stays on the device; failures map to the right state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AltitudeStore, fakeGitHub, device, getDoc, list, remoteFile, jpeg, TOKEN } from './helpers.mjs';

const ev = (over = {}) => ({ track: 'career', date: '2020-05', type: 'win', title: 'A win', score: 2, ...over });

test('bad remote data is dropped or repaired, unknown collections and fields are kept', async () => {
  const gh = fakeGitHub();
  const protoDoc = JSON.parse('{"u":5,"d":{"title":"Proto","__proto__":{"polluted":true},"constructor":"x"}}');
  gh.setText('data.json', remoteFile({
    'events/ok': { u: 5, d: { title: 'Fine', score: 99, date: '2020-01', type: 'win', track: 'mars', people: ['not', 'a', 'string'] } },
    'events/bad id': { u: 5, d: { title: 'x' } },
    'events/noU': { d: { title: 'x' } },
    'events/notobj': 'just a string',
    'events/arr': { u: 5, d: [1, 2, 3] },
    'events/proto': protoDoc,
    'events/huge': { u: 5, d: { a1: 'x'.repeat(20000), a2: 'y'.repeat(20000), a3: 'z'.repeat(20000), a4: 'w'.repeat(20000) } }, // over 64 KB: dropped
    'events/long': { u: 5, d: { title: 'T'.repeat(500), story: 's'.repeat(15000) } },                                         // repaired: cut to size
    'eras/e1': { u: 5, d: { name: 'Team A', from: '2019-01', nested: { list: [1, 2, { deep: true }] } } },
    'weird/../x': { u: 5, d: {} },
    'assets/a1': { u: 5, d: {} },
    'photos/p1': { u: 5, d: { assetId: '../../etc/passwd', data: 'https://tracker.example/pixel.png', size: 'huge', order: 'first', caption: 7 } },
    'journey/meta': { u: 5, d: { title: { not: 'a string' }, subtitle: 'ok' } },
  }, { 'events/gone': 7, 'events/bad!': 5, 'events/x': 'notnum' }, { futureThing: { keep: 1 } }));

  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'idle', JSON.stringify(st));
  assert.equal({}.polluted, undefined, 'no prototype pollution');

  const evs = await list(a.store, 'events');
  assert.deepEqual(evs.map(e => e.id), ['long', 'ok', 'proto']);
  const [long, ok, proto] = evs;
  assert.equal(long.title.length, 200); assert.equal(long.story.length, 10000);
  assert.equal(ok.score, 5); assert.equal(ok.track, 'career'); assert.equal(ok.people, '');
  assert.equal(proto.title, 'Proto'); assert.ok(!Object.prototype.hasOwnProperty.call(proto, 'constructor'));
  const p = (await list(a.store, 'photos'))[0];
  assert.equal(p.assetId, ''); assert.equal(p.data, undefined); assert.equal(p.size, 'auto'); assert.equal(p.order, 0); assert.equal(p.caption, '7');
  assert.equal((await getDoc(a.store, 'journey/meta')).title, '');
  assert.deepEqual((await list(a.store, 'eras'))[0].nested, { list: [1, 2, { deep: true }] });

  // A later push keeps the future collection and unknown top-level data, and the tombstone.
  await a.store.doc('events/new').set(ev());
  await a.store.sync.syncNow();
  const f = gh.json('data.json');
  assert.ok(f.docs['eras/e1'], 'eras kept');
  assert.deepEqual(f.futureThing, { keep: 1 });
  assert.equal(f.deleted['events/gone'], 7);
  assert.ok(!f.docs['events/bad id'] && !f.docs['weird/../x']);
  a.store.close();
});

test('a data.json that is not ours, unreadable, or from a newer version is never overwritten', async () => {
  for (const [text, code] of [['{oops', 'remote_corrupt'], ['{"hello":"world"}', 'remote_corrupt'], [remoteFile({}, {}, {}).replace('"version":1', '"version":2'), 'remote_newer']]) {
    const gh = fakeGitHub();
    gh.setText('data.json', text);
    const a = await device(gh);
    await a.store.sync.configure({ token: TOKEN });
    await a.store.doc('events/x').set(ev());
    const st = await a.store.sync.syncNow();
    assert.equal(st.state, 'error'); assert.equal(st.error, code);
    assert.equal(gh.text('data.json'), text, 'file untouched');
    assert.equal(st.pending, 1, 'local change still pending');
    assert.equal((await list(a.store, 'events')).length, 1, 'page keeps working');
    a.store.close();
  }
});

test('the token never leaves the device except to api.github.com', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  const { id } = await a.store.assets.upload(jpeg());
  await a.store.doc('photos/p').set({ track: 'life', assetId: id, caption: '', when: '', size: 'auto', order: 1 });
  await a.store.sync.syncNow();

  for (const [path] of gh.files) assert.ok(!gh.text(path).includes(TOKEN), 'not in ' + path);
  assert.ok(!JSON.stringify(a.store.exportAll()).includes(TOKEN), 'not in exportAll');
  const { STATE_KEY, TOKEN_KEY } = AltitudeStore._internals;
  assert.ok(!a.storage.getItem(STATE_KEY).includes(TOKEN), 'not in the synced/local document state');
  assert.ok(a.storage.getItem(TOKEN_KEY).includes(TOKEN), 'kept under its own key');
  assert.ok(gh.log.length > 0);
  for (const r of gh.log) {
    assert.ok(r.url.startsWith('https://api.github.com/repos/Vibe-coder-Milo/altitude-data'), r.url);
    if (r.body) assert.ok(!r.body.includes(TOKEN), 'not in a request body');
  }
  assert.ok(!JSON.stringify(a.store.sync.status()).includes(TOKEN));

  await a.store.sync.clear();
  assert.equal(a.storage.getItem(TOKEN_KEY), null);
  assert.equal(a.store.sync.status().state, 'local');
  a.store.close();
});

test('configure rejects malformed tokens and repos', async () => {
  const a = await device(fakeGitHub());
  await assert.rejects(a.store.sync.configure({ token: 'short' }), { code: 'bad_token' });
  await assert.rejects(a.store.sync.configure({ token: 'has spaces in it 0123456789abc' }), { code: 'bad_token' });
  await assert.rejects(a.store.sync.configure({ token: TOKEN, repo: 'evil.com/x/y' }), { code: 'bad_repo' });
  await assert.rejects(a.store.sync.configure({ token: TOKEN, repo: 'owner/..' }), { code: 'bad_repo' });
  assert.equal(a.store.sync.status().state, 'local');
  a.store.close();
});

test('401 leads to auth and stops; a new token recovers', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: 'github_pat_WRONG_000000000000000000000' });
  await a.store.doc('events/x').set(ev());
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'auth'); assert.equal(st.error, 'token_refused'); assert.equal(st.pending, 1);
  await a.store.sync.configure({ token: TOKEN });
  assert.equal((await a.store.sync.syncNow()).state, 'idle');
  assert.ok(gh.json('data.json').docs['events/x']);
  a.store.close();
});

test('403 without rate limit, a read-only token, or a missing repo lead to auth', async () => {
  let gh = fakeGitHub();
  let a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  gh.failNext.push({ status: 403, body: { message: 'Resource not accessible by personal access token' } });
  assert.equal((await a.store.sync.syncNow()).state, 'auth');
  a.store.close();

  gh = fakeGitHub({ push: false });
  a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  let st = await a.store.sync.syncNow();
  assert.equal(st.state, 'auth'); assert.equal(st.error, 'read_only');
  a.store.close();

  gh = fakeGitHub();
  a = await device(gh);
  await a.store.sync.configure({ token: TOKEN, repo: 'Vibe-coder-Milo/does-not-exist' });
  st = await a.store.sync.syncNow();
  assert.equal(st.state, 'auth'); assert.equal(st.error, 'repo_not_found');
  a.store.close();
});

test('a public repo is refused: nothing is written there', async () => {
  const gh = fakeGitHub({ private: false });
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'error'); assert.equal(st.error, 'public_repo');
  assert.equal(gh.putCount, 0);
  a.store.close();
});

test('rate limit leads to error with retry, then recovers', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  gh.rateLimited = true;
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'error'); assert.equal(st.error, 'rate_limited'); assert.equal(st.pending, 1);
  gh.rateLimited = false;
  assert.equal((await a.store.sync.syncNow()).state, 'idle');
  a.store.close();
});

test('server errors lead to error; the next try succeeds', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  gh.failNext.push({ method: 'GET', pathIncludes: 'data.json', status: 502 });
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'error'); assert.equal(st.error, 'server');
  assert.equal((await a.store.sync.syncNow()).state, 'idle');
  a.store.close();
});

test('offline leads to offline, then recovers when the network is back', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/one').set(ev());
  gh.offline = true;
  assert.equal((await a.store.sync.syncNow()).state, 'offline');
  await a.store.doc('events/two').set(ev());      // still resolves
  a.setOnline(false);
  assert.equal((await a.store.sync.syncNow()).state, 'offline', 'navigator.onLine false skips the network');
  gh.offline = false; a.setOnline(true);
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'idle'); assert.equal(st.pending, 0);
  assert.deepEqual(Object.keys(gh.json('data.json').docs).sort(), ['events/one', 'events/two']);
  a.store.close();
});

test('merge rules (unit): later write wins, delete beats unseen edits, revive needs r', () => {
  const { mergeEntry } = AltitudeStore._internals;
  const d1 = { u: 10, d: { t: 1 } }, d2 = { u: 20, d: { t: 2 } }, del = { u: 15, x: 1 };
  assert.equal(mergeEntry(d1, d2), d2); assert.equal(mergeEntry(d2, d1), d2);
  assert.equal(mergeEntry(d2, del), del, 'edit at 20 that had not seen the delete at 15 loses');
  assert.equal(mergeEntry(del, { u: 30, d: {}, r: 15 }).u, 30, 'an edit that knowingly re-created it wins');
  assert.deepEqual(mergeEntry({ u: 5, x: 1 }, { u: 9, x: 1 }), { u: 9, x: 1 });
  const tieA = { u: 7, d: { t: 'a' } }, tieB = { u: 7, d: { t: 'b' } };
  assert.equal(mergeEntry(tieA, tieB), mergeEntry(tieB, tieA), 'ties resolve the same way on every device');
});

test('a 404 when writing (token cannot write to the repo) leads to auth', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.doc('events/x').set(ev());
  gh.failNext.push({ method: 'PUT', pathIncludes: 'data.json', status: 404 });
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'auth'); assert.equal(st.error, 'no_permission'); assert.equal(st.pending, 1);
  assert.equal((await a.store.sync.syncNow()).state, 'idle', 'a manual sync tries again');
  a.store.close();
});

test('while offline, automatic retries back off instead of repeating every 2 s', async () => {
  const gh = fakeGitHub();
  const delays = [];
  const a = await device(gh, { options: {
    autoSync: true, pollMs: 999999,
    setTimeout: (f, ms) => { delays.push(ms); return delays.length; },  // record only, never fire
    clearTimeout: () => {},
  } });
  a.setOnline(false);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.sync.syncNow();
  await a.store.sync.syncNow();
  await a.store.sync.syncNow();
  assert.equal(a.store.sync.status().state, 'offline');
  const retries = delays.filter(ms => ms !== 999999);
  assert.ok(retries.length >= 3, String(retries));
  for (let i = 1; i < retries.length; i++) assert.ok(retries[i] > retries[i - 1], 'growing: ' + retries.join(','));
  assert.equal(gh.log.length, 0, 'no requests while the device says it is offline');
  await a.store.close();
});

test('status() names the repo and shows only the last 4 characters of the token', async () => {
  const a = await device(fakeGitHub());
  assert.deepEqual([a.store.sync.status().repo, a.store.sync.status().tokenHint], ['Vibe-coder-Milo/altitude-data', null]);
  await a.store.sync.configure({ token: TOKEN });
  const st = a.store.sync.status();
  assert.equal(st.repo, 'Vibe-coder-Milo/altitude-data');
  assert.equal(st.tokenHint, TOKEN.slice(-4));
  assert.equal(st.tokenHint.length, 4);
  assert.ok(!JSON.stringify(st).includes(TOKEN.slice(0, -1)), 'never more than the last 4 characters');
  await a.store.sync.clear();
  assert.equal(a.store.sync.status().tokenHint, null);
  a.store.close();
});
