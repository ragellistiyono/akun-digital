import { describe, expect, it } from "vitest";

import golden from "../../tests/golden/batas-per-member.json";
import goldenIsian from "../../tests/golden/isian-batas-per-member.json";
import type { Metode } from "./bayar-saldo";
import {
  hasilAmbilGratis,
  keteranganProdukGratis,
  periksaBatasPerMember,
  periodeJatahHarian,
  sisaJatah,
} from "./produk-gratis";

type KasusGolden = (typeof golden.kasus)[number];
const PESAN_HABIS =
  "Batas pengambilan akun gratis hari ini sudah habis (expired). Silakan tunggu reset berikutnya pada jam 07:00 WIB.";

const periode = {
  mulai: new Date("2026-11-27T00:00:00Z"),
  sebelum: new Date("2026-11-28T00:00:00Z"),
};

/** Input golden dengan Metode sebagai tipe Metode. */
const inputGolden = ({ pesanan, ...lainnya }: KasusGolden["input"]) => ({
  ...lainnya,
  periode,
  pesanan: pesanan.map((p) => ({
    ...p,
    metode: p.metode as Metode,
    jumlah: 1,
    waktuBayar: new Date("2026-11-27T10:00:00+07:00"),
  })),
});

// PRD §16.2, §16.3: jatah terpakai, Sisa jatah, dan pesan jatah habis seorang Member untuk satu Produk gratis.
describe("sisaJatah", () => {
  it.each(golden.kasus)("$nama", ({ input, output }) => {
    const hasil = sisaJatah(inputGolden(input));

    expect({
      jatahTerpakai: hasil.jatahTerpakai,
      sisaJatah: hasil.sisaJatah,
      bolehAmbil: hasil.sisaJatah > 0,
      teksJatah: hasil.teksJatah,
      pesanJatahHabis: hasil.pesanJatahHabis,
    }).toEqual({
      ...output,
      pesanJatahHabis: output.bolehAmbil ? null : PESAN_HABIS,
    });
  });

  it("membawa Batas per Member dan Pesanan gratis yang dihitung sebagai bahan hitungnya", () => {
    const kasus = golden.kasus.find(
      (k) => k.nama === "Contoh PRD: 4 dari 5, dari dua Varian",
    );
    if (!kasus) throw new Error("Kasus golden tidak ditemukan.");

    const hasil = sisaJatah(inputGolden(kasus.input));

    expect(hasil.batasPerMember).toBe(5);
    expect(hasil.dihitung.map((p) => p.varian)).toEqual([
      "Varian A",
      "Varian A",
      "Varian A",
      "Varian B",
    ]);
  });
});

