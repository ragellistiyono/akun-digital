// Produk gratis (PRD §16): isian Batas per Member (§16.1, §16.2), Sisa jatah (§16.2), urutan pemeriksaan "Ambil gratis" (§16.3), dan
// nominal yang dicatat Pesanan gratis (§16.5). Batas Pesanan menunggu ada di batas-pesanan-menunggu.ts, dan Varian
// habis ada di stok-varian.ts.
import type { Metode } from "./bayar-saldo";
import type { HasilBatasPesananMenunggu } from "./batas-pesanan-menunggu";
import { emailSama } from "./kesamaan-email";
import { periksaJumlahPesanan } from "./jumlah-pesanan";
import { dalamRentang, rentangWaktuToko } from "./rentang-waktu-toko";

/**
 * Nominal yang dicatat setiap Pesanan gratis (PRD §16.5): Harga jual, potongan voucher, Kode unik, Total bayar, dan
 * Biaya transaksi Rp 0. Harga modal-nya adalah Harga modal Varian saat itu (PRD §14.1).
 */
export const NOMINAL_PESANAN_GRATIS = {
  hargaJual: 0,
  potonganVoucher: 0,
  kodeUnik: 0,
  totalBayar: 0,
  biayaTransaksi: 0,
} as const;

/** Batas per Member terkecil dan terbesar yang boleh disimpan (PRD §16.2). */
export const BATAS_PER_MEMBER_MINIMUM = 1;
export const BATAS_PER_MEMBER_MAKSIMUM = 999;

export type AlasanBatasPerMemberDitolak =
  "kosong" | "bukan-bilangan-bulat" | "di-luar-rentang";

/** Isian yang berupa bilangan bulat: angka saja, boleh diawali tanda minus. */
const POLA_BILANGAN_BULAT = /^-?[0-9]+$/;

/**
 * Memeriksa isian Batas per Member di form Produk (PRD §16.1, §16.2, tests/golden/isian-batas-per-member.json).
 * `batas` adalah teks isian apa adanya; spasi di awal dan akhirnya dibuang.
 * - Bila `produkGratis` false, isian tidak dipakai: hasilnya sah dan `batasTersimpan` null, apa pun isinya.
 * - Bila `produkGratis` true, Batas per Member wajib berupa bilangan bulat 1 sampai 999. Isian kosong ditolak dengan
 *   alasan "kosong", isian yang bukan bilangan bulat dengan "bukan-bilangan-bulat", dan bilangan bulat di luar rentang
 *   itu dengan "di-luar-rentang". `batasTersimpan` adalah Batas per Member yang disimpan, atau null bila ditolak.
 */
export function periksaBatasPerMember({
  produkGratis,
  batas,
}: {
  produkGratis: boolean;
  batas: string;
}):
  | { sah: true; alasan: null; batasTersimpan: number | null }
  | { sah: false; alasan: AlasanBatasPerMemberDitolak; batasTersimpan: null } {
  if (!produkGratis) return { sah: true, alasan: null, batasTersimpan: null };
  const isian = batas.trim();
  if (isian === "") {
    return { sah: false, alasan: "kosong", batasTersimpan: null };
  }
  if (!POLA_BILANGAN_BULAT.test(isian)) {
    return { sah: false, alasan: "bukan-bilangan-bulat", batasTersimpan: null };
  }
  const angka = Number(isian);
  if (angka < BATAS_PER_MEMBER_MINIMUM || angka > BATAS_PER_MEMBER_MAKSIMUM) {
    return { sah: false, alasan: "di-luar-rentang", batasTersimpan: null };
  }
  return { sah: true, alasan: null, batasTersimpan: angka };
}

/** Keterangan Halaman Produk gratis di bawah harganya, "Gratis khusus Member, maksimal M per Member" (PRD §16.4). */
export function keteranganProdukGratis({
  batasPerMember,
}: {
  batasPerMember: number;
}) {
  return `Gratis khusus Member, maksimal ${batasPerMember} per Member per hari`;
}

const JAM_RESET_JATAH = 7;
const JEDA_DARI_AWAL_HARI_MS = JAM_RESET_JATAH * 60 * 60 * 1000;
export const PUKUL_RESET_JATAH = `${String(JAM_RESET_JATAH).padStart(2, "0")}:00 WIB`;

/** Siklus harian Asia/Jakarta. Awalnya termasuk, instan reset berikutnya tidak termasuk. */
export function periodeJatahHarian(sekarang: Date) {
  const { hariIni } = rentangWaktuToko({
    sekarang: new Date(sekarang.getTime() - JEDA_DARI_AWAL_HARI_MS),
  });
  return {
    mulai: new Date(hariIni.mulai.getTime() + JEDA_DARI_AWAL_HARI_MS),
    sebelum: new Date(hariIni.sebelum.getTime() + JEDA_DARI_AWAL_HARI_MS),
  };
}

type PesananJatah = {
  produk: string;
  metode: Metode;
  email: string;
  jumlah: number;
  waktuBayar: Date | null;
};

