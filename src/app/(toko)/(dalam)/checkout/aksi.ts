"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { BayarSaldo } from "@/domain/bayar-saldo";
import {
  JUMLAH_PESANAN_MINIMUM,
  jumlahPesananSah,
  periksaJumlahPesanan,
} from "@/domain/jumlah-pesanan";
import {
  NOMINAL_QRIS_MAKSIMUM,
  nominalTagihanQris,
} from "@/domain/total-bayar";
import { rupiah } from "@/lib/rupiah";
import { bacaSesiMember } from "@/server/auth/sesi-member";
import { bacaPengaturanToko } from "@/server/pengaturan-toko";
import { nilaiVoucher } from "@/server/penilaian-voucher";
import {
  bacaBayarSaldo,
  bacaCheckout,
  buatPesanan,
  buatPesananGratis,
  buatPesananSaldo,
  TautanPesanan,
} from "@/server/pesanan";
import { jamWibDibulatkanKeAtas } from "@/server/zona-waktu-toko";

import { JumlahForm } from "./jumlah-form";

export type KeadaanFormCheckout = {
  email: string;
  kodeVoucher: string;
  stokVarian?: number;
  galat?: { email?: string; kodeVoucher?: string; checkout?: string };
  /**
   * Voucher ditolak karena khusus Member, sehingga pesan penolakannya diberi tautan Masuk (PRD §8.7 ▶ Keputusan
   * 2026-11-17).
   */
  voucherKhususMember?: true;
  /**
   * Diisi hanya bila checkout ditolak karena email milik Member nonaktif, supaya form menampilkan tombol WhatsApp di
   * bawah pesannya (PRD §5.2 ▶ Keputusan 2026-11-17). `null` berarti nomor WhatsApp toko belum diisi (PRD §9.8).
   */
  nomorWhatsapp?: string | null;
};

const PESAN_EMAIL_KOSONG =
  "Email belum diisi. Tulis email Anda, misalnya nama@email.com, supaya detail pesanan bisa dikirim.";

// Isian email yang tidak terkirim sama sekali diperlakukan sama dengan email kosong.
const Email = z
  .string({ error: PESAN_EMAIL_KOSONG })
  .trim()
  .min(1, PESAN_EMAIL_KOSONG)
  .pipe(
    z.email(
      "Email ini belum lengkap atau salah tulis. Tulis email yang lengkap, misalnya nama@email.com.",
    ),
  );

const PESAN_TIDAK_DIJUAL =
  "Produk atau Varian ini sedang tidak dijual, jadi Pesanan tidak dibuat. Pilih Produk lain di Beranda.";

/** Pesan PRD §5.2 ▶ Keputusan 2026-11-17 untuk email milik Member nonaktif. */
const PESAN_MEMBER_NONAKTIF =
  "Email ini milik Member yang dinonaktifkan, jadi Pesanan tidak dibuat. Hubungi kami di WhatsApp.";

const PESAN_STOK_HABIS =
  "Stok Varian ini sudah habis, jadi Pesanan tidak dibuat. Pilih Varian lain, atau Produk lain di Beranda.";

const PESAN_JUMLAH_TIDAK_SAH =
  "Jumlah tidak sah. Isi jumlah Item stok dengan bilangan bulat minimal 1.";

const pesanStokKurang = (stokVarian: number) =>
  `Stok Varian tersisa ${stokVarian} Item stok. Kurangi jumlah atau pilih Varian lain.`;

const bacaJumlahForm = (formData: FormData) =>
  JumlahForm.safeParse(
    formData.get("jumlah") ?? String(JUMLAH_PESANAN_MINIMUM),
  );

const PESAN_QRIS_GAGAL =
  "QRIS gagal dibuat, jadi Pesanan belum dibuat. Tekan Bayar dengan QRIS untuk mencoba lagi.";

/** Pesan PRD §15.7 bila saldo ternyata kurang saat Pesanan dibuat. */
const pesanSaldoKurang = (saldo: number, harusDibayar: number) =>
  `Saldo tidak cukup. Saldo Anda ${rupiah(saldo)}, sedangkan yang harus dibayar ${rupiah(harusDibayar)}. Top up dulu atau bayar dengan QRIS.`;

/** Pesan bila bayar dengan saldo dikirim tanpa sesi Member, misalnya karena sesinya berakhir saat Checkout terbuka. */
const PESAN_SALDO_TANPA_MEMBER =
  "Bayar dengan saldo hanya untuk Member yang sedang login. Masuk dulu, atau bayar dengan QRIS.";

