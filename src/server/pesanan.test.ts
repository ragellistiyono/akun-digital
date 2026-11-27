import { randomBytes, randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { StatusItemStok } from "@/domain/item-stok";
import { nomorPesanan } from "@/domain/nomor-pesanan";

import { db, koneksi } from "./db";
import {
  itemStok,
  pesanan,
  produk,
  riwayatStatusPesanan,
  user,
  varian,
} from "./db/schema";
import { bacaDetailPesanan } from "./detail-pesanan";
import type { PengirimEmail } from "./email";
import { kirimEmailPesananSelesai } from "./email-pesanan-selesai";
import { prosesKabarPembayaran } from "./kabar-pembayaran";
import { bacaStokVarian, tambahItemStok } from "./item-stok";
import { prosesKedaluwarsaPesanan } from "./kedaluwarsa-pesanan";
import { jadwalKedaluwarsaPesanan } from "./pekerjaan-latar";
import { batalkanPesanan } from "./pembatalan-pesanan";
import {
  bacaCheckout,
  bacaPesananLewatTautan,
  bacaStatusPesanan,
  buatPesanan,
  buatPesananGratis,
  buatPesananSaldo,
} from "./pesanan";
import type { Qrispy } from "./qrispy";
import { qrispySungguhan } from "./qrispy-sungguhan";
import { qrispyTiruan } from "./qrispy-tiruan";
import { selesaikanPesananBermasalah } from "./penyelesaian-bermasalah";
import { ubahStatusMember } from "./status-member";
import { sisipkanProduk } from "./uji-katalog";
import { sisipkanMember } from "./uji-member";
import { kolomQris, sisipkanPesanan } from "./uji-pesanan";

// Test integrasi dengan database app_test dari .env.ci. Database ini dipakai bersama test lain dan run
// sebelumnya, jadi setiap test memakai email dan nama Produk yang unik. Data Produknya mengikuti persiapan
// bersama di docs/UAT.md, yang bertanda [CONTOH].
afterAll(async () => {
  await koneksi.end();
});

const akhiran = () => randomUUID().slice(0, 8);
const emailUnik = () => `budi-${randomUUID()}@example.test`;

/** Qrispy tiruan dengan Kode unik tetap, seperti contoh respons di docs/referensi/qrispy-api.md bagian 3. */
function qrispyKodeUnik123(): Qrispy & {
  buatQris: ReturnType<typeof vi.fn<Qrispy["buatQris"]>>;
  batalkanQris: ReturnType<typeof vi.fn<Qrispy["batalkanQris"]>>;
} {
  return {
    buatQris: vi.fn(async ({ amount }) => ({
      qrisId: randomUUID(),
      amount: amount + 123,
      requestedAmount: amount,
      uniqueId: 123,
      expiredAt: new Date("2026-11-11T10:15:00+07:00"),
      gambarQr: "data:image/png;base64,iVBORw0KGgo=",
    })),
    batalkanQris: vi.fn(async () => {}),
    cekStatusQris: qrispyTiruan.cekStatusQris,
  };
}

/** Netflix Premium [CONTOH] dengan Varian 1 Bulan Rp 50.000 dan 3 Bulan Rp 135.000. */
async function netflixPremium({
  produkAktif = true,
  satuBulanAktif = true,
} = {}) {
  const nama = `Netflix Premium ${akhiran()}`;
  const produkId = await sisipkanProduk({
    nama,
    aktif: produkAktif,
    varian: [
      {
        nama: "1 Bulan",
        hargaJual: 50000,
        hargaNormal: 75000,
        aktif: satuBulanAktif,
        Tersedia: 10,
      },
      { nama: "3 Bulan", hargaJual: 135000, Tersedia: 4 },
    ],
  });
  const semuaVarian = await db
    .select({ id: varian.id, nama: varian.nama })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  const idVarian = (namaVarian: string) =>
    semuaVarian.find((v) => v.nama === namaVarian)?.id ?? "";
  return {
    produkId,
    nama,
    satuBulan: idVarian("1 Bulan"),
    tigaBulan: idVarian("3 Bulan"),
  };
}

/** Disney Plus 1 Bulan Rp 50.000 [CONTOH] dengan jumlah Item stok per status itu. Hasilnya id Varian itu. */
async function disneyPlusSatuBulan(
  stok: Partial<Record<StatusItemStok, number>>,
) {
  const produkId = await sisipkanProduk({
    nama: `Disney Plus ${akhiran()}`,
    varian: [{ nama: "1 Bulan", hargaJual: 50000, ...stok }],
  });
  const [{ id }] = await db
    .select({ id: varian.id })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  return id;
}

/** Semua Pesanan dengan email itu, langsung dari database. */
function pesananDenganEmail(email: string) {
  return db.select().from(pesanan).where(eq(pesanan.email, email));
}

describe("buatPesanan (PRD §5.1, ADR-0004)", () => {
  it("checkout Netflix Premium 1 Bulan membuat satu Pesanan Menunggu Pembayaran dengan rincian dari Qrispy", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();

    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyKodeUnik123() },
    );

    expect(hasil).toEqual({ hasil: "dibuat", tautan: expect.any(String) });
    const tersimpan = await pesananDenganEmail(email);
    expect(tersimpan).toHaveLength(1);
    expect(tersimpan[0]).toMatchObject({
      varianId: netflix.satuBulan,
      status: "Menunggu Pembayaran",
      hargaJual: 50000,
      potonganVoucher: 0,
      kodeUnik: 123,
      totalBayar: 50123,
      kedaluwarsaPada: new Date("2026-11-11T10:15:00+07:00"),
      gambarQr: "data:image/png;base64,iVBORw0KGgo=",
    });
    expect(tersimpan[0].nomorPesanan).toMatch(
      /^MIWE-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/,
    );
  });

  // PRD §5.3: begitu Pesanan dibuat dan QRIS-nya terbit, satu Item stok Varian itu ditahan untuk Pesanan
  // tersebut, dan Stok Varian tidak menghitungnya lagi.
  it("checkout menahan satu Item stok Tersedia, yang mencatat Nomor Pesanan yang menahannya", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();

    await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyKodeUnik123() },
    );

    const [{ nomorPesanan }] = await pesananDenganEmail(email);
    expect(
      await db
        .select({ nomorPesanan: pesanan.nomorPesanan })
        .from(itemStok)
        .innerJoin(pesanan, eq(itemStok.pesananId, pesanan.id))
        .where(
          and(
            eq(itemStok.varianId, netflix.satuBulan),
            eq(itemStok.status, "Ditahan"),
          ),
        ),
    ).toEqual([{ nomorPesanan }]);
  });

  // Issue T21 dan ADR-0004: pekerjaan latar pg-boss dijadwalkan pada waktu kedaluwarsa QRIS dari Qrispy.
  it("checkout menjadwalkan satu pekerjaan kedaluwarsa pada waktu kedaluwarsa Pesanan itu", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();

    await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyKodeUnik123() },
    );

    const [{ id }] = await pesananDenganEmail(email);
    expect(await jadwalKedaluwarsaPesanan(id)).toEqual([
      new Date("2026-11-11T10:15:00+07:00"),
    ]);
  });

  // Dasbor admin membaca Stok Varian lewat bacaStokVarian (UAT-E1: dari 10 menjadi 9 setelah checkout).
  it("Stok Varian Netflix Premium 1 Bulan turun dari 10 menjadi 9, dan Item stok Ditahan tidak dihitung", async () => {
    const netflix = await netflixPremium();

    await buatPesanan(
      { varianId: netflix.satuBulan, email: emailUnik() },
      { qrispy: qrispyKodeUnik123() },
    );

    expect(await bacaStokVarian(netflix.satuBulan)).toEqual({
      stokVarian: 9,
      jumlahPerStatus: { Tersedia: 9, Ditahan: 1, Terkirim: 0 },
    });
    expect((await bacaStokVarian(netflix.tigaBulan)).stokVarian).toBe(4);
  });

  it("Halaman bayar membaca Pesanan itu lewat Tautan Pesanan, beserta waktu kedaluwarsa QRIS-nya", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();
    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyKodeUnik123() },
    );
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
    const [{ nomorPesanan }] = await pesananDenganEmail(email);

    expect(await bacaPesananLewatTautan(hasil.tautan)).toEqual({
      nomorPesanan,
      status: "Menunggu Pembayaran",
      jumlah: 1,
      produkId: netflix.produkId,
      namaProduk: netflix.nama,
      namaVarian: "1 Bulan",
      gambarQr: "data:image/png;base64,iVBORw0KGgo=",
      kedaluwarsaPada: new Date("2026-11-11T10:15:00+07:00"),
      rincian: {
        hargaJual: 50000,
        potonganVoucher: 0,
        kodeVoucher: null,
        kodeUnik: 123,
        totalBayar: 50123,
        metode: "QRIS",
      },
      itemStok: null,
      dibacaPada: expect.any(Date),
    });
  });

  it("Tautan Pesanan yang tidak ada tidak membuka Pesanan apa pun", async () => {
    expect(
      await bacaPesananLewatTautan(Buffer.alloc(32).toString("base64url")),
    ).toBeNull();
  });

  it("mengirim Harga jual sebagai amount dan Nomor Pesanan sebagai payment_reference ke Qrispy", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();
    const qrispy = qrispyKodeUnik123();

    await buatPesanan({ varianId: netflix.tigaBulan, email }, { qrispy });

    const [{ nomorPesanan }] = await pesananDenganEmail(email);
    expect(qrispy.buatQris).toHaveBeenCalledExactlyOnceWith({
      amount: 135000,
      paymentReference: nomorPesanan,
    });
  });

  it("Tautan Pesanan berupa token acak sepanjang 256 bit yang berbeda di setiap Pesanan", async () => {
    const netflix = await netflixPremium();

    const [a, b] = await Promise.all(
      [emailUnik(), emailUnik()].map((email) =>
        buatPesanan(
          { varianId: netflix.satuBulan, email },
          { qrispy: qrispyKodeUnik123() },
        ),
      ),
    );

    for (const hasil of [a, b]) {
      if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
      // 32 byte acak dalam base64url, jadi minimal 128 bit seperti yang diminta issue.
      expect(hasil.tautan).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(a).not.toEqual(b);
  });

  it("Riwayat status Pesanan baru berisi satu baris Menunggu Pembayaran oleh Pembeli", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();
    const sebelum = new Date();

    await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyKodeUnik123() },
    );

    const [{ id }] = await pesananDenganEmail(email);
    const riwayat = await db
      .select()
      .from(riwayatStatusPesanan)
      .where(eq(riwayatStatusPesanan.pesananId, id));
    expect(riwayat).toEqual([
      {
        id: expect.any(String),
        pesananId: id,
        waktu: expect.any(Date),
        status: "Menunggu Pembayaran",
        pelaku: "Pembeli",
      },
    ]);
    expect(riwayat[0].waktu.getTime()).toBeGreaterThanOrEqual(
      sebelum.getTime() - 1000,
    );
  });

  it("Nomor Pesanan yang sudah dipakai dibuat ulang, dan QRIS untuk nomor itu dibatalkan", async () => {
    const netflix = await netflixPremium();
    const emailPertama = emailUnik();
    await buatPesanan(
      { varianId: netflix.satuBulan, email: emailPertama },
      { qrispy: qrispyKodeUnik123() },
    );
    const [{ nomorPesanan: nomorDipakai }] =
      await pesananDenganEmail(emailPertama);
    const nomorLain = nomorPesanan(randomBytes(6));
    const urutanNomor = [nomorDipakai, nomorLain];
    const qrispy = qrispyKodeUnik123();
    const email = emailUnik();

    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy, buatNomorPesanan: () => urutanNomor.shift() ?? "" },
    );

    expect(hasil).toMatchObject({ hasil: "dibuat" });
    expect(await pesananDenganEmail(email)).toMatchObject([
      { nomorPesanan: nomorLain },
    ]);
    expect(await pesananDenganEmail(emailPertama)).toMatchObject([
      { nomorPesanan: nomorDipakai },
    ]);
    const [qrisNomorDipakai] = await Promise.all(
      qrispy.buatQris.mock.results.map((r) => r.value),
    );
    expect(qrispy.batalkanQris).toHaveBeenCalledExactlyOnceWith(
      qrisNomorDipakai.qrisId,
    );
  });

  // PRD §3.7: Produk atau Varian nonaktif tidak bisa dibeli.
  for (const [kasus, siapkan] of [
    [
      "Varian nonaktif",
      async () => (await netflixPremium({ satuBulanAktif: false })).satuBulan,
    ],
    [
      "Varian dari Produk nonaktif",
      async () => (await netflixPremium({ produkAktif: false })).satuBulan,
    ],
    ["Varian yang tidak ada", async () => randomUUID()],
  ] as const) {
    it(`checkout ${kasus} ditolak tanpa membuat QRIS maupun Pesanan`, async () => {
      const varianId = await siapkan();
      const email = emailUnik();
      const qrispy = qrispyKodeUnik123();

      const hasil = await buatPesanan({ varianId, email }, { qrispy });

      expect(hasil).toEqual({ hasil: "tidak-dijual" });
      expect(qrispy.buatQris).not.toHaveBeenCalled();
      expect(await pesananDenganEmail(email)).toEqual([]);
    });
  }

  // PRD §5.2: checkout ditolak bila Stok Varian-nya 0. Item stok Ditahan dan Terkirim tidak dihitung.
  it("checkout Varian dengan Stok Varian 0 ditolak karena stok habis, tanpa membuat QRIS maupun Pesanan", async () => {
    const varianId = await disneyPlusSatuBulan({ Ditahan: 2, Terkirim: 1 });
    const email = emailUnik();
    const qrispy = qrispyKodeUnik123();

    const hasil = await buatPesanan({ varianId, email }, { qrispy });

    expect(hasil).toEqual({ hasil: "stok-habis" });
    expect(qrispy.buatQris).not.toHaveBeenCalled();
    expect(await pesananDenganEmail(email)).toEqual([]);
  });

  // PRD §5.3: penahanan aman terhadap checkout yang terjadi bersamaan. Bila QRIS sudah terbit tetapi
  // penahanan gagal, QRIS itu dibatalkan lewat adaptor (ADR-0004).
  it("dua checkout bersamaan untuk Varian yang tinggal punya 1 Item stok: tepat satu berhasil, yang lain ditolak karena stok habis", async () => {
    const varianId = await disneyPlusSatuBulan({ Tersedia: 1 });
    const qrispy = qrispyKodeUnik123();
    // QRIS baru terbit setelah kedua checkout memintanya, jadi keduanya sudah lolos pemeriksaan Stok
    // Varian sebelum salah satunya menahan Item stok itu.
    const terbitkan = qrispy.buatQris.getMockImplementation()!;
    let lepaskan = () => {};
    const keduanyaMeminta = new Promise<void>((r) => (lepaskan = r));
    qrispy.buatQris.mockImplementation(async (permintaan) => {
      if (qrispy.buatQris.mock.calls.length === 2) lepaskan();
      await keduanyaMeminta;
      return terbitkan(permintaan);
    });

    const hasil = await Promise.all(
      [emailUnik(), emailUnik()].map((email) =>
        buatPesanan({ varianId, email }, { qrispy }),
      ),
    );

    expect(hasil.map((h) => h.hasil).sort()).toEqual(["dibuat", "stok-habis"]);
    const dibuat = await db
      .select({ id: pesanan.id, qrisId: pesanan.qrisId })
      .from(pesanan)
      .where(eq(pesanan.varianId, varianId));
    expect(dibuat).toHaveLength(1);
    expect(
      await db
        .select({ status: itemStok.status, pesananId: itemStok.pesananId })
        .from(itemStok)
        .where(eq(itemStok.varianId, varianId)),
    ).toEqual([{ status: "Ditahan", pesananId: dibuat[0].id }]);
    const semuaQris = await Promise.all(
      qrispy.buatQris.mock.results.map((r) => r.value),
    );
    const qrisDitolak = semuaQris.find((q) => q.qrisId !== dibuat[0].qrisId);
    expect(qrispy.batalkanQris).toHaveBeenCalledExactlyOnceWith(
      qrisDitolak?.qrisId,
    );
  });

  // ADR-0004: bila Qrispy menolak atau tidak menjawab, tidak ada Pesanan yang tersisa.
  it("bila adaptor Qrispy gagal, checkout gagal dan tidak ada Pesanan baru di database", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();
    const qrispyGagal: Qrispy = {
      ...qrispyTiruan,
      buatQris: async () => {
        throw new Error("Qrispy tiruan dibuat gagal: tidak menjawab");
      },
    };

    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyGagal },
    );

    expect(hasil).toEqual({ hasil: "qris-gagal" });
    expect(await pesananDenganEmail(email)).toEqual([]);
  });

  // ADR-0004: amount harus sama dengan requested_amount + unique_id, dan requested_amount harus sama
  // dengan nominal yang dikirim toko. Bila tidak, QRIS itu dibatalkan dan checkout gagal.
  for (const [kasus, ubah] of [
    [
      "amount tidak sama dengan requested_amount + unique_id",
      (amount: number) => ({ amount, requestedAmount: amount, uniqueId: 123 }),
    ],
    [
      "requested_amount tidak sama dengan Harga jual",
      (amount: number) => ({
        amount: amount - 1000 + 123,
        requestedAmount: amount - 1000,
        uniqueId: 123,
      }),
    ],
  ] as const) {
    it(`bila ${kasus}, QRIS dibatalkan dan tidak ada Pesanan baru`, async () => {
      const netflix = await netflixPremium();
      const email = emailUnik();
      const qrisId = randomUUID();
      const batalkanQris = vi.fn<Qrispy["batalkanQris"]>(async () => {});
      const qrispyMeleset: Qrispy = {
        buatQris: async ({ amount }) => ({
          ...ubah(amount),
          qrisId,
          expiredAt: new Date("2026-11-11T10:15:00+07:00"),
          gambarQr: "data:image/png;base64,iVBORw0KGgo=",
        }),
        batalkanQris,
        cekStatusQris: qrispyTiruan.cekStatusQris,
      };

      const hasil = await buatPesanan(
        { varianId: netflix.satuBulan, email },
        { qrispy: qrispyMeleset },
      );

      expect(hasil).toEqual({ hasil: "qris-gagal" });
      expect(batalkanQris).toHaveBeenCalledExactlyOnceWith(qrisId);
      expect(await pesananDenganEmail(email)).toEqual([]);
    });
  }

  it("pembatalan QRIS yang gagal tidak mengubah hasilnya: checkout tetap gagal tanpa Pesanan", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();
    const qrispyMeleset: Qrispy = {
      buatQris: async ({ amount }) => ({
        qrisId: randomUUID(),
        amount,
        requestedAmount: amount,
        uniqueId: 123,
        expiredAt: new Date("2026-11-11T10:15:00+07:00"),
        gambarQr: "data:image/png;base64,iVBORw0KGgo=",
      }),
      batalkanQris: async () => {
        throw new Error("Qrispy tiruan dibuat gagal: tidak menjawab");
      },
      cekStatusQris: qrispyTiruan.cekStatusQris,
    };

    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyMeleset },
    );

    expect(hasil).toEqual({ hasil: "qris-gagal" });
    expect(await pesananDenganEmail(email)).toEqual([]);
  });

  // UAT-E5 dan PRD §5.1: Harga jual dicatat saat checkout.
  it("mengubah Harga jual setelah checkout tidak mengubah rincian Pesanan itu", async () => {
    const netflix = await netflixPremium();
    const hasil = await buatPesanan(
      { varianId: netflix.tigaBulan, email: emailUnik() },
      { qrispy: qrispyKodeUnik123() },
    );
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);

    await db
      .update(varian)
      .set({ hargaJual: 140000 })
      .where(eq(varian.id, netflix.tigaBulan));

    expect(await bacaPesananLewatTautan(hasil.tautan)).toMatchObject({
      rincian: {
        hargaJual: 135000,
        potonganVoucher: 0,
        kodeUnik: 123,
        totalBayar: 135123,
      },
    });
  });
});

