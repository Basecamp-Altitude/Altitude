# Altitude: notes for working on this repo

Altitude is a personal career and life lifeline chart. It started as a claude.ai artifact called "My Journey" and has moved to GitHub Pages. The app can be added to an iPad home screen.

## Files

- `index.html`: the page, with its CSS, SVG icon sprite and HTML. There is no build step, and no inline script (the Content Security Policy blocks it).
- `app.js`: the page's script: chart, editors, photos, Settings, backup and restore.
- `store.js`: the data layer, following `docs/store-contract.md`.
- `money.js`, `money.css`: the screens of the Wealth area (called money in the code). `money-calc.js`: every calculation (pure functions). `money-charts.js`, `money-charts.css`: its charts. `money-store.js`: encrypts the records. See `docs/money-contract.md` and `docs/money-ui.md`.
- `sw.js`, `manifest.webmanifest`, `icons/`: what makes it installable on a home screen.
- `tests/`: Playwright checks in `tests/e2e`, unit tests for the store in `tests/store`.

## House rules

- This repo is public. Never commit personal data, tokens or keys. Moments and photos live only in the private repo `Vibe-coder-Milo/altitude-data`.
- The GitHub token stays on each device. It never goes into a sync, an export or a backup, and it is only ever sent to `api.github.com`.
- Money figures are stored, synced and backed up only encrypted, and are readable only in memory. The passphrase is never stored, logged or sent. Shared pictures hold index numbers and percentages, never amounts. Use made-up figures in code, tests, docs and commit messages.
- Never break existing data or backups. Any change to the shape of the data needs a migration that handles old docs.
- Check every field that arrives from sync or a backup file: its kind, its length and the allowed values.
- Every value put into HTML or SVG goes through `esc()`, ids and numbers included. Never use inline `on…=` handlers or `javascript:` links.
- The look was set in December 2026: one family of blues, with green and orange only for rises and falls, and gold only in the app icon. Keep its tokens, fonts and layout (`docs/money-ui.md`) unless a new look is asked for.
- The journey graph is one tone (the `--up` blue) for its line, tint and markers: height says high or low, so colour does not. The tint is the same strength above and below zero. The alternating year stripes are on purpose: they tell the years apart. The graph titles only its key moments (highest, lowest, next planned, selected), shortened to 26 characters at a word boundary; the rest show their title on hover or tap, and the shared picture titles them all. Theme is Light, Dark or Auto, chosen in Settings and kept by `theme.js` (applied in `<head>` so there is no flash); it is never synced or backed up.
- Must work well on an iPad (Safari and the home-screen app) and down to a 390 px wide phone, in light and dark mode.
- External scripts only from cdnjs. Fonts only from Google Fonts.
- Deploying means pushing to `main` (GitHub Pages).
