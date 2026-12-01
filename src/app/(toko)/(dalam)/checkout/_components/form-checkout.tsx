"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useActionState, useRef, useState, useTransition } from "react";

import { bayarSaldo, type BayarSaldo, type Metode } from "@/domain/bayar-saldo";
import {
  batasiJumlahPesanan,
  hargaPerItemStok,
  hargaPesanan,
} from "@/domain/jumlah-pesanan";
import { kodeBaku } from "@/domain/kode-voucher";
import {
  NOMINAL_QRIS_MAKSIMUM,
  nominalTagihanQris,
  tagihanQrisDalamBatas,
} from "@/domain/total-bayar";
import { rupiah } from "@/lib/rupiah";
import { cn } from "@/lib/utils";
import type { bacaCheckout } from "@/server/pesanan";

import { BilahLekat } from "../../../_components/bilah-lekat";
import { PemilihJumlah } from "../../../_components/pemilih-jumlah";
import { PesanGalat } from "../../../_components/pesan-galat";
import { RincianNominal } from "../../../_components/rincian-nominal";
import { TombolWhatsApp } from "../../../_components/tombol-whatsapp";
import { denganTujuan } from "../../daftar/tujuan";
import {
  aksiCheckout,
  aksiPakaiVoucher,
  type HasilPakaiVoucher,
  type KeadaanFormCheckout,
} from "../aksi";

type IsiCheckout = NonNullable<Awaited<ReturnType<typeof bacaCheckout>>>;

/** Panel (DESIGN.md "Cards / Containers"): padding 16 px, dan 24 px di layar lebar yang kolomnya lebih lapang. */
const PANEL = "kartu p-4 lebar:p-6";

/** Label 17 px di atas isian (DESIGN.md Inputs / Fields). */
const KELAS_LABEL = "text-[17px] leading-tight";

/**
 * Tautan di dalam teks: pulpen biru yang digarisbawahi. Tautan ini hanya dipasang di atas `kertas` atau
 * `permukaan`, supaya kontrasnya cukup.
 */
const KELAS_TAUTAN = "text-pulpen underline decoration-2 underline-offset-4";

/** Halaman Top up (PRD §15.3). */
const ALAMAT_TOP_UP = "/akun/top-up";

/** Halaman Daftar yang membawa Member baru ke halaman Top up setelah Kode verifikasi benar (PRD §7.3). */
const ALAMAT_DAFTAR_LALU_TOP_UP = denganTujuan("/daftar", ALAMAT_TOP_UP);

/**
 * Pilihan Metode (PRD §15.7), dengan tampilan kartu radio seperti Pilihan Varian (DESIGN.md "Pilihan Varian"):
 * "Saldo (Rp X)" dan "QRIS" untuk Member. Pilihan Saldo yang saldonya kurang bergaris putus-putus, beropasitas 60%,
 * tidak bisa dipilih, dan di bawahnya tertulis "Saldo kurang Rp X. Top up dulu." dengan kata "Top up" menaut ke
 * halaman Top up. Kecukupan saldo dan selisihnya datang dari server (bayarSaldo).
 *
 * Tamu (`saldo` null) melihat pilihan "Saldo" tanpa nominal dengan tampilan yang sama seperti saldo kurang, dan di
 * bawahnya "Bayar pakai saldo khusus Member. Masuk, atau Daftar lalu top up." (PRD §15.7 ▶ Keputusan 2026-11-22).
 * "Masuk" membuka halaman Masuk dengan alamat kembali ke Checkout ini (`alamatMasuk`), dan "Daftar" membuka halaman
 * Daftar dengan tujuan halaman Top up. Kalimat di bawah pilihan Saldo berada di luar kartu yang diredupkan, supaya
 * tautannya terbaca penuh (DESIGN.md Inputs / Fields ▶ Keputusan 2026-11-22).
 */
