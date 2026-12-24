# EBG AI Creative Studio — company edition (Phase 6)

One website for the whole team. Type one prompt and the Creative Agent plans the creative, applies the
right brand kit, generates the photo, lays everything out as editable layers, checks the result, and
hands you a finished creative to export as SVG or PNG.

This is the Phase 5.1 studio moved onto a company server. The editor, Creative Agent, brand detection,
rendering engine and quality checks are the same code. What changed underneath:

| Before (Phase 5.1, inside Claude) | Now (company server) |
|---|---|
| Ran inside one person's Claude account | One website address for everyone |
| Brand kits saved in one browser | Brand kits, assets and creative history shared by the whole team |
| AI calls used the viewer's Claude subscription | AI calls go through the server with the company's API keys |
| New photos needed a manual ChatGPT copy-and-paste | Photos are generated automatically (the paste flow remains only as a fallback) |
| No sign-in | Personal accounts, admin roles, secure sessions |

## What you need

* A computer or server that stays on, with **Node.js 22.13 or newer** (free, from nodejs.org).
  There is nothing else to install: the database is built into Node.js.
* For AI generation: a company API key for the **creative brain** (Anthropic, OpenAI or Google Gemini)
  and one for **image generation** (OpenAI Images or Google Gemini). One OpenAI key can cover both.
  The studio runs without keys, but it says plainly that AI isn't set up and generates nothing.

## Start it

```
node --disable-warning=ExperimentalWarning server/index.js
```
(on Windows you can double-click `start-studio.bat`). Then open **http://localhost:8080**.

The first time it starts, the server prints a **setup code**. The code is also saved in
`data/setup-code.txt`. Open the studio, enter the code, and create the first admin account.

## Set up AI (Admin → AI settings)

1. Choose the **creative brain** provider and the **image generation** provider.
2. Paste the company API key for each one. Keys are encrypted on the server and never sent to browsers.
3. Click **Test creative brain** and **Test image generation**. Both should say "Working".
4. Optionally set daily limits per person, to control cost.

Default models are `claude-sonnet-5-5` / `gpt-5` / `gemini-2.5-flash` for the brain and `gpt-image-1`
(medium quality) or `gemini-2.5-flash-image` for images. You can type another model name at any time.
Providers can be switched without changing any code.

## Add colleagues (Admin → People)

Enter a name and work email. The studio shows a one-time temporary password. Send it privately; the
person chooses their own password the first time they sign in. Set `ALLOWED_EMAIL_DOMAINS=theebg.com`
so that only company addresses can be added. Admins can disable accounts and reset passwords.

## Bring over brand kits from the Phase 5.1 studio

In the old studio: **Brand Kits → Export** each kit. In the new one: **Brand Kits → Import**.

## For IT: hosting it for the whole organisation

**See DEPLOYMENT.md** for the full company deployment: Docker Compose with automatic HTTPS
(`docker-compose.yml`, `deploy/Caddyfile`), moving the current data, accounts and roles, cost limits
and usage monitoring, automatic daily backups and restore.


* Run it on any always-on Linux or Windows server or VM, or with Docker:
  `docker build -t ebg-studio . && docker run -d -p 8080:8080 -v ebg-data:/data ebg-studio`
* Put it behind HTTPS (a reverse proxy such as Caddy or nginx, or the hosting platform's HTTPS),
  then set `COOKIE_SECURE=1` and `TRUST_PROXY=1`.
* Everything the studio stores lives in the `data/` folder (`studio.db` and `secret.key`).
  Back it up regularly. **Admin → Download backup** gives a consistent copy of the database.
  Keep `secret.key` (or set `APP_SECRET`), because it is needed to read saved API keys.
* Settings: see `.env.example`.
* Health check: `GET /healthz`.

## Security

* Passwords are hashed with scrypt. Sessions use random tokens, and only a hash of each token is stored.
  Cookies are HttpOnly and SameSite.
* Sign-in is throttled. Every change requests a custom header and the same origin, which blocks
  cross-site forgery. A strict Content Security Policy is applied and framing is not allowed.
* API keys are encrypted with AES-256-GCM and never returned to any browser.
* Shared records carry revision numbers. If two people edit the same brand kit, the second save is
  refused with a clear message instead of silently overwriting the first person's change.
* An activity log records sign-ins, brand-kit changes, user changes and key changes.

## Tests

* `npm test`: 13 server tests covering accounts, security, shared data, conflicts, encrypted keys and
  every AI adapter, including error handling.
* `python3 test/e2e.py`: 35 browser checks of the full workflow.
  * Setup and keys.
  * One prompt with a reference image producing complete creatives with a generated photo.
  * SVG and PNG export, and opening the result in the editor.
  * Resizing to new dimensions.
  * Honest failure followed by a retry.
  * Two people working at the same time, with shared brand kits and history.

The tests replace the real AI providers with a **test-only stand-in** (`test/fake-providers.js`) that
uses the providers' real API formats. The app itself never simulates AI.

* `python3 test/e2e_multibrand.py`: two employees, two brands, Generate at the same moment (brand isolation, exact copy, usage per person).
* `python3 test/e2e_engine.py [studio.db]`: the auto-layout engine end to end with a real brand kit from a studio database (read-only).
* `python3 test/e2e_images.py`, `test/e2e_sync.py`, `test/e2e_mandatory_photo.py`: image formats, preview/editor/export consistency, mandatory photos.

## Rebuilding after changing the app code

`client/` holds the app source; `public/app.html` is the built app the server sends to browsers.
After editing anything in `client/`, run `npm install` once, then `npm run build`.

## Known limits

* Sign-in uses email and password. Google Workspace or Microsoft 365 single sign-on can be added
  once the company chooses one.
* If a colleague changes a brand kit while your page is open, reload to see their change.
* It runs on one server with one database file, which suits a team of up to a few hundred people.
