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

`tests/e2e/fixtures.mjs` exports a `test` whose `page` is prepared before the page's own scripts run:

- The request for `store.js` is answered with `fake-store.js`, an in-memory version of `docs/store-contract.md`.
- `canEdit: false` serves the page with a `<script type="application/json" id="snapshot">` element, which makes it
  a read-only copy that never opens the store.
- Options, set with `test.use({...})`: `seed` (`{events, photos, meta}`, by default the 18 example events in
  `seed.json`), `canEdit` (default `true`), and Playwright's own `colorScheme`.
- Any `console.error`, uncaught page error or security-policy violation fails the test.
- `openApp(page, '#life')` opens the page and waits for the data to load.

`real-store.spec.mjs` uses the real `store.js` with a fake api.github.com (`github-route.mjs`). No test ever
contacts GitHub. `tests/store/live.mjs` does, and is only ever run by hand.

Tests marked `test.fail` are known bugs that are expected to fail. Playwright reports an error once they start
passing, which is the signal to remove the marker.
