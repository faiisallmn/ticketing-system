# Support Desk — Penjelasan Aplikasi

Dokumen ini menjelaskan **apa** aplikasi ini, **siapa** yang menggunakannya, dan **bagaimana** bagian-bagiannya bekerja. Untuk langkah instalasi dan menjalankan, lihat **[APLIKASI.md](./APLIKASI.md)**.

---

## 1. Gambaran umum

Support Desk adalah sistem tiket helpdesk internal. Tujuannya: satu tempat untuk menerima permintaan bantuan, mengerjakannya sesuai prioritas dan SLA, lalu menutupnya dengan rapi dan bisa diukur.

Tumpuan desainnya adalah **antrean tiket yang bisa dipindai cepat** dan **jam SLA yang mudah dibaca**. Agen menghabiskan seharian di aplikasi ini; requester hanya memakai bagian kecil (buat tiket, cek status, balas).

Stack: **Next.js 16 (App Router) + React 19 + TypeScript**, **Prisma 7 + PostgreSQL 17**, **Redis 7 + BullMQ** untuk pekerjaan latar belakang, **Auth.js v5** untuk login, **Resend** untuk email, dan **Playwright** untuk pengujian end-to-end.

---

## 2. Pengguna & peran

Akses diatur dengan RBAC (`src/lib/rbac.ts`). Empat peran:

| Peran | Singkatnya | Bisa melakukan |
|---|---|---|
| **Admin** | Akses penuh | Semua izin, termasuk manajemen user, API key, webhook, dan penghapusan tiket. |
| **Manager** | Pengawas tim | Semua yang bisa agent, plus laporan, audit, SLA, otomatisasi, kategori, tag, tim, KB, webhook, dan hapus tiket. |
| **Agent** | Penyelesaian tiket | Melihat semua tiket, mengambil/menugaskan, balas publik + catatan internal, ubah status/prioritas/severity, resolve/reopen, canned response, baca KB. |
| **Requester** | Pembuka tiket | Buat tiket, lihat **hanya tiketnya sendiri**, balas publik, upload lampiran, baca KB. Tidak melihat catatan internal. |

**Catatan penting:** Requester tidak pernah melihat `Comment.isInternal = true`, baik di UI maupun lewat API. Kunci API mewarisi peran pemiliknya dengan pembatasan yang sama.

---

## 3. Fitur utama

### Tiket
- ID publik yang ramah dibaca (`TK-000123`), bukan `cuid`.
- Judul, deskripsi, prioritas (**Low–Critical**), severity (**Low–Critical**), kategori, tag, departemen, dan tim.
- Sumber tiket: **Web**, **Email**, atau **API**.
- Lampiran dengan batas ukuran yang dikonfigurasi (`MAX_UPLOAD_BYTES`, default 10 MB).
- Percakapan publik untuk requester + **catatan internal** yang hanya terlihat staff.
- Riwayat lengkap lewat `TicketEvent` (perubahan status, prioritas, penerima, tag, SLA breach, eskalasi, dll).
- *Saved views* / filter tersimpan (`SavedFilter`) untuk antrean yang sering dipakai.

### SLA & otomatisasi
- **Business hours** (jam kerja, hari kerja, timezone) dan **holiday** (bisa berulang tahunan).
- **SLA policy** dengan target *first response* dan *resolution* dalam menit kerja, bisa dipetakan ke kategori/prioritas.
- Jam berhenti (paused) saat tiket berstatus `WAITING_ON_CUSTOMER`.
- **Auto-assignment** dengan strategi `ROUND_ROBIN`, `CATEGORY`, atau `WORKLOAD`.
- **Aturan eskalasi** berdasarkan SLA breach / imminent breach / terlalu lama menunggu; aksinya: naikkan prioritas, pindah tim, atau notifikasi manager. Ada cooldown agar tidak berulang terus.
- Semua dijalankan oleh worker lewat antrean BullMQ.

### Notifikasi & email
- Notifikasi in-app: tiket dibuat/ditugaskan, status berubah, komentar, SLA warning/breach, eskalasi, permintaan CSAT.
- Email keluar lewat Resend dengan status `PENDING → SENT / FAILED / SKIPPED` (`OutboundEmail`).
- Email masuk: webhook `email.received` membuat tiket baru, atau menjadikan reply sebagai komentar. Dedup pakai `externalId` agar webhook yang dikirim ulang tidak membuat duplikat.

### Laporan & knowledge base
- Statistik tiket, grafik (Recharts), CSAT, dan ekspor CSV (`/api/reports/export`).
- Knowledge base berisi artikel dengan status `DRAFT / PUBLISHED / ARCHIVED`, slug, view, dan feedback *helpful/unhelpful*. Ada saran artikel saat membuat tiket.