/**
 * Metode yang dipilih di form checkout: QRIS atau Saldo (PRD §15.7). Isian yang tidak ada atau tidak dikenal berarti
 * QRIS, satu-satunya pilihan Tamu. Metode Gratis tidak dipilih di form ini; Pesanan gratis dibuat lewat "Ambil gratis"
 * (aksiAmbilGratis).
 */
const MetodeDipilih = z.enum(["QRIS", "Saldo"]).catch("QRIS");

/**
 * Pesan bila checkout QRIS atau saldo dikirim untuk Varian Produk gratis, misalnya dari form checkout yang dibuka
 * sebelum Produk itu dijadikan gratis. Produk gratis hanya diambil lewat "Ambil gratis", tanpa QRIS (PRD §16).
 */
const PESAN_PRODUK_GRATIS =
  "Produk ini sekarang gratis khusus Member, jadi Pesanan tidak dibuat. Buka lagi Halaman Produk untuk mengambilnya.";

/** Pesan PRD §16.3 langkah 2, bila Produk itu tidak lagi gratis saat "Ambil gratis" ditekan. */
const PESAN_TIDAK_GRATIS =
  "Produk ini tidak gratis lagi, jadi Pesanan tidak dibuat. Buka lagi Halaman Produk untuk melihat harganya.";

/** Pesan PRD §16.3 langkah 3, bila "Ambil gratis" dikirim tanpa sesi Member, misalnya karena sesinya habis. */
const PESAN_GRATIS_TANPA_MEMBER =
  "Produk gratis hanya untuk Member yang sedang login. Masuk dulu.";

/** Pesan PRD §5.4 ▶ Keputusan 2026-11-11, tanpa tautan ke Pesanan itu dan tanpa tombol batal. */
const pesanPesananMenunggu = (kedaluwarsaPada: Date) =>
  `Email ini masih punya Pesanan yang menunggu pembayaran sampai pukul ${jamWibDibulatkanKeAtas(kedaluwarsaPada)} WIB. Lanjutkan dari perangkat tempat Anda memesan, atau checkout lagi setelah waktu itu.`;

/**
 * Cookie httpOnly berisi Tautan Pesanan yang dibuat di browser ini, dipisah titik, dengan yang terbaru di
 * akhir. Dengan cookie ini, checkout lagi dari browser yang sama diarahkan ke Pesanan yang masih menunggu
 * (PRD §5.4 ▶ Keputusan 2026-11-11).
 */
const COOKIE_TAUTAN_PESANAN = "tautan-pesanan";
const PEMISAH_TAUTAN = ".";

/** Tautan Pesanan terbaru yang disimpan cookie itu. Yang lebih lama dibuang. */
const BATAS_TAUTAN_DI_COOKIE = 20;

/**
 * Cookie itu bertahan satu jam sejak Pesanan terakhir di browser ini, empat kali masa berlaku QRIS 15 menit
 * (PRD §5.8), supaya Tautan Pesanan tidak tersimpan di browser lebih lama dari yang dibutuhkan.
 */
const UMUR_COOKIE_DETIK = 60 * 60;

/** Tautan Pesanan yang sah di cookie browser. Isi cookie yang tidak berbentuk Tautan Pesanan diabaikan. */
function tautanDiBrowser(isiCookie: string | undefined) {
  return (isiCookie ?? "")
    .split(PEMISAH_TAUTAN)
    .filter((tautan) => TautanPesanan.safeParse(tautan).success);
}

type TokoCookie = Awaited<ReturnType<typeof cookies>>;

/** Menyimpan Tautan Pesanan yang baru dibuat di cookie browser ini, di belakang Tautan Pesanan yang sudah ada. */
function simpanTautanDiBrowser(
  tokoCookie: TokoCookie,
  tautanBrowserIni: readonly string[],
  tautan: string,
) {
  tokoCookie.set(
    COOKIE_TAUTAN_PESANAN,
    [...tautanBrowserIni, tautan]
      .slice(-BATAS_TAUTAN_DI_COOKIE)
      .join(PEMISAH_TAUTAN),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: UMUR_COOKIE_DETIK,
    },
  );
}

