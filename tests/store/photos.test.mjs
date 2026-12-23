// Photo files: uploaded to assets/<id>.jpg, fetched with the token on other devices, cached for offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeGitHub, device, list, jpeg, TOKEN } from './helpers.mjs';

async function bytesOf(blob) { return new Uint8Array(await blob.arrayBuffer()); }

test('upload on one device, show on another, offline from the cache, delete everywhere', async () => {
  const gh = fakeGitHub();
  const a = await device(gh), b = await device(gh);
  await a.store.sync.configure({ token: TOKEN }); await b.store.sync.configure({ token: TOKEN });

  const pic = jpeg(3000, 42);
  const { id } = await a.store.assets.upload(pic, { type: 'image/jpeg' });
  await a.store.doc('photos/p1').set({ track: 'life', assetId: id, caption: 'Beach', when: '2021', size: 'auto', order: 1, createdAt: 1 });
  assert.equal(a.store.sync.status().pending, 2);
  await a.store.sync.syncNow();
  assert.equal(a.store.sync.status().pending, 0);
  assert.ok(gh.files.has('assets/' + id + '.jpg'), 'photo file in the data repo');
  assert.deepEqual([...gh.files.get('assets/' + id + '.jpg').bytes], [...await bytesOf(pic)]);
  assert.equal(gh.json('data.json').docs['photos/p1'].d.assetId, id);

  await b.store.sync.syncNow();
  assert.equal((await list(b.store, 'photos'))[0].assetId, id);
  const url = await b.store.assets.url(id);
  assert.deepEqual([...await bytesOf(b.urls.get(url))], [...await bytesOf(pic)]);
  const rawGet = gh.log.find(r => r.url.includes('assets/' + id) && r.method === 'GET');
  assert.match(rawGet.headers.Accept, /raw/);
  assert.ok(b.blobs.map.has(id), 'cached on device B');

  // Restart B with no network: the photo still shows from the cache.
  b.store.close();
  gh.offline = true;
  const b2 = await device(gh, { storage: b.storage, blobs: b.blobs });
  const url2 = await b2.store.assets.url(id);
  assert.ok(b2.urls.has(url2));
  gh.offline = false;

  // Delete on A: the doc, the file in the repo, and B's cached copy all go.
  await a.store.doc('photos/p1').delete();
  await a.store.assets.delete(id);
  await a.store.sync.syncNow();
  assert.ok(!gh.files.has('assets/' + id + '.jpg'), 'file removed from the data repo');
  assert.ok(gh.json('data.json').deleted['assets/' + id], 'asset tombstone synced');
  await b2.store.sync.syncNow();
  assert.deepEqual(await list(b2.store, 'photos'), []);
  assert.ok(!b2.blobs.map.has(id), 'B dropped its cached copy');
  await assert.rejects(b2.store.assets.url(id), { code: 'not_found' });
  a.store.close(); b2.store.close();
});

test('a photo added without a token uploads once a token is set; one deleted before upload never uploads', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  const keep = (await a.store.assets.upload(jpeg(1000, 1))).id;
  const drop = (await a.store.assets.upload(jpeg(1000, 2))).id;
  await a.store.assets.delete(drop);
  await a.store.sync.configure({ token: TOKEN });
  await a.store.sync.syncNow();
  assert.ok(gh.files.has('assets/' + keep + '.jpg'));
  assert.ok(!gh.files.has('assets/' + drop + '.jpg'));
  assert.equal(a.store.sync.status().pending, 0);
  a.store.close();
});

test('an upload interrupted after GitHub saved it is not uploaded twice', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  const { id } = await a.store.assets.upload(jpeg(1500, 3));
  // GitHub stored the file, but this device never heard back.
  const real = gh.fetch;
  let once = true;
  gh.fetch = async (url, init) => {
    if (once && init && init.method === 'PUT' && url.includes('/assets/')) { once = false; await real(url, { ...init }); throw new TypeError('connection reset'); }
    return real(url, init);
  };
  const a2 = await device(gh, { storage: a.storage, blobs: a.blobs });
  assert.equal((await a2.store.sync.syncNow()).state, 'offline');
  assert.ok(gh.files.has('assets/' + id + '.jpg'));
  assert.equal((await a2.store.sync.syncNow()).state, 'idle', 'the 422 for an existing file is treated as done');
  assert.equal(a2.store.sync.status().pending, 0);
  a.store.close(); a2.store.close();
});

test('url() for a photo missing everywhere rejects not_found; a corrupt remote file is not shown', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  await assert.rejects(a.store.assets.url('nothere'), { code: 'not_found' });
  gh.setText('assets/evil.jpg', '<svg onload=alert(1)>');
  await assert.rejects(a.store.assets.url('evil'), { code: 'not_found' });
  await assert.rejects(a.store.assets.url('../x'), { code: 'bad_id' });
  a.store.close();
});

test('a photo upload that hits a branch-level 409 is retried and succeeds', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  const { id } = await a.store.assets.upload(jpeg(1200, 5));
  gh.failNext.push({ method: 'PUT', pathIncludes: 'assets/', status: 409, body: { message: 'is at abc but expected def' } });
  const st = await a.store.sync.syncNow();
  assert.equal(st.state, 'idle', JSON.stringify(st));
  assert.equal(st.pending, 0);
  assert.ok(gh.files.has('assets/' + id + '.jpg'));
  assert.equal(gh.log.filter(r => r.method === 'PUT' && r.url.includes('/assets/')).length, 2);
  a.store.close();
});

test('a photo that fails to upload does not hold up the text, the other photos, or the next try', async () => {
  const gh = fakeGitHub();
  const a = await device(gh);
  await a.store.sync.configure({ token: TOKEN });
  const bad = (await a.store.assets.upload(jpeg(1200, 8))).id, good = (await a.store.assets.upload(jpeg(1300, 9))).id;
  await a.store.doc('events/x').set({ track: 'career', date: '2020-01', type: 'win', title: 'Text first', score: 1, story: '', reflection: '', lesson: '', people: '' });
  gh.failNext.push({ method: 'PUT', pathIncludes: 'assets/' + bad, status: 500 });
  const st = await a.store.sync.syncNow();
  assert.notEqual(st.state, 'idle');                                     // the failure is still reported
  assert.ok(gh.json('data.json').docs['events/x'], 'the text reached GitHub');
  assert.ok(gh.files.has('assets/' + good + '.jpg'), 'the other photo went up');
  assert.ok(!gh.files.has('assets/' + bad + '.jpg'));
  assert.equal((await a.store.sync.syncNow()).state, 'idle');
  assert.ok(gh.files.has('assets/' + bad + '.jpg'), 'tried again and saved');
  a.store.close();
});
