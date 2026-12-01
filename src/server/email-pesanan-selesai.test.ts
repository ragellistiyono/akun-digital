import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { db, koneksi } from "./db";
import { itemStok, pesanan, user, varian, voucher } from "./db/schema";
import type { PengirimEmail } from "./email";
import { emailTiruanKe } from "./email-tiruan";
import { cekStatusPembayaran, prosesKabarPembayaran } from "./kabar-pembayaran";
import {
  kerjakanEmailPesananSelesai,
  pekerjaanEmailPesananSelesai,
} from "./pekerjaan-latar";
import { bacaPengaturanToko } from "./pengaturan-toko";
import {
  bacaPesananLewatTautan,
  buatPesananGratis,
  buatPesananSaldo,
} from "./pesanan";
import { bayarQrisTiruan } from "./sayabayar-tiruan";
import { ubahSaldoOlehAdmin } from "./saldo";
import { isiItemStokUji, sisipkanProduk } from "./uji-katalog";
import { sisipkanMember } from "./uji-member";
import { kolomQris, sisipkanPesanan } from "./uji-pesanan";
import { buatVoucher } from "./voucher";

// Test integrasi dengan database app_test, Saya Bayar tiruan, dan email tiruan dari .env.ci (EMAIL_MODE=tiruan,
// EMAIL_FROM dan APP_URL bernilai contoh OD-1). Pekerja pg-boss tidak berjalan di proses test, jadi setiap
// test menjalankan sendiri pekerjaan email yang dijadwalkan untuk Pesanan-nya.
//
// Baris Pengaturan toko dipakai bersama test lain yang berjalan bersamaan (aksi.test.ts menimpanya), jadi
// nomor WhatsApp yang dibaca email diatur lewat bacaPengaturanToko tiruan.
vi.mock("./pengaturan-toko", async (asli) => ({
  ...(await asli<typeof import("./pengaturan-toko")>()),
  bacaPengaturanToko: vi.fn(),
}));

/** Nomor WhatsApp toko [CONTOH], dalam bentuk yang disimpan (tests/golden/nomor-whatsapp.json). */
const NOMOR_WHATSAPP = "6281234567890";

