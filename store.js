/* Altitude data layer. Implements docs/store-contract.md; the sync design is in docs/sync-design.md.
 *
 * A local copy lives on the device (localStorage for documents, IndexedDB for photo bytes). When a GitHub
 * token is configured, it syncs with a private repo through the REST Contents API:
 *   <base>data.json          every document and tombstone, one file (one request to load)
 *   <base>assets/<id>.jpg    one file per photo
 *
 * Classic script: in a browser it defines window.AltitudeStore; under Node it is module.exports.
 * No dependencies. Every environment piece can be injected through open(options) for tests.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.AltitudeStore = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ---------- constants ---------- */
  var API = 'https://api.github.com';
  var DEFAULT_REPO = 'Vibe-coder-Milo/altitude-data';
  var STATE_KEY = 'altitude-store-v1';        // documents, tombstones, pending marks (never the token)
  var TOKEN_KEY = 'altitude-sync-token-v1';   // {token, repo}: this device only
  var FORMAT = 'altitude-data';
  var FORMAT_VERSION = 1;
  var EXPORT_VERSION = 1;

  var ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
  var COLL_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
  var FIELD_RE = /^[A-Za-z0-9_$.-]{1,64}$/;
  var DATE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  var TYPE_RE = /^[a-z][a-z0-9_]{0,31}$/;
  var REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
  var BRANCH_RE = /^[A-Za-z0-9._-]{1,100}$/;
  var BASE_RE = /^(?:[A-Za-z0-9_-]{1,80}\/){0,4}$/;
  var TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;
  var SHA_RE = /^[0-9a-f]{40,64}$/;

  var MAX_ASSET = 10 * 1024 * 1024;
  var MAX_DOC = 64 * 1024;           // bytes of JSON per document
  var MAX_DOCS = 20000;              // entries (docs + tombstones) accepted from one file
  var MAX_STR = 20000;               // generic string field
  var MAX_CONFLICTS = 50;
  var RESERVED = 'assets';           // tombstones of photo files live under assets/<id>

  var TRACKS = ['career', 'life'];
  var SIZES = ['auto', 'large', 'wide', 'tall', 'small'];
  var EVENT_TYPES = ['promotion', 'hipo_in', 'hipo_out', 'role', 'rating_up', 'rating_down', 'win', 'setback',
    'home', 'car', 'family', 'travel', 'learning', 'milestone'];

  /* ---------- small helpers ---------- */
  function err(code, message, extra) {
    var e = new Error(message || code); e.code = code;
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }
  function isPlain(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    var p = Object.getPrototypeOf(v); return p === Object.prototype || p === null;
  }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    return JSON.stringify(v);
  }
  function okField(k) { return FIELD_RE.test(k) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype'; }
  function finiteNum(v) { return typeof v === 'number' && isFinite(v); }
  function utf8(s) { return new TextEncoder().encode(s); }
  function unutf8(b) { return new TextDecoder().decode(b); }
  function bytesToB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function isJpeg(b) { return b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF; }
  function randomId(n) {
    var abc = 'abcdefghijklmnopqrstuvwxyz0123456789', out = '', bytes = new Uint8Array(n);
    var c = typeof crypto !== 'undefined' && crypto && crypto.getRandomValues ? crypto : null;
    if (c) c.getRandomValues(bytes); else for (var i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < n; j++) out += abc[bytes[j] % abc.length];
    return out;
  }
  function parsePath(path, allowReserved) {
    if (typeof path !== 'string') return null;
    var parts = path.split('/');
    if (parts.length !== 2 || !COLL_RE.test(parts[0]) || !ID_RE.test(parts[1])) return null;
    if (parts[0] === RESERVED && !allowReserved) return null;
    return { path: path, coll: parts[0], id: parts[1] };
  }
  function collOf(path) { return path.slice(0, path.indexOf('/')); }

  /* ---------- validation ---------- */
  // Generic JSON value check: strings capped, numbers finite, depth and size limited, safe keys only.
  function cleanValue(v, depth) {
    if (v === null) return null;
    var t = typeof v;
    if (t === 'string') return v.length <= MAX_STR ? v : v.slice(0, MAX_STR);
    if (t === 'number') return isFinite(v) ? v : undefined;
    if (t === 'boolean') return v;
    if (depth > 4) return undefined;
    if (Array.isArray(v)) {
      var arr = [];
      for (var i = 0; i < v.length && i < 500; i++) { var c = cleanValue(v[i], depth + 1); if (c !== undefined) arr.push(c); }
      return arr;
    }
    if (isPlain(v)) {
      var o = {};
      Object.keys(v).forEach(function (k) { if (!okField(k)) return; var c2 = cleanValue(v[k], depth + 1); if (c2 !== undefined) o[k] = c2; });
      return o;
    }
    return undefined;
  }
  function str(v, max) {
    if (typeof v === 'string') return v.length <= max ? v : v.slice(0, max);
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return '';
  }
  function fixTime(o, k) { if (own(o, k) && !(finiteNum(o[k]) && o[k] >= 0)) delete o[k]; }
  function enumOr(v, list, dflt) { return list.indexOf(v) >= 0 ? v : dflt; }

  // Known fields are repaired to the right kind; unknown fields are kept if they are plain JSON.
  var SPECS = {
    events: function (o) {
      if (own(o, 'track')) o.track = enumOr(o.track, TRACKS, 'career');
      if (own(o, 'date')) o.date = typeof o.date === 'string' && DATE_RE.test(o.date) ? o.date : '';
      // Known types, or a safe token so a newer page's new type survives an older device (the page shows unknown types as 'win').
      if (own(o, 'type')) o.type = typeof o.type === 'string' && (EVENT_TYPES.indexOf(o.type) >= 0 || TYPE_RE.test(o.type)) ? o.type : 'win';
      if (own(o, 'title')) o.title = str(o.title, 200);
      ['story', 'reflection', 'lesson', 'people'].forEach(function (k) { if (own(o, k)) o[k] = str(o[k], 10000); });
      if (own(o, 'score')) { var s = Math.round(Number(o.score)); if (!isFinite(s)) s = 0; o.score = Math.max(-5, Math.min(5, s)); }
      if (own(o, 'sample')) o.sample = o.sample === true;
      if (own(o, 'private')) o.private = !!o.private;     // hidden when sharing; any odd value counts as hidden
      fixTime(o, 'privateAt'); if (!o.privateAt) delete o.privateAt;   // 0 means the same as missing: keep one form
      fixTime(o, 'createdAt'); fixTime(o, 'updatedAt');
    },
    photos: function (o) {
      if (own(o, 'track')) o.track = enumOr(o.track, TRACKS, 'career');
      if (own(o, 'assetId')) o.assetId = typeof o.assetId === 'string' && ID_RE.test(o.assetId) ? o.assetId : '';
      if (own(o, 'caption')) o.caption = str(o.caption, 1000);
      if (own(o, 'when')) o.when = str(o.when, 100);
      if (own(o, 'size')) o.size = enumOr(o.size, SIZES, 'auto');
      if (own(o, 'order')) { var n = Number(o.order); o.order = isFinite(n) ? n : 0; }
      // Inline pictures (static snapshot only) must be data:image URIs; anything else could load an outside URL.
      if (own(o, 'data') && !(typeof o.data === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]*$/.test(o.data))) delete o.data;
      fixTime(o, 'createdAt'); fixTime(o, 'updatedAt');
    },
    journey: function (o) {
      if (own(o, 'title')) o.title = str(o.title, 200);
      if (own(o, 'subtitle')) o.subtitle = str(o.subtitle, 2000);
      fixTime(o, 'updatedAt');
    }
  };
  // Returns a repaired copy, or null when the doc must be dropped.
  function cleanDoc(coll, id, data) {
    if (!COLL_RE.test(coll) || coll === RESERVED || !ID_RE.test(id) || !isPlain(data)) return null;
    var o = {};
    Object.keys(data).forEach(function (k) {
      if (!okField(k) || k === 'id') return;
      var c = cleanValue(data[k], 1); if (c !== undefined) o[k] = c;
    });
    if (SPECS[coll]) SPECS[coll](o);
    if (JSON.stringify(o).length > MAX_DOC) return null;
    return o;
  }

  /* ---------- entries and merge ----------
   * A doc entry is {u, d, r?}: u = store time of the last write, d = the fields, r = the time of a delete this
   * write knowingly undid. A tombstone is {u, x:1}: u = time of the delete. Entries are never mutated. */
  function cleanEntry(path, e) {
    var pp = parsePath(path, true);
    if (!pp || !isPlain(e) || !finiteNum(e.u) || e.u <= 0) return null;
    if (e.x) return { u: e.u, x: 1 };
    if (pp.coll === RESERVED) return null;
    var d = cleanDoc(pp.coll, pp.id, e.d); if (!d) return null;
    var out = { u: e.u, d: d };
    if (finiteNum(e.r) && e.r > 0) out.r = e.r;
    return out;
  }
  function sameEntry(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.u === b.u && !!a.x === !!b.x && (a.r || 0) === (b.r || 0) && (a.x || stable(a.d) === stable(b.d));
  }
  /* "Hide when sharing" (private, privateAt) is merged on its own: the latest flip of the switch wins, whichever
   * edit of the rest wins. So a device that had not seen the flip cannot un-hide a moment by editing it. A tie
   * counts as hidden. Returns d itself when nothing changes. */
  function withPrivacy(d, other) {
    var at = d.privateAt || 0, oat = other.privateAt || 0;
    if (oat < at || (oat === at && (!other.private || d.private))) return d;
    var out = Object.assign({}, d);
    ['private', 'privateAt'].forEach(function (k) { if (own(other, k)) out[k] = other[k]; else delete out[k]; });
    return out;
  }
  function rest(d) { var c = Object.assign({}, d); delete c.private; delete c.privateAt; return c; }
  // Of two live entries, the one whose fields win. Ties resolve the same way on every device.
  function laterOf(a, b) {
    if (a.u !== b.u) return a.u > b.u ? a : b;
    var x = stable(rest(a.d)), y = stable(rest(b.d));
    if (x === y) { x = stable(a.d); y = stable(b.d); }
    return x >= y ? a : b;
  }
  // Per document: the later write wins; a delete beats every edit that had not seen it.
  function mergeEntry(a, b) {
    if (!a) return b; if (!b) return a;
    if (a.x && b.x) return a.u >= b.u ? a : b;
    if (a.x || b.x) { var t = a.x ? a : b, d = a.x ? b : a; return (d.r || 0) >= t.u ? d : t; }
    var w = laterOf(a, b), d2 = withPrivacy(w.d, w === a ? b.d : a.d);
    var r = Math.max(a.r || 0, b.r || 0);
    if (d2 === w.d && (w.r || 0) === r) return w;
    return r ? { u: w.u, d: d2, r: r } : { u: w.u, d: d2 };
  }
  // What the person wrote: without the store's time and the hide switch, which is merged on its own.
  function content(d) { var c = rest(d); delete c.updatedAt; return stable(c); }

  /* ---------- remote file ---------- */
  function parseRemote(text) {
    var obj;
    try { obj = JSON.parse(text); } catch (e) { throw err('remote_corrupt', 'data.json is not valid JSON'); }
    if (!isPlain(obj) || obj.format !== FORMAT) throw err('remote_corrupt', 'data.json is not an Altitude data file');
    if (!finiteNum(obj.version) || obj.version > FORMAT_VERSION) throw err('remote_newer', 'data.json was written by a newer version of Altitude');
    var entries = {}, n = 0;
    var docs = isPlain(obj.docs) ? obj.docs : {}, dels = isPlain(obj.deleted) ? obj.deleted : {};
    /* What this version cannot read, or reads only in part (a newer version may allow more), is kept exactly as it came,
       so writing the file back never drops or shortens it. raw: path -> entry as written; keep: entries not read at all. */
    var raw = {}, keep = { docs: {}, deleted: {} };
    Object.keys(docs).forEach(function (p) {
      var e = n < MAX_DOCS ? cleanEntry(p, docs[p]) : null;
      if (!e || e.x) { if (!own(dels, p) && okPath(p)) keep.docs[p] = docs[p]; return; }
      entries[p] = e; n++;
      if (stable(e) !== stable(docs[p])) raw[p] = docs[p];
    });
    Object.keys(dels).forEach(function (p) {
      var e = n < MAX_DOCS || entries[p] ? cleanEntry(p, { u: dels[p], x: 1 }) : null;
      if (!e) { if (okPath(p) && !entries[p]) keep.deleted[p] = dels[p]; return; }
      if (!entries[p]) n++;
      else delete raw[p];
      entries[p] = mergeEntry(entries[p], e);
    });
    var extra = {};
    Object.keys(obj).forEach(function (k) {
      if (['format', 'version', 'updatedAt', 'docs', 'deleted'].indexOf(k) >= 0 || !okField(k)) return;
      var c = cleanValue(obj[k], 1); if (c !== undefined) extra[k] = c;
    });
    return { entries: entries, extra: extra, raw: raw, keep: keep };
  }
  // A key that is safe to write back into the file as it is.
  function okPath(p) { return typeof p === 'string' && p.length <= 200 && /^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(p) && p.indexOf('..') < 0; }
  /* entries: what this device knows. remote (optional): the file it read, whose unread and partly read entries go back unchanged. */
  function serialize(entries, extra, nowMs, remote) {
    var out = {};
    Object.keys(extra || {}).forEach(function (k) { out[k] = extra[k]; });
    out.format = FORMAT; out.version = FORMAT_VERSION; out.updatedAt = new Date(nowMs).toISOString();
    out.docs = {}; out.deleted = {};
    var kd = remote && remote.keep ? remote.keep : { docs: {}, deleted: {} }, raw = remote && remote.raw || {}, R = remote && remote.entries || {};
    var paths = Object.keys(entries);
    Object.keys(kd.docs).concat(Object.keys(kd.deleted)).forEach(function (p) { if (!own(entries, p) && paths.indexOf(p) < 0) paths.push(p); });
    paths.sort().forEach(function (p) {
      var e = entries[p];
      var k = own(kd.docs, p) ? kd.docs[p] : null;
      if (!e || (k && isPlain(k) && finiteNum(k.u) && k.u > e.u)) {        // a newer write this version cannot read is never replaced
        if (k) out.docs[p] = k; else out.deleted[p] = kd.deleted[p];
        return;
      }
      if (e.x) out.deleted[p] = e.u;
      else if (own(raw, p) && R[p] && sameEntry(e, R[p])) out.docs[p] = raw[p];      // untouched here: as the other version wrote it
      else out.docs[p] = e.r ? { u: e.u, r: e.r, d: e.d } : { u: e.u, d: e.d };
    });
    return JSON.stringify(out, null, 1) + '\n';
  }

  /* ---------- local state ---------- */
  function emptyState() {
    return { v: 1, rev: '', clock: 0, entries: {}, dirty: {}, base: null, up: {}, rm: {}, extra: {}, conflicts: [], lastSyncedAt: null };
  }
  function loadState(raw) {
    var o = JSON.parse(raw);
    if (!isPlain(o) || o.v !== 1) throw new Error('unknown local state');
    var s = emptyState();
    s.rev = typeof o.rev === 'string' ? o.rev : '';
    s.clock = finiteNum(o.clock) ? o.clock : 0;
    if (isPlain(o.entries)) Object.keys(o.entries).forEach(function (p) { var e = cleanEntry(p, o.entries[p]); if (e) s.entries[p] = e; });
    if (isPlain(o.dirty)) Object.keys(o.dirty).forEach(function (p) { if (parsePath(p, true) && finiteNum(o.dirty[p])) s.dirty[p] = o.dirty[p]; });
    if (isPlain(o.base) && typeof o.base.key === 'string') {
      s.base = { key: o.base.key, sha: typeof o.base.sha === 'string' && SHA_RE.test(o.base.sha) ? o.base.sha : null, at: finiteNum(o.base.at) ? o.base.at : 0 };
    }
    if (isPlain(o.up)) Object.keys(o.up).forEach(function (id) { if (ID_RE.test(id) && isPlain(o.up[id])) s.up[id] = { size: Number(o.up[id].size) || 0, at: Number(o.up[id].at) || 0 }; });
    if (isPlain(o.rm)) Object.keys(o.rm).forEach(function (id) { if (ID_RE.test(id) && finiteNum(o.rm[id])) s.rm[id] = o.rm[id]; });
    var ex = cleanValue(o.extra, 1); if (isPlain(ex)) s.extra = ex;
    if (Array.isArray(o.conflicts)) s.conflicts = o.conflicts.filter(isPlain).slice(-MAX_CONFLICTS).map(function (c) { return cleanValue(c, 1); });
    s.lastSyncedAt = finiteNum(o.lastSyncedAt) ? o.lastSyncedAt : null;
    return s;
  }

  /* ---------- default environment ---------- */
  function memoryStorage() {
    var m = new Map();
    return { getItem: function (k) { return m.has(k) ? m.get(k) : null; }, setItem: function (k, v) { m.set(k, String(v)); }, removeItem: function (k) { m.delete(k); } };
  }
  function memoryBlobs() {
    var m = new Map();
    return { get: function (id) { return Promise.resolve(m.get(id) || null); }, put: function (id, b) { m.set(id, b); return Promise.resolve(); }, delete: function (id) { m.delete(id); return Promise.resolve(); } };
  }
  // Photo bytes in IndexedDB, stored as ArrayBuffers (most reliable across Safari versions).
  function idbBlobs(idb) {
    var fallback = memoryBlobs(), dbp = null;
    function db() {
      if (!dbp) dbp = new Promise(function (res, rej) {
        var rq; try { rq = idb.open('altitude-assets', 1); } catch (e) { rej(e); return; }
        rq.onupgradeneeded = function () { rq.result.createObjectStore('blobs'); };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { rej(rq.error); };
        rq.onblocked = function () { rej(new Error('blocked')); };
      });
      return dbp;
    }
    function run(mode, fn) {
      return db().then(function (d) {
        return new Promise(function (res, rej) {
          var t = d.transaction('blobs', mode), rq = fn(t.objectStore('blobs'));
          t.oncomplete = function () { res(rq ? rq.result : undefined); };
          t.onerror = function () { rej(t.error); }; t.onabort = function () { rej(t.error || new Error('abort')); };
        });
      });
    }
    return {
      get: function (id) {
        return run('readonly', function (s) { return s.get(id); }).then(function (v) {
          return v && v.buf ? new Blob([v.buf], { type: v.type || 'image/jpeg' }) : null;
        }, function () { return fallback.get(id); });
      },
      put: function (id, blob) {
        return blob.arrayBuffer().then(function (buf) {
          return run('readwrite', function (s) { return s.put({ type: blob.type, buf: buf }, id); }).then(function () {}, function () { return fallback.put(id, blob); });
        });
      },
      delete: function (id) {
        fallback.delete(id);
        return run('readwrite', function (s) { return s.delete(id); }).then(function () {}, function () {});
      }
    };
  }
  function makeEnv(o, g) {
    var env = {};
    env.fetch = o.fetch || (g && g.fetch ? g.fetch.bind(g) : (typeof fetch === 'function' ? fetch : null));
    var ls = null;
    if (!o.storage && g) { try { ls = g.localStorage; ls.getItem(STATE_KEY); } catch (e) { ls = null; } }
    env.storage = o.storage || ls || memoryStorage();
    env.blobs = o.blobs || (g && g.indexedDB ? idbBlobs(g.indexedDB) : memoryBlobs());
    env.now = o.now || function () { return Date.now(); };
    env.setTimeout = o.setTimeout || function (f, ms) { return setTimeout(f, ms); };
    env.clearTimeout = o.clearTimeout || function (t) { clearTimeout(t); };
    env.createObjectURL = o.createObjectURL || (typeof URL !== 'undefined' && URL.createObjectURL ? function (b) { return URL.createObjectURL(b); } : null);
    env.revokeObjectURL = o.revokeObjectURL || (typeof URL !== 'undefined' && URL.revokeObjectURL ? function (u) { URL.revokeObjectURL(u); } : function () {});
    env.isVisible = o.isVisible || function () { return !(g && g.document && g.document.visibilityState === 'hidden'); };
    env.isOnline = o.isOnline || function () { return !(g && g.navigator && g.navigator.onLine === false); };
    // listen(name, cb) -> unsubscribe. Names: 'visible', 'online', 'storage' (cb(key)).
    env.listen = o.listen || function (name, cb) {
      if (!g || !g.addEventListener) return function () {};
      var target = g, type = name, h;
      if (name === 'visible') { target = g.document; type = 'visibilitychange'; h = function () { if (g.document.visibilityState === 'visible') cb(); }; }
      else if (name === 'online') h = function () { cb(); };
      else if (name === 'storage') h = function (e) { cb(e && e.key); };
      else return function () {};
      target.addEventListener(type, h);
      return function () { target.removeEventListener(type, h); };
    };
    return env;
  }

  /* ---------- the store ---------- */
  async function open(options) {
    var o = options || {};
    var g = typeof window !== 'undefined' ? window : null;
    var env = makeEnv(o, g);
    if (g && !o.storage && g.navigator && g.navigator.storage && g.navigator.storage.persist) {
      try { g.navigator.storage.persist().catch(function () {}); } catch (e) {}   // ask the browser not to evict our data
    }
    var defaultRepo = REPO_RE.test(o.repo || '') ? o.repo : DEFAULT_REPO;
    var branch = BRANCH_RE.test(o.branch || '') ? o.branch : 'main';
    var basePath = typeof o.basePath === 'string' && BASE_RE.test(o.basePath) ? o.basePath : '';
    var autoSync = o.autoSync !== false;
    var debounceMs = finiteNum(o.debounceMs) ? o.debounceMs : 2000;
    var maxWaitMs = finiteNum(o.maxWaitMs) ? o.maxWaitMs : 20000;
    var pollMs = finiteNum(o.pollMs) ? o.pollMs : 60000;
    var retryBaseMs = finiteNum(o.retryBaseMs) ? o.retryBaseMs : 400;
    var timeoutMs = finiteNum(o.requestTimeoutMs) ? o.requestTimeoutMs : 30000;
    var stateKey = typeof o.storageKey === 'string' && o.storageKey ? o.storageKey : STATE_KEY;
    var tokenKey = typeof o.tokenKey === 'string' && o.tokenKey ? o.tokenKey : TOKEN_KEY;
    var log = typeof o.onLog === 'function' ? o.onLog : function () {};

    var S = emptyState();
    var lastRev = '';
    var cfg = null;                        // {token, repo}
    var colSubs = {}, docSubs = {}, statusSubs = [];
    var urls = {}, loadingUrls = {};
    var status = { state: 'local', lastSyncedAt: null, pending: 0, error: null };
    var running = null, again = false, failures = 0, repoOk = false, stopped = false, closed = false;
    var debounceTimer = null, debounceDue = 0, retryTimer = null, pollTimer = null;
    var unlisten = [];
    var chain = Promise.resolve();

    function queue(fn) { var p = chain.then(fn); chain = p.catch(function () {}); return p; }
    function cfgKey(c) { return c.repo + '#' + branch + '#' + basePath; }
    function tick(prev) {
      var t = Math.max(env.now(), (S.clock || 0) + 1, prev ? prev.u + 1 : 0);
      S.clock = t; return t;
    }
    function live(path) { var e = S.entries[path]; return e && !e.x ? e : null; }
    function pendingCount() { return Object.keys(S.dirty).length + Object.keys(S.up).length + Object.keys(S.rm).length; }

    /* status */
    // repo and tokenHint (the last 4 characters, or null) let the page say where it syncs without ever holding the token.
    function statusCopy() {
      return { state: status.state, lastSyncedAt: status.lastSyncedAt, pending: status.pending, error: status.error,
        repo: cfg ? cfg.repo : defaultRepo, tokenHint: cfg ? cfg.token.slice(-4) : null };
    }
    function setStatus(patch) {
      var next = Object.assign({}, status, patch, { pending: pendingCount(), lastSyncedAt: S.lastSyncedAt });
      if (!cfg) { next.state = 'local'; next.error = null; }
      if (stable(next) === stable(status)) return;
      status = next;
      statusSubs.slice().forEach(function (cb) { try { cb(statusCopy()); } catch (e) { log('status listener threw', e); } });
    }

    /* persistence: read-merge-write so two tabs on one device never overwrite each other */
    async function save() {
      var prevRev = S.rev; S.rev = randomId(12);
      try { await env.storage.setItem(stateKey, JSON.stringify(S)); }
      catch (e) { S.rev = prevRev; throw err('quota_or_state', 'Could not save on this device'); }
      lastRev = S.rev;
      setStatus({});
    }
    async function absorb() {
      var raw;
      try { raw = await env.storage.getItem(stateKey); } catch (e) { return null; }
      if (!raw) return null;
      var other;
      try { other = loadState(raw); } catch (e) { return null; }
      if (other.rev === lastRev) return null;
      lastRev = other.rev;
      var changed = {};
      Object.keys(other.entries).forEach(function (p) {
        var m = mergeEntry(S.entries[p], other.entries[p]);
        if (!sameEntry(m, S.entries[p])) { S.entries[p] = m; changed[collOf(p)] = 1; }
      });
      Object.keys(other.dirty).forEach(function (p) { S.dirty[p] = Math.max(S.dirty[p] || 0, other.dirty[p]); });
      if (other.base && (!S.base || other.base.at > S.base.at)) { S.base = other.base; S.extra = other.extra; }
      Object.keys(other.up).forEach(function (id) { if (!S.up[id]) S.up[id] = other.up[id]; });
      Object.keys(other.rm).forEach(function (id) { if (!S.rm[id]) S.rm[id] = other.rm[id]; });
      S.clock = Math.max(S.clock, other.clock);
      if (other.lastSyncedAt && (!S.lastSyncedAt || other.lastSyncedAt > S.lastSyncedAt)) S.lastSyncedAt = other.lastSyncedAt;
      var seen = {}; S.conflicts.forEach(function (c) { seen[c.at + c.path] = 1; });
      other.conflicts.forEach(function (c) { if (!seen[c.at + c.path]) S.conflicts.push(c); });
      S.conflicts = S.conflicts.slice(-MAX_CONFLICTS);
      return Object.keys(changed);
    }
    function addConflict(path, reason, data) {
      S.conflicts.push({ at: env.now(), path: path, reason: reason, data: clone(data) });
      if (S.conflicts.length > MAX_CONFLICTS) S.conflicts = S.conflicts.slice(-MAX_CONFLICTS);
    }

    /* listeners */
    function colSnap(coll) {
      var docs = [];
      Object.keys(S.entries).forEach(function (p) {
        var e = S.entries[p]; if (e.x || collOf(p) !== coll) return;
        var id = p.slice(coll.length + 1), d = e.d;
        docs.push({ id: id, data: function () { return clone(d); } });
      });
      docs.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
      return { docs: docs, size: docs.length, empty: docs.length === 0 };
    }
    function docSnap(path) {
      var e = live(path), d = e ? e.d : undefined;
      return { id: path.slice(path.indexOf('/') + 1), exists: !!e, data: function () { return clone(d); } };
    }
    function call(fn, arg) { try { fn(arg); } catch (e) { log('listener threw', e); } }
    function notify(colls) {
      colls.forEach(function (c) {
        (colSubs[c] || []).slice().forEach(function (s) { if (s.on) call(s.next, colSnap(c)); });
        Object.keys(docSubs).forEach(function (p) {
          if (collOf(p) === c) docSubs[p].slice().forEach(function (s) { if (s.on) call(s.next, docSnap(p)); });
        });
      });
    }
    function subscribe(map, key, makeSnap, next, error) {
      var s = { next: typeof next === 'function' ? next : function () {}, on: true };
      (map[key] = map[key] || []).push(s);
      Promise.resolve().then(function () { if (s.on) call(s.next, makeSnap()); });
      return function () { s.on = false; map[key] = (map[key] || []).filter(function (x) { return x !== s; }); };
    }
    function failLater(error, code) {
      Promise.resolve().then(function () { if (typeof error === 'function') call(error, err(code)); });
      return function () {};
    }

    /* local writes */
    function copyFields(src) {
      var o = {};
      Object.keys(src).forEach(function (k) { if (k !== '__proto__') o[k] = src[k]; });
      return o;
    }
    function buildDoc(pp, fields, u) {
      var raw = copyFields(fields); raw.updatedAt = u;
      var size;
      try { size = JSON.stringify(raw).length; } catch (e) { throw err('invalid', 'Document is not plain JSON'); }
      if (size > MAX_DOC) throw err('too_large', 'Document is larger than 64 KB');
      var d = cleanDoc(pp.coll, pp.id, raw);
      if (!d) throw err('invalid', 'Document is not valid');
      return d;
    }
    function writeDoc(pp, make) {
      return queue(async function () {
        if (closed) throw err('quota_or_state', 'Store is closed');
        var absorbed = await absorb();
        var path = pp.path, prev = S.entries[path];
        var fields = make(prev);                  // may throw not_found / invalid
        if (fields === undefined) { if (absorbed && absorbed.length) notify(absorbed); return; }
        var u = tick(prev), entry;
        if (fields === null) entry = { u: u, x: 1 };
        else {
          entry = { u: u, d: buildDoc(pp, fields, u) };
          if (prev && prev.x) entry.r = prev.u;    // knowingly re-created after a delete
          else if (prev && prev.r) entry.r = prev.r;
        }
        var hadPrev = own(S.entries, path), oldDirty = S.dirty[path];
        S.entries[path] = entry; S.dirty[path] = u;
        try { await save(); }
        catch (e) {
          if (hadPrev) S.entries[path] = prev; else delete S.entries[path];
          if (oldDirty === undefined) delete S.dirty[path]; else S.dirty[path] = oldDirty;
          throw e;
        }
        var colls = (absorbed || []).slice(); if (colls.indexOf(pp.coll) < 0) colls.push(pp.coll);
        notify(colls);
        scheduleSync();
      });
    }
    function docRef(path) {
      var pp = parsePath(path, false);
      return {
        id: pp ? pp.id : undefined,
        path: path,
        onSnapshot: function (next, error) {
          if (!pp) return failLater(error, 'bad_id');
          return subscribe(docSubs, path, function () { return docSnap(path); }, next, error);
        },
        set: function (obj) {
          if (!pp) return Promise.reject(err('bad_id', 'Bad path: ' + path));
          if (!isPlain(obj)) return Promise.reject(err('invalid', 'set() needs a plain object'));
          return writeDoc(pp, function () { return obj; });
        },
        update: function (partial) {
          if (!pp) return Promise.reject(err('bad_id', 'Bad path: ' + path));
          if (!isPlain(partial)) return Promise.reject(err('invalid', 'update() needs a plain object'));
          return writeDoc(pp, function (prev) {
            if (!prev || prev.x) throw err('not_found', 'No such document: ' + path);
            return Object.assign(copyFields(clone(prev.d)), copyFields(partial));
          });
        },
        delete: function () {
          if (!pp) return Promise.reject(err('bad_id', 'Bad path: ' + path));
          return writeDoc(pp, function (prev) { return prev && prev.x ? undefined : null; });
        }
      };
    }
    function collectionRef(name) {
      var ok = typeof name === 'string' && COLL_RE.test(name) && name !== RESERVED;
      return {
        onSnapshot: function (next, error) {
          if (!ok) return failLater(error, 'bad_id');
          return subscribe(colSubs, name, function () { return colSnap(name); }, next, error);
        }
      };
    }

    /* photos */
    function dropUrl(id) { if (urls[id]) { try { env.revokeObjectURL(urls[id]); } catch (e) {} delete urls[id]; } }
    async function blobGet(id) { try { return await env.blobs.get(id); } catch (e) { return null; } }
    var assets = {
      upload: async function (blob, opts) {
        var type = String((opts && opts.type) || (blob && blob.type) || '').toLowerCase();
        if (!blob || typeof blob.arrayBuffer !== 'function') throw err('unsupported_type', 'Not a file');
        if (type !== 'image/jpeg' && type !== 'image/jpg') throw err('unsupported_type', 'Only JPEG photos are supported');
        if (blob.size > MAX_ASSET) throw err('too_large', 'Photos must be 10 MB or less');
        var bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.length > MAX_ASSET) throw err('too_large', 'Photos must be 10 MB or less');
        if (!isJpeg(bytes)) throw err('unsupported_type', 'This file is not a JPEG');
        var id = 'a' + env.now().toString(36) + randomId(8);
        var copy = new Blob([bytes], { type: 'image/jpeg' });
        try { await env.blobs.put(id, copy); } catch (e) { throw err('quota_or_state', 'Could not save the photo on this device'); }
        await queue(async function () {
          await absorb();
          S.up[id] = { size: bytes.length, at: env.now() };
          try { await save(); }
          catch (e) { delete S.up[id]; try { await env.blobs.delete(id); } catch (e2) {} throw e; }
        });
        scheduleSync();
        return { id: id };
      },
      delete: async function (id) {
        if (typeof id !== 'string' || !ID_RE.test(id)) throw err('bad_id', 'Bad asset id');
        dropUrl(id);
        try { await env.blobs.delete(id); } catch (e) {}
        await queue(async function () {
          await absorb();
          var path = RESERVED + '/' + id, prev = S.entries[path];
          if (prev && prev.x) { delete S.up[id]; return; }
          var u = tick(prev);
          var old = { e: prev, d: S.dirty[path], up: S.up[id], rm: S.rm[id] };
          S.entries[path] = { u: u, x: 1 }; S.dirty[path] = u; delete S.up[id]; S.rm[id] = u;
          try { await save(); }
          catch (e) {
            if (old.e) S.entries[path] = old.e; else delete S.entries[path];
            if (old.d === undefined) delete S.dirty[path]; else S.dirty[path] = old.d;
            if (old.up) S.up[id] = old.up;
            if (old.rm === undefined) delete S.rm[id]; else S.rm[id] = old.rm;
            throw e;
          }
        });
        scheduleSync();
      },
      /* The photo file itself, for saving a copy. Not kept in memory or added to the device cache. */
      file: async function (id) {
        if (typeof id !== 'string' || !ID_RE.test(id)) throw err('bad_id', 'Bad asset id');
        var blob = await blobGet(id);
        if (blob) return blob;
        var t = S.entries[RESERVED + '/' + id];
        if ((t && t.x) || !cfg) throw err('not_found', 'No such photo');
        return fetchAsset(cfg, id);
      },
      url: function (id) {
        if (typeof id !== 'string' || !ID_RE.test(id)) return Promise.reject(err('bad_id', 'Bad asset id'));
        if (urls[id]) return Promise.resolve(urls[id]);
        if (loadingUrls[id]) return loadingUrls[id];
        var p = (async function () {
          var blob = await blobGet(id);
          if (!blob) {
            var t = S.entries[RESERVED + '/' + id];
            if ((t && t.x) || !cfg) throw err('not_found', 'No such photo');
            blob = await fetchAsset(cfg, id);
            try { await env.blobs.put(id, blob); } catch (e) {}
          }
          if (!env.createObjectURL) throw err('quota_or_state', 'Object URLs are not available');
          if (!urls[id]) urls[id] = env.createObjectURL(blob);
          return urls[id];
        })();
        loadingUrls[id] = p;
        var done = function () { delete loadingUrls[id]; };
        p.then(done, done);
        return p;
      }
    };

    /* GitHub */
    function contentsPath(rel) {
      return '/contents/' + (basePath + rel).split('/').map(encodeURIComponent).join('/');
    }
    async function gh(c, method, path, opts) {
      opts = opts || {};
      var url = API + '/repos/' + c.repo + path;
      if (url.indexOf(API + '/') !== 0 || !REPO_RE.test(c.repo)) throw err('bad_repo', 'Bad repo');
      if (!env.fetch) throw err('offline', 'No fetch available', { network: true });
      var headers = { Accept: opts.accept || 'application/vnd.github+json', Authorization: 'Bearer ' + c.token };
      var init = { method: method, headers: headers, cache: 'no-store' };
      if (opts.body) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null, timer = null, res;
      if (ctrl) { init.signal = ctrl.signal; timer = env.setTimeout(function () { ctrl.abort(); }, opts.timeout || timeoutMs); }
      try { res = await env.fetch(url, init); }
      catch (e) { throw err('offline', 'Network request failed', { network: true }); }
      finally { if (timer !== null) env.clearTimeout(timer); }
      if (res.status === 404 && opts.allow404) return null;
      if (res.ok) return res;
      var msg = '';
      try { var j = await res.json(); msg = j && typeof j.message === 'string' ? j.message : ''; } catch (e) {}
      var e2 = err('http_' + res.status, 'GitHub ' + res.status + (msg ? ': ' + msg : ''), { status: res.status, detail: msg });
      var h = res.headers && res.headers.get ? function (k) { return res.headers.get(k); } : function () { return null; };
      if (res.status === 429 || (res.status === 403 && (h('x-ratelimit-remaining') === '0' || h('retry-after') || /rate limit/i.test(msg)))) {
        e2.rateLimited = true;
        var ra = Number(h('retry-after')), reset = Number(h('x-ratelimit-reset'));
        e2.retryMs = ra > 0 ? ra * 1000 : reset > 0 ? reset * 1000 - Date.now() : 60000;
      }
      throw e2;
    }
    async function checkRepo(c) {
      var res = await gh(c, 'GET', '', { allow404: true });
      if (!res) throw err('repo_not_found', 'Repo not found, or the token cannot open it', { auth: true });
      var j = await res.json();
      if (!j || j.private !== true) throw err('public_repo', c.repo + ' is not private. Nothing was synced.');
      if (j.permissions && j.permissions.push === false) throw err('read_only', 'The token cannot write to ' + c.repo, { auth: true });
      repoOk = true;
    }
    async function fetchData(c) {
      var res = await gh(c, 'GET', contentsPath('data.json') + '?ref=' + encodeURIComponent(branch), { allow404: true });
      if (!res) return { sha: null, entries: {}, extra: {} };
      var j = await res.json();
      if (!j || j.type !== 'file' || typeof j.sha !== 'string' || !SHA_RE.test(j.sha)) throw err('remote_corrupt', 'Unexpected answer for data.json');
      var b64 = j.content;
      if ((typeof b64 !== 'string' || !b64 || j.encoding === 'none') && j.size > 0) {
        // Over 1 MB the Contents API leaves content out; the blob API serves up to 100 MB.
        var r2 = await gh(c, 'GET', '/git/blobs/' + j.sha);
        var j2 = await r2.json(); b64 = j2 && j2.content;
      }
      var text;
      try { text = unutf8(b64ToBytes(typeof b64 === 'string' ? b64 : '')); } catch (e) { throw err('remote_corrupt', 'data.json could not be decoded'); }
      var parsed = parseRemote(text);
      return { sha: j.sha, entries: parsed.entries, extra: parsed.extra, raw: parsed.raw, keep: parsed.keep };
    }
    async function putFile(c, rel, bytes, sha, message, timeout) {
      var body = { message: message, content: bytesToB64(bytes), branch: branch };
      if (sha) body.sha = sha;
      var res = await gh(c, 'PUT', contentsPath(rel), { body: body, timeout: timeout });
      var j = await res.json();
      return j && j.content && typeof j.content.sha === 'string' ? j.content.sha : null;
    }
    async function fileMeta(c, rel) {
      var res = await gh(c, 'GET', contentsPath(rel) + '?ref=' + encodeURIComponent(branch), { allow404: true, accept: 'application/vnd.github.object+json' });
      if (!res) return null;
      var j = await res.json();
      return j && typeof j.sha === 'string' ? { sha: j.sha, size: Number(j.size) || 0 } : null;
    }
    async function fetchAsset(c, id) {
      var res = await gh(c, 'GET', contentsPath('assets/' + id + '.jpg') + '?ref=' + encodeURIComponent(branch), { allow404: true, accept: 'application/vnd.github.raw+json', timeout: 120000 });
      if (!res) throw err('not_found', 'No such photo');
      var bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_ASSET || !isJpeg(bytes)) throw err('not_found', 'The photo file is not a valid JPEG');
      return new Blob([bytes], { type: 'image/jpeg' });
    }

    /* sync */
    function isConflict(e) { return e && (e.status === 409 || e.status === 422); }
    function sleep(ms) { return new Promise(function (res) { env.setTimeout(res, ms); }); }

    async function applyRemote(remote, c) {
      var absorbed = await absorb() || [];
      var first = !(S.base && S.base.key === cfgKey(c) && S.base.sha);
      var R = remote.entries, L = S.entries, next = {}, changed = {};
      absorbed.forEach(function (k) { changed[k] = 1; });
      var paths = Object.keys(L); Object.keys(R).forEach(function (p) { if (!own(L, p)) paths.push(p); });
      paths.forEach(function (p) {
        var l = L[p], r = R[p], m, copied = false;
        if (first && l && r && !l.x && !r.x && collOf(p) !== 'journey' && content(l.d) !== content(r.d)) {
          copied = true;
          // First sync of a device that already had data: keep both versions, never drop either side.
          m = mergeEntry(l, r);
          var loser = laterOf(l, r) === l ? r : l;
          var id = p.slice(p.indexOf('/') + 1), cid = id.slice(0, 68) + '-copy' + randomId(4), cp = collOf(p) + '/' + cid;
          var u = tick(null), d = clone(withPrivacy(loser.d, m.d)); d.copyOf = id;   // a hidden moment's copy is hidden too
          d.updatedAt = u;
          next[cp] = { u: u, d: d }; S.dirty[cp] = u; changed[collOf(p)] = 1;
        } else m = mergeEntry(l, r);
        next[p] = m;
        if (!sameEntry(m, l)) {
          changed[collOf(p)] = 1;
          if (!copied && l && !l.x && own(S.dirty, p) && !(m.d && content(m.d) === content(l.d))) addConflict(p, m.x ? 'deleted_elsewhere' : 'newer_elsewhere', l.d);
          if (collOf(p) === RESERVED && m.x) {
            var aid = p.slice(RESERVED.length + 1);
            delete S.up[aid]; dropUrl(aid);
            Promise.resolve().then(function () { return env.blobs.delete(aid); }).catch(function () {});
          }
        }
      });
      S.entries = next; S.extra = remote.extra || {};
      var needPush = false;
      Object.keys(next).forEach(function (p) { if (!sameEntry(next[p], R[p])) needPush = true; });
      await save();
      var colls = Object.keys(changed).filter(function (k) { return k !== RESERVED; });
      if (colls.length) notify(colls);
      var snapshot = Object.assign({}, next);
      return { body: needPush ? serialize(snapshot, S.extra, env.now(), remote) : null, entries: snapshot };
    }
    async function markSynced(c, sha, R) {
      if (cfg !== c) return;
      S.base = { key: cfgKey(c), sha: sha, at: env.now() };
      Object.keys(S.dirty).forEach(function (p) { if (sameEntry(R[p], S.entries[p])) delete S.dirty[p]; });
      await save();
    }
    /* Each photo on its own: one that fails stays queued for the next sync, and neither the others nor the text wait for it.
       Returns the first failure, if any. */
    async function pushUploads(c) {
      var ids = Object.keys(S.up), first = null;
      for (var i = 0; i < ids.length; i++) {
        try { await pushUpload(c, ids[i]); }
        catch (e) {
          if (!first) first = e;
          if (e && (e.status === 401 || e.status === 403 || e.code === 'auth' || e.code === 'offline')) break;   // the rest would fail the same way
        }
        if (cfg !== c) break;
      }
      return first;
    }
    async function pushUpload(c, id) {
      {
        if (cfg !== c) return;
        if (!S.up[id]) return;
        var t = S.entries[RESERVED + '/' + id];
        var blob = t && t.x ? null : await blobGet(id);
        if (blob) {
          var bytes = new Uint8Array(await blob.arrayBuffer());
          for (var attempt = 0; ; attempt++) {
            try { await putFile(c, 'assets/' + id + '.jpg', bytes, null, 'Add a photo', 180000); break; }
            catch (e) {
              if (!isConflict(e)) throw e;
              var meta = await fileMeta(c, 'assets/' + id + '.jpg');   // already uploaded by an earlier, interrupted try?
              if (meta && meta.size === bytes.length) break;
              // A 409 for a file that is not there yet means another commit landed on the branch at the same moment.
              if (attempt >= 2) throw e;
              await sleep(retryBaseMs * Math.pow(2, attempt));
            }
          }
        } else if (!(t && t.x)) {
          addConflict(RESERVED + '/' + id, 'photo_missing_on_device', null);
        }
        await queue(async function () { delete S.up[id]; await save(); });
      }
    }
    async function pushDeletes(c) {
      var ids = Object.keys(S.rm);
      for (var i = 0; i < ids.length; i++) {
        var id = ids[i];
        if (cfg !== c) return;
        var rel = 'assets/' + id + '.jpg', meta = await fileMeta(c, rel);
        if (meta) {
          try { await gh(c, 'DELETE', contentsPath(rel), { body: { message: 'Delete a photo', sha: meta.sha, branch: branch }, allow404: true }); }
          catch (e) { if (isConflict(e)) continue; throw e; }   // try again next sync
        }
        await queue(async function () { delete S.rm[id]; await save(); });
      }
    }
    async function syncOnce(c) {
      if (!repoOk) await checkRepo(c);
      var upErr = await pushUploads(c);
      for (var attempt = 0; ; attempt++) {
        var remote = await fetchData(c);
        if (cfg !== c) return;
        var plan = await queue(function () { return applyRemote(remote, c); });
        if (!plan.body) { await queue(function () { return markSynced(c, remote.sha, remote.entries); }); break; }
        try {
          var sha = await putFile(c, 'data.json', utf8(plan.body), remote.sha, 'Sync from Altitude');
          await queue(function () { return markSynced(c, sha, plan.entries); });
          break;
        } catch (e) {
          if (!isConflict(e)) throw e;
          if (attempt >= 5) throw err('conflict', 'Another device kept saving at the same time', { status: e.status });
          await sleep(retryBaseMs * Math.pow(2, attempt) + Math.floor(Math.random() * retryBaseMs));
        }
      }
      await pushDeletes(c);
      await queue(async function () { S.lastSyncedAt = env.now(); await save(); });
      if (upErr) throw upErr;            // the text is synced; the photo is tried again with the next sync
    }
    function classify(e) {
      if (e && e.network) return { state: 'offline', error: null };
      if (e && e.status === 401) return { state: 'auth', error: 'token_refused' };
      if (e && e.rateLimited) return { state: 'error', error: 'rate_limited', retryMs: Math.min(3600000, Math.max(10000, e.retryMs || 60000)) };
      // Reads of missing files are handled before this; a 404 here means the token may not write to the repo.
      if (e && (e.status === 403 || e.status === 404)) return { state: 'auth', error: 'no_permission' };
      if (e && e.auth) return { state: 'auth', error: e.code };
      if (e && /^(public_repo|remote_corrupt|remote_newer|conflict|quota_or_state)$/.test(e.code)) return { state: 'error', error: e.code };
      if (e && e.status >= 500) return { state: 'error', error: 'server' };
      return { state: 'error', error: (e && e.code) || 'unknown' };
    }
    async function syncStep() {
      clearTimer('retry'); clearTimer('debounce');
      var c = cfg;
      if (!c || closed) return;
      if (!env.isOnline()) { setStatus({ state: 'offline', error: null }); failures++; scheduleRetry(); return; }
      setStatus({ state: 'syncing' });
      try {
        await syncOnce(c);
        if (cfg !== c) return;
        failures = 0; stopped = false;
        setStatus({ state: 'idle', error: null });
      } catch (e) {
        if (cfg !== c) return;
        var k = classify(e);
        log('sync failed', e);
        setStatus({ state: k.state, error: k.error });
        if (k.state === 'auth') { stopped = true; repoOk = false; return; }
        failures++;
        scheduleRetry(k.retryMs);
      }
    }
    function runSync() {
      if (!cfg || closed) return Promise.resolve(statusCopy());
      if (running) { again = true; return running; }
      running = (async function () {
        try { do { again = false; await syncStep(); } while (again && cfg && !closed); }
        finally { running = null; }
        return statusCopy();
      })();
      return running;
    }
    function clearTimer(which) {
      if (which === 'retry' && retryTimer !== null) { env.clearTimeout(retryTimer); retryTimer = null; }
      if (which === 'debounce' && debounceTimer !== null) { env.clearTimeout(debounceTimer); debounceTimer = null; debounceDue = 0; }
      if (which === 'poll' && pollTimer !== null) { env.clearTimeout(pollTimer); pollTimer = null; }
    }
    function scheduleSync() {
      if (!cfg || stopped || closed || !autoSync) return;
      var now = env.now(); if (!debounceDue) debounceDue = now + maxWaitMs;
      if (debounceTimer !== null) env.clearTimeout(debounceTimer);
      debounceTimer = env.setTimeout(function () { debounceTimer = null; debounceDue = 0; runSync(); }, Math.max(0, Math.min(now + debounceMs, debounceDue) - now));
    }
    function scheduleRetry(ms) {
      if (!cfg || stopped || closed || !autoSync) return;
      clearTimer('retry');
      var wait = ms || Math.min(300000, 2000 * Math.pow(2, Math.min(failures, 8)));
      retryTimer = env.setTimeout(function () { retryTimer = null; runSync(); }, wait);
    }
    function armPoll() {
      clearTimer('poll');
      if (closed || !autoSync) return;
      pollTimer = env.setTimeout(function () {
        pollTimer = null;
        if (cfg && !stopped && env.isVisible() && !running) runSync();
        armPoll();
      }, pollMs);
    }

    /* backup */
    function exportAll() {
      function list(coll) { return colSnap(coll).docs.map(function (d) { return Object.assign(d.data(), { id: d.id }); }); }
      var meta = live('journey/meta');
      var out = { version: EXPORT_VERSION, exportedAt: new Date(env.now()).toISOString(), meta: meta ? clone(meta.d) : {}, events: list('events'), photos: list('photos'), eras: list('eras') };
      var other = {};
      Object.keys(S.entries).forEach(function (p) {
        var c = collOf(p);
        if (['events', 'photos', 'eras', 'journey', RESERVED].indexOf(c) < 0 && !S.entries[p].x && !other[c]) other[c] = list(c);
      });
      if (Object.keys(other).length) out.other = other;
      return out;
    }
    async function importAll(data, opts) {
      var mode = (opts && opts.mode) || 'merge';
      if (mode !== 'merge' && mode !== 'replace') throw err('invalid', 'mode must be merge or replace');
      if (!isPlain(data)) throw err('invalid', 'Not an Altitude backup');
      var incoming = {}, skipped = 0, colls = { journey: 1, events: 1, photos: 1, eras: 1 };
      function take(coll, item) {
        if (!isPlain(item) || typeof item.id !== 'string' || !ID_RE.test(item.id)) { skipped++; return; }
        var d = cleanDoc(coll, item.id, item);
        if (!d) { skipped++; return; }
        incoming[coll + '/' + item.id] = d;
      }
      if (data.meta !== undefined && data.meta !== null) {
        var md = isPlain(data.meta) ? cleanDoc('journey', 'meta', data.meta) : null;
        if (md) { if (Object.keys(md).length) incoming['journey/meta'] = md; } else skipped++;
      }
      ['events', 'photos', 'eras'].forEach(function (c) {
        if (data[c] === undefined) return;
        if (!Array.isArray(data[c])) { skipped++; return; }
        data[c].slice(0, MAX_DOCS).forEach(function (it) { take(c, it); });
      });
      if (isPlain(data.other)) Object.keys(data.other).forEach(function (c) {
        if (!COLL_RE.test(c) || c === RESERVED || colls[c] || !Array.isArray(data.other[c])) return;
        colls[c] = 1; data.other[c].slice(0, MAX_DOCS).forEach(function (it) { take(c, it); });
      });
      if (!Object.keys(incoming).length && !['events', 'photos', 'eras', 'meta'].some(function (k) { return data[k] !== undefined; })) {
        throw err('invalid', 'Not an Altitude backup');
      }
      return queue(async function () {
        var absorbed = await absorb() || [];
        var before = Object.assign({}, S.entries), beforeDirty = Object.assign({}, S.dirty);
        var changed = {}, imported = 0;
        absorbed.forEach(function (k) { changed[k] = 1; });
        Object.keys(incoming).forEach(function (p) {
          var prev = S.entries[p], d = incoming[p];
          if (mode === 'merge' && prev && !prev.x) {
            var theirs = finiteNum(d.updatedAt) ? d.updatedAt : 0, mine = finiteNum(prev.d.updatedAt) ? prev.d.updatedAt : 0;
            if (theirs <= mine || content(d) === content(prev.d)) {   // the copy on this device is as new or newer
              var pv = withPrivacy(prev.d, d);
              if (pv === prev.d) return;
              d = pv;                                                 // only the backup's later hide switch is taken
            }
          }
          var u = tick(prev), dd = clone(prev && !prev.x ? withPrivacy(d, prev.d) : d); dd.updatedAt = u;   // an older backup does not un-hide
          var e = { u: u, d: dd };
          if (prev && prev.x) e.r = prev.u; else if (prev && prev.r) e.r = prev.r;
          S.entries[p] = e; S.dirty[p] = u; changed[collOf(p)] = 1; imported++;
        });
        if (mode === 'replace') {
          Object.keys(S.entries).forEach(function (p) {
            var c = collOf(p);
            if (!colls[c] || incoming[p] || S.entries[p].x) return;
            var u = tick(S.entries[p]); S.entries[p] = { u: u, x: 1 }; S.dirty[p] = u; changed[c] = 1;
          });
        }
        try { await save(); }
        catch (e) { S.entries = before; S.dirty = beforeDirty; throw e; }
        notify(Object.keys(changed).filter(function (k) { return k !== RESERVED; }));
        scheduleSync();
        return { imported: imported, skipped: skipped };
      });
    }

    /* sync config */
    var sync = {
      configure: async function (o2) {
        var token = o2 && typeof o2.token === 'string' ? o2.token.trim() : '';
        var repo = o2 && o2.repo ? String(o2.repo).trim() : defaultRepo;
        if (!TOKEN_RE.test(token)) throw err('bad_token', 'That does not look like a GitHub token');
        var parts = repo.split('/');
        if (!REPO_RE.test(repo) || parts[1] === '.' || parts[1] === '..') throw err('bad_repo', 'Repo must look like owner/name');
        try { await env.storage.setItem(tokenKey, JSON.stringify({ token: token, repo: repo })); }
        catch (e) { throw err('quota_or_state', 'Could not save the token on this device'); }
        cfg = { token: token, repo: repo };
        repoOk = false; stopped = false; failures = 0;
        setStatus({ state: 'idle', error: null });
        if (autoSync) { runSync(); armPoll(); }
      },
      clear: async function () {
        cfg = null; repoOk = false; stopped = false;
        clearTimer('retry'); clearTimer('debounce');
        try { await env.storage.removeItem(tokenKey); } catch (e) {}
        setStatus({ state: 'local', error: null });
      },
      status: statusCopy,
      onStatus: function (cb) {
        if (typeof cb !== 'function') return function () {};
        var on = true, wrapped = function (s) { if (on) cb(s); };
        statusSubs.push(wrapped);
        Promise.resolve().then(function () { if (on) call(cb, statusCopy()); });
        return function () { on = false; statusSubs = statusSubs.filter(function (x) { return x !== wrapped; }); };
      },
      syncNow: function () { stopped = false; return runSync(); },
      // Local edits that lost to a newer edit or a delete from another device (newest last). Kept on this device only.
      conflicts: function () { return clone(S.conflicts); }
    };

    /* load */
    var raw = null;
    try { raw = await env.storage.getItem(stateKey); } catch (e) { raw = null; }
    if (raw) {
      try { S = loadState(raw); lastRev = S.rev; }
      catch (e) {
        // Never overwrite something unreadable: keep it aside, then start empty.
        try { await env.storage.setItem(stateKey + '-unreadable-' + env.now(), raw); } catch (e2) {}
        S = emptyState();
      }
    }
    try {
      var t = await env.storage.getItem(tokenKey);
      if (t) { var tc = JSON.parse(t); if (tc && TOKEN_RE.test(tc.token || '') && REPO_RE.test(tc.repo || '')) cfg = { token: tc.token, repo: tc.repo }; }
    } catch (e) { cfg = null; }
    status = { state: cfg ? 'idle' : 'local', lastSyncedAt: S.lastSyncedAt, pending: pendingCount(), error: null };

    if (autoSync) {
      unlisten.push(env.listen('visible', function () { if (cfg && !stopped) runSync(); }));
      unlisten.push(env.listen('online', function () { if (cfg && !stopped) runSync(); }));
      if (cfg) { env.setTimeout(function () { runSync(); }, 0); armPoll(); }
    }
    unlisten.push(env.listen('storage', function (key) {
      if (key !== stateKey && key !== null) return;
      queue(async function () { var ch = await absorb(); if (ch && ch.length) { notify(ch.filter(function (k) { return k !== RESERVED; })); setStatus({}); } });
    }));

    return {
      collection: collectionRef,
      doc: docRef,
      assets: assets,
      sync: sync,
      exportAll: exportAll,
      importAll: importAll,
      close: function () {
        closed = true;
        clearTimer('retry'); clearTimer('debounce'); clearTimer('poll');
        unlisten.forEach(function (f) { try { f(); } catch (e) {} }); unlisten = [];
        Object.keys(urls).forEach(dropUrl);
        return running || Promise.resolve();
      }
    };
  }

  return {
    open: open,
    // Exposed for tests and tooling; not part of the page contract.
    _internals: { mergeEntry: mergeEntry, cleanDoc: cleanDoc, parseRemote: parseRemote, serialize: serialize, STATE_KEY: STATE_KEY, TOKEN_KEY: TOKEN_KEY }
  };
});
