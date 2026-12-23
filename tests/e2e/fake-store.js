/* In-memory implementation of docs/store-contract.md, for tests.
 *
 * Plain script (no imports) so it can be injected into the page with addInitScript.
 * In the browser it defines `window.createFakeStore`. In Node it is also usable via
 * `module.exports` (CommonJS) if ever needed.
 *
 *   const store = createFakeStore({ seed: { events: [...], photos: [...], meta: {...} } });
 *
 * Note: the store is a factory so the same fake can be reused when the page switches to
 * `window.AltitudeStore` (see tests/README.md).
 */
(function (root) {
  function err(code, message) { const e = new Error(message || code); e.code = code; return e; }
  const ID_RE = /^[A-Za-z0-9_-]+$/;
  const COLLECTIONS = ['events', 'photos', 'eras', 'journey', 'money'];
  const copy = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  function createFakeStore(opts) {
    opts = opts || {};
    const docs = new Map();          // 'events/abc' -> plain object
    const colListeners = new Map();  // collection -> Set<{next, error}>
    const docListeners = new Map();  // path -> Set<{next, error}>
    const blobs = new Map();         // asset id -> Blob
    const urls = new Map();          // asset id -> object URL
    let assetSeq = 0;

    function parsePath(path) {
      const parts = String(path).split('/');
      if (parts.length !== 2 || !COLLECTIONS.includes(parts[0])) throw err('bad_path', 'Bad path: ' + path);
      if (!ID_RE.test(parts[1])) throw err('bad_id', 'Bad id: ' + parts[1]);
      return { col: parts[0], id: parts[1] };
    }
    const collectionSnap = col => {
      const out = [];
      docs.forEach((data, path) => {
        const [c, id] = path.split('/');
        if (c === col) out.push({ id, data: () => copy(data) });
      });
      return { docs: out };
    };
    const docSnap = path => {
      const has = docs.has(path);
      return { exists: has, id: path.split('/')[1], data: () => (has ? copy(docs.get(path)) : undefined) };
    };
    // Like the real store: after a change the listeners are called straight away, before the write's promise resolves.
    // (Only the first call after subscribing is asynchronous.)
    function notify(path) {
      const col = path.split('/')[0];
      Array.from(colListeners.get(col) || []).forEach(l => { try { l.next(collectionSnap(col)); } catch (e) { console.warn('listener threw', e); } });
      Array.from(docListeners.get(path) || []).forEach(l => { try { l.next(docSnap(path)); } catch (e) { console.warn('listener threw', e); } });
    }
    function subscribe(map, key, makeSnap, next, error) {
      const l = { next, error };
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(l);
      setTimeout(() => { if (map.get(key).has(l)) { try { next(makeSnap()); } catch (e) { console.warn('listener threw', e); } } }, 0);
      return () => map.get(key).delete(l);
    }

    function docRef(path) {
      const { col } = parsePath(path);
      return {
        onSnapshot(next, error) { return subscribe(docListeners, path, () => docSnap(path), next, error); },
        async set(obj) { docs.set(path, Object.assign({}, copy(obj), { updatedAt: (obj && obj.updatedAt) || Date.now() })); notify(path); },
        async update(partial) {
          if (!docs.has(path)) throw err('not_found', 'No such doc: ' + path);
          docs.set(path, Object.assign({}, docs.get(path), copy(partial))); notify(path);
        },
        async delete() { docs.delete(path); notify(path); },
        _col: col,
      };
    }
    function collectionRef(name) {
      if (!COLLECTIONS.includes(name)) throw err('bad_path', 'Bad collection: ' + name);
      return { onSnapshot(next, error) { return subscribe(colListeners, name, () => collectionSnap(name), next, error); } };
    }

    const assets = {
      async upload(blob, o) {
        const type = (o && o.type) || blob.type || '';
        if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) throw err('unsupported_type');
        if (blob.size > 10 * 1024 * 1024) throw err('too_large');
        const id = 'a' + (++assetSeq).toString(36) + Math.random().toString(36).slice(2, 8);
        blobs.set(id, blob);
        return { id };
      },
      async file(id) { if (!blobs.has(id)) throw err('not_found'); return blobs.get(id); },
      async delete(id) { blobs.delete(id); const u = urls.get(id); if (u) { URL.revokeObjectURL(u); urls.delete(id); } },
      async url(id) {
        if (!blobs.has(id)) throw err('not_found');
        if (!urls.has(id)) urls.set(id, URL.createObjectURL(blobs.get(id)));
        return urls.get(id);
      },
      // Test helpers (not part of the contract).
      _blob: id => blobs.get(id),
      _ids: () => Array.from(blobs.keys()),
    };

    // Sync: a small state machine that behaves like the real one for the page's purposes. The token is only ever
    // kept in this closure; status() gives out its last 4 characters. Tests drive it with _sync.set({...}).
    const DEFAULT_REPO = 'Vibe-coder-Milo/altitude-data';
    let syncStatus = { state: 'local', lastSyncedAt: null, pending: 0, error: null };
    let token = null, conflictLog = [];
    const syncSubs = new Set();
    const statusNow = () => Object.assign({}, syncStatus, { repo: DEFAULT_REPO, tokenHint: token ? token.slice(-4) : null });
    function setSync(patch) {
      const next = Object.assign({}, syncStatus, patch);
      if (!token) { next.state = 'local'; next.error = null; }
      if (JSON.stringify(next) === JSON.stringify(syncStatus)) return;
      syncStatus = next;
      Array.from(syncSubs).forEach(cb => { try { cb(statusNow()); } catch (e) { console.warn('status listener threw', e); } });
    }
    const sync = {
      async configure(o) {
        const t = o && typeof o.token === 'string' ? o.token.trim() : '';
        if (!/^[A-Za-z0-9_]{20,255}$/.test(t)) throw err('bad_token', 'That does not look like a GitHub token');
        token = t; setSync({ state: 'idle', error: null });
      },
      async clear() { token = null; setSync({ state: 'local', error: null }); },
      status: statusNow,
      onStatus(cb) {
        if (typeof cb !== 'function') return () => {};
        syncSubs.add(cb); setTimeout(() => { if (syncSubs.has(cb)) cb(statusNow()); }, 0);
        return () => syncSubs.delete(cb);
      },
      async syncNow() { if (token) setSync({ state: 'idle', error: null, pending: 0, lastSyncedAt: Date.now() }); return statusNow(); },
      conflicts: () => copy(conflictLog),
      // Test helpers (not part of the contract).
      _set: patch => setSync(patch),
      _setConflicts: list => { conflictLog = copy(list); },
      _hasToken: () => token !== null,
      _tokenSeenAnywhere: () => token,
    };

    function seedAll(seed) {
      seed = seed || {};
      (seed.events || []).forEach(e => { const { id, ...rest } = e; docs.set('events/' + id, copy(rest)); });
      (seed.photos || []).forEach(p => { const { id, ...rest } = p; docs.set('photos/' + id, copy(rest)); });
      (seed.eras || []).forEach(p => { const { id, ...rest } = p; docs.set('eras/' + id, copy(rest)); });
      if (seed.meta) docs.set('journey/meta', copy(seed.meta));
    }
    seedAll(opts.seed);

    function exportAll() {
      const list = col => collectionSnap(col).docs.map(d => Object.assign({ id: d.id }, d.data()));
      const m = docs.get('journey/meta');
      return { version: 1, exportedAt: new Date().toISOString(), meta: m ? copy(m) : {}, events: list('events'), photos: list('photos'), eras: list('eras') };
    }
    // Same results as the real store: {imported, skipped}; anything that is not a plain object is rejected with 'invalid'.
    async function importAll(data, o) {
      const mode = (o && o.mode) || 'merge';
      if (mode !== 'merge' && mode !== 'replace') throw err('invalid', 'mode must be merge or replace');
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw err('invalid', 'Not an Altitude backup');
      if (!['events', 'photos', 'eras', 'meta'].some(k => data[k] !== undefined)) throw err('invalid', 'Not an Altitude backup');
      let imported = 0, skipped = 0;
      const incoming = new Set();
      const put = (path, obj) => {
        const prev = docs.get(path);
        if (mode === 'merge' && prev && JSON.stringify(prev) === JSON.stringify(obj)) return;
        docs.set(path, copy(obj)); incoming.add(path); imported++; notify(path);
      };
      if (data.meta && typeof data.meta === 'object') put('journey/meta', data.meta);
      ['events', 'photos', 'eras'].forEach(col => {
        if (data[col] === undefined) return;
        if (!Array.isArray(data[col])) { skipped++; return; }
        data[col].forEach(d => {
          if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !ID_RE.test(d.id)) { skipped++; return; }
          const { id, ...rest } = d; incoming.add(col + '/' + id); put(col + '/' + id, rest);
        });
      });
      if (mode === 'replace') {
        Array.from(docs.keys()).forEach(p => { if (!incoming.has(p) && p !== 'journey/meta') { docs.delete(p); notify(p); } });
      }
      return { imported, skipped };
    }

    return {
      collection: collectionRef,
      doc: docRef,
      assets, sync, exportAll, importAll,
      // Same as the real store's close(): nothing to stop here.
      close() {},
      // Test helper: the raw document map.
      _docs: docs,
    };
  }

  root.createFakeStore = createFakeStore;
  if (typeof module !== 'undefined' && module.exports) module.exports = { createFakeStore };
})(typeof window !== 'undefined' ? window : globalThis);
