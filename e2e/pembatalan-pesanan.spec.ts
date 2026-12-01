import { createHmac, randomUUID } from "node:crypto";

import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  konteksTanpaPengumuman,
} from "./perlengkapan-toko";
import { asc, eq } from "drizzle-orm";

// DATABASE_URL berasal dari .env.ci yang dimuat playwright.config.ts, jadi data ini masuk ke database
// app_test. Server e2e memakai Qrispy tiruan dari .env.ci (QRISPY_MODE=tiruan), yang menerima pembatalan
// QRIS yang belum dibayar.
import { db } from "../src/server/db";
import { pesanan, riwayatStatusPesanan } from "../src/server/db/schema";
import { sisipkanProduk } from "../src/server/uji-katalog";

// Varian Netflix Premium dari persiapan bersama docs/UAT.md, bertanda [CONTOH], dengan nama lain dan
// akhiran unik per run, supaya tidak mengubah hasil pencarian "netflix" di cari-kategori-beranda.spec.ts
// yang berjalan bersamaan.
const akhiran = randomUUID().slice(0, 8);

// Koneksi database tidak ditutup di afterAll; lihat catatan di checkout.spec.ts.

test.use({ viewport: { width: 390, height: 800 } });

const isi = (page: Page) => page.getByRole("main");

/** Pesan penjelas PRD §5.8 (▶ Keputusan 2026-11-12) setelah pembatalan yang diproses sebagai sudah dibayar. */
const PESAN_SUDAH_DIBAYAR =
  "Pembayaran Anda sudah masuk, jadi Pesanan tidak dibatalkan.";

/** Stok Varian 1 Bulan yang tampil di kartu Varian-nya di Halaman Produk. */
const stokSatuBulan = (page: Page) =>
  page
    .getByRole("radiogroup", { name: "Pilih Varian" })
    .locator("label")
    .filter({ has: page.getByRole("radio", { name: /^1 Bulan/ }) })
    .getByText(/^Stok \d+$/);

// UAT-E1 dan PRD §5.3, §5.8.
test("setelah Pembeli menekan Batalkan di Halaman bayar, Pesanan menjadi Dibatalkan dan Stok Varian kembali seperti semula", async ({
  page,
  browser,
}) => {
  const produkId = await sisipkanProduk({
    nama: `Pembatalan ${akhiran}`,
    varian: [
      { nama: "1 Bulan", hargaJual: 50000, Tersedia: 10 },
      { nama: "3 Bulan", hargaJual: 135000, Tersedia: 4 },
    ],
  });

  // Langkah 1: catat Stok Varian 1 Bulan.
  await page.goto(`/produk/${produkId}`);
  await expect(stokSatuBulan(page)).toHaveText("Stok 10");

  // Langkah 2: checkout Varian itu sampai Halaman bayar.
  const email = `budi-${randomUUID()}@example.test`;
  await page
    .getByRole("radiogroup", { name: "Pilih Varian" })
    .locator("label")
    .filter({ hasText: "1 Bulan" })
    .click();
  await page.getByRole("button", { name: /^Beli/ }).click();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Bayar dengan QRIS" }).click();
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Pembayaran" }),
  ).toBeVisible();

  // Langkah 3: di browser lain, stoknya berkurang satu.
  const browserLain = await konteksTanpaPengumuman(browser);
  const halamanLain = await browserLain.newPage();
  await halamanLain.goto(`/produk/${produkId}`);
  await expect(stokSatuBulan(halamanLain)).toHaveText("Stok 9");

  // Langkah 4: tekan "Batalkan", lalu lihat stoknya lagi.
  const tombol = isi(page).getByRole("button", { name: "Batalkan" });
  await expect(tombol).toBeVisible();
  await tombol.click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Pesanan" }),
  ).toBeVisible();
  await expect(
    isi(page).getByText("Dibatalkan", { exact: true }),
  ).toBeVisible();
  await expect(isi(page).locator("svg.lucide-circle-x")).toBeVisible();
  await expect(isi(page).getByRole("button", { name: "Batalkan" })).toHaveCount(
    0,
  );
  // Issue T20-b: pesan penjelas pembatalan yang diproses sebagai sudah dibayar tidak tampil di sini.
  await expect(
    isi(page).getByText(PESAN_SUDAH_DIBAYAR, { exact: true }),
  ).toHaveCount(0);
  await halamanLain.reload();
  await expect(stokSatuBulan(halamanLain)).toHaveText("Stok 10");

  const [dibatalkan] = await db
    .select({ id: pesanan.id, status: pesanan.status })
    .from(pesanan)
    .where(eq(pesanan.email, email));
  expect(dibatalkan.status).toBe("Dibatalkan");
  expect(
    await db
      .select({
        status: riwayatStatusPesanan.status,
        pelaku: riwayatStatusPesanan.pelaku,
      })
      .from(riwayatStatusPesanan)
      .where(eq(riwayatStatusPesanan.pesananId, dibatalkan.id))
      .orderBy(asc(riwayatStatusPesanan.waktu)),
  ).toEqual([
    { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
    { status: "Dibatalkan", pelaku: "Pembeli" },
  ]);
  await browserLain.close();
});