function PilihanMetode({
  saldo,
  metode,
  pilih,
  alamatMasuk,
  qrisTersedia,
}: {
  saldo: BayarSaldo | null;
  metode: Metode;
  pilih: (metode: Metode) => void;
  alamatMasuk: string;
  qrisTersedia: boolean;
}) {
  const pilihan: { nilai: Metode; label: string; bisaDipilih: boolean }[] = [
    {
      nilai: "Saldo",
      label: saldo ? `Saldo (${rupiah(saldo.saldo)})` : "Saldo",
      bisaDipilih: saldo?.saldoCukup ?? false,
    },
    { nilai: "QRIS", label: "QRIS", bisaDipilih: qrisTersedia },
  ];
  return (
    <div className="flex flex-col gap-2">
      <p id="judul-metode" className={KELAS_LABEL}>
        Bayar dengan
      </p>
      <div
        role="radiogroup"
        aria-labelledby="judul-metode"
        className="grid gap-3"
      >
        {pilihan.map(({ nilai, label, bisaDipilih }) => (
          <div key={nilai} className="flex flex-col gap-2">
            <label
              // Garis terpilih 3 px diimbangi padding 13 px, supaya isinya tidak bergeser saat dipilih.
              className={cn(
                "grid grid-cols-[28px_minmax(0,1fr)] items-center gap-3 rounded-coret-md border-2 border-pensil bg-permukaan p-3.5 transition-[border-color,background-color,box-shadow] duration-100 ease-out motion-reduce:transition-none has-checked:border-[3px] has-checked:border-pulpen has-checked:bg-postit has-checked:p-[13px] has-checked:text-teks-postit has-checked:shadow-coret-kecil",
                bisaDipilih
                  ? "cursor-pointer hover:border-pulpen"
                  : "cursor-not-allowed border-dashed opacity-60",
              )}
            >
              <input
                type="radio"
                name="metode"
                value={nilai}
                checked={metode === nilai}
                disabled={!bisaDipilih}
                onChange={() => pilih(nilai)}
                className="grid size-7 cursor-pointer appearance-none place-items-center rounded-coret-bulat border-2 border-pensil before:size-3.5 before:scale-0 before:rounded-coret-bulat before:bg-teks-postit checked:border-teks-postit checked:before:scale-100 disabled:cursor-not-allowed disabled:border-dashed"
              />
              <span className="text-[18px] [overflow-wrap:anywhere]">
                {label}
              </span>
            </label>
            {nilai === "QRIS" && !bisaDipilih && (
              <p className="text-[16px] text-pensil-redup">
                QRIS hanya bisa dibuat hingga {rupiah(NOMINAL_QRIS_MAKSIMUM)}{" "}
                sebelum Kode unik. Kurangi jumlah atau bayar dengan Saldo.
              </p>
            )}
            {nilai === "Saldo" && !bisaDipilih && (
              <p className="text-[16px] text-pensil-redup">
                {saldo ? (
                  <>
                    Saldo kurang {rupiah(saldo.kurang)}.{" "}
                    <Link href={ALAMAT_TOP_UP} className={KELAS_TAUTAN}>
                      Top up
                    </Link>{" "}
                    dulu.
                  </>
                ) : (
                  <>
                    Bayar pakai saldo khusus Member.{" "}
                    <Link href={alamatMasuk} className={KELAS_TAUTAN}>
                      Masuk
                    </Link>
                    , atau{" "}
                    <Link
                      href={ALAMAT_DAFTAR_LALU_TOP_UP}
                      className={KELAS_TAUTAN}
                    >
                      Daftar
                    </Link>{" "}
                    lalu top up.
                  </>
                )}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Hasil tombol "Pakai" beserta keadaan form saat tombol itu ditekan. Keadaan itu menentukan mana yang lebih baru:
 * hasil "Pakai", atau hasil "Bayar dengan QRIS" sesudahnya.
 */
type PakaiVoucher = {
  /** Kode di isian saat "Pakai" ditekan, belum dibakukan. */
  kode: string;
  jumlah: number;
  hasil: HasilPakaiVoucher;
  keadaan: KeadaanFormCheckout;
};

/**
 * Form checkout satu Varian (PRD §5.2, UAT-E7): isian email dengan pengingatnya dan isian kode voucher yang
 * opsional, rincian perkiraan dengan Kode unik yang belum diketahui (DESIGN.md "Rincian Total bayar"), kalimat
 * Syarat & Ketentuan bertaut tanpa kotak centang, lalu tombol "Bayar dengan QRIS" di bilah lekat. Di layar
 * lebar, isian dan rinciannya menjadi dua kolom sama lebar (DESIGN.md "Tata letak halaman", pola Dua kolom),
 * dan kolom rincian lekat di bawah bilah atas.
 *
 * Kode voucher tampil dalam huruf kapital dengan tombol kedua "Pakai" di sebelahnya (DESIGN.md Inputs, isian
 * gabung). "Pakai" langsung memeriksa kode itu (PRD §8.7 ▶ Keputusan 2026-11-17): bila diterima, tampil
 * "<KODE> dipakai: potongan Rp X" berwarna `st-selesai`, dan rincian menampilkan "Potongan voucher (KODE)" beserta
 * Perkiraan bayar yang baru; bila ditolak, tampil pesan penolakannya. Kode diperiksa sekali lagi saat Pesanan
 * dibuat. Bila Voucher ditolak saat itu, pesan penolakannya tampil di isian kode, dan kodenya tetap berisi. Pesan
 * Voucher khusus Member diberi tautan Masuk yang membawa Member kembali ke Checkout Varian ini setelah login, dengan
 * isian kode berisi kode yang ditolak itu (`kodeVoucher`). "Pakai" tidak ditekan otomatis (PRD §8.7 ▶ Keputusan
 * 2026-11-17).
 *
 * Penolakan checkout karena email milik Member nonaktif diberi tombol WhatsApp di bawah pesannya, sama seperti login
 * Member nonaktif (PRD §5.2 ▶ Keputusan 2026-11-17). Tanpa nomor WhatsApp toko, hanya pesannya yang tampil.
 *
 * Bila Member sedang login (`emailMember`), isian email sudah berisi email Member dan tidak bisa diubah
 * (PRD §5.2). Server tetap memakai email dari sesi Member, bukan dari isian ini.
 *
 * Member juga memilih Metode, Saldo atau QRIS (PRD §15.7). Tamu (`checkout.saldo` null) melihat pilihan Saldo yang
 * tidak bisa dipilih beserta ajakan Masuk atau Daftar, sehingga Tamu membayar dengan QRIS (PRD §15.7 ▶ Keputusan
 * 2026-11-22). Kecukupan saldo diambil dari hasil "Pakai" yang diterima, atau dari Checkout tanpa Voucher bila belum
 * ada, jadi kecukupannya ikut berubah setiap kali hasil "Pakai" mengubah potongan. Pilihan awalnya Saldo bila saldo
 * cukup dan QRIS bila tidak; pilihan yang ditekan Pembeli dipertahankan selama saldonya cukup. Dengan Saldo, rincian
 * berisi Harga jual, potongan voucher, dan Total bayar tanpa Kode unik, dan tombolnya "Bayar Rp X dengan saldo".
 */
export function FormCheckout({
  checkout,
  emailMember,
  kodeVoucher,
}: {
  checkout: IsiCheckout;
  emailMember: string | null;
  kodeVoucher: string;
}) {
  const [keadaan, aksi, sedangMemproses] = useActionState<
    KeadaanFormCheckout,
    FormData
  >(aksiCheckout, { email: emailMember ?? "", kodeVoucher });
  const galatEmail = keadaan.galat?.email;
  const galatCheckout = keadaan.galat?.checkout;
  const maksimum = keadaan.stokVarian ?? checkout.stokVarian;
  const [jumlahPilihan, setJumlah] = useState(checkout.jumlah);
  const jumlah = batasiJumlahPesanan(jumlahPilihan, maksimum);

  const isianEmail = useRef<HTMLInputElement>(null);
  const isianKode = useRef<HTMLInputElement>(null);
  const permintaanVoucher = useRef(0);
  const [pakai, setPakai] = useState<PakaiVoucher | null>(null);
  const [sedangMemeriksa, mulaiMemeriksa] = useTransition();

  // Penolakan Voucher dari "Bayar dengan QRIS" yang datang setelah "Pakai" menggantikan hasil "Pakai" itu.
  // Galat checkout lain tidak, karena kode voucher-nya tidak berubah.
  const pakaiLebihBaru = pakai !== null && pakai.keadaan === keadaan;
  const hasilPakai =
    pakai &&
    pakai.jumlah === jumlah &&
    (pakaiLebihBaru || !keadaan.galat?.kodeVoucher)
      ? pakai.hasil
      : null;
  const voucherDipakai = hasilPakai?.diterima ? hasilPakai : null;

  const [metodeDitekan, setMetodeDitekan] = useState<Metode | null>(null);
  const hargaJual =
    voucherDipakai?.hargaJual ?? hargaPesanan(checkout.hargaJual, jumlah);
  const potonganVoucher = voucherDipakai?.potonganVoucher ?? 0;
  const { nominal: perkiraanBayar } = nominalTagihanQris({
    hargaJual,
    potonganVoucher,
  });
  const saldoMember = (voucherDipakai ? voucherDipakai.saldo : checkout.saldo)
    ?.saldo;
  const saldo =
    saldoMember === undefined
      ? null
      : bayarSaldo({ saldo: saldoMember, hargaJual, potonganVoucher });
  const qrisTersedia = tagihanQrisDalamBatas(perkiraanBayar);
  const metode: Metode =
    saldo === null || !saldo.saldoCukup
      ? "QRIS"
      : (metodeDitekan ?? saldo.pilihanAwal);
  const rincianSaldo = metode === "Saldo" ? saldo : null;
  const penolakanVoucher =
    !pakaiLebihBaru && keadaan.galat?.kodeVoucher
      ? {
          kode: keadaan.kodeVoucher,
          pesan: keadaan.galat.kodeVoucher,
          khususMember: keadaan.voucherKhususMember === true,
        }
      : pakai && hasilPakai && !hasilPakai.diterima
        ? { kode: pakai.kode, ...hasilPakai }
        : null;
  // Kode voucher dibawa dalam bentuk bakunya (PRD §8.1), seperti yang tampil di isiannya.
  const alamatKembali = `/checkout?${new URLSearchParams({
    varianId: checkout.varianId,
    ...(jumlah > 1 && { jumlah: String(jumlah) }),
    ...(penolakanVoucher && {
      kodeVoucher: kodeBaku(penolakanVoucher.kode),
    }),
  })}`;
  const alamatMasuk = `/masuk?${new URLSearchParams({ kembali: alamatKembali })}`;

  /**
   * Tombol "Pakai" memeriksa kode di isian dengan email yang sedang diisi (PRD §8.7 ▶ Keputusan 2026-11-17). Isian
   * kode yang kosong menghapus hasil "Pakai" sebelumnya tanpa pemeriksaan.
   */
  function pakaiVoucher(jumlahDiperiksa: number) {
    const permintaan = ++permintaanVoucher.current;
    const kode = isianKode.current?.value.trim() ?? "";
    if (kode === "" || jumlahDiperiksa === 0) {
      setPakai(null);
      return;
    }
    const email = isianEmail.current?.value ?? "";
    const keadaanSaatDitekan = keadaan;
    mulaiMemeriksa(async () => {
      const hasil = await aksiPakaiVoucher({
        varianId: checkout.varianId,
        jumlah: jumlahDiperiksa,
        kode,
        email,
      });
      if (permintaan === permintaanVoucher.current) {
        setPakai({
          kode,
          jumlah: jumlahDiperiksa,
          hasil,
          keadaan: keadaanSaatDitekan,
        });
      }
    });
  }

  function ubahJumlah(baru: number) {
    if (baru === jumlah) return;
    setJumlah(baru);
    if (hasilPakai || sedangMemeriksa) {
      setPakai(null);
      pakaiVoucher(baru);
    }
  }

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

        <PemilihJumlah jumlah={jumlah} maksimum={maksimum} ubah={ubahJumlah} />

        <div className="flex flex-col gap-2">
          <label htmlFor="email" className={KELAS_LABEL}>
            Email
          </label>
          <input
            ref={isianEmail}
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="nama@email.com"
            defaultValue={emailMember ?? keadaan.email}
            readOnly={emailMember !== null}
            aria-invalid={galatEmail ? true : undefined}
            aria-describedby="email-keterangan"
            className="isian"
          />
          {galatEmail ? (
            <PesanGalat id="email-keterangan" pesan={galatEmail} />
          ) : (
            <p id="email-keterangan" className="text-[15px] text-pensil-redup">
              Pastikan email benar, detail pesanan dikirim ke sini.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="kodeVoucher" className={KELAS_LABEL}>
            Kode voucher (opsional)
          </label>
          <div className="flex gap-2">
            <input
              ref={isianKode}
              id="kodeVoucher"
              name="kodeVoucher"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              defaultValue={keadaan.kodeVoucher}
              // Hasil "Pakai" hanya berlaku untuk kode yang diperiksa, jadi hilang begitu kodenya diubah.
              onChange={() => {
                permintaanVoucher.current++;
                setPakai(null);
              }}
              aria-invalid={penolakanVoucher ? true : undefined}
              aria-describedby={
                penolakanVoucher || voucherDipakai
                  ? "kode-voucher-keterangan"
                  : undefined
              }
              className="isian min-w-0 flex-1 uppercase"
            />
            <button
              type="button"
              onClick={() => pakaiVoucher(jumlah)}
              disabled={sedangMemeriksa || maksimum === 0}
              // Setinggi isian di sebelahnya (52 px), dengan bingkai 2 px yang sama tebalnya.
              className="tombol tombol-kedua tombol-kecil min-h-[52px] shrink-0 px-5 disabled:cursor-wait"
            >
              Pakai
            </button>
          </div>
          {penolakanVoucher && (
            <PesanGalat
              id="kode-voucher-keterangan"
              pesan={
                penolakanVoucher.khususMember ? (
                  <>
                    {penolakanVoucher.pesan}{" "}
                    <Link href={alamatMasuk} className={KELAS_TAUTAN}>
                      Masuk
                    </Link>
                  </>
                ) : (
                  penolakanVoucher.pesan
                )
              }
            />
          )}
          <div aria-live="polite">
            {voucherDipakai && (
              <p
                id="kode-voucher-keterangan"
                className="flex items-start gap-2 text-[16px] leading-snug text-st-selesai"
              >
                <Check
                  aria-hidden="true"
                  strokeWidth={2.5}
                  className="mt-px size-5 shrink-0"
                />
                {voucherDipakai.kodeVoucher} dipakai: potongan{" "}
                {rupiah(voucherDipakai.potonganVoucher)}
              </p>
            )}
          </div>
        </div>

        <PilihanMetode
          saldo={saldo}
          metode={metode}
          pilih={setMetodeDitekan}
          alamatMasuk={alamatMasuk}
          qrisTersedia={qrisTersedia}
        />
      </div>

      <div className="min-w-0 lebar:sticky lebar:top-24">
        <section
          aria-label="Rincian pembayaran"
          aria-live="polite"
          className={PANEL}
        >
          {jumlah > 1 && (
            <p className="mb-3 tabular-nums text-pensil-redup">
              {rupiah(hargaPerItemStok(hargaJual, jumlah))} × {jumlah} ={" "}
              {rupiah(hargaJual)}
            </p>
          )}
          <RincianNominal
            baris={[
              {
                label: "Harga jual",
                nilai: rupiah(hargaJual),
              },
              voucherDipakai
                ? {
                    label: `Potongan voucher (${voucherDipakai.kodeVoucher})`,
                    nilai: `− ${rupiah(voucherDipakai.potonganVoucher)}`,
                  }
                : { label: "Potongan voucher", nilai: rupiah(0) },
              ...(rincianSaldo
                ? []
                : [
                    {
                      label: "Kode unik",
                      nilai: "Ditentukan oleh Saya Bayar",
                      redup: true,
                    },
                  ]),
            ]}
            total={
              rincianSaldo
                ? {
                    label: "Total bayar",
                    nilai: rupiah(rincianSaldo.harusDibayar),
                  }
                : {
                    label: "Perkiraan bayar",
                    // Nilai ini boleh patah baris di antara kedua bagiannya di layar sempit.
                    nilai: (
                      <span className="whitespace-normal">
                        <span className="whitespace-nowrap">
                          {rupiah(perkiraanBayar)}
                        </span>{" "}
                        <span className="whitespace-nowrap">+ Kode unik</span>
                      </span>
                    ),
                  }
            }
          />
        </section>
        <p className="mt-4 text-[15px] text-pensil-redup">
          Dengan membayar, Anda menyetujui{" "}
          <Link href="/syarat-ketentuan" className={KELAS_TAUTAN}>
            Syarat &amp; Ketentuan
          </Link>
          .
        </p>
        {galatCheckout && <PesanGalat pesan={galatCheckout} className="mt-4" />}
        {!galatCheckout && maksimum === 0 && (
          <p className="mt-4 text-aksi">
            Stok Varian ini habis. Pilih Varian lain.
          </p>
        )}
        {keadaan.nomorWhatsapp && (
          <div className="mt-4 flex flex-col">
            <TombolWhatsApp nomor={keadaan.nomorWhatsapp}>
              Hubungi kami di WhatsApp
            </TombolWhatsApp>
          </div>
        )}
        <BilahLekat>
          <button
            type="submit"
            disabled={
              sedangMemproses ||
              sedangMemeriksa ||
              maksimum === 0 ||
              (metode === "QRIS" && !qrisTersedia)
            }
            className="tombol"
          >
            {rincianSaldo
              ? sedangMemproses
                ? "Membayar…"
                : `Bayar ${rupiah(rincianSaldo.harusDibayar)} dengan saldo`
              : sedangMemproses
                ? "Membuat QRIS…"
                : "Bayar dengan QRIS"}
          </button>
        </BilahLekat>
      </div>
    </form>
  );
}
