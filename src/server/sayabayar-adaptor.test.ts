import { describe, expect, it, vi } from "vitest";

import { buatGambarQris } from "./gambar-qris";
import { idTagihanSayaBayar, rujukanQrisSayaBayar } from "./rujukan-sayabayar";
import { buatAdaptorSayaBayar } from "./sayabayar-adaptor";

vi.mock("./gambar-qris", () => ({
  buatGambarQris: vi.fn(() => "data:image/png;base64,VEVT"),
}));

const ID_TAGIHAN = "550e8400-e29b-41d4-a716-446655440000";
const RUJUKAN_TAGIHAN = `sayabayar:${ID_TAGIHAN}`;
const NOMOR_PESANAN = "MIWE-7K3P9Q";
const NOMOR_TOP_UP = "TOPUP-7K3P9Q";
const ALAMAT_DASAR = "https://saya-bayar.uji.example/v1";
const ALAMAT_TOKO = "https://toko.uji.example/";
const MASUKAN = { amount: 10_000, paymentReference: NOMOR_PESANAN };
const TEKS_QRIS_UJI = "QRIS-CONTOH-TIDAK-BISA-DIBAYAR";

function siapkan(jawab: () => Response) {
  const ambil = vi.fn<typeof fetch>(async () => jawab());
  const adaptor = buatAdaptorSayaBayar({
    alamatDasar: ALAMAT_DASAR,
    alamatToko: ALAMAT_TOKO,
    kunciApi: "kunci-uji-tidak-asli",
    rahasiaWebhook: "rahasia-uji-tidak-asli",
    fetch: ambil,
    catatGalat: vi.fn(),
  });
  return { adaptor, ambil };
}

function tagihanBaru() {
  return Response.json(
    {
      data: {
        id: ID_TAGIHAN,
        invoice_number: "SB-UJI-123",
        amount: 10_000,
        amount_to_pay: 10_123,
        unique_code: 123,
        payment_url: "https://saya-bayar.uji.example/bayar/123",
        status: "pending",
        expired_at: "2026-12-01T12:15:00+07:00",
        payment_channel: { qris_string: TEKS_QRIS_UJI },
      },
    },
    { status: 201 },
  );
}

describe("Adaptor Saya Bayar membuat QRIS", () => {
  it("membuat gambar QR offline dan mengirim alamat kembali tanpa Tautan Pesanan", async () => {
    const { adaptor, ambil } = siapkan(tagihanBaru);

    const qris = await adaptor.buatQris({
      ...MASUKAN,
      emailPembeli: "tamu@example.test",
    });

    expect(qris).toEqual({
      qrisId: RUJUKAN_TAGIHAN,
      amount: 10_123,
      requestedAmount: 10_000,
      uniqueId: 123,
      expiredAt: new Date("2026-12-01T05:15:00Z"),
      gambarQr: "data:image/png;base64,VEVT",
    });
    expect(buatGambarQris).toHaveBeenLastCalledWith(TEKS_QRIS_UJI);
    expect(ambil).toHaveBeenCalledOnce();
    expect(JSON.parse(String(ambil.mock.calls[0][1]?.body))).toMatchObject({
      customer_name: "tamu",
      customer_email: "tamu@example.test",
      description: NOMOR_PESANAN,
      redirect_url: `https://toko.uji.example/pesanan/kembali?nomor=${NOMOR_PESANAN}`,
    });
  });

  it("memakai nama Member dan alamat Halaman bayar untuk Top up", async () => {
    const { adaptor, ambil } = siapkan(tagihanBaru);

    await adaptor.buatQris({
      ...MASUKAN,
      paymentReference: NOMOR_TOP_UP,
      emailPembeli: "member@example.test",
      namaPembeli: "  Nama Member  ",
    });

    expect(JSON.parse(String(ambil.mock.calls[0][1]?.body))).toMatchObject({
      customer_name: "Nama Member",
      customer_email: "member@example.test",
      description: NOMOR_TOP_UP,
      redirect_url: `https://toko.uji.example/akun/top-up/${NOMOR_TOP_UP}`,
    });
  });

  it("menolak email yang belum sah sebelum memanggil penyedia", async () => {
    const { adaptor, ambil } = siapkan(tagihanBaru);

    await expect(
      adaptor.buatQris({ ...MASUKAN, emailPembeli: "tidak-sah" }),
    ).rejects.toThrow("Email Pembeli belum sah");
    expect(ambil).not.toHaveBeenCalled();
  });

  it("menolak rujukan pembuatan yang bukan Nomor Pesanan atau Nomor Top up", async () => {
    const { adaptor, ambil } = siapkan(tagihanBaru);

    await expect(
      adaptor.buatQris({
        ...MASUKAN,
        emailPembeli: "member@example.test",
        paymentReference: "https://toko.uji.example/pesanan/tautan-pribadi",
      }),
    ).rejects.toThrow("Nomor Pesanan atau Nomor Top up tidak sah");
    expect(ambil).not.toHaveBeenCalled();
  });
});

