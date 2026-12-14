# Rencana: Nomor Asisten AI (2 nomor WhatsApp)

## Konsep

```
 Nomor BOS (HP biasa, TIDAK pernah ditautkan ke WACrew)
        ▲  ringkasan grup, laporan mention, ok/tolak draf
        │  (DM dari asisten ke bos)
 Nomor ASISTEN AI (SIM terpisah, WACrew/Baileys, di VPS)
        │  jadi anggota biasa di grup-grup
        ├─► baca semua pesan + transkrip voice note
        ├─► ringkasan terjadwal per grup → DM ke bos
        └─► di-mention di grup → jawab (minta OK bos dulu)
```

- **Nomor bos aman:** WACrew tidak pernah login ke nomor bos. Kalau ada banned, yang hilang hanya
  nomor asisten (ganti SIM, scan QR, masukkan lagi ke grup).
- **Kenapa Baileys, bukan API resmi:** API resmi (Cloud API Groups) dibatasi 8 peserta, hanya
  untuk grup yang dibuat lewat API, dan ada kebijakan Meta soal chatbot AI. Asisten harus bisa masuk
  grup yang sudah ada, jadi pakai akun WhatsApp biasa yang ditautkan lewat Baileys.
- **Terbuka sebagai AI:** asisten tidak menyamar jadi bos. Nama profil dan pesan perkenalan
  menyebutkan bahwa ini asisten AI.

## Aturan yang berlaku di semua tahap

- Kode baru ditulis dengan nama Inggris (selaras dengan `docs/refactor-english-todo.md`).
- Setiap tahap: `npm test` + `npx tsc --noEmit` hijau sebelum deploy.
- Semua pengiriman tetap lewat API kontrol collector, jadi **anti-flood tetap berlaku**
  (grup: 20 s antar pesan, 4 per 10 menit, 12 per jam, maks 10% volume grup).
- Asisten **tidak pernah** mengirim pesan duluan ke orang asing (tidak ada cold outreach).

## Ringkasan tahap

| Tahap | Isi | Butuh kode? | Status |
|---|---|---|---|
| **1** | Nomor asisten jalan di VPS, ikut grup, mengumpulkan pesan | Tidak (config saja) | ⏳ |
| 2 | Ringkasan grup terjadwal → DM ke bos | Ya | ☐ |
| 3 | Deteksi mention yang akurat (`mentionedJid`) | Ya | ☐ |
| 4 | Balas saat di-mention, dengan OK bos dulu (despacho) | Ya | ☐ |
| 5 | Bos tanya asisten lewat DM ("ringkas grup X hari ini") | Ya | ☐ |
| 6 | Pengerasan: biaya, log, pemulihan banned, mode otomatis | Ya | ☐ |

---

## TAHAP 1: Nomor asisten di VPS

**Tujuan:** nomor asisten tertaut ke WACrew di VPS 24/7, sudah masuk grup-grup, dan semua pesan
(termasuk voice note yang ditranskrip ke bahasa Indonesia) terkumpul di panel. **Belum ada
pesan yang dikirim otomatis** di tahap ini.

File yang disiapkan untuk tahap ini:
- `docker-compose.assistant.yml`: container terpisah (`wacrew-assistant`), port `3100`
  (hanya localhost), volume `assistant-data`, transkripsi bahasa Indonesia.
- `.env.assistant.example`: contoh konfigurasi (salin ke `.env.assistant`, sudah di-`.gitignore`).

### 1.1 Siapkan nomor & HP asisten

- [ ] Beli **SIM baru** (prabayar cukup), khusus untuk asisten. Jangan pakai nomor yang pernah
      dipakai orang lain.
- [ ] Siapkan **HP Android murah** untuk SIM itu. HP ini harus tetap menyala dan online
      (Wi-Fi), karena perangkat tertaut WhatsApp akan logout kalau HP utama tidak online
      sekitar 14 hari.
- [ ] Install **WhatsApp Business** (disarankan, agar ada profil bisnis) atau WhatsApp biasa,
      lalu daftar dengan SIM baru.
- [ ] Atur profil:
  - Nama: `Asisten AI · <Nama Bos>`
  - Foto: logo atau avatar yang jelas bukan foto orang
  - Info/About: `Asisten AI milik <Nama Bos>. Mention saya untuk ringkasan atau pertanyaan.`
- [ ] **Pemanasan 3–7 hari:** pakai nomor ini secara normal (simpan kontak bos dan beberapa
      orang yang dikenal, chat bolak-balik sedikit). Nomor baru yang langsung masuk banyak grup
      dan aktif otomatis lebih mudah kena tandai.
