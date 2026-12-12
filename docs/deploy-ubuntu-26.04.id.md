# Memasang Mr. Loriku di Ubuntu 26.04 (VPS)

Cara memasang dan menjalankan repositori ini (Next.js 15 + React 19, Drizzle ORM, PostgreSQL) di server Ubuntu 26.04 yang baru, di belakang nginx dengan HTTPS, dengan worker latar belakang berjalan sebagai service.

Versi bahasa Inggris: [deploy-ubuntu-26.04.en.md](deploy-ubuntu-26.04.en.md) (struktur dan nomor bagian sama).

**Cara membaca panduan ini**

- Setiap perintah `npm run …`, skrip, dan variabel lingkungan di bawah ini ada di repositori ini (`package.json`, `scripts/`, `.env.example`). Tidak ada hal lain yang dianggap ada.
- Baris bertanda **Asumsi** adalah pilihan panduan ini di tempat repositori tidak mengatakan apa-apa. Baris bertanda **Keputusan pemilik** harus diputuskan oleh Han (pemilik) atau siapa pun yang mengelola server.
- Placeholder ditulis dengan huruf kapital: `DOMAIN` (mis. `mrloriku.com`), `DEPLOY_USER`, `DB_PASSWORD`. Jangan pernah menaruh kata sandi, API key, atau secret asli di dokumen ini, di git, atau di chat.
- `NOTES.md` mencatat bahwa repositori ini dirancang untuk di-deploy lewat **Coolify** (lihat baris pertama `.env.example`). Panduan ini adalah jalur VPS biasa tanpa Coolify. **Keputusan pemilik:** mana yang dipakai di produksi. Jika memakai Coolify, Coolify mengambil alih build dan menjalankan aplikasi (bagian 4.3, 4.7, 5 dan 6), tetapi aturan database (3), variabel lingkungan (4.2), aturan migrasi dan seed (4.4–4.6), worker (5.2 — di sana pun harus berjalan sebagai proses tersendiri), login staf pertama (8), integrasi (9) dan aturan update (10) tetap berlaku.

---

## Daftar isi