// PRD §5.4 ▶ Keputusan 2026-11-11: satu email hanya boleh punya 1 Pesanan Menunggu Pembayaran, dengan email
// dibandingkan menurut §7.4. Browser tempat Pesanan dibuat memegang Tautan Pesanan-nya.
// ADR-0004 dan issue T30: checkout dengan Qrispy sungguhan, yang fetch-nya disuntikkan dan menjawab dengan
// contoh respons dari docs/referensi/qrispy-api.md. Qrispy sungguhan tidak pernah dipanggil; alamat dan
// token di bawah hanya untuk test.
describe("buatPesanan dengan Qrispy sungguhan (ADR-0004)", () => {
  /** Qrispy sungguhan yang setiap permintaannya dijawab fetch tiruan dengan jawaban itu. */
  const qrispySungguhanUji = (jawaban: () => Response) =>
    qrispySungguhan({
      alamatDasar: "https://qrispy.uji.example",
      token: "token-uji-bukan-token-asli-9Hc4Lp",
      fetch: async () => jawaban(),
    });

  /**
   * Respons `201 Created` membuat QRIS dari uji sungguhan (referensi bagian 3 dan 9), untuk nominal
   * Rp 10.000 dengan Kode unik Rp 281, dengan qris_id dan amount itu. qris_id contoh diganti yang acak,
   * karena database ini dipakai bersama run sebelumnya.
   */
  const qrisBaru201 = (qrisId: string, amount: string) =>
    Response.json(
      {
        status: "success",
        message: "QRIS generated successfully",
        data: {
          qris_id: qrisId,
          qris_image_url: `https://api.qrispy.id/api/public/qris/${qrisId}/image`,
          qris_image_base64: "data:image/png;base64,iVBORw0KGgo=",
          amount,
          requested_amount: 10000,
          unique_id: 281,
          merchant_name: "<nama merchant>",
          expired_at: "2026-11-15T00:11:14+07:00",
          expires_in_seconds: -898.897257,
          payment_reference: "MIWE-7K3P9Q",
          checkout_url: `https://qrispy.id/payment/${qrisId}`,
          return_url: null,
        },
      },
      { status: 201 },
    );

  /** Varian 1 Bulan Rp 10.000 dengan 2 Item stok Tersedia, seharga nominal di referensi bagian 3. */
  async function varianSepuluhRibu() {
    const produkId = await sisipkanProduk({
      nama: `Spotify Premium ${akhiran()}`,
      varian: [{ nama: "1 Bulan", hargaJual: 10000, Tersedia: 2 }],
    });
    const [{ id }] = await db
      .select({ id: varian.id })
      .from(varian)
      .where(eq(varian.produkId, produkId));
    return id;
  }

  it('contoh respons 201 dengan amount "10281.00" menjadi Pesanan dengan Kode unik Rp 281, Total bayar Rp 10.281, dan waktu kedaluwarsa dari Qrispy', async () => {
    const varianId = await varianSepuluhRibu();
    const email = emailUnik();
    const qrisId = randomUUID();
    const qrispy = qrispySungguhanUji(() => qrisBaru201(qrisId, "10281.00"));

    const hasil = await buatPesanan({ varianId, email }, { qrispy });

    expect(hasil).toEqual({ hasil: "dibuat", tautan: expect.any(String) });
    const tersimpan = await pesananDenganEmail(email);
    expect(tersimpan).toHaveLength(1);
    expect(tersimpan[0]).toMatchObject({
      qrisId,
      hargaJual: 10000,
      potonganVoucher: 0,
      kodeUnik: 281,
      totalBayar: 10281,
      kedaluwarsaPada: new Date("2026-11-15T00:11:14+07:00"),
      gambarQr: "data:image/png;base64,iVBORw0KGgo=",
    });
  });

  // ADR-0004: pemeriksaan Total bayar berlaku pada nominal yang sudah dibaca. "10282.00" tidak sama dengan
  // requested_amount 10000 + unique_id 281, jadi QRIS itu dibatalkan dan checkout gagal.
  it('amount "10282.00" dengan requested_amount 10000 dan unique_id 281: QRIS dibatalkan, checkout gagal, tanpa Pesanan dan tanpa Item stok yang ditahan', async () => {
    const varianId = await varianSepuluhRibu();
    const email = emailUnik();
    const qrisId = randomUUID();
    const fetch = vi.fn<typeof globalThis.fetch>(async (alamat) =>
      String(alamat).endsWith("/cancel")
        ? Response.json({
            status: "success",
            message: "QRIS cancelled successfully",
          })
        : qrisBaru201(qrisId, "10282.00"),
    );
    const qrispy = qrispySungguhan({
      alamatDasar: "https://qrispy.uji.example",
      token: "token-uji-bukan-token-asli-9Hc4Lp",
      fetch,
    });

    const hasil = await buatPesanan({ varianId, email }, { qrispy });

    expect(hasil).toEqual({ hasil: "qris-gagal" });
    expect(fetch.mock.calls.map(([alamat]) => String(alamat))).toEqual([
      "https://qrispy.uji.example/api/payment/qris/generate",
      `https://qrispy.uji.example/api/payment/qris/${qrisId}/cancel`,
    ]);
    expect(await pesananDenganEmail(email)).toEqual([]);
    expect((await bacaStokVarian(varianId)).stokVarian).toBe(2);
  });

  // Qrispy bisa menolak QRIS walaupun nominalnya tidak melampaui batas toko.
  for (const [kode, pesan] of [
    [400, "Maximum QRIS amount is Rp 499,000 for security purposes."],
    [401, "Invalid API token."],
    [429, "Too many requests."],
    [500, "Internal server error."],
  ] as const) {
    it(`HTTP ${kode} dari Qrispy: checkout gagal, tanpa Pesanan baru dan tanpa Item stok yang ditahan`, async () => {
      const produkId = await sisipkanProduk({
        nama: `Canva Pro ${akhiran()}`,
        varian: [{ nama: "1 Tahun", hargaJual: 499000, Tersedia: 2 }],
      });
      const [{ id: varianId }] = await db
        .select({ id: varian.id })
        .from(varian)
        .where(eq(varian.produkId, produkId));
      const email = emailUnik();
      const qrispy = qrispySungguhanUji(() =>
        Response.json({ status: "error", message: pesan }, { status: kode }),
      );

      const hasil = await buatPesanan({ varianId, email }, { qrispy });

      expect(hasil).toEqual({ hasil: "qris-gagal" });
      expect(await pesananDenganEmail(email)).toEqual([]);
      expect((await bacaStokVarian(varianId)).stokVarian).toBe(2);
    });
  }
});

