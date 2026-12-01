// Kabar pembayaran dari Saya Bayar (PRD §5.7, §5.9, ADR-0004). Semua jalur kabar pembayaran memanggil satu
// pemroses yang sama. Status baru Pesanan dan perubahan Item stok-nya ditentukan hasilKabarPembayaran di
// src/domain/kabar-pembayaran.ts; perpindahan status yang boleh ada di src/domain/status-pesanan.ts.
import { and, eq } from "drizzle-orm";

import { biayaTransaksi } from "@/domain/biaya-transaksi";
import { hasilKabarPembayaran } from "@/domain/kabar-pembayaran";
import { perpindahanStatusPesanan } from "@/domain/status-pesanan";

import { jadikanPesananQrisBerakhir } from "./akhir-pembayaran-qris";
import { db } from "./db";
import {
  itemStok,
  pesanan,
  produk,
  riwayatStatusPesanan,
  varian,
} from "./db/schema";
import {
  bacaStokVarian,
  kunciItemStokTersedia,
  tetapkanItemStok,
} from "./item-stok";
import { jadwalkanEmailPesananSelesai } from "./pekerjaan-latar";
import { bacaPengaturanBiayaTransaksi } from "./pengaturan-toko";
import {
  pembayaranQrisAktif,
  type PembayaranQris,
  type StatusQris,
} from "./pembayaran-qris";

/** Pelaku perubahan status karena kabar pembayaran di Riwayat status Pesanan dan Top up (PRD §5.7, §15.4). */
export const PELAKU_KABAR_PEMBAYARAN = "Saya Bayar";

/** Jeda terpendek antara dua cek status ke Saya Bayar untuk Pesanan atau Top up yang sama (ADR-0004). */
const JEDA_CEK_STATUS_MS = 15_000;

/** Kabar bahwa QRIS sebuah Pesanan atau Top up sudah dibayar. */
export type KabarPembayaran = {
  qrisId: string;
  /**
   * Total nominal yang diterima, termasuk Kode unik, dibandingkan dengan Total bayar (PRD §5.9).
   * Sumbernya hasil cek status `paid` Saya Bayar, termasuk bila pemeriksaan dipicu oleh webhook.
   */
  nominalDiterima: number;
  waktuBayar: Date;
};

export type HasilProsesKabar =
  | { hasil: "qris-tidak-dikenal" }
  | { hasil: "tidak-berubah" }
  | { hasil: "diproses" };

/**
 * Memproses satu kabar pembayaran dalam satu transaksi database (PRD §5.7, §5.9, ADR-0004).
 *
 * - Pesanan dikenali dari qris_id, lalu barisnya dikunci, sehingga kabar yang sama yang datang
 *   bersamaan diproses satu per satu.
 * - Status baru dan perubahan Item stok ditentukan hasilKabarPembayaran. Kabar berulang untuk Pesanan
 *   yang sudah diproses tidak mengubah apa pun, jadi satu Pesanan hanya mendapat Item stok sesuai jumlahnya.
 * - Item stok yang dikirim menjadi Terkirim, mencatat Pesanan penerimanya, dan mencatat nama kolom
 *   Format Item stok yang berlaku saat itu (PRD §4.1).
 * - Item stok yang dilepas kembali Tersedia tanpa Pesanan, supaya bisa ditahan Pesanan lain.
 * - Pesanan mencatat waktu bayar dan Biaya transaksi-nya (PRD §14.3), yang dihitung biayaTransaksi dari Total
 *   bayar dan Pengaturan toko saat itu, termasuk bila Pesanan menjadi Bermasalah. Kabar berulang tidak
 *   menghitungnya ulang, jadi pengaturan yang diubah sesudahnya tidak mengubah Pesanan ini.
 * - Riwayat status Pesanan mendapat satu baris baru.
 * - Pesanan yang menjadi Selesai mendapat satu pekerjaan email "Pesanan selesai" (PRD §6.3), yang ikut
 *   tersimpan bersama transaksi ini dan dikirim pekerja latar sesudahnya, di luar transaksi ini.
 *
 * Waktu "sekarang" untuk Riwayat status bisa diganti untuk test.
 */
