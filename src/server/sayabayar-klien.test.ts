import { describe, expect, it, vi } from "vitest";

import { buatKlienSayaBayar, GalatSayaBayar } from "./sayabayar-klien";

// Contoh sintetis untuk kontrak dari lampiran. Test ini tidak menggunakan API hidup.
const ALAMAT_DASAR = "https://saya-bayar.example/v1/";
const ID_TAGIHAN = "550e8400-e29b-41d4-a716-446655440000";
const KUNCI_UJI = "kunci-uji-ini-bukan-kunci-asli";
const RAHASIA_UJI = "rahasia/uji:tidak-asli";
const TEKS_QRIS_UJI = "0002010102126304ABCD";
const MASUKAN = {
  namaPembeli: "Pembeli Contoh",
  emailPembeli: "pembeli@example.test",
  nominal: 10_000,
  deskripsi: "Pesanan MIWE-7K3P9Q",
  alamatKembali: "https://toko.example/riwayat",
};

const DATA_TAGIHAN = {
  id: ID_TAGIHAN,
  invoice_number: "SAYA-BAYAR-123",
  amount: 10_000,
  amount_to_pay: 10_156,
  unique_code: 156,
  payment_url: "https://saya-bayar.example/bayar/sb-123",
  status: "pending",
  expired_at: "2026-12-01T09:15:00+07:00",
  payment_channel: {
    qris_string: TEKS_QRIS_UJI,
    amount_to_pay: 10_157,
    unique_code: 157,
    expired_at: "2026-12-01T09:16:00+07:00",
  },
};

function siapkan(jawab: () => Response | Promise<Response>) {
  const ambil = vi.fn<typeof fetch>(async () => jawab());
  const catatGalat = vi.fn();
  const klien = buatKlienSayaBayar({
    alamatDasar: ALAMAT_DASAR,
    kunciApi: KUNCI_UJI,
    rahasiaWebhook: RAHASIA_UJI,
    fetch: ambil,
    catatGalat,
  });
  return { klien, ambil, catatGalat };
}