describe("buatPesanan dengan email yang masih punya Pesanan Menunggu Pembayaran (PRD §5.4)", () => {
  /** Checkout Netflix Premium 1 Bulan sampai Pesanan Menunggu Pembayaran dengan waktu kedaluwarsa 10.15 WIB dibuat. */
  async function checkoutPertama(email: string) {
    const netflix = await netflixPremium();
    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email },
      { qrispy: qrispyKodeUnik123() },
    );
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
    const [{ id }] = await db
      .select({ id: pesanan.id })
      .from(pesanan)
      .where(eq(pesanan.tautan, hasil.tautan));
    return { netflix, id, tautan: hasil.tautan };
  }

  /** Status semua Pesanan yang emailnya ditulis persis seperti salah satu tulisan itu. */
  const statusPesananDenganEmail = (...tulisan: string[]) =>
    db
      .select({ status: pesanan.status })
      .from(pesanan)
      .where(inArray(pesanan.email, tulisan));

  const tautanLain = () => randomBytes(32).toString("base64url");

  it("dari browser yang memegang Tautan Pesanan-nya, email yang ditulis huruf besar diarahkan ke Pesanan itu tanpa QRIS baru", async () => {
    const email = emailUnik();
    const pertama = await checkoutPertama(email);
    const qrispy = qrispyKodeUnik123();

    const hasil = await buatPesanan(
      {
        varianId: pertama.netflix.tigaBulan,
        email: email.toUpperCase(),
        tautanDiBrowser: [tautanLain(), pertama.tautan],
      },
      { qrispy },
    );

    expect(hasil).toEqual({
      hasil: "pesanan-menunggu-di-browser-ini",
      tautan: pertama.tautan,
    });
    expect(qrispy.buatQris).not.toHaveBeenCalled();
    expect(await statusPesananDenganEmail(email, email.toUpperCase())).toEqual([
      { status: "Menunggu Pembayaran" },
    ]);
  });

  it("dari browser lain, checkout ditolak dengan waktu kedaluwarsa Pesanan itu, tanpa Tautan Pesanan, QRIS, maupun Pesanan baru", async () => {
    const email = emailUnik();
    const pertama = await checkoutPertama(email);
    const qrispy = qrispyKodeUnik123();

    const hasil = await buatPesanan(
      {
        varianId: pertama.netflix.tigaBulan,
        email: ` ${email.toUpperCase()} `,
        tautanDiBrowser: [tautanLain()],
      },
      { qrispy },
    );

    expect(hasil).toEqual({
      hasil: "pesanan-menunggu-di-browser-lain",
      kedaluwarsaPada: new Date("2026-11-11T10:15:00+07:00"),
    });
    expect(qrispy.buatQris).not.toHaveBeenCalled();
    expect(await statusPesananDenganEmail(email)).toEqual([
      { status: "Menunggu Pembayaran" },
    ]);
  });

  for (const [status, akhiri] of [
    [
      "Dibatalkan",
      ({ tautan }: { tautan: string }) =>
        batalkanPesanan(tautan, { qrispy: qrispyKodeUnik123() }),
    ],
    [
      "Kedaluwarsa",
      ({ id }: { id: string }) =>
        prosesKedaluwarsaPesanan(id, {
          qrispy: qrispyTiruan,
          sekarang: new Date("2026-11-11T10:15:00+07:00"),
        }),
    ],
  ] as const) {
    it(`setelah Pesanan itu ${status}, email itu bisa checkout lagi dari browser mana pun`, async () => {
      const email = emailUnik();
      const pertama = await checkoutPertama(email);
      expect(await akhiri(pertama)).toEqual({ hasil: status.toLowerCase() });

      const hasil = await buatPesanan(
        { varianId: pertama.netflix.satuBulan, email, tautanDiBrowser: [] },
        { qrispy: qrispyKodeUnik123() },
      );

      expect(hasil).toEqual({ hasil: "dibuat", tautan: expect.any(String) });
      expect(await statusPesananDenganEmail(email)).toEqual(
        expect.arrayContaining([{ status }, { status: "Menunggu Pembayaran" }]),
      );
    });
  }

  it("dua checkout bersamaan dengan email yang sama menghasilkan paling banyak satu Pesanan Menunggu Pembayaran", async () => {
    const netflix = await netflixPremium();
    const email = emailUnik();
    const qrispy = qrispyKodeUnik123();
    // QRIS baru terbit setelah kedua checkout memintanya, jadi keduanya sudah lolos pemeriksaan sebelum
    // salah satunya menyimpan Pesanan.
    const terbitkan = qrispy.buatQris.getMockImplementation()!;
    let lepaskan = () => {};
    const keduanyaMeminta = new Promise<void>((r) => (lepaskan = r));
    qrispy.buatQris.mockImplementation(async (permintaan) => {
      if (qrispy.buatQris.mock.calls.length === 2) lepaskan();
      await keduanyaMeminta;
      return terbitkan(permintaan);
    });

    const hasil = await Promise.all(
      [email, email.toUpperCase()].map((tulisan) =>
        buatPesanan(
          { varianId: netflix.satuBulan, email: tulisan, tautanDiBrowser: [] },
          { qrispy },
        ),
      ),
    );

    expect(hasil.map((h) => h.hasil).sort()).toEqual([
      "dibuat",
      "pesanan-menunggu-di-browser-lain",
    ]);
    const dibuat = await db
      .select({ qrisId: pesanan.qrisId, status: pesanan.status })
      .from(pesanan)
      .where(inArray(pesanan.email, [email, email.toUpperCase()]));
    expect(dibuat).toEqual([
      { qrisId: expect.any(String), status: "Menunggu Pembayaran" },
    ]);
    const semuaQris = await Promise.all(
      qrispy.buatQris.mock.results.map((r) => r.value),
    );
    const qrisDitolak = semuaQris.find((q) => q.qrisId !== dibuat[0].qrisId);
    expect(qrispy.batalkanQris).toHaveBeenCalledExactlyOnceWith(
      qrisDitolak?.qrisId,
    );
  });

  // ▶ Keputusan 2026-11-12 (#87): batas Pesanan menunggu didahulukan sebelum penolakan karena Stok Varian 0
  // (§5.2). Contoh PRD: Item stok terakhir sebuah Varian sedang ditahan Pesanan Andi.
  describe("saat Item stok terakhir Varian itu ditahan Pesanan email itu", () => {
    /** Checkout Varian dengan 1 Item stok Tersedia sampai Item stok itu ditahan Pesanan email itu. */
    async function tahanItemStokTerakhir(email: string) {
      const varianId = await disneyPlusSatuBulan({ Tersedia: 1 });
      const hasil = await buatPesanan(
        { varianId, email },
        { qrispy: qrispyKodeUnik123() },
      );
      if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
      expect((await bacaStokVarian(varianId)).stokVarian).toBe(0);
      return { varianId, tautan: hasil.tautan };
    }

    it("checkout lagi Varian itu dari browser yang memegang Tautan Pesanan-nya diarahkan ke Pesanan itu, tanpa QRIS baru", async () => {
      const email = emailUnik();
      const pertama = await tahanItemStokTerakhir(email);
      const qrispy = qrispyKodeUnik123();

      const hasil = await buatPesanan(
        {
          varianId: pertama.varianId,
          email,
          tautanDiBrowser: [pertama.tautan],
        },
        { qrispy },
      );

      expect(hasil).toEqual({
        hasil: "pesanan-menunggu-di-browser-ini",
        tautan: pertama.tautan,
      });
      expect(qrispy.buatQris).not.toHaveBeenCalled();
      expect(await statusPesananDenganEmail(email)).toEqual([
        { status: "Menunggu Pembayaran" },
      ]);
    });

    it("checkout lagi Varian itu dari browser lain ditolak dengan waktu kedaluwarsa Pesanan itu, bukan karena stok habis, tanpa QRIS baru", async () => {
      const email = emailUnik();
      const { varianId } = await tahanItemStokTerakhir(email);
      const qrispy = qrispyKodeUnik123();

      const hasil = await buatPesanan(
        { varianId, email, tautanDiBrowser: [tautanLain()] },
        { qrispy },
      );

      expect(hasil).toEqual({
        hasil: "pesanan-menunggu-di-browser-lain",
        kedaluwarsaPada: new Date("2026-11-11T10:15:00+07:00"),
      });
      expect(qrispy.buatQris).not.toHaveBeenCalled();
      expect(await statusPesananDenganEmail(email)).toEqual([
        { status: "Menunggu Pembayaran" },
      ]);
    });

    it("email lain tanpa Pesanan menunggu yang checkout Varian itu tetap ditolak karena stok habis, tanpa QRIS", async () => {
      const { varianId } = await tahanItemStokTerakhir(emailUnik());
      const emailLain = emailUnik();
      const qrispy = qrispyKodeUnik123();

      const hasil = await buatPesanan(
        { varianId, email: emailLain, tautanDiBrowser: [] },
        { qrispy },
      );

      expect(hasil).toEqual({ hasil: "stok-habis" });
      expect(qrispy.buatQris).not.toHaveBeenCalled();
      expect(await pesananDenganEmail(emailLain)).toEqual([]);
    });
  });

  it("dua checkout bersamaan dengan email yang sama untuk Varian yang tinggal punya 1 Item stok: yang kalah mendapat batas Pesanan menunggu, bukan stok habis", async () => {
    const varianId = await disneyPlusSatuBulan({ Tersedia: 1 });
    const email = emailUnik();
    const qrispy = qrispyKodeUnik123();
    // QRIS baru terbit setelah kedua checkout memintanya, jadi keduanya sudah lolos pemeriksaan sebelum
    // salah satunya menahan Item stok terakhir itu.
    const terbitkan = qrispy.buatQris.getMockImplementation()!;
    let lepaskan = () => {};
    const keduanyaMeminta = new Promise<void>((r) => (lepaskan = r));
    qrispy.buatQris.mockImplementation(async (permintaan) => {
      if (qrispy.buatQris.mock.calls.length === 2) lepaskan();
      await keduanyaMeminta;
      return terbitkan(permintaan);
    });

    const hasil = await Promise.all(
      [email, email.toUpperCase()].map((tulisan) =>
        buatPesanan(
          { varianId, email: tulisan, tautanDiBrowser: [] },
          { qrispy },
        ),
      ),
    );

    expect(hasil.map((h) => h.hasil).sort()).toEqual([
      "dibuat",
      "pesanan-menunggu-di-browser-lain",
    ]);
    expect(await statusPesananDenganEmail(email, email.toUpperCase())).toEqual([
      { status: "Menunggu Pembayaran" },
    ]);
    expect(qrispy.batalkanQris).toHaveBeenCalledOnce();
  });
});

