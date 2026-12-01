# Riwayat Pembaruan

## 1 Desember 2026 — Migrasi QRIS dari Qrispy ke Saya Bayar

### Perubahan

- Checkout Pesanan dan Top up memakai tagihan QRIS Saya Bayar. Gambar QR dihasilkan di server
  tanpa layanan gambar pihak ketiga. Untuk Pesanan, alamat kembali dari Saya Bayar tidak
  membawa Tautan Pesanan. Browser hanya dapat melanjutkan dengan cookie Pesanan miliknya.
- Webhook `/api/webhook/sayabayar` memeriksa tanda tangan atas isi mentah. Status pembayaran
  dikonfirmasi lewat detail tagihan. Halaman bayar dan pekerja kedaluwarsa tetap memeriksa
  status ketika webhook belum diterima.
- Pembatalan dan kedaluwarsa berlaku di toko tanpa permintaan pembatalan ke penyedia.
  Pesanan melepas seluruh Penahanan Item stok. Kabar pembayaran terlambat tetap memakai
  aturan Pesanan atau Top up Bermasalah yang sudah ada. Kode unik tidak menambah Saldo.
  Perhitungan Biaya transaksi tetap memakai Pengaturan toko.

### Berkas dan catatan rilis

- **Server dan tes** — klien Saya Bayar, pembentukan QR, pemroses webhook, Checkout, Top up,
  Halaman bayar, dan pekerja kedaluwarsa di `src/server/` dan `src/app/`. Skenario Playwright
  memakai Saya Bayar tiruan melalui `/api/sayabayar-tiruan/bayar`.
- **Konfigurasi** — `.env.example`, `.env.ci`, `docker-compose.yml`, `compose.prod.yml`, dan
  validasi startup di `src/instrumentation.ts`. Konfigurasi yang dibutuhkan dicatat di
  `docs/DEPLOY.md`.
- **Basis data** — tidak ada migrasi Drizzle. Referensi tagihan baru dibedakan dengan awalan
  `sayabayar:` pada kolom yang sudah ada. Referensi, gambar QR, dan Riwayat status lama dari
  Qrispy tidak ditulis ulang. Tidak ada lagi panggilan ke Qrispy.

## 27 November 2026, pukul 18:17 WIB — Jumlah Pesanan, jatah harian, dan pengumuman Telegram

### Ringkasan perubahan

- Halaman Produk dan Checkout kini punya pemilih jumlah dengan tombol kurang, isian angka, dan tombol tambah. Rincian Checkout mengikuti jumlah, potongan voucher, dan Metode yang dipilih.
- Jatah Produk gratis dihitung per Member untuk semua Varian dalam satu Produk. Checkout menampilkan Sisa jatah sekarang, perkiraan setelah pengambilan, dan waktu reset. Tombol Ambil gratis nonaktif saat jatah habis.
- Halaman Pesanan yang dapat dibuka dari Riwayat Pesanan menampilkan setiap Item stok, dengan tombol Salin per kolom dan Salin semua. Email "Pesanan selesai" juga memuat seluruh Item stok.
- Pengumuman grup Telegram resmi tampil sekali per sesi tab di toko dan tidak tampil di dasbor admin. Tautannya membuka tab baru. Pengumuman dapat ditutup dengan tombol X, Nanti saja, Escape, atau klik di luar.

### Daftar berkas ditambah atau diubah