/**
 * Checkout sampai Halaman bayar. Halaman bayar itu tidak menanyakan status Pesanan sendiri, supaya
 * pembayarannya tidak terbaca lewat pemantau status, dan Halaman bayar tetap terbuka sampai "Batalkan"
 * ditekan. Hasilnya Pesanan yang baru dibuat.
 */
async function bukaHalamanBayar(page: Page, namaProduk: string) {
  const produkId = await sisipkanProduk({
    nama: `${namaProduk} ${akhiran}`,
    varian: [{ nama: "1 Bulan", hargaJual: 50000, Tersedia: 3 }],
  });
  await page.route(/\/pesanan\/[A-Za-z0-9_-]{43}\/status$/, (rute) =>
    rute.abort(),
  );
  const email = `budi-${randomUUID()}@example.test`;
  await page.goto(`/produk/${produkId}`);
  await page.getByRole("button", { name: /^Beli/ }).click();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Bayar dengan QRIS" }).click();
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Pembayaran" }),
  ).toBeVisible();
  const [dipesan] = await db
    .select({
      id: pesanan.id,
      tautan: pesanan.tautan,
      qrisId: pesanan.qrisId,
      totalBayar: pesanan.totalBayar,
    })
    .from(pesanan)
    .where(eq(pesanan.email, email));
  return dipesan;
}

type PesananDibuka = Awaited<ReturnType<typeof bukaHalamanBayar>>;

/** Membayar QRIS Pesanan itu lewat Qrispy tiruan dengan nominal itu. */
async function bayarQris(
  request: APIRequestContext,
  dipesan: PesananDibuka,
  amount: number,
) {
  const respons = await request.post("/api/qrispy-tiruan/bayar", {
    data: { qrisId: dipesan.qrisId, amount },
  });
  expect(respons.status()).toBe(200);
}

/**
 * Checkout sampai Halaman bayar, membayar QRIS-nya lewat Qrispy tiruan, lalu menekan "Batalkan". Karena
 * QRIS-nya sudah dibayar, Qrispy tiruan menolak pembatalannya dan status QRIS-nya `paid`. Hasilnya Tautan
 * Pesanan itu.
 */
async function batalkanSetelahDibayar(
  page: Page,
  request: APIRequestContext,
  namaProduk: string,
) {
  const dipesan = await bukaHalamanBayar(page, namaProduk);
  await bayarQris(request, dipesan, dipesan.totalBayar);
  await isi(page).getByRole("button", { name: "Batalkan" }).click();
  return dipesan.tautan;
}

/**
 * Pembayaran Pesanan itu tercatat sebelum "Batalkan" ditekan: QRIS-nya dibayar lewat Qrispy tiruan dengan nominal
 * itu, lalu Qrispy mengirim webhook payment.received bentuk dashboard bersignature benar, yang memicu cek status
 * dengan nominal itu sebagai amount (ADR-0004 ▶ Keputusan 2026-11-22). received_amount di webhook sengaja selalu
 * Total bayar, supaya hasilnya hanya ditentukan amount cek status.
 */
