// Adaptor QRIS toko melalui Saya Bayar, dengan pilihan tiruan untuk pengembangan dan pengujian.
import { bayarQrisTiruan, sayaBayarTiruan } from "./sayabayar-tiruan";
import { buatAdaptorSayaBayar } from "./sayabayar-adaptor";

/** QRIS yang baru diterbitkan penyedia. */
export type QrisBaru = {
  qrisId: string;
  /** Total bayar setelah Kode unik. */
  amount: number;
  /** Nominal sebelum Kode unik. */
  requestedAmount: number;
  /** Kode unik. */
  uniqueId: number;
  expiredAt: Date;
  /** Gambar QR sebagai data URL PNG. */
  gambarQr: string;
};

/**
 * Status pembayaran sebuah QRIS. Bila sudah dibayar, `amount` adalah Nominal diterima
 * dan `paidAt` waktu bayarnya.
 */
export type StatusQris =
  | { paymentStatus: "paid"; amount: number; paidAt: Date }
  | { paymentStatus: "pending" | "expired" | "cancelled" };

/** Antarmuka QRIS yang sudah dipakai Checkout dan Top up. */
export type PembayaranQris = {
  /** Membuat QRIS dari Nomor Pesanan atau Nomor Top up. */
  buatQris(masukan: {
    amount: number;
    paymentReference: string;
    emailPembeli?: string;
    namaPembeli?: string;
  }): Promise<QrisBaru>;
  /** Pembatalan tiruan atau pembatalan lokal tanpa permintaan ke penyedia. */
  batalkanQris(qrisId: string): Promise<void>;
  /** Menanyakan status pembayaran sebuah QRIS. */
  cekStatusQris(qrisId: string): Promise<StatusQris>;
};

/** Isi variabel lingkungan itu tanpa spasi di tepinya, dibaca saat dipakai. */
const isiVariabel = (nama: string) => process.env[nama]?.trim() ?? "";

function modeSayaBayar() {
  const mode = isiVariabel("SAYABAYAR_MODE");
  if (mode === "tiruan" || mode === "sungguhan") return mode;
  throw new Error(
    "SAYABAYAR_MODE belum sah, jadi QRIS tidak dapat dipakai. Isi sungguhan untuk produksi atau tiruan untuk pengembangan dan tes, lalu jalankan ulang aplikasi.",
  );
}

function variabelKosong(nama: readonly string[]) {
  const kosong = nama.filter((n) => isiVariabel(n) === "");
  if (kosong.length === 0) return null;
  if (kosong.length === 1) return kosong[0];
  return `${kosong.slice(0, -1).join(", ")}${kosong.length > 2 ? "," : ""} dan ${kosong.at(-1)}`;
}

function adaptorSungguhan() {
  const kosong = variabelKosong([
    "SAYABAYAR_BASE_URL",
    "SAYABAYAR_API_KEY",
    "SAYABAYAR_WEBHOOK_SECRET",
  ]);
  if (kosong) {
    throw new Error(
      `SAYABAYAR_MODE=sungguhan, tetapi ${kosong} belum diisi. Lengkapi setelan Saya Bayar di server sebelum menjalankan toko.`,
    );
  }
  return buatAdaptorSayaBayar({
    alamatDasar: isiVariabel("SAYABAYAR_BASE_URL"),
    kunciApi: isiVariabel("SAYABAYAR_API_KEY"),
    rahasiaWebhook: isiVariabel("SAYABAYAR_WEBHOOK_SECRET"),
    preferensiKanal: isiVariabel("SAYABAYAR_CHANNEL_PREFERENCE") || "client",
    alamatToko: isiVariabel("APP_URL"),
  });
}

/** Periksa setelan saat mulai tanpa memanggil penyedia. Mode tiruan harus dipilih eksplisit. */
export function periksaKonfigurasiSayaBayar() {
  if (modeSayaBayar() === "sungguhan") adaptorSungguhan();
}

/** Pilih adaptor QRIS saat dipakai, bukan saat modul dimuat. */
export function pembayaranQrisAktif(): PembayaranQris {
  return modeSayaBayar() === "tiruan" ? sayaBayarTiruan : adaptorSungguhan();
}

/** Pemicu pembayaran tiruan yang hanya aktif saat SAYABAYAR_MODE=tiruan. */
export function picuPembayaranTiruan(pembayaran: {
  qrisId: string;
  amount: number;
}) {
  if (isiVariabel("SAYABAYAR_MODE") !== "tiruan")
    return { hasil: "tidak-aktif" } as const;
  bayarQrisTiruan(pembayaran);
  return { hasil: "dibayar" } as const;
}
