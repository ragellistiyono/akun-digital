import { describe, expect, it } from "vitest";

import { tandaTanganSayaBayarSah } from "./tanda-tangan-sayabayar";

describe("tanda tangan Saya Bayar", () => {
  // Vektor HMAC-SHA256 RFC 4231, kasus uji 1. Bukan rahasia sebuah penyedia.
  const isi = "Hi There";
  const rahasia = "\x0b".repeat(20);
  const tandaTangan =
    "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7";

  it("menerima tanda tangan yang cocok dengan isi mentah", () => {
    expect(tandaTanganSayaBayarSah(isi, tandaTangan, rahasia)).toBe(true);
  });

  it("menolak tanda tangan salah meski panjangnya sama", () => {
    expect(
      tandaTanganSayaBayarSah(isi, `a${tandaTangan.slice(1)}`, rahasia),
    ).toBe(false);
  });

  it("menolak panjang berbeda tanpa melempar galat", () => {
    expect(tandaTanganSayaBayarSah(isi, tandaTangan.slice(1), rahasia)).toBe(
      false,
    );
  });

  it.each([null, ""])("menolak header kosong (%s)", (header) => {
    expect(tandaTanganSayaBayarSah(isi, header, rahasia)).toBe(false);
  });

  it("menolak perubahan akhir baris pada isi mentah", () => {
    expect(tandaTanganSayaBayarSah(`${isi}\n`, tandaTangan, rahasia)).toBe(
      false,
    );
  });

  it("menolak verifikasi bila rahasia belum diisi", () => {
    expect(tandaTanganSayaBayarSah(isi, tandaTangan, "")).toBe(false);
  });
});