/**
 * Checkout satu Varian (PRD §5.1, §5.2): membuat Pesanan beserta QRIS-nya, menyimpan Tautan Pesanan-nya di
 * cookie browser ini, lalu mengarahkan Pembeli ke Tautan Pesanan, yang menampilkan Halaman bayar.
 *
 * Bila email itu masih punya Pesanan Menunggu Pembayaran (PRD §5.4), Pembeli diarahkan ke Pesanan itu bila
 * Pesanan itu dibuat di browser ini, dan ditolak dengan pesan berisi jam kedaluwarsanya bila tidak.
 *
 * Kode voucher yang diisi diperiksa saat Pesanan dibuat. Bila Voucher ditolak, Pesanan tidak dibuat, dan pesan
 * penolakannya tampil di isian kode voucher (PRD §8.7 ▶ Keputusan 2026-11-17). Isian kode selalu dikembalikan
 * apa adanya, supaya tetap berisi setelah checkout ditolak.
 *
 * Member yang memilih Metode Saldo membayar dengan saldonya (PRD §15.7): Pesanan langsung Selesai, lalu Pembeli
 * diarahkan ke Tautan Pesanan, yang menampilkan Halaman Pesanan Selesai. Saldo yang ternyata kurang ditolak dengan
 * pesan PRD §15.7. Hanya Member yang sedang login yang bisa membayar dengan saldo; kewenangan ini diperiksa di sini,
 * bukan hanya dengan menyembunyikan pilihan Saldo dari Tamu.
 */
export async function aksiCheckout(
  _sebelumnya: KeadaanFormCheckout,
  formData: FormData,
): Promise<KeadaanFormCheckout> {
  // Checkout terbuka untuk Tamu (PRD §2.1). Bila Member sedang login, email Pesanan diambil dari sesinya,
  // bukan dari isian form, supaya email lain yang dikirim lewat alat browser tidak dipakai (PRD §5.2).
  const sesiMember = await bacaSesiMember(await headers());
  const tokoCookie = await cookies();
  const tautanBrowserIni = tautanDiBrowser(
    tokoCookie.get(COOKIE_TAUTAN_PESANAN)?.value,
  );
  const isianEmail = sesiMember ? sesiMember.user.email : formData.get("email");
  // Email yang diketik Tamu dan kode voucher dikembalikan apa adanya untuk mengisi ulang form.
  const email = typeof isianEmail === "string" ? isianEmail : "";
  const isianKode = formData.get("kodeVoucher");
  const kodeVoucher = typeof isianKode === "string" ? isianKode : "";
  const isian = { email, kodeVoucher };
  const masukanEmail = Email.safeParse(isianEmail);
  if (!masukanEmail.success) {
    return {
      ...isian,
      galat: { email: masukanEmail.error.issues[0].message },
    };
  }
  const varianId = z.uuid().safeParse(formData.get("varianId"));
  if (!varianId.success) {
    return { ...isian, galat: { checkout: PESAN_TIDAK_DIJUAL } };
  }

  const jumlah = bacaJumlahForm(formData);
  if (!jumlah.success)
    return { ...isian, galat: { checkout: PESAN_JUMLAH_TIDAK_SAH } };

  const metode = MetodeDipilih.parse(formData.get("metode"));
  if (metode === "Saldo" && !sesiMember) {
    return { ...isian, galat: { checkout: PESAN_SALDO_TANPA_MEMBER } };
  }

  const hasil =
    metode === "Saldo" && sesiMember
      ? await buatPesananSaldo({
          varianId: varianId.data,
          jumlah: jumlah.data,
          idMember: sesiMember.user.id,
          tautanDiBrowser: tautanBrowserIni,
          kodeVoucher,
        })
      : await buatPesanan({
          varianId: varianId.data,
          jumlah: jumlah.data,
          email: masukanEmail.data,
          tautanDiBrowser: tautanBrowserIni,
          kodeVoucher,
          member: sesiMember !== null,
        });
  if (hasil.hasil === "tidak-ada-member") {
    return { ...isian, galat: { checkout: PESAN_SALDO_TANPA_MEMBER } };
  }
  if (hasil.hasil === "saldo-kurang") {
    return {
      ...isian,
      galat: { checkout: pesanSaldoKurang(hasil.saldo, hasil.harusDibayar) },
    };
  }
  if (hasil.hasil === "tidak-dijual") {
    return { ...isian, galat: { checkout: PESAN_TIDAK_DIJUAL } };
  }
  if (hasil.hasil === "produk-gratis") {
    return { ...isian, galat: { checkout: PESAN_PRODUK_GRATIS } };
  }
  if (hasil.hasil === "member-nonaktif") {
    const { nomorWhatsapp } = await bacaPengaturanToko();
    return {
      ...isian,
      galat: { checkout: PESAN_MEMBER_NONAKTIF },
      nomorWhatsapp,
    };
  }
  if (hasil.hasil === "jumlah-tidak-sah") {
    return { ...isian, galat: { checkout: PESAN_JUMLAH_TIDAK_SAH } };
  }
  if (hasil.hasil === "stok-habis") {
    return { ...isian, stokVarian: 0, galat: { checkout: PESAN_STOK_HABIS } };
  }
  if (hasil.hasil === "stok-kurang") {
    return {
      ...isian,
      stokVarian: hasil.stokVarian,
      galat: { checkout: pesanStokKurang(hasil.stokVarian) },
    };
  }
  if (hasil.hasil === "voucher-ditolak") {
    return {
      ...isian,
      galat: { kodeVoucher: hasil.pesan },
      ...(hasil.alasan === "khusus-member" && { voucherKhususMember: true }),
    };
  }
  if (hasil.hasil === "qris-gagal") {
    return { ...isian, galat: { checkout: PESAN_QRIS_GAGAL } };
  }
  if (hasil.hasil === "qris-melebihi-batas") {
    return {
      ...isian,
      galat: {
        checkout: `QRIS hanya bisa dibuat hingga ${rupiah(NOMINAL_QRIS_MAKSIMUM)} sebelum Kode unik. Kurangi jumlah atau bayar dengan Saldo.`,
      },
    };
  }
  if (hasil.hasil === "pesanan-menunggu-di-browser-lain") {
    return {
      ...isian,
      galat: { checkout: pesanPesananMenunggu(hasil.kedaluwarsaPada) },
    };
  }
  if (hasil.hasil === "dibuat") {
    simpanTautanDiBrowser(tokoCookie, tautanBrowserIni, hasil.tautan);
  }
  redirect(`/pesanan/${hasil.tautan}`);
}