0. [Apa yang dipasang](#0-apa-yang-dipasang)
1. [Persiapan server](#1-persiapan-server)
2. [Node.js](#2-nodejs)
3. [PostgreSQL](#3-postgresql)
4. [Aplikasi: clone, `.env.local`, install, migrasi, seed, impor, build](#4-aplikasi)
5. [Service: aplikasi web dan worker (systemd)](#5-service-aplikasi-web-dan-worker-systemd)
6. [nginx dan HTTPS (Let's Encrypt)](#6-nginx-dan-https-lets-encrypt)
7. [Tugas terjadwal: tugas harian dan backup](#7-tugas-terjadwal-tugas-harian-dan-backup)
8. [Login staf pertama dan verifikasi dua langkah (TOTP)](#8-login-staf-pertama-dan-verifikasi-dua-langkah-totp)
9. [Integrasi opsional: email, Xero, Branditall WMS](#9-integrasi-opsional)
10. [Update dan deploy ulang](#10-update-dan-deploy-ulang)
11. [Rollback](#11-rollback)
12. [Pemeriksaan kesehatan](#12-pemeriksaan-kesehatan)
13. [Pemecahan masalah](#13-pemecahan-masalah)
14. [Keputusan yang masih terbuka untuk pemilik](#14-keputusan-yang-masih-terbuka-untuk-pemilik)

---

## 0. Apa yang dipasang

| Bagian | Apa itu | Asalnya di repo |
|---|---|---|
| Aplikasi web | `next start` yang melayani toko online, back office (`/staff`), API till dan webhook | `npm run build`, `npm run start` |
| Worker | Proses yang terus berjalan: mengirim pesan outbox (email, push, ekspor, panggilan WMS) dengan percobaan ulang, mengakhiri approval yang kedaluwarsa, dan menjalankan tugas harian | `npm run worker` → `scripts/worker.ts` |
| PostgreSQL 17 | Satu database untuk semuanya | `README.md`, `NOTES.md` ("PostgreSQL 17"), `scripts/db-backup.sh` meminta client tools PostgreSQL 17 |
| nginx | Reverse proxy, TLS, batas ukuran upload | tidak ada di repo (panduan ini) |
| File di disk | Upload pelanggan: `storage/quote-photos` dan `storage/embroidery-logos` (di-ignore git), dump database di `backups/` | `app/api/quote/_store.ts`, `app/api/embroidery/_logos.ts`, `scripts/db-backup.sh` |

Di repositori tidak ada Dockerfile, file docker-compose, unit systemd, file pm2, maupun file nginx. Yang ada di bawah ditulis khusus untuk panduan ini.

Fakta penting dari kode yang menentukan cara pemasangan:

- **Konfigurasi ada di `.env.local`**, bukan `.env`. `drizzle.config.ts`, `scripts/worker.ts`, `scripts/seed.ts`, `scripts/import-catalog.ts`, `scripts/db-backup.sh` dan skrip lain semuanya membaca `.env.local`; Next.js juga membacanya.
- **Server web menjalankan migrasi yang tertunda saat start** (`instrumentation-node.ts`), kecuali `SKIP_DB_MIGRATE=1`. Lihat bagian 4.5 mengapa produksi sebaiknya memasangnya.
- **Tugas harian berjalan di dalam worker**, bukan dari cron (bagian 7).
- **Worker dan skrip butuh devDependencies** (`tsx` adalah devDependency), jadi install dengan dev dependencies.

---

## 1. Persiapan server

Jalankan sebagai root (atau dengan `sudo`) di VPS baru.

### 1.1 Update dan paket dasar

```bash
apt update && apt full-upgrade -y
apt install -y git curl ca-certificates gnupg ufw unattended-upgrades
timedatectl set-timezone UTC   # Asumsi: jam server UTC; aplikasi menyimpan timestamptz dan mengurus waktu Dili sendiri
reboot                          # jika upgrade memasang kernel baru
```

Aktifkan update keamanan otomatis:

```bash
dpkg-reconfigure -plow unattended-upgrades
```

### 1.2 User untuk deploy

**Asumsi:** satu user non-root, di sini `DEPLOY_USER` (mis. `mrloriku`), memiliki kode dan menjalankan kedua service.

```bash
adduser DEPLOY_USER
usermod -aG sudo DEPLOY_USER
# salin SSH public key Anda ke user baru
mkdir -p /home/DEPLOY_USER/.ssh
cp /root/.ssh/authorized_keys /home/DEPLOY_USER/.ssh/
chown -R DEPLOY_USER:DEPLOY_USER /home/DEPLOY_USER/.ssh
chmod 700 /home/DEPLOY_USER/.ssh && chmod 600 /home/DEPLOY_USER/.ssh/authorized_keys
```

### 1.3 SSH

Login sebagai `DEPLOY_USER` di terminal kedua **sebelum** mengubah SSH, supaya Anda tidak terkunci di luar. Lalu:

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
ufw allow 'Nginx Full'   # setelah nginx terpasang (bagian 6); atau: ufw allow 80/tcp && ufw allow 443/tcp
ufw enable
ufw status verbose
```

PostgreSQL (5432) dan port Next.js (3000) **tidak** dibuka: keduanya hanya mendengarkan di localhost.

---

## 2. Node.js

`package.json` meminta `"node": ">=20"` dan proyek memakai Next.js 15.5 dan React 19. **Asumsi:** pakai jalur LTS Node.js saat ini (22.x), dipasang dari NodeSource agar versinya jelas dan mudah di-update. LTS apa pun ≥ 20 memenuhi `engines`; cek versi yang dipakai tim secara lokal (`node -v`) dan samakan.

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
less /tmp/nodesource_setup.sh          # baca dulu sebelum menjalankannya
sudo bash /tmp/nodesource_setup.sh
sudo apt install -y nodejs
node -v && npm -v
```

Build tools hanya diperlukan jika ada paket native tanpa binary siap pakai untuk platform ini (`@node-rs/argon2` menyertakan binary Linux siap pakai):

```bash
sudo apt install -y build-essential   # opsional
```

---

## 3. PostgreSQL

### 3.1 Pasang PostgreSQL 17

Proyek dibangun dan diuji di PostgreSQL 17 (`README.md`, `NOTES.md`), dan `scripts/db-backup.sh` berhenti dengan pesan "install PostgreSQL 17 client tools" jika `pg_dump` tidak ada. **Asumsi:** pasang versi 17 dari repositori apt milik proyek PostgreSQL (PGDG), agar versi server dan `pg_dump` sama. Paket `postgresql` bawaan Ubuntu 26.04 mungkin versi mayor yang lebih baru; jika Anda memakainya, pastikan `pg_dump` versi mayornya sama dengan server.

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh   # menambahkan repositori PGDG
sudo apt install -y postgresql-17 postgresql-client-17
sudo systemctl enable --now postgresql
pg_lsclusters
```

Jika saat memasang PGDG belum punya paket untuk 26.04, skrip itu akan memberi tahu; pakai paket Ubuntu dan perhatikan catatan di atas soal versi `pg_dump`.

Secara default PostgreSQL hanya mendengarkan di `localhost`; biarkan begitu.

### 3.2 Database dan role

File setup milik repositori adalah `scripts/db-roles.sql`: **satu login (`mrloriku`) memiliki database dan dipakai oleh situs, migrasi, dan skrip**. `.env.example` juga mengizinkan login kedua: `MIGRATION_DATABASE_URL` adalah "login terpisah pemilik tabel, untuk migrasi, impor dan backup (default ke `DATABASE_URL`)".

**Opsi A — satu login (default repositori, disarankan untuk mulai):**

```bash
cd ~/mrloriku   # setelah clone, bagian 4.1; atau salin file-nya ke server
sudo -u postgres psql -d postgres -v app_password="'DB_PASSWORD'" -f scripts/db-roles.sql
```

Ini membuat role `mrloriku` dan database `mrloriku` (UTF8, pemilik `mrloriku`). Lalu di `.env.local`:

```
DATABASE_URL=postgres://mrloriku:DB_PASSWORD@127.0.0.1:5432/mrloriku
MIGRATION_DATABASE_URL=
```

Buat kata sandi kuat tanpa karakter khusus URL, mis. `openssl rand -hex 24`. (Jika kata sandi berisi `@ : / ? #`, harus di-URL-encode di dalam URL.)

**Opsi B — dua login (pemilik + user aplikasi). Asumsi: tidak ada skripnya di repo.** Pemilik tabel menjalankan migrasi, impor, dan backup; login aplikasi hanya membaca dan menulis baris. Repositori tidak menyediakan skrip grant, jadi ini hanya sketsa; uji dulu di staging:

```sql
-- sebagai postgres, setelah scripts/db-roles.sql membuat pemilik "mrloriku"
CREATE ROLE mrloriku_app LOGIN PASSWORD 'APP_DB_PASSWORD';
\c mrloriku
GRANT CONNECT ON DATABASE mrloriku TO mrloriku_app;
GRANT USAGE ON SCHEMA public TO mrloriku_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mrloriku_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO mrloriku_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mrloriku IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mrloriku_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mrloriku IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO mrloriku_app;
```

Hal yang perlu diperhatikan untuk opsi B, dari kode:
- Langkah start server web (`instrumentation-node.ts`) menjalankan migrasi dengan `MIGRATION_DATABASE_URL` jika diisi, kalau tidak `DATABASE_URL`, dan juga menjalankan `setval(...)` pada sebuah sequence. Jika URL pemilik ada di `.env.local`, proses web tetap memegang kata sandi pemilik, sehingga sebagian besar manfaatnya hilang. Dengan opsi B, pasang `SKIP_DB_MIGRATE=1` dan berikan `MIGRATION_DATABASE_URL` hanya di command line saat migrasi, impor, atau backup (`MIGRATION_DATABASE_URL=… npm run db:migrate`): `drizzle.config.ts`, `scripts/db.ts` dan `scripts/db-backup.sh` membacanya dari environment lebih dulu.
- **Keputusan pemilik:** A atau B. Tes dan catatan repo mengasumsikan A.

### 3.3 Backup

`npm run db:backup` menjalankan `scripts/db-backup.sh backup`: `pg_dump --format=custom --no-owner` dari database di `MIGRATION_DATABASE_URL` (kalau kosong `DATABASE_URL`) ke `backups/<database>-<waktu UTC>.dump` di dalam folder repositori. Perintah lain dari skrip yang sama:

```bash
scripts/db-backup.sh list                 # daftar dump
scripts/db-backup.sh restore backups/FILE.dump   # meminta Anda mengetik nama database untuk konfirmasi
```

Aturan brief A1.6 (dikutip di skrip): **backup sebelum setiap migrasi.** Backup malam hari diatur di bagian 7.2.

Yang **belum** dilakukan repositori (dari `NOTES.md`, butir "Next" nomor 3 dan keputusan 2): menyalin backup ke luar server, WAL archiving, dan point-in-time recovery. **Keputusan pemilik:** tujuan backup di luar server. Sampai itu ada, dump berada di disk yang sama dengan database, jadi tidak melindungi jika server hilang.

---

## 4. Aplikasi

Semua sebagai `DEPLOY_USER`.

### 4.1 Clone

Repositorinya `github.com/oopastudio/website-mr-loriku-postgres`. **Asumsi:** repositori privat, jadi server butuh akses baca: biasanya lewat deploy key read-only.

```bash
ssh-keygen -t ed25519 -C "mrloriku-vps-deploy" -f ~/.ssh/github_deploy -N ""
cat ~/.ssh/github_deploy.pub   # tambahkan di GitHub: repository → Settings → Deploy keys (read-only)
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_deploy
  IdentitiesOnly yes
EOF
git clone git@github.com:oopastudio/website-mr-loriku-postgres.git ~/mrloriku
cd ~/mrloriku
git checkout main
```

**Asumsi:** aplikasi berada di `/home/DEPLOY_USER/mrloriku`. Semua path di bawah memakai itu.

### 4.2 `.env.local`

Salin template lalu isi. File ini di-ignore git (`.env*` di `.gitignore`); buat hanya bisa dibaca oleh user deploy.

```bash
cp .env.example .env.local
chmod 600 .env.local
nano .env.local
```

Semua variabel di `.env.example`, dikelompokkan:

**Wajib untuk menjalankan situs**

| Variabel | Isinya | Catatan |
|---|---|---|
| `DATABASE_URL` | `postgres://USER:DB_PASSWORD@127.0.0.1:5432/mrloriku` | Harus diawali `postgres://` atau `postgresql://` (`scripts/db.ts` menolak yang lain) |
| `ORGANISATION_ID` | `1` | `organisations.id` yang dilayani situs ini; default di kode 1 |
| `APP_SECRET` | hasil `openssl rand -hex 32` | Mengenkripsi secret verifikasi dua langkah dan menandatangani cookie. **Jangan pernah diganti setelah staf mendaftarkan verifikasi dua langkah**: secret TOTP mereka tidak bisa didekripsi lagi. Simpan salinannya di password manager pemilik. |
| `SITE_URL` | `https://DOMAIN` | Dipakai di link dalam email |
| `RESEND_API_KEY` | key Resend dengan akses kirim | Tanpa ini email hanya masuk ke log worker (bagian 9.1) |
| `EMAIL_FROM` | mis. `Mr. Loriku <orders@DOMAIN>` | Alamat di domain yang sudah diverifikasi di Resend |

**Opsional**

| Variabel | Fungsinya |
|---|---|
| `MIGRATION_DATABASE_URL` | Login pemilik tabel yang terpisah untuk migrasi, impor dan backup (bagian 3.2). Kosong → `DATABASE_URL` |
| `SKIP_DB_MIGRATE` | `1` menghentikan server web menjalankan migrasi saat start (bagian 4.5) |
| `EMAIL_REPLY_TO` | Tujuan balasan pelanggan, jika bukan alamat From |
| `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`, `XERO_SCOPES` | Xero (bagian 9.2). Biarkan kosong sampai Xero dipakai |
| `WMS_API_URL`, `WMS_API_KEY`, `WMS_WEBHOOK_SECRET`, `WMS_WAREHOUSE`, `WMS_CHANNEL` | Gudang Branditall (bagian 9.3). URL atau key kosong → tidak ada yang dikirim ke WMS |
| `QUOTE_PHOTO_DIR` (dikomentari di template) | Folder foto yang dilampirkan pelanggan pada permintaan penawaran. Default `storage/quote-photos` |

Tidak ada di `.env.example` tetapi dibaca kode: `EMBROIDERY_LOGO_DIR` (default `storage/embroidery-logos`, `app/api/embroidery/_logos.ts`).

**Hanya untuk skrip pemeliharaan dan tes — biarkan kosong di server produksi**

| Variabel | Dipakai oleh |
|---|---|
| `TEST_DATABASE_URL` | vitest, hanya lokal. Jangan pernah arahkan ke produksi |
| `STAGING_DATABASE_URL`, `STAGING_MIGRATION_DATABASE_URL` | `db:seed -- staging`, `scripts/db-backup.sh … staging` |
| `STORE_URL` | `scripts/export-shopify.mjs` |
| `STAFF_EMAIL` | `npm run suppliers:import` (pelaku yang dicatat di audit log) |

**Asumsi:** folder upload tetap di bawah folder aplikasi (`storage/`, di-ignore git). Isinya file pelanggan: ikutkan dalam backup (bagian 7.2). Jika ingin di luar folder kode, isi `QUOTE_PHOTO_DIR` dan `EMBROIDERY_LOGO_DIR` dengan mis. `/var/lib/mrloriku/…` dan beri `DEPLOY_USER` hak tulis.

### 4.3 Install dependencies

```bash
cd ~/mrloriku
npm ci --include=dev
```

`--include=dev` penting: `tsx` (dipakai `npm run worker`, `db:seed`, `db:import`, `wms:reconcile` …), `dotenv` (dibaca `drizzle.config.ts`) dan alat lint saat build adalah devDependencies. Jika `NODE_ENV=production` terpasang di shell, `npm ci` biasa akan melewatkannya.

### 4.4 Migrasi

```bash
npm run db:migrate     # drizzle-kit migrate: menerapkan lib/db/migrations (0000_init … 0003_wms_orders)
```

Di database baru yang kosong belum ada yang perlu di-backup. Di database yang sudah berisi data, jalankan `npm run db:backup` dulu (bagian 10).

`NOTES.md` (10 Des 2026): "Database harus kosong atau sudah memakai set migrasi ini: skema lama membuat migrasi pertama gagal." Jangan arahkan build ini ke database yang dibuat oleh build MySQL/MariaDB lama atau oleh migrasi Postgres lama.

### 4.5 Aturan produksi untuk migrasi otomatis

`instrumentation-node.ts` menerapkan migrasi yang tertunda setiap kali server web start. Praktis di Coolify, tetapi artinya `git pull` + restart biasa akan memigrasi produksi **tanpa backup dan tanpa persetujuan pemilik**, padahal aturan proyek mewajibkannya (A1.6, dan khususnya migrasi WMS).

**Saran (Keputusan pemilik):** di produksi pasang

```
SKIP_DB_MIGRATE=1
```

dan selalu migrasi secara manual dengan `npm run db:backup && npm run db:migrate` (bagian 10). Sisa langkah start (memberi permission yang ditambahkan setelah deploy pertama, mengisi baris organisasi dan harga sen yang kosong) tetap berjalan.

### 4.6 Seed dan impor katalog

Urutan dari `NOTES.md` (10 Des 2026, "Fresh setup"): migrasi, `db:seed`, `db:import`, `db:seed` lagi untuk menempatkan produk.

```bash
NODE_ENV=production npm run db:seed    # organisasi, lokasi DIL-01, mata uang, setting, 6 role dan matriks permission,
                                       # pohon kategori, supplier SUP-WMS. Aman diulang.
npm run db:import                      # mengganti tabel katalog dengan data/products.json dan data/collections.json
NODE_ENV=production npm run db:seed    # lagi: menempatkan produk yang diimpor ke kategori
```

`NODE_ENV=production` pada seed adalah pengaman: `scripts/seed.ts` lalu menolak opsi `test-staff`.

**Jangan pernah dijalankan di produksi:**
- `npm run db:seed -- test-staff` — membuat satu akun tes per role dengan kata sandi yang ada di git (`scripts/seed.ts`). `NOTES.md`: "Jangan pernah membuatnya di database produksi VPS."
- `npm run db:seed-demo` — data transaksi palsu, hanya untuk dev.
- `npm run dev:totp` — memang menolak di produksi.

**Hati-hati dengan `db:import` di kemudian hari:** perintah ini mengganti seluruh katalog. `NOTES.md` memperingatkan bahwa ini akan membatalkan perapian katalog (`npm run catalogue:apply`). Setelah setup pertama, hanya jalankan dengan sengaja, dengan backup.

**Keputusan pemilik:** apakah `npm run catalogue:apply` (perapian katalog: penamaan, kategori) dijalankan di produksi. `NOTES.md`: "Belum dijalankan di produksi: perlu izin Han dan `npm run db:backup` dulu." Pratinjau dengan `npm run catalogue:apply -- --dry-run`; bisa dibatalkan dengan `--undo <batch>`.

### 4.7 Build

```bash
npm run build
```

Hasilnya masuk ke `.next/` (`next.config.ts` memakai `.next` di produksi). Build membaca `.env.local`; build ulang setelah mengubah variabel yang dipakai saat build. **Asumsi:** demi aman, build ulang dan restart setelah setiap perubahan `.env.local`.

Tes cepat sebelum service dibuat:

```bash
npm run start -- -H 127.0.0.1 -p 3000
# di terminal lain:
curl -I http://127.0.0.1:3000/
```

Cari `[catalog] Loaded N products and M collections from the database` di output. Hentikan dengan Ctrl+C.

---

## 5. Service: aplikasi web dan worker (systemd)

**Asumsi:** systemd (bagian dari Ubuntu, tanpa paket tambahan), bukan pm2. Kedua unit berjalan sebagai `DEPLOY_USER`, restart jika gagal, dan menulis log ke journal.

Cek lokasi `npm`: `which npm` (NodeSource memasang `/usr/bin/npm`).

### 5.1 Aplikasi web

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
# Next.js membaca .env.local dari WorkingDirectory sendiri; EnvironmentFile tidak diperlukan.

[Install]
WantedBy=multi-user.target
```

`-H 127.0.0.1` menjaga aplikasi tidak terbuka di interface publik; hanya nginx yang bisa menjangkaunya. Port 3000 adalah asumsi; ubah di unit ini dan di nginx sekaligus.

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

Worker (`scripts/worker.ts`) berhenti dengan rapi saat menerima SIGTERM setelah batch yang sedang berjalan selesai. Jalankan **tepat satu** worker: kode tidak menyebut apa pun tentang beberapa worker berbagi satu database. (**Asumsi:** satu sudah cukup; jangan menambah tanpa memeriksa `lib/outbox`.)

### 5.3 Aktifkan, jalankan, log

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mrloriku-web mrloriku-worker
systemctl status mrloriku-web mrloriku-worker
journalctl -u mrloriku-web -f        # log web ([setup], [catalog], error)
journalctl -u mrloriku-worker -f     # log worker ([worker] sent …, daily: …)
```

Izinkan user deploy me-restart kedua service tanpa diminta kata sandi sudo (opsional, **asumsi**):

```bash
echo 'DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart mrloriku-web, /usr/bin/systemctl restart mrloriku-worker, /usr/bin/systemctl status mrloriku-web, /usr/bin/systemctl status mrloriku-worker' | sudo tee /etc/sudoers.d/mrloriku
sudo visudo -cf /etc/sudoers.d/mrloriku
```

Supaya journal tidak memenuhi disk (opsional): isi `SystemMaxUse=500M` di `/etc/systemd/journald.conf`, lalu `sudo systemctl restart systemd-journald`.

---

## 6. nginx dan HTTPS (Let's Encrypt)

### 6.1 Pasang

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo ufw allow 'Nginx Full'
```

Arahkan DNS dulu: record `A` (dan `AAAA` jika dipakai) untuk `DOMAIN` dan `www.DOMAIN` ke VPS. **Keputusan pemilik:** apakah `www` dialihkan ke domain tanpa www atau sebaliknya; di bawah ini domain tanpa www yang utama.

### 6.2 File situs

Ukuran body berasal dari kode:
- upload logo bordir: file 15 MB + 64 KB overhead form (`app/api/embroidery/_logos.ts`, `upload/route.ts`);
- upload foto penawaran: 10 MB (`app/api/quote/upload/route.ts`);
- webhook WMS: ditolak di atas 1.000.000 byte (`app/api/webhooks/wms/route.ts`).

Jadi 20 MB untuk situs, 1 MB untuk webhook.

**IP klien:** aplikasi mengambil entri **pertama** dari `X-Forwarded-For` sebagai IP klien (penguncian login, rate limit, audit log: `lib/auth/staff.ts`, `app/api/quote/_store.ts`, `app/api/v1/till/auth.ts`). Karena itu nginx harus **mengganti** header tersebut dengan alamat sebenarnya, bukan menambahkan ke yang dikirim klien; kalau tidak, siapa pun bisa memalsukan IP dan lolos dari penguncian. (Jika nanti ada CDN seperti Cloudflare di depan, ini harus diganti ke header real-IP milik CDN.)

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

    # Webhook WMS: tanda tangan mencakup body mentah; nginx meneruskannya tanpa diubah. 1 MB adalah batas aplikasi sendiri.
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
        proxy_set_header X-Forwarded-For $remote_addr;   # ganti, jangan tambahkan (lihat di atas)
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header Connection "";
        proxy_read_timeout 120s;   # Asumsi: ruang untuk pembuatan PDF dan ekspor besar
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/mrloriku /etc/nginx/sites-enabled/mrloriku
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

### 6.3 Sertifikat

```bash
sudo certbot --nginx -d DOMAIN -d www.DOMAIN --redirect
sudo certbot renew --dry-run
systemctl list-timers | grep certbot   # perpanjangan berjalan otomatis
```

certbot menambahkan blok `listen 443 ssl` dan pengalihan HTTP → HTTPS ke file yang sama.

HTTPS tidak opsional: di produksi cookie staf adalah `__Host-ml_staff` dengan `Secure` (`lib/auth/staff.ts`), begitu juga cookie pelanggan `__Host-ml_customer`. Lewat HTTP biasa, login tampak berhasil tetapi browser membuang cookie-nya. Aplikasi juga mengirim `Strict-Transport-Security … preload` di produksi (`next.config.ts`), jadi setelah browser pernah membuka lewat HTTPS, browser tidak akan menerima HTTP selama dua tahun.

---

## 7. Tugas terjadwal: tugas harian dan backup

### 7.1 Tugas harian: tidak perlu cron

`scripts/worker.ts` memeriksa setiap menit dan memanggil `runDailyJobs` (`modules/reporting/service.ts`), yang menjalankan setiap tugas sekali sehari setelah jam tutup (Settings, default 21:00 waktu Dili): ringkasan akhir hari untuk Owner, peringatan kedaluwarsa (90 dan 30 hari), baris bank yang belum dicocokkan (2 hari), dan — jika `WMS_API_URL` dan `WMS_API_KEY` diisi — mengantrekan `wms.reconcile`, yang lalu dijalankan oleh worker yang sama. Setiap tugas diklaim sekali per hari di database, jadi restart tidak membuatnya berulang.

Jadi: **selama service worker berjalan, tugas harian berjalan.** Tidak ada yang perlu ditambahkan ke cron. Cek dengan `journalctl -u mrloriku-worker | grep daily`.

### 7.2 Backup malam hari (systemd timer)

**Asumsi:** pukul 02:30 waktu server (UTC = 11:30 di Dili), simpan 14 hari di server. **Keputusan pemilik:** lama penyimpanan dan salinan di luar server.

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
# Asumsi: simpan dump 14 hari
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
sudo systemctl start mrloriku-backup.service   # satu kali sekarang, untuk tes
ls -lh ~/mrloriku/backups/
```

Backup juga upload pelanggan, yang tidak ada di database: `~/mrloriku/storage/` (atau folder di `QUOTE_PHOTO_DIR` / `EMBROIDERY_LOGO_DIR`). **Asumsi/Keputusan pemilik:** salin `backups/` dan `storage/` ke luar server setiap malam (mis. `rsync` atau `rclone` ke penyimpanan pilihan pemilik). Repositori tidak punya skrip untuk ini.

Sesekali uji restore di database **staging**, bukan produksi: `scripts/db-backup.sh restore backups/FILE.dump staging` (memakai `STAGING_MIGRATION_DATABASE_URL` / `STAGING_DATABASE_URL`).

---

## 8. Login staf pertama dan verifikasi dua langkah (TOTP)

### 8.1 Cara kerja login (dari kode)

- Back office: `https://DOMAIN/staff/login` (path lama `/admin` dialihkan ke `/staff`).
- Langkah 1: email dan kata sandi. Langkah 2: kode enam digit dari aplikasi authenticator. Pada login pertama, staf yang belum punya verifikasi dua langkah diarahkan ke pendaftaran: halaman menampilkan kode QR (dan secret-nya) untuk dipindai, lalu meminta kode (`modules/identity/service.ts`: `signIn` → `startEnrollment` → `verifyTwoFactor`). Langkah kedua harus selesai dalam 10 menit setelah kata sandi.
- TOTP: 6 digit, 30 detik, toleransi selisih jam satu langkah. **Jam server harus tepat**: Ubuntu menjalankan `systemd-timesyncd` secara default; cek dengan `timedatectl` (`System clock synchronized: yes`).
- Penguncian: 5 kegagalan per akun atau 30 per IP dalam 15 menit. Kata sandi: minimal 10 karakter (Argon2id).
- Sesi staf: 12 jam tanpa aktivitas.
- Secret verifikasi dua langkah dienkripsi dengan `APP_SECRET` (bagian 4.2): jangan diganti.

### 8.2 Membuat Owner pertama — celah di repositori

Staf dibuat di back office di **Staff → New** (`/staff/staff/new`, `createStaffAction`), yang membutuhkan seseorang yang sudah login dengan izin untuk itu. Repositori **tidak punya perintah untuk membuat Owner sungguhan yang pertama** di database produksi yang kosong: satu-satunya seed staf adalah `db:seed -- test-staff`, yang akun dan kata sandinya ada di git dan ditolak bila `NODE_ENV=production`.

**Keputusan pemilik — cara membuat akun Owner pertama.** Pilihan:
1. (**Disarankan**) Minta developer menambahkan skrip sekali pakai yang kecil (mis. `scripts/create-owner.ts`) yang memakai `hashSecret` dari `modules/identity/passwords.ts` dan menyisipkan satu baris staf dengan role Owner, menanyakan nama, email dan kata sandi secara interaktif, sehingga tidak ada kata sandi di git atau di riwayat shell. Skrip itu belum ada; panduan ini tidak mengarangnya.
2. Siapkan database di mesin tepercaya, buat Owner di sana, lalu restore dump itu ke server (bagian 3.3).

**Jangan** pakai akun tes di produksi, sekalipun sementara.

### 8.3 Setelah Owner pertama ada

1. Owner login di `/staff/login`, memindai kode QR dengan aplikasi authenticator (Google Authenticator, Microsoft Authenticator, 1Password, …) dan memasukkan kodenya. Verifikasi dua langkah kini aktif.
2. Owner menyimpan `APP_SECRET` dan rencana pemulihannya di tempat aman: **asumsi** — kode tidak menyediakan kode cadangan; Owner lain bisa me-reset verifikasi dua langkah seorang staf (`resetCredentials` dengan "reset two-factor"), jadi memiliki **dua** orang setingkat Owner mencegah terkunci di luar.
3. Owner membuat staf lain di Staff → New (role dan lokasi). Masing-masing mendaftarkan verifikasi dua langkah saat login pertama.
4. Till: daftarkan setiap perangkat till di Devices (`/staff/devices`), di lokasi DIL-01. Staf membuka till dengan PIN mereka.

---

## 9. Integrasi opsional

### 9.1 Email (Resend)

Dari `NOTES.md` (diputuskan 2 Nov 2026) dan `lib/email/send.ts`: semua email lewat **Resend**, dikirim oleh worker dari outbox.

1. Buat akun Resend, tambahkan dan verifikasi `DOMAIN` (record DNS SPF dan DKIM yang ditampilkan Resend).
2. Buat API key dengan akses kirim. Masukkan ke `RESEND_API_KEY`; isi `EMAIL_FROM` (di domain yang terverifikasi), `SITE_URL`, dan bila perlu `EMAIL_REPLY_TO`.
3. `sudo systemctl restart mrloriku-worker mrloriku-web`.
4. Tanpa `RESEND_API_KEY`, email hanya ditulis ke log worker **dan dihitung terkirim** — tidak dicoba ulang nanti. Pasang key-nya sebelum situs live.
5. Tes: picu kode login pelanggan atau form kontak dan pantau `journalctl -u mrloriku-worker -f`. Pesan yang gagal terlihat di back office di Outbox (`/staff/outbox`).

Batas paket gratis yang dicatat di `NOTES.md`: 3.000 per bulan, 100 per hari.

### 9.2 Xero

Dari `NOTES.md` (M7) dan `modules/finance/xero.ts`:

1. Buat app di developer.xero.com. Daftarkan redirect URI **persis**: `https://DOMAIN/staff/settings/accounting/callback`. (`.env.example` dan komentar kode masih menulis `/admin/settings/accounting/callback`; `/admin` sekarang dialihkan ke `/staff`, tetapi Xero membandingkan URI secara harfiah, jadi daftarkan dan isi bentuk `/staff/…`. **Asumsi:** ini route callback yang berlaku sekarang, `app/(admin)/staff/(app)/settings/accounting/callback`.)
2. Isi `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI` di `.env.local`. Biarkan `XERO_SCOPES` kosong kecuali app Xero memakai scope granular Xero yang lebih baru.
3. Restart kedua service. Owner menghubungkan dari back office (Settings → Accounting, `/staff/settings/accounting`; jurnal dikirim dari Finance → Xero sync).
4. Xero harus diatur dalam **USD**, dan kode akun di Settings harus ada di bagan akun Xero (termasuk 1310, 1350, 2150, 4100 dan 5900 untuk koneksi WMS).

### 9.3 Gudang Branditall (WMS)

Koneksi WMS dibangun di PR #1 (oopastudio/website-mr-loriku-postgres#1, branch `claude/wms-catalogue-link-c5e885`). **Semua di bagian ini berlaku setelah PR #1 di-merge** dan di-deploy. (Saat panduan ini ditulis, `main` di repositori ini sudah berisi commit merge untuk #1 dan #2 — `71ea5ea` dan `96e4f6a`; cek `git log` di server sebelum mengandalkannya.)

**Migrasi.** PR #1 menambahkan `0002_wms_link` dan `0003_wms_orders`. Di produksi: **backup database dulu, dan persetujuan Han** sebelum dijalankan. Dengan `SKIP_DB_MIGRATE=1` (bagian 4.5) migrasi hanya berjalan saat Anda menjalankannya:

```bash
npm run db:backup
npm run db:migrate
```

Setiap file migrasi menyimpan SQL kebalikannya di header; proyek tidak menyimpan migrasi down, jadi cara membatalkan yang sebenarnya adalah me-restore backup yang diambil tepat sebelumnya (bagian 11).

**Variabel** (di `.env.local`; jangan pernah di git atau di dokumen ini):

| Variabel | Nilai |
|---|---|
| `WMS_API_URL` | Alamat dasar WMS, **tanpa** `/api/v1` |
| `WMS_API_KEY` | API key unit bisnis BRD, dibatasi ke channel ML-TOKO (scope `skus:write`, `listings:write`, `orders:*`, `stock:read`, `shipments:read`) — minta ke administrator WMS |
| `WMS_WEBHOOK_SECRET` | Secret yang dipakai WMS untuk menandatangani webhook (`X-WMS-Signature`). Tanpa ini webhook menjawab 503 |
| `WMS_WAREHOUSE` | Default `BRD-DIL` |
| `WMS_CHANNEL` | Default `ML-TOKO` |

Jika `WMS_API_URL` atau `WMS_API_KEY` kosong, tidak ada yang dikirim ke WMS.

**Webhook.**
- Endpoint: `POST https://DOMAIN/api/webhooks/wms`. nginx meneruskan body mentah (sampai 1 MB) — bagian 6.2 sudah melakukannya; jangan menambahkan apa pun yang mengubah body.
- Daftarkan di WMS (Integrations → Webhooks) untuk `order.received`, `order.cancelled`, `order.short_closed`, `order.shipped` **dan `replenishment.shipped`, yang harus di-subscribe secara eksplisit dengan namanya**: event ini tidak tercakup oleh `order.*` maupun `*`.
- Event disimpan sekali dan diproses oleh worker, jadi worker harus berjalan.

**Rekonsiliasi.** Setiap hari `runDailyJobs` mengantrekan `wms.reconcile` dan worker outbox menjalankannya (owner dan akuntan diberi tahu jika ada masalah). Secara manual, kapan saja (hanya membaca):

```bash
npm run wms:reconcile
```

**Sebelum menautkan item:** isi Settings → Purchasing and stock → "Warehouse (WMS): category codes" dengan kode kategori gudang (default kosong, sehingga setiap sync akan gagal dengan "No warehouse category"). Status tautan, order, dan event webhook yang gagal ada di Settings → Warehouse (WMS) (`/staff/settings/wms`). `npm run wms:sku-report` menulis CSV masalah SKU ke `exports/` (hanya membaca).

---

## 10. Update dan deploy ulang

Urutan: **backup → pull → install → migrasi → build → restart → cek.** Sebagai `DEPLOY_USER` di `~/mrloriku`:

```bash
cd ~/mrloriku
git fetch origin
git log --oneline HEAD..origin/main          # apa yang akan masuk
git diff --stat HEAD..origin/main -- lib/db/migrations   # ada migrasi baru?

npm run db:backup                            # selalu, sebelum yang lain
git rev-parse HEAD > ~/mrloriku-last-deploy  # commit untuk kembali (bagian 11)

git pull --ff-only origin main
npm ci --include=dev
npm run db:migrate                           # hanya dengan persetujuan pemilik jika ada migrasi baru
npm run build
sudo systemctl restart mrloriku-web mrloriku-worker
```

Lalu jalankan pemeriksaan di bagian 12.

Catatan:
- Jika `git diff` menunjukkan file baru di `lib/db/migrations`, berhenti dan minta persetujuan pemilik sebelum `db:migrate` (aturan proyek: backup dulu, Han menyetujui migrasi produksi).
- `npm run build` saat server lama masih berjalan tidak masalah di setup ini; restart-lah yang memindahkannya. Harapkan beberapa detik 502 dari nginx saat restart. **Asumsi:** itu dapat diterima; deploy tanpa downtime tidak dibahas di sini.
- `~/mrloriku-last-deploy` sengaja diletakkan di luar repositori, supaya `git status` tetap bersih.
- Sebelum deploy, developer diharapkan sudah menjalankan `npm run check` (typecheck, lint, `db:check`, tes, build) — lihat `package.json`. Jangan jalankan tes di server: tes butuh `TEST_DATABASE_URL` dan tidak boleh menyentuh database live.

---

## 11. Rollback

**Kode saja (rilis tanpa migrasi baru):**

```bash
cd ~/mrloriku
git checkout "$(cat ~/mrloriku-last-deploy)"   # atau hash commit yang Anda catat
npm ci --include=dev
npm run build
sudo systemctl restart mrloriku-web mrloriku-worker
```

Kembali ke `main` nanti dengan `git checkout main && git pull --ff-only`.

**Kode dan database (rilis menjalankan migrasi):** tidak ada migrasi down. `npm run db:down` (`scripts/db-down.ts`) hanya mencetak pesan agar Anda me-restore backup, lalu keluar. Setiap migrasi berjalan dalam satu transaksi, jadi migrasi yang **gagal** tidak meninggalkan apa pun setengah jadi; migrasi yang **berhasil** dibatalkan dengan me-restore backup yang diambil tepat sebelum deploy:

```bash
sudo systemctl stop mrloriku-web mrloriku-worker
scripts/db-backup.sh restore backups/mrloriku-YYYYMMDDTHHMMSSZ.dump   # ketik nama database untuk konfirmasi
git checkout "$(cat ~/mrloriku-last-deploy)"
npm ci --include=dev && npm run build
sudo systemctl start mrloriku-web mrloriku-worker
```

Apa pun yang tertulis ke database antara backup dan restore (order, penjualan till yang tersinkron, event webhook) akan hilang. Till menyimpan penjualan offline-nya dan menyinkronkan lagi; order web di rentang itu harus dimasukkan ulang secara manual. Lebih baik roll forward dengan perbaikan jika rilis sudah lama live.

---

## 12. Pemeriksaan kesehatan

Aplikasi **tidak punya endpoint health khusus**. **Asumsi:** pemeriksaan berikut sudah cukup; menambahkan `/api/health` bisa jadi pekerjaan lanjutan.

```bash
systemctl is-active mrloriku-web mrloriku-worker postgresql nginx
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/          # 200 dari aplikasi langsung
curl -sS -o /dev/null -w '%{http_code}\n' https://DOMAIN/                  # 200 lewat nginx dan TLS
curl -sS -o /dev/null -w '%{http_code}\n' https://DOMAIN/staff/login       # 200
journalctl -u mrloriku-web --since "10 min ago" | grep -E '\[catalog\]|\[setup\]|Error'
journalctl -u mrloriku-worker --since "10 min ago" | tail -20
```

Tanda semuanya baik:
- Log web: `[catalog] Loaded N products and M collections from the database in …ms`. Jika muncul `using the JSON export`, situs hidup tetapi **tidak membaca database** (lihat bagian 13).
- Log worker: `[worker] started`, lalu baris `sent …` saat pesan terkirim.
- WMS (jika diatur): `POST` ke `/api/webhooks/wms` tanpa tanda tangan yang valid menjawab `401` (`503` berarti `WMS_WEBHOOK_SECRET` belum diisi).
- Di back office: Outbox (`/staff/outbox`) tidak punya tumpukan pesan dead yang terus bertambah.
- Sertifikat: `sudo certbot certificates`.
- Disk: `df -h` (dump dan upload terus bertambah).

---

## 13. Pemecahan masalah

| Gejala | Kemungkinan penyebab dan solusinya |
|---|---|
| `502 Bad Gateway` dari nginx | Service web mati atau masih start. `systemctl status mrloriku-web`, `journalctl -u mrloriku-web -n 100`. Pastikan port 3000 sama di unit dan nginx. |
| Log berisi `[catalog] Could not load from the database; using the JSON export` | `DATABASE_URL` salah, PostgreSQL mati, atau kata sandi perlu di-URL-encode. `psql "$DATABASE_URL" -c 'select 1'` sebagai user deploy. |
| Log berisi `The database has no products; using the JSON export. Run npm run db:import` | Katalog belum diimpor: bagian 4.6. Restart service web setelahnya (katalog dimuat ke memori saat start). |
| Perubahan produk langsung di database tidak tampil | Sama: katalog dimuat saat start; `sudo systemctl restart mrloriku-web`. |
| Login staf "berhasil" tetapi kembali ke halaman login | Situs dibuka lewat HTTP, atau nginx tidak mengirim `X-Forwarded-Proto`. Pakai HTTPS (bagian 6.3). |
| Kode verifikasi dua langkah selalu salah | Jam server meleset (`timedatectl`), atau `APP_SECRET` diganti setelah pendaftaran (secret tidak bisa didekripsi: kembalikan nilai lama, atau reset verifikasi dua langkah staf tersebut). |
| Semua orang terkunci setelah beberapa percobaan | nginx tidak memasang `X-Forwarded-For`, sehingga semua klien tampak sebagai satu IP (30 per IP dalam 15 menit). Cek bagian 6.2. |
| `npm run worker` / `db:seed`: `tsx: not found` | Dependencies dipasang tanpa dev: `npm ci --include=dev`. |
| `MIGRATION_DATABASE_URL / DATABASE_URL is not set (see .env.local)` | Skrip dijalankan di luar `~/mrloriku`, atau file-nya bernama `.env`, bukan `.env.local`. |
| `The database URL is not a postgres:// URL` | Perbaiki skema di `DATABASE_URL`. |
| Migrasi pertama gagal di database yang sudah ada | Database itu dibuat oleh skema lama (build MySQL atau migrasi Postgres lama). Build ini butuh database kosong atau yang sudah memakai set migrasi ini (bagian 4.4). |
| `pg_dump not found: install PostgreSQL 17 client tools` | `sudo apt install postgresql-client-17`. `pg_dump: server version mismatch` → client lebih lama dari server; pasang client yang sesuai. |
| `db:backup` → `Permission denied` | `chmod +x scripts/db-backup.sh` (di git file ini executable; salinan bisa kehilangan bit itu). |
| Upload gagal dengan `413 Request Entity Too Large` | `client_max_body_size` di nginx terlalu kecil (bagian 6.2). |
| Upload gagal dengan error tulis | `storage/` (atau `QUOTE_PHOTO_DIR` / `EMBROIDERY_LOGO_DIR`) tidak bisa ditulis oleh `DEPLOY_USER`. |
| Email tidak pernah sampai, tetapi tercatat terkirim | `RESEND_API_KEY` kosong (email hanya dicatat di log), atau domain belum diverifikasi di Resend. |
| Pesan menumpuk / "dead" di Outbox | Worker berhenti (`systemctl status mrloriku-worker`) atau penyedia menolaknya; error ada di log worker dan di halaman Outbox. |
| Webhook WMS `401` | `WMS_WEBHOOK_SECRET` salah, jam server meleset lebih dari 5 menit, atau sesuatu di antara WMS dan aplikasi mengubah body. |
| Webhook WMS `503` | `WMS_WEBHOOK_SECRET` belum diisi. |
| Webhook WMS `413` | Event lebih dari 1 MB (batas aplikasi) atau batas nginx lebih kecil dari 1 MB. |
| Pengiriman WMS tidak pernah memperbarui purchase order | Endpoint tidak di-subscribe ke `replenishment.shipped` dengan namanya di WMS, atau worker tidak berjalan. |
| Sync gagal dengan "No warehouse category" | Isi setting kode kategori WMS (bagian 9.3). |
| Connect Xero gagal dengan error redirect | `XERO_REDIRECT_URI` tidak sama persis dengan URI yang didaftarkan di app Xero (bagian 9.2). |
| Build kehabisan memori di VPS kecil | Tambahkan swap (mis. 2 GB): `sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile`, lalu tambahkan ke `/etc/fstab`. |

---

## 14. Keputusan yang masih terbuka untuk pemilik

| # | Keputusan | Berpengaruh di |
|---|---|---|
| 1 | Coolify atau systemd + nginx biasa | Awal panduan ini |
| 2 | Satu login database, atau login pemilik dan login aplikasi terpisah | 3.2 |
| 3 | Tujuan backup di luar server, lama penyimpanan, WAL archiving / point-in-time recovery | 3.3, 7.2 |
| 4 | `SKIP_DB_MIGRATE=1` di produksi (disarankan) | 4.5 |
| 5 | Menjalankan `catalogue:apply` di produksi | 4.6 |
| 6 | Cara membuat akun Owner pertama (belum ada skripnya) | 8.2 |
| 7 | Domain: `www` atau tanpa www sebagai alamat utama | 6.1 |
| 8 | Versi Node.js yang dikunci (≥ 20; panduan mengasumsikan 22 LTS) | 2 |
| 9 | Kapan menerapkan migrasi WMS 0002/0003 (backup + persetujuan Han) dan mengisi variabel WMS | 9.3 |
| 10 | Apakah menambahkan endpoint health dan skrip backup upload ke luar server | 12, 7.2 |
