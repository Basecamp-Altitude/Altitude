# Altitude: notes for working on this repo

Altitude is a personal career and life lifeline chart. It started as a claude.ai artifact called "My Journey" and has moved to GitHub Pages. The app can be added to an iPad home screen.

## Files

- `index.html`: the page, with its CSS, SVG icon sprite and HTML. There is no build step, and no inline script (the Content Security Policy blocks it).
- `app.js`: the page's script: chart, editors, photos, Settings, backup and restore.
- `store.js`: the data layer, following `docs/store-contract.md`.
- `sw.js`, `manifest.webmanifest`, `icons/`: what makes it installable on a home screen.
- `tests/`: Playwright checks in `tests/e2e`, unit tests for the store in `tests/store`.

## House rules

- This repo is public. Never commit personal data, tokens or keys. Moments and photos live only in the private repo `Vibe-coder-Milo/altitude-data`.
- The GitHub token stays on each device. It never goes into a sync, an export or a backup, and it is only ever sent to `api.github.com`.
- Never break existing data or backups. Any change to the shape of the data needs a migration that handles old docs.
- Check every field that arrives from sync or a backup file: its kind, its length and the allowed values.
- Every value put into HTML or SVG goes through `esc()`, ids and numbers included. Never use inline `on…=` handlers or `javascript:` links.
- Don't redesign. Keep the design tokens, colours, fonts and layout as they are.
- Must work well on an iPad (Safari and the home-screen app) and down to a 390 px wide phone, in light and dark mode.
- External scripts only from cdnjs. Fonts only from Google Fonts.
- Deploying means pushing to `main` (GitHub Pages).
