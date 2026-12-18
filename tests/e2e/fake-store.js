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
  const COLLECTIONS = ['events', 'photos', 'eras', 'journey'];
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
    function notify(path) {
      const col = path.split('/')[0];
      // Listeners are always called asynchronously.
      setTimeout(() => {
        (colListeners.get(col) || []).forEach(l => { try { l.next(collectionSnap(col)); } catch (e) { console.warn('listener threw', e); } });
        (docListeners.get(path) || []).forEach(l => { try { l.next(docSnap(path)); } catch (e) { console.warn('listener threw', e); } });
      }, 0);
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

    let syncStatus = { state: 'local', lastSyncedAt: null, pending: 0, error: null };
    const sync = {
      configure() {}, clear() {},
      status: () => Object.assign({}, syncStatus),
      onStatus(cb) { setTimeout(() => cb(Object.assign({}, syncStatus)), 0); return () => {}; },
      async syncNow() {},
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
    async function importAll(data, o) {
      const mode = (o && o.mode) || 'merge';
      if (mode === 'replace') { const keys = Array.from(docs.keys()); docs.clear(); keys.forEach(notify); }
      if (data && data.meta) { docs.set('journey/meta', copy(data.meta)); notify('journey/meta'); }
      ['events', 'photos', 'eras'].forEach(col => (data && data[col] || []).forEach(d => {
        const { id, ...rest } = d; if (!ID_RE.test(String(id))) return;
        docs.set(col + '/' + id, copy(rest)); notify(col + '/' + id);
      }));
    }

    return {
      collection: collectionRef,
      doc: docRef,
      assets, sync, exportAll, importAll,
      // Test helper: the raw document map.
      _docs: docs,
    };
  }

  root.createFakeStore = createFakeStore;
  if (typeof module !== 'undefined' && module.exports) module.exports = { createFakeStore };
})(typeof window !== 'undefined' ? window : globalThis);
