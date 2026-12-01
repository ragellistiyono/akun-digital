export const JUMLAH_PESANAN_MINIMUM = 1;

export function jumlahPesananSah(jumlah: number) {
  return Number.isSafeInteger(jumlah) && jumlah >= JUMLAH_PESANAN_MINIMUM;
}

export function batasJumlahPesanan(stokVarian: number, sisaJatah = stokVarian) {
  return Math.min(stokVarian, sisaJatah);
}

/** Tidak ada jumlah yang bisa dipilih bila batasnya nol. */
export function batasiJumlahPesanan(jumlah: number, maksimum: number) {
  return Math.min(
    jumlahPesananSah(jumlah) ? jumlah : JUMLAH_PESANAN_MINIMUM,
    maksimum,
  );
}

export function periksaJumlahPesanan(jumlah: number, stokVarian: number) {
  if (!jumlahPesananSah(jumlah)) return { hasil: "jumlah-tidak-sah" } as const;
  if (stokVarian === 0) return { hasil: "stok-habis" } as const;
  if (jumlah > stokVarian) return { hasil: "stok-kurang", stokVarian } as const;
  return { hasil: "boleh" } as const;
}

/** Mengubah Harga jual atau Harga modal per Item stok menjadi nilai satu Pesanan. */
export function hargaPesanan(hargaSatuan: number, jumlah: number): number;
export function hargaPesanan(
  hargaSatuan: number | null,
  jumlah: number,
): number | null;
export function hargaPesanan(hargaSatuan: number | null, jumlah: number) {
  return hargaSatuan === null ? null : hargaSatuan * jumlah;
}

/** Menampilkan Harga jual per Item stok dari nilai Pesanan yang sudah dinilai ulang. */
export function hargaPerItemStok(hargaJual: number, jumlah: number) {
  return hargaJual / jumlah;
}
