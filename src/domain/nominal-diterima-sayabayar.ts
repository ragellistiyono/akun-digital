type BahanNominalDiterima = {
  nominalUnikApi: number | null;
  catatanPembayaran: readonly {
    statusPemadanan: string;
    nominal: number | null;
  }[];
  totalBayar: number | null;
  nominal: number;
  kodeUnik: number | null;
};

/** Nominal diterima untuk tagihan paid, menurut urutan yang diputuskan pemilik. */
export function nominalDiterimaSayaBayar(bahan: BahanNominalDiterima) {
  const pembayaranCocok = bahan.catatanPembayaran.find(
    (catatan) =>
      catatan.statusPemadanan === "matched" && catatan.nominal !== null,
  );
  const calon = [
    { nominal: bahan.nominalUnikApi, sumber: "nominal-unik-api" },
    { nominal: pembayaranCocok?.nominal, sumber: "pembayaran-cocok" },
    { nominal: bahan.totalBayar, sumber: "total-bayar" },
    {
      nominal: bahan.nominal + (bahan.kodeUnik ?? 0),
      sumber: "nominal-dan-kode-unik",
    },
  ] as const;
  const dipilih = calon.find((pilihan) => pilihan.nominal != null);
  if (
    !dipilih ||
    dipilih.nominal == null ||
    dipilih.nominal < 0 ||
    !Number.isSafeInteger(dipilih.nominal)
  ) {
    return { nominalDiterima: null, sumber: null };
  }
  return { nominalDiterima: dipilih.nominal, sumber: dipilih.sumber };
}
