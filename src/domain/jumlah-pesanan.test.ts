import { describe, expect, it } from "vitest";

import {
  batasiJumlahPesanan,
  batasJumlahPesanan,
  hargaPerItemStok,
  hargaPesanan,
  periksaJumlahPesanan,
} from "./jumlah-pesanan";

describe("jumlah Pesanan", () => {
  it.each([0, -1, 1.5, Infinity, NaN, 9_007_199_254_740_992])(
    "menolak jumlah tidak sah %s",
    (jumlah) => {
      expect(periksaJumlahPesanan(jumlah, 7)).toEqual({
        hasil: "jumlah-tidak-sah",
      });
    },
  );

  it("membatasi pilihan menurut Stok Varian dan Sisa jatah bila ada", () => {
    expect(batasiJumlahPesanan(9, batasJumlahPesanan(7))).toBe(7);
    expect(batasiJumlahPesanan(9, batasJumlahPesanan(7, 3))).toBe(3);
    expect(batasiJumlahPesanan(9, batasJumlahPesanan(2, 3))).toBe(2);
    expect(batasiJumlahPesanan(9, batasJumlahPesanan(7, 0))).toBe(0);
  });

  it("menghitung nilai Pesanan dari Harga jual atau Harga modal setiap Item stok", () => {
    expect(hargaPesanan(50_000, 3)).toBe(150_000);
    expect(hargaPesanan(35_000, 3)).toBe(105_000);
    expect(hargaPesanan(null, 3)).toBeNull();
    expect(hargaPerItemStok(150_000, 3)).toBe(50_000);
  });
});
