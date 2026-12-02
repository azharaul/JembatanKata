# JembatanKata AI

Asisten komunikasi inklusif untuk penyandang tunanetra, low-vision, dan tunarungu di ruang publik (rumah sakit, stasiun, dan loket pelayanan).

## Fitur Utama

- **Mode 1 — Baca dan Dengarkan Dokumen (`#vision`)**:
  - Kamera langsung dengan panduan kualitas on-device (cek pencahayaan gelap/silau, deteksi buram, dan potret otomatis).
  - Unggah foto dokumen atau tempel gambar (`Ctrl+V`) untuk dibaca oleh **Gemini API** (`/api/analyze-document`) secara *stateless* tanpa penyimpanan di server.
  - Output terstruktur berbahasa Indonesia: ringkasan singkat, poin penting (tanggal, jam, lokasi, syarat dokumen), peringatan bila bagian buram/terpotong, teks lengkap OCR, serta pembacaan suara Bahasa Indonesia alami via **Gemini TTS** (`/api/tts`) dengan kontrol kecepatan (`0.85x`, `1.0x`, `1.2x`).
  - Contoh dokumen bawaan untuk uji coba offline tanpa kamera atau API key.
- **Mode 2 — Baca Ucapan Petugas (`#deaf`)**:
  - Transkripsi suara Bahasa Indonesia via Web Speech API dengan *fallback* perekam audio ke **Gemini Transcribe** (`/api/transcribe`) bagi browser yang belum mendukung Web Speech API.
  - Penyederhanaan kalimat medis dan birokrasi secara *real-time* melalui **Gemini API** (`/api/simplify`) beserta poin tindakan singkat.
  - Filter suara percakapan (`300-3400 Hz`) dan deteksi kebisingan *on-device* lewat Web Audio API untuk memicu peringatan saat suara kurang jelas, serta balasan teks-ke-suara dan putar layar 180 derajat.
- **Mode 3 — Pantau Panggilan Antrean (`#alerts`)**: pemantauan mikrofon lokal berkelanjutan untuk mencocokkan panggilan nomor antrean Indonesia (angka maupun ejaan kata) + analisis spektrum FFT Web Audio *on-device* untuk mendeteksi sirine darurat, lengkap dengan layar kontras tinggi, getaran, serta simulasi uji coba.
- **Aksesibilitas & PWA**: ukuran teks (`A`, `A+`, `A++`), tema kontras tinggi, kecepatan suara, navigasi keyboard (`Alt+1/2/3`, `Esc`), dukungan pembaca layar, font *self-hosted* (`fonts/`), ikon PWA (`icons/`), serta pembatasan *rate limit* per IP dan validasi `Origin` pada `/api/*`.

## Menjalankan Secara Lokal

1. Pasang dependensi:

```bash
npm install
```

2. Salin `.env.example` menjadi `.env.local` dan isi `GEMINI_API_KEY` dari Google AI Studio:

```env
GEMINI_API_KEY=isi_kunci_api_gemini_anda
```

3. Jalankan server pengembangan lokal (melayani halaman statis dan endpoint `/api/*`):

```bash
npm run dev
```

Buka `http://127.0.0.1:3000`.

4. Jalankan pengujian otomatis:

```bash
npm test
```

Untuk verifikasi perangkat nyata (TalkBack Android, VoiceOver iOS, dan uji kamera di loket pelayanan), lihat [panduan uji aksesibilitas](docs/uji-aksesibilitas.md).

## Deploy ke Vercel

1. Hubungkan repository ke Vercel (kamera `getUserMedia` di ponsel memerlukan HTTPS seperti domain `*.vercel.app`).
2. Buka **Project Settings → Environment Variables**, lalu tambahkan `GEMINI_API_KEY`.
3. Biarkan build command kosong (preset **Other**); konfigurasi `vercel.json` dan semua berkas di `api/*.js` berjalan otomatis sebagai Serverless Function dengan validasi `Origin` domain sama serta *rate limit* per IP bawaan.
