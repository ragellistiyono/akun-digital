import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Test integrasi `pnpm db:seed` (T31). Kriteria penerimaannya meminta seed di database kosong, padahal
// app_test dipakai bersama test lain yang berjalan paralel. Jadi test ini membuat database sementaranya
// sendiri di server PostgreSQL yang sama dengan app_test (.env.ci), memigrasinya seperti
// e2e/global-setup.ts, lalu menghapusnya setelah selesai. Folder unggahannya juga folder sementara.
//
// Modul server membaca DATABASE_URL saat dimuat, jadi modul-modul itu baru diimpor setelah DATABASE_URL
// menunjuk database sementara. Vitest memuat ulang modul untuk setiap berkas test, sehingga test lain
// tetap memakai app_test.
const jalankan = promisify(execFile);

const urlAppTest = process.env.DATABASE_URL ?? "";
const namaDatabase = `seed_uji_${randomUUID().replaceAll("-", "")}`;
const urlSementara = new URL(urlAppTest);
urlSementara.pathname = `/${namaDatabase}`;

const lingkunganAsli = {
  DATABASE_URL: process.env.DATABASE_URL,
  UPLOAD_DIR: process.env.UPLOAD_DIR,
};
let folderUnggahan = "";
/** Waktu seed pertama dijalankan, dalam milidetik: sebelum dimulai dan sesudah selesai. */
const waktuSeed = { mulai: 0, selesai: 0 };

let katalog: typeof import("./katalog");
let koneksi: typeof import("./db").koneksi;

/**
 * Menjalankan `pnpm db:seed` terhadap database dan folder unggahan sementara. Proses seed mewarisi
 * variabel lingkungan test ini, yang didahulukan atas .env, jadi database pengembangan tidak tersentuh.
 */
async function jalankanSeed() {
  const opsi = { env: { ...process.env } };
  if (process.platform === "win32") {
    await jalankan(
      process.env.ComSpec ?? "cmd.exe",
      ["/d", "/c", "pnpm run --silent db:seed"],
      opsi,
    );
  } else {
    await jalankan("pnpm", ["run", "--silent", "db:seed"], opsi);
  }
}