- [ ] Simpan kontak bos di HP asisten, dan minta bos menyimpan nomor asisten.

### 1.2 Siapkan VPS

- [ ] VPS minimal **1 vCPU / 2 GB RAM / 20 GB disk** (image sudah jadi, VPS tidak perlu build).
- [ ] Install Docker + plugin compose:
  ```bash
  curl -fsSL https://get.docker.com | sh
  docker compose version
  ```
- [ ] Firewall: buka hanya `22` (SSH), dan `80/443` kalau nanti pakai domain + HTTPS.
      Port `3100` **tidak** dibuka ke internet (compose mengikatnya ke `127.0.0.1`).

### 1.3 Deploy container asisten

- [ ] Ambil file ke VPS (clone repo, atau salin dua file `docker-compose.assistant.yml` dan
      `.env.assistant.example`):
  ```bash
  git clone https://github.com/agusabdulrahman/wacrew && cd wacrew
  cp .env.assistant.example .env.assistant
  nano .env.assistant        # isi PANEL_USER, PANEL_PASS, OPENROUTER_API_KEY
  ```
- [ ] Jalankan:
  ```bash
  docker compose --env-file .env.assistant -f docker-compose.assistant.yml up -d
  docker compose --env-file .env.assistant -f docker-compose.assistant.yml logs -f
  ```
- [ ] Pastikan status container `healthy`:
  ```bash
  docker ps --filter name=wacrew-assistant
  ```

### 1.4 Tautkan nomor asisten (scan QR)

- [ ] Dari laptop, buka tunnel SSH ke panel:
  ```bash
  ssh -L 3100:localhost:3100 <user>@<ip-vps>
  ```
- [ ] Buka `http://localhost:3100/config`, login dengan `PANEL_USER` / `PANEL_PASS`.
- [ ] Di **HP asisten**: WhatsApp › Perangkat tertaut › Tautkan perangkat › scan QR.
      (Alternatif tanpa QR: isi `PAIR_NUMBER` di `.env.assistant`, restart, lalu masukkan
      kode yang muncul di log.)
- [ ] Pastikan `/config` menunjukkan **terhubung**. Sesi tersimpan di volume, jadi restart
      container tidak perlu scan ulang.

### 1.5 Masukkan asisten ke grup

- [ ] Bos (atau admin grup) menambahkan nomor asisten ke grup yang mau dipantau.
      Mulai dari **2–3 grup dulu**, tambah bertahap.
- [ ] Bos mengumumkan di setiap grup, misalnya:
      > Ini asisten AI saya. Dia membaca grup ini untuk membuat ringkasan buat saya, dan bisa
      > dimention kalau butuh info. Keputusan tetap dari saya.
- [ ] Di `/config` panel asisten, **nyalakan monitor** untuk setiap grup itu.
      Grup baru masuk dengan pengumpulan **mati** secara default, jadi tanpa langkah ini pesan
      tidak tersimpan.

### 1.6 Pengaman tahap 1

- [ ] Biarkan semua chat di mode **`confirmar`** (default). Jangan nyalakan `autonomo`.
- [ ] Jangan sambungkan agen AI dengan izin kirim (MCP scope `envio`) ke panel asisten dulu.
      Kalau mau menyambungkan, pakai scope **`leitura`** (hanya baca).
- [ ] Jangan pakai nomor asisten untuk chat ke orang yang belum pernah chat dengannya.

### 1.7 Akses panel dari luar (opsional di tahap ini)

Pilih salah satu kalau tidak mau selalu lewat tunnel SSH:
- [ ] **Caddy + domain:** arahkan `asisten.domainmu.com` ke `127.0.0.1:3100` (HTTPS otomatis).
  ```
  asisten.domainmu.com {
      reverse_proxy 127.0.0.1:3100
  }
  ```
- [ ] **Tailscale:** isi `TS_AUTHKEY` di `.env.assistant`, panel hanya terlihat di jaringan
      privat Tailscale.

### 1.8 Backup

- [ ] Cari nama volume (compose menambahkan prefix nama project):
  ```bash
  docker volume ls | grep assistant-data
  ```
- [ ] Backup berkala (isi: sesi WhatsApp + semua pesan + config grup):
  ```bash
  docker run --rm -v <nama-volume>:/data -v "$PWD":/backup alpine \
    tar czf /backup/assistant-$(date +%F).tgz -C / data
  ```
- [ ] Simpan backup di luar VPS. Isinya sensitif (sesi WhatsApp = akses ke akun asisten).

### 1.9 Definisi selesai (cek semua sebelum lanjut ke Tahap 2)