/** Keadaan form Checkout Produk gratis: pesan penolakan "Ambil gratis", bila ada. */
export type KeadaanFormAmbilGratis = {
  galat?: string;
  stokVarian?: number;
  sisaJatah?: number;
  resetBerikutnya?: string;
};

/**
 * "Ambil gratis" di Checkout Produk gratis (PRD §16.3): membuat Pesanan gratis untuk Member yang sedang login, yang
 * langsung Selesai, lalu membawa Member ke Tautan Pesanan, yang menampilkan Halaman Pesanan Selesai. Tautan Pesanan-nya
 * disimpan di cookie browser ini seperti checkout lain.
 *
 * Pemeriksaannya berurutan menurut buatPesananGratis, dan setiap penolakan tampil dengan pesan PRD-nya. Login Member
 * diperiksa di server lewat sesinya, bukan hanya dengan menampilkan form ini kepada Member. Email Pesanan diambil
 * dari sesi Member, bukan dari form. Bila email Member masih punya Pesanan Menunggu Pembayaran (PRD §5.4), Member
 * diarahkan ke Pesanan itu bila Pesanan itu dibuat di browser ini, dan ditolak dengan pesan berisi jam kedaluwarsanya
 * bila tidak.
 */
export async function aksiAmbilGratis(
  _sebelumnya: KeadaanFormAmbilGratis,
  formData: FormData,
): Promise<KeadaanFormAmbilGratis> {
  const sesiMember = await bacaSesiMember(await headers());
  const tokoCookie = await cookies();
  const tautanBrowserIni = tautanDiBrowser(
    tokoCookie.get(COOKIE_TAUTAN_PESANAN)?.value,
  );
  const varianId = z.uuid().safeParse(formData.get("varianId"));
  if (!varianId.success) return { galat: PESAN_TIDAK_DIJUAL };

  const jumlah = bacaJumlahForm(formData);
  if (!jumlah.success) return { galat: PESAN_JUMLAH_TIDAK_SAH };

  const hasil = await buatPesananGratis({
    varianId: varianId.data,
    jumlah: jumlah.data,
    idMember: sesiMember?.user.id ?? null,
    tautanDiBrowser: tautanBrowserIni,
  });
  if (hasil.hasil === "tidak-dijual") return { galat: PESAN_TIDAK_DIJUAL };
  if (hasil.hasil === "tidak-gratis") return { galat: PESAN_TIDAK_GRATIS };
  if (hasil.hasil === "tidak-login") {
    return { galat: PESAN_GRATIS_TANPA_MEMBER };
  }
  if (hasil.hasil === "pesanan-menunggu-di-browser-lain") {
    return { galat: pesanPesananMenunggu(hasil.kedaluwarsaPada) };
  }
  if (hasil.hasil === "jumlah-tidak-sah")
    return { galat: PESAN_JUMLAH_TIDAK_SAH };
  if (hasil.hasil === "stok-habis")
    return { galat: PESAN_STOK_HABIS, stokVarian: 0 };
  if (hasil.hasil === "stok-kurang") {
    return {
      galat: pesanStokKurang(hasil.stokVarian),
      stokVarian: hasil.stokVarian,
    };
  }
  if (hasil.hasil === "jatah-habis" || hasil.hasil === "jatah-kurang") {
    return {
      galat: hasil.pesan,
      sisaJatah: hasil.sisaJatah,
      resetBerikutnya: hasil.resetBerikutnya.toISOString(),
    };
  }
  if (hasil.hasil === "dibuat") {
    simpanTautanDiBrowser(tokoCookie, tautanBrowserIni, hasil.tautan);
  }
  redirect(`/pesanan/${hasil.tautan}`);
}