describe("periodeJatahHarian", () => {
  it.each([
    [
      "2026-11-27T06:59:00+07:00",
      "2026-11-26T00:00:00.000Z",
      "2026-11-27T00:00:00.000Z",
    ],
    [
      "2026-11-27T06:59:59.999+07:00",
      "2026-11-26T00:00:00.000Z",
      "2026-11-27T00:00:00.000Z",
    ],
    [
      "2026-11-27T07:00:00+07:00",
      "2026-11-27T00:00:00.000Z",
      "2026-11-28T00:00:00.000Z",
    ],
    [
      "2026-12-01T00:00:00+07:00",
      "2026-11-30T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z",
    ],
    [
      "2027-01-01T06:00:00+07:00",
      "2026-12-31T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    ],
  ])("menentukan siklus pada %s", (waktu, mulai, sebelum) => {
    expect(periodeJatahHarian(new Date(waktu))).toEqual({
      mulai: new Date(mulai),
      sebelum: new Date(sebelum),
    });
  });
});

it("menghitung 5 Item stok dari dua Varian dalam siklus aktif, bukan jumlah Pesanan", () => {
  const milikMember = {
    produk: "uji",
    email: "MEMBER@example.test",
    metode: "Gratis" as const,
  };
  const hasil = sisaJatah({
    produk: "uji",
    emailMember: "member@example.test",
    batasPerMember: 15,
    periode,
    pesanan: [
      {
        ...milikMember,
        varian: "A",
        jumlah: 2,
        waktuBayar: new Date("2026-11-27T07:00:00+07:00"),
      },
      {
        ...milikMember,
        varian: "B",
        jumlah: 3,
        waktuBayar: new Date("2026-11-28T06:59:59.999+07:00"),
      },
      {
        ...milikMember,
        varian: "A",
        jumlah: 15,
        waktuBayar: new Date("2026-11-27T06:59:59.999+07:00"),
      },
      {
        ...milikMember,
        varian: "B",
        jumlah: 15,
        waktuBayar: new Date("2026-11-28T07:00:00+07:00"),
      },
    ],
  });
  expect(hasil).toMatchObject({
    jatahTerpakai: 5,
    sisaJatah: 10,
    resetBerikutnya: periode.sebelum,
  });
  expect(hasil.dihitung.map(({ varian }) => varian)).toEqual(["A", "B"]);
});

// PRD §16.3: pemeriksaan "Ambil gratis" berjalan berurutan, dan pemeriksaan pertama yang menolak menentukan hasilnya.
describe("hasilAmbilGratis", () => {
  const varian = { id: "akun-baru", gratis: true };
  const pesananMenunggu = { tautan: "pesanan-budi" };
  const jatahHabis = { sisaJatah: 0 };
  const jatahAda = { sisaJatah: 2 };
  /** Member yang login dengan Pesanan menunggu dan jatah habis: langkah 4 dan 6 sama-sama menolak. */
  const memberSemuaMenolak = {
    batasPesananMenunggu: { boleh: false as const, pesananMenunggu },
    jatah: jatahHabis,
  };

  it("Member dengan jatah tersisa, tanpa Pesanan menunggu, dan Stok Varian 1 boleh mengambil Varian itu", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: { batasPesananMenunggu: { boleh: true }, jatah: jatahAda },
        stokVarian: 1,
      }),
    ).toEqual({ hasil: "boleh", varianDijual: varian });
  });

  it("jumlah tepat menghabiskan Stok Varian dan Sisa jatah diterima", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: { batasPesananMenunggu: { boleh: true }, jatah: jatahAda },
        stokVarian: 2,
        jumlah: 2,
      }),
    ).toEqual({ hasil: "boleh", varianDijual: varian });
  });

  it("menolak jumlah yang melebihi Stok Varian meski jatah cukup", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: { batasPesananMenunggu: { boleh: true }, jatah: jatahAda },
        stokVarian: 1,
        jumlah: 2,
      }),
    ).toEqual({ hasil: "stok-kurang", stokVarian: 1 });
  });

  it("menolak jumlah yang melebihi Sisa jatah meski Stok Varian cukup", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: { batasPesananMenunggu: { boleh: true }, jatah: jatahAda },
        stokVarian: 5,
        jumlah: 3,
      }),
    ).toEqual({
      hasil: "jatah-kurang",
      sisaJatah: 2,
      pesan:
        "Sisa jatah hari ini 2 Item stok. Kurangi jumlah atau coba kembali setelah reset pukul 07:00 WIB.",
    });
  });

  it("langkah 1: Produk atau Varian yang tidak dijual ditolak lebih dulu dari semua langkah lain", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: undefined,
        member: null,
        stokVarian: 0,
      }),
    ).toEqual({ hasil: "tidak-dijual" });
  });

  it("langkah 2: Produk yang tidak lagi gratis ditolak sebelum Member diperiksa", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: { ...varian, gratis: false },
        member: null,
        stokVarian: 0,
      }),
    ).toEqual({ hasil: "tidak-gratis" });
  });

  it("langkah 3: tanpa Member yang login ditolak sebelum Stok Varian diperiksa", () => {
    expect(
      hasilAmbilGratis({ varianDijual: varian, member: null, stokVarian: 0 }),
    ).toEqual({ hasil: "tidak-login" });
  });

  it("langkah 4: email Member yang masih punya Pesanan Menunggu Pembayaran ditolak sebelum stok habis dan jatah habis", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: memberSemuaMenolak,
        stokVarian: 0,
      }),
    ).toEqual({ hasil: "pesanan-menunggu", pesananMenunggu });
  });

  it("langkah 5: Stok Varian 0 ditolak sebelum jatah habis", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: {
          ...memberSemuaMenolak,
          batasPesananMenunggu: { boleh: true },
        },
        stokVarian: 0,
      }),
    ).toEqual({ hasil: "stok-habis" });
  });

  it("langkah 6: Sisa jatah 0 ditolak dengan pesan jatah habis", () => {
    expect(
      hasilAmbilGratis({
        varianDijual: varian,
        member: {
          ...memberSemuaMenolak,
          batasPesananMenunggu: { boleh: true },
        },
        stokVarian: 3,
      }),
    ).toEqual({
      hasil: "jatah-habis",
      pesan: PESAN_HABIS,
      sisaJatah: 0,
    });
  });
});

// PRD §16.1, §16.2: Batas per Member wajib bilangan bulat 1 sampai 999 selama centang "Produk gratis" aktif, dan
// isiannya tidak dipakai bila centang itu dilepas.
describe("periksaBatasPerMember", () => {
  it.each(goldenIsian.kasus)("$nama", ({ input, output }) => {
    expect(periksaBatasPerMember(input)).toEqual(output);
  });
});

// PRD §16.4: Halaman Produk gratis menampilkan "Gratis khusus Member, maksimal M per Member".
describe("keteranganProdukGratis", () => {
  it("contoh PRD: Batas per Member 5", () => {
    expect(keteranganProdukGratis({ batasPerMember: 5 })).toBe(
      "Gratis khusus Member, maksimal 5 per Member per hari",
    );
  });

  it("UAT-P1: Batas per Member 2", () => {
    expect(keteranganProdukGratis({ batasPerMember: 2 })).toBe(
      "Gratis khusus Member, maksimal 2 per Member per hari",
    );
  });
});