describe("Saya Bayar membuat tagihan QRIS", () => {
  it("memakai jalur berversi satu kali, header wajib, QRIS saja, dan isian Pembeli", async () => {
    const { klien, ambil } = siapkan(() =>
      Response.json({ data: DATA_TAGIHAN }, { status: 201 }),
    );

    await expect(klien.buatTagihan(MASUKAN)).resolves.toEqual({
      id: ID_TAGIHAN,
      nomorTagihan: "SAYA-BAYAR-123",
      nominal: 10_000,
      totalBayar: 10_156,
      kodeUnik: 156,
      alamatPembayaran: "https://saya-bayar.example/bayar/sb-123",
      status: "pending",
      kedaluwarsaPada: new Date("2026-12-01T02:15:00Z"),
      teksQris: TEKS_QRIS_UJI,
    });

    expect(ambil).toHaveBeenCalledOnce();
    const [alamat, permintaan] = ambil.mock.calls[0];
    expect(alamat).toBe("https://saya-bayar.example/v1/invoices");
    expect(permintaan).toMatchObject({ method: "POST", redirect: "manual" });
    expect(permintaan?.signal).toBeInstanceOf(AbortSignal);
    const kepala = new Headers(permintaan?.headers);
    expect(kepala.get("X-API-Key")).toBe(KUNCI_UJI);
    expect(kepala.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(permintaan?.body))).toEqual({
      customer_name: "Pembeli Contoh",
      customer_email: "pembeli@example.test",
      amount: 10_000,
      description: "Pesanan MIWE-7K3P9Q",
      channel_preference: "client",
      payment_method: "qris",
      redirect_url: "https://toko.example/riwayat",
    });
    expect(JSON.stringify(permintaan)).not.toContain(RAHASIA_UJI);
  });

  it("memakai preferensi kanal dari konfigurasi", async () => {
    const ambil = vi.fn<typeof fetch>(async () =>
      Response.json({ data: DATA_TAGIHAN }, { status: 201 }),
    );
    const klien = buatKlienSayaBayar({
      alamatDasar: ALAMAT_DASAR,
      kunciApi: KUNCI_UJI,
      rahasiaWebhook: RAHASIA_UJI,
      preferensiKanal: "kanal-uji",
      fetch: ambil,
    });

    await klien.buatTagihan(MASUKAN);

    expect(JSON.parse(String(ambil.mock.calls[0][1]?.body))).toMatchObject({
      channel_preference: "kanal-uji",
    });
  });

  it("mengambil Total bayar, Kode unik, dan kedaluwarsa dari kanal saat bagian utama kosong", async () => {
    const { klien } = siapkan(() =>
      Response.json(
        {
          data: {
            ...DATA_TAGIHAN,
            amount_to_pay: null,
            unique_code: undefined,
            expired_at: null,
          },
        },
        { status: 201 },
      ),
    );

    await expect(klien.buatTagihan(MASUKAN)).resolves.toMatchObject({
      totalBayar: 10_157,
      kodeUnik: 157,
      kedaluwarsaPada: new Date("2026-12-01T02:16:00Z"),
    });
  });

  it.each([
    { totalDariKanal: undefined, totalHarapan: 10_000, kodeHarapan: 0 },
    { totalDariKanal: 10_131, totalHarapan: 10_131, kodeHarapan: 131 },
    { totalDariKanal: 9_900, totalHarapan: 9_900, kodeHarapan: 0 },
  ])(
    "mengisi nilai pengganti saat Total bayar atau Kode unik kosong ($totalHarapan, $kodeHarapan)",
    async ({ totalDariKanal, totalHarapan, kodeHarapan }) => {
      const { klien } = siapkan(() =>
        Response.json(
          {
            data: {
              ...DATA_TAGIHAN,
              amount_to_pay: undefined,
              unique_code: null,
              payment_channel: {
                qris_string: TEKS_QRIS_UJI,
                amount_to_pay: totalDariKanal,
              },
            },
          },
          { status: 201 },
        ),
      );

      await expect(klien.buatTagihan(MASUKAN)).resolves.toMatchObject({
        totalBayar: totalHarapan,
        kodeUnik: kodeHarapan,
      });
    },
  );

  it("menolak jawaban pembuatan selain 201, walaupun isi jawabannya sah", async () => {
    const { klien, catatGalat } = siapkan(() =>
      Response.json({ data: DATA_TAGIHAN }, { status: 200 }),
    );

    await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
      statusHttp: 200,
    });
    expect(catatGalat).toHaveBeenCalledWith(
      expect.objectContaining({ jenis: "http", statusHttp: 200 }),
    );
  });

  it("menolak jawaban 201 yang tidak membawa waktu kedaluwarsa tanpa mencetak isinya", async () => {
    const { klien, catatGalat } = siapkan(() =>
      Response.json(
        {
          data: {
            ...DATA_TAGIHAN,
            expired_at: null,
            payment_channel: { qris_string: TEKS_QRIS_UJI },
          },
          meta: { request_id: "permintaan-uji-201" },
        },
        { status: 201 },
      ),
    );

    await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
      statusHttp: 201,
    });
    expect(catatGalat).toHaveBeenCalledWith(
      expect.objectContaining({
        jenis: "jawaban-tidak-sah",
        statusHttp: 201,
        pesan: null,
        idPermintaan: "permintaan-uji-201",
      }),
    );
  });

  it("menolak pecahan Rupiah sebelum membuat permintaan", async () => {
    const { klien, ambil } = siapkan(() => Response.error());

    await expect(
      klien.buatTagihan({ ...MASUKAN, nominal: 10_000.5 }),
    ).rejects.toBeInstanceOf(GalatSayaBayar);
    expect(ambil).not.toHaveBeenCalled();
  });
});

