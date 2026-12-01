import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../src/server/db";
import { pesanan, varian } from "../src/server/db/schema";
import { sisipkanProduk } from "../src/server/uji-katalog";
import { sisipkanMember } from "../src/server/uji-member";
import { buatVoucher } from "../src/server/voucher";
import { expect, test } from "./perlengkapan-toko";

test.use({ viewport: { width: 360, height: 800 } });

test("jumlah dari Halaman Produk bisa disesuaikan di Checkout, lalu seluruh Item stok bisa disalin", async ({
  page,
  context,
  request,
}) => {
  const produkId = await sisipkanProduk({
    nama: `Uji beberapa Item stok ${randomUUID().slice(0, 8)}`,
    varian: [
      { nama: "Varian A", hargaJual: 50_000, Tersedia: 4 },
      { nama: "Varian B", hargaJual: 75_000, Tersedia: 2 },
    ],
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/produk/${produkId}`);

  const isian = page.getByRole("spinbutton", { name: "Jumlah Item stok" });
  await isian.fill("4");
  await page.getByRole("radio", { name: /Varian B/ }).check();
  await expect(isian).toHaveValue("2");
  await expect(
    page.getByRole("button", { name: "Tambah jumlah" }),
  ).toBeDisabled();
  await page.getByRole("radio", { name: /Varian A/ }).check();
  await page.getByRole("button", { name: "Tambah jumlah" }).click();
  await page.getByRole("button", { name: "Beli · Rp 150.000" }).click();
  await expect(page).toHaveURL(/\/checkout\?varianId=.*&jumlah=3$/);
  await expect(isian).toHaveValue("3");

  const kode = `JUMLAH${randomUUID().slice(0, 8).toUpperCase()}`;
  await buatVoucher({
    kode,
    jenisPotongan: "persen",
    nilai: 10,
    batasMaksimum: null,
    kuotaVoucher: null,
    batasPerEmail: null,
    minimalHargaJual: null,
    mulai: null,
    berakhir: null,
    cakupan: { jenis: "produk", daftar: [produkId] },
    aktif: true,
    khususMember: false,
  });
  await page.getByLabel("Kode voucher (opsional)").fill(kode);
  await page.getByRole("button", { name: "Pakai", exact: true }).click();
  await expect(
    page.getByText(`${kode} dipakai: potongan Rp 15.000`),
  ).toBeVisible();

  await page.getByRole("button", { name: "Kurangi jumlah" }).click();
  await expect(
    page.getByText(`${kode} dipakai: potongan Rp 10.000`),
  ).toBeVisible();
  await expect(page.getByText("Rp 50.000 × 2 = Rp 100.000")).toBeVisible();
  const email = `uji-${randomUUID()}@example.test`;
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Bayar dengan QRIS" }).click();
  await expect(page).toHaveURL(/\/pesanan\//);
  const [dipesan] = await db
    .select()
    .from(pesanan)
    .where(eq(pesanan.email, email));
  expect(dipesan).toMatchObject({
    jumlah: 2,
    hargaJual: 100_000,
    potonganVoucher: 10_000,
  });
  const pembayaran = await request.post("/api/sayabayar-tiruan/bayar", {
    data: { qrisId: dipesan.qrisId, amount: dipesan.totalBayar },
  });
  expect(pembayaran.ok()).toBe(true);

  await expect(page.getByRole("heading", { name: "Item stok 2" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByRole("button", { name: "Salin Kode", exact: true }),
  ).toHaveCount(2);
  await page.getByRole("button", { name: "Salin semua" }).click();
  const disalin = await page.evaluate(async () =>
    (await navigator.clipboard.readText()).replaceAll("\r\n", "\n"),
  );
  expect(disalin).toMatch(/Item stok 1\nKode: .+\n\nItem stok 2\nKode: .+/);
});

test("Produk gratis menampilkan perkiraan Sisa jatah dan berbagi batas di semua Varian", async ({
  page,
}) => {
  const produkId = await sisipkanProduk({
    nama: `Produk gratis uji ${randomUUID().slice(0, 8)}`,
    batasPerMember: 3,
    varian: [
      { nama: "Varian A", hargaJual: 1_000, Tersedia: 5 },
      { nama: "Varian B", hargaJual: 2_000, Tersedia: 5 },
    ],
  });
  const daftarVarian = await db
    .select({ id: varian.id, nama: varian.nama })
    .from(varian)
    .where(eq(varian.produkId, produkId));
  const idB = daftarVarian.find(({ nama }) => nama === "Varian B")?.id;
  expect(idB).toBeTruthy();
  const email = `uji-${randomUUID()}@example.test`;
  const password = "sandi-uji-member-123";
  await sisipkanMember({ email, password });
  await page.goto("/masuk");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).toHaveURL("/riwayat");

  await page.goto(`/produk/${produkId}`);
  const isian = page.getByRole("spinbutton", { name: "Jumlah Item stok" });
  await expect(isian).toHaveAttribute("max", "3");
  await isian.fill("2");
  await page.getByRole("button", { name: "Ambil gratis" }).click();
  await expect(isian).toHaveValue("2");
  await expect(
    page.getByText("Setelah pengambilan: sisa 1 dari 3"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ambil gratis" }).click();
  await expect(
    page.getByRole("heading", { name: "Item stok 2" }),
  ).toBeVisible();

  await page.goto(`/checkout?varianId=${idB}&jumlah=999`);
  await expect(isian).toHaveValue("1");
  await expect(page.getByText("Jatah Anda: sisa 1 dari 3")).toBeVisible();
  await page.getByRole("button", { name: "Ambil gratis" }).click();
  await expect(page).toHaveURL(/\/pesanan\//);
  await page.goto(`/checkout?varianId=${idB}`);
  await expect(
    page.getByRole("button", { name: "Ambil gratis" }),
  ).toBeDisabled();
  await expect(
    page.getByText(/Silakan tunggu reset berikutnya pada jam 07:00 WIB/),
  ).toBeVisible();

  await page.goto("/riwayat");
  const pesananDua = page
    .getByRole("list", { name: "Riwayat Pesanan" })
    .getByRole("link")
    .filter({ hasText: "2 Item stok" });
  await pesananDua.click();
  await expect(
    page.getByRole("heading", { name: "Item stok 2" }),
  ).toBeVisible();
});
