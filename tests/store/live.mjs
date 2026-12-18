// OPTIONAL manual check against the real data repo. Not part of `node --test tests/store`.
//
//   ALTITUDE_TOKEN=github_pat_... node tests/store/live.mjs            (bash)
//   $env:ALTITUDE_TOKEN='github_pat_...'; node tests/store/live.mjs    (PowerShell)
//
// Optional: ALTITUDE_REPO (default Vibe-coder-Milo/altitude-data).
// Everything happens under a fresh folder `_altitude-live-test-<time>/` in the repo, which is deleted at
// the end, even when a step fails. The real data.json and photos are never read or written.
// The token is read from the environment only and is never printed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AltitudeStore = require('../../store.js');

const TOKEN = process.env.ALTITUDE_TOKEN;
const REPO = process.env.ALTITUDE_REPO || 'Vibe-coder-Milo/altitude-data';
if (!TOKEN) { console.error('Set ALTITUDE_TOKEN to run this check.'); process.exit(2); }
const BASE = '_altitude-live-test-' + Date.now() + '/';

// Node's fetch, without the browser-only cache option, and refusing any host but api.github.com.
const fetchApi = (url, init = {}) => {
  if (!String(url).startsWith('https://api.github.com/')) throw new Error('Refusing to call ' + url);
  const { cache, ...rest } = init;
  return fetch(url, rest);
};
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const blobs = () => { const m = new Map(); return { get: async id => m.get(id) || null, put: async (id, b) => { m.set(id, b); }, delete: async id => { m.delete(id); } }; };
async function device() {
  const store = await AltitudeStore.open({ fetch: fetchApi, storage: mem(), blobs: blobs(), autoSync: false, basePath: BASE, repo: REPO,
    createObjectURL: () => 'blob:live', revokeObjectURL: () => {} });
  await store.sync.configure({ token: TOKEN, repo: REPO });
  return store;
}
const list = store => new Promise(res => { const u = store.collection('events').onSnapshot(s => { u(); res(s.docs.map(d => ({ id: d.id, ...d.data() }))); }); });
const step = async (name, fn) => { process.stdout.write('- ' + name + ' ... '); await fn(); console.log('ok'); };
const expectIdle = st => assert.equal(st.state, 'idle', 'sync state ' + st.state + ' (' + st.error + ')');

async function gh(method, path, body) {
  const res = await fetchApi('https://api.github.com/repos/' + REPO + path, {
    method, headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}
async function cleanup() {
  for (const dir of [BASE + 'assets', BASE.slice(0, -1)]) {
    const res = await gh('GET', '/contents/' + dir + '?ref=main');
    if (res.status === 404) continue;
    const items = await res.json();
    for (const f of Array.isArray(items) ? items : []) {
      if (f.type !== 'file' || !f.path.startsWith(BASE)) continue;   // never touch anything outside the test folder
      const del = await gh('DELETE', '/contents/' + f.path.split('/').map(encodeURIComponent).join('/'), { message: 'Remove Altitude live test file', sha: f.sha, branch: 'main' });
      if (!del.ok) console.warn('  could not delete', f.path, del.status);
    }
  }
}

const a = await device(), b = await device();
let failed = false;
try {
  await step('repo is reachable, private and writable', async () => expectIdle(await a.sync.syncNow()));
  await step('device A writes, device B receives', async () => {
    await a.doc('events/live-a').set({ track: 'career', date: '2020-01', type: 'win', title: 'Live test A', score: 2 });
    expectIdle(await a.sync.syncNow());
    expectIdle(await b.sync.syncNow());
    assert.deepEqual((await list(b)).map(e => e.id), ['live-a']);
  });
  await step('both devices write different docs at once (one 409 and retry expected)', async () => {
    await a.doc('events/live-a2').set({ track: 'life', date: '2021-01', type: 'travel', title: 'From A', score: 3 });
    await b.doc('events/live-b').set({ track: 'life', date: '2022-01', type: 'home', title: 'From B', score: 4 });
    const [sa, sb] = await Promise.all([a.sync.syncNow(), b.sync.syncNow()]);
    expectIdle(sa); expectIdle(sb);
    expectIdle(await a.sync.syncNow());
    assert.deepEqual((await list(a)).map(e => e.id), ['live-a', 'live-a2', 'live-b']);
  });
  await step('delete on A wins on B', async () => {
    await a.doc('events/live-a').delete();
    expectIdle(await a.sync.syncNow()); expectIdle(await b.sync.syncNow());
    assert.ok(!(await list(b)).some(e => e.id === 'live-a'));
  });
  await step('photo upload, fetch on B, delete', async () => {
    const bytes = new Uint8Array(5000).fill(9); bytes[0] = 0xFF; bytes[1] = 0xD8; bytes[2] = 0xFF;
    const { id } = await a.assets.upload(new Blob([bytes], { type: 'image/jpeg' }));
    await a.doc('photos/live-p').set({ track: 'life', assetId: id, caption: 'test', when: '', size: 'auto', order: 1 });
    expectIdle(await a.sync.syncNow()); expectIdle(await b.sync.syncNow());
    assert.equal(await b.assets.url(id), 'blob:live');
    await a.doc('photos/live-p').delete(); await a.assets.delete(id);
    expectIdle(await a.sync.syncNow());
    const res = await gh('GET', '/contents/' + BASE + 'assets/' + id + '.jpg?ref=main');
    assert.equal(res.status, 404, 'photo file removed from the repo');
  });
} catch (e) {
  failed = true;
  console.log('FAILED'); console.error(e && e.message);
} finally {
  a.close(); b.close();
  process.stdout.write('- cleaning up ' + BASE + ' ... ');
  try { await cleanup(); console.log('done'); } catch (e) { failed = true; console.log('FAILED: ' + (e && e.message) + ' (delete the folder by hand)'); }
}
process.exit(failed ? 1 : 0);
