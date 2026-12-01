import { z } from "zod";

import { nominalDiterimaSayaBayar } from "@/domain/nominal-diterima-sayabayar";
import { nomorPesananSah } from "@/domain/nomor-pesanan";
import { nomorTopUpSah } from "@/domain/nomor-top-up";

import { buatGambarQris } from "./gambar-qris";
import type { PembayaranQris } from "./pembayaran-qris";
import { idTagihanSayaBayar, rujukanQrisSayaBayar } from "./rujukan-sayabayar";
import { buatKlienSayaBayar } from "./sayabayar-klien";

const EmailPembeli = z.email();

type BahanAdaptorSayaBayar = Parameters<typeof buatKlienSayaBayar>[0] & {
  alamatToko: string;
};

function asalToko(alamatToko: string) {
  const alamat = URL.canParse(alamatToko) ? new URL(alamatToko) : null;
  if (
    !alamat ||
    !["http:", "https:"].includes(alamat.protocol) ||
    alamat.username ||
    alamat.password ||
    alamat.search ||
    alamat.hash
  ) {
    throw new Error(
      "APP_URL belum memuat alamat toko yang sah. Isi dengan alamat HTTP atau HTTPS tanpa kredensial, parameter, dan fragmen, lalu coba lagi.",
    );
  }
  return alamat.origin;
}

function alamatKembaliKeToko(asal: string, nomor: string) {
  if (nomorPesananSah(nomor)) {
    // Hanya Nomor Pesanan yang dikirim. Tautan Pesanan bersifat rahasia (PRD §6.2).
    const alamat = new URL("/pesanan/kembali", asal);
    alamat.searchParams.set("nomor", nomor);
    return alamat.href;
  }
  if (nomorTopUpSah(nomor)) {
    return new URL(`/akun/top-up/${encodeURIComponent(nomor)}`, asal).href;
  }
  throw new Error(
    "Nomor Pesanan atau Nomor Top up tidak sah. Periksa nomor yang dibuat toko sebelum mencoba lagi.",
  );
}

/** Mengubah kontrak Saya Bayar menjadi antarmuka QRIS yang dipakai toko. */
export function buatAdaptorSayaBayar({
  alamatToko,
  ...bahan
}: BahanAdaptorSayaBayar): PembayaranQris {
  const asal = asalToko(alamatToko);
  const klien = buatKlienSayaBayar(bahan);

  return {
    async buatQris({ amount, paymentReference, emailPembeli, namaPembeli }) {
      const email = EmailPembeli.safeParse(emailPembeli?.trim());
      if (!email.success) {
        throw new Error(
          "Email Pembeli belum sah, jadi QRIS tidak dibuat. Periksa email lalu coba lagi.",
        );
      }

      const tagihan = await klien.buatTagihan({
        namaPembeli: namaPembeli?.trim() || email.data.split("@", 1)[0],
        emailPembeli: email.data,
        nominal: amount,
        deskripsi: paymentReference,
        alamatKembali: alamatKembaliKeToko(asal, paymentReference),
      });

      return {
        qrisId: rujukanQrisSayaBayar(tagihan.id),
        amount: tagihan.totalBayar,
        requestedAmount: tagihan.nominal,
        uniqueId: tagihan.kodeUnik,
        expiredAt: tagihan.kedaluwarsaPada,
        gambarQr: buatGambarQris(tagihan.teksQris),
      };
    },
    async batalkanQris() {
      // Pembatalan berlangsung di toko. Jangan memanggil jalur API yang tidak disediakan.
    },
    async cekStatusQris(rujukan) {
      const id = idTagihanSayaBayar(rujukan);
      if (!id) return { paymentStatus: "pending" };

      const tagihan = await klien.bacaTagihan(id);
      if (tagihan.status !== "paid") {
        return {
          paymentStatus:
            tagihan.status === "user_confirmed" ? "pending" : tagihan.status,
        };
      }

      const { nominalDiterima } = nominalDiterimaSayaBayar(tagihan);
      if (nominalDiterima === null || tagihan.dibayarPada === null) {
        throw new Error(
          "Nominal diterima atau waktu bayar belum bisa dipastikan. Periksa status tagihan di Saya Bayar, lalu coba lagi.",
        );
      }
      return {
        paymentStatus: "paid",
        amount: nominalDiterima,
        paidAt: tagihan.dibayarPada,
      };
    },
  };
}