export async function prosesKabarPembayaran(
  { qrisId, nominalDiterima, waktuBayar }: KabarPembayaran,
  { sekarang = new Date() }: { sekarang?: Date } = {},
): Promise<HasilProsesKabar> {
  return db.transaction(async (tx) => {
    const [dibayar] = await tx
      .select({
        id: pesanan.id,
        status: pesanan.status,
        totalBayar: pesanan.totalBayar,
        jumlah: pesanan.jumlah,
        varianId: pesanan.varianId,
        formatItemStok: produk.formatItemStok,
      })
      .from(pesanan)
      .innerJoin(varian, eq(pesanan.varianId, varian.id))
      .innerJoin(produk, eq(varian.produkId, produk.id))
      .where(eq(pesanan.qrisId, qrisId))
      .for("update", { of: pesanan });
    if (!dibayar) {
      console.error(
        `Kabar pembayaran untuk QRIS ${qrisId} diabaikan, karena tidak ada Pesanan dengan QRIS itu.`,
      );
      return { hasil: "qris-tidak-dikenal" };
    }

    const ditahan = await tx
      .select({ id: itemStok.id })
      .from(itemStok)
      .where(
        and(eq(itemStok.pesananId, dibayar.id), eq(itemStok.status, "Ditahan")),
      );
    const bahan = {
      statusPesanan: dibayar.status,
      totalBayar: dibayar.totalBayar,
      nominalDiterima,
      jumlahDitahan: ditahan.length,
      jumlah: dibayar.jumlah,
    };
    let hasil = hasilKabarPembayaran({
      ...bahan,
      stokVarian: (await bacaStokVarian(dibayar.varianId, tx)).stokVarian,
    });

    let dikirim: string[] = [];
    if (hasil.itemStok === "ditahan") dikirim = ditahan.map(({ id }) => id);
    if (hasil.itemStok === "baru") {
      dikirim = await kunciItemStokTersedia(
        tx,
        dibayar.varianId,
        dibayar.jumlah,
      );
      hasil = hasilKabarPembayaran({ ...bahan, stokVarian: dikirim.length });
    }

    if (hasil.statusBaru === dibayar.status) return { hasil: "tidak-berubah" };
    if (
      !perpindahanStatusPesanan({ dari: dibayar.status, ke: hasil.statusBaru })
        .boleh
    ) {
      throw new Error(
        `Kabar pembayaran untuk QRIS ${qrisId} akan memindahkan Pesanan dari ${dibayar.status} ke ${hasil.statusBaru}, padahal perpindahan itu tidak boleh (PRD §5.7). Pesanan tidak diubah. Periksa hasilKabarPembayaran di src/domain/kabar-pembayaran.ts terhadap tests/golden/hasil-kabar-pembayaran.json dan tests/golden/transisi-status-pesanan.json; setelah diperbaiki, kabar berikutnya untuk QRIS ini diproses lagi.`,
      );
    }

    if (hasil.itemStok === "baru" || hasil.itemStok === "ditahan") {
      await tetapkanItemStok(tx, dikirim, {
        status: "Terkirim",
        pesananId: dibayar.id,
        formatSaatTerkirim: dibayar.formatItemStok,
      });
    }
    if (hasil.itemStok === "lepas") {
      await tx
        .update(itemStok)
        .set({ status: "Tersedia", pesananId: null })
        .where(
          and(
            eq(itemStok.pesananId, dibayar.id),
            eq(itemStok.status, "Ditahan"),
          ),
        );
    }
    const biaya = biayaTransaksi({
      totalBayar: dibayar.totalBayar,
      ...(await bacaPengaturanBiayaTransaksi(tx)),
    });
    await tx
      .update(pesanan)
      .set({
        status: hasil.statusBaru,
        waktuBayar,
        biayaTransaksi: biaya.biayaTransaksi,
      })
      .where(eq(pesanan.id, dibayar.id));
    await tx.insert(riwayatStatusPesanan).values({
      pesananId: dibayar.id,
      waktu: sekarang,
      status: hasil.statusBaru,
      pelaku: PELAKU_KABAR_PEMBAYARAN,
    });
    if (hasil.statusBaru === "Selesai") {
      await jadwalkanEmailPesananSelesai(dibayar.id, tx);
    }
    return { hasil: "diproses" };
  });
}

