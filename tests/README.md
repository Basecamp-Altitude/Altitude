# Altitude tests

## Running

```powershell
npm install
npx playwright install chromium     # once
npm test                            # unit tests (tests/store) then the browser tests
npm run test:e2e                    # browser tests only (Playwright, Chromium)
npm run test:unit                   # node --test tests/store
npx playwright test -g "photos" --project=phone   # one test, one project
```

The browser tests run in two projects: `desktop` (1280x800) and `phone` (390x844, touch). Playwright starts a
tiny static server (`tests/e2e/serve.mjs`, no dependencies) on port 4173 that serves the repo root.
Service workers are blocked, and requests to other hosts (Google Fonts) are answered with an empty
response, so the tests need no network.

## How the fixture works

`tests/e2e/fixtures.mjs` exports a `test` whose `page` is prepared before the page's own script runs:

- `fake-store.js` (an in-memory version of `docs/store-contract.md`, created with `createFakeStore({seed})`) is
  injected with `page.addInitScript`.
- Today the page gets its data from `window.claude.use('db' | 'assets' | 'user' | 'downloads')`. The fixture
  installs a fake `window.claude` on top of the fake store: `db` is the store's collection/doc API, `assets`
  has upload/delete, `user.canEdit()` returns the `canEdit` option, and `downloads.save()` records its calls
  (read them with `getDownloads(page)`).
- `/_blob/<id>` requests are answered from the bytes uploaded to the fake assets, because the page shows photos
  from that URL.
- Options, set per file or describe block with `test.use({...})`: `seed` (`{events, photos, meta}`, default is
  the 18 example events in `seed.json`), `canEdit` (default `true`), and Playwright's own `colorScheme`.
- Any `console.error` or uncaught page error fails the test.
- `openApp(page, '#life')` opens the page and waits for the data to load.

`hiddenShim` (default `true`) adds `[hidden]{display:none!important}` to the served page. This works around a
page bug (`.overlay{display:flex}` beats the `hidden` attribute, so closed dialogs cover the page). The test in
`hidden.spec.mjs` runs without the shim and is `test.fail` until the page is fixed. After the fix, remove
`test.fail` there and delete the shim from `fixtures.mjs`.

Tests marked `test.fail` (bug 2.2, hidden attribute) are expected to fail; Playwright reports them as an error
once they start passing, which is the signal to remove the marker. `test.fixme` tests are real page bugs.

## Switching the fixture to `window.AltitudeStore`

When `index.html` calls `AltitudeStore.open()` instead of `claude.use(...)`, change `installClaudeRuntime` in
`fixtures.mjs`. Keep `window.createFakeStore`, and replace the `window.claude = {...}` block with
`window.AltitudeStore = { open: async () => store }` (the fake already has `collection`, `doc`, `assets`,
`sync`, `exportAll` and `importAll`). Drop the `user` and `downloads` fakes if the page no longer asks for
them; for the permission to edit and for downloads, mirror whatever the new page reads (for example intercept
the download with Playwright's `page.waitForEvent('download')` instead of `getDownloads`). The `/_blob/` route
can go once the page takes photo URLs from `store.assets.url(id)` (the fake returns object URLs). The specs only
use ids, roles and text, so they should not need changes.
