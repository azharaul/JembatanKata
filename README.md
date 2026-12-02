# JembatanKata AI

Asisten komunikasi inklusif untuk penyandang tunanetra, low-vision, dan tunarungu di ruang publik (rumah sakit, stasiun, dan loket pelayanan).

## Fitur Utama

- **Mode 1 — Baca Ucapan Petugas (`#deaf`)**: transkripsi suara berbahasa Indonesia melalui Web Speech API, perbandingan ucapan asli vs versi ringkas (simulasi), balasan teks-ke-suara, dan putar layar 180 derajat.
- **Mode 2 — Baca dan Dengarkan Dokumen dengan Gemini AI (`#vision`)**:
  - Kamera langsung dengan panduan kualitas on-device (cek pencahayaan gelap/silau, deteksi buram, dan potret otomatis).
  - Unggah foto dokumen atau tempel gambar (`Ctrl+V`) untuk dibaca oleh **Gemini API** (`/api/analyze-document`) secara *stateless* tanpa penyimpanan di server.
  - Output terstruktur berbahasa Indonesia: ringkasan singkat, poin penting (tanggal, jam, lokasi, syarat dokumen), peringatan bila bagian buram/terpotong, teks lengkap OCR, serta pembacaan suara Bahasa Indonesia alami via **Gemini TTS** (`/api/tts`) dengan kontrol kecepatan (`0.85x`, `1.0x`, `1.2x`).
  - Contoh dokumen bawaan untuk uji coba offline tanpa kamera atau API key.
- **Mode 3 — Pantau Panggilan Antrean (`#alerts`)**: simulasi panggilan nomor antrean kontras tinggi, peringatan darurat, getaran perangkat, dan suara.
- **Aksesibilitas**: ukuran teks (`A`, `A+`, `A++`), tema kontras tinggi, kecepatan suara, navigasi keyboard (`Alt+1/2/3`, `Esc`), dan dukungan pembaca layar.

## Menjalankan Secara Lokal

1. Pasang dependensi:

```bash
npm install
```

2. Salin `.env.example` menjadi `.env.local` dan isi `GEMINI_API_KEY` dari Google AI Studio:

```env
GEMINI_API_KEY=isi_kunci_api_gemini_anda
```

3. Jalankan server pengembangan lokal (melayani halaman statis, `/api/analyze-document`, dan `/api/tts`):

```bash
npm run dev
```

Buka `http://127.0.0.1:3000`.

4. Jalankan pengujian otomatis:

```bash
npm test
```

## Deploy ke Vercel

1. Hubungkan repository ke Vercel.
2. Buka **Project Settings → Environment Variables**, lalu tambahkan `GEMINI_API_KEY`.
3. Biarkan build command kosong (preset **Other**); Vercel otomatis menjalankan `api/analyze-document.js` dan `api/tts.js` sebagai Serverless Function.