const PESAN_JATAH_HABIS = `Batas pengambilan akun gratis hari ini sudah habis (expired). Silakan tunggu reset berikutnya pada jam ${PUKUL_RESET_JATAH}.`;

/** Menjumlahkan Item stok gratis dari semua Varian Produk dalam siklus aktif untuk satu Member. */
export function sisaJatah<P extends PesananJatah>({
  produk,
  emailMember,
  batasPerMember,
  pesanan,
  periode,
}: {
  produk: string;
  emailMember: string;
  batasPerMember: number;
  pesanan: readonly P[];
  periode: ReturnType<typeof periodeJatahHarian>;
}) {
  const dihitung = pesanan.filter(
    (p) =>
      p.produk === produk &&
      p.metode === "Gratis" &&
      emailSama(p.email, emailMember) &&
      p.waktuBayar !== null &&
      dalamRentang(p.waktuBayar, periode),
  );
  const jatahTerpakai = dihitung.reduce((total, p) => total + p.jumlah, 0);
  const sisa = sisaJatahSetelahAmbil(batasPerMember, jatahTerpakai);
  return {
    batasPerMember,
    jatahTerpakai,
    sisaJatah: sisa,
    teksJatah: `Jatah Anda: sisa ${sisa} dari ${batasPerMember}`,
    pesanJatahHabis: sisa > 0 ? null : PESAN_JATAH_HABIS,
    resetBerikutnya: periode.sebelum,
    dihitung,
  };
}

export function sisaJatahSetelahAmbil(sisa: number, jumlah: number) {
  return Math.max(0, sisa - jumlah);
}

type HasilAmbilGratis<V, P> =
  | { hasil: "tidak-dijual" }
  | { hasil: "tidak-gratis" }
  | { hasil: "tidak-login" }
  | { hasil: "pesanan-menunggu"; pesananMenunggu: P }
  | Exclude<ReturnType<typeof periksaJumlahPesanan>, { hasil: "boleh" }>
  | { hasil: "jatah-habis"; sisaJatah: number; pesan: string }
  | { hasil: "jatah-kurang"; sisaJatah: number; pesan: string }
  | { hasil: "boleh"; varianDijual: V };

/**
 * Hasil "Ambil gratis" untuk satu Varian. Pemeriksaannya berurutan, dan yang pertama menolak menentukan hasilnya
 * (PRD §16.3):
 * 1. Varian atau Produk yang tidak dijual (`varianDijual` undefined) ditolak (PRD §3.7);
 * 2. Produk yang tidak lagi gratis (`varianDijual.gratis` false) ditolak;
 * 3. tanpa Member yang sedang login (`member` null), misalnya karena sesinya habis, ditolak;
 * 4. email Member yang masih punya Pesanan Menunggu Pembayaran menurut `batasPesananMenunggu` mengikuti batas Pesanan
 *    menunggu (PRD §5.4), dan hasilnya membawa Pesanan yang menghalangi itu;
 * 5. Varian dengan Stok Varian 0 ditolak karena stok habis (PRD §5.2);
 * 6. Sisa jatah dan Stok Varian harus dapat memenuhi seluruh jumlah.
 *
 * Bila tidak ada yang menolak, Pesanan gratis untuk Varian itu boleh dibuat, dan hasilnya membawa Varian itu.
 */
export function hasilAmbilGratis<V extends { gratis: boolean }, P>({
  varianDijual,
  member,
  stokVarian,
  jumlah = 1,
}: {
  varianDijual: V | undefined;
  member: {
    batasPesananMenunggu: HasilBatasPesananMenunggu<P>;
    jatah: { sisaJatah: number };
  } | null;
  stokVarian: number;
  jumlah?: number;
}): HasilAmbilGratis<V, P> {
  if (varianDijual === undefined) return { hasil: "tidak-dijual" };
  if (!varianDijual.gratis) return { hasil: "tidak-gratis" };
  if (member === null) return { hasil: "tidak-login" };
  if (!member.batasPesananMenunggu.boleh) {
    return {
      hasil: "pesanan-menunggu",
      pesananMenunggu: member.batasPesananMenunggu.pesananMenunggu,
    };
  }
  const hasilJumlah = periksaJumlahPesanan(jumlah, stokVarian);
  if (
    hasilJumlah.hasil === "stok-habis" ||
    hasilJumlah.hasil === "jumlah-tidak-sah"
  ) {
    return hasilJumlah;
  }
  const sisa = member.jatah.sisaJatah;
  if (sisa === 0) {
    return { hasil: "jatah-habis", sisaJatah: sisa, pesan: PESAN_JATAH_HABIS };
  }
  if (jumlah > sisa) {
    return {
      hasil: "jatah-kurang",
      sisaJatah: sisa,
      pesan: `Sisa jatah hari ini ${sisa} Item stok. Kurangi jumlah atau coba kembali setelah reset pukul ${PUKUL_RESET_JATAH}.`,
    };
  }
  if (hasilJumlah.hasil === "stok-kurang") return hasilJumlah;
  return { hasil: "boleh", varianDijual };
}
