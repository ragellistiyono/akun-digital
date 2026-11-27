"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import {
  batasiJumlahPesanan,
  batasJumlahPesanan,
} from "@/domain/jumlah-pesanan";
import {
  NOMINAL_PESANAN_GRATIS,
  PUKUL_RESET_JATAH,
  sisaJatahSetelahAmbil,
} from "@/domain/produk-gratis";
import { rincianNominal } from "@/domain/rincian-nominal";
import { rupiah } from "@/lib/rupiah";
import { cn } from "@/lib/utils";
import type { bacaCheckout } from "@/server/pesanan";

import { BilahLekat } from "../../../_components/bilah-lekat";
import {
  PemilihJumlah,
  useSegarkanSaatReset,
} from "../../../_components/pemilih-jumlah";
import { PesanGalat } from "../../../_components/pesan-galat";
import { RincianNominal } from "../../../_components/rincian-nominal";
import { aksiAmbilGratis, type KeadaanFormAmbilGratis } from "../aksi";

type IsiCheckout = NonNullable<Awaited<ReturnType<typeof bacaCheckout>>>;

/** Panel (DESIGN.md "Cards / Containers"): padding 16 px, dan 24 px di layar lebar yang kolomnya lebih lapang. */
const PANEL = "kartu p-4 lebar:p-6";

/** Label 17 px di atas isian (DESIGN.md Inputs / Fields). */
const KELAS_LABEL = "text-[17px] leading-tight";

/** Tulisan di bawah rincian Pesanan gratis, "Gratis" (PRD §16.4). */
const { keterangan: KETERANGAN_GRATIS } = rincianNominal("Gratis");

/**
 * Checkout Produk gratis untuk Member yang sedang login (PRD §16.3, UAT-P3), berurutan: email Member yang tidak bisa
 * diubah (PRD §5.2), rincian Pesanan gratis berisi "Total bayar Rp 0" lalu tulisan "Gratis" (PRD §16.4), baris "Jatah
 * Anda: sisa N dari M", lalu tombol "Ambil gratis" di bilah lekat. Tidak ada isian kode voucher dan tidak ada pilihan
 * Metode. Tata letaknya sama dengan form checkout biasa (DESIGN.md "Tata letak halaman", pola Dua kolom): Produk dan
 * email di kolom kiri, rincian, jatah, dan tombol di kolom kanan.
 *
 * Bila Sisa jatah sudah 0, tombol "Ambil gratis" dinonaktifkan dan pesan jatah habis tampil.
 * "Ambil gratis" langsung berjalan tanpa dialog penegasan, dan selama diproses tombolnya bertuliskan "Mengambil…".
 * Penolakannya tampil sebagai pesan galat di atas tombol. Sisa jatah dan pesannya datang dari server (sisaJatah).
 */
export function FormAmbilGratis({
  checkout,
  jatah,
  emailMember,
}: {
  checkout: IsiCheckout;
  jatah: NonNullable<IsiCheckout["jatah"]>;
  emailMember: string;
}) {
  const [keadaan, aksi, sedangMemproses] = useActionState<
    KeadaanFormAmbilGratis,
    FormData
  >(aksiAmbilGratis, {});
  const [jumlahPilihan, setJumlah] = useState(checkout.jumlah);
  const masihSiklusSama =
    keadaan.resetBerikutnya === undefined ||
    keadaan.resetBerikutnya === jatah.resetBerikutnya.toISOString();
  const sisa =
    (masihSiklusSama ? keadaan.sisaJatah : undefined) ?? jatah.sisaJatah;
  const maksimum = batasJumlahPesanan(
    keadaan.stokVarian ?? checkout.stokVarian,
    sisa,
  );
  const jumlah = batasiJumlahPesanan(jumlahPilihan, maksimum);
  const galat = masihSiklusSama ? keadaan.galat : undefined;
  useSegarkanSaatReset(jatah.resetBerikutnya);

  return (
    <form action={aksi} noValidate className="tata-dua-kolom mt-6">
      <input type="hidden" name="varianId" value={checkout.varianId} />

      <div className="flex min-w-0 flex-col gap-6">
        <p className={cn(PANEL, "-rotate-[0.6deg] [overflow-wrap:anywhere]")}>
          <span className="font-spidol text-[20px] font-bold">
            {checkout.namaProduk}
          </span>{" "}
          <span className="text-pensil-redup">· {checkout.namaVarian}</span>
        </p>

        <PemilihJumlah jumlah={jumlah} maksimum={maksimum} ubah={setJumlah} />

        <div className="flex flex-col gap-2">
          <label htmlFor="email" className={KELAS_LABEL}>
            Email
          </label>
          <input
            id="email"
            type="email"
            value={emailMember}
            readOnly
            aria-describedby="email-keterangan"
            className="isian"
          />
          <p id="email-keterangan" className="text-[15px] text-pensil-redup">
            Pastikan email benar, detail pesanan dikirim ke sini.
          </p>
        </div>
      </div>

      <div className="min-w-0 lebar:sticky lebar:top-24">
        <section aria-label="Rincian pembayaran" className={PANEL}>
          <RincianNominal
            baris={[]}
            total={{
              label: "Total bayar",
              nilai: rupiah(NOMINAL_PESANAN_GRATIS.totalBayar),
            }}
          />
          <p className="mt-3 text-[16px] text-pensil-redup">
            {KETERANGAN_GRATIS}
          </p>
        </section>
        <div aria-live="polite" className="mt-4 text-[18px]">
          <p>
            Jatah Anda: sisa {sisa} dari {jatah.batasPerMember}
          </p>
          {jumlah > 0 && (
            <p>
              Setelah pengambilan: sisa {sisaJatahSetelahAmbil(sisa, jumlah)}{" "}
              dari {jatah.batasPerMember}
            </p>
          )}
          <p className="mt-2 text-[16px] text-pensil-redup">
            Jatah direset setiap hari pukul {PUKUL_RESET_JATAH}.
          </p>
        </div>
        {galat && <PesanGalat pesan={galat} className="mt-4" />}
        {!galat && jatah.pesanJatahHabis && (
          <p role="status" className={cn(PANEL, "mt-4 text-aksi")}>
            {jatah.pesanJatahHabis}
          </p>
        )}
        {!galat && maksimum === 0 && sisa > 0 && (
          <p className="mt-4 text-aksi">
            Stok Varian ini habis. Pilih Varian lain.
          </p>
        )}
        <p className="mt-4 text-[15px] text-pensil-redup">
          Dengan mengambil, Anda menyetujui{" "}
          <Link
            href="/syarat-ketentuan"
            className="text-pulpen underline decoration-2 underline-offset-4"
          >
            Syarat &amp; Ketentuan
          </Link>
          .
        </p>
        <BilahLekat>
          <button
            type="submit"
            disabled={sedangMemproses || maksimum === 0}
            className="tombol"
          >
            {sedangMemproses ? "Mengambil…" : "Ambil gratis"}
          </button>
        </BilahLekat>
      </div>
    </form>
  );
}
