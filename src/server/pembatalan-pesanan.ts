import { eq } from "drizzle-orm";

import type { StatusPesanan } from "@/domain/status-pesanan";

import { jadikanPesananQrisBerakhir } from "./akhir-pembayaran-qris";
import { db } from "./db";
import { pesanan } from "./db/schema";

type HasilBatalkanPesanan =
  | { hasil: "tidak-ditemukan" }
  | { hasil: "tidak-bisa-dibatalkan"; status: StatusPesanan }
  | { hasil: "dibatalkan" };

/**
 * Pembeli membatalkan Pesanan QRIS di Tautan Pesanan itu. Status diperiksa ulang dalam transaksi,
 * supaya pembayaran yang sudah diproses tidak dapat dibatalkan. Kabar yang datang sesudah
 * pembatalan memakai alur pembayaran terlambat (PRD §5.9).
 */
export async function batalkanPesanan(
  tautan: string,
  { sekarang = new Date() }: { sekarang?: Date } = {},
): Promise<HasilBatalkanPesanan> {
  const [dipesan] = await db
    .select({ id: pesanan.id })
    .from(pesanan)
    .where(eq(pesanan.tautan, tautan));
  if (!dipesan) return { hasil: "tidak-ditemukan" };

  const hasil = await jadikanPesananQrisBerakhir(
    dipesan.id,
    "Dibatalkan",
    sekarang,
    "Pembeli",
  );
  if (hasil.diubah) return { hasil: "dibatalkan" };
  return hasil.status
    ? { hasil: "tidak-bisa-dibatalkan", status: hasil.status }
    : { hasil: "tidak-ditemukan" };
}