// PRD §5.2 dan docs/DESIGN.md "Rincian Total bayar": form checkout menampilkan Produk dan Varian yang
// dipilih, Harga jual, dan Perkiraan bayar sebelum Kode unik diketahui.
// PRD §2.3 dan §5.2 ▶ Keputusan 2026-11-17, UAT-B3 langkah 5. Member Budi sintetis.
describe("buatPesanan dengan email Member nonaktif", () => {
  /** Member Budi dengan email unik, beserta id-nya untuk menonaktifkannya. */
  async function memberBudi() {
    const email = emailUnik();
    await sisipkanMember({ email, password: "sandi-uji-member-123" });
    const [{ id }] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    return { email, id };
  }

  it("Tamu yang checkout dengan email Member nonaktif yang ditulis huruf besar ditolak, tanpa QRIS maupun Pesanan", async () => {
    const netflix = await netflixPremium();
    const budi = await memberBudi();
    await ubahStatusMember({ idMember: budi.id, nonaktif: true });
    const qrispy = qrispyKodeUnik123();

    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email: ` ${budi.email.toUpperCase()} ` },
      { qrispy },
    );

    expect(hasil).toEqual({ hasil: "member-nonaktif" });
    expect(qrispy.buatQris).not.toHaveBeenCalled();
    expect(
      await db
        .select({ id: pesanan.id })
        .from(pesanan)
        .where(
          inArray(pesanan.email, [budi.email, ` ${budi.email.toUpperCase()} `]),
        ),
    ).toEqual([]);
  });

  it("Budi yang dinonaktifkan saat masih punya Pesanan menunggu, lalu checkout lagi dari browser yang sama, ditolak karena Member nonaktif, tidak diarahkan ke Pesanannya", async () => {
    const netflix = await netflixPremium();
    const budi = await memberBudi();
    const pertama = await buatPesanan(
      { varianId: netflix.satuBulan, email: budi.email },
      { qrispy: qrispyKodeUnik123() },
    );
    if (pertama.hasil !== "dibuat") throw new Error(pertama.hasil);
    await ubahStatusMember({ idMember: budi.id, nonaktif: true });

    expect(
      await buatPesanan(
        {
          varianId: netflix.tigaBulan,
          email: budi.email,
          tautanDiBrowser: [pertama.tautan],
        },
        { qrispy: qrispyKodeUnik123() },
      ),
    ).toEqual({ hasil: "member-nonaktif" });
  });

  it("Pesanan Menunggu Pembayaran yang dibuat sebelum Budi dinonaktifkan tetap bisa dibayar dan menjadi Selesai", async () => {
    const netflix = await netflixPremium();
    const budi = await memberBudi();
    const hasil = await buatPesanan(
      { varianId: netflix.satuBulan, email: budi.email },
      { qrispy: qrispyKodeUnik123() },
    );
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
    await ubahStatusMember({ idMember: budi.id, nonaktif: true });
    const [{ qrisId }] = await pesananDenganEmail(budi.email);

    await prosesKabarPembayaran({
      qrisId: kolomQris(qrisId),
      // Harga jual Rp 50.000 + Kode unik Rp 123 dari Qrispy tiruan di atas.
      nominalDiterima: 50123,
      waktuBayar: new Date("2026-11-11T10:05:00+07:00"),
    });

    expect(await bacaStatusPesanan(hasil.tautan)).toBe("Selesai");
  });
});