async function catatPembayaran(
  request: APIRequestContext,
  dipesan: PesananDibuka,
  amount: number,
) {
  await bayarQris(request, dipesan, amount);
  const body = JSON.stringify({
    event: "payment.received",
    data: {
      qris_id: dipesan.qrisId,
      received_amount: dipesan.totalBayar,
      paid_at: new Date().toISOString(),
    },
  });
  const secret = process.env.QRISPY_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error(
      "QRISPY_WEBHOOK_SECRET kosong, jadi webhook uji tidak bisa ditandatangani. Isi QRISPY_WEBHOOK_SECRET di .env.ci, lalu jalankan ulang `pnpm test:e2e`.",
    );
  }
  const respons = await request.post("/api/qrispy/webhook", {
    headers: {
      "Content-Type": "application/json",
      "X-Qrispy-Signature": createHmac("sha256", secret)
        .update(body)
        .digest("hex"),
    },
    data: body,
  });
  expect(respons.status()).toBe(200);
}

/** Riwayat status Pesanan itu, dari yang paling lama. */
function riwayatStatus(pesananId: string) {
  return db
    .select({
      status: riwayatStatusPesanan.status,
      pelaku: riwayatStatusPesanan.pelaku,
    })
    .from(riwayatStatusPesanan)
    .where(eq(riwayatStatusPesanan.pesananId, pesananId))
    .orderBy(asc(riwayatStatusPesanan.waktu));
}

/**
 * Checkout sampai Halaman bayar, mencatat pembayarannya lewat webhook sehingga Pesanan sudah Selesai,
 * lalu menekan "Batalkan" dari Halaman bayar yang masih terbuka. Hasilnya Pesanan itu.
 */
async function batalkanSetelahSelesai(
  page: Page,
  request: APIRequestContext,
  namaProduk: string,
) {
  const dipesan = await bukaHalamanBayar(page, namaProduk);
  await catatPembayaran(request, dipesan, dipesan.totalBayar);
  expect(await riwayatStatus(dipesan.id)).toEqual([
    { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
    { status: "Selesai", pelaku: "Qrispy" },
  ]);
  await expect(
    page.getByRole("heading", { level: 1, name: "Pembayaran" }),
  ).toBeVisible();
  await isi(page).getByRole("button", { name: "Batalkan" }).click();
  return dipesan;
}

// Issue T20-b dan PRD §5.8 (▶ Keputusan 2026-11-12): bila Qrispy menolak pembatalan karena tagihannya
// sudah dibayar, Pembeli melihat Halaman Pesanan Selesai beserta pesan penjelas. Pesan itu hanya tampil
// tepat setelah pembatalan, jadi tidak tampil lagi setelah halamannya dimuat ulang.
test("bila Qrispy tiruan menolak pembatalan karena QRIS-nya sudah dibayar, Pembeli melihat Halaman Pesanan Selesai dengan pesan penjelas, yang hilang setelah dimuat ulang", async ({
  page,
  request,
}) => {
  await batalkanSetelahDibayar(page, request, "Pembatalan Dibayar");

  await expect(
    page.getByRole("heading", { level: 1, name: "Pesanan" }),
  ).toBeVisible();
  await expect(isi(page).getByText("Selesai", { exact: true })).toBeVisible();
  const pesan = isi(page).getByText(PESAN_SUDAH_DIBAYAR, { exact: true });
  await expect(pesan).toBeVisible();
  // Tanda di alamat dihapus tanpa membuat ulang halaman, jadi pesannya tetap tampil.
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);
  await expect(pesan).toBeVisible();

  await page.reload();
  await expect(isi(page).getByText("Selesai", { exact: true })).toBeVisible();
  await expect(pesan).toHaveCount(0);
});

// Issue T20-b: Tautan Pesanan Selesai yang sama, yang disalin dari bilah alamat tepat setelah pembatalan,
// tidak menampilkan pesan penjelas di konteks browser lain.
test("Tautan Pesanan Selesai yang sama di konteks browser lain tidak menampilkan pesan penjelas pembatalan", async ({
  page,
  request,
  browser,
  baseURL,
}) => {
  const tautan = await batalkanSetelahDibayar(
    page,
    request,
    "Pembatalan Dibayar Lain",
  );
  await expect(
    isi(page).getByText(PESAN_SUDAH_DIBAYAR, { exact: true }),
  ).toBeVisible();
  // Bilah alamat berisi Tautan Pesanan itu saja, sama seperti Tautan Pesanan di email.
  await expect(page).toHaveURL(`${baseURL}/pesanan/${tautan}`);

  const browserLain = await konteksTanpaPengumuman(browser, { baseURL });
  try {
    const halamanLain = await browserLain.newPage();
    await halamanLain.goto(page.url());
    await expect(
      isi(halamanLain).getByText("Selesai", { exact: true }),
    ).toBeVisible();
    await expect(
      isi(halamanLain).getByText(PESAN_SUDAH_DIBAYAR, { exact: true }),
    ).toHaveCount(0);
  } finally {
    await browserLain.close();
  }
});

