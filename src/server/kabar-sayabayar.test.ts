import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { bacaKabarSayaBayar } from "./kabar-sayabayar";

describe("pembacaan kabar Saya Bayar", () => {
  const rahasia = "rahasia-contoh-khusus-uji";
  const idTagihan = "00000000-0000-4000-8000-000000000001";
  const nomorTagihan = "SB-UJI-1";

  const tandaTangani = (isi: string) =>
    createHmac("sha256", rahasia).update(isi, "utf8").digest("hex");

  const baca = (isiMentah: string) =>
    bacaKabarSayaBayar({
      isiMentah,
      tandaTangan: tandaTangani(isiMentah),
      rahasia,
    });

  it.each([
    ["invoice.paid", "paid"],
    ["invoice.expired", "expired"],
    ["invoice.cancelled", "cancelled"],
  ])("menerima rujukan untuk %s", (event, status) => {
    const isi = JSON.stringify({
      event,
      data: {
        invoice_id: idTagihan,
        invoice_number: nomorTagihan,
        status,
        amount: 12_000,
        amount_unique: 12_123,
      },
      timestamp: "2026-12-01T08:00:00.000Z",
    });
    expect(baca(isi)).toEqual({
      hasil: "sah",
      jenis: event,
      idTagihan,
      nomorTagihan,
    });
  });

  it("tidak membaca JSON bila tanda tangan tidak sah", () => {
    const isiMentah = "{";
    expect(
      bacaKabarSayaBayar({
        isiMentah,
        tandaTangan: tandaTangani("{}"),
        rahasia,
      }),
    ).toEqual({ hasil: "tanda-tangan-tidak-sah" });
  });

  it("menolak isi yang bukan JSON meskipun tanda tangannya sah", () => {
    expect(baca("{")).toEqual({ hasil: "isi-tidak-sah" });
  });

  it("menolak jenis dan status yang tidak cocok", () => {
    expect(
      baca(
        JSON.stringify({
          event: "invoice.paid",
          data: { invoice_id: idTagihan, status: "pending" },
        }),
      ),
    ).toEqual({ hasil: "isi-tidak-sah" });
  });

  it("tidak menyamakan nomor tagihan dengan ID tagihan yang hilang", () => {
    expect(
      baca(
        JSON.stringify({
          event: "invoice.paid",
          data: { invoice_number: nomorTagihan, status: "paid" },
        }),
      ),
    ).toEqual({ hasil: "isi-tidak-sah" });
  });

  it("mengabaikan jenis kabar yang bukan perubahan status akhir", () => {
    expect(
      baca(JSON.stringify({ event: "invoice.created", data: {} })),
    ).toEqual({ hasil: "diabaikan" });
  });
});
