# steam-live

The Steam tile's data for [forcenovas.dev](https://forcenovas.dev), refreshed
every five minutes by `.github/workflows/steam.yml`.

The site reads `steam.json` from here straight out of
`raw.githubusercontent.com` (CORS is open there), so the data can be fresh
without the site being rebuilt. If this repository can't be reached, the site
falls back to the copy it builds with, which
[forcenovas.dev](https://github.com/thosenovas/forcenovas.dev) refreshes every
six hours.

Nothing in here is secret: it's a public Steam profile's public numbers.

## Setup

1. Settings → Secrets and variables → Actions → Variables → new variable
   `STEAM_VANITY` = the profile's vanity name, or its 64-bit id
   (e.g. `76561199401549352`).
2. Settings → Actions → General → Workflow permissions → **Read and write
   permissions**.
3. The first run of the workflow (Actions → Steam → Run workflow) writes
   `steam.json`.

The repository's name is `LIVE_REPO` in the site's `src/lib/steam.ts`: if it's
ever renamed, change it there too, or nothing will find it.