### Integrasi
- REST API v1 dengan API key (Bearer token), dokumentasi OpenAPI 3.1 di `/api/v1/openapi.json`.
- Webhook keluar dengan format JSON atau Slack, ditandatangani HMAC-SHA256, dengan riwayat `WebhookDelivery` dan status `PENDING / DELIVERED / FAILED`.
- Audit log untuk perubahan penting.

### Lainnya
- Pencarian full-text dengan toleransi salah ketik (PostgreSQL trigram).
- Dark mode, keyboard navigation di antrean (`j`/`k`, `Enter`), dan tooltip shortcut.

---

## 4. Siklus hidup tiket

Status tersimpan sebagai enum `TicketStatus`. Transisi dijaga di `src/lib/tickets/transitions.ts`.

```
OPEN ──► IN_PROGRESS ──► RESOLVED ──► CLOSED
  ▲           │              │           │
  │           ▼              │           │
  └──── WAITING_ON_CUSTOMER  │           │
              │              ▼           ▼
              └────────► REOPENED ◄──────┘
```

| Status | Arti |
|---|---|
| `OPEN` | Baru dibuat, belum diambil. |
| `IN_PROGRESS` | Sedang dikerjakan agent. |
| `WAITING_ON_CUSTOMER` | Menunggu balasan requester — jam SLA dijeda. |
| `RESOLVED` | Solusi diberikan; CSAT bisa diminta. |
| `CLOSED` | Selesai dan diarsipkan. |
| `REOPENED` | Dibuka lagi (mis. reply email pada tiket tertutup). |

Setiap perubahan penting tercatat sebagai `TicketEvent`, sehingga timeline tiket bisa diaudit.

---

## 5. Peta modul

Rute utama ada di `src/app/(app)/`; halaman login di `src/app/(auth)/`.

| Rute | Isi |
|---|---|
| `/` | Landing sesuai peran — agent masuk ke antrean, requester ke portal ringkas. |
| `/tickets` | Antrean dengan filter, *saved views*, dan panel detail tiket. |
| `/tickets/new` | Buat tiket + saran artikel KB. |
| `/tickets/[publicId]` | Detail tiket: thread, balasan, catatan internal, lampiran, status, CSAT. |
| `/notifications` | Notifikasi in-app. |
| `/reports` | Statistik, grafik, ekspor CSV. |
| `/kb` | Knowledge base (baca/tulis sesuai peran). |
| `/team` | Anggota tim & beban kerja. |
| `/canned` | Template balasan cepat. |
| `/settings` | Profil & ganti password. |
| `/admin/users` | Kelola user & reset password. |
| `/admin/categories` | Kategori & tag. |
| `/admin/sla` | Jam kerja, holiday, dan SLA policy. |
| `/admin/automation` | Aturan auto-assign & eskalasi. |
| `/admin/webhooks` | Webhook keluar + log email terbaru. |
| `/admin/api-keys` | Kelola kunci API. |
| `/admin/audit` | Audit log. |

Endpoint API penting: `/api/auth/[...nextauth]`, `/api/v1/*`, `/api/email/inbound`, `/api/reports/export`, `/api/attachments/[id]`, `/api/kb/suggest`.

---

## 6. Arsitektur & alur kerja

```
Browser / Requester / API client
            │
            ▼
   Next.js App Router  ─── Server Actions + Route Handlers
            │                    │
            │                    ├──► PostgreSQL (Prisma) ── data tiket, user, SLA, KB
            │                    ├──► Resend ── email keluar/masuk
            │                    └──► Redis (BullMQ) ── antrean pekerjaan
            │                                  │
            │                                  ▼
            │                           src/worker.ts
            │                    (sla-check, auto-assign,
            │                     send-email, webhook-delivery)
            ▼
      Notifikasi in-app
```

Alur umum tiket baru:

1. Tiket dibuat (web/email/API) → `TicketEvent.CREATED` dan notifikasi.
2. Worker menjalankan **auto-assign** sesuai aturan (jika ada) → notifikasi `TICKET_ASSIGNED`.
3. SLA policy menghitung `dueResponseAt` dan `dueResolutionAt` berdasarkan jam kerja.
4. Worker **sla-check** tiap menit: deteksi risiko/breach, kirim notifikasi, jalankan aturan eskalasi.
5. Email keluar masuk antrean **send-email**; dikirim lewat Resend atau ditandai `SKIPPED` bila tidak dikonfigurasi.
6. Perubahan tiket memicu **webhook-delivery** ke endpoint eksternal yang terdaftar.