- **Domain di `src/domain/`** — `checkout.ts`, `jumlah-pesanan.ts`, `kabar-pembayaran.ts`, `penyelesaian-bermasalah.ts`, `produk-gratis.ts`, `teks-salin-semua.ts`, `total-bayar.ts`, `validasi-harga.ts`.
- **Basis data dan migrasi** — `drizzle/0032_jumlah_pesanan.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0032_snapshot.json`, `src/server/db/schema.ts`.
- **Server di `src/server/`** — `detail-pesanan.ts`, `email-pesanan-selesai.ts`, `item-stok.ts`, `kabar-pembayaran.ts`, `katalog.ts`, `laporan-keuangan.ts`, `penilaian-voucher.ts`, `penyelesaian-bermasalah.ts`, `pesanan.ts`, `ringkasan.ts`, `riwayat-pesanan.ts`.
- **Aksi server dan validasi masukan di `src/app/`** — `(toko)/(dalam)/checkout/aksi.ts`, `(toko)/(dalam)/checkout/jumlah-form.ts`, `admin/(dasbor)/pesanan/aksi.ts`.
- **Antarmuka di `src/app/`** — `(toko)/(dalam)/checkout/_components/ajakan-produk-gratis.tsx`, `(toko)/(dalam)/checkout/_components/form-ambil-gratis.tsx`, `(toko)/(dalam)/checkout/_components/form-checkout.tsx`, `(toko)/(dalam)/checkout/page.tsx`, `(toko)/(dalam)/pesanan/[tautan]/_components/blok-item-stok.tsx`, `(toko)/(dalam)/pesanan/[tautan]/page.tsx`, `(toko)/(dalam)/produk/[id]/page.tsx`, `(toko)/(dalam)/riwayat/page.tsx`, `(toko)/_components/form-beli.tsx`, `(toko)/_components/pemilih-jumlah.tsx`, `(toko)/_components/pengumuman-telegram.tsx`, `(toko)/layout.tsx`, `admin/(dasbor)/pesanan/[nomor]/page.tsx`, `admin/(dasbor)/pesanan/_components/penyelesaian-bermasalah.tsx`, `admin/(dasbor)/produk/_components/form-produk.tsx`.
- **Vitest di `src/`** — `app/(toko)/(dalam)/checkout/aksi.test.ts`, `app/(toko)/(dalam)/checkout/aksi-ambil-gratis.test.ts`, `app/admin/(dasbor)/produk/aksi.test.ts`, `domain/jumlah-pesanan.test.ts`, `domain/kabar-pembayaran.test.ts`, `domain/produk-gratis.test.ts`, `server/email-pesanan-selesai.test.ts`, `server/katalog.test.ts`, `server/penyelesaian-bermasalah.test.ts`, `server/pesanan.test.ts`, `server/produk.test.ts`, `server/riwayat-pesanan.test.ts`, `server/seed-uat.test.ts`.
- **Playwright baru di `e2e/`** — `jumlah-pesanan.spec.ts`, `pengumuman-telegram.spec.ts`, `perlengkapan-toko.ts`.
- **Playwright yang disesuaikan di `e2e/`** — `ajakan-buat-akun.spec.ts`, `batas-pesanan-menunggu.spec.ts`, `bayar-saldo.spec.ts`, `bilah-atas-ciut.spec.ts`, `cari-kategori-beranda.spec.ts`, `checkout.spec.ts`, `daftar-item-stok.spec.ts`, `daftar-kode-verifikasi.spec.ts`, `daftar-member-admin.spec.ts`, `email-pesanan-selesai.spec.ts`, `ganti-password-member.spec.ts`, `halaman-awal.spec.ts`, `halaman-bayar.spec.ts`, `halaman-pesanan.spec.ts`, `halaman-produk.spec.ts`, `hapus-katalog.spec.ts`, `ikon-dan-manifest.spec.ts`, `kabar-pembayaran.spec.ts`, `kartu-produk-beranda.spec.ts`, `kedaluwarsa-pesanan.spec.ts`, `kerangka-toko.spec.ts`, `kode-voucher-checkout.spec.ts`, `layar-pembuka-iphone.spec.ts`, `login-member.spec.ts`, `lupa-password.spec.ts`, `masukkan-kode-verifikasi.spec.ts`, `navigasi-bawah-bersembunyi.spec.ts`, `nonaktifkan-member.spec.ts`, `pakai-voucher.spec.ts`, `pemakaian-hapus-voucher.spec.ts`, `pemandangan-senja.spec.ts`, `pembatalan-pesanan.spec.ts`, `penanda-tab-bergeser.spec.ts`, `pengaturan-toko.spec.ts`, `pilihan-mode.spec.ts`, `pilihan-saldo-tamu.spec.ts`, `produk-gratis.spec.ts`, `produk-gratis-form-tampilan.spec.ts`, `ringkasan.spec.ts`, `riwayat-member-admin.spec.ts`, `riwayat-pesanan-member.spec.ts`, `saldo-member.spec.ts`, `tebal-pil-admin.spec.ts`, `token-desain.spec.ts`, `tombol-masuk-daftar.spec.ts`, `top-up.spec.ts`, `ubah-format-item-stok.spec.ts`.
- **Verifikasi dan dokumentasi** — `scripts/verify.mjs`, `docs/UPDATE-LOG.md`.

