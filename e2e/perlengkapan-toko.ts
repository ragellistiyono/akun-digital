import {
  test as dasar,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
} from "@playwright/test";

import { KUNCI_PENGUMUMAN_TELEGRAM } from "../src/app/(toko)/_components/pengumuman-telegram";

export * from "@playwright/test";

/** Untuk skenario yang menguji alur lain dan dimulai setelah pengumuman sudah dilihat. */
async function lewatiPengumuman(context: BrowserContext) {
  await context.addInitScript((kunci) => {
    window.sessionStorage.setItem(kunci, "1");
  }, KUNCI_PENGUMUMAN_TELEGRAM);
}

export async function konteksTanpaPengumuman(
  browser: Browser,
  opsi?: BrowserContextOptions,
) {
  const context = await browser.newContext(opsi);
  await lewatiPengumuman(context);
  return context;
}

export const test = dasar.extend({
  context: async ({ context }, lanjutkan) => {
    await lewatiPengumuman(context);
    await lanjutkan(context);
  },
});