describe("Saya Bayar membaca dan meminta konfirmasi tagihan", () => {
  it("membaca tagihan paid lewat GET tanpa menentukan arti amount_unique", async () => {
    const { klien, ambil } = siapkan(() =>
      Response.json({
        data: {
          status: "paid",
          paid_at: "2026-12-01T09:05:00+07:00",
          amount: 10_000,
          amount_unique: 10_156,
          amount_to_pay: 10_157,
          unique_code: 156,
          transactions: [{ match_status: "matched", amount: 10_155 }],
          payment_channel: { qris_string: TEKS_QRIS_UJI },
        },
      }),
    );

    await expect(klien.bacaTagihan(ID_TAGIHAN)).resolves.toEqual({
      status: "paid",
      dibayarPada: new Date("2026-12-01T02:05:00Z"),
      nominal: 10_000,
      nominalUnikApi: 10_156,
      totalBayar: 10_157,
      kodeUnik: 156,
      catatanPembayaran: [{ statusPemadanan: "matched", nominal: 10_155 }],
      teksQris: TEKS_QRIS_UJI,
    });
    expect(ambil).toHaveBeenCalledWith(
      `https://saya-bayar.example/v1/invoices/${ID_TAGIHAN}`,
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
  });

  it("menyimpan user_confirmed secara terpisah dari paid tanpa waktu bayar", async () => {
    const { klien } = siapkan(() =>
      Response.json({
        data: { status: "user_confirmed", amount: 10_000, paid_at: null },
      }),
    );

    await expect(klien.bacaTagihan(ID_TAGIHAN)).resolves.toEqual({
      status: "user_confirmed",
      dibayarPada: null,
      nominal: 10_000,
      nominalUnikApi: null,
      totalBayar: null,
      kodeUnik: null,
      catatanPembayaran: [],
      teksQris: null,
    });
  });

  it("menolak paid tanpa waktu bayar", async () => {
    const { klien } = siapkan(() =>
      Response.json({
        data: { status: "paid", amount: 10_000, paid_at: null },
      }),
    );

    await expect(klien.bacaTagihan(ID_TAGIHAN)).rejects.toBeInstanceOf(
      GalatSayaBayar,
    );
  });

  it("mengirim POST konfirmasi dan tidak mewajibkan isi jawaban yang tidak ditetapkan kontrak", async () => {
    const { klien, ambil } = siapkan(() => new Response(null, { status: 204 }));

    await expect(klien.konfirmasiTagihan(ID_TAGIHAN)).resolves.toBeUndefined();
    expect(ambil).toHaveBeenCalledWith(
      `https://saya-bayar.example/v1/invoices/${ID_TAGIHAN}/confirm`,
      expect.objectContaining({ method: "POST", redirect: "manual" }),
    );
  });

  it("menolak referensi yang dapat mengubah jalur permintaan", async () => {
    const { klien, ambil } = siapkan(() => Response.error());

    await expect(klien.bacaTagihan("../alamat-lain")).rejects.toBeInstanceOf(
      GalatSayaBayar,
    );
    expect(ambil).not.toHaveBeenCalled();
  });
});

describe("Saya Bayar mencatat galat tanpa membocorkan rahasia", () => {
  it.each([401, 422, 429, 503])(
    "mencatat kode HTTP %s dan rincian galat terstruktur",
    async (status) => {
      const { klien, catatGalat } = siapkan(() =>
        Response.json(
          {
            error: { code: "GALAT_UJI", message: "Pesan penyedia tiruan." },
            meta: { request_id: "permintaan-uji-123" },
            bagianLain: "Tidak boleh masuk ke log.",
          },
          { status },
        ),
      );

      await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
        name: "GalatSayaBayar",
        statusHttp: status,
      });
      expect(catatGalat).toHaveBeenCalledExactlyOnceWith({
        tindakan: "membuat QRIS",
        jenis: "http",
        statusHttp: status,
        kode: "GALAT_UJI",
        pesan: "Pesan penyedia tiruan.",
        idPermintaan: "permintaan-uji-123",
      });
    },
  );

  it("menyaring rahasia yang dipantulkan di semua field yang dicatat", async () => {
    const { klien, catatGalat } = siapkan(() =>
      Response.json(
        {
          error: {
            code: KUNCI_UJI,
            message: `Isian ${KUNCI_UJI}\n${encodeURIComponent(RAHASIA_UJI)}`,
          },
          meta: { request_id: RAHASIA_UJI },
        },
        { status: 422 },
      ),
    );

    await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
      message:
        "Saya Bayar menolak isian saat membuat QRIS. Periksa isian dan catatan server sebelum mencoba lagi.",
    });
    expect(catatGalat).toHaveBeenCalledWith(
      expect.objectContaining({
        kode: "[disamarkan]",
        pesan: "[disamarkan]",
        idPermintaan: "[disamarkan]",
      }),
    );
  });

  it("menyaring bentuk base64 dan heksadesimal dari rahasia tiruan", async () => {
    const { klien, catatGalat } = siapkan(() =>
      Response.json(
        {
          error: {
            code: Buffer.from(KUNCI_UJI).toString("base64url"),
            message: "Isian " + Buffer.from(RAHASIA_UJI).toString("hex"),
          },
          meta: { request_id: "00000000-0000-4000-8000-000000000002" },
        },
        { status: 422 },
      ),
    );
    await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
      statusHttp: 422,
    });
    expect(catatGalat).toHaveBeenCalledWith(
      expect.objectContaining({
        kode: "[disamarkan]",
        pesan: "Isian [disamarkan]",
        idPermintaan: "00000000-0000-4000-8000-000000000002",
      }),
    );
  });

  it("tidak menulis pelolosan Unicode dan potongan data yang tidak jelas", async () => {
    const { klien, catatGalat } = siapkan(() =>
      Response.json(
        {
          error: {
            code: "GALAT_UJI",
            message: Array.from(
              RAHASIA_UJI,
              (huruf) =>
                "\\u" + huruf.charCodeAt(0).toString(16).padStart(4, "0"),
            ).join(""),
          },
          meta: {
            request_id: Buffer.from("uji " + KUNCI_UJI).toString("base64"),
          },
        },
        { status: 422 },
      ),
    );
    await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
      statusHttp: 422,
    });
    expect(catatGalat).toHaveBeenCalledWith(
      expect.objectContaining({
        pesan: "[disamarkan]",
        idPermintaan: "[disamarkan]",
      }),
    );
  });

  it("tidak mengikuti pengalihan HTTP dan tidak mencatat lokasi atau isi jawabannya", async () => {
    const { klien, ambil, catatGalat } = siapkan(
      () =>
        new Response(RAHASIA_UJI, {
          status: 302,
          headers: { Location: "https://alamat-lain.example/" },
        }),
    );

    await expect(klien.buatTagihan(MASUKAN)).rejects.toMatchObject({
      statusHttp: 302,
    });
    expect(ambil).toHaveBeenCalledExactlyOnceWith(
      "https://saya-bayar.example/v1/invoices",
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(catatGalat).toHaveBeenCalledWith(
      expect.objectContaining({ statusHttp: 302, pesan: null }),
    );
    expect(JSON.stringify(catatGalat.mock.calls)).not.toContain("alamat-lain");
  });

  it.each([
    { nama: "Error", jenis: "jaringan" },
    { nama: "TimeoutError", jenis: "waktu-habis" },
  ])(
    "mencatat gangguan $jenis tanpa penyebab mentah",
    async ({ nama, jenis }) => {
      const { klien, catatGalat } = siapkan(() => {
        throw new DOMException(`Gangguan yang menyebut ${KUNCI_UJI}.`, nama);
      });

      await expect(klien.buatTagihan(MASUKAN)).rejects.not.toThrow(KUNCI_UJI);
      expect(catatGalat).toHaveBeenCalledExactlyOnceWith({
        tindakan: "membuat QRIS",
        jenis,
        statusHttp: null,
        kode: null,
        pesan: null,
        idPermintaan: null,
      });
    },
  );

  it("menolak alamat API yang menaruh kredensial di URL", () => {
    expect(() =>
      buatKlienSayaBayar({
        alamatDasar: "https://nama:kunci-di-url@saya-bayar.example/v1",
        kunciApi: KUNCI_UJI,
        rahasiaWebhook: RAHASIA_UJI,
      }),
    ).toThrow("Alamat API Saya Bayar tidak sah");
  });

  it("menolak klien tanpa rahasia webhook agar penyaringan tidak timpang", () => {
    expect(() =>
      buatKlienSayaBayar({
        alamatDasar: ALAMAT_DASAR,
        kunciApi: KUNCI_UJI,
        rahasiaWebhook: "",
      }),
    ).toThrow("Setelan kunci Saya Bayar belum lengkap");
  });
});
