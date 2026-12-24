# Deploying the EBG AI Creative Studio for the whole company

This guide is for IT. The result is one company web address (for example `https://studio.theebg.com`)
that every employee opens in a normal browser. Nobody installs Node.js, Claude, ChatGPT or any
image software on their own computer: everything runs on one server, and the company API keys stay
on that server.

## What is already built in

| Need | How the studio does it |
|---|---|
| One website address | One server, any browser; put it behind HTTPS (below) |
| Secure sign-in | Personal accounts, scrypt-hashed passwords, HttpOnly/SameSite session cookies, sign-in throttling, same-origin checks, strict CSP |
| Admin and member roles | Admin → People: add, disable, reset; only admins see AI settings, usage and backups |
| Only company accounts | `ALLOWED_EMAIL_DOMAINS=theebg.com` |
| Shared brand kits, fonts, assets, history | Stored on the server; revision numbers stop two people overwriting each other |
| Brand isolation | Every asset belongs to one brand; each creative only uses its own brand's logo, colours, fonts and photos, and is blocked if another brand's content appears |
| Many people at once | Requests from everyone share one queue (`AI_TEXT_CONCURRENCY`, `AI_IMAGE_CONCURRENCY`); people see when colleagues' images are ahead of theirs |
| Central AI configuration | Admin → AI settings (provider, model, quality); keys encrypted with AES-256-GCM and never sent to browsers |
| Per-person limits | Admin → AI settings: images and AI requests per person per day |
| Credit monitoring | Admin → Usage by person and estimated spend (enter your provider prices and a monthly budget). Providers don't expose the remaining balance to an API key, so also watch the provider's billing page |
| Backups | Automatic daily copy of the whole database, last 14 kept, plus "Back up now" and "Download backup" |
| Health check | `GET /healthz` |

## 1. Choose where it runs (use what the company already has)

* **Recommended: a small Linux VM with Docker** (2 vCPU, 4 GB RAM, 40 GB disk is plenty for a few
  hundred users). Follow section 2.
* **A Windows server without Docker:** install Node.js 22.13+ from nodejs.org, copy this folder, run
  `npm install --omit=dev` (nothing to install, the database is built into Node.js), start
  `node --disable-warning=ExperimentalWarning server/index.js` as a Windows service (for example with
  NSSM), and put IIS (with URL Rewrite + ARR) or Caddy in front for HTTPS. Set the same environment
  variables as in `.env.example`.
* Any cloud account the company already pays for works the same way (a VM or a container service with a
  persistent disk). **No new purchase is needed** to run the studio itself; it uses the company's
  existing AI subscription keys.

## 2. Install with Docker (Linux VM)

1. Copy this whole folder to the server (for example `/opt/ebg-studio`).
2. Create the settings file: `cp .env.example .env` and set at least
   ```
   STUDIO_DOMAIN=studio.theebg.com
   ALLOWED_EMAIL_DOMAINS=theebg.com
   APP_SECRET=<a long random string, e.g. from: openssl rand -hex 32>
   ```
3. Point the DNS name `studio.theebg.com` at the server, and open ports 80 and 443.
4. Start: `docker compose up -d --build`
5. Open `https://studio.theebg.com`. The first time, the server shows a setup code
   (`docker compose logs studio | grep -i setup`), which you enter to create the first admin.

### HTTPS

* **Public DNS name:** nothing else to do. The included Caddy container obtains and renews the
  certificate automatically.
* **Internal-only name (intranet/VPN):** use the company certificate. Put the `.crt`/`.key` in
  `deploy/certs/`, mount the folder in `docker-compose.yml`, and add
  `tls /etc/caddy/certs/studio.crt /etc/caddy/certs/studio.key` to `deploy/Caddyfile`.
* With any other reverse proxy (nginx, IIS, a cloud load balancer): forward to port 8080, allow
  uploads up to 60 MB and responses up to 10 minutes, and keep `COOKIE_SECURE=1` and `TRUST_PROXY=1`.

## 3. Move the current studio (brand kits, history, accounts, keys)

On the computer that runs the studio today:

1. Stop it (close the studio window or run `Restart EBG Studio.bat` and close it).
2. Copy **both** `data/studio.db` and `data/secret.key`. The key file is required to read the saved
   API keys. Without it, admins simply paste the keys again.
3. On the server: `docker compose up -d` once (creates the volume), then
   `docker compose cp studio.db studio:/data/studio.db` and
   `docker compose cp secret.key studio:/data/secret.key`, then `docker compose restart studio`.

Everything (brand kits, custom fonts, logos, assets, generated images, history, accounts, AI settings)
comes across in that one database file.

## 4. Add colleagues

Admin → People → name + work email → the studio shows a one-time password to send privately. Each
person sets their own password on first sign-in. Make one or two people admins; everyone else is a member.
Brands are added in **Brand Kits** with no code changes: logo(s), colours, fonts (Google fonts or
uploaded files), guidelines, product photos and reference creatives.

## 5. Control cost

* Admin → AI settings: images per person per day, AI requests per person per day, image quality
  (medium is a good default).
* Admin → Usage by person: enter the price per image and per text request from your provider's price
  list, plus a monthly budget; the table shows each person's usage and the estimated spend, and warns
  when the month goes over budget.
* `AI_IMAGE_CONCURRENCY` (default 4) limits how many images are generated at the same time across the
  company; extra requests wait in the queue instead of failing.

## 6. Backup and recovery

* Automatic: a consistent copy of the database every day in `./backups` (the last `BACKUP_KEEP`, default 14).
  **Copy that folder off the server** with your normal backup tool (daily).
* Manual: Admin → Back up now / Download backup.
* Keep a copy of `secret.key` (or the `APP_SECRET` value) somewhere safe; it is needed to read saved API keys.
* **Restore:** `docker compose stop studio`, copy the chosen backup over the database
  (`docker compose cp backups/studio-<date>-daily.db studio:/data/studio.db`), then `docker compose start studio`.

## 7. Updating the studio

Copy the new version of the folder over the old one (the `data` volume and `backups` are untouched),
then `docker compose up -d --build`. A backup is taken automatically within the next hour; take a
manual one first if you prefer.

## 8. Checks after go-live

* `https://studio.theebg.com/healthz` answers `{"ok":true}`.
* Admin → AI settings → **Test creative brain** and **Test image generation** both say "Working".
* Two people sign in on different computers and generate at the same time; both appear in the shared
  history, and Admin → Usage shows both.

## Known limits

* Sign-in is email + password. Google Workspace / Microsoft 365 single sign-on can be added once the
  company chooses one.
* One server with one database file suits a team of up to a few hundred people.