// Waktu cek status QRIS terakhir, menurut id Pesanan atau id Top up. Disimpan di globalThis, karena Next.js bisa
// memuat modul ini lebih dari sekali dalam satu proses server, padahal semua yang memicu cek status harus
// melihat batas yang sama. Toko berjalan sebagai satu proses di satu VPS (PRD §12).
const wadah = globalThis as typeof globalThis & {
  __cekStatusQrisTerakhir?: Map<string, number>;
};
const cekTerakhir = (wadah.__cekStatusQrisTerakhir ??= new Map());

/**
 * Apakah Pesanan atau Top up itu sudah boleh diperiksa lagi. Bila boleh, waktu itu langsung
 * dicatat sebagai cek terakhir, sebelum Saya Bayar ditanya, sehingga permintaan yang datang bersamaan
 * menunggu giliran berikutnya. Catatan yang sudah lewat 15 detik dibuang.
 *
 * Dengan `tanpaMenunggu`, cek selalu boleh walaupun giliran 15 detiknya belum tiba, tetapi waktunya tetap dicatat
 * sebagai cek terakhir. Ini dipakai cek status yang dipicu webhook (ADR-0004 ▶ Keputusan 2026-11-22).
 */
export function ambilGiliranCek(
  id: string,
  sekarang: Date,
  { tanpaMenunggu = false }: { tanpaMenunggu?: boolean } = {},
) {
  const kini = sekarang.getTime();
  for (const [id, waktu] of cekTerakhir) {
    if (kini - waktu >= JEDA_CEK_STATUS_MS) cekTerakhir.delete(id);
  }
  if (cekTerakhir.has(id) && !tanpaMenunggu) return false;
  cekTerakhir.set(id, kini);
  return true;
}

/**
 * Halaman bayar memeriksa status di Saya Bayar paling sering sekali per 15 detik per Pesanan.
 * Pembayaran, pembatalan, dan kedaluwarsa memakai transisi yang sama dengan webhook.
 */
export async function cekStatusPembayaran(
  tautan: string,
  {
    pembayaranQris,
    sekarang = new Date(),
  }: { pembayaranQris?: PembayaranQris; sekarang?: Date } = {},
) {
  const [menunggu] = await db
    .select({ id: pesanan.id, qrisId: pesanan.qrisId })
    .from(pesanan)
    .where(
      and(
        eq(pesanan.tautan, tautan),
        eq(pesanan.status, "Menunggu Pembayaran"),
      ),
    );
  // Pesanan Menunggu Pembayaran selalu Pesanan QRIS; Pesanan yang dibayar dengan saldo tidak punya QRIS (PRD §15.7).
  const qrisId = menunggu?.qrisId;
  if (!menunggu || !qrisId || !ambilGiliranCek(menunggu.id, sekarang)) return;

  let status: StatusQris;
  try {
    status = await (pembayaranQris ?? pembayaranQrisAktif()).cekStatusQris(
      qrisId,
    );
  } catch (galat) {
    console.error(
      `Status QRIS ${qrisId} belum bisa dibaca. Status ditanyakan lagi paling cepat 15 detik kemudian.`,
      galat,
    );
    return;
  }
  if (
    status.paymentStatus === "expired" ||
    status.paymentStatus === "cancelled"
  ) {
    await jadikanPesananQrisBerakhir(
      menunggu.id,
      status.paymentStatus === "expired" ? "Kedaluwarsa" : "Dibatalkan",
      sekarang,
      PELAKU_KABAR_PEMBAYARAN,
    );
    return;
  }
  if (status.paymentStatus !== "paid") return;

  await prosesKabarPembayaran(
    {
      qrisId,
      nominalDiterima: status.amount,
      waktuBayar: status.paidAt,
    },
    { sekarang },
  );
}
