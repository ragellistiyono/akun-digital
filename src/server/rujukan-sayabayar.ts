import { z } from "zod";

const AWALAN_RUJUKAN = "sayabayar:";
const IdTagihan = z.uuid();

/** Menyimpan ID tagihan tanpa mencampurnya dengan rujukan penyedia lama. */
export function rujukanQrisSayaBayar(id: string): string {
  if (!IdTagihan.safeParse(id).success) {
    throw new Error(
      "ID tagihan Saya Bayar tidak sah. Periksa jawaban penyedia sebelum menyimpan rujukannya.",
    );
  }
  return `${AWALAN_RUJUKAN}${id}`;
}

/** ID yang boleh dipakai untuk membaca tagihan Saya Bayar, atau null untuk rujukan lain. */
export function idTagihanSayaBayar(rujukan: string): string | null {
  if (!rujukan.startsWith(AWALAN_RUJUKAN)) return null;
  const hasil = IdTagihan.safeParse(rujukan.slice(AWALAN_RUJUKAN.length));
  return hasil.success ? hasil.data : null;
}
