import { createHmac, timingSafeEqual } from "node:crypto";

/** Saya Bayar menandatangani isi permintaan asli, termasuk spasi dan akhir barisnya. */
export function tandaTanganSayaBayarSah(
  isiMentah: string,
  tandaTangan: string | null,
  rahasia: string,
): boolean {
  if (!tandaTangan || !rahasia) return false;
  const diterima = Buffer.from(tandaTangan, "utf8");
  const diharapkan = Buffer.from(
    createHmac("sha256", rahasia).update(isiMentah, "utf8").digest("hex"),
    "utf8",
  );
  return (
    diterima.length === diharapkan.length &&
    timingSafeEqual(diterima, diharapkan)
  );
}