/** Jumlah baris setiap tabel yang diisi seed, dan jumlah berkas di folder unggahan. */
async function jumlahData() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("./db");
  const tabel = [
    "user",
    "account",
    "kategori",
    "produk",
    "varian",
    "item_stok",
    "pesanan",
    "riwayat_status_pesanan",
    "pengaturan_toko",
    "voucher",
    "biaya_operasional",
    "riwayat_saldo",
    "top_up",
    "riwayat_status_top_up",
  ] as const;
  const jumlah: Record<string, number> = {};
  for (const nama of tabel) {
    const [{ n }] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(nama)}`,
    );
    jumlah[nama] = n;
  }
  jumlah.berkas = (await readdir(folderUnggahan)).length;
  return jumlah;
}

beforeAll(async () => {
  const admin = postgres(urlAppTest, { max: 1, onnotice: () => {} });
  try {
    await admin`create database ${admin(namaDatabase)}`;
  } finally {
    await admin.end();
  }
  const klien = postgres(urlSementara.toString(), {
    max: 1,
    onnotice: () => {},
  });
  try {
    await migrate(drizzle(klien), { migrationsFolder: "drizzle" });
  } finally {
    await klien.end();
  }

  folderUnggahan = await mkdtemp(path.join(tmpdir(), "seed-uji-unggahan-"));
  process.env.DATABASE_URL = urlSementara.toString();
  process.env.UPLOAD_DIR = folderUnggahan;

  katalog = await import("./katalog");
  ({ koneksi } = await import("./db"));

  waktuSeed.mulai = Date.now();
  await jalankanSeed();
  waktuSeed.selesai = Date.now();
}, 120_000);

afterAll(async () => {
  await koneksi?.end();
  process.env.DATABASE_URL = lingkunganAsli.DATABASE_URL;
  process.env.UPLOAD_DIR = lingkunganAsli.UPLOAD_DIR;
  const admin = postgres(urlAppTest, { max: 1, onnotice: () => {} });
  try {
    await admin`drop database if exists ${admin(namaDatabase)} with (force)`;
  } finally {
    await admin.end();
  }
  if (folderUnggahan) {
    await rm(folderUnggahan, { recursive: true, force: true });
  }
}, 60_000);

// Ekspektasi diambil dari kriteria penerimaan issue T31 dan "Persiapan bersama" di docs/UAT.md, yang
// bertanda [CONTOH].
describe("pnpm db:seed di database kosong", () => {
  it("toko menampilkan Netflix Premium 1 Bulan dengan Stok 10 dan Harga normal Rp 75.000", async () => {
    const { semua } = await katalog.daftarProdukBeranda();
    const netflix = semua.find((k) => k.nama === "Netflix Premium");
    expect(netflix).toBeDefined();

    const halaman = await katalog.bacaHalamanProduk(netflix?.id ?? "");
    const satuBulan = halaman?.varian.find((v) => v.nama === "1 Bulan");
    expect(satuBulan).toMatchObject({
      hargaJual: 50000,
      hargaNormal: 75000,
      stokVarian: 10,
    });
  });

  it("toko menampilkan YouTube Premium 1 Bulan dengan Stok 0, Spotify Premium Habis, dan Uji Bayar Rp 1.000 dengan Stok 10", async () => {
    const { semua } = await katalog.daftarProdukBeranda();
    const kartu = (nama: string) => semua.find((k) => k.nama === nama);

    const youtube = await katalog.bacaHalamanProduk(
      kartu("YouTube Premium")?.id ?? "",
    );
    expect(youtube?.varian.find((v) => v.nama === "1 Bulan")).toMatchObject({
      hargaJual: 20000,
      stokVarian: 0,
    });
    expect(kartu("Spotify Premium")).toMatchObject({
      habis: true,
      harga: 25000,
    });
    expect(kartu("Uji Bayar")).toMatchObject({ harga: 1000, mulai: false });
    const ujiBayar = await katalog.bacaHalamanProduk(
      kartu("Uji Bayar")?.id ?? "",
    );
    expect(ujiBayar?.varian).toMatchObject([
      { hargaJual: 1000, stokVarian: 10 },
    ]);
  });

  it("Game Lama nonaktif dan tidak tampil di toko, sehingga Kategori Game juga tidak tampil", async () => {
    const produk = await import("./produk");
    expect(
      (await produk.daftarProduk()).find((p) => p.nama === "Game Lama"),
    ).toMatchObject({ namaKategori: "Game", aktif: false });

    const { semua, kategori } = await katalog.daftarProdukBeranda();
    expect(semua.map((k) => k.nama)).not.toContain("Game Lama");
    expect(kategori.map((k) => k.nama)).toEqual(["Musik", "Streaming"]);
  });

  // Login di /admin memanggil masukAdmin lewat Server Action (src/app/admin/aksi.ts).
  it("Admin admin@miwe.example bisa login di /admin dengan password dari berkas seed", async () => {
    const { ADMIN_SEED } = await import("./seed-uat");
    const { masukAdmin } = await import("./auth/masuk");
    expect(ADMIN_SEED.email).toBe("admin@miwe.example");
    expect(
      await masukAdmin({
        email: ADMIN_SEED.email,
        password: ADMIN_SEED.password,
        kepala: new Headers(),
      }),
    ).toEqual({ hasil: "berhasil" });
  });

  // Login Member di halaman Masuk memanggil masukMember lewat Server Action
  // (src/app/(toko)/(dalam)/masuk/aksi.ts). Hasil "nonaktif" ditampilkan sebagai pesan Member nonaktif
  // (PRD §7.5 ▶ Keputusan 2026-11-17).
  it("member@miwe.example bisa login, dan nonaktif@miwe.example ditolak sebagai Member nonaktif, dengan password dari berkas seed", async () => {
    const { MEMBER_SEED } = await import("./seed-uat");
    const { masukMember } = await import("./auth/masuk");
    expect(MEMBER_SEED.aktif.email).toBe("member@miwe.example");
    expect(MEMBER_SEED.nonaktif.email).toBe("nonaktif@miwe.example");

    expect(
      await masukMember({ ...MEMBER_SEED.aktif, kepala: new Headers() }),
    ).toEqual({ hasil: "berhasil" });
    expect(
      await masukMember({ ...MEMBER_SEED.nonaktif, kepala: new Headers() }),
    ).toEqual({ hasil: "nonaktif" });
  });

  // Syarat dari daftar Voucher di "Persiapan bersama" docs/UAT.md [CONTOH]. Syarat yang tidak disebut di sana
  // dikosongkan, kecuali Batas per email yang memakai nilai bawaannya 1 (PRD §8.4).
  it("daftar Voucher dasbor admin menampilkan keenam Voucher seed dengan syarat dari docs/UAT.md", async () => {
    const { daftarVoucher } = await import("./voucher");
    const daftar = await daftarVoucher();
    const syarat = (kode: string) => {
      const v = daftar.find((satu) => satu.kode === kode);
      return v && { ...v, id: undefined, dibuatPada: undefined };
    };
    const tanpaSyarat = {
      id: undefined,
      dibuatPada: undefined,
      batasMaksimum: null,
      kuotaVoucher: null,
      batasPerEmail: 1,
      minimalHargaJual: null,
      mulai: null,
      berakhir: null,
      cakupan: "semua",
      khususMember: false,
      aktif: true,
      pemakaian: 0,
    };

    expect(daftar.map((v) => v.kode).sort()).toEqual([
      "HEMAT10",
      "HEMAT5",
      "LAMA",
      "MATI",
      "MEMBER20",
      "SATUKALI",
    ]);
    // HEMAT5 sudah dipakai Pesanan Selesai member@miwe.example.
    expect(syarat("HEMAT5")).toEqual({
      ...tanpaSyarat,
      kode: "HEMAT5",
      jenisPotongan: "nominal",
      nilai: 5000,
      pemakaian: 1,
    });
    expect(syarat("HEMAT10")).toEqual({
      ...tanpaSyarat,
      kode: "HEMAT10",
      jenisPotongan: "persen",
      nilai: 10,
      batasMaksimum: 10000,
      minimalHargaJual: 50000,
    });
    expect(syarat("MEMBER20")).toEqual({
      ...tanpaSyarat,
      kode: "MEMBER20",
      jenisPotongan: "persen",
      nilai: 20,
      khususMember: true,
    });
    expect(syarat("SATUKALI")).toEqual({
      ...tanpaSyarat,
      kode: "SATUKALI",
      jenisPotongan: "nominal",
      nilai: 2000,
      kuotaVoucher: 1,
    });
    expect(syarat("MATI")).toMatchObject({ kode: "MATI", aktif: false });

    // Masa berlaku LAMA berakhir sehari sebelum seed dijalankan, dibulatkan ke menit.
    const lama = syarat("LAMA");
    expect(lama).toMatchObject({ kode: "LAMA", aktif: true, mulai: null });
    const berakhir = lama?.berakhir?.getTime() ?? 0;
    const SEHARI = 24 * 60 * 60_000;
    expect(berakhir).toBeGreaterThan(waktuSeed.mulai - SEHARI - 60_000);
    expect(berakhir).toBeLessThanOrEqual(waktuSeed.selesai - SEHARI);
    expect(berakhir % 60_000).toBe(0);
  });

  it("daftar Pesanan dasbor admin menampilkan dua Pesanan Bermasalah Netflix Premium 1 Bulan dan satu Pesanan Selesai member@miwe.example yang memakai HEMAT5", async () => {
    const { daftarPesanan } = await import("./daftar-pesanan");
    const { bacaDetailPesanan } = await import("./detail-pesanan");

    const { pesanan, jumlah } = await daftarPesanan({});
    expect(jumlah).toBe(3);
    const bermasalah = pesanan.filter((p) => p.status === "Bermasalah");
    expect(bermasalah).toHaveLength(2);
    for (const p of bermasalah) {
      expect(p).toMatchObject({
        namaProduk: "Netflix Premium",
        namaVarian: "1 Bulan",
      });
    }
    const selesai = pesanan.filter((p) => p.status === "Selesai");
    expect(selesai).toHaveLength(1);
    expect(selesai[0].email).toBe("member@miwe.example");

    // PRD §8.3: Rp 50.000 dengan nominal Rp 5.000 menjadi Rp 45.000, ditambah Kode unik seed 123.
    const detail = await bacaDetailPesanan(selesai[0].nomorPesanan);
    expect(detail?.rincian).toEqual({
      hargaJual: 50000,
      potonganVoucher: 5000,
      kodeVoucher: "HEMAT5",
      kodeUnik: 123,
      totalBayar: 45123,
      metode: "QRIS",
    });
    expect(detail?.itemStok).not.toBeNull();
  });

  // UAT-H4 langkah 5: checkout sebagai Tamu dengan email Member seed yang ditulis huruf besar. Penolakan Voucher
  // terjadi sebelum QRIS diminta, jadi Qrispy tiruan di sini tidak boleh terpanggil.
  it('checkout Netflix Premium 1 Bulan dengan MEMBER@miwe.example dan HEMAT5 ditolak dengan "Anda sudah memakai voucher ini"', async () => {
    const { buatPesanan } = await import("./pesanan");
    const { semua } = await katalog.daftarProdukBeranda();
    const netflix = await katalog.bacaHalamanProduk(
      semua.find((k) => k.nama === "Netflix Premium")?.id ?? "",
    );
    const satuBulan = netflix?.varian.find((v) => v.nama === "1 Bulan");
    const qrispyTakTerpanggil = {
      buatQris: () => Promise.reject(new Error("QRIS tidak boleh diminta.")),
      batalkanQris: () =>
        Promise.reject(new Error("QRIS tidak boleh dibatalkan.")),
      cekStatusQris: () =>
        Promise.reject(new Error("Status QRIS tidak boleh dicek.")),
    };

    expect(
      await buatPesanan(
        {
          varianId: satuBulan?.id ?? "",
          email: "MEMBER@miwe.example",
          kodeVoucher: "HEMAT5",
        },
        { pembayaranQris: qrispyTakTerpanggil },
      ),
    ).toEqual({
      hasil: "voucher-ditolak",
      alasan: "sudah-dipakai-email-ini",
      pesan: "Anda sudah memakai voucher ini",
    });
  });

  it("pengaturan toko berisi nomor WhatsApp contoh serta teks Syarat & Ketentuan dan Kebijakan Privasi contoh", async () => {
    const { bacaPengaturanToko } = await import("./pengaturan-toko");
    const pengaturan = await bacaPengaturanToko();
    // Nomor tersimpan dalam bentuk rapi PRD §9.8: angka saja, diawali 62.
    expect(pengaturan.nomorWhatsapp).toMatch(/^62[0-9]+$/);
    expect(pengaturan.syaratKetentuan).not.toBe("");
    expect(pengaturan.kebijakanPrivasi).not.toBe("");
  });

  it("Kategori dan Produk yang tampil di toko punya gambar contoh PNG di folder unggahan", async () => {
    const { bacaBerkasUnggahan } = await import("./berkas-unggahan");
    const { semua, kategori } = await katalog.daftarProdukBeranda();
    const alamat = [
      ...kategori.map((k) => k.alamatIkon),
      ...semua.map((k) => k.fotoSampul),
    ];
    // 2 Kategori yang tampil (Streaming dan Musik) dan 5 Produk aktif, termasuk Akun Uji Gratis dari persiapan M6.
    expect(alamat).toHaveLength(7);
    for (const satu of alamat) {
      const nama = (satu ?? "").replace("/unggahan/", "");
      expect((await bacaBerkasUnggahan(nama))?.jenis, nama).toBe("image/png");
    }
  });

  it("isi Item stok seed tidak tersimpan sebagai teks asli di database", async () => {
    const { sql } = await import("drizzle-orm");
    const { db } = await import("./db");
    const { daftarProduk } = await import("./produk");
    const { daftarVarian } = await import("./varian");
    const { daftarItemStokVarian } = await import("./item-stok");

    // Isi asli setiap kolom, dibuka dengan ITEM_STOK_KEY lewat daftar Item stok dasbor admin (PRD §9.7).
    const isiAsli: string[] = [];
    for (const p of await daftarProduk()) {
      for (const v of await daftarVarian(p.id)) {
        for (const item of await daftarItemStokVarian({ varianId: v.id })) {
          isiAsli.push(...item.kolom.map((k) => k.nilai));
        }
      }
    }
    expect(isiAsli).toContain("netflix-a@miwe.example");
    expect(isiAsli).toContain("UJIBAYAR-CONTOH-01");

    // Tidak ada baris item_stok, di kolom mana pun, yang memuat isi asli itu.
    for (const nilai of new Set(isiAsli)) {
      const [{ n }] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from item_stok where strpos(item_stok::text, ${nilai}) > 0`,
      );
      expect(n, nilai).toBe(0);
    }
  });

  // Issue T67: persiapan M4 di docs/UAT.md (▶ Keputusan 2026-11-20).
  it("Harga modal Varian seed sesuai persiapan M4, Uji Bayar tanpa Harga modal, dan Pesanan seed Netflix Premium 1 Bulan tercatat Rp 35.000", async () => {
    const { db } = await import("./db");
    const { pesanan, produk, varian } = await import("./db/schema");
    const { eq } = await import("drizzle-orm");

    const semuaVarian = await db
      .select({
        produk: produk.nama,
        varian: varian.nama,
        hargaModal: varian.hargaModal,
      })
      .from(varian)
      .innerJoin(produk, eq(varian.produkId, produk.id))
      .orderBy(produk.nama, varian.nama);
    expect(semuaVarian).toEqual([
      { produk: "Akun Uji Gratis", varian: "Akun Baru", hargaModal: 0 },
      { produk: "Netflix Premium", varian: "1 Bulan", hargaModal: 35000 },
      { produk: "Netflix Premium", varian: "3 Bulan", hargaModal: 100000 },
      { produk: "Spotify Premium", varian: "1 Bulan", hargaModal: 18000 },
      { produk: "Uji Bayar", varian: "Standar", hargaModal: null },
      { produk: "YouTube Premium", varian: "1 Bulan", hargaModal: 14000 },
      { produk: "YouTube Premium", varian: "3 Bulan", hargaModal: 40000 },
    ]);

    const semuaPesanan = await db
      .select({ hargaModal: pesanan.hargaModal })
      .from(pesanan);
    expect(semuaPesanan).toHaveLength(3);
    for (const satu of semuaPesanan) expect(satu.hargaModal).toBe(35000);
  });

  // Issue T68 (PRD §14.3): Pengaturan toko memakai nilai awal Biaya transaksi, dan Pesanan seed yang sudah dibayar
  // punya Biaya transaksi. Total bayar ketiganya (Rp 45.123, Rp 50.200, dan Rp 50.345) di bawah minimal
  // Rp 100.000, jadi Biaya transaksinya Rp 0, bukan kosong.
  it("Pengaturan toko memakai persen 0,7 dan minimal Rp 100.000, dan setiap Pesanan seed tercatat dengan Biaya transaksi Rp 0", async () => {
    const { bacaPengaturanBiayaTransaksi } = await import("./pengaturan-toko");
    const { db } = await import("./db");
    const { pesanan } = await import("./db/schema");

    expect(await bacaPengaturanBiayaTransaksi()).toEqual({
      persen: 0.7,
      minimalTotalBayar: 100000,
    });
    const semuaPesanan = await db
      .select({
        totalBayar: pesanan.totalBayar,
        biayaTransaksi: pesanan.biayaTransaksi,
      })
      .from(pesanan)
      .orderBy(pesanan.totalBayar);
    expect(semuaPesanan).toEqual([
      { totalBayar: 45123, biayaTransaksi: 0 },
      { totalBayar: 50200, biayaTransaksi: 0 },
      { totalBayar: 50345, biayaTransaksi: 0 },
    ]);
  });

  // Issue T69 (docs/UAT.md ▶ Keputusan 2026-11-20): satu Biaya operasional "Sewa server" Rp 150.000 [CONTOH],
  // bertanggal 1 pada bulan seed dijalankan menurut zona waktu toko.
  it('Biaya operasional seed berisi "Sewa server" Rp 150.000 bertanggal 1 pada bulan seed dijalankan', async () => {
    const { daftarBiayaOperasional } = await import("./biaya-operasional");
    const { tanggalIsianWib } = await import("./zona-waktu-toko");
    const bulan = tanggalIsianWib(new Date(waktuSeed.selesai)).slice(0, 7);

    const { biaya, total } = await daftarBiayaOperasional(bulan);

    expect(
      biaya.map(({ tanggal, keterangan, nominal }) => ({
        tanggal,
        keterangan,
        nominal,
      })),
    ).toEqual([
      { tanggal: `${bulan}-01`, keterangan: "Sewa server", nominal: 150000 },
    ]);
    expect(total).toBe(150000);
  });

  // Issue T76 (docs/UAT.md ▶ Keputusan 2026-11-20, Persiapan M5) dan issue T78-b (▶ Keputusan 2026-11-21, issue 240)
  // [CONTOH]: Saldo member@miwe.example Rp 200.000, yaitu baris Top up +Rp 100.000 dengan Nomor Top up Berhasil seed
  // di atas baris "Ditambah Admin" +Rp 100.000 berketerangan "Saldo awal seed", dan Saldo nonaktif@miwe.example
  // Rp 20.000.
  it('Saldo member@miwe.example Rp 200.000 dengan baris Top up seed di atas baris "Saldo awal seed", dan Saldo nonaktif@miwe.example Rp 20.000', async () => {
    const { eq } = await import("drizzle-orm");
    const { db } = await import("./db");
    const { user } = await import("./db/schema");
    const { riwayatSaldoMember } = await import("./saldo");
    const { daftarTopUp } = await import("./top-up-admin");
    const saldoDan = async (email: string) => {
      const [{ id, saldo }] = await db
        .select({ id: user.id, saldo: user.saldo })
        .from(user)
        .where(eq(user.email, email));
      const { baris } = await riwayatSaldoMember({ idMember: id, halaman: 1 });
      return {
        saldo,
        riwayat: baris.map(({ jenis, nominal, saldoSesudah, rujukan }) => ({
          jenis,
          nominal,
          saldoSesudah,
          rujukan,
        })),
      };
    };
    const {
      topUp: [berhasil],
    } = await daftarTopUp({ status: "Berhasil", cari: "member@miwe.example" });

    expect(await saldoDan("member@miwe.example")).toEqual({
      saldo: 200000,
      riwayat: [
        {
          jenis: "Top up",
          nominal: 100000,
          saldoSesudah: 200000,
          rujukan: berhasil.nomorTopUp,
        },
        {
          jenis: "Ditambah Admin",
          nominal: 100000,
          saldoSesudah: 100000,
          rujukan: "Saldo awal seed",
        },
      ],
    });
    expect((await saldoDan("nonaktif@miwe.example")).saldo).toBe(20000);
  });

  // Issue T79 (docs/UAT.md ▶ Keputusan 2026-11-20, Persiapan M5) [CONTOH]: satu Top up Berhasil milik
  // member@miwe.example (Rp 100.000, Kode unik Rp 77, Total bayar Rp 100.077) dan satu Top up Bermasalah (Rp 50.000,
  // Total bayar Rp 50.123, nominal diterima Rp 50.000).
  it("member@miwe.example punya satu Top up Berhasil Rp 100.000 dan satu Top up Bermasalah Rp 50.000 yang terlihat di menu Top up", async () => {
    const { daftarTopUp, bacaDetailTopUp } = await import("./top-up-admin");

    const { topUp } = await daftarTopUp({ cari: "member@miwe.example" });
    expect(
      topUp.map(({ email, nominalTopUp, totalBayar, status }) => ({
        email,
        nominalTopUp,
        totalBayar,
        status,
      })),
    ).toEqual([
      {
        email: "member@miwe.example",
        nominalTopUp: 50000,
        totalBayar: 50123,
        status: "Bermasalah",
      },
      {
        email: "member@miwe.example",
        nominalTopUp: 100000,
        totalBayar: 100077,
        status: "Berhasil",
      },
    ]);

    const berhasil = await bacaDetailTopUp(topUp[1].nomorTopUp);
    expect(berhasil?.rincian).toEqual({
      nominalTopUp: 100000,
      kodeUnik: 77,
      totalBayar: 100077,
    });
    const bermasalah = await bacaDetailTopUp(topUp[0].nomorTopUp);
    expect(bermasalah?.rincian.kodeUnik).toBe(123);
    expect(bermasalah?.pembayaran?.nominalDiterima).toBe(50000);
    expect(
      bermasalah?.riwayat.map(({ status, pelaku }) => ({ status, pelaku })),
    ).toEqual([
      { status: "Menunggu Pembayaran", pelaku: "Member" },
      { status: "Bermasalah", pelaku: "Qrispy" },
    ]);
  });

  // Issue T84: persiapan M6 di docs/UAT.md (▶ Keputusan 2026-11-22), untuk UAT-D5.
  it("Netflix Premium 3 Bulan berisi Item stok Tersedia uji-kembar@mail.com|pass9|Profil 1 [CONTOH]", async () => {
    const { daftarItemStokVarian, daftarVarianItemStok } =
      await import("./item-stok");
    const [netflix3Bulan] = (await daftarVarianItemStok()).filter(
      (v) => v.namaProduk === "Netflix Premium" && v.namaVarian === "3 Bulan",
    );

    const daftar = await daftarItemStokVarian({
      varianId: netflix3Bulan.varianId,
      status: "Tersedia",
    });

    expect(
      daftar.map((item) => item.kolom.map((k) => k.nilai).join("|")),
    ).toContain("uji-kembar@mail.com|pass9|Profil 1");
  });

  // Issue T86: persiapan M6 di docs/UAT.md (▶ Keputusan 2026-11-22), untuk UAT-P1 sampai UAT-P5.
  it("Akun Uji Gratis adalah Produk gratis di Kategori Streaming dengan Batas per Member 2, Format Email dan Password, dan Varian Akun Baru Rp 1.000 (Harga normal Rp 15.000) dengan 5 Item stok Tersedia, termasuk budi.santoso@mail.com|rahasia1 [CONTOH]", async () => {
    const { db } = await import("./db");
    const { kategori, produk, varian } = await import("./db/schema");
    const { eq } = await import("drizzle-orm");
    const { daftarItemStokVarian, daftarVarianItemStok } =
      await import("./item-stok");

    expect(
      await db
        .select({
          kategori: kategori.nama,
          gratis: produk.gratis,
          batasPerMember: produk.batasPerMember,
          formatItemStok: produk.formatItemStok,
          varian: varian.nama,
          hargaJual: varian.hargaJual,
          hargaNormal: varian.hargaNormal,
        })
        .from(produk)
        .innerJoin(kategori, eq(produk.kategoriId, kategori.id))
        .innerJoin(varian, eq(varian.produkId, produk.id))
        .where(eq(produk.nama, "Akun Uji Gratis")),
    ).toEqual([
      {
        kategori: "Streaming",
        gratis: true,
        batasPerMember: 2,
        formatItemStok: ["Email", "Password"],
        varian: "Akun Baru",
        hargaJual: 1000,
        hargaNormal: 15000,
      },
    ]);
    // Produk seed lain bukan Produk gratis.
    expect(
      await db
        .select({ nama: produk.nama })
        .from(produk)
        .where(eq(produk.gratis, true)),
    ).toEqual([{ nama: "Akun Uji Gratis" }]);

    const [akunBaru] = (await daftarVarianItemStok()).filter(
      (v) => v.namaProduk === "Akun Uji Gratis",
    );
    const daftar = await daftarItemStokVarian({
      varianId: akunBaru.varianId,
      status: "Tersedia",
    });
    expect(daftar).toHaveLength(5);
    expect(
      daftar.map((item) => item.kolom.map((k) => k.nilai).join("|")),
    ).toContain("budi.santoso@mail.com|rahasia1");
  });

  it("menjalankan seed dua kali tidak menggandakan data", async () => {
    const sebelum = await jumlahData();
    // Jumlah dari "Persiapan bersama": 7 Varian (Game Lama tanpa Varian), 34 Item stok (Netflix 1 Bulan
    // 10 Tersedia dan 1 Terkirim ke Pesanan Selesai, Netflix 3 Bulan 4 ditambah uji-kembar dari persiapan M6,
    // YouTube 3 Bulan 3, Uji Bayar 10, dan Akun Uji Gratis 5 dari persiapan M6),
    // dan 9 berkas gambar (3 ikon Kategori dan 6 foto Produk). User berisi 1 Admin dan 2 Member, masing-masing
    // dengan satu akun password, Voucher berisi 6 Voucher seed, dan Biaya operasional berisi Sewa server.
    expect(sebelum).toEqual({
      user: 3,
      account: 3,
      kategori: 3,
      produk: 6,
      varian: 7,
      item_stok: 34,
      pesanan: 3,
      riwayat_status_pesanan: 6,
      pengaturan_toko: 1,
      voucher: 6,
      biaya_operasional: 1,
      riwayat_saldo: 3,
      top_up: 2,
      riwayat_status_top_up: 4,
      berkas: 9,
    });

    await jalankanSeed();

    expect(await jumlahData()).toEqual(sebelum);
  }, 120_000);

  // Issue T79, UAT-O5 langkah 2 (PRD §15.9): "Tambahkan ke saldo" untuk Top up Bermasalah seed. Berjalan terakhir,
  // karena mengubah data seed.
  it('"Tambahkan ke saldo" untuk Top up Bermasalah seed menjadikannya Berhasil, menambah saldo Rp 50.000, dan mencatat satu baris Riwayat saldo', async () => {
    const { daftarTopUp, selesaikanTopUpBermasalah, bacaDetailTopUp } =
      await import("./top-up-admin");
    const { bacaSaldoMember, riwayatSaldoMember } = await import("./saldo");

    const {
      topUp: [bermasalah],
    } = await daftarTopUp({
      status: "Bermasalah",
      cari: "member@miwe.example",
    });
    const detail = await bacaDetailTopUp(bermasalah.nomorTopUp);
    if (!detail) throw new Error("Top up Bermasalah seed tidak ditemukan.");
    // Saldo seed member@miwe.example Rp 200.000 (Persiapan M5, ▶ Keputusan 2026-11-21).
    expect((await bacaSaldoMember(detail.member.id))?.saldo).toBe(200000);

    expect(
      await selesaikanTopUpBermasalah({
        topUpId: detail.id,
        cara: "tambahkan-ke-saldo",
      }),
    ).toEqual({ hasil: "diselesaikan" });

    expect((await bacaDetailTopUp(bermasalah.nomorTopUp))?.status).toBe(
      "Berhasil",
    );
    expect((await bacaSaldoMember(detail.member.id))?.saldo).toBe(250000);
    const { baris } = await riwayatSaldoMember({
      idMember: detail.member.id,
      halaman: 1,
    });
    expect(
      baris.filter(({ rujukan }) => rujukan === bermasalah.nomorTopUp),
    ).toEqual([expect.objectContaining({ jenis: "Top up", nominal: 50000 })]);
  });
});