describe("bacaPesananLewatTautan (PRD §6.1, §6.2)", () => {
  // Contoh baris Item stok dari PRD §4.2 dan penggantian nama kolom dari UAT-D2.
  it("Pesanan Selesai membaca Item stok-nya dengan nama kolom yang dicatat saat Terkirim, walaupun nama kolom Format Item stok sudah diganti", async () => {
    const produkId = await sisipkanProduk({
      nama: `Netflix Premium ${akhiran()}`,
      formatItemStok: ["Email", "Password", "Profil"],
      varian: [{ nama: "1 Bulan", hargaJual: 50000 }],
    });
    const [{ id: varianId }] = await db
      .select({ id: varian.id })
      .from(varian)
      .where(eq(varian.produkId, produkId));
    // Password unik per test, karena Item stok kembar di seluruh toko ditolak (PRD §4.2 ▶ Keputusan 2026-11-22)
    // dan test lain juga memakai contoh baris PRD §4.2.
    const rahasia = `rahasia-${akhiran()}`;
    expect(
      await tambahItemStok({
        produkId,
        varianId,
        nilai: ["budi@mail.com", rahasia, "Profil 2"],
      }),
    ).toEqual({ hasil: "disimpan" });
    const email = emailUnik();
    const hasil = await buatPesanan(
      { varianId, email },
      { qrispy: qrispyKodeUnik123() },
    );
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
    const [{ qrisId }] = await pesananDenganEmail(email);
    await prosesKabarPembayaran({
      qrisId: kolomQris(qrisId),
      nominalDiterima: 50123,
      waktuBayar: new Date("2026-11-11T10:05:00+07:00"),
    });
    await db
      .update(produk)
      .set({ formatItemStok: ["Email", "Password", "Nama Profil"] })
      .where(eq(produk.id, produkId));

    const dibaca = await bacaPesananLewatTautan(hasil.tautan);

    expect(dibaca?.status).toBe("Selesai");
    expect(dibaca?.itemStok?.[0].kolom).toEqual([
      { nama: "Email", nilai: "budi@mail.com" },
      { nama: "Password", nilai: rahasia },
      { nama: "Profil", nilai: "Profil 2" },
    ]);
  });

  // Issue T19: Item stok tidak pernah tampil untuk status selain Selesai, termasuk bila sebuah Item stok
  // tertaut ke Pesanan itu.
  it.each([
    ["Menunggu Pembayaran", "Ditahan"],
    ["Kedaluwarsa", "Terkirim"],
    ["Dibatalkan", "Terkirim"],
    ["Bermasalah", "Terkirim"],
    ["Dana Dikembalikan", "Terkirim"],
  ] as const)(
    "Pesanan %s tidak membaca Item stok yang tertaut kepadanya (%s)",
    async (status, statusItemStok) => {
      const varianId = await disneyPlusSatuBulan({});
      const { tautan } = await sisipkanPesanan({
        varianId,
        status,
        itemStok: {
          status: statusItemStok,
          nilai: ["kode-rahasia"],
          formatSaatTerkirim: ["Kode"],
        },
      });

      const dibaca = await bacaPesananLewatTautan(tautan);

      expect(dibaca?.status).toBe(status);
      expect(dibaca?.itemStok).toBeNull();
    },
  );
});

