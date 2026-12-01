// Kedaluwarsa Pesanan (PRD §5.3, §5.7, §5.8, ADR-0004). Kapan waktu kedaluwarsa tercapai ditentukan
// kedaluwarsaPesanan di src/domain/kedaluwarsa-pesanan.ts; Pesanan yang boleh menjadi Kedaluwarsa
// ditentukan perpindahanStatusPesanan di src/domain/status-pesanan.ts. Pekerjaannya dijadwalkan dan
// dijalankan pg-boss lewat pekerjaan-latar.ts.
import { eq } from "drizzle-orm";

import { kedaluwarsaPesanan } from "@/domain/kedaluwarsa-pesanan";
import { perpindahanStatusPesanan } from "@/domain/status-pesanan";

import { jadikanPesananQrisBerakhir } from "./akhir-pembayaran-qris";
import { db } from "./db";
import { pesanan } from "./db/schema";
import { prosesKabarPembayaran } from "./kabar-pembayaran";
import {
  pembayaranQrisAktif,
  type PembayaranQris,
  type StatusQris,
} from "./pembayaran-qris";

type HasilKedaluwarsaPesanan =
  | { hasil: "tidak-ditemukan" }
  | { hasil: "tidak-berubah" }
  | { hasil: "belum-kedaluwarsa"; kedaluwarsaPada: Date }
  | { hasil: "diproses-sebagai-dibayar" }
  | { hasil: "dibatalkan" }
  | { hasil: "kedaluwarsa" };

/**
 * Menanyakan status QRIS ke Saya Bayar satu kali. Status yang gagal ditanyakan, misalnya karena penyedia menjawab
 * 429 atau tidak menjawab, menjadi null, dan kegagalannya dicatat di log.
 */
async function tanyaStatusQris(
  pembayaranQris: PembayaranQris,
  qrisId: string,
): Promise<StatusQris | null> {
  try {
    return await pembayaranQris.cekStatusQris(qrisId);
  } catch {
    console.error(
      "Status pembayaran gagal diperiksa saat batas waktu Pesanan tercapai, jadi Pesanan dijadikan Kedaluwarsa. Kabar pembayaran berikutnya tetap diproses sebagai kabar terlambat.",
    );
    return null;
  }
}

/**
 * Pekerjaan latar kedaluwarsa satu Pesanan (PRD §5.8, ADR-0004), yang dijadwalkan pada waktu kedaluwarsa
 * Pesanan itu.
 *
 * - Pesanan yang sudah tidak Menunggu Pembayaran tidak berubah, dan penyedia tidak ditanya.
 * - Selama waktu kedaluwarsanya belum tercapai menurut kedaluwarsaPesanan, Pesanan juga tidak berubah.
 *   Hasilnya membawa waktu kedaluwarsa itu, supaya pekerjaannya bisa dijadwalkan ulang.
 * - Begitu waktunya tercapai, status QRIS-nya ditanyakan ke Saya Bayar sekali. Status `paid` diteruskan ke
 *   prosesKabarPembayaran dengan `amount` sebagai nominal diterima, jadi Pesanan diproses sebagai sudah
 *   dibayar.
 * - Selain itu, termasuk bila statusnya gagal ditanyakan, Pesanan menjadi Kedaluwarsa, Item stok yang
 *   ditahannya kembali Tersedia (PRD §5.3), dan Riwayat status Pesanan mencatat Sistem sebagai pelakunya.
 *
 * Adaptor pembayaran dan waktu "sekarang" bisa diganti untuk test.
 */
export async function prosesKedaluwarsaPesanan(
  pesananId: string,
  {
    pembayaranQris,
    sekarang = new Date(),
  }: { pembayaranQris?: PembayaranQris; sekarang?: Date } = {},
): Promise<HasilKedaluwarsaPesanan> {
  const [dipesan] = await db
    .select({
      status: pesanan.status,
      qrisId: pesanan.qrisId,
      kedaluwarsaPada: pesanan.kedaluwarsaPada,
    })
    .from(pesanan)
    .where(eq(pesanan.id, pesananId));
  if (!dipesan) return { hasil: "tidak-ditemukan" };
  if (
    !perpindahanStatusPesanan({ dari: dipesan.status, ke: "Kedaluwarsa" }).boleh
  ) {
    return { hasil: "tidak-berubah" };
  }
  // Hanya Pesanan QRIS yang bisa Kedaluwarsa; Pesanan yang dibayar dengan saldo langsung Selesai (PRD §15.7).
  const { qrisId, kedaluwarsaPada } = dipesan;
  if (qrisId === null || kedaluwarsaPada === null) {
    return { hasil: "tidak-berubah" };
  }
  if (!kedaluwarsaPesanan({ kedaluwarsaPada, sekarang }).kedaluwarsa) {
    return { hasil: "belum-kedaluwarsa", kedaluwarsaPada };
  }

  const status = await tanyaStatusQris(
    pembayaranQris ?? pembayaranQrisAktif(),
    qrisId,
  );
  if (status?.paymentStatus === "paid") {
    await prosesKabarPembayaran(
      {
        qrisId,
        nominalDiterima: status.amount,
        waktuBayar: status.paidAt,
      },
      { sekarang },
    );
    return { hasil: "diproses-sebagai-dibayar" };
  }

  const dibatalkan = status?.paymentStatus === "cancelled";
  const akhir = await jadikanPesananQrisBerakhir(
    pesananId,
    dibatalkan ? "Dibatalkan" : "Kedaluwarsa",
    sekarang,
    "Sistem",
  );
  return akhir.diubah
    ? { hasil: dibatalkan ? "dibatalkan" : "kedaluwarsa" }
    : { hasil: "tidak-berubah" };
}
