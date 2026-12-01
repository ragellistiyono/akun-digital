import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../src/server/db";
import { itemStok, pesanan } from "../src/server/db/schema";
import { sisipkanProduk } from "../src/server/uji-katalog";
import { expect, test, type Page } from "./perlengkapan-toko";
import { kirimKabarSayaBayar } from "./webhook-sayabayar";

async function checkoutDuaItem(page: Page) {
  const produkId = await sisipkanProduk({
    nama: `Uji QRIS ${randomUUID().slice(0, 8)}`,
    varian: [{ nama: "1 Bulan", hargaJual: 45000, Tersedia: 3 }],
  });
  const email = `pembeli-${randomUUID()}@example.test`;
  await page.goto(`/produk/${produkId}`);
  await page.getByRole("button", { name: /^Beli/ }).click();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Tambah jumlah" }).click();
  await page.getByRole("button", { name: "Bayar dengan QRIS" }).click();
  await expect(page).toHaveURL(/\/pesanan\/[A-Za-z0-9_-]{43}$/);
  const [dipesan] = await db
    .select()
    .from(pesanan)
    .where(eq(pesanan.email, email));
  return dipesan;
}

test("webhook pembayaran berulang mengirim tepat dua Item stok dari satu Pesanan", async ({
  page,
  request,
}) => {
  const dipesan = await checkoutDuaItem(page);
  const tiruan = await request.post("/api/sayabayar-tiruan/bayar", {
    data: { qrisId: dipesan.qrisId, amount: dipesan.totalBayar },
  });
  expect(tiruan.status()).toBe(200);

  // Nominal yang dikirim dalam webhook bukan sumber kebenaran. Status detail menyatakan lunas.
  const hasil = await Promise.all([
    kirimKabarSayaBayar(request, dipesan.qrisId, "paid", 1),
    kirimKabarSayaBayar(request, dipesan.qrisId, "paid", 1),
  ]);
  for (const respons of hasil) {
    expect(respons.status()).toBe(200);
    expect(await respons.json()).toEqual({ received: true });
  }
  await page.reload();
  await expect(
    page.getByText("Selesai", { exact: true }).first(),
  ).toBeVisible();
  expect(
    await db
      .select({ status: itemStok.status })
      .from(itemStok)
      .where(eq(itemStok.pesananId, dipesan.id)),
  ).toEqual([{ status: "Terkirim" }, { status: "Terkirim" }]);
});

for (const [status, lokal] of [
  ["expired", "Kedaluwarsa"],
  ["cancelled", "Dibatalkan"],
] as const) {
  test(`webhook ${status} melepas seluruh Penahanan Item stok`, async ({
    page,
    request,
  }) => {
    const dipesan = await checkoutDuaItem(page);
    const respons = await kirimKabarSayaBayar(request, dipesan.qrisId, status);
    expect(respons.status()).toBe(200);
    await page.reload();
    await expect(page.getByText(lokal, { exact: true }).first()).toBeVisible();
    const semua = await db
      .select({ status: itemStok.status })
      .from(itemStok)
      .where(eq(itemStok.varianId, dipesan.varianId));
    expect(semua).toEqual(
      Array.from({ length: 3 }, () => ({ status: "Tersedia" })),
    );
  });
}

test("alamat kembali hanya membuka Tautan Pesanan di browser Checkout", async ({
  page,
  request,
}) => {
  const dipesan = await checkoutDuaItem(page);
  const alamat = `/pesanan/kembali?nomor=${dipesan.nomorPesanan}`;
  const [denganCookie, tanpaCookie] = await Promise.all([
    page.request.get(alamat, { maxRedirects: 0 }),
    request.get(alamat, { maxRedirects: 0 }),
  ]);
  expect(denganCookie.status()).toBe(303);
  expect(denganCookie.headers().location).toBe(`/pesanan/${dipesan.tautan}`);
  expect(denganCookie.headers()["cache-control"]).toBe("no-store");
  expect(tanpaCookie.status()).toBe(303);
  expect(tanpaCookie.headers().location).toBe("/riwayat");
});
