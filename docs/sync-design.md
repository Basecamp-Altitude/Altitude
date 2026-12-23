# Sync design

How `store.js` keeps a local copy on each device in step with the private repo `Vibe-coder-Milo/altitude-data` (branch `main`). The page-facing interface is in `store-contract.md`.

## On the device

| Where | Key | What |
|---|---|---|
| localStorage | `altitude-store-v1` | Every doc and tombstone, pending marks, the last synced SHA, the conflict log. Never the token. |
| localStorage | `altitude-sync-token-v1` | `{token, repo}`. This device only. |
| IndexedDB `altitude-assets` | store `blobs` | Photo bytes, so photos show offline. |

A write resolves once it is saved in localStorage. Each save reads the stored state first and merges it in, so two tabs never overwrite each other. Unreadable local state is copied to `altitude-store-v1-unreadable-<time>` before starting fresh.

## In the data repo

```
data.json              every document and tombstone (one GET loads all text)
assets/<assetId>.jpg   one file per photo (JPEG, up to 10 MB)
```

`data.json`:

```json
{
 "format": "altitude-data", "version": 1, "updatedAt": "2026-12-18T09:00:00.000Z",
 "docs":    { "events/2019-03-ab12c": { "u": 1734512345678, "d": { "title": "…", "score": 3 } },
              "events/x9": { "u": 1734512399999, "r": 1734512300000, "d": { … } } },
 "deleted": { "events/old1": 1734512000000, "assets/a1k2…": 1734512000001 }
}
```

- `u`: store time of the last write; `d`: the fields; `r`: the time of a delete this write knowingly undid.
- Unknown top-level keys and unknown collections (`eras`, future ones) are kept and written back.
- A `basePath` option puts everything under a folder (used by `tests/store/live.mjs`).
- Over 1 MB, the Contents API leaves out the content, so the store reads it through `GET /git/blobs/<sha>`.

## One sync

1. Check the repo once per session: it must exist, be **private**, and allow push. A public repo is refused and nothing is written.
2. Upload pending photos (`PUT assets/<id>.jpg`). A 409 or 422 for a file that is already there with the same size counts as done. A 409 for a file that is not there yet (another commit landed at the same moment) is retried twice.
3. `GET data.json` (SHA + content), check it, merge it with the local copy per document, and save.
4. If the merged result differs from what is on GitHub, `PUT data.json` with the SHA from step 3. On a 409 or 422, wait (backoff 0.4 s, 0.8 s, … plus jitter) and go back to step 3. After 6 tries, give up with `error: 'conflict'`; the change stays pending.
5. Delete the repo files of deleted photos.

When it runs: on open, when the page becomes visible or comes back online, every 60 s while visible, and 2 s after the last write (never later than 20 s after the first unsynced write). Failures retry with backoff (2 s doubling to 5 min); rate limits wait until the reset time. After `auth`, automatic sync stops until `configure()` or `syncNow()`.

## Merge rules (per document)

- **Two edits:** the larger `u` wins. A tie is broken by comparing content, so every device picks the same winner. A local write always gets `u` greater than the version it replaced, so an edit made after seeing another device's version wins even if this device's clock is behind.
- **Delete vs edit:** the delete wins over any edit that had not seen it, even an edit with a later clock. A deleted moment never comes back from another device. Re-creating the same id on purpose (`set()` after the delete has arrived) records `r` and wins.
- **A losing local edit** (dirty, then beaten by a newer edit or a delete) is copied into `store.sync.conflicts()` on that device (last 50, never synced), so it can be recovered.
- **First sync on a device that already has data** (no SHA recorded for this repo): both sides are merged. If the same id holds different content on both sides, the newer keeps the id and the other is kept as `<id>-copy<rand>` with `copyOf: <id>`, in every collection except `journey`. For `journey/meta` the newer wins and the other goes to the conflict log. Tombstones already on GitHub still win.
- Photo files have tombstones too (`assets/<id>`). When one arrives, a device drops its cached bytes and any pending upload.

## Tombstones

They are never pruned. Each costs about 50 bytes, so even thousands of deletes stay far below the size where `data.json` gets slow. Pruning would let a device that has been offline a long time bring deleted moments back. If pruning is ever needed, prune only tombstones older than a year, and only once every device has synced since then.

## Checking what arrives

Remote docs, local state and `importAll()` all go through the same check:

- Ids `^[A-Za-z0-9_-]{1,80}$`; collection names `^[A-Za-z][A-Za-z0-9_-]{0,39}$`; `assets` is reserved.
- `events`: `track` career|life, `date` `YYYY-MM` (else `''`), `type` a known type or a safe token `^[a-z][a-z0-9_]{0,31}$` (so a newer page's new type survives an older device; the page shows unknown types as `win`), `title` up to 200 characters, text fields up to 10,000, `score` an integer clamped to -5..5, `sample` boolean.
- `photos`: `assetId` must be an id (else `''`), `size` from the list (else `auto`), `order` a number (else 0), `data` only as a `data:image/…;base64,` URI (never an outside URL).
- `journey`: `title` up to 200 characters, `subtitle` up to 2,000.
- Unknown fields are kept if they are plain JSON (safe keys only, no `__proto__`, depth up to 4, strings up to 20,000 characters). A doc over 64 KB is dropped.
- A `data.json` that is not valid JSON, is not an Altitude file, or has a newer `version` is **never overwritten**: sync stops with `remote_corrupt` or `remote_newer`.

## What another version wrote

An entry this version cannot read (too large, an unknown kind, past the entry cap) is written back exactly as it came, and so is one it reads only in part (a field longer than this version keeps). An entry edited here is written as this version has it, except that a newer write this version cannot read is never replaced. So a device on an older version never drops or shortens what a newer one wrote.

## The token

It is stored only under `altitude-sync-token-v1`. It is not in `exportAll()`, `data.json`, the local document state or `status()`. Every request URL is `https://api.github.com/repos/<owner>/<repo>/…`, and the repo name is checked against a strict pattern. Browsers drop `Authorization` on a cross-origin redirect.

## Status and failures

`sync.status().state`:

| state | meaning | `error` |
|---|---|---|
| `local` | no token; this device only | `null` |
| `idle` | synced (or about to sync pending changes) | `null` |
| `syncing` | a sync is running | |
| `offline` | network unreachable; retries, and syncs on `online` | `null` |
| `auth` | 401, 403 (not rate limit), 404 on write, repo missing, read-only token. Stops until a new token. | `token_refused`, `no_permission`, `repo_not_found`, `read_only` |
| `error` | will retry | `rate_limited`, `server`, `conflict`, `public_repo`, `remote_corrupt`, `remote_newer`, `quota_or_state` |

`pending` counts docs not yet on GitHub, plus photo uploads and photo file deletions. Without a token, it counts what will go up once one is set.

## Two devices editing at once

Both devices write locally and push `data.json` with the SHA they read. GitHub accepts the first PUT. The second gets a 409, fetches again, merges per document (both sets of changes survive unless they touched the same document, where the rules above decide), and pushes again. Edits to different moments never interfere. Edits to the same moment: the later one wins and the other is kept in that device's conflict log.
