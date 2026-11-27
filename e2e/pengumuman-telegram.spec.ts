import { expect, test } from "@playwright/test";

const JUDUL = "GRUP TELEGRAM MIWE DIGITAL STORE";

test("pengumuman tampil sekali per sesi toko, dan tidak tampil di halaman Admin", async ({
  page,
  context,
}) => {
  await page.goto("/admin");
  await expect(page.getByRole("dialog", { name: JUDUL })).toHaveCount(0);

  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: JUDUL });
  await expect(dialog).toBeVisible();
  const tautan = dialog.getByRole("link", { name: "Buka grup Telegram" });
  await expect(tautan).toHaveAttribute(
    "href",
    "https://t.me/+EjRke9Bmtao3MDA1",
  );
  await expect(tautan).toHaveAttribute("target", "_blank");
  await expect(tautan).toHaveAttribute("rel", "noopener noreferrer");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page
    .getByRole("link", { name: "Riwayat", exact: true })
    .first()
    .click();
  await expect(page).toHaveURL("/riwayat");
  await page.reload();
  await expect(dialog).toBeHidden();

  const sesiBaru = await context.newPage();
  await sesiBaru.goto("/riwayat");
  const dialogBaru = sesiBaru.getByRole("dialog", { name: JUDUL });
  await expect(dialogBaru).toBeVisible();
  await dialogBaru.getByRole("button", { name: "Tutup pengumuman" }).click();
  await expect(dialogBaru).toBeHidden();
});

test("di ponsel pengumuman muat di layar dan bisa ditutup lewat area luar atau tombol Nanti saja", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: JUDUL });
  await expect(dialog).toBeVisible();
  const posisi = await dialog.boundingBox();
  expect(posisi?.width).toBeLessThan(360);
  expect(posisi?.x).toBeGreaterThan(0);
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();

  const sesiBaru = await context.newPage();
  await sesiBaru.goto("/");
  const dialogBaru = sesiBaru.getByRole("dialog", { name: JUDUL });
  await dialogBaru.getByRole("button", { name: "Nanti saja" }).click();
  await expect(dialogBaru).toBeHidden();
});
