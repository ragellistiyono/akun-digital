import { describe, expect, it } from "vitest";

import { nominalDiterimaSayaBayar } from "./nominal-diterima-sayabayar";

const TANPA_SUMBER = {
  nominalUnikApi: null,
  catatanPembayaran: [],
  totalBayar: null,
  nominal: 10_000,
  kodeUnik: null,
};

describe("Nominal diterima dari Saya Bayar", () => {
  it("mendahulukan amount_unique walaupun ada sumber lain", () => {
    expect(
      nominalDiterimaSayaBayar({
        ...TANPA_SUMBER,
        nominalUnikApi: 10_061,
        catatanPembayaran: [{ statusPemadanan: "matched", nominal: 10_082 }],
        totalBayar: 10_093,
        kodeUnik: 104,
      }),
    ).toEqual({ nominalDiterima: 10_061, sumber: "nominal-unik-api" });
  });

  it("memakai catatan pertama yang sudah cocok dan mengabaikan catatan lain", () => {
    expect(
      nominalDiterimaSayaBayar({
        ...TANPA_SUMBER,
        catatanPembayaran: [
          { statusPemadanan: "pending", nominal: 10_071 },
          { statusPemadanan: "matched", nominal: null },
          { statusPemadanan: "matched", nominal: 10_082 },
          { statusPemadanan: "matched", nominal: 10_099 },
        ],
        totalBayar: 10_093,
        kodeUnik: 104,
      }),
    ).toEqual({ nominalDiterima: 10_082, sumber: "pembayaran-cocok" });
  });

  it("memakai amount_to_pay ketika tidak ada catatan yang cocok", () => {
    expect(
      nominalDiterimaSayaBayar({
        ...TANPA_SUMBER,
        catatanPembayaran: [{ statusPemadanan: "pending", nominal: 10_071 }],
        totalBayar: 10_093,
        kodeUnik: 104,
      }),
    ).toEqual({ nominalDiterima: 10_093, sumber: "total-bayar" });
  });

  it("memakai nominal ditambah Kode unik hanya setelah sumber lain kosong", () => {
    expect(
      nominalDiterimaSayaBayar({ ...TANPA_SUMBER, kodeUnik: 104 }),
    ).toEqual({ nominalDiterima: 10_104, sumber: "nominal-dan-kode-unik" });
  });

  it("tidak mengganti angka 0 yang dilaporkan dengan jumlah yang diharapkan", () => {
    expect(
      nominalDiterimaSayaBayar({
        ...TANPA_SUMBER,
        nominalUnikApi: 0,
        totalBayar: 10_093,
      }),
    ).toEqual({ nominalDiterima: 0, sumber: "nominal-unik-api" });
  });

  it("memakai nominal pokok ketika Kode unik dan sumber lain tidak ada", () => {
    expect(nominalDiterimaSayaBayar(TANPA_SUMBER)).toEqual({
      nominalDiterima: 10_000,
      sumber: "nominal-dan-kode-unik",
    });
  });

  it("menolak hasil yang bukan rupiah bulat aman", () => {
    expect(
      nominalDiterimaSayaBayar({
        ...TANPA_SUMBER,
        nominal: Number.MAX_SAFE_INTEGER,
        kodeUnik: 1,
      }),
    ).toEqual({ nominalDiterima: null, sumber: null });
  });
});
