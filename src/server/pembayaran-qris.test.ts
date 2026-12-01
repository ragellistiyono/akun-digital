import { afterEach, describe, expect, it, vi } from "vitest";

import {
  periksaKonfigurasiSayaBayar,
  picuPembayaranTiruan,
  pembayaranQrisAktif,
} from "./pembayaran-qris";
import { sayaBayarTiruan } from "./sayabayar-tiruan";
import { rujukanQrisSayaBayar } from "./rujukan-sayabayar";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ALAMAT_DASAR = "https://saya-bayar.uji.example/v1";
const KUNCI_UJI = "kunci-uji-bukan-asli";
const ID_TAGIHAN = "550e8400-e29b-41d4-a716-446655440000";

function isiSayaBayarSungguhan(nilai: Record<string, string> = {}) {
  for (const [nama, isi] of Object.entries({
    SAYABAYAR_MODE: "sungguhan",
    SAYABAYAR_BASE_URL: ALAMAT_DASAR,
    SAYABAYAR_API_KEY: KUNCI_UJI,
    SAYABAYAR_WEBHOOK_SECRET: "rahasia-webhook-uji-bukan-asli",
    APP_URL: "https://miwe.uji.example",
    ...nilai,
  })) {
    vi.stubEnv(nama, isi);
  }
}

describe("Pemilihan adaptor QRIS", () => {
  it("memakai adaptor tiruan hanya bila dipilih secara eksplisit", () => {
    vi.stubEnv("SAYABAYAR_MODE", "tiruan");
    expect(pembayaranQrisAktif()).toBe(sayaBayarTiruan);
  });

  it("menolak mode kosong atau tidak dikenal sebelum membuat QRIS", () => {
    vi.stubEnv("SAYABAYAR_MODE", "");
    expect(() => pembayaranQrisAktif()).toThrow(/SAYABAYAR_MODE/);
    vi.stubEnv("SAYABAYAR_MODE", "produksi");
    expect(() => pembayaranQrisAktif()).toThrow(/SAYABAYAR_MODE/);
  });

  it("memakai alamat dan header Saya Bayar untuk membaca rujukan baru", async () => {
    isiSayaBayarSungguhan();
    const ambil = vi.fn<typeof fetch>(async () =>
      Response.json({ data: { status: "pending", amount: 50_123 } }),
    );
    vi.stubGlobal("fetch", ambil);

    const status = await pembayaranQrisAktif().cekStatusQris(
      rujukanQrisSayaBayar(ID_TAGIHAN),
    );
    expect(status).toEqual({ paymentStatus: "pending" });
    expect(ambil).toHaveBeenCalledOnce();
    const [alamat, permintaan] = ambil.mock.calls[0];
    expect(alamat).toBe(`${ALAMAT_DASAR}/invoices/${ID_TAGIHAN}`);
    expect(new Headers(permintaan?.headers).get("X-API-Key")).toBe(KUNCI_UJI);
  });

  it("tidak meneruskan rujukan penyedia lama ke Saya Bayar", async () => {
    isiSayaBayarSungguhan();
    const ambil = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", ambil);

    await expect(
      pembayaranQrisAktif().cekStatusQris(ID_TAGIHAN),
    ).resolves.toEqual({
      paymentStatus: "pending",
    });
    expect(ambil).not.toHaveBeenCalled();
  });

  it("tidak mengaktifkan pemicu tiruan pada mode sungguhan", () => {
    vi.stubEnv("SAYABAYAR_MODE", "sungguhan");
    expect(
      picuPembayaranTiruan({ qrisId: ID_TAGIHAN, amount: 10_000 }),
    ).toEqual({ hasil: "tidak-aktif" });
  });
});

describe("Periksa setelan Saya Bayar saat mulai", () => {
  it("tidak memanggil penyedia untuk setelan sungguhan yang lengkap", () => {
    isiSayaBayarSungguhan();
    const ambil = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", ambil);
    expect(() => periksaKonfigurasiSayaBayar()).not.toThrow();
    expect(ambil).not.toHaveBeenCalled();
  });

  it.each([
    "SAYABAYAR_API_KEY",
    "SAYABAYAR_WEBHOOK_SECRET",
    "SAYABAYAR_BASE_URL",
  ])("menolak %s yang kosong untuk mode sungguhan", (nama) => {
    isiSayaBayarSungguhan({ [nama]: " " });
    expect(() => periksaKonfigurasiSayaBayar()).toThrow(nama);
    expect(() => pembayaranQrisAktif()).toThrow(nama);
  });

  it("menolak alamat API sungguhan yang memakai HTTP", () => {
    isiSayaBayarSungguhan({ SAYABAYAR_BASE_URL: "http://uji.example/v1" });
    expect(() => periksaKonfigurasiSayaBayar()).toThrow(/SAYABAYAR_BASE_URL/);
  });

  it("menolak APP_URL sungguhan yang tidak dapat dipakai untuk pengalihan", () => {
    isiSayaBayarSungguhan({ APP_URL: "" });
    expect(() => periksaKonfigurasiSayaBayar()).toThrow(/APP_URL/);
  });

  it("tidak memakai tiruan saat mode kosong di produksi", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SAYABAYAR_MODE", "");
    expect(() => periksaKonfigurasiSayaBayar()).toThrow(/SAYABAYAR_MODE/);
  });

  it("mode tiruan eksplisit untuk tes tidak membutuhkan kunci", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SAYABAYAR_MODE", "tiruan");
    vi.stubEnv("SAYABAYAR_API_KEY", "");
    vi.stubEnv("SAYABAYAR_WEBHOOK_SECRET", "");
    vi.stubEnv("SAYABAYAR_BASE_URL", "");
    expect(() => periksaKonfigurasiSayaBayar()).not.toThrow();
  });
});
