"use server";

import { redirect, RedirectType } from "next/navigation";

import { pesanSudahDibayarTampil } from "@/domain/pembatalan-pesanan";
import { batalkanPesanan } from "@/server/pembatalan-pesanan";
import { TautanPesanan } from "@/server/pesanan";

import { TANDA_SUDAH_DIBAYAR } from "./_components/tanda-sudah-dibayar";

export type KeadaanPembatalan = { galat?: string };

const PESAN_TAUTAN_TIDAK_DIKENAL =
  "Tautan Pesanan ini tidak dikenal, jadi tidak ada Pesanan yang dibatalkan. Buka lagi Pesanan Anda lewat Tautan Pesanan-nya, lalu tekan Batalkan.";

/**
 * Tombol "Batalkan" menutup Pesanan secara lokal, lalu membuka kembali halaman dengan status terbaru.
 * Bila pembayaran lebih dulu diproses dan Pesanan sudah Selesai, Pembeli mendapat penjelasan sekali.
 */
export async function aksiBatalkanPesanan(
  _sebelumnya: KeadaanPembatalan,
  formData: FormData,
): Promise<KeadaanPembatalan> {
  // Pembatalan terbuka untuk Tamu (PRD §6.2), jadi tidak ada sesi yang dibaca. Kewenangannya adalah
  // memegang Tautan Pesanan: hanya Pesanan dengan Tautan Pesanan itu yang bisa dibatalkan.
  const tautan = TautanPesanan.safeParse(formData.get("tautan"));
  if (!tautan.success) return { galat: PESAN_TAUTAN_TIDAK_DIKENAL };

  const pembatalan = await batalkanPesanan(tautan.data);
  if (pembatalan.hasil === "tidak-ditemukan") {
    return { galat: PESAN_TAUTAN_TIDAK_DIKENAL };
  }
  // Halaman yang sama dibuat ulang di server tanpa menambah riwayat browser.
  const tanda = pesanSudahDibayarTampil(pembatalan)
    ? `?${TANDA_SUDAH_DIBAYAR.nama}=${TANDA_SUDAH_DIBAYAR.nilai}`
    : "";
  redirect(`/pesanan/${tautan.data}${tanda}`, RedirectType.replace);
}
