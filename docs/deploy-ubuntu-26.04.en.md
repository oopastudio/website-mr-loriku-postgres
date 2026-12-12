# Deploying Mr. Loriku on Ubuntu 26.04 (VPS)

How to install and run this repository (Next.js 15 + React 19, Drizzle ORM, PostgreSQL) on a fresh Ubuntu 26.04 server, behind nginx with HTTPS, with the background worker running as a service.

Indonesian version: [deploy-ubuntu-26.04.id.md](deploy-ubuntu-26.04.id.md) (same structure, same section numbers).

**How to read this guide**

- Every `npm run …` command, script and environment variable below exists in this repository (`package.json`, `scripts/`, `.env.example`). Nothing else is assumed to exist.
- Lines marked **Assumption** are choices this guide makes where the repository says nothing. Lines marked **Owner decision** need Han (the owner) or whoever runs the server to decide.
- Placeholders are written in capitals: `DOMAIN` (e.g. `mrloriku.com`), `DEPLOY_USER`, `DB_PASSWORD`. Never put real passwords, API keys or secrets in this document, in git, or in a chat.
- `NOTES.md` records that this repository is meant to deploy through **Coolify** (see the first line of `.env.example`). This guide is the plain-VPS route without Coolify. **Owner decision:** which of the two is used in production. If Coolify is used, Coolify takes over building and running (sections 4.3, 4.7, 5 and 6), but the database rules (3), the environment variables (4.2), the migration and seeding rules (4.4–4.6), the worker (5.2 — it must run as its own process there too), first staff login (8), integrations (9) and the update rules (10) still apply.

---

## Contents

