/* Altitude money storage. Implements "Encrypted storage" in docs/money-contract.md.
 *
 * Sits on top of store.js: every record is encrypted on this device and kept as money/<id> in the ordinary store, so it
 * syncs, merges and backs up like everything else without anyone but the owner being able to read it.
 * Never stored, logged, synced or exported: the passphrase and the raw master key.
 *
 * Classic script: window.AltitudeMoney in a browser, module.exports under Node. No dependencies.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.AltitudeMoney = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var COLL = 'money', ITER = 600000, ITER_MIN = 100000, ITER_MAX = 10000000;
  var MIN_PASS = 10, MAX_PLAIN = 14000, PAD = 256;
  var KEY_ID = /^key-([a-z0-9]{16})$/, REC_ID = /^r[0-9a-f]{32}$/, B64 = /^[A-Za-z0-9+/]+={0,2}$/;
  var PATH = /^(accounts|months|properties|payments|salary|bonuses|plan|settings)\/([A-Za-z0-9_-]{1,80})$/;

  function err(code, message) { var e = new Error(message || code); e.code = code; return e; }
  function utf8(s) { return new TextEncoder().encode(s); }
  function b64(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
  function unb64(s) { var b = atob(s), out = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; }
  function isB64(s, max) { return typeof s === 'string' && s.length > 0 && s.length <= max && B64.test(s); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (isObj(v)) return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    return v === undefined ? 'null' : JSON.stringify(v);
  }
  function copy(v) { return JSON.parse(JSON.stringify(v)); }

  /* Working keys of this device: {enc, mac} per key id, non-extractable. Falls back to memory when IndexedDB is missing. */
  function idbKeys() {
    function run(mode, work) {
      return new Promise(function (res, rej) {
        if (typeof indexedDB === 'undefined') { rej(err('no_idb')); return; }
        var rq = indexedDB.open('altitude-money-keys', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('keys'); };
        rq.onerror = function () { rej(rq.error); };
        rq.onsuccess = function () {
          var db = rq.result, out;
          try {
            var tx = db.transaction('keys', mode); out = work(tx.objectStore('keys'));
            tx.oncomplete = function () { db.close(); res(out && 'result' in out ? out.result : undefined); };
            tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); };
          } catch (e) { db.close(); rej(e); }
        };
      });
    }
    return {
      get: function (id) { return run('readonly', function (s) { return s.get(id); }); },
      put: function (id, v) { return run('readwrite', function (s) { return s.put(v, id); }); },
      clear: function () { return run('readwrite', function (s) { return s.clear(); }); }
    };
  }

  async function open(store, options) {
    var o = options || {}, C = o.crypto || globalThis.crypto, keep = o.keys || idbKeys(), now = o.now || Date.now;
    var iter = o.iterations || ITER, iterMin = Math.min(ITER_MIN, iter);
    if (!C || !C.subtle) throw err('unsupported', 'This browser cannot encrypt');

    var raw = new Map();            // id -> stored document
    var keys = new Map();           // key id -> {enc, mac}
    var plain = new Map();          // ciphertext -> decrypted record, or null when unreadable
    var view = { state: 'none', records: new Map(), copies: [], foreign: 0, unreadable: 0 };
    var listeners = [], chain = Promise.resolve(), closed = false, lastSig = '';

    function queue(fn) { var p = chain.then(fn); chain = p.catch(function () {}); return p; }
    function random(n) { return C.getRandomValues(new Uint8Array(n)); }
    function randomKid() {
      var abc = 'abcdefghijklmnopqrstuvwxyz234567', b = random(16), s = '';
      for (var i = 0; i < 16; i++) s += abc[b[i] % 32];
      return s;
    }

    /* ----- keys ----- */
    function keyDocs() {
      var out = [];
      raw.forEach(function (d, id) {
        var m = KEY_ID.exec(id);
        if (!m || d.v !== 1 || !isB64(d.salt, 64) || !isB64(d.iv, 24) || !isB64(d.w, 128)) return;
        if (!Number.isInteger(d.iter) || d.iter < iterMin || d.iter > ITER_MAX) return;
        out.push({ kid: m[1], salt: d.salt, iv: d.iv, w: d.w, iter: d.iter, at: typeof d.createdAt === 'number' && isFinite(d.createdAt) ? d.createdAt : Infinity });
      });
      // The oldest key is the one everybody writes with, so two devices set up apart end up agreeing.
      return out.sort(function (a, b) { return a.at - b.at || (a.kid < b.kid ? -1 : 1); });
    }
    function primary() { var k = keyDocs(); return k.length ? k[0].kid : null; }
    async function wrapKey(pass, salt, rounds) {
      var base = await C.subtle.importKey('raw', utf8(String(pass).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
      return C.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    function keyAad(kid) { return utf8('altitude-money-key-v1|' + kid); }
    async function makeKeyDoc(pass, kid, master, createdAt) {
      var salt = random(16), iv = random(12), k = await wrapKey(pass, salt, iter);
      var w = await C.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: keyAad(kid) }, k, master);
      return { v: 1, iter: iter, salt: b64(salt), iv: b64(iv), w: b64(new Uint8Array(w)), createdAt: createdAt };
    }
    async function unwrap(pass, kd) {       // -> raw master key, or null when the passphrase does not fit
      var k = await wrapKey(pass, unb64(kd.salt), kd.iter);
      try { return new Uint8Array(await C.subtle.decrypt({ name: 'AES-GCM', iv: unb64(kd.iv), additionalData: keyAad(kd.kid) }, k, unb64(kd.w))); }
      catch (e) { return null; }
    }
    async function workingKeys(master) {
      var base = await C.subtle.importKey('raw', master, 'HKDF', false, ['deriveKey']);
      function part(label, alg, use) { return C.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8('altitude-money-v1|' + label) }, base, alg, false, use); }
      return {
        enc: await part('records', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
        mac: await part('ids', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign'])
      };
    }
    async function adopt(kid, master) {
      var k = await workingKeys(master); master.fill(0);
      keys.set(kid, k);
      try { await keep.put(kid, k); } catch (e) {}      // memory only: this device asks again next time
    }
    async function loadKeys() {
      for (var kd of keyDocs()) if (!keys.has(kd.kid)) {
        try { var k = await keep.get(kd.kid); if (k && k.enc && k.mac) keys.set(kd.kid, k); } catch (e) {}
      }
    }

    /* ----- records ----- */
    async function idFor(path, k) {
      var sig = new Uint8Array(await C.subtle.sign('HMAC', k.mac, utf8(path))), s = 'r';
      for (var i = 0; i < 16; i++) s += (sig[i] < 16 ? '0' : '') + sig[i].toString(16);
      return s;
    }
    async function seal(path, data, kid) {
      var body = utf8(JSON.stringify({ p: path, d: data }));
      if (body.length > MAX_PLAIN) throw err('too_large', 'This record is too large');
      var padded = new Uint8Array(Math.ceil(body.length / PAD) * PAD).fill(32); padded.set(body);   // JSON ignores trailing spaces
      var iv = random(12), c = new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: utf8('altitude-money-v1') }, keys.get(kid).enc, padded));
      var all = new Uint8Array(12 + c.length); all.set(iv); all.set(c, 12);
      return { v: 1, k: kid, c: b64(all) };
    }
    async function unseal(d) {
      if (plain.has(d.c)) return plain.get(d.c);
      var out = null;
      try {
        var all = unb64(d.c), k = keys.get(d.k);
        var body = await C.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: utf8('altitude-money-v1') }, k.enc, all.subarray(12));
        var rec = JSON.parse(new TextDecoder().decode(body));
        if (isObj(rec) && typeof rec.p === 'string' && PATH.test(rec.p) && isObj(rec.d)) out = { path: rec.p, data: rec.d, id: await idFor(rec.p, k) };
      } catch (e) {}
      plain.set(d.c, out);
      return out;
    }

    /* Rebuilds the decrypted view from what the store holds. Runs in the queue. */
    async function rebuild() {
      await loadKeys();
      var main = primary(), next = { state: !main ? 'none' : keys.has(main) ? 'open' : 'locked', records: new Map(), copies: [], foreign: 0, unreadable: 0 };
      var seen = new Set(), drop = [], move = [];
      for (var entry of Array.from(raw)) {
        var id = entry[0], d = entry[1];
        if (KEY_ID.test(id)) continue;
        if (d.v !== 1 || typeof d.k !== 'string' || !isB64(d.c, 20000)) { next.unreadable++; continue; }
        if (!keys.has(d.k)) { if (main && d.k !== main) next.foreign++; continue; }
        if (next.state !== 'open') continue;
        seen.add(d.c);
        var rec = await unseal(d);
        if (!rec) { next.unreadable++; continue; }
        // The record's own path must belong to the id it sits under: a record moved to another place is not trusted.
        var isMain = REC_ID.test(id) && id === rec.id, isCopy = !isMain && id.indexOf(rec.id + '-copy') === 0;
        if (!isMain && !isCopy) { next.unreadable++; continue; }
        if (isMain && d.k === main) next.records.set(rec.path, rec.data); else move.push({ id: id, rec: rec, copy: isCopy });
      }
      plain.forEach(function (v, c) { if (!seen.has(c)) plain.delete(c); });
      for (var m of move) {
        var have = next.records.get(m.rec.path);
        if (have && stable(have) === stable(m.rec.data)) drop.push(m.id);               // the same thing twice
        else if (!have && !m.copy) {                                                    // written under another key: bring it over
          next.records.set(m.rec.path, m.rec.data);
          try { await store.doc(COLL + '/' + await idFor(m.rec.path, keys.get(main))).set(await seal(m.rec.path, m.rec.data, main)); drop.push(m.id); } catch (e) {}
        } else next.copies.push({ id: m.id, path: m.rec.path, data: m.rec.data });
      }
      for (var x of drop) { try { await store.doc(COLL + '/' + x).delete(); } catch (e) {} }
      view = next;
      var sig = stable([next.state, next.foreign, next.unreadable, Array.from(next.records).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }), next.copies]);
      if (sig !== lastSig) { lastSig = sig; listeners.slice().forEach(function (cb) { try { cb(); } catch (e) {} }); }
    }
    function refresh() { return queue(function () { return closed ? undefined : rebuild(); }); }

    async function replaceKey(oldPass, newPass) {
      var olds = keyDocs(), m = await unwrap(oldPass, olds[0]);
      if (!m) throw err('wrong', 'That passphrase does not fit');
      m.fill(0);
      var first = Math.min.apply(null, olds.map(function (k) { return isFinite(k.at) ? k.at : now(); }));
      var kid = randomKid(), master = random(32), kd = await makeKeyDoc(newPass, kid, master, first - 1);   // the oldest: everybody writes with it
      await adopt(kid, master);
      await store.doc(COLL + '/key-' + kid).set(kd);
      await settle();                                       // rebuild() moves every record over to the new key
      var left = 0;
      raw.forEach(function (d, id) { if (!KEY_ID.test(id) && d && d.k !== kid) left++; });
      if (!left) {
        for (var o of olds) { await store.doc(COLL + '/key-' + o.kid).delete(); keys.delete(o.kid); }
        await settle();
      }
      return { moved: true, oldKeysLeft: left ? olds.length : 0 };
    }

    /* ----- public ----- */
    function checkPass(p) { if (typeof p !== 'string' || p.normalize('NFKC').trim().length < MIN_PASS) throw err('weak', 'Use at least ' + MIN_PASS + ' characters'); }
    function needOpen() { if (view.state !== 'open') throw err('locked', 'Money is locked'); }
    // Before a key is made or changed, this device must have seen what the others already did.
    async function upToDate() {
      var s = store.sync && store.sync.status ? store.sync.status() : { state: 'local' };
      if (s.state === 'local') return;
      s = await store.sync.syncNow();
      if (!s || s.state !== 'idle') throw err('sync_first', 'Connect and sync first');
      await settle();
    }
    async function settle() { await new Promise(function (r) { setTimeout(r, 0); }); await refresh(); }
    function readPath(path) { if (typeof path !== 'string' || !PATH.test(path)) throw err('bad_path', 'Bad path'); return path; }

    var api = {
      MIN_PASS: MIN_PASS,
      status: function () { return { state: view.state, foreign: view.foreign, unreadable: view.unreadable, copies: view.copies.length }; },
      onChange: function (cb) { listeners.push(cb); return function () { listeners = listeners.filter(function (x) { return x !== cb; }); }; },
      /* Decrypted records of one kind: [{id, ...fields}] */
      list: function (coll) {
        var out = [];
        view.records.forEach(function (d, p) { if (p.indexOf(coll + '/') === 0) out.push(Object.assign(copy(d), { id: p.slice(coll.length + 1) })); });
        return out;
      },
      /* Versions from another device that lost, kept for the owner to choose from. */
      copies: function () { return copy(view.copies); },

      create: async function (pass) {
        checkPass(pass);
        await upToDate();
        if (keyDocs().length) throw err('exists', 'Money is already set up');
        var kid = randomKid(), master = random(32);
        var kd = await makeKeyDoc(pass, kid, master, now());
        await store.doc(COLL + '/key-' + kid).set(kd);
        await adopt(kid, master);
        await settle();
      },
      unlock: async function (pass) {
        var list = keyDocs(), hits = [];
        if (!list.length) throw err('none', 'Money is not set up');
        for (var kd of list) { var m = await unwrap(pass, kd); if (m) { await adopt(kd.kid, m); hits.push(kd.kid); } }
        if (!hits.length) throw err('wrong', 'That passphrase does not fit');
        await refresh();
        if (view.state !== 'open') throw err('other_key', 'This passphrase opens other data');
      },
      lock: async function () { keys.clear(); plain.clear(); try { await keep.clear(); } catch (e) {} await refresh(); },
      /* With {newKey: true} the figures are also encrypted again under a new key, and the old keys are removed: an old
         passphrase then opens nothing written from now on. Copies in the repository's history stay as they were. */
      changePassphrase: async function (oldPass, newPass, opts) {
        checkPass(newPass); needOpen(); await upToDate();
        if (opts && opts.newKey) return replaceKey(oldPass, newPass);
        var done = 0, main = primary();
        for (var kd of keyDocs()) {
          var m = await unwrap(oldPass, kd);
          if (!m) { if (kd.kid === main) throw err('wrong', 'That passphrase does not fit'); continue; }
          var next = await makeKeyDoc(newPass, kd.kid, m, isFinite(kd.at) ? kd.at : now()); m.fill(0);
          await store.doc(COLL + '/key-' + kd.kid).set(next); done++;
        }
        await settle();
        return done;
      },
      /* Forgotten passphrase: removes every money record and key, on every device after the next sync. */
      erase: async function () {
        for (var id of Array.from(raw.keys())) await store.doc(COLL + '/' + id).delete();
        keys.clear(); plain.clear(); try { await keep.clear(); } catch (e) {}
        await settle();
      },

      set: async function (path, data) {
        readPath(path); needOpen();
        if (!isObj(data)) throw err('invalid', 'set() needs a plain object');
        var d = copy(data); delete d.id;
        var have = view.records.get(path);
        if (have && stable(have) === stable(d)) return;        // nothing changed: do not sync a fresh ciphertext
        var main = primary();
        await store.doc(COLL + '/' + await idFor(path, keys.get(main))).set(await seal(path, d, main));
        await settle();
      },
      delete: async function (path) {
        readPath(path); needOpen();
        await store.doc(COLL + '/' + await idFor(path, keys.get(primary()))).delete();
        await settle();
      },
      useCopy: async function (id) {
        needOpen();
        var c = view.copies.find(function (x) { return x.id === id; }); if (!c) throw err('not_found');
        await api.set(c.path, c.data);
        if (view.copies.some(function (x) { return x.id === id; })) await api.dropCopy(id);   // usually tidied away already, being equal now
      },
      dropCopy: async function (id) {
        needOpen();
        if (!view.copies.some(function (x) { return x.id === id; })) throw err('not_found');
        await store.doc(COLL + '/' + id).delete(); await settle();
      },
      close: function () { closed = true; if (unsub) unsub(); listeners = []; }
    };

    var unsub, first = true;
    await new Promise(function (res, rej) {
      unsub = store.collection(COLL).onSnapshot(function (snap) {
        raw = new Map(snap.docs.map(function (d) { return [d.id, d.data()]; }));
        var p = refresh(); if (first) { first = false; p.then(res, rej); }
      }, rej);
    });
    return api;
  }

  return { open: open, _internals: { ITER: ITER } };
});