describe("Pesanan dengan beberapa Item stok", () => {
  it("QRIS menahan seluruh jumlah, menolak Pesanan yang berebut stok, dan mengirim Item stok sekali saja", async () => {
    const varianId = await disneyPlusSatuBulan({ Tersedia: 3 });
    const qrispy = qrispyKodeUnik123();
    const [a, b] = await Promise.all([
      buatPesanan({ varianId, email: emailUnik(), jumlah: 3 }, { qrispy }),
      buatPesanan({ varianId, email: emailUnik(), jumlah: 3 }, { qrispy }),
    ]);
    const selesai = [a, b].find((p) => p.hasil === "dibuat");
    if (!selesai) throw new Error("Tidak ada Pesanan yang dibuat.");
    expect([a, b].filter((p) => p.hasil === "dibuat")).toHaveLength(1);
    expect((await bacaStokVarian(varianId)).jumlahPerStatus.Ditahan).toBe(3);

    const [disimpan] = await db
      .select()
      .from(pesanan)
      .where(eq(pesanan.tautan, selesai.tautan));
    expect(disimpan).toMatchObject({
      jumlah: 3,
      hargaJual: 150_000,
      totalBayar: 150_123,
    });
    const kabar = {
      qrisId: kolomQris(disimpan.qrisId),
      nominalDiterima: 150_123,
      waktuBayar: new Date("2026-11-27T10:00:00+07:00"),
    };
    const kabarGanda = await Promise.all([
      prosesKabarPembayaran(kabar),
      prosesKabarPembayaran(kabar),
    ]);
    expect(kabarGanda.map(({ hasil }) => hasil).sort()).toEqual([
      "diproses",
      "tidak-berubah",
    ]);
    const detail = await bacaPesananLewatTautan(selesai.tautan);
    const items = detail?.itemStok ?? [];
    expect(items).toHaveLength(3);
    expect(new Set(items.map(({ id }) => id)).size).toBe(3);

    const kirim = vi.fn<PengirimEmail["kirim"]>(async () => {});
    await kirimEmailPesananSelesai(disimpan.id, { pengirim: { kirim } });
    const [email] = kirim.mock.calls[0];
    expect(email.teks).toContain("Item stok 1");
    expect(email.teks).toContain("Item stok 2");
    expect(email.teks).toContain("Item stok 3");
    for (const { kolom } of items) {
      for (const { nama, nilai } of kolom)
        expect(email.teks).toContain(`${nama}: ${nilai}`);
    }
  });

  it("QRIS telat tidak mengirim sebagian, dan Admin dapat mengirim seluruh jumlah setelah mengisi Item stok", async () => {
    const varianId = await disneyPlusSatuBulan({ Tersedia: 2 });
    const qrispy = qrispyKodeUnik123();
    const hasil = await buatPesanan(
      { varianId, email: emailUnik(), jumlah: 2 },
      { qrispy },
    );
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
    const [disimpan] = await db
      .select()
      .from(pesanan)
      .where(eq(pesanan.tautan, hasil.tautan));
    await batalkanPesanan(hasil.tautan, { qrispy });
    expect((await bacaStokVarian(varianId)).stokVarian).toBe(2);

    const lain = await buatPesanan(
      { varianId, email: emailUnik() },
      { qrispy },
    );
    expect(lain.hasil).toBe("dibuat");
    await prosesKabarPembayaran({
      qrisId: kolomQris(disimpan.qrisId),
      nominalDiterima: 100_123,
      waktuBayar: new Date(),
    });
    expect(await bacaStatusPesanan(hasil.tautan)).toBe("Bermasalah");
    const bahan = { pesananId: disimpan.id, cara: "kirim-item-stok" as const };
    expect(await selesaikanPesananBermasalah(bahan)).toEqual({
      hasil: "stok-kurang",
      stokVarian: 1,
      jumlah: 2,
    });

    const [{ produkId }] = await db
      .select({ produkId: varian.produkId })
      .from(varian)
      .where(eq(varian.id, varianId));
    expect(
      await tambahItemStok({
        produkId,
        varianId,
        nilai: [`Kode uji ${randomUUID()}`],
      }),
    ).toEqual({ hasil: "disimpan" });
    expect(await selesaikanPesananBermasalah(bahan)).toEqual({
      hasil: "diselesaikan",
    });
    expect((await bacaPesananLewatTautan(hasil.tautan))?.itemStok).toHaveLength(
      2,
    );
  });

  it("tagihan QRIS di atas batas ditolak tanpa menahan Item stok", async () => {
    const varianId = await disneyPlusSatuBulan({ Tersedia: 10 });
    const qrispy = qrispyKodeUnik123();
    expect(
      await buatPesanan(
        { varianId, email: emailUnik(), jumlah: 10 },
        { qrispy },
      ),
    ).toEqual({ hasil: "qris-melebihi-batas" });
    expect(qrispy.buatQris).not.toHaveBeenCalled();
    expect((await bacaStokVarian(varianId)).stokVarian).toBe(10);
  });

  it("Saldo membayar seluruh jumlah dan detail Admin menghitung Harga modal untuk seluruh Item stok", async () => {
    const id = await sisipkanProduk({
      nama: `Produk uji Saldo ${akhiran()}`,
      varian: [
        {
          nama: "Varian A",
          hargaJual: 50_000,
          hargaModal: 30_000,
          Tersedia: 3,
        },
      ],
    });
    const [{ id: varianId }] = await db
      .select({ id: varian.id })
      .from(varian)
      .where(eq(varian.produkId, id));
    const email = emailUnik();
    await sisipkanMember({ email, password: "sandi-uji-member-123" });
    const [{ id: idMember }] = await db
      .update(user)
      .set({ saldo: 175_000 })
      .where(eq(user.email, email))
      .returning({ id: user.id });
    const hasil = await buatPesananSaldo({ varianId, idMember, jumlah: 3 });
    if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
    const detail = await bacaPesananLewatTautan(hasil.tautan);
    expect(detail?.rincian.totalBayar).toBe(150_000);
    expect(detail?.itemStok).toHaveLength(3);
    const [{ saldo }] = await db
      .select({ saldo: user.saldo })
      .from(user)
      .where(eq(user.id, idMember));
    expect(saldo).toBe(25_000);
    const admin = await bacaDetailPesanan(detail?.nomorPesanan ?? "");
    expect(admin?.laba).toMatchObject({
      hargaModal: 90_000,
      labaKotor: 60_000,
    });
  });

  it("dua Varian Produk gratis berbagi jatah pada akhir siklus, lalu bisa diambil lagi tepat pukul 07:00 WIB", async () => {
    const id = await sisipkanProduk({
      nama: `Produk uji jatah ${akhiran()}`,
      batasPerMember: 3,
      varian: [
        { nama: "Varian A", hargaJual: 1_000, Tersedia: 5 },
        { nama: "Varian B", hargaJual: 2_000, Tersedia: 5 },
      ],
    });
    const stok = await db
      .select({ id: varian.id })
      .from(varian)
      .where(eq(varian.produkId, id));
    const email = emailUnik();
    await sisipkanMember({ email, password: "sandi-uji-member-123" });
    const [{ id: idMember }] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));

    const sebelumReset = () => new Date("2026-11-27T06:59:59.999+07:00");
    const ambil = (varianId: string) =>
      buatPesananGratis(
        { varianId, idMember, jumlah: 2 },
        { sekarang: sebelumReset },
      );
    const bersamaan = await Promise.all([ambil(stok[0].id), ambil(stok[1].id)]);
    expect(bersamaan.filter((p) => p.hasil === "dibuat")).toHaveLength(1);
    expect(bersamaan).toContainEqual(
      expect.objectContaining({ hasil: "jatah-kurang", sisaJatah: 1 }),
    );

    const setelahReset = await buatPesananGratis(
      { varianId: stok[0].id, idMember, jumlah: 3 },
      {
        sekarang: () => new Date("2026-11-27T07:00:00+07:00"),
      },
    );
    if (setelahReset.hasil !== "dibuat") throw new Error(setelahReset.hasil);
    const detail = await bacaPesananLewatTautan(setelahReset.tautan);
    expect(detail?.itemStok).toHaveLength(3);
    expect(detail?.rincian.totalBayar).toBe(0);
  });
});

