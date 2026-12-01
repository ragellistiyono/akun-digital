import { createHmac, randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { db, koneksi } from "@/server/db";
import {
  itemStok,
  pesanan,
  riwayatSaldo,
  riwayatStatusPesanan,
  riwayatStatusTopUp,
  topUp,
  user,
  varian,
} from "@/server/db/schema";
import {
  pembayaranQrisAktif,
  type PembayaranQris,
} from "@/server/pembayaran-qris";
import { rujukanQrisSayaBayar } from "@/server/rujukan-sayabayar";
import { isiItemStokUji, sisipkanProduk } from "@/server/uji-katalog";
import { sisipkanMember } from "@/server/uji-member";
import { sisipkanPesanan } from "@/server/uji-pesanan";
import { sisipkanTopUp } from "@/server/uji-top-up";

import { POST } from "./route";

vi.mock("@/server/pembayaran-qris", async (imporAsli) => ({
  ...(await imporAsli<typeof import("@/server/pembayaran-qris")>()),
  pembayaranQrisAktif: vi.fn(),
}));

// Hanya rahasia test dan jawaban adaptor tiruan. Seluruh data disisipkan ke database app_test.
const RAHASIA = "rahasia-webhook-tiruan-khusus-uji";
const WAKTU_BAYAR = new Date("2026-12-01T09:25:00+07:00");
const cekStatusQris = vi.fn<PembayaranQris["cekStatusQris"]>();
const batalkanQris = vi.fn<PembayaranQris["batalkanQris"]>();

beforeEach(() => {
  vi.stubEnv("SAYABAYAR_WEBHOOK_SECRET", RAHASIA);
  cekStatusQris
    .mockReset()
    .mockRejectedValue(new Error("Cek status tidak disiapkan untuk test ini."));
  batalkanQris
    .mockReset()
    .mockRejectedValue(
      new Error("Webhook tidak boleh meminta pembatalan QRIS."),
    );
  vi.mocked(pembayaranQrisAktif).mockReturnValue({
    buatQris: vi.fn<PembayaranQris["buatQris"]>(),
    cekStatusQris,
    batalkanQris,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await koneksi.end();
});

function tandaTangani(isi: string) {
  return createHmac("sha256", RAHASIA).update(isi).digest("hex");
}

function kirim(isi: string, tandaTangan: string | null = tandaTangani(isi)) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (tandaTangan !== null) headers.set("x-webhook-signature", tandaTangan);
  return POST(
    new Request("http://localhost/api/webhook/sayabayar", {
      method: "POST",
      headers,
      body: isi,
    }),
  );
}

function kabar(
  status: "paid" | "expired" | "cancelled",
  idTagihan: string,
  dataTambahan: Record<string, unknown> = {},
) {
  // Spasi dan akhir baris ikut ditandatangani, bukan dibuat dari JSON yang diserialisasi ulang.
  return (
    JSON.stringify(
      {
        event: `invoice.${status}`,
        data: {
          invoice_id: idTagihan,
          invoice_number: "SB-UJI-1",
          status,
          amount: 50_000,
          amount_unique: 50_000,
          paid_at: "2026-12-01T09:24:00+07:00",
          ...dataTambahan,
        },
      },
      null,
      2,
    ) + "\n"
  );
}

async function pesananMenunggu(
  idTagihan = randomUUID(),
  qrisId = rujukanQrisSayaBayar(idTagihan),
) {
  const produkId = await sisipkanProduk({
    nama: `Produk uji Saya Bayar ${randomUUID()}`,
    varian: [{ nama: "Varian uji", hargaJual: 25_000 }],
  });
  const [{ id: varianId }] = await db
    .select({ id: varian.id })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  const dipesan = await sisipkanPesanan({
    varianId,
    status: "Menunggu Pembayaran",
    dibuatPada: new Date(0),
    rincian: {
      hargaJual: 50_000,
      potonganVoucher: 0,
      kodeUnik: 123,
      totalBayar: 50_123,
    },
  });
  await db
    .update(pesanan)
    .set({ jumlah: 2, qrisId })
    .where(eq(pesanan.id, dipesan.id));
  await db.insert(itemStok).values(
    Array.from({ length: 2 }, () => ({
      varianId,
      status: "Ditahan" as const,
      pesananId: dipesan.id,
      ...isiItemStokUji([`Kode uji ${randomUUID()}`]),
    })),
  );
  return { ...dipesan, varianId, idTagihan, qrisId };
}

async function keadaanPesanan({
  id,
  varianId,
}: Awaited<ReturnType<typeof pesananMenunggu>>) {
  const [baris] = await db
    .select({ status: pesanan.status, waktuBayar: pesanan.waktuBayar })
    .from(pesanan)
    .where(eq(pesanan.id, id));
  const stok = await db
    .select({ status: itemStok.status, pesananId: itemStok.pesananId })
    .from(itemStok)
    .where(eq(itemStok.varianId, varianId));
  const riwayat = await db
    .select({ status: riwayatStatusPesanan.status })
    .from(riwayatStatusPesanan)
    .where(eq(riwayatStatusPesanan.pesananId, id))
    .orderBy(riwayatStatusPesanan.waktu);
  return { ...baris, stok, riwayat: riwayat.map((baris) => baris.status) };
}

async function topUpMenunggu(idTagihan = randomUUID()) {
  const email = `member-uji-${randomUUID()}@example.test`;
  await sisipkanMember({ email, password: "sandi-uji-webhook-123" });
  const [{ id: userId }] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  const dibuat = await sisipkanTopUp({
    userId,
    status: "Menunggu Pembayaran",
    nominalTopUp: 10_000,
    dibuatPada: new Date(0),
  });
  const qrisId = rujukanQrisSayaBayar(idTagihan);
  await db.update(topUp).set({ qrisId }).where(eq(topUp.id, dibuat.id));
  return { ...dibuat, idTagihan, qrisId, userId };
}

async function keadaanTopUp({
  id,
  userId,
}: Awaited<ReturnType<typeof topUpMenunggu>>) {
  const [baris] = await db
    .select({ status: topUp.status, waktuBayar: topUp.waktuBayar })
    .from(topUp)
    .where(eq(topUp.id, id));
  const [{ saldo }] = await db
    .select({ saldo: user.saldo })
    .from(user)
    .where(eq(user.id, userId));
  const riwayat = await db
    .select({ status: riwayatStatusTopUp.status })
    .from(riwayatStatusTopUp)
    .where(eq(riwayatStatusTopUp.topUpId, id))
    .orderBy(riwayatStatusTopUp.waktu);
  const tambahan = await db
    .select({ nominal: riwayatSaldo.nominal, rujukan: riwayatSaldo.rujukan })
    .from(riwayatSaldo)
    .where(eq(riwayatSaldo.userId, userId));
  return {
    ...baris,
    saldo,
    riwayat: riwayat.map((baris) => baris.status),
    tambahan,
  };
}

describe("autentikasi webhook Saya Bayar", () => {
  it.each([null, "0".repeat(64)])(
    "mengembalikan 401 saat tanda tangan tidak sah (%s)",
    async (tandaTangan) => {
      const respons = await kirim("{", tandaTangan);
      expect(respons.status).toBe(401);
      expect(await respons.json()).toEqual({ error: "Invalid signature" });
      expect(cekStatusQris).not.toHaveBeenCalled();
    },
  );

  it("menolak perubahan isi setelah ditandatangani", async () => {
    const isi = kabar("paid", randomUUID());
    expect((await kirim(isi.trimEnd(), tandaTangani(isi))).status).toBe(401);
    expect(cekStatusQris).not.toHaveBeenCalled();
  });

  it("menolak JSON rusak dengan 400 dan mengakui event asing tanpa cek status", async () => {
    expect((await kirim("{")).status).toBe(400);
    const respons = await kirim(
      JSON.stringify({ event: "invoice.created", data: {} }),
    );
    expect(respons.status).toBe(200);
    expect(await respons.json()).toEqual({ received: true });
    expect(cekStatusQris).not.toHaveBeenCalled();
  });
});

describe("kabar pembayaran Saya Bayar", () => {
  it("mengambil nominal dan waktu bayar dari cek status, bukan isi webhook, dan tidak mengirim ulang Item stok", async () => {
    const dipesan = await pesananMenunggu();
    const isi = kabar("paid", dipesan.idTagihan);
    cekStatusQris.mockResolvedValue({
      paymentStatus: "paid",
      amount: 50_123,
      paidAt: WAKTU_BAYAR,
    });
    const respons = await kirim(isi);
    expect(respons.status).toBe(200);
    expect(await respons.json()).toEqual({ received: true });
    expect((await kirim(isi)).status).toBe(200);
    expect((await kirim(kabar("cancelled", dipesan.idTagihan))).status).toBe(
      200,
    );
    expect(cekStatusQris.mock.calls).toEqual([[dipesan.qrisId]]);
    expect(await keadaanPesanan(dipesan)).toEqual({
      status: "Selesai",
      waktuBayar: WAKTU_BAYAR,
      stok: Array(2).fill({ status: "Terkirim", pesananId: dipesan.id }),
      riwayat: ["Menunggu Pembayaran", "Selesai"],
    });
    expect(batalkanQris).not.toHaveBeenCalled();
  });

  it("menandai Pesanan sebagai Bermasalah jika cek status menjawab nominal kurang, walau isi webhook menyebut cukup", async () => {
    const dipesan = await pesananMenunggu();
    cekStatusQris.mockResolvedValue({
      paymentStatus: "paid",
      amount: 50_000,
      paidAt: WAKTU_BAYAR,
    });
    const respons = await kirim(
      kabar("paid", dipesan.idTagihan, { amount_unique: 50_123 }),
    );
    expect(respons.status).toBe(200);
    expect(await keadaanPesanan(dipesan)).toEqual({
      status: "Bermasalah",
      waktuBayar: WAKTU_BAYAR,
      stok: Array(2).fill({ status: "Tersedia", pesananId: null }),
      riwayat: ["Menunggu Pembayaran", "Bermasalah"],
    });
  });

  it("meminta pengiriman ulang bila cek status gagal atau belum dibayar, tanpa mengubah Pesanan", async () => {
    const dipesan = await pesananMenunggu();
    const catatanGalat = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const peringatan = vi.spyOn(console, "warn").mockImplementation(() => {});
    cekStatusQris
      .mockRejectedValueOnce(
        new Error("Rincian pribadi fixture yang tidak boleh masuk log"),
      )
      .mockResolvedValueOnce({ paymentStatus: "pending" });
    const isi = kabar("paid", dipesan.idTagihan);
    expect((await kirim(isi)).status).toBe(503);
    expect((await kirim(isi)).status).toBe(503);
    expect(cekStatusQris.mock.calls).toEqual([
      [dipesan.qrisId],
      [dipesan.qrisId],
    ]);
    expect(await keadaanPesanan(dipesan)).toEqual({
      status: "Menunggu Pembayaran",
      waktuBayar: null,
      stok: Array(2).fill({ status: "Ditahan", pesananId: dipesan.id }),
      riwayat: ["Menunggu Pembayaran"],
    });
    for (const entries of [catatanGalat.mock.calls, peringatan.mock.calls]) {
      expect(entries).toHaveLength(1);
      expect(entries[0]).toHaveLength(1);
      expect(String(entries[0][0])).not.toContain(dipesan.idTagihan);
      expect(String(entries[0][0])).not.toContain(RAHASIA);
      expect(String(entries[0][0])).not.toContain("Rincian pribadi fixture");
    }
  });

  it("tidak memakai ID QRIS lama atau Nomor Pesanan sebagai pengganti ID tagihan Saya Bayar", async () => {
    const idLama = randomUUID();
    const dipesan = await pesananMenunggu(idLama, idLama);
    const isi = kabar("paid", idLama, {
      invoice_number: dipesan.nomorPesanan,
    });
    expect((await kirim(isi)).status).toBe(200);
    expect((await kirim(kabar("expired", idLama))).status).toBe(200);
    expect(cekStatusQris).not.toHaveBeenCalled();
    expect((await keadaanPesanan(dipesan)).status).toBe("Menunggu Pembayaran");
  });

  it("menambah Saldo tepat satu kali walau dua webhook dibaca bersamaan", async () => {
    const dibuat = await topUpMenunggu();
    cekStatusQris.mockResolvedValue({
      paymentStatus: "paid",
      amount: 10_123,
      paidAt: WAKTU_BAYAR,
    });
    const isi = kabar("paid", dibuat.idTagihan, { amount: 10_000 });
    const jawaban = await Promise.all([kirim(isi), kirim(isi)]);
    expect(jawaban.map((respons) => respons.status)).toEqual([200, 200]);
    expect((await kirim(kabar("expired", dibuat.idTagihan))).status).toBe(200);
    expect((await kirim(kabar("cancelled", dibuat.idTagihan))).status).toBe(
      200,
    );
    expect(cekStatusQris).toHaveBeenCalledWith(dibuat.qrisId);
    expect(await keadaanTopUp(dibuat)).toEqual({
      status: "Berhasil",
      waktuBayar: WAKTU_BAYAR,
      saldo: 10_000,
      riwayat: ["Menunggu Pembayaran", "Berhasil"],
      tambahan: [{ nominal: 10_000, rujukan: dibuat.nomorTopUp }],
    });
  });

  it.each([
    ["expired", "Kedaluwarsa"],
    ["cancelled", "Dibatalkan"],
  ] as const)(
    "%s mengakhiri Pesanan serta Top up tepat sekali tanpa memanggil penyedia",
    async (event, status) => {
      const dipesan = await pesananMenunggu();
      const dibuat = await topUpMenunggu();
      for (const idTagihan of [dipesan.idTagihan, dibuat.idTagihan]) {
        const isi = kabar(event, idTagihan);
        const jawaban = await Promise.all([kirim(isi), kirim(isi)]);
        expect(jawaban.map((respons) => respons.status)).toEqual([200, 200]);
      }
      expect(await keadaanPesanan(dipesan)).toEqual({
        status,
        waktuBayar: null,
        stok: Array(2).fill({ status: "Tersedia", pesananId: null }),
        riwayat: ["Menunggu Pembayaran", status],
      });
      expect(await keadaanTopUp(dibuat)).toEqual({
        status,
        waktuBayar: null,
        saldo: 0,
        riwayat: ["Menunggu Pembayaran", status],
        tambahan: [],
      });
      expect(cekStatusQris).not.toHaveBeenCalled();
      expect(batalkanQris).not.toHaveBeenCalled();
    },
  );

  it("tetap memproses kabar pembayaran terlambat untuk Pesanan Kedaluwarsa sesuai Stok Varian", async () => {
    const dipesan = await pesananMenunggu();
    expect((await kirim(kabar("expired", dipesan.idTagihan))).status).toBe(200);
    cekStatusQris.mockResolvedValue({
      paymentStatus: "paid",
      amount: 50_123,
      paidAt: WAKTU_BAYAR,
    });
    expect((await kirim(kabar("paid", dipesan.idTagihan))).status).toBe(200);
    expect(await keadaanPesanan(dipesan)).toEqual({
      status: "Selesai",
      waktuBayar: WAKTU_BAYAR,
      stok: Array(2).fill({ status: "Terkirim", pesananId: dipesan.id }),
      riwayat: ["Menunggu Pembayaran", "Kedaluwarsa", "Selesai"],
    });
  });
});
