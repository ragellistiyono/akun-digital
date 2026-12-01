import { afterEach, describe, expect, it, vi } from "vitest";

import { jalankanPekerjaanLatar } from "@/server/pekerjaan-latar";

import { register } from "./instrumentation";

// Pekerja latar pg-boss tidak dijalankan di proses test, karena pekerja itu akan memproses pekerjaan di
// database app_test yang dipakai bersama test lain. Yang diperiksa hanya apakah register() menjalankannya.
vi.mock("@/server/pekerjaan-latar", () => ({
  jalankanPekerjaanLatar: vi.fn(async () => {}),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(jalankanPekerjaanLatar).mockClear();
});

describe("register, saat server dimulai", () => {
  it("menolak mulai bila kunci Saya Bayar belum diisi, sebelum pekerja latar berjalan", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("SAYABAYAR_MODE", "sungguhan");
    vi.stubEnv("SAYABAYAR_BASE_URL", "https://sayabayar.uji.example/v1");
    vi.stubEnv("SAYABAYAR_API_KEY", "");

    await expect(register()).rejects.toThrow(/SAYABAYAR_API_KEY/);
    expect(jalankanPekerjaanLatar).not.toHaveBeenCalled();
  });

  it("dengan Saya Bayar tiruan, server mulai dan pekerja latar dijalankan", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("SAYABAYAR_MODE", "tiruan");

    await register();

    expect(jalankanPekerjaanLatar).toHaveBeenCalledOnce();
  });
});
