import { randomBytes, randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { STATUS_PESANAN, type StatusPesanan } from "@/domain/status-pesanan";
import { db, koneksi } from "@/server/db";
import {
  itemStok,
  pesanan,
  riwayatStatusPesanan,
  varian,
} from "@/server/db/schema";
import { bacaStokVarian } from "@/server/item-stok";
import {
  cekStatusPembayaran,
  prosesKabarPembayaran,
} from "@/server/kabar-pembayaran";
import { buatPesanan } from "@/server/pesanan";
import { bayarQrisTiruan, sayaBayarTiruan } from "@/server/sayabayar-tiruan";
import { sisipkanProduk } from "@/server/uji-katalog";
import { kolomQris, sisipkanPesanan } from "@/server/uji-pesanan";

import golden from "../../../../../../tests/golden/transisi-status-pesanan.json";

import { aksiBatalkanPesanan } from "./aksi";

// Test integrasi Server Action pembatalan dengan database app_test dan Saya Bayar tiruan dari .env.ci
// (SAYABAYAR_MODE=tiruan). Pesanan Menunggu Pembayaran dibuat lewat checkout, sehingga QRIS-nya diterbitkan
// Saya Bayar tiruan dan satu Item stok-nya ditahan. Data Produknya bertanda [CONTOH].
afterAll(async () => {
  await koneksi.end();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Varian Netflix Premium 1 Bulan Rp 50.000 [CONTOH] dengan sejumlah Item stok Tersedia. */
async function netflixSatuBulan(Tersedia: number) {
  const produkId = await sisipkanProduk({
    nama: `Netflix Premium ${randomUUID().slice(0, 8)}`,
    varian: [{ nama: "1 Bulan", hargaJual: 50000, Tersedia }],
  });
  const [{ id }] = await db
    .select({ id: varian.id })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  return id;
}

/** Checkout Varian itu sampai Pesanan Menunggu Pembayaran dibuat. */
async function checkout(varianId: string) {
  const hasil = await buatPesanan({
    varianId,
    email: `budi-${randomUUID()}@example.test`,
  });
  if (hasil.hasil !== "dibuat")
    throw new Error(`Checkout gagal: ${hasil.hasil}`);
  const [dibuat] = await db
    .select({
      id: pesanan.id,
      qrisId: pesanan.qrisId,
      totalBayar: pesanan.totalBayar,
    })
    .from(pesanan)
    .where(eq(pesanan.tautan, hasil.tautan));
  return { ...dibuat, qrisId: kolomQris(dibuat.qrisId), tautan: hasil.tautan };
}

/** Status dari fixture golden, yang harus salah satu status Pesanan (PRD §5.7). */
function status(teks: string): StatusPesanan {
  const dikenal = STATUS_PESANAN.find((s) => s === teks);
  if (!dikenal) throw new Error(`Status "${teks}" tidak dikenal.`);
  return dikenal;
}

/** Status yang menurut golden tidak boleh berpindah ke Dibatalkan, yaitu semua selain Menunggu Pembayaran. */
const STATUS_TIDAK_BISA_DIBATALKAN = golden.kasus
  .filter(({ input, output }) => input.ke === "Dibatalkan" && !output.boleh)
  .map(({ input }) => status(input.dari));

function formulir(isian: Record<string, string>) {
  const data = new FormData();
  for (const [nama, nilai] of Object.entries(isian)) data.set(nama, nilai);
  return data;
}

/**
 * Menekan "Batalkan" untuk Tautan Pesanan itu. Hasilnya alamat tujuan bila Pembeli diarahkan, atau
 * keadaan yang dikembalikan Server Action.
 */
async function tekanBatalkan(tautan: string) {
  try {
    return { keadaan: await aksiBatalkanPesanan({}, formulir({ tautan })) };
  } catch (galat) {
    if (
      typeof galat === "object" &&
      galat !== null &&
      "digest" in galat &&
      typeof galat.digest === "string" &&
      galat.digest.startsWith("NEXT_REDIRECT")
    ) {
      return { alamat: galat.digest.split(";")[2] };
    }
    throw galat;
  }
}

async function statusPesanan(id: string) {
  const [baris] = await db
    .select({ status: pesanan.status })
    .from(pesanan)
    .where(eq(pesanan.id, id));
  return baris.status;
}

function itemStokPesanan(id: string) {
  return db
    .select({ status: itemStok.status })
    .from(itemStok)
    .where(eq(itemStok.pesananId, id));
}

function riwayat(id: string) {
  return db
    .select({
      status: riwayatStatusPesanan.status,
      pelaku: riwayatStatusPesanan.pelaku,
    })
    .from(riwayatStatusPesanan)
    .where(eq(riwayatStatusPesanan.pesananId, id))
    .orderBy(asc(riwayatStatusPesanan.waktu));
}

describe("pembatalan oleh Pembeli (PRD §5.8)", () => {
  it("Pesanan Menunggu Pembayaran menjadi Dibatalkan, Item stok yang ditahannya kembali Tersedia, dan Pembeli kembali ke Tautan Pesanan", async () => {
    const varianId = await netflixSatuBulan(10);
    const dipesan = await checkout(varianId);
    // PRD §5.3: Item stok yang ditahan tidak dihitung dalam Stok Varian.
    expect((await bacaStokVarian(varianId)).stokVarian).toBe(9);

    expect(await tekanBatalkan(dipesan.tautan)).toEqual({
      alamat: `/pesanan/${dipesan.tautan}`,
    });

    expect(await statusPesanan(dipesan.id)).toBe("Dibatalkan");
    expect((await bacaStokVarian(varianId)).stokVarian).toBe(10);
    expect(await itemStokPesanan(dipesan.id)).toEqual([]);
    expect(await riwayat(dipesan.id)).toEqual([
      { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
      { status: "Dibatalkan", pelaku: "Pembeli" },
    ]);
    // Toko tidak mengubah tagihan pada penyedia.
    expect(await sayaBayarTiruan.cekStatusQris(dipesan.qrisId)).toEqual({
      paymentStatus: "pending",
    });
  });

  it("kabar yang baru diproses sesudah pembatalan lokal memakai alur pembayaran terlambat", async () => {
    const varianId = await netflixSatuBulan(10);
    const dipesan = await checkout(varianId);
    const cek = vi.spyOn(sayaBayarTiruan, "cekStatusQris");
    const batal = vi.spyOn(sayaBayarTiruan, "batalkanQris");

    expect(await tekanBatalkan(dipesan.tautan)).toEqual({
      alamat: "/pesanan/" + dipesan.tautan,
    });
    expect(await statusPesanan(dipesan.id)).toBe("Dibatalkan");
    expect(cek).not.toHaveBeenCalled();
    expect(batal).not.toHaveBeenCalled();
    expect((await bacaStokVarian(varianId)).stokVarian).toBe(10);

    await prosesKabarPembayaran({
      qrisId: dipesan.qrisId,
      nominalDiterima: dipesan.totalBayar,
      waktuBayar: new Date(),
    });
    expect(await statusPesanan(dipesan.id)).toBe("Selesai");
    expect(await itemStokPesanan(dipesan.id)).toEqual([{ status: "Terkirim" }]);
    expect(await riwayat(dipesan.id)).toEqual([
      { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
      { status: "Dibatalkan", pelaku: "Pembeli" },
      { status: "Selesai", pelaku: "Saya Bayar" },
    ]);
  });

  it("golden memuat Pesanan Selesai sebagai Pesanan yang tidak bisa dibatalkan", () => {
    expect(STATUS_TIDAK_BISA_DIBATALKAN).toContain("Selesai");
  });

  // PRD §5.8 (▶ Keputusan 2026-11-12 #99, issue T20-c): pembayarannya tercatat beberapa detik sebelum
  // "Batalkan" diproses, jadi Pesanan sudah Selesai. Pesanan itu tidak dibatalkan, dan Pembeli kembali ke
  // Tautan Pesanan dengan tanda pembatalan sudah dibayar, tanpa panggilan pembatalan ke penyedia.
  it("Pesanan yang sudah Selesai saat Batalkan diproses tidak dibatalkan, tidak memanggil penyedia, dan Pembeli kembali ke Tautan Pesanan dengan tanda pembatalan sudah dibayar", async () => {
    const varianId = await netflixSatuBulan(10);
    const dipesan = await checkout(varianId);
    bayarQrisTiruan({ qrisId: dipesan.qrisId, amount: dipesan.totalBayar });
    await cekStatusPembayaran(dipesan.tautan);
    expect(await statusPesanan(dipesan.id)).toBe("Selesai");
    const batalkanQris = vi.spyOn(sayaBayarTiruan, "batalkanQris");

    expect(await tekanBatalkan(dipesan.tautan)).toEqual({
      alamat: `/pesanan/${dipesan.tautan}?pembatalan=sudah-dibayar`,
    });

    expect(batalkanQris).not.toHaveBeenCalled();
    expect(await statusPesanan(dipesan.id)).toBe("Selesai");
    expect(await itemStokPesanan(dipesan.id)).toEqual([{ status: "Terkirim" }]);
    expect(await riwayat(dipesan.id)).toEqual([
      { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
      { status: "Selesai", pelaku: "Saya Bayar" },
    ]);
  });

  it("pembatalan dan kabar pembayaran bersamaan tidak menghilangkan pembayaran", async () => {
    const varianId = await netflixSatuBulan(10);
    const dipesan = await checkout(varianId);
    await Promise.all([
      tekanBatalkan(dipesan.tautan),
      prosesKabarPembayaran({
        qrisId: dipesan.qrisId,
        nominalDiterima: dipesan.totalBayar,
        waktuBayar: new Date(),
      }),
    ]);
    expect(await statusPesanan(dipesan.id)).toBe("Selesai");
    expect(await itemStokPesanan(dipesan.id)).toEqual([{ status: "Terkirim" }]);
    expect(
      (await riwayat(dipesan.id)).filter(({ status }) => status === "Selesai"),
    ).toHaveLength(1);
  });

  // PRD §5.8 (▶ Keputusan 2026-11-12 #99): Pesanan yang menjadi Bermasalah karena nominalnya kurang (§5.9)
  // tidak mendapat tanda itu, jadi Halaman Pesanan Bermasalah tampil tanpa pesan penjelas pembatalan.
  it("Pesanan yang sudah Bermasalah saat Batalkan diproses tidak dibatalkan, dan Pembeli kembali ke Tautan Pesanan tanpa tanda pembatalan sudah dibayar", async () => {
    const varianId = await netflixSatuBulan(10);
    const dipesan = await checkout(varianId);
    bayarQrisTiruan({
      qrisId: dipesan.qrisId,
      amount: dipesan.totalBayar - 1,
    });
    await cekStatusPembayaran(dipesan.tautan);
    expect(await statusPesanan(dipesan.id)).toBe("Bermasalah");
    const batalkanQris = vi.spyOn(sayaBayarTiruan, "batalkanQris");

    expect(await tekanBatalkan(dipesan.tautan)).toEqual({
      alamat: `/pesanan/${dipesan.tautan}`,
    });

    expect(batalkanQris).not.toHaveBeenCalled();
    expect(await statusPesanan(dipesan.id)).toBe("Bermasalah");
  });

  // PRD §5.7 dan tests/golden/transisi-status-pesanan.json: hanya Pesanan Menunggu Pembayaran yang bisa
  // dibatalkan. Pembeli dikembalikan ke Tautan Pesanan, yang menampilkan statusnya saat ini. Pesanan
  // Selesai mendapat tanda pembatalan sudah dibayar dan diuji di test sebelumnya.
  it.each(STATUS_TIDAK_BISA_DIBATALKAN.filter((s) => s !== "Selesai"))(
    "Pesanan %s tidak bisa dibatalkan: statusnya tidak berubah dan tidak memanggil penyedia",
    async (statusAwal) => {
      const varianId = await netflixSatuBulan(10);
      const dipesan = await sisipkanPesanan({ varianId, status: statusAwal });
      const batalkanQris = vi.spyOn(sayaBayarTiruan, "batalkanQris");

      expect(await tekanBatalkan(dipesan.tautan)).toEqual({
        alamat: `/pesanan/${dipesan.tautan}`,
      });

      expect(await statusPesanan(dipesan.id)).toBe(statusAwal);
      expect(batalkanQris).not.toHaveBeenCalled();
      expect(await riwayat(dipesan.id)).toEqual([]);
    },
  );

  // PRD §6.2: hanya pemegang Tautan Pesanan yang bisa membatalkan Pesanan itu, dan pemeriksaannya ada di
  // server, bukan di tampilan.
  it.each([
    [
      "satu huruf yang diubah",
      (asli: string) => `${asli.slice(0, -1)}${asli.endsWith("A") ? "B" : "A"}`,
    ],
    ["Tautan Pesanan yang terpotong", (asli: string) => asli.slice(0, -1)],
    [
      "Tautan Pesanan lain yang tidak dikenal",
      () => randomBytes(32).toString("base64url"),
    ],
    ["isian Tautan Pesanan yang kosong", () => ""],
  ])(
    "pembatalan dengan %s ditolak dengan pesan, dan tidak ada Pesanan yang berubah",
    async (_kasus, tautanSalah) => {
      const varianId = await netflixSatuBulan(10);
      const dipesan = await checkout(varianId);
      const batalkanQris = vi.spyOn(sayaBayarTiruan, "batalkanQris");

      expect(await tekanBatalkan(tautanSalah(dipesan.tautan))).toEqual({
        keadaan: {
          galat:
            "Tautan Pesanan ini tidak dikenal, jadi tidak ada Pesanan yang dibatalkan. Buka lagi Pesanan Anda lewat Tautan Pesanan-nya, lalu tekan Batalkan.",
        },
      });

      expect(batalkanQris).not.toHaveBeenCalled();
      expect(await statusPesanan(dipesan.id)).toBe("Menunggu Pembayaran");
      expect(await itemStokPesanan(dipesan.id)).toEqual([
        { status: "Ditahan" },
      ]);
    },
  );
});
