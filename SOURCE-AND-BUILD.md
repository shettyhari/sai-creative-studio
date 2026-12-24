# EBG AI Creative Studio: source code and build guide

This folder is the complete, editable source of the main studio, with its version history.

## Rules for every update
1. Change the source here first, never the finished `public/app.html`.
2. Build, run the tests, save a version, then install.
3. Every installed version comes with a package of its source in `source-code`.
4. Run `node check-source.js` to prove that the installed app matches its source.

## Build it (needs Node.js 22.13 or newer)
1. Open a command window in this folder.
2. `npm ci` downloads the exact build tools. It is needed once.
3. `npm run build` makes `public/app.html` and `public/build-info.json`.
4. `npm test` runs the automatic checks. They never contact a paid AI service.
5. `npm run check` confirms that the app and the source match.
6. `npm start` starts the studio at http://localhost:8080

## See or go back to an older version (needs Git)
- `git log --oneline` lists all versions.
- `git checkout installed-2026-12-22` shows the app as it was before the new design core.
- `git checkout main` returns to the latest version.

## What is where
| Folder | What it holds |
|---|---|
| `client` | The screens, the editor and the current design engines |
| `client/core` | The new design core. Seen only at `/?core=next` until it is approved |
| `server` | Accounts, database, AI connections, usage page |
| `test` | Automatic checks |
| `public` | The finished app, made by the build. Do not edit |
| `archive` | Old code the app does not use |

## Not included, on purpose
API keys, `.env`, `secret.key`, the database, brand files and creatives. Back these up separately (the `data` folder).

## Known gap
`public/app-lab.html` (the Lab) is a finished file from 12 December 2026. Its own source was never saved. It is kept unchanged and nothing is built from it.
