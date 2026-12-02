# Daftar Uji Aksesibilitas dan Kondisi Lapangan

Panduan ini dipakai untuk memastikan **JembatanKata AI** tetap mudah digunakan oleh penyandang tunanetra, *low-vision*, dan tunarungu langsung di ponsel serta di ruang pelayanan publik.

## 1. Uji Pembaca Layar (TalkBack Android & VoiceOver iOS)

Uji melalui URL HTTPS (mis. hasil deploy Vercel) agar izin kamera dan mikrofon berjalan normal:

- **Beranda (`#home`)**:
  - Pastikan *skip link* `Langsung ke konten utama` terbaca pertama kali saat navigasi fokus.
  - Pastikan halaman beranda tampil ringkas dengan hanya 2 kartu besar 1-ketuk: **Mode Teman Tuli (`Dengarkan`)** dan **Mode Teman Tunanetra (`Baca Teks`)** agar seluruh kartu utama pas di layar ponsel tanpa menggulir panjang.
  - Pastikan tombol **Pengaturan** membuka dialog modal, tombol **Tutup** mengembalikan fokus ke tombol **Pengaturan**, dan opsi ukuran teks (`A`, `A+`, `A++`), kontras tinggi, serta **Sapaan suara saat pemindai dibuka** terbaca jelas.
- **Mode Teman Tunanetra — Baca Teks (`#vision`)**:
  - Pastikan dua tombol utama (**Pindai dengan kamera** dan **Pilih foto dokumen**) terfokus berurutan dengan target sentuh minimal `48px`.
  - Pastikan `#qualityPlate` (`role="status"`, `aria-live="polite"`) membacakan perubahan status cahaya/ketajaman tanpa bertabrakan terus-menerus.
  - Setelah dokumen dipindai, pastikan fokus berpindah ke judul hasil ringkasan (`#summaryHeading`), dan tombol kontrol audio (`Bacakan ringkasan`, `Jeda suara`, `Bacakan teks lengkap`, `Salin teks`, `Pindai ulang`) memiliki label yang jelas.
- **Mode Teman Tuli — Ucapan & Antrean (`#deaf` / `#alerts`)**:
  - Uji navigasi tab atas (`Ucapan petugas` dan `Antrean & sirine`) yang mudah dijangkau dengan satu ibu jari di ponsel.
  - Uji penekanan tombol **Mulai dengarkan**, keterbacaan `#transcript`, `#unclearBadge`, panel **Versi ringkas AI** (`#simpleText` dan poin tindakan), dan tombol utama **Bacakan balasan** setelah memilih atau mengetik frasa.
- **Tab Antrean & Sirine (`#alerts`)**:
  - Pastikan kolom `#queueInput` terlabeli `Nomor antrean Anda`, status `#alertMonitorStatus` diumumkan melalui `aria-live`, dan saat peringatan aktif (`is-called` / `is-urgent`), tombol **Bersihkan peringatan** muncul tepat di bawah kartu peringatan.

## 2. Uji Lapangan di Ruang Publik (RS, Stasiun, Loket)

- **Pencahayaan minim & pantulan kaca loket**:
  - Arahkan kamera ke surat kontrol atau formulir di ruang redup (< 100 lux) dan cek apakah pesan `"Cahaya terlalu gelap"` serta `"Terlalu silau"` terdeteksi tepat waktu.
  - Uji potret cepat saat tangan sedikit bergerak; pastikan bagian yang buram/terpotong memicu `clarityBadge` peringatan dari Gemini AI.
- **Kebisingan tinggi (`> 70 dB`) di Mode 2 & Mode 3**:
  - Uji ucapan petugas dengan jarak 1 meter dari loket berkaca; cek aktivasi filter `300-3400 Hz` Web Audio serta peringatan `#unclearBadge` jika rasio SNR rendah.
  - Pada browser tanpa Web Speech API (mis. Firefox / Safari tertentu), pastikan perekam suara otomatis jatuh kembali ke `/api/transcribe` (`gemini-3.5-transcribe`).
- **Instalasi PWA & mode offline**:
  - Uji instalasi **"Tambahkan ke Layar Utama"** di Chrome Android dan Safari iOS; pastikan ikon `192px` / `512px` / `apple-touch-icon` muncul rapi dan font `Chivo Mono` tetap tampil tanpa akses ke domain Google Fonts.