describe("bacaCheckout", () => {
  it("Netflix Premium 3 Bulan: Harga jual Rp 135.000 dan Perkiraan bayar Rp 135.000 + Kode unik", async () => {
    const netflix = await netflixPremium();

    expect(await bacaCheckout(netflix.tigaBulan)).toEqual({
      varianId: netflix.tigaBulan,
      namaProduk: netflix.nama,
      namaVarian: "3 Bulan",
      hargaJual: 135000,
      jumlah: 1,
      stokVarian: 4,
      perkiraanBayar: 135000,
      // Bukan Produk gratis (PRD §16.1).
      gratis: false,
      // Tamu tidak bisa membayar dengan saldo (PRD §15.7).
      saldo: null,
      // Bukan Produk gratis (PRD §16.3).
      jatah: null,
    });
  });

  // PRD §16.2, §16.3, UAT-P3 langkah 2: Akun Uji Gratis [CONTOH] dengan Batas per Member 2.
  it("Checkout Akun Uji Gratis membawa Sisa jatah Member yang sudah punya satu Pesanan gratis, dan tanpa jatah untuk Tamu", async () => {
    const produkId = await sisipkanProduk({
      nama: `Akun Uji Gratis ${akhiran()}`,
      batasPerMember: 2,
      varian: [{ nama: "Akun Baru", hargaJual: 1000, Tersedia: 5 }],
    });
    const [{ id: varianId }] = await db
      .select({ id: varian.id })
      .from(varian)
      .where(eq(varian.produkId, produkId));
    const email = emailUnik();
    await sisipkanMember({ email, password: "sandi-uji-member-123" });
    const [{ id: idMember }] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    await sisipkanPesanan({
      varianId,
      status: "Selesai",
      email,
      metode: "Gratis",
      waktuBayar: new Date(),
      rincian: { hargaJual: 0, potonganVoucher: 0, kodeUnik: 0, totalBayar: 0 },
    });

    expect((await bacaCheckout(varianId, { idMember }))?.jatah).toMatchObject({
      jatahTerpakai: 1,
      sisaJatah: 1,
      teksJatah: "Jatah Anda: sisa 1 dari 2",
      pesanJatahHabis: null,
    });
    // Tamu tetap tahu bahwa Varian ini milik Produk gratis, supaya Checkout menampilkan ajakan Masuk atau Daftar.
    expect(await bacaCheckout(varianId)).toMatchObject({
      gratis: true,
      jatah: null,
    });
  });

  // PRD §3.7.
  it("Varian nonaktif, Varian dari Produk nonaktif, dan Varian yang tidak ada tidak bisa di-checkout", async () => {
    expect(
      await bacaCheckout(
        (await netflixPremium({ satuBulanAktif: false })).satuBulan,
      ),
    ).toBeNull();
    expect(
      await bacaCheckout(
        (await netflixPremium({ produkAktif: false })).satuBulan,
      ),
    ).toBeNull();
    expect(await bacaCheckout(randomUUID())).toBeNull();
  });
});