### Aturan bisnis dan catatan teknis

- Jumlah minimal 1. Produk berbayar dibatasi oleh Stok Varian. Produk gratis dibatasi oleh nilai terkecil antara Stok Varian dan Sisa jatah harian. Server memeriksa ulang keduanya sebelum menyimpan Pesanan.
- Siklus jatah dimulai tepat pukul 07:00 WIB (Asia/Jakarta) dan berakhir sebelum pukul 07:00 WIB hari berikutnya. Yang dijumlahkan adalah Item stok dari Pesanan gratis, bukan jumlah Pesanan. Reset berasal dari perhitungan periode dan tidak memerlukan pekerjaan terjadwal.
- Penahanan atau pengiriman seluruh jumlah berada dalam satu transaksi dengan pencatatan Pesanan dan status terkait. Pembayaran dengan Saldo juga memotong Saldo di transaksi itu. Pembayaran QRIS yang terlambat tidak mengirim sebagian Item stok. Pembatalan dan kedaluwarsa melepas seluruh Penahanan.
- Harga jual dan Harga modal dihitung untuk seluruh jumlah. Voucher tetap dipakai sekali per Pesanan. Batas nominal yang dikirim ke Qrispy tetap Rp 499.000 sebelum Kode unik. Jika terlampaui, Pembeli dapat mengurangi jumlah atau memakai Saldo.
- Jalankan `pnpm exec drizzle-kit migrate` sebelum menyalakan versi baru. Migrasi `0032_jumlah_pesanan` mempertahankan jumlah 1 dan tautan Item stok pada Pesanan lama serta memungkinkan beberapa Item stok dalam satu Pesanan.
- Tidak ada penambahan dependensi. Fixture `tests/golden/` dan dokumen terlindungi tidak diubah. Penerapan ke server produksi belum dijalankan.

### Hasil verifikasi

- `pnpm verify` lulus pada Node.js 22, termasuk pemeriksaan tipe, ESLint, Prettier, Knip, batas impor, dan 1.936 tes Vitest.
- Playwright lulus 365 tes di Chromium. PostgreSQL, Qrispy, dan email yang digunakan merupakan lingkungan uji.
- `pnpm exec drizzle-kit check` lulus. Uji migrasi 0031 ke 0032 dengan data lama memastikan jumlah 1, nominal, dan tautan Item stok tetap utuh.
- Pengumuman diperiksa di layar lebar mode terang dan ponsel mode gelap. Checkout diperiksa pada lebar 360 piksel tanpa gulir mendatar.

### Daftar cek UAT

- [ ] Pilih Varian berbayar dengan beberapa Item stok. Naikkan jumlah di Halaman Produk, ubah lagi di Checkout, lalu periksa rincian Harga jual, Voucher bila dipakai, dan Total bayar atau Perkiraan bayar.
- [ ] Di lingkungan uji, selesaikan pembayaran QRIS atau Saldo. Buka kembali Pesanan dari Riwayat Pesanan dan cocokkan jumlah Item stok, Salin semua, serta email tiruan.
- [ ] Atur Batas per Member Produk gratis ke 15 dengan Stok Varian yang cukup. Ambil 5, buka Varian lain dari Produk itu, lalu pastikan Sisa jatah 10 dari 15. Habiskan jatahnya dan pastikan Ambil gratis nonaktif serta pesan reset tampil. Buka lagi setelah 07:00 WIB dan periksa bahwa jatah dapat dipakai kembali.
- [ ] Buka toko di sesi baru. Coba tutup pengumuman dengan Escape atau klik di luar, berpindah halaman, dan muat ulang. Pengumuman tidak boleh muncul lagi di sesi itu dan tidak boleh tampil di dasbor admin.
