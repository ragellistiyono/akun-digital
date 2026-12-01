import { and, eq } from "drizzle-orm";

import {
  perpindahanStatusPesanan,
  type StatusPesanan,
} from "@/domain/status-pesanan";
import {
  perpindahanStatusTopUp,
  type StatusTopUp,
} from "@/domain/status-top-up";

import { db } from "./db";
import {
  itemStok,
  pesanan,
  riwayatStatusPesanan,
  riwayatStatusTopUp,
  topUp,
} from "./db/schema";

type StatusAkhirQris = "Dibatalkan" | "Kedaluwarsa";
type HasilAkhirQris<Status> =
  { diubah: true } | { diubah: false; status: Status | null };

/** Menutup Pesanan QRIS dan melepas seluruh Penahanan Item stok tanpa menghubungi penyedia pembayaran. */
export async function jadikanPesananQrisBerakhir(
  pesananId: string,
  status: StatusAkhirQris,
  sekarang: Date,
  pelaku: string,
): Promise<HasilAkhirQris<StatusPesanan>> {
  return db.transaction(async (tx) => {
    const [terkunci] = await tx
      .select({ status: pesanan.status, qrisId: pesanan.qrisId })
      .from(pesanan)
      .where(eq(pesanan.id, pesananId))
      .for("update");
    if (
      !terkunci?.qrisId ||
      !perpindahanStatusPesanan({ dari: terkunci.status, ke: status }).boleh
    ) {
      return { diubah: false, status: terkunci?.status ?? null };
    }

    await tx
      .update(itemStok)
      .set({ status: "Tersedia", pesananId: null })
      .where(
        and(eq(itemStok.pesananId, pesananId), eq(itemStok.status, "Ditahan")),
      );
    await tx.update(pesanan).set({ status }).where(eq(pesanan.id, pesananId));
    await tx.insert(riwayatStatusPesanan).values({
      pesananId,
      waktu: sekarang,
      status,
      pelaku,
    });
    return { diubah: true };
  });
}

/** Menutup Top up hanya selagi statusnya masih boleh berpindah, tanpa mengubah Saldo. */
export async function jadikanTopUpQrisBerakhir(
  topUpId: string,
  status: StatusAkhirQris,
  sekarang: Date,
  pelaku: string,
): Promise<HasilAkhirQris<StatusTopUp>> {
  return db.transaction(async (tx) => {
    const [terkunci] = await tx
      .select({ status: topUp.status })
      .from(topUp)
      .where(eq(topUp.id, topUpId))
      .for("update");
    if (
      !terkunci ||
      !perpindahanStatusTopUp({ dari: terkunci.status, ke: status }).boleh
    ) {
      return { diubah: false, status: terkunci?.status ?? null };
    }

    await tx.update(topUp).set({ status }).where(eq(topUp.id, topUpId));
    await tx.insert(riwayatStatusTopUp).values({
      topUpId,
      waktu: sekarang,
      status,
      pelaku,
    });
    return { diubah: true };
  });
}