describe("Adaptor Saya Bayar membaca status QRIS", () => {
  it("mengemas dan membaca ID tagihan yang mempunyai prefiks Saya Bayar", () => {
    expect(rujukanQrisSayaBayar(ID_TAGIHAN)).toBe(RUJUKAN_TAGIHAN);
    expect(idTagihanSayaBayar(RUJUKAN_TAGIHAN)).toBe(ID_TAGIHAN);
    expect(idTagihanSayaBayar(ID_TAGIHAN)).toBeNull();
    expect(idTagihanSayaBayar("sayabayar:../alamat-lain")).toBeNull();
  });

  it("tidak membaca rujukan lama atau tidak sah ke Saya Bayar", async () => {
    const { adaptor, ambil } = siapkan(() => Response.error());

    await expect(adaptor.cekStatusQris(ID_TAGIHAN)).resolves.toEqual({
      paymentStatus: "pending",
    });
    await expect(
      adaptor.cekStatusQris("sayabayar:../alamat-lain"),
    ).resolves.toEqual({ paymentStatus: "pending" });
    expect(ambil).not.toHaveBeenCalled();
  });

  it("membaca status user_confirmed sebagai pending dengan GET saja", async () => {
    const { adaptor, ambil } = siapkan(() =>
      Response.json({ data: { status: "user_confirmed", amount: 10_000 } }),
    );

    await expect(adaptor.cekStatusQris(RUJUKAN_TAGIHAN)).resolves.toEqual({
      paymentStatus: "pending",
    });
    expect(ambil).toHaveBeenCalledExactlyOnceWith(
      `${ALAMAT_DASAR}/invoices/${ID_TAGIHAN}`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it.each(["expired", "cancelled"])(
    "membaca status %s tanpa mencatat Nominal diterima",
    async (status) => {
      const { adaptor } = siapkan(() =>
        Response.json({ data: { status, amount: 10_000 } }),
      );

      await expect(adaptor.cekStatusQris(RUJUKAN_TAGIHAN)).resolves.toEqual({
        paymentStatus: status,
      });
    },
  );

  it("memakai amount dari catatan pertama dengan match_status matched pada tagihan paid", async () => {
    const { adaptor } = siapkan(() =>
      Response.json({
        data: {
          status: "paid",
          paid_at: "2026-12-01T12:06:00+07:00",
          amount: 10_000,
          amount_unique: null,
          amount_to_pay: 10_123,
          unique_code: 123,
          transactions: [
            { match_status: "unmatched", amount: 10_111 },
            { match_status: "matched", amount: 10_057 },
            { match_status: "matched", amount: 10_191 },
          ],
        },
      }),
    );

    await expect(adaptor.cekStatusQris(RUJUKAN_TAGIHAN)).resolves.toEqual({
      paymentStatus: "paid",
      amount: 10_057,
      paidAt: new Date("2026-12-01T05:06:00Z"),
    });
  });

  it("memakai nominal pokok bila Saya Bayar tidak mengirim sumber lain atau Kode unik", async () => {
    const { adaptor } = siapkan(() =>
      Response.json({
        data: {
          status: "paid",
          paid_at: "2026-12-01T12:06:00+07:00",
          amount: 10_000,
        },
      }),
    );

    await expect(adaptor.cekStatusQris(RUJUKAN_TAGIHAN)).resolves.toEqual({
      paymentStatus: "paid",
      amount: 10_000,
      paidAt: new Date("2026-12-01T05:06:00Z"),
    });
  });

  it("tidak menghubungi penyedia saat pembatalan lokal", async () => {
    const { adaptor, ambil } = siapkan(() => Response.error());

    await expect(
      adaptor.batalkanQris(RUJUKAN_TAGIHAN),
    ).resolves.toBeUndefined();
    expect(ambil).not.toHaveBeenCalled();
  });
});
