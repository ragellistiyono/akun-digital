import { cookies } from "next/headers";

import { nomorPesananSah } from "@/domain/nomor-pesanan";
import {
  COOKIE_TAUTAN_PESANAN,
  tautanDiBrowser,
} from "@/server/cookie-tautan-pesanan";
import { bacaTautanKembaliPesanan } from "@/server/pesanan";

/** Saya Bayar hanya menerima Nomor Pesanan, bukan Tautan Pesanan yang memberi akses ke Item stok. */
export async function GET(request: Request) {
  const nomor = new URL(request.url).searchParams.get("nomor");
  const tautan =
    nomor &&
    nomorPesananSah(nomor) &&
    (await bacaTautanKembaliPesanan(
      nomor,
      tautanDiBrowser((await cookies()).get(COOKIE_TAUTAN_PESANAN)?.value),
    ));

  return new Response(null, {
    status: 303,
    headers: {
      Location: tautan ? `/pesanan/${tautan}` : "/riwayat",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
