// Test doubles for store.js: an in-memory GitHub Contents API, storage, a blob cache and page events.
// Only Node built-ins are used.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
export const AltitudeStore = require('../../store.js');

export const TOKEN = 'github_pat_TESTONLY_0123456789abcdefABCDEF';
export const REPO = 'Vibe-coder-Milo/altitude-data';

const gitSha = bytes => createHash('sha1').update(Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), Buffer.from(bytes)])).digest('hex');
const b64 = bytes => Buffer.from(bytes).toString('base64').replace(/(.{60})/g, '$1\n'); // GitHub wraps base64 lines
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// In-memory GitHub. files: path -> {sha, bytes}. Fine-grained knobs for failure cases.
export function fakeGitHub(opts = {}) {
  const gh = {
    token: opts.token || TOKEN,
    repo: opts.repo || REPO,
    private: opts.private !== false,
    push: opts.push !== false,
    files: new Map(),
    log: [],                 // every request: {url, method, headers, body}
    offline: false,
    largeThreshold: 1024 * 1024, // above this the Contents API leaves content out (like GitHub's 1 MB rule)
    rateLimited: false,
    failNext: [],            // [{method?, pathIncludes?, status, body?, headers?}]
    beforePut: null,         // async (path) => void, to simulate another device writing first
    putCount: 0,
  };
  gh.setText = (path, text) => { const bytes = new TextEncoder().encode(text); gh.files.set(path, { sha: gitSha(bytes), bytes }); };
  gh.text = path => { const f = gh.files.get(path); return f ? new TextDecoder().decode(f.bytes) : null; };
  gh.json = path => { const t = gh.text(path); return t == null ? null : JSON.parse(t); };
  gh.fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const headers = init.headers || {};
    gh.log.push({ url, method, headers: { ...headers }, body: init.body || null });
    if (gh.offline) throw new TypeError('fetch failed');
    if (!String(url).startsWith('https://api.github.com/')) throw new Error('Test fake: unexpected host ' + url);
    if (headers.Authorization !== 'Bearer ' + gh.token) return json(401, { message: 'Bad credentials' });
    if (gh.rateLimited) return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 30) });
    const u = new URL(url);
    const idx = gh.failNext.findIndex(f => (!f.method || f.method === method) && (!f.pathIncludes || u.pathname.includes(f.pathIncludes)));
    if (idx >= 0) { const f = gh.failNext.splice(idx, 1)[0]; return json(f.status, f.body || { message: 'fail' }, f.headers || {}); }

    const prefix = '/repos/' + gh.repo;
    if (!u.pathname.startsWith(prefix)) return json(404, { message: 'Not Found' });
    const rest = u.pathname.slice(prefix.length);
    if (rest === '' && method === 'GET') return json(200, { full_name: gh.repo, private: gh.private, permissions: { push: gh.push, pull: true }, default_branch: 'main' });

    if (rest.startsWith('/git/blobs/') && method === 'GET') {
      const sha = rest.slice('/git/blobs/'.length);
      for (const f of gh.files.values()) if (f.sha === sha) return json(200, { sha, size: f.bytes.length, encoding: 'base64', content: b64(f.bytes) });
      return json(404, { message: 'Not Found' });
    }
    if (!rest.startsWith('/contents/')) return json(404, { message: 'Not Found' });
    const path = rest.slice('/contents/'.length).split('/').map(decodeURIComponent).join('/');
    const file = gh.files.get(path);
    const accept = headers.Accept || '';

    if (method === 'GET') {
      if (!file) return json(404, { message: 'Not Found' });
      if (accept.includes('raw')) return new Response(file.bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
      const large = file.bytes.length > gh.largeThreshold;
      return json(200, { type: 'file', name: path.split('/').pop(), path, sha: file.sha, size: file.bytes.length,
        encoding: large ? 'none' : 'base64', content: large ? '' : b64(file.bytes) });
    }
    const body = init.body ? JSON.parse(init.body) : {};
    if (method === 'PUT') {
      if (gh.beforePut) { const hook = gh.beforePut; await hook(path); }
      const cur = gh.files.get(path);
      if (cur && !body.sha) return json(422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
      if (cur && body.sha !== cur.sha) return json(409, { message: `${path} does not match ${body.sha}` });
      if (!cur && body.sha) return json(409, { message: `${path} does not match ${body.sha}` });
      const bytes = new Uint8Array(Buffer.from(body.content || '', 'base64'));
      const sha = gitSha(bytes);
      gh.files.set(path, { sha, bytes });
      gh.putCount++;
      return json(cur ? 200 : 201, { content: { path, sha, size: bytes.length }, commit: { sha: 'c'.repeat(40) } });
    }
    if (method === 'DELETE') {
      if (!file) return json(404, { message: 'Not Found' });
      if (body.sha !== file.sha) return json(409, { message: 'sha does not match' });
      gh.files.delete(path);
      return json(200, { content: null, commit: {} });
    }
    return json(405, { message: 'Method not allowed' });
  };
  return gh;
}