beforeEach(() => {
  vi.mocked(bacaPengaturanToko).mockResolvedValue({
    nomorWhatsapp: NOMOR_WHATSAPP,
    syaratKetentuan: "",
    kebijakanPrivasi: "",
    ambangStokMenipis: 5,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await koneksi.end();
});

/** Isi Item stok dari prototipe (docs/design/prototipe) [CONTOH]. */
const FORMAT = ["Email", "Password", "Profil"];
const ISI_ITEM_STOK = ["miwe.akun07@contoh.id", "Senja-7419", "Profil 3"];

/**
 * Pesanan Netflix Premium 1 Bulan [CONTOH] yang Menunggu Pembayaran dengan rincian contoh PRD §5.5
 * (Harga jual Rp 50.000, potongan voucher Rp 5.000, Kode unik Rp 123, Total bayar Rp 45.123) dan satu Item
 * stok Ditahan berisi isi itu, lalu dibayar lewat Saya Bayar tiruan dan diproses lewat jalur cek status. Bila
 * `voucher` diberikan, Pesanan itu mencatat Voucher dan kodenya. Bila `hargaModal` diberikan, Pesanan itu
 * mencatat Harga modal itu.
 */
async function pesananDibayar({
  isiItemStok = ISI_ITEM_STOK,
  voucher,
  hargaModal,
}: {
  isiItemStok?: string[];
  voucher?: { id: string; kode: string };
  hargaModal?: number;
} = {}) {
  const produkId = await sisipkanProduk({
    nama: `Netflix Premium ${randomUUID().slice(0, 8)}`,
    formatItemStok: FORMAT,
    varian: [{ nama: "1 Bulan", hargaJual: 50000 }],
  });
  const [{ id: varianId }] = await db
    .select({ id: varian.id })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  const dipesan = await sisipkanPesanan({
    varianId,
    status: "Menunggu Pembayaran",
    itemStok: { status: "Ditahan", nilai: isiItemStok },
    voucher,
    hargaModal,
  });
  const [{ email, qrisId }] = await db
    .select({ email: pesanan.email, qrisId: pesanan.qrisId })
    .from(pesanan)
    .where(eq(pesanan.id, dipesan.id));

  bayarQrisTiruan({ qrisId: kolomQris(qrisId), amount: 45123 });
  await cekStatusPembayaran(dipesan.tautan);
  return { ...dipesan, email, qrisId: kolomQris(qrisId) };
}

/**
 * Voucher HEMAT5 dari persiapan bersama docs/UAT.md (nominal Rp 5.000), dengan akhiran unik karena database test
 * dipakai bersama oleh semua test. Hasilnya id dan kodenya.
 */
async function voucherHemat5() {
  const kode = `HEMAT5${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const hasil = await buatVoucher({
    kode,
    jenisPotongan: "nominal",
    nilai: 5000,
    batasMaksimum: null,
    kuotaVoucher: null,
    batasPerEmail: 1,
    minimalHargaJual: null,
    mulai: null,
    berakhir: null,
    cakupan: { jenis: "semua" },
    khususMember: false,
    aktif: true,
  });
  if (hasil.hasil !== "dibuat")
    throw new Error(`Voucher ${kode} tidak dibuat.`);
  const [{ id }] = await db
    .select({ id: voucher.id })
    .from(voucher)
    .where(eq(voucher.kode, kode));
  return { id, kode };
}

/** Status dan tanda "Email gagal" Pesanan itu langsung dari database. */
async function tandaPesanan(id: string) {
  const [baris] = await db
    .select({ status: pesanan.status, emailGagal: pesanan.emailGagal })
    .from(pesanan)
    .where(eq(pesanan.id, id));
  return baris;
}

/** Adaptor email yang selalu gagal, misalnya karena Resend tidak menjawab. */
function pengirimGagal() {
  return {
    kirim: vi.fn<PengirimEmail["kirim"]>(async () => {
      throw new Error("Resend menjawab 503");
    }),
  } satisfies PengirimEmail;
}

/**
 * Menjalankan pekerjaan email Pesanan itu dengan adaptor yang selalu gagal sampai percobaan ulangnya
 * habis, seperti pg-boss: percobaan pertama ber-retryCount 0, dan percobaan terakhir ber-retryCount sama
 * dengan retryLimit. Hasilnya adaptor itu dan batas percobaan ulangnya.
 */
async function gagalSampaiHabis(pesananId: string) {
  const pengirim = pengirimGagal();
  const [pekerjaan] = await pekerjaanEmailPesananSelesai(pesananId);
  for (let retryCount = 0; retryCount <= pekerjaan.retryLimit; retryCount++) {
    expect(
      await kerjakanEmailPesananSelesai(
        { ...pekerjaan, retryCount },
        { pengirim },
      ),
    ).toMatchObject({ status: "failed" });
    if (retryCount < pekerjaan.retryLimit) {
      expect(await tandaPesanan(pesananId)).toEqual({
        status: "Selesai",
        emailGagal: false,
      });
    }
  }
  return { pengirim, retryLimit: pekerjaan.retryLimit };
}

/** Menjalankan setiap pekerjaan email yang dijadwalkan untuk Pesanan itu, satu kali. */
async function jalankanPekerjaanEmail(pesananId: string) {
  for (const pekerjaan of await pekerjaanEmailPesananSelesai(pesananId)) {
    await kerjakanEmailPesananSelesai(pekerjaan);
  }
}

/**
 * Pesanan Netflix Premium 1 Bulan [CONTOH] seharga Rp 50.000 yang dibayar dengan saldo Rp 50.000 seorang Member
 * dengan HEMAT5 (contoh PRD §15.7), dengan satu Item stok Tersedia berisi isi itu.
 */
async function pesananDibayarDenganSaldo() {
  const produkId = await sisipkanProduk({
    nama: `Netflix Premium ${randomUUID().slice(0, 8)}`,
    formatItemStok: FORMAT,
    varian: [{ nama: "1 Bulan", hargaJual: 50000 }],
  });
  const [{ id: varianId }] = await db
    .select({ id: varian.id })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  await db
    .insert(itemStok)
    .values({ varianId, ...isiItemStokUji(ISI_ITEM_STOK) });
  const email = `member-${randomUUID()}@example.test`;
  await sisipkanMember({ email, password: "sandi-uji-member-123" });
  const [{ id: idMember }] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  await ubahSaldoOlehAdmin({
    idMember,
    aksi: "tambah",
    nominal: "50000",
    keterangan: "Saldo awal test",
  });
  const hemat5 = await voucherHemat5();
  const hasil = await buatPesananSaldo({
    varianId,
    idMember,
    kodeVoucher: hemat5.kode,
  });
  if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
  const [{ id }] = await db
    .select({ id: pesanan.id })
    .from(pesanan)
    .where(eq(pesanan.tautan, hasil.tautan));
  return { id, email, kode: hemat5.kode };
}

/**
 * Pesanan gratis Akun Uji Gratis [CONTOH] (persiapan M6 di docs/UAT.md, Batas per Member 2) milik Member baru, dengan
 * satu Item stok Tersedia berisi isi itu.
 */
async function pesananGratis() {
  const produkId = await sisipkanProduk({
    nama: `Akun Uji Gratis ${randomUUID().slice(0, 8)}`,
    formatItemStok: FORMAT,
    batasPerMember: 2,
    varian: [{ nama: "Akun Baru", hargaJual: 1000, hargaModal: 0 }],
  });
  const [{ id: varianId }] = await db
    .select({ id: varian.id })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  await db
    .insert(itemStok)
    .values({ varianId, ...isiItemStokUji(ISI_ITEM_STOK) });
  const email = `member-${randomUUID()}@example.test`;
  await sisipkanMember({ email, password: "sandi-uji-member-123" });
  const [{ id: idMember }] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  const hasil = await buatPesananGratis({ varianId, idMember });
  if (hasil.hasil !== "dibuat") throw new Error(hasil.hasil);
  const [{ id }] = await db
    .select({ id: pesanan.id })
    .from(pesanan)
    .where(eq(pesanan.tautan, hasil.tautan));
  return { id, email };
}

describe('email "Pesanan selesai" (PRD §6.3, §10.1, §10.2)', () => {
  // PRD §16.4: rincian Pesanan gratis hanya berisi "Total bayar Rp 0", lalu tulisan "Gratis".
  it('email Pesanan gratis memuat Item stok dan rincian "Total bayar Rp 0" lalu "Gratis", tanpa Harga jual, Potongan voucher, dan Kode unik', async () => {
    const gratis = await pesananGratis();

    await jalankanPekerjaanEmail(gratis.id);

    const [email] = emailTiruanKe(gratis.email);
    const baris = email.teks.split("\n");
    const awalRincian = baris.indexOf("Rincian pembayaran");
    expect(baris.slice(awalRincian, awalRincian + 3)).toEqual([
      "Rincian pembayaran",
      "Total bayar: Rp 0",
      "Gratis",
    ]);
    expect(baris).toContain("Email: miwe.akun07@contoh.id");
    for (const isi of [email.teks, email.html]) {
      expect(isi).not.toContain("Harga jual");
      expect(isi).not.toContain("Potongan voucher");
      expect(isi).not.toContain("Kode unik");
    }
    expect(email.html).toContain("Total bayar");
    expect(email.html).toContain("Rp 0");
    expect(email.html).toContain(">Gratis<");
  });

  // PRD §15.7: rincian Pesanan yang dibayar dengan saldo tanpa baris Kode unik, lalu "Dibayar dengan saldo".
  it('email Pesanan yang dibayar dengan saldo memuat rincian tanpa Kode unik dan tulisan "Dibayar dengan saldo"', async () => {
    const dibayar = await pesananDibayarDenganSaldo();

    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    const baris = email.teks.split("\n");
    expect(baris).toEqual(
      expect.arrayContaining([
        "Email: miwe.akun07@contoh.id",
        "Harga jual: Rp 50.000",
        `Potongan voucher (${dibayar.kode}): − Rp 5.000`,
        "Total bayar: Rp 45.000",
        "Dibayar dengan saldo",
      ]),
    );
    expect(email.teks).not.toContain("Kode unik");
    expect(email.html).not.toContain("Kode unik");
    expect(email.html).toContain("Dibayar dengan saldo");
  });

  it("setelah pembayaran lewat Saya Bayar tiruan, tepat satu email terkirim ke email Pesanan, berisi Item stok, rincian nominal, dan Tautan Pesanan yang membuka Pesanan itu", async () => {
    const dibayar = await pesananDibayar();

    expect(await pekerjaanEmailPesananSelesai(dibayar.id)).toHaveLength(1);
    await jalankanPekerjaanEmail(dibayar.id);

    const terkirim = emailTiruanKe(dibayar.email);
    expect(terkirim).toHaveLength(1);
    const [email] = terkirim;
    expect(email.dari).toBe("MIWE Digital Store <no-reply@miwe.example>");
    expect(email.subjek).toBe(`Pesanan selesai: ${dibayar.nomorPesanan}`);

    for (const isi of [email.teks, email.html]) {
      for (const nilai of [...FORMAT, ...ISI_ITEM_STOK]) {
        expect(isi).toContain(nilai);
      }
      for (const nominal of [
        "Rp 50.000",
        "− Rp 5.000",
        "Rp 123",
        "Rp 45.123",
      ]) {
        expect(isi).toContain(nominal);
      }
    }
    const baris = email.teks.split("\n");
    expect(baris).toEqual(
      expect.arrayContaining([
        "Email: miwe.akun07@contoh.id",
        "Password: Senja-7419",
        "Profil: Profil 3",
        "Harga jual: Rp 50.000",
        "Potongan voucher: − Rp 5.000",
        "Kode unik: Rp 123",
        "Total bayar: Rp 45.123",
      ]),
    );

    // Tautan Pesanan berupa alamat lengkap di APP_URL, yang membuka Pesanan ini beserta Item stoknya.
    const alamat = `https://miwe.example/pesanan/${dibayar.tautan}`;
    expect(baris).toContain(alamat);
    expect(email.html).toContain(`href="${alamat}"`);
    const tautan = /https:\/\/miwe\.example\/pesanan\/([A-Za-z0-9_-]{43})/.exec(
      email.teks,
    )?.[1];
    const dibuka = await bacaPesananLewatTautan(tautan ?? "");
    expect(dibuka).toMatchObject({
      nomorPesanan: dibayar.nomorPesanan,
      status: "Selesai",
      itemStok: [
        { kolom: FORMAT.map((nama, i) => ({ nama, nilai: ISI_ITEM_STOK[i] })) },
      ],
    });
  });

  // Issue T67 (PRD §9.5 ▶ Keputusan 2026-11-20, §14): Pembeli tidak pernah melihat Harga modal maupun laba.
  it("email Pesanan yang tercatat dengan Harga modal Rp 35.000 tidak memuat Harga modal maupun Laba kotor", async () => {
    const dibayar = await pesananDibayar({ hargaModal: 35000 });
    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    for (const isi of [email.teks, email.html]) {
      expect(isi).toContain("Rp 50.000");
      expect(isi).not.toMatch(/modal|laba/i);
      expect(isi).not.toContain("35.000");
      expect(isi).not.toContain("15.000");
    }
  });

  // Issue T68 (PRD §9.5 ▶ Keputusan 2026-11-20, §14): Pembeli tidak pernah melihat Biaya transaksi. Biaya transaksi
  // Pesanan ini ditulis langsung Rp 316 (Total bayar Rp 45.123 dengan persen 0,7 dan minimal Rp 0), supaya
  // angkanya bisa dicari di email.
  it("email Pesanan yang tercatat dengan Biaya transaksi Rp 316 tidak memuat Biaya transaksi", async () => {
    const dibayar = await pesananDibayar();
    await db
      .update(pesanan)
      .set({ biayaTransaksi: 316 })
      .where(eq(pesanan.id, dibayar.id));
    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    for (const isi of [email.teks, email.html]) {
      expect(isi).toContain("Rp 45.123");
      expect(isi).not.toMatch(/biaya/i);
      expect(isi).not.toContain("316");
    }
  });

  // PRD §8.8 ▶ Keputusan 2026-11-17: baris potongan Pesanan yang memakai Voucher menyebut kode Voucher-nya.
  // Pesanan tanpa Voucher tetap menulis "Potongan voucher" (test pertama di atas).
  it('Pesanan yang memakai HEMAT5 menulis "Potongan voucher (HEMAT5)" di Rincian pembayaran', async () => {
    const hemat5 = await voucherHemat5();
    const dibayar = await pesananDibayar({ voucher: hemat5 });
    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    expect(email.teks.split("\n")).toContain(
      `Potongan voucher (${hemat5.kode}): − Rp 5.000`,
    );
    expect(email.html).toContain(`Potongan voucher (${hemat5.kode})`);
    expect(email.teks).not.toMatch(/^Potongan voucher:/m);
  });

  // PRD §10.2: setiap email punya footer "Butuh bantuan? Hubungi kami di WhatsApp" dengan nomor dari
  // Pengaturan toko, yang membuka https://wa.me/<nomor> seperti tombol WhatsApp di web (PRD §9.8).
  it("footer email memuat nomor WhatsApp dari Pengaturan toko", async () => {
    const dibayar = await pesananDibayar();
    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    expect(email.teks.split("\n").at(-1)).toBe(
      "Butuh bantuan? Hubungi kami di WhatsApp +6281234567890 (https://wa.me/6281234567890)",
    );
    expect(email.html).toContain("Butuh bantuan? Hubungi kami di");
    expect(email.html).toContain(
      '<a href="https://wa.me/6281234567890">WhatsApp +6281234567890</a>',
    );
  });

  // PRD §9.8: selama nomor WhatsApp belum diisi, tombol WhatsApp tidak tampil. Email tanpa nomor tidak
  // memuat footer WhatsApp yang tidak bisa dihubungi.
  it("selama nomor WhatsApp belum diisi di Pengaturan toko, email tidak memuat footer WhatsApp", async () => {
    vi.mocked(bacaPengaturanToko).mockResolvedValue({
      nomorWhatsapp: null,
      syaratKetentuan: "",
      kebijakanPrivasi: "",
      ambangStokMenipis: 5,
    });
    const dibayar = await pesananDibayar();
    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    expect(email.teks).not.toContain("WhatsApp");
    expect(email.html).not.toContain("WhatsApp");
    expect(email.teks.split("\n").at(-1)).toBe(
      `https://miwe.example/pesanan/${dibayar.tautan}`,
    );
  });

  // PRD §5.7 dan ADR-0004: kabar pembayaran yang sama bisa datang berulang lewat webhook, cek status,
  // pembatalan, dan kedaluwarsa. Hanya kabar yang membuat Pesanan menjadi Selesai yang menjadwalkan email.
  it("kabar pembayaran yang datang berulang tidak mengirim email kedua", async () => {
    const dibayar = await pesananDibayar();

    for (let i = 0; i < 2; i++) {
      expect(
        await prosesKabarPembayaran({
          qrisId: dibayar.qrisId,
          nominalDiterima: 45123,
          waktuBayar: new Date(),
        }),
      ).toEqual({ hasil: "tidak-berubah" });
    }
    await jalankanPekerjaanEmail(dibayar.id);

    expect(await pekerjaanEmailPesananSelesai(dibayar.id)).toHaveLength(1);
    expect(emailTiruanKe(dibayar.email)).toHaveLength(1);
  });

  // PRD §6.4: bila pengiriman gagal, Pesanan tetap Selesai, sistem mencoba ulang sendiri beberapa kali, dan
  // Pesanan ditandai "Email gagal" bila semua percobaan gagal.
  it('bila adaptor email terus gagal, Pesanan tetap Selesai dan bertanda "Email gagal" setelah percobaan ulang habis', async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const dibayar = await pesananDibayar();
    expect(await tandaPesanan(dibayar.id)).toEqual({
      status: "Selesai",
      emailGagal: false,
    });

    const { pengirim, retryLimit } = await gagalSampaiHabis(dibayar.id);

    expect(retryLimit).toBeGreaterThanOrEqual(2);
    expect(pengirim.kirim).toHaveBeenCalledTimes(retryLimit + 1);
    expect(await tandaPesanan(dibayar.id)).toEqual({
      status: "Selesai",
      emailGagal: true,
    });
    expect(emailTiruanKe(dibayar.email)).toEqual([]);
  });

  it('pengiriman yang berhasil sesudah tanda "Email gagal" menghapus tanda itu', async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const dibayar = await pesananDibayar();
    await gagalSampaiHabis(dibayar.id);
    expect((await tandaPesanan(dibayar.id)).emailGagal).toBe(true);

    await jalankanPekerjaanEmail(dibayar.id);

    expect(emailTiruanKe(dibayar.email)).toHaveLength(1);
    expect(await tandaPesanan(dibayar.id)).toEqual({
      status: "Selesai",
      emailGagal: false,
    });
  });

  // Isi Item stok berupa teks bebas yang diisi Admin (PRD §4.2), jadi bisa memuat tanda HTML.
  it("isi Item stok yang memuat tanda HTML tampil apa adanya di email, tanpa menjadi HTML", async () => {
    const isi = ["budi@contoh.id", '<b>Senja&"7419"</b>', "Profil <3>"];
    const dibayar = await pesananDibayar({ isiItemStok: isi });
    await jalankanPekerjaanEmail(dibayar.id);

    const [email] = emailTiruanKe(dibayar.email);
    expect(email.teks.split("\n")).toEqual(
      expect.arrayContaining([
        'Password: <b>Senja&"7419"</b>',
        "Profil: Profil <3>",
      ]),
    );
    expect(email.html).toContain(
      "&lt;b&gt;Senja&amp;&quot;7419&quot;&lt;/b&gt;",
    );
    expect(email.html).toContain("Profil &lt;3&gt;");
    expect(email.html).not.toContain("<b>");
  });
});
