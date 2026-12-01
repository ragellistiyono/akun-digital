"use client";

import Form from "next/form";
import { useState, type ReactNode } from "react";

import {
  batasiJumlahPesanan,
  batasJumlahPesanan,
  hargaPesanan,
  JUMLAH_PESANAN_MINIMUM,
} from "@/domain/jumlah-pesanan";
import { PUKUL_RESET_JATAH } from "@/domain/produk-gratis";
import type { bacaJatahHarianProduk } from "@/server/pesanan";

import { BilahLekat } from "./bilah-lekat";
import { PemilihJumlah, useSegarkanSaatReset } from "./pemilih-jumlah";
import { teksHarga } from "./teks-harga";

/** Alamat form checkout. Varian terpilih dikirim sebagai `?varianId=…`. */
const ALAMAT_CHECKOUT = "/checkout";

type VarianBeli = {
  id: string;
  hargaJual: number;
  stokVarian: number;
  habis: boolean;
};

/**
 * Form Halaman Produk yang membuka form checkout untuk Varian terpilih. Isinya pilihan Varian (radio
 * `varianId`) atau, untuk Produk dengan satu Varian, isian tersembunyi `varianId`, beserta isi halaman
 * lainnya. Tombol utamanya (kelas `tombol`) ada di bilah lekat dan mengikuti Varian terpilih: "Beli · Rp X",
 * atau "Habis" dan tidak bisa ditekan bila Varian itu habis atau tidak ada Varian ber-stok. Tombol nonaktif
 * otomatis bergaris putus di atas `kertas-lama`. Untuk Produk gratis (`gratis`), tombolnya "Ambil gratis" (PRD §16.3,
 * §16.4).
 */
export function FormBeli({
  varian,
  gratis,
  jatah,
  terpilihAwal,
  children,
}: {
  varian: VarianBeli[];
  gratis: boolean;
  jatah: Awaited<ReturnType<typeof bacaJatahHarianProduk>> | null;
  /** id Varian yang sudah terpilih saat halaman dibuka, atau null bila tidak ada. */
  terpilihAwal: string | null;
  children: ReactNode;
}) {
  const [terpilihId, setTerpilihId] = useState(terpilihAwal);
  const [jumlahPilihan, setJumlah] = useState(JUMLAH_PESANAN_MINIMUM);
  const terpilih = varian.find((v) => v.id === terpilihId && !v.habis);
  const maksimum = batasJumlahPesanan(
    terpilih?.stokVarian ?? 0,
    jatah?.sisaJatah,
  );
  const jumlah = batasiJumlahPesanan(jumlahPilihan, maksimum);
  useSegarkanSaatReset(jatah?.resetBerikutnya);

  return (
    <Form
      action={ALAMAT_CHECKOUT}
      // Pilihan Varian tidak dipulihkan browser saat halaman dimuat ulang, supaya radio yang terpilih
      // selalu sama dengan label tombol.
      autoComplete="off"
      onChange={(event) => {
        const isian = event.target;
        if (isian instanceof HTMLInputElement && isian.name === "varianId") {
          setTerpilihId(isian.value);
          const stokBaru =
            varian.find(({ id }) => id === isian.value)?.stokVarian ?? 0;
          setJumlah(
            batasiJumlahPesanan(
              jumlahPilihan,
              batasJumlahPesanan(stokBaru, jatah?.sisaJatah),
            ),
          );
        }
      }}
    >
      {children}
      <div className="mt-6 grid gap-2">
        <PemilihJumlah jumlah={jumlah} maksimum={maksimum} ubah={setJumlah} />
        {gratis && (
          <p className="text-[16px] text-pensil-redup">
            {jatah
              ? jatah.teksJatah
              : "Sisa jatah diperiksa setelah Anda masuk."}{" "}
            Jatah direset pukul {PUKUL_RESET_JATAH}.
          </p>
        )}
        {jatah?.pesanJatahHabis && (
          <p role="status" className="text-aksi">
            {jatah.pesanJatahHabis}
          </p>
        )}
      </div>
      <BilahLekat>
        <button
          type="submit"
          disabled={maksimum === 0}
          className="tombol min-w-0"
        >
          {terpilih
            ? gratis
              ? "Ambil gratis"
              : `Beli · ${teksHarga({ hargaJual: hargaPesanan(terpilih.hargaJual, jumlah), gratis })}`
            : "Habis"}
        </button>
      </BilahLekat>
    </Form>
  );
}
