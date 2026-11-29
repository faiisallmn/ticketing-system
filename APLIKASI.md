# Support Desk — Cara Menjalankan

Panduan instalasi dan menjalankan aplikasi ticketing internal (**Next.js 16 + Prisma + PostgreSQL + Redis**).

Untuk gambaran fitur, peran pengguna, arsitektur, dan model data, lihat **[README.md](./README.md)**.

---

## 1. Prasyarat

| Perangkat | Versi | Catatan |
|---|---|---|
| [Node.js](https://nodejs.org) | 20+ | Termasuk npm |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | — | Menjalankan PostgreSQL + Redis |
| Git | — | Opsional, untuk clone |

> Docker hanya dipakai untuk **infrastruktur** (database, antrean, Adminer). Aplikasinya sendiri dijalankan dengan Node di luar Docker.

---

## 2. Instalasi (sekali saja)

### 2.1 Clone & pasang dependency

```powershell
git clone https://github.com/faiisallmn/ticketing-system.git
cd ticketing-system
npm install
```

`npm install` otomatis menjalankan `prisma generate` (Prisma Client dibuat ke `src/generated/prisma`).

### 2.2 Siapkan environment

```powershell
Copy-Item .env.example .env
```

Ubah satu nilai wajib di `.env`:

```env
AUTH_SECRET="ganti-dengan-string-acak-yang-panjang"
```

Secret bisa dibuat dengan `npx auth secret`, atau:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Variabel Resend boleh dikosongkan. Tanpa email, notifikasi tetap muncul di aplikasi dan log email bertanda `SKIPPED`.

### 2.3 Nyalakan infrastruktur

```powershell
docker compose up -d
```

| Kontainer | Layanan | Port |
|---|---|---|
| `ticketing-postgres` | PostgreSQL 17 | `5433` |
| `ticketing-redis` | Redis 7 (antrean BullMQ) | `6379` |
| `ticketing-adminer` | Adminer (UI database) | `8080` |

Cek dengan `docker compose ps` — ketiganya harus `healthy`.

### 2.4 Buat tabel & akun awal

```powershell
npx prisma migrate deploy
npm run db:seed
```

`db:seed` idempotent (aman diulang) dan membuat akun demo:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@support.local` | `Admin1234!` |
| Agent | `agent1@support.local` | `Agent1234!` |
| Requester | `requester1@support.local` | `Requester1234!` |

---

## 3. Menjalankan program

Buka **dua terminal** di folder proyek.

**Terminal 1 — aplikasi:**

```powershell
npm run dev
```

Buka <http://localhost:3000> dan masuk dengan akun di atas.

**Terminal 2 — worker latar belakang:**

```powershell
npm run worker
```

Worker menjalankan pengecekan SLA tiap menit, auto-assign, eskalasi, pengiriman email, dan webhook. Tanpa worker, fitur tersebut tidak berjalan (email menetap `PENDING`, tiket tidak naik eskalasi).

Hentikan keduanya dengan `Ctrl+C`. Data tetap aman di volume Docker.

---

## 4. Perintah sehari-hari

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Server pengembangan |
| `npm run worker` | Worker latar belakang |
| `npm run build && npm start` | Mode produksi lokal (port 3000) |
| `npm run db:migrate` | Buat migration baru saat skema berubah |
| `npm run db:deploy` | Terapkan migration ke database |
| `npm run db:seed` | Isi ulang data demo / akun awal |
| `npm run db:studio` | Prisma Studio (browser database) |
| `npm run lint` / `npm run typecheck` | Cek kualitas kode |
| `npm run test:e2e` | Playwright E2E (juga `db:seed` + `build`; butuh port 3100 kosong) |
| `npm run test:e2e:quick` | Playwright tanpa seed & build ulang |
| `docker compose stop` / `start` | Matikan / nyalakan kontainer (data tetap tersimpan) |

> **Port:** aplikasi `3000`, pengujian E2E `3100`, database host `5433` (bukan 5432, agar tidak bentrok dengan PostgreSQL lokal), Adminer `8080`, Redis `6379`.

---

## 5. Email (opsional)

### Kirim (outbound)

1. Buat API key gratis di [resend.com](https://resend.com).
2. Isi `.env`:

   ```env
   RESEND_API_KEY="re_..........."
   EMAIL_FROM="Support <onboarding@resend.dev>"
   ```

3. Restart dev server **dan** worker. Tanpa domain terverifikasi, Resend hanya mengirim ke email akun Resend sendiri — buat user dengan email tersebut (mis. di `/admin/users`) agar notifikasi masuk inbox.

### Terima (inbound — reply email jadi komentar)

Butuh URL publik karena Resend tidak menjangkau `localhost`:

1. Buka tunnel, mis. `ngrok http 3000`.
2. Di Resend → **Webhooks**, tambahkan `https://<tunnel>/api/email/inbound` untuk event `email.received`, lalu salin *signing secret*.
3. Isi `.env`:

   ```env
   RESEND_WEBHOOK_SECRET="whsec_..........."
   INBOUND_DOMAIN="<domain penerima di Resend>"
   ```

4. Kirim email ke domain tersebut → tiket baru muncul. Reply ke email notifikasi → komentar pada tiket yang sama (reply ke tiket `CLOSED` membukanya kembali jadi `REOPENED`).

Pantau email di `/admin/webhooks` → *Recent emails*.

---

## 6. Deploy ke Vercel

Proyek sudah terhubung ke Vercel melalui GitHub; setiap push ke `main` memicu deploy otomatis.

### Infrastruktur yang dipakai

- **Database:** Supabase Postgres melalui **transaction pooler** (`aws-1-...pooler.supabase.com:6543`). Session pooler (`:5432`) hanya kuota 15 koneksi dan menyebabkan `EMAXCONNSESSION` saat banyak serverless function bersamaan; koneksi langsung `db.<ref>.supabase.co:5432` juga hanya IPv6. Pool Prisma dibatasi `max: 2` per proses (`src/lib/db.ts`). Migrasi tetap dijalankan lewat session pooler `:5432`.
- **Redis:** opsional. Endpoint Redis yang diberikan tidak bisa dijangkau dari Vercel maupun sandbox, jadi `REDIS_URL` dinonaktifkan — queue dilewati dan pekerjaan diproses langsung dari database oleh schedule. Jika Anda punya Redis TCP yang benar-benar bisa dijangkau, isi `REDIS_URL` lagi (tanpa mengubah kode).
- **Lampiran:** Vercel Blob (`BLOB_READ_WRITE_TOKEN` dibuat otomatis saat store dihubungkan ke proyek). Local dev tetap memakai folder `storage/`.
- **Region:** function dijalankan di `sin1` (lewat `vercel.json`) agar dekat pengguna Indonesia dan Supabase Tokyo. Region default `iad1` membuat setiap query DB lintas benua dan memperlambat halaman sampai ~1,5–3 detik.
- **Penjadwalan:** `vercel.json` mendefinisikan schedule `*/15 * * * *` ke `GET /api/cron/ticketing`, dilindungi `CRON_SECRET`. Endpoint ini menggantikan `src/worker.ts` untuk SLA, auto-assign, email, dan webhook. (Hobby maksimal tiap 15 menit; upgrade Pro untuk tiap menit.)

### Environment variables production

Set di Vercel (Production + Preview): `DATABASE_URL`, `DIRECT_URL`, `SHADOW_DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`, `AUTH_URL`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `MAX_UPLOAD_BYTES`, `CRON_SECRET`, `BLOB_READ_WRITE_TOKEN`.

`AUTH_URL` dan `APP_URL` harus **URL publik** Vercel, bukan `localhost`.

### Migrasi & seed (sekali, dari lokal)

```powershell
$env:DATABASE_URL="<url-pooler-supabase>"; npx prisma migrate deploy
$env:DATABASE_URL="<url-pooler-supabase>"; npm run db:seed
```

> `SHADOW_DATABASE_URL` harus berbeda dari `DATABASE_URL` agar Prisma tidak menolak saat `migrate deploy`.

---

## 7. Troubleshooting

| Gejala | Penyebab & solusi |
|---|---|
| `npm install` gagal di `prisma generate` | Pastikan Node 20+ dan akses ke registry npm, lalu ulangi `npm run db:generate`. |
| Aplikasi gagal konek database | Cek `docker compose ps` dan `DATABASE_URL` (port **5433**). |
| Email tidak pernah terkirim | Worker belum jalan, atau `RESEND_API_KEY` kosong. Cek tabel *Recent emails* dan log worker. |
| SLA tidak pernah eskalasi | Worker belum jalan — jalankan `npm run worker`. |
| Port 3000 / 3100 bentrok | Tutup aplikasi lain atau ubah port di skrip/Playwright config. |
| Ingin data bersih | Hapus volume: `docker compose down -v`, lalu ulangi langkah 2.3–2.4. |