/**
 * Hasil tombol "Pakai": Voucher diterima dengan potongan voucher dan Perkiraan bayar yang baru, beserta Harga jual
 * sebagai bahan hitungnya, atau ditolak dengan pesan penolakannya. `khususMember` menandai penolakan Voucher
 * khusus Member, yang pesannya diberi tautan Masuk.
 */
export type HasilPakaiVoucher =
  | {
      diterima: true;
      kodeVoucher: string;
      hargaJual: number;
      potonganVoucher: number;
      perkiraanBayar: number;
      /**
       * Bayar dengan saldo dengan potongan voucher yang baru (PRD §15.7), supaya kecukupan saldo dihitung ulang, atau
       * null untuk Tamu.
       */
      saldo: BayarSaldo | null;
    }
  | { diterima: false; pesan: string; khususMember: boolean };

const MasukanPakaiVoucher = z.object({
  varianId: z.uuid(),
  jumlah: z.number().refine(jumlahPesananSah).default(JUMLAH_PESANAN_MINIMUM),
  kode: z.string(),
  email: z.string(),
});

/**
 * Tombol "Pakai" di Checkout (PRD §8.7 ▶ Keputusan 2026-11-17): memeriksa kode voucher untuk Varian itu dengan
 * penilaian yang sama seperti saat Pesanan dibuat (nilaiVoucher), tanpa membuat Pesanan.
 *
 * - Status login Member dibaca dari sesi. Bila Member sedang login, Batas per email memakai email Member itu.
 * - `email` adalah isi isian email saat "Pakai" ditekan. Bila masih kosong, Batas per email tidak diperiksa di
 *   sini, tetapi tetap diperiksa saat Pesanan dibuat.
 * - Hasil ini tidak menahan Voucher. Semua syarat diperiksa sekali lagi saat Pesanan dibuat (aksiCheckout).
 * - Bila Member sedang login, Voucher yang diterima ikut membawa kecukupan saldonya dengan potongan yang baru
 *   (PRD §15.7).
 */
export async function aksiPakaiVoucher(
  masukan: unknown,
): Promise<HasilPakaiVoucher> {
  const kepala = await headers();
  const isian = MasukanPakaiVoucher.safeParse(masukan);
  if (!isian.success) {
    return { diterima: false, pesan: PESAN_TIDAK_DIJUAL, khususMember: false };
  }

  const checkout = await bacaCheckout(isian.data.varianId, {
    jumlah: isian.data.jumlah,
  });
  if (!checkout || checkout.gratis) {
    return { diterima: false, pesan: PESAN_TIDAK_DIJUAL, khususMember: false };
  }
  const cekJumlah = periksaJumlahPesanan(
    isian.data.jumlah,
    checkout.stokVarian,
  );
  if (cekJumlah.hasil !== "boleh") {
    return {
      diterima: false,
      pesan:
        cekJumlah.hasil === "stok-kurang"
          ? pesanStokKurang(cekJumlah.stokVarian)
          : cekJumlah.hasil === "stok-habis"
            ? PESAN_STOK_HABIS
            : PESAN_JUMLAH_TIDAK_SAH,
      khususMember: false,
    };
  }

  const [hasil, sesiMember] = await Promise.all([
    nilaiVoucher({ ...isian.data, kepala }),
    bacaSesiMember(kepala),
  ]);
  if (hasil === null) {
    return { diterima: false, pesan: PESAN_TIDAK_DIJUAL, khususMember: false };
  }
  if (!hasil.dipakai) {
    return {
      diterima: false,
      pesan: hasil.pesan,
      khususMember: hasil.alasan === "khusus-member",
    };
  }
  const { nominal } = nominalTagihanQris(hasil);
  return {
    diterima: true,
    kodeVoucher: hasil.kodeVoucher,
    hargaJual: hasil.hargaJual,
    potonganVoucher: hasil.potonganVoucher,
    perkiraanBayar: nominal,
    saldo:
      sesiMember &&
      (await bacaBayarSaldo({
        idMember: sesiMember.user.id,
        hargaJual: hasil.hargaJual,
        potonganVoucher: hasil.potonganVoucher,
      })),
  };
}