// Issue T20-c dan PRD §5.8 (▶ Keputusan 2026-11-12 #99): pembayarannya tercatat beberapa detik sebelum
// "Batalkan" diproses, jadi Pesanan sudah Selesai. Pembeli melihat Halaman Pesanan Selesai beserta pesan
// penjelas, yang hanya tampil tepat setelah pembatalan, sama seperti T20-b.
test("Pesanan yang sudah Selesai sebelum Batalkan diproses: Pembeli yang menekan Batalkan dari Halaman bayar yang masih terbuka melihat Halaman Pesanan Selesai dengan pesan penjelas, yang hilang setelah dimuat ulang", async ({
  page,
  request,
}) => {
  const dipesan = await batalkanSetelahSelesai(
    page,
    request,
    "Pembatalan Sudah Selesai",
  );

  await expect(
    page.getByRole("heading", { level: 1, name: "Pesanan" }),
  ).toBeVisible();
  await expect(isi(page).getByText("Selesai", { exact: true })).toBeVisible();
  const pesan = isi(page).getByText(PESAN_SUDAH_DIBAYAR, { exact: true });
  await expect(pesan).toBeVisible();
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);
  await expect(pesan).toBeVisible();
  // Pesanan itu tidak dibatalkan.
  expect(await riwayatStatus(dipesan.id)).toEqual([
    { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
    { status: "Selesai", pelaku: "Qrispy" },
  ]);

  await page.reload();
  await expect(isi(page).getByText("Selesai", { exact: true })).toBeVisible();
  await expect(pesan).toHaveCount(0);
});