// Synchronous localStorage-like storage, shareable between "restarts" and tabs.
export function memStorage() {
  const m = new Map();
  return {
    map: m,
    failWrites: false,
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { if (this.failWrites) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
    dump() { return [...m.entries()].map(([k, v]) => k + '=' + v).join('\n'); },
  };
}

export function memBlobs() {
  const m = new Map();
  return { map: m, async get(id) { return m.get(id) || null; }, async put(id, b) { m.set(id, b); }, async delete(id) { m.delete(id); } };
}

export function fakeEvents() {
  const subs = new Map();
  return {
    listen(name, cb) { if (!subs.has(name)) subs.set(name, new Set()); subs.get(name).add(cb); return () => subs.get(name).delete(cb); },
    emit(name, arg) { (subs.get(name) || []).forEach(cb => cb(arg)); },
  };
}

let urlSeq = 0;
// One simulated device. Pass the same `storage` again to simulate closing and reopening the app.
export async function device(gh, extra = {}) {
  const storage = extra.storage || memStorage();
  const blobs = extra.blobs || memBlobs();
  const events = extra.events || fakeEvents();
  const urls = new Map();
  let online = true;
  const store = await AltitudeStore.open({
    fetch: gh ? gh.fetch : async () => { throw new TypeError('no network in this test'); },
    storage, blobs,
    autoSync: false,
    retryBaseMs: 1,
    listen: events.listen,
    isOnline: () => online,
    createObjectURL: b => { const u = 'blob:test/' + (++urlSeq); urls.set(u, b); return u; },
    revokeObjectURL: u => urls.delete(u),
    ...extra.options,
  });
  return { store, storage, blobs, events, urls, setOnline(v) { online = v; } };
}

export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// Collects snapshots from a collection listener.
export function watch(store, coll) {
  const snaps = [];
  const unsub = store.collection(coll).onSnapshot(s => snaps.push(s.docs.map(d => ({ id: d.id, ...d.data() }))));
  return { snaps, unsub, last: () => snaps[snaps.length - 1] };
}

export async function getDoc(store, path) {
  return new Promise((resolve, reject) => {
    const unsub = store.doc(path).onSnapshot(s => { unsub(); resolve(s.exists ? s.data() : null); }, reject);
  });
}

export async function list(store, coll) {
  return new Promise(resolve => {
    const unsub = store.collection(coll).onSnapshot(s => { unsub(); resolve(s.docs.map(d => ({ id: d.id, ...d.data() }))); });
  });
}

// A tiny but valid-looking JPEG (magic bytes FF D8 FF) of a given size.
export function jpeg(size = 2048, fill = 7) {
  const b = new Uint8Array(size).fill(fill);
  b[0] = 0xFF; b[1] = 0xD8; b[2] = 0xFF; b[3] = 0xE0;
  return new Blob([b], { type: 'image/jpeg' });
}

export function remoteFile(docs = {}, deleted = {}, extra = {}) {
  return JSON.stringify({ ...extra, format: 'altitude-data', version: 1, docs, deleted });
}
