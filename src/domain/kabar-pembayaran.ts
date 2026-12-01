// Hasil kabar pembayaran dari Saya Bayar (PRD §5.7, §5.9).
import { periksaJumlahPesanan } from "./jumlah-pesanan";
import type { StatusPesanan } from "./status-pesanan";

/**
 * Perubahan Item stok karena kabar pembayaran:
 * - `ditahan`: Item stok yang ditahan Pesanan itu dikirim;
 * - `baru`: seluruh jumlah diambil dari Item stok Tersedia Varian yang sama;
 * - `lepas`: Item stok yang ditahan Pesanan itu dilepas tanpa dikirim;
 * - `null`: tidak ada perubahan Item stok.
 */
type PerubahanItemStok = "ditahan" | "baru" | "lepas" | null;

/** Status Pesanan yang belum dibayar, sehingga kabar pembayaran mengubahnya (PRD §5.7, §5.9 butir 1). */
const BELUM_DIBAYAR: readonly StatusPesanan[] = [
  "Menunggu Pembayaran",
  "Kedaluwarsa",
  "Dibatalkan",
];

/**
 * Status baru Pesanan dan perubahan Item stok-nya karena kabar pembayaran (PRD §5.7, §5.9).
 *
 * - Pesanan yang sudah dibayar (Selesai, Bermasalah, Dana Dikembalikan) tidak berubah, sehingga kabar
 *   berulang tidak mengirim Item stok lagi.
 * - Nominal diterima yang kurang dari Total bayar membuat Pesanan Bermasalah, dan Item stok yang
 *   ditahannya dilepas tanpa dikirim (§5.9 butir 2). Nominal yang sama atau lebih diproses biasa.
 * - Seluruh Item stok yang ditahan dikirim bila jumlahnya sesuai Pesanan. Penahanan yang tidak lengkap dilepas dan
 *   Pesanan menjadi Bermasalah.
 * - Pesanan yang tidak menahan Item stok, misalnya karena sudah Kedaluwarsa atau Dibatalkan, mendapat
 *   seluruh jumlah dari Stok Varian bila mencukupi; bila tidak, Pesanan menjadi Bermasalah
 *   (§5.9 butir 1).
 */
export function hasilKabarPembayaran({
  statusPesanan,
  totalBayar,
  nominalDiterima,
  jumlahDitahan,
  jumlah,
  stokVarian,
}: {
  statusPesanan: StatusPesanan;
  totalBayar: number;
  nominalDiterima: number;
  jumlahDitahan: number;
  jumlah: number;
  stokVarian: number;
}): { statusBaru: StatusPesanan; itemStok: PerubahanItemStok } {
  if (!BELUM_DIBAYAR.includes(statusPesanan)) {
    return { statusBaru: statusPesanan, itemStok: null };
  }
  if (nominalDiterima < totalBayar) {
    return {
      statusBaru: "Bermasalah",
      itemStok: jumlahDitahan > 0 ? "lepas" : null,
    };
  }
  if (jumlahDitahan > 0) {
    return jumlahDitahan === jumlah
      ? { statusBaru: "Selesai", itemStok: "ditahan" }
      : { statusBaru: "Bermasalah", itemStok: "lepas" };
  }
  if (periksaJumlahPesanan(jumlah, stokVarian).hasil === "boleh") {
    return { statusBaru: "Selesai", itemStok: "baru" };
  }
  return { statusBaru: "Bermasalah", itemStok: null };
}
