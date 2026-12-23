# Store contract

The one interface between the Altitude page (`index.html`) and wherever its data lives.

- `store.js` implements it for real: a local copy on the device, synced to the private GitHub repo `Vibe-coder-Milo/altitude-data` when a token is set.
- `tests/e2e/fake-store.js` implements it in memory for tests. `app.js` (the page script) is its only caller.

The shape deliberately matches the subset of the claude.ai artifact database the page already uses, so the page changes very little when it moves over.

## Opening

```js
const store = await AltitudeStore.open(options?)   // browser: window.AltitudeStore
```

It never throws for "no token" or "offline". Without a token it works on this device only (`sync.status().state === 'local'`).

## Documents

Paths are `<collection>/<id>`. Collections: `events`, `photos`, `eras` (future), and `journey`, which holds the single doc `journey/meta`.

Ids are made of letters, digits, `-` and `_` only. Anything else is rejected with `{code:'bad_id'}`.

```js
const unsub = store.collection(name).onSnapshot(onNext, onError)
//   onNext({docs:[{id, data()}]}) is called asynchronously soon after subscribing,
//   then again after every change, local or arriving from sync. Deleted docs are not in docs.
store.doc(path).onSnapshot(onNext, onError)        // onNext({exists, data()})
await store.doc(path).set(obj)                     // replaces the doc's fields
await store.doc(path).update(partial)              // shallow merge; rejects {code:'not_found'} if missing
await store.doc(path).delete()
```

How writes behave:
- A write resolves as soon as the change is saved on the device, not when it reaches GitHub. The page stays fast offline.
- Listeners fire after every write.
- `data()` returns a fresh copy each time, never shared internal state.
- The store may add its own bookkeeping fields (for example `updatedAt`) but never removes the caller's fields.

### Hide when sharing

Two optional fields on an event: `private` (true: leave it out of everything shared) and `privateAt` (ms, when the switch was last changed). Write both, and only when the switch actually changes.

They are merged apart from the rest of the document: the latest change of the switch wins, whichever edit wins otherwise. A device that had not seen the change cannot un-hide a moment by editing it, and restoring an older backup over a moment that still exists does not un-hide it either. A tie counts as hidden.

## Photos (assets)

A photo doc holds `assetId` (the full picture, up to 1800 px) and, for photos added since the album got small copies, `thumbId` (480 px, for the album grid). The album fetches pictures only near the screen and at most four at a time.

```js
const {id} = await store.assets.upload(blob, {type:'image/jpeg'})
await store.assets.delete(id)
const url = await store.assets.url(id)   // object URL, cached; rejects {code:'not_found'}
const blob = await store.assets.file(id) // the JPEG itself, for saving a copy; not cached; rejects {code:'not_found'}
```

Upload errors use these codes: `too_large` (over 10 MB), `unsupported_type`, `quota_or_state`, `rate_limited`.

## Sync (the real store; the fake in tests/e2e/fake-store.js has a small stand-in)

```js
store.sync.configure({token, repo})  // repo 'owner/name'; the token is kept on this device only
store.sync.clear()                   // forget the token on this device
store.sync.status()                  // {state:'local'|'idle'|'syncing'|'offline'|'error'|'auth', lastSyncedAt, pending, error, repo, tokenHint}
store.sync.conflicts()                // local edits that lost to a newer edit or a delete (kept on this device only)
store.sync.onStatus(cb)              // returns unsubscribe
await store.sync.syncNow()
```

`repo` is `owner/name` (the configured one, or the default when there is no token). `tokenHint` is the last 4 characters of the token, or `null` when there is none. The whole token is never returned, so the page can say "Token ends in ABCD" without ever holding it. Note that listeners registered with `onStatus` are only called when `state`, `error`, `pending` or `lastSyncedAt` change, so read `status()` again after `configure()` resolves.

## Backup

```js
const data = store.exportAll()                 // {version, exportedAt, meta, events, photos, eras}: never the token
await store.importAll(data, {mode:'merge'|'replace'})
```
