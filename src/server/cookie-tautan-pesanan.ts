import { TautanPesanan } from "./pesanan";

/** Cookie httpOnly untuk melanjutkan Pesanan hanya di browser yang menyimpannya (PRD §5.4 dan §6.2). */
export const COOKIE_TAUTAN_PESANAN = "tautan-pesanan";
export const PEMISAH_TAUTAN = ".";
export const BATAS_TAUTAN_DI_COOKIE = 20;

export function tautanDiBrowser(isiCookie: string | undefined) {
  return (isiCookie ?? "")
    .split(PEMISAH_TAUTAN)
    .slice(-BATAS_TAUTAN_DI_COOKIE)
    .filter((tautan) => TautanPesanan.safeParse(tautan).success);
}