0. [What gets installed](#0-what-gets-installed)
1. [Server preparation](#1-server-preparation)
2. [Node.js](#2-nodejs)
3. [PostgreSQL](#3-postgresql)
4. [Application: clone, `.env.local`, install, migrate, seed, import, build](#4-application)
5. [Services: web app and worker (systemd)](#5-services-web-app-and-worker-systemd)
6. [nginx and HTTPS (Let's Encrypt)](#6-nginx-and-https-lets-encrypt)
7. [Scheduled jobs: daily jobs and backups](#7-scheduled-jobs-daily-jobs-and-backups)
8. [First staff login and two-factor (TOTP)](#8-first-staff-login-and-two-factor-totp)
9. [Optional integrations: email, Xero, Branditall WMS](#9-optional-integrations)
10. [Updating and redeploying](#10-updating-and-redeploying)
11. [Rollback](#11-rollback)
12. [Health checks](#12-health-checks)
13. [Troubleshooting](#13-troubleshooting)
14. [Open decisions for the owner](#14-open-decisions-for-the-owner)

---

## 0. What gets installed

| Part | What it is | Where it comes from in the repo |
|---|---|---|
| Web app | `next start` serving the storefront, back office (`/staff`), till API and webhooks | `npm run build`, `npm run start` |
| Worker | Long-running process that sends outbox messages (email, push, exports, WMS calls) with retries, expires approvals and runs the daily jobs | `npm run worker` → `scripts/worker.ts` |
| PostgreSQL 17 | One database for everything | `README.md`, `NOTES.md` ("PostgreSQL 17"), `scripts/db-backup.sh` asks for PostgreSQL 17 client tools |
| nginx | Reverse proxy, TLS, upload size limits | not in the repo (this guide) |
| Files on disk | Customer uploads: `storage/quote-photos` and `storage/embroidery-logos` (git-ignored), database dumps in `backups/` | `app/api/quote/_store.ts`, `app/api/embroidery/_logos.ts`, `scripts/db-backup.sh` |

There is no Dockerfile, docker-compose file, systemd unit, pm2 file or nginx file in the repository. The ones below are written for this guide.

Important facts from the code that shape the setup:

- **Configuration lives in `.env.local`**, not `.env`. `drizzle.config.ts`, `scripts/worker.ts`, `scripts/seed.ts`, `scripts/import-catalog.ts`, `scripts/db-backup.sh` and the other scripts all read `.env.local`; Next.js reads it too.
- **The web server runs pending migrations when it starts** (`instrumentation-node.ts`), unless `SKIP_DB_MIGRATE=1`. See section 4.5 for why production should set it.
- **The daily jobs run inside the worker**, not from cron (section 7).
- **The worker and the scripts need devDependencies** (`tsx` is a devDependency), so install with dev dependencies included.

---

## 1. Server preparation

Run as root (or with `sudo`) on the new VPS.

### 1.1 Updates and basic packages

```bash
apt update && apt full-upgrade -y
apt install -y git curl ca-certificates gnupg ufw unattended-upgrades
timedatectl set-timezone UTC   # Assumption: server clock in UTC; the app stores timestamptz and handles Dili time itself
reboot                          # if the upgrade installed a new kernel
```

Turn on automatic security updates:

```bash
dpkg-reconfigure -plow unattended-upgrades
```

### 1.2 A user for deploying

**Assumption:** one non-root user, here `DEPLOY_USER` (e.g. `mrloriku`), owns the code and runs both services.

```bash
adduser DEPLOY_USER
usermod -aG sudo DEPLOY_USER
# copy your SSH public key to the new user
mkdir -p /home/DEPLOY_USER/.ssh
cp /root/.ssh/authorized_keys /home/DEPLOY_USER/.ssh/
chown -R DEPLOY_USER:DEPLOY_USER /home/DEPLOY_USER/.ssh
chmod 700 /home/DEPLOY_USER/.ssh && chmod 600 /home/DEPLOY_USER/.ssh/authorized_keys
```

### 1.3 SSH

Log in as `DEPLOY_USER` in a second terminal **before** changing SSH, so you can't lock yourself out. Then:

```bash
cat > /etc/ssh/sshd_config.d/10-hardening.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF
sshd -t && systemctl restart ssh
```

### 1.4 Firewall

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 'Nginx Full'   # after nginx is installed (section 6); or: ufw allow 80/tcp && ufw allow 443/tcp
ufw enable
ufw status verbose
```

PostgreSQL (5432) and the Next.js port (3000) are **not** opened: both listen on localhost only.

---

## 2. Node.js

`package.json` asks for `"node": ">=20"` and the project uses Next.js 15.5 and React 19. **Assumption:** use the current Node.js LTS line (22.x), installed from NodeSource so the version is known and updatable. Any LTS ≥ 20 meets `engines`; check the version the team uses locally (`node -v`) and match it.

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
less /tmp/nodesource_setup.sh          # read it before running it
sudo bash /tmp/nodesource_setup.sh
sudo apt install -y nodejs
node -v && npm -v
```

Build tools are only needed if a native package has no prebuilt binary for the platform (`@node-rs/argon2` ships prebuilt Linux binaries):

```bash
sudo apt install -y build-essential   # optional
```

---

## 3. PostgreSQL

### 3.1 Install PostgreSQL 17

The project is built and tested on PostgreSQL 17 (`README.md`, `NOTES.md`), and `scripts/db-backup.sh` stops with "install PostgreSQL 17 client tools" if `pg_dump` is missing. **Assumption:** install 17 from the PostgreSQL project's apt repository (PGDG), so server and `pg_dump` versions match. Ubuntu 26.04's own `postgresql` package may be a newer major version; if you use it instead, make sure `pg_dump` is the same major version as the server.

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh   # adds the PGDG repository
sudo apt install -y postgresql-17 postgresql-client-17
sudo systemctl enable --now postgresql
pg_lsclusters
```

If PGDG has no packages for 26.04 yet when you install, that script will say so; then use Ubuntu's package and keep the note above about matching `pg_dump`.

PostgreSQL listens on `localhost` by default; leave it that way.

### 3.2 Database and roles

The repository's own setup file is `scripts/db-roles.sql`: **one login (`mrloriku`) owns the database and is used by the site, migrations and scripts**. `.env.example` also allows a second login: `MIGRATION_DATABASE_URL` is "a separate login that owns the tables, for migrations, imports and backups (defaults to `DATABASE_URL`)".

**Option A — one login (the repository's default, recommended to start):**

```bash
cd ~/mrloriku   # after cloning, section 4.1; or copy the file over
sudo -u postgres psql -d postgres -v app_password="'DB_PASSWORD'" -f scripts/db-roles.sql
```

That creates role `mrloriku` and database `mrloriku` (UTF8, owner `mrloriku`). Then in `.env.local`:

```
DATABASE_URL=postgres://mrloriku:DB_PASSWORD@127.0.0.1:5432/mrloriku
MIGRATION_DATABASE_URL=
```

Generate a strong password without special URL characters, e.g. `openssl rand -hex 24`. (If the password contains `@ : / ? #`, it must be URL-encoded inside the URL.)

**Option B — two logins (owner + app user). Assumption: not scripted in the repo.** The table owner runs migrations, imports and backups; the app login only reads and writes rows. The repository gives no grant script, so this is a sketch; test it on staging first:

```sql
-- as postgres, after scripts/db-roles.sql created the owner "mrloriku"
CREATE ROLE mrloriku_app LOGIN PASSWORD 'APP_DB_PASSWORD';
\c mrloriku
GRANT CONNECT ON DATABASE mrloriku TO mrloriku_app;
GRANT USAGE ON SCHEMA public TO mrloriku_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mrloriku_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO mrloriku_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mrloriku IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mrloriku_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mrloriku IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO mrloriku_app;
```

Caveats for option B, from the code:
- The web server's start-up step (`instrumentation-node.ts`) runs migrations with `MIGRATION_DATABASE_URL` if set, else `DATABASE_URL`, and also runs `setval(...)` on a sequence. If the owner URL sits in `.env.local`, the web process has the owner's password anyway, which removes most of the benefit. With option B, set `SKIP_DB_MIGRATE=1` and pass `MIGRATION_DATABASE_URL` only on the command line when you migrate, import or back up (`MIGRATION_DATABASE_URL=… npm run db:migrate`): `drizzle.config.ts`, `scripts/db.ts` and `scripts/db-backup.sh` read it from the environment first.
- **Owner decision:** A or B. The repo's tests and notes assume A.

### 3.3 Backups

`npm run db:backup` runs `scripts/db-backup.sh backup`: a `pg_dump --format=custom --no-owner` of the database in `MIGRATION_DATABASE_URL` (else `DATABASE_URL`) into `backups/<database>-<UTC time>.dump` inside the repository folder. Other commands of the same script:

```bash
scripts/db-backup.sh list                 # list dumps
scripts/db-backup.sh restore backups/FILE.dump   # asks you to type the database name to confirm
```

Brief rule A1.6 (quoted in the script): **back up before every migration.** Nightly backups are set up in section 7.2.

What the repository does **not** do yet (from `NOTES.md`, "Next" item 3 and decision 2): copy backups off the server, WAL archiving and point-in-time recovery. **Owner decision:** the off-server backup target. Until then, dumps live on the same disk as the database, which does not protect against losing the server.

---

## 4. Application

All as `DEPLOY_USER`.

### 4.1 Clone

The repository is `github.com/oopastudio/website-mr-loriku-postgres`. **Assumption:** it is private, so the server needs read access: a read-only deploy key is the usual way.

```bash
ssh-keygen -t ed25519 -C "mrloriku-vps-deploy" -f ~/.ssh/github_deploy -N ""
cat ~/.ssh/github_deploy.pub   # add on GitHub: repository → Settings → Deploy keys (read-only)
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_deploy
  IdentitiesOnly yes
EOF
git clone git@github.com:oopastudio/website-mr-loriku-postgres.git ~/mrloriku
cd ~/mrloriku
git checkout main
```

**Assumption:** the app lives in `/home/DEPLOY_USER/mrloriku`. All paths below use that.

### 4.2 `.env.local`

Copy the template and fill it in. The file is git-ignored (`.env*` in `.gitignore`); keep it readable only by the deploy user.

```bash
cp .env.example .env.local
chmod 600 .env.local
nano .env.local
```

Every variable in `.env.example`, grouped:

**Required to run the site**

| Variable | What to put | Notes |
|---|---|---|
| `DATABASE_URL` | `postgres://USER:DB_PASSWORD@127.0.0.1:5432/mrloriku` | Must start with `postgres://` or `postgresql://` (`scripts/db.ts` refuses anything else) |
| `ORGANISATION_ID` | `1` | `organisations.id` this site serves; code defaults to 1 |
| `APP_SECRET` | output of `openssl rand -hex 32` | Encrypts two-factor secrets and signs cookies. **Never change it after staff have enrolled two-factor**: their TOTP secrets can no longer be decrypted. Keep a copy in the owner's password manager. |
| `SITE_URL` | `https://DOMAIN` | Used in email links |
| `RESEND_API_KEY` | Resend key with sending access | Without it emails only go to the worker's log (section 9.1) |
| `EMAIL_FROM` | e.g. `Mr. Loriku <orders@DOMAIN>` | Address on the domain verified in Resend |

**Optional**

| Variable | What it does |
|---|---|
| `MIGRATION_DATABASE_URL` | Separate table-owner login for migrations, imports and backups (section 3.2). Empty → `DATABASE_URL` |
| `SKIP_DB_MIGRATE` | `1` stops the web server running migrations when it starts (section 4.5) |
| `EMAIL_REPLY_TO` | Where customer replies go, if not the From address |
| `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`, `XERO_SCOPES` | Xero (section 9.2). Leave empty until Xero is used |
| `WMS_API_URL`, `WMS_API_KEY`, `WMS_WEBHOOK_SECRET`, `WMS_WAREHOUSE`, `WMS_CHANNEL` | Branditall warehouse (section 9.3). Empty URL or key → nothing is sent to the WMS |
| `QUOTE_PHOTO_DIR` (commented out in the template) | Folder for photos customers attach to quote requests. Default `storage/quote-photos` |

Not in `.env.example` but read by the code: `EMBROIDERY_LOGO_DIR` (default `storage/embroidery-logos`, `app/api/embroidery/_logos.ts`).

**Maintenance scripts and tests only — leave empty on the production server**

| Variable | Used by |
|---|---|
| `TEST_DATABASE_URL` | vitest, local only. Never point it at production |
| `STAGING_DATABASE_URL`, `STAGING_MIGRATION_DATABASE_URL` | `db:seed -- staging`, `scripts/db-backup.sh … staging` |
| `STORE_URL` | `scripts/export-shopify.mjs` |
| `STAFF_EMAIL` | `npm run suppliers:import` (actor recorded in the audit log) |

**Assumption:** upload folders stay under the app folder (`storage/`, git-ignored). They are customer files: include them in backups (section 7.2). If you prefer them outside the code folder, set `QUOTE_PHOTO_DIR` and `EMBROIDERY_LOGO_DIR` to e.g. `/var/lib/mrloriku/…` and give `DEPLOY_USER` write access.

### 4.3 Install dependencies

```bash
cd ~/mrloriku
npm ci --include=dev
```

`--include=dev` matters: `tsx` (used by `npm run worker`, `db:seed`, `db:import`, `wms:reconcile` …), `dotenv` (read by `drizzle.config.ts`) and the build's lint tools are devDependencies. If `NODE_ENV=production` is set in the shell, plain `npm ci` would skip them.

### 4.4 Migrate

```bash
npm run db:migrate     # drizzle-kit migrate: applies lib/db/migrations (0000_init … 0003_wms_orders)
```

On a fresh, empty database there is nothing to back up yet. On any database with data, run `npm run db:backup` first (section 10).

`NOTES.md` (10 Dec 2026): "The database must be empty or already on this migration set: an older schema makes the first migration fail." Do not point this build at a database created by the old MySQL/MariaDB build or by older Postgres migrations.

### 4.5 Production rule for automatic migrations

`instrumentation-node.ts` applies any pending migration every time the web server starts. That is convenient on Coolify, but it means a plain `git pull` + restart would migrate production **without a backup and without the owner's OK**, which the project's rules require (A1.6, and the WMS migrations in particular).

**Recommendation (Owner decision):** in production set

```
SKIP_DB_MIGRATE=1
```

and always migrate by hand with `npm run db:backup && npm run db:migrate` (section 10). The rest of the start-up step (granting permissions added after the first deploy, filling the organisation row and missing cent prices) still runs.

### 4.6 Seed and import the catalogue

Order from `NOTES.md` (10 Dec 2026, "Fresh setup"): migrate, `db:seed`, `db:import`, `db:seed` again to place products.

```bash
NODE_ENV=production npm run db:seed    # organisation, location DIL-01, currencies, settings, the 6 roles and permission matrix,
                                       # category tree, SUP-WMS supplier. Safe to re-run.
npm run db:import                      # replaces the catalogue tables with data/products.json and data/collections.json
NODE_ENV=production npm run db:seed    # again: places imported products into categories
```

`NODE_ENV=production` on the seed is a safety catch: `scripts/seed.ts` then refuses the `test-staff` option.

**Never run on production:**
- `npm run db:seed -- test-staff` — creates one test account per role with passwords that are in git (`scripts/seed.ts`). `NOTES.md`: "Never create them on the VPS's production database."
- `npm run db:seed-demo` — fake trading data, dev only.
- `npm run dev:totp` — refuses in production anyway.

**Careful with `db:import` later:** it replaces the whole catalogue. `NOTES.md` warns that it would undo the catalogue clean-up (`npm run catalogue:apply`). After the first setup, only re-run it deliberately, with a backup.

**Owner decision:** whether to run `npm run catalogue:apply` (the catalogue clean-up: naming, categories) on production. `NOTES.md`: "Not run on production: needs Han's go-ahead and `npm run db:backup` first." Preview with `npm run catalogue:apply -- --dry-run`; it can be undone with `--undo <batch>`.

### 4.7 Build

```bash
npm run build
```

Output goes to `.next/` (`next.config.ts` uses `.next` in production). The build reads `.env.local`; rebuild after changing variables that are used at build time. **Assumption:** to be safe, rebuild and restart after any `.env.local` change.

Quick test before the services exist:

```bash
npm run start -- -H 127.0.0.1 -p 3000
# in another terminal:
curl -I http://127.0.0.1:3000/
```

Look for `[catalog] Loaded N products and M collections from the database` in the output. Stop it with Ctrl+C.

---

## 5. Services: web app and worker (systemd)

**Assumption:** systemd (part of Ubuntu, no extra package) rather than pm2. Both units run as `DEPLOY_USER`, restart on failure and log to the journal.

Check where `npm` is: `which npm` (NodeSource installs `/usr/bin/npm`).

### 5.1 Web app

`/etc/systemd/system/mrloriku-web.service`:

```ini
[Unit]
Description=Mr. Loriku web (Next.js)
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=DEPLOY_USER
Group=DEPLOY_USER
WorkingDirectory=/home/DEPLOY_USER/mrloriku
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run start -- -H 127.0.0.1 -p 3000
Restart=on-failure
RestartSec=5
# Next.js reads .env.local from WorkingDirectory itself; no EnvironmentFile needed.

[Install]
WantedBy=multi-user.target
```

`-H 127.0.0.1` keeps the app off the public interface; only nginx reaches it. Port 3000 is an assumption; change it in both this unit and nginx.

### 5.2 Worker

`/etc/systemd/system/mrloriku-worker.service`:

```ini
[Unit]
Description=Mr. Loriku worker (outbox, approvals, daily jobs)
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=DEPLOY_USER
Group=DEPLOY_USER
WorkingDirectory=/home/DEPLOY_USER/mrloriku
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run worker
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

The worker (`scripts/worker.ts`) stops cleanly on SIGTERM after its current batch. Run **exactly one** worker: the code has no note about several workers sharing a database. (**Assumption:** one is enough; don't scale it without checking `lib/outbox`.)

### 5.3 Enable, start, logs

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mrloriku-web mrloriku-worker
systemctl status mrloriku-web mrloriku-worker
journalctl -u mrloriku-web -f        # web logs ([setup], [catalog], errors)
journalctl -u mrloriku-worker -f     # worker logs ([worker] sent …, daily: …)
```

Let the deploy user restart the two services without a full sudo password prompt (optional, **assumption**):

```bash
echo 'DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart mrloriku-web, /usr/bin/systemctl restart mrloriku-worker, /usr/bin/systemctl status mrloriku-web, /usr/bin/systemctl status mrloriku-worker' | sudo tee /etc/sudoers.d/mrloriku
sudo visudo -cf /etc/sudoers.d/mrloriku
```

Keep the journal from filling the disk (optional): set `SystemMaxUse=500M` in `/etc/systemd/journald.conf`, then `sudo systemctl restart systemd-journald`.

---

## 6. nginx and HTTPS (Let's Encrypt)

### 6.1 Install

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo ufw allow 'Nginx Full'
```

Point DNS first: `A` (and `AAAA` if used) records for `DOMAIN` and `www.DOMAIN` to the VPS. **Owner decision:** whether `www` redirects to the bare domain or the other way round; below the bare domain is the main one.

### 6.2 Site file

Body sizes come from the code:
- embroidery logo upload: 15 MB file + 64 KB form overhead (`app/api/embroidery/_logos.ts`, `upload/route.ts`);
- quote photo upload: 10 MB (`app/api/quote/upload/route.ts`);
- WMS webhook: refused above 1,000,000 bytes (`app/api/webhooks/wms/route.ts`).

So 20 MB for the site, 1 MB for the webhook.

**Client IP:** the app takes the **first** entry of `X-Forwarded-For` as the client's IP (sign-in lockout, rate limits, audit log: `lib/auth/staff.ts`, `app/api/quote/_store.ts`, `app/api/v1/till/auth.ts`). nginx must therefore **replace** that header with the real address, not append to what the client sent; otherwise anyone can fake their IP and dodge the lockout. (If a CDN such as Cloudflare is put in front later, this needs to change to the CDN's real-IP header.)

`/etc/nginx/sites-available/mrloriku`:

```nginx
upstream mrloriku_web {
    server 127.0.0.1:3000;
    keepalive 16;
}

server {
    listen 80;
    listen [::]:80;
    server_name DOMAIN www.DOMAIN;

    client_max_body_size 20m;

    # WMS webhooks: the signature covers the raw body; nginx passes it unchanged. 1 MB is the app's own limit.
    location = /api/webhooks/wms {
        client_max_body_size 1m;
        proxy_pass http://mrloriku_web;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";
    }

    location / {
        proxy_pass http://mrloriku_web;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;   # replace, don't append (see above)
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header Connection "";
        proxy_read_timeout 120s;   # Assumption: room for PDF generation and large exports
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/mrloriku /etc/nginx/sites-enabled/mrloriku
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

### 6.3 Certificate

```bash
sudo certbot --nginx -d DOMAIN -d www.DOMAIN --redirect
sudo certbot renew --dry-run
systemctl list-timers | grep certbot   # renewal runs automatically
```

certbot adds the `listen 443 ssl` block and the HTTP → HTTPS redirect to the same file.

HTTPS is not optional: in production the staff cookie is `__Host-ml_staff` with `Secure` (`lib/auth/staff.ts`), and the customer cookie `__Host-ml_customer` too. Over plain HTTP, sign-in appears to work but the browser drops the cookie. The app also sends `Strict-Transport-Security … preload` in production (`next.config.ts`), so once a browser has visited over HTTPS it won't accept HTTP for two years.

---

## 7. Scheduled jobs: daily jobs and backups

### 7.1 Daily jobs: no cron needed

`scripts/worker.ts` checks every minute and calls `runDailyJobs` (`modules/reporting/service.ts`), which runs each job once a day after closing time (Settings, default 21:00 Dili): end-of-day summary to the Owner, expiry alerts (90 and 30 days), unmatched bank lines (2 days), and — when `WMS_API_URL` and `WMS_API_KEY` are set — it queues `wms.reconcile`, which the same worker then runs. Each job is claimed once per day in the database, so restarts don't repeat it.

So: **if the worker service is running, the daily jobs run.** Nothing to add to cron. Check with `journalctl -u mrloriku-worker | grep daily`.

### 7.2 Nightly backup (systemd timer)

**Assumption:** 02:30 server time (UTC = 11:30 in Dili), keep 14 days locally. **Owner decision:** the retention and the off-server copy.

`/etc/systemd/system/mrloriku-backup.service`:

```ini
[Unit]
Description=Mr. Loriku database backup
After=postgresql.service

[Service]
Type=oneshot
User=DEPLOY_USER
WorkingDirectory=/home/DEPLOY_USER/mrloriku
ExecStart=/home/DEPLOY_USER/mrloriku/scripts/db-backup.sh backup
# Assumption: keep 14 days of dumps
ExecStartPost=/usr/bin/find /home/DEPLOY_USER/mrloriku/backups -name '*.dump' -mtime +14 -delete
```

`/etc/systemd/system/mrloriku-backup.timer`:

```ini
[Unit]
Description=Nightly Mr. Loriku database backup

[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mrloriku-backup.timer
sudo systemctl start mrloriku-backup.service   # one run now, to test
ls -lh ~/mrloriku/backups/
```

Also back up the customer uploads, which are not in the database: `~/mrloriku/storage/` (or the folders in `QUOTE_PHOTO_DIR` / `EMBROIDERY_LOGO_DIR`). **Assumption/Owner decision:** copy `backups/` and `storage/` off the server nightly (e.g. `rsync` or `rclone` to storage the owner chooses). The repository has no script for this.

Test a restore now and then, on a **staging** database, not production: `scripts/db-backup.sh restore backups/FILE.dump staging` (uses `STAGING_MIGRATION_DATABASE_URL` / `STAGING_DATABASE_URL`).

---

## 8. First staff login and two-factor (TOTP)

### 8.1 How sign-in works (from the code)

- Back office: `https://DOMAIN/staff/login` (the old `/admin` paths redirect to `/staff`).
- Step 1: email and password. Step 2: six-digit code from an authenticator app. On the first sign-in a staff member without two-factor is sent to enrolment: the page shows a QR code (and the secret) to scan, then asks for a code (`modules/identity/service.ts`: `signIn` → `startEnrollment` → `verifyTwoFactor`). The second step must be finished within 10 minutes of the password.
- TOTP: 6 digits, 30 seconds, one step of clock drift. **The server clock must be right**: Ubuntu runs `systemd-timesyncd` by default; check with `timedatectl` (`System clock synchronized: yes`).
- Lockout: 5 failures per account or 30 per IP in 15 minutes. Passwords: at least 10 characters (Argon2id).
- Staff sessions: 12 hours idle.
- The two-factor secrets are encrypted with `APP_SECRET` (section 4.2): don't change it.

### 8.2 Creating the first Owner — gap in the repository

Staff are created in the back office at **Staff → New** (`/staff/staff/new`, `createStaffAction`), which needs someone who is already signed in with permission to do so. The repository has **no command to create the first real Owner** on an empty production database: the only seeding of staff is `db:seed -- test-staff`, whose accounts and passwords are in git and are refused when `NODE_ENV=production`.

**Owner decision — how to create the first Owner account.** Options:
1. (**Recommended**) Have the developer add a small one-off script (e.g. `scripts/create-owner.ts`) that uses `hashSecret` from `modules/identity/passwords.ts` and inserts one staff row with the Owner role, asking for name, email and password interactively, so no password is in git or shell history. It does not exist yet; this guide does not invent it.
2. Set up the database on a trusted machine, create the Owner there, and restore that dump onto the server (section 3.3).

Do **not** use the test accounts on production, not even temporarily.

### 8.3 After the first Owner exists

1. The Owner signs in at `/staff/login`, scans the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, …) and enters the code. Two-factor is now on.
2. The Owner keeps `APP_SECRET` and their recovery plan somewhere safe: **assumption** — there are no backup codes in the code; another Owner can reset two-factor for a staff member (`resetCredentials` with "reset two-factor"), so having **two** Owner-level people avoids a lock-out.
3. The Owner creates the other staff at Staff → New (role and location). Each enrols two-factor at their first sign-in.
4. Tills: register each till device at Devices (`/staff/devices`), at location DIL-01. Staff unlock the till with their PIN.

---

## 9. Optional integrations

### 9.1 Email (Resend)

From `NOTES.md` (decided 2 Nov 2026) and `lib/email/send.ts`: all email goes through **Resend**, sent by the worker from the outbox.

1. Create a Resend account, add and verify `DOMAIN` (SPF and DKIM DNS records Resend shows).
2. Create an API key with sending access. Put it in `RESEND_API_KEY`; set `EMAIL_FROM` (on the verified domain), `SITE_URL`, optionally `EMAIL_REPLY_TO`.
3. `sudo systemctl restart mrloriku-worker mrloriku-web`.
4. Without `RESEND_API_KEY`, emails are only written to the worker's log **and counted as sent** — they are not retried later. Set the key before going live.
5. Test: trigger a customer sign-in code or a contact form and watch `journalctl -u mrloriku-worker -f`. Failed messages show in the back office at Outbox (`/staff/outbox`).

Free plan limits noted in `NOTES.md`: 3,000 a month, 100 a day.

### 9.2 Xero

From `NOTES.md` (M7) and `modules/finance/xero.ts`:

1. Create an app at developer.xero.com. Register the redirect URI **exactly**: `https://DOMAIN/staff/settings/accounting/callback`. (`.env.example` and the code comment still show `/admin/settings/accounting/callback`; `/admin` now redirects to `/staff`, but Xero compares the URI literally, so register and set the `/staff/…` form. **Assumption:** this is the current callback route, `app/(admin)/staff/(app)/settings/accounting/callback`.)
2. Set `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI` in `.env.local`. Leave `XERO_SCOPES` empty unless the Xero app uses Xero's newer granular scopes.
3. Restart both services. The Owner connects from the back office (Settings → Accounting, `/staff/settings/accounting`; journals are sent from Finance → Xero sync).
4. Xero must be set up in **USD**, and the account codes in Settings must exist in Xero's chart of accounts (also 1310, 1350, 2150, 4100 and 5900 for the WMS link).

### 9.3 Branditall warehouse (WMS)

The WMS link was built in PR #1 (oopastudio/website-mr-loriku-postgres#1, branch `claude/wms-catalogue-link-c5e885`). **Everything in this section applies after PR #1 is merged** and deployed. (At the time of writing, this repository's `main` already contains the merge commits for #1 and #2 — `71ea5ea` and `96e4f6a`; check `git log` on the server before relying on it.)

**Migrations.** PR #1 adds `0002_wms_link` and `0003_wms_orders`. In production: **database backup first, and Han's OK** before they run. With `SKIP_DB_MIGRATE=1` (section 4.5) they only run when you do:

```bash
npm run db:backup
npm run db:migrate
```

Each migration file has its reverse SQL in its header; the project keeps no down migrations, so the real undo is restoring the backup taken just before (section 11).

**Variables** (in `.env.local`; never in git or in this document):

| Variable | Value |
|---|---|
| `WMS_API_URL` | Base address of the WMS, **without** `/api/v1` |
| `WMS_API_KEY` | API key of business unit BRD, limited to channel ML-TOKO (scopes `skus:write`, `listings:write`, `orders:*`, `stock:read`, `shipments:read`) — get it from the WMS administrator |
| `WMS_WEBHOOK_SECRET` | Secret the WMS signs webhooks with (`X-WMS-Signature`). Without it the webhook answers 503 |
| `WMS_WAREHOUSE` | Default `BRD-DIL` |
| `WMS_CHANNEL` | Default `ML-TOKO` |

Leave `WMS_API_URL` or `WMS_API_KEY` empty and nothing is sent to the WMS.

**Webhook.**
- Endpoint: `POST https://DOMAIN/api/webhooks/wms`. nginx passes the raw body (up to 1 MB) — section 6.2 already does this; don't add anything that rewrites the body.
- Register it in the WMS (Integrations → Webhooks) for `order.received`, `order.cancelled`, `order.short_closed`, `order.shipped` **and `replenishment.shipped`, subscribed explicitly by name**: it is not covered by `order.*` or `*`.
- Events are stored once and processed by the worker, so the worker must be running.

**Reconciliation.** Daily, `runDailyJobs` queues `wms.reconcile` and the outbox worker runs it (owner and accountant are notified of issues). By hand, any time (reads only):

```bash
npm run wms:reconcile
```

**Before linking items:** fill Settings → Purchasing and stock → "Warehouse (WMS): category codes" with the warehouse's category codes (empty by default, so every sync would fail with "No warehouse category"). Link status, orders and failed webhook events are at Settings → Warehouse (WMS) (`/staff/settings/wms`). `npm run wms:sku-report` writes a CSV of SKU problems to `exports/` (reads only).

---

## 10. Updating and redeploying

Order: **backup → pull → install → migrate → build → restart → check.** As `DEPLOY_USER` in `~/mrloriku`:

```bash
cd ~/mrloriku
git fetch origin
git log --oneline HEAD..origin/main          # what is coming
git diff --stat HEAD..origin/main -- lib/db/migrations   # any new migrations?

npm run db:backup                            # always, before anything else
git rev-parse HEAD > ~/mrloriku-last-deploy  # commit to go back to (section 11)

git pull --ff-only origin main
npm ci --include=dev
npm run db:migrate                           # only with the owner's OK if new migrations came in
npm run build
sudo systemctl restart mrloriku-web mrloriku-worker
```

Then run the checks in section 12.

Notes:
- If `git diff` shows new files in `lib/db/migrations`, stop and get the owner's OK before `db:migrate` (project rule: backup first, Han approves production migrations).
- `npm run build` while the old server is still running is fine on this setup; the restart switches over. Expect a few seconds of 502 from nginx during the restart. **Assumption:** that is acceptable; zero-downtime deploys are not covered here.
- `~/mrloriku-last-deploy` sits outside the repository on purpose, so `git status` stays clean.
- Before deploying, the developer is expected to have run `npm run check` (typecheck, lint, `db:check`, tests, build) — see `package.json`. Don't run the tests on the server: they need `TEST_DATABASE_URL` and must never touch the live database.

---

## 11. Rollback

**Code only (no new migration in the release):**

```bash
cd ~/mrloriku
git checkout "$(cat ~/mrloriku-last-deploy)"   # or the commit hash you noted
npm ci --include=dev
npm run build
sudo systemctl restart mrloriku-web mrloriku-worker
```

Return to `main` later with `git checkout main && git pull --ff-only`.

**Code and database (the release ran a migration):** there are no down migrations. `npm run db:down` (`scripts/db-down.ts`) only prints a message telling you to restore the backup and exits. Each migration runs in a transaction, so a migration that **failed** left nothing half-applied; a migration that **applied** is undone by restoring the backup taken just before the deploy:

```bash
sudo systemctl stop mrloriku-web mrloriku-worker
scripts/db-backup.sh restore backups/mrloriku-YYYYMMDDTHHMMSSZ.dump   # type the database name to confirm
git checkout "$(cat ~/mrloriku-last-deploy)"
npm ci --include=dev && npm run build
sudo systemctl start mrloriku-web mrloriku-worker
```

Anything written to the database between the backup and the restore (orders, till sales synced, webhook events) is lost. Tills keep their offline sales and sync again; web orders in that window must be re-entered by hand. Prefer rolling forward with a fix when the release has been live for a while.

---

## 12. Health checks

The application has **no dedicated health endpoint**. **Assumption:** these checks are enough; adding `/api/health` is a possible follow-up.

```bash
systemctl is-active mrloriku-web mrloriku-worker postgresql nginx
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/          # 200 from the app itself
curl -sS -o /dev/null -w '%{http_code}\n' https://DOMAIN/                  # 200 through nginx and TLS
curl -sS -o /dev/null -w '%{http_code}\n' https://DOMAIN/staff/login       # 200
journalctl -u mrloriku-web --since "10 min ago" | grep -E '\[catalog\]|\[setup\]|Error'
journalctl -u mrloriku-worker --since "10 min ago" | tail -20
```

What good looks like:
- Web log: `[catalog] Loaded N products and M collections from the database in …ms`. If you see `using the JSON export`, the site is up but **not reading the database** (see section 13).
- Worker log: `[worker] started`, then `sent …` lines as messages go out.
- WMS (if configured): a `POST` to `/api/webhooks/wms` without a valid signature answers `401` (`503` means `WMS_WEBHOOK_SECRET` is missing).
- In the back office: Outbox (`/staff/outbox`) has no growing pile of dead messages.
- Certificates: `sudo certbot certificates`.
- Disk: `df -h` (dumps and uploads grow).

---

## 13. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `502 Bad Gateway` from nginx | Web service down or still starting. `systemctl status mrloriku-web`, `journalctl -u mrloriku-web -n 100`. Check port 3000 matches in unit and nginx. |
| Log says `[catalog] Could not load from the database; using the JSON export` | `DATABASE_URL` wrong, PostgreSQL down, or password needs URL-encoding. `psql "$DATABASE_URL" -c 'select 1'` as the deploy user. |
| Log says `The database has no products; using the JSON export. Run npm run db:import` | Catalogue not imported: section 4.6. Restart the web service afterwards (the catalogue is loaded into memory at start). |
| Product changes made directly in the database don't show | Same: the catalogue is loaded at start; `sudo systemctl restart mrloriku-web`. |
| Staff sign-in "works" but you're back on the login page | Site reached over HTTP, or nginx not sending `X-Forwarded-Proto`. Use HTTPS (section 6.3). |
| Two-factor code always wrong | Server clock off (`timedatectl`), or `APP_SECRET` changed after enrolment (secrets can't be decrypted: restore the old value, or reset two-factor for those staff). |
| Everyone locked out after a few tries | `X-Forwarded-For` not set by nginx, so all clients look like one IP (30 per IP in 15 min). Check section 6.2. |
| `npm run worker` / `db:seed`: `tsx: not found` | Dependencies installed without dev: `npm ci --include=dev`. |
| `MIGRATION_DATABASE_URL / DATABASE_URL is not set (see .env.local)` | Script run outside `~/mrloriku`, or the file is named `.env` instead of `.env.local`. |
| `The database URL is not a postgres:// URL` | Fix the scheme in `DATABASE_URL`. |
| First migration fails on an existing database | That database was made by an older schema (MySQL build or old Postgres migrations). This build needs an empty database or one already on this migration set (section 4.4). |
| `pg_dump not found: install PostgreSQL 17 client tools` | `sudo apt install postgresql-client-17`. `pg_dump: server version mismatch` → client older than server; install the matching client. |
| `db:backup` → `Permission denied` | `chmod +x scripts/db-backup.sh` (it is executable in git; a copy may have lost the bit). |
| Upload fails with `413 Request Entity Too Large` | `client_max_body_size` too small in nginx (section 6.2). |
| Uploads fail with a write error | `storage/` (or `QUOTE_PHOTO_DIR` / `EMBROIDERY_LOGO_DIR`) not writable by `DEPLOY_USER`. |
| Emails never arrive, but show as sent | `RESEND_API_KEY` empty (emails only logged), or domain not verified in Resend. |
| Messages piling up / "dead" in Outbox | Worker stopped (`systemctl status mrloriku-worker`) or the provider refuses them; the error is in the worker log and on the Outbox page. |
| WMS webhook `401` | Wrong `WMS_WEBHOOK_SECRET`, server clock off by more than 5 minutes, or something between the WMS and the app changed the body. |
| WMS webhook `503` | `WMS_WEBHOOK_SECRET` not set. |
| WMS webhook `413` | Event over 1 MB (app limit) or nginx limit lower than 1 MB. |
| WMS shipments never update purchase orders | Endpoint not subscribed to `replenishment.shipped` by name in the WMS, or worker not running. |
| Sync fails with "No warehouse category" | Fill the WMS category codes setting (section 9.3). |
| Xero connect fails with a redirect error | `XERO_REDIRECT_URI` not identical to the URI registered in the Xero app (section 9.2). |
| Build runs out of memory on a small VPS | Add swap (e.g. 2 GB): `sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile`, and add it to `/etc/fstab`. |

---

## 14. Open decisions for the owner

| # | Decision | Where it matters |
|---|---|---|
| 1 | Coolify or plain systemd + nginx | Top of this guide |
| 2 | One database login, or a separate owner and app login | 3.2 |
| 3 | Off-server backup target, retention, WAL archiving / point-in-time recovery | 3.3, 7.2 |
| 4 | `SKIP_DB_MIGRATE=1` in production (recommended) | 4.5 |
| 5 | Running `catalogue:apply` on production | 4.6 |
| 6 | How the first Owner account is created (no script exists) | 8.2 |
| 7 | Domain: `www` or bare domain as the main address | 6.1 |
| 8 | Node.js version to pin (≥ 20; guide assumes 22 LTS) | 2 |
| 9 | When to apply WMS migrations 0002/0003 (backup + Han's OK) and set the WMS variables | 9.3 |
| 10 | Whether to add a health endpoint and off-server upload backup script | 12, 7.2 |