// Issue T20-c: dalam keadaan yang sama, Tautan Pesanan itu di konteks browser lain tidak menampilkan pesan
// penjelas.
test("Tautan Pesanan yang sudah Selesai sebelum Batalkan diproses tidak menampilkan pesan penjelas di konteks browser lain", async ({
  page,
  request,
  browser,
  baseURL,
}) => {
  const { tautan } = await batalkanSetelahSelesai(
    page,
    request,
    "Pembatalan Sudah Selesai Lain",
  );
  await expect(
    isi(page).getByText(PESAN_SUDAH_DIBAYAR, { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(`${baseURL}/pesanan/${tautan}`);

  const browserLain = await konteksTanpaPengumuman(browser, { baseURL });
  try {
    const halamanLain = await browserLain.newPage();
    await halamanLain.goto(page.url());
    await expect(
      isi(halamanLain).getByText("Selesai", { exact: true }),
    ).toBeVisible();
    await expect(
      isi(halamanLain).getByText(PESAN_SUDAH_DIBAYAR, { exact: true }),
    ).toHaveCount(0);
  } finally {
    await browserLain.close();
  }
});

// Issue T20-c dan PRD §5.8 (▶ Keputusan 2026-11-12 #99): pembayaran dengan nominal kurang (§5.9) tercatat
// sebelum "Batalkan" diproses, jadi Pesanan sudah Bermasalah. Halaman Pesanan Bermasalah tampil tanpa
// pesan penjelas pembatalan. Nominal kurangnya amount cek status yang dipicu webhook (T82).
test("Pesanan yang sudah Bermasalah saat Batalkan diproses menampilkan Halaman Pesanan Bermasalah tanpa pesan penjelas", async ({
  page,
  request,
}) => {
  const dipesan = await bukaHalamanBayar(page, "Pembatalan Bermasalah");
  await catatPembayaran(request, dipesan, dipesan.totalBayar - 1);
  expect(await riwayatStatus(dipesan.id)).toEqual([
    { status: "Menunggu Pembayaran", pelaku: "Pembeli" },
    { status: "Bermasalah", pelaku: "Qrispy" },
  ]);
  await expect(
    page.getByRole("heading", { level: 1, name: "Pembayaran" }),
  ).toBeVisible();

  await isi(page).getByRole("button", { name: "Batalkan" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Pesanan" }),
  ).toBeVisible();
  await expect(
    isi(page).getByText("Bermasalah", { exact: true }),
  ).toBeVisible();
  await expect(
    isi(page).getByText(
      "Pembayaran Anda sudah kami terima, tetapi Item stok belum bisa dikirim. Hubungi kami lewat WhatsApp.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    isi(page).getByText(PESAN_SUDAH_DIBAYAR, { exact: true }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(`/pesanan/${dipesan.tautan}`);
});

// docs/DESIGN.md Buttons dan prototipe Halaman bayar: "Batalkan" adalah tombol kedua di bilah lekat, di
// samping "Simpan gambar QR".
test('di ponsel, tombol kedua "Batalkan" menempel di bilah lekat di samping "Simpan gambar QR"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const produkId = await sisipkanProduk({
    nama: `Pembatalan Bilah ${akhiran}`,
    varian: [{ nama: "1 Bulan", hargaJual: 50000, Tersedia: 3 }],
  });
  await page.goto(`/produk/${produkId}`);
  await page.getByRole("button", { name: /^Beli/ }).click();
  await page
    .getByRole("textbox", { name: "Email" })
    .fill(`budi-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Bayar dengan QRIS" }).click();
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);

  const bilah = page.locator("[data-bilah-lekat]");
  const batalkan = bilah.getByRole("button", { name: "Batalkan" });
  const simpan = bilah.getByRole("link", { name: "Simpan gambar QR" });
  await expect(batalkan).toBeInViewport({ ratio: 1 });
  await expect(simpan).toBeInViewport({ ratio: 1 });
  const kotakBatalkan = (await batalkan.boundingBox())!;
  const kotakSimpan = (await simpan.boundingBox())!;
  expect(kotakBatalkan.x + kotakBatalkan.width).toBeLessThan(kotakSimpan.x);
  // Teks kedua tombol tidak terpotong dan halaman tidak bisa digulir ke samping.
  for (const tombol of [batalkan, simpan]) {
    expect(
      await tombol.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
  ).toBe(false);
});

// Issue T20: pembatalan dengan token Tautan Pesanan yang salah ditolak di server, walaupun isian form di
// browser diubah. Pesan penolakannya tampil di bilah lekat tepat di atas tombol "Batalkan", sehingga
// terlihat di ponsel tanpa menggulir halaman.
test("pembatalan dengan Tautan Pesanan yang diubah di browser ditolak, pesannya tampil di atas tombol Batalkan, dan Pesanan tetap Menunggu Pembayaran", async ({
  page,
}) => {
  const produkId = await sisipkanProduk({
    nama: `Pembatalan Ditolak ${akhiran}`,
    varian: [{ nama: "1 Bulan", hargaJual: 50000, Tersedia: 3 }],
  });
  const email = `budi-${randomUUID()}@example.test`;
  await page.goto(`/produk/${produkId}`);
  await page.getByRole("button", { name: /^Beli/ }).click();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Bayar dengan QRIS" }).click();
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);

  await page
    .locator('input[name="tautan"]')
    .evaluate((el: HTMLInputElement) => (el.value = "bukan-tautan"));
  const bilah = page.locator("[data-bilah-lekat]");
  await bilah.getByRole("button", { name: "Batalkan" }).click();

  const pesan = bilah.getByRole("alert");
  await expect(pesan).toHaveText(
    "Tautan Pesanan ini tidak dikenal, jadi tidak ada Pesanan yang dibatalkan. Buka lagi Pesanan Anda lewat Tautan Pesanan-nya, lalu tekan Batalkan.",
  );
  await expect(pesan).toBeInViewport({ ratio: 1 });
  const kotakPesan = (await pesan.boundingBox())!;
  const kotakTombol = (await bilah
    .getByRole("button", { name: "Batalkan" })
    .boundingBox())!;
  expect(kotakPesan.y + kotakPesan.height).toBeLessThanOrEqual(kotakTombol.y);
  await expect(
    page.getByRole("heading", { level: 1, name: "Pembayaran" }),
  ).toBeVisible();
  const [dipesan] = await db
    .select({ status: pesanan.status })
    .from(pesanan)
    .where(eq(pesanan.email, email));
  expect(dipesan.status).toBe("Menunggu Pembayaran");
});
