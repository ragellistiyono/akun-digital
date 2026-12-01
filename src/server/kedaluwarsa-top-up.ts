// Kedaluwarsa Top up (PRD §15.3, mengikuti §5.8 dan ADR-0004). Kapan waktu kedaluwarsa tercapai ditentukan
// kedaluwarsaPesanan di src/domain/kedaluwarsa-pesanan.ts, karena aturannya sama dengan Pesanan; Top up yang boleh
// menjadi Kedaluwarsa ditentukan perpindahanStatusTopUp di src/domain/status-top-up.ts. Pekerjaannya dijadwalkan dan
// dijalankan pg-boss lewat pekerjaan-latar.ts.
import { eq } from "drizzle-orm";

import { kedaluwarsaPesanan } from "@/domain/kedaluwarsa-pesanan";
import { perpindahanStatusTopUp } from "@/domain/status-top-up";

import { jadikanTopUpQrisBerakhir } from "./akhir-pembayaran-qris";
import { db } from "./db";
import { topUp } from "./db/schema";
import { teruskanStatusDibayarTopUp } from "./kabar-pembayaran-top-up";
import {
  pembayaranQrisAktif,
  type PembayaranQris,
  type StatusQris,
} from "./pembayaran-qris";

type HasilKedaluwarsaTopUp =
  | { hasil: "tidak-ditemukan" }
  | { hasil: "tidak-berubah" }
  | { hasil: "belum-kedaluwarsa"; kedaluwarsaPada: Date }
  | { hasil: "diproses-sebagai-dibayar" }
  | { hasil: "dibatalkan" }
  | { hasil: "kedaluwarsa" };

/**
 * Menanyakan status QRIS ke Saya Bayar satu kali. Status yang gagal ditanyakan menjadi null, dan kegagalannya dicatat di
 * log.
 */
async function tanyaStatusQris(
  pembayaranQris: PembayaranQris,
  qrisId: string,
): Promise<StatusQris | null> {
  try {
    return await pembayaranQris.cekStatusQris(qrisId);
  } catch {
    console.error(
      "Status pembayaran gagal diperiksa saat batas waktu Top up tercapai, jadi Top up dijadikan Kedaluwarsa. Kabar pembayaran berikutnya tetap diproses sebagai kabar terlambat.",
    );
    return null;
  }
}

/**
 * Pekerjaan latar kedaluwarsa satu Top up (PRD §15.3, §5.8), yang dijadwalkan pada waktu kedaluwarsa Top up itu.
 *
 * - Top up yang sudah tidak Menunggu Pembayaran tidak berubah, dan penyedia tidak ditanya.
 * - Selama waktu kedaluwarsanya belum tercapai, Top up juga tidak berubah. Hasilnya membawa waktu itu, supaya
 *   pekerjaannya bisa dijadwalkan ulang.
 * - Begitu waktunya tercapai, status QRIS-nya ditanyakan ke Saya Bayar sekali. Status `paid` diteruskan ke
 *   prosesKabarPembayaranTopUp dengan `amount` sebagai nominal diterima, jadi Top up diproses sebagai sudah dibayar
 *   (PRD §15.5).
 * - Selain itu, termasuk bila statusnya gagal ditanyakan, Top up menjadi Kedaluwarsa tepat waktu, dan Riwayat status
 *   Top up mencatat Sistem sebagai pelakunya.
 *
 * Adaptor pembayaran dan waktu "sekarang" bisa diganti untuk test.
 */
export async function prosesKedaluwarsaTopUp(
  topUpId: string,
  {
    pembayaranQris,
    sekarang = new Date(),
  }: { pembayaranQris?: PembayaranQris; sekarang?: Date } = {},
): Promise<HasilKedaluwarsaTopUp> {
  const [dibaca] = await db
    .select({
      status: topUp.status,
      qrisId: topUp.qrisId,
      kedaluwarsaPada: topUp.kedaluwarsaPada,
    })
    .from(topUp)
    .where(eq(topUp.id, topUpId));
  if (!dibaca) return { hasil: "tidak-ditemukan" };
  if (
    !perpindahanStatusTopUp({ dari: dibaca.status, ke: "Kedaluwarsa" }).boleh
  ) {
    return { hasil: "tidak-berubah" };
  }
  const { kedaluwarsaPada } = dibaca;
  if (!kedaluwarsaPesanan({ kedaluwarsaPada, sekarang }).kedaluwarsa) {
    return { hasil: "belum-kedaluwarsa", kedaluwarsaPada };
  }

  const status = await tanyaStatusQris(
    pembayaranQris ?? pembayaranQrisAktif(),
    dibaca.qrisId,
  );
  if (await teruskanStatusDibayarTopUp(dibaca.qrisId, status, { sekarang })) {
    return { hasil: "diproses-sebagai-dibayar" };
  }

  const dibatalkan = status?.paymentStatus === "cancelled";
  const akhir = await jadikanTopUpQrisBerakhir(
    topUpId,
    dibatalkan ? "Dibatalkan" : "Kedaluwarsa",
    sekarang,
    "Sistem",
  );
  return akhir.diubah
    ? { hasil: dibatalkan ? "dibatalkan" : "kedaluwarsa" }
    : { hasil: "tidak-berubah" };
}