> Worker adalah proses terpisah dan **wajib berjalan** agar langkah 2–6 terjadi. Lihat [APLIKASI.md](./APLIKASI.md) bagian 3.

---

## 7. Model data ringkas

Skema lengkap ada di `prisma/schema.prisma`. Model utama:

| Model | Peran |
|---|---|
| `User`, `Department`, `Team` | Identitas, struktur organisasi, dan keanggotaan. |
| `Ticket` | Inti domain: status, prioritas, severity, SLA, CSAT, relasi ke requester/assignee/team/kategori. |
| `Comment`, `Attachment`, `TicketEvent` | Percakapan, lampiran, dan audit trail tiket. |
| `Category`, `Tag`, `TicketTag` | Klasifikasi tiket. |
| `BusinessHours`, `Holiday`, `SLAPolicy` | Konfigurasi jam kerja & target SLA. |
| `AutoAssignmentRule`, `EscalationRule` | Aturan otomatisasi. |
| `CannedResponse`, `Article`, `ArticleFeedback` | Balasan cepat dan knowledge base. |
| `Notification`, `OutboundEmail` | Notifikasi in-app dan email keluar. |
| `Webhook`, `WebhookDelivery` | Integrasi keluar + riwayat pengiriman. |
| `ApiKey`, `SavedFilter` | Akses API dan filter tersimpan per user. |

Beberapa detail yang perlu diketahui:

- `Ticket.publicId` unik dan berurutan (`TK-000123`), sementara `id` memakai `cuid`.
- `sessionVersion` pada `User` dinaikkan saat kredensial berubah / sesi dicabut admin, sehingga sesi lama otomatis tidak valid.
- `Comment.externalId` unik untuk dedup webhook email masuk.
- `TicketTag` adalah tabel junction dengan primary key gabungan `(ticketId, tagId)`.

---

## 8. REST API v1

Spesifikasi lengkap: `GET /api/v1/openapi.json`. Autentikasi memakai API key (Bearer token) yang dibuat di `/admin/api-keys`.

| Method | Endpoint | Fungsi |
|---|---|---|
| `GET` | `/api/v1/tickets` | Daftar tiket + pencarian + filter + pagination. |
| `POST` | `/api/v1/tickets` | Buat tiket. |
| `GET` | `/api/v1/tickets/{publicId}` | Detail tiket beserta balasan. |
| `PATCH` | `/api/v1/tickets/{publicId}` | Update status, prioritas, severity, kategori, assignee, tim. |
| `GET` | `/api/v1/tickets/{publicId}/comments` | Daftar balasan (catatan internal disembunyikan untuk requester). |
| `POST` | `/api/v1/tickets/{publicId}/comments` | Tambah balasan / catatan internal (butuh izin staff). |

Contoh:

```powershell
curl -H "Authorization: Bearer <API_KEY>" http://localhost:3000/api/v1/tickets
```

Filter yang tersedia antara lain `q`, `status`, `priority`, `assignee_id`, `unassigned=1`, `team_id`, `category_id`, `tag_id`, `department_id`, `breached=1`, `page`, `per_page`.

---

## 9. Keamanan & kualitas

- RBAC terpusat di `src/lib/rbac.ts`, diterapkan baik di UI/Server Actions maupun di layer API (`src/lib/api/guard.ts`).
- API key disimpan sebagai hash; hanya prefix 8 karakter yang ditampilkan di UI.
- Webhook keluar ditandatangani `X-Webhook-Signature: sha256=<hex>`; webhook email masuk memakai signing secret Resend.
- Session dicabut efektif lewat `sessionVersion`.
- Rate limiting pada endpoint tertentu (`src/lib/rate-limit.ts`).
- Validasi input memakai Zod (`src/lib/tickets/validation.ts`).
- Cek kode: `npm run lint` dan `npm run typecheck`; pengujian: `npm run test:e2e` (lihat APLIKASI.md).

---

## 10. Struktur proyek

```
prisma/                  Skema, migrasi, dan seed
src/app/(app)/           Halaman aplikasi (tiket, admin, laporan, KB, ...)
src/app/(auth)/          Login
src/app/api/v1/          REST API v1 + OpenAPI
src/components/          Komponen UI dan shell (staff & requester)
src/lib/                 Logika bisnis: SLA, RBAC, notifikasi, email, pencarian
src/lib/queue/processors.ts  Implementasi pekerjaan BullMQ
src/worker.ts            Proses worker
tests/e2e/               Pengujian Playwright
docker-compose.yml       Postgres + Redis + Adminer
design.md                Sistem desain visual
```

Pedoman visual (warna, tipografi, layout, komponen, dan SLA clock) ada di **[design.md](./design.md)**.
