# JembatanKata AI

Prototipe satu halaman untuk bantuan komunikasi di ruang publik. Dibuat dengan HTML, CSS, dan JavaScript tanpa backend atau API key.

## Jalankan lokal

Buka index.html di browser. Demo tidak memerlukan kamera atau mikrofon. Browser meminta izin jika Anda memilih fitur tersebut.

## Deploy permanen ke Vercel

1. Simpan berkas proyek di repository Git.
2. Di Vercel, pilih **Add New → Project** lalu impor repository.
3. Pilih preset **Other**. Kosongkan perintah build dan output directory.
4. Tekan **Deploy**. index.html akan menjadi halaman utama.

Unggah langsung melalui Vercel Drop dapat menghasilkan domain sementara. Hubungkan repository untuk deploy dan pembaruan yang menetap.

## Batasan demo

- Transkripsi memakai Web Speech API jika tersedia. Pemrosesan audio mengikuti kebijakan browser.
- Contoh pindai membacakan teks yang disiapkan. OCR dari kamera belum aktif.
- Peredam bising hanya simulasi tampilan.
- Suara dan getaran mengikuti dukungan browser dan perangkat.