- [ ] `docker ps` menunjukkan `wacrew-assistant` **healthy**.
- [ ] `/config` menunjukkan WhatsApp **terhubung**.
- [ ] Pesan baru di grup yang dimonitor muncul di panel dalam hitungan detik.
- [ ] Voice note di grup tertranskrip dalam **bahasa Indonesia**.
- [ ] `docker restart wacrew-assistant` → tetap terhubung tanpa scan ulang.
- [ ] HP asisten direstart → collector tetap terhubung.
- [ ] Nomor bos **tidak** muncul sebagai perangkat tertaut di mana pun.
- [ ] Backup pertama sudah dibuat dan dicoba dibuka.

### 1.10 Masalah umum

| Gejala | Penyebab & solusi |
|---|---|
| Grup tidak ada pesannya | Monitor grup belum dinyalakan di `/config` |
| Transkrip jadi bahasa Portugis | `WAC_WHISPER_LANG` bukan `id`; cek `.env.assistant` lalu restart |
| QR kedaluwarsa | Muat ulang `/config`, scan lebih cepat |
| Tiba-tiba logout | HP asisten lama offline, atau perangkat tertaut dihapus dari HP; scan ulang |
| Compose error `set PANEL_USER` | Lupa `--env-file .env.assistant` di perintah compose |
| Nomor kena banned | Ganti SIM, ulangi 1.1 dan 1.4; data lama di volume tetap ada |

---

## TAHAP 2: Ringkasan grup → DM ke bos (garis besar)

- [ ] Config baru di `DATA_DIR`, misalnya `summary.config.json`: nomor bos, daftar grup, jadwal
      (`"18:00"` atau tiap N jam), bahasa ringkasan, panjang maksimal.
- [ ] Modul inti tanpa I/O (pola `src/app/radar-core.ts`): pilih pesan sejak ringkasan terakhir,
      potong sesuai batas token, susun prompt.
- [ ] Loop terjadwal (pola `src/app/radar.ts`): panggil LLM, kirim hasilnya ke DM bos lewat API
      kontrol (kena anti-flood DM, aman).
- [ ] Isi ringkasan: topik utama, keputusan, pertanyaan yang belum dijawab, siapa menunggu
      bos, tugas untuk bos, voice note penting (pakai transkrip).
- [ ] Simpan status (`lastSummaryAt` per grup) supaya tidak dobel setelah restart.
- [ ] Test unit untuk modul inti + satu test integrasi pengiriman.

## TAHAP 3: Deteksi mention yang akurat (garis besar)

- [ ] Collector menyimpan `mentionedJid` dari `contextInfo` Baileys ke `messages.jsonl`
      (field baru, opsional).
- [ ] Ganti `mentionsMe` di `web/lib/inbox.ts` agar memakai `mentionedJid` dulu, regex `@nomor`
      sebagai cadangan. Tangani nomor dan LID asisten.
- [ ] Tandai juga "reply ke pesan asisten" sebagai panggilan ke asisten.

## TAHAP 4: Balas mention dengan OK bos (garis besar)

- [ ] Saat asisten di-mention: baca ±60 pesan terakhir, minta LLM membuat draf jawaban.
- [ ] Draf masuk ke **despacho** dan dikirim ke DM bos sebagai item bernomor;
      bos membalas `ok N` / `não N` / `edita N: ...` (nanti diterjemahkan ke `yes/no/edit`).
- [ ] Setelah disetujui, balasan masuk antrean pengiriman (jeda manusiawi + anti-flood),
      dengan `citar` ke pesan yang me-mention.
- [ ] Gaya: asisten yang sopan dan jelas mengaku AI, bukan meniru gaya bos.
- [ ] Pertanyaan "ini AI ya?" → jawab jujur.

## TAHAP 5: Bos bertanya lewat DM (garis besar)

- [ ] DM dari nomor bos ke asisten diperlakukan sebagai perintah:
      "ringkas grup X hari ini", "siapa yang belum dibalas?", "cari pesan soal invoice".
- [ ] Hanya nomor bos (allowlist) yang dilayani; nomor lain diabaikan.

## TAHAP 6: Pengerasan (garis besar)

- [ ] Batas biaya LLM per hari + log pemakaian.
- [ ] Mode `autonomo` per grup untuk pertanyaan ringan, setelah hasil tahap 4 dipercaya.
- [ ] Prosedur pemulihan banned (nomor cadangan, daftar grup untuk dimasukkan ulang).
- [ ] Peringatan ke bos kalau collector terputus lebih dari X menit.
- [ ] Image Docker sendiri (`ghcr.io/<user>/wacrew`) untuk kode yang sudah diubah.
