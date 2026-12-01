import { eq } from "drizzle-orm";

import {
  jadikanPesananQrisBerakhir,
  jadikanTopUpQrisBerakhir,
} from "./akhir-pembayaran-qris";
import { db } from "./db";
import { pesanan, topUp } from "./db/schema";
import { ambilGiliranCek, prosesKabarPembayaran } from "./kabar-pembayaran";
import { teruskanStatusDibayarTopUp } from "./kabar-pembayaran-top-up";
import type { bacaKabarSayaBayar } from "./kabar-sayabayar";
import { pembayaranQrisAktif } from "./pembayaran-qris";
import { rujukanQrisSayaBayar } from "./rujukan-sayabayar";

type KabarSah = Extract<
  ReturnType<typeof bacaKabarSayaBayar>,
  { hasil: "sah" }
>;

/** Hanya mencocokkan ID tagihan Saya Bayar, bukan Nomor tagihan atau rujukan penyedia lama. */
async function cariPembayaran(qrisId: string) {
  const [[untukPesanan], [untukTopUp]] = await Promise.all([
    db
      .select({ id: pesanan.id, waktuBayar: pesanan.waktuBayar })
      .from(pesanan)
      .where(eq(pesanan.qrisId, qrisId)),
    db
      .select({ id: topUp.id, waktuBayar: topUp.waktuBayar })
      .from(topUp)
      .where(eq(topUp.qrisId, qrisId)),
  ]);
  if (untukPesanan && untukTopUp) {
    console.error(
      "Webhook Saya Bayar diabaikan karena satu rujukan tagihan dipakai oleh Pesanan dan Top up. Periksa rujukan pembayaran di server.",
    );
    return null;
  }
  if (untukPesanan) return { jenis: "Pesanan", ...untukPesanan } as const;
  if (untukTopUp) return { jenis: "Top up", ...untukTopUp } as const;
  return null;
}

/** Kabar `paid` hanya memicu cek status. Nominal diterima dan waktu bayar berasal dari cek itu. */
export async function teruskanKabarWebhookSayaBayar({
  jenis,
  idTagihan,
}: KabarSah): Promise<"diterima" | "coba-lagi"> {
  const qrisId = rujukanQrisSayaBayar(idTagihan);
  try {
    const pembayaran = await cariPembayaran(qrisId);
    if (!pembayaran) return "diterima";
    const sekarang = new Date();
    if (jenis !== "invoice.paid") {
      const status = jenis === "invoice.expired" ? "Kedaluwarsa" : "Dibatalkan";
      const akhiri =
        pembayaran.jenis === "Pesanan"
          ? jadikanPesananQrisBerakhir
          : jadikanTopUpQrisBerakhir;
      await akhiri(pembayaran.id, status, sekarang, "Sistem");
      return "diterima";
    }

    // Kabar berulang setelah pembayaran tercatat tidak perlu menambah permintaan ke penyedia.
    if (pembayaran.waktuBayar !== null) return "diterima";
    ambilGiliranCek(pembayaran.id, sekarang, { tanpaMenunggu: true });
    const status = await pembayaranQrisAktif().cekStatusQris(qrisId);
    if (status.paymentStatus !== "paid") {
      console.warn(
        "Status tagihan yang dikabarkan sudah dibayar belum terkonfirmasi oleh Saya Bayar. Tunggu kabar berikutnya untuk mencoba lagi.",
      );
      return "coba-lagi";
    }

    if (pembayaran.jenis === "Pesanan") {
      await prosesKabarPembayaran(
        { qrisId, nominalDiterima: status.amount, waktuBayar: status.paidAt },
        { sekarang },
      );
    } else {
      await teruskanStatusDibayarTopUp(qrisId, status, { sekarang });
    }
    return "diterima";
  } catch {
    // Galat dari penyedia atau database bisa memuat data pembayaran. Jangan tulis isinya ke log.
    console.error(
      "Webhook Saya Bayar belum bisa diproses karena pemeriksaan atau penyimpanan pembayaran gagal. Periksa layanan pembayaran dan database sebelum mencoba lagi.",
    );
    return "coba-lagi";
  }
}
