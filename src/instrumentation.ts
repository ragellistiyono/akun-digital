// Dipanggil Next.js sekali setiap kali server dimulai (`next start` maupun `next dev`), sebelum server
// melayani permintaan. Pekerjaan latar pg-boss (ADR-0001) berjalan di proses server yang sama dengan
// aplikasi, karena toko berjalan sebagai satu proses di satu VPS (PRD §12) dan Saya Bayar tiruan menyimpan
// pembayarannya di memori proses itu. Bila PostgreSQL tidak terjangkau, server gagal dimulai dengan galat
// dari pg-boss. Konfigurasi Saya Bayar diperiksa lebih dulu agar mode sungguhan tidak berjalan
// tanpa alamat API dan rahasia yang diperlukan.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { periksaKonfigurasiSayaBayar } =
    await import("@/server/pembayaran-qris");
  periksaKonfigurasiSayaBayar();
  const { jalankanPekerjaanLatar } = await import("@/server/pekerjaan-latar");
  await jalankanPekerjaanLatar();
}
