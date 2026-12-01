"use server";

import { cookies, headers } from "next/headers";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import { nomorTopUpSah } from "@/domain/nomor-top-up";
import { pesanSudahDibayarTopUpTampil } from "@/domain/pembatalan-top-up";
import { bacaSesiMember } from "@/server/auth/sesi-member";
import { bacaTopUpMember, batalkanTopUp } from "@/server/top-up";

import type { KeadaanPembatalan } from "../../../pesanan/[tautan]/aksi";
import { pasangPesanTopUp } from "../../riwayat-saldo/pesan-top-up";

const PESAN_TIDAK_DIKENAL =
  "Top up ini tidak ditemukan di akun Anda, jadi tidak ada yang dibatalkan. Buka lagi tab Akun.";

const NomorTopUp = z.string().refine(nomorTopUpSah);

/**
 * Tombol "Batalkan" di Halaman bayar Top up (PRD §15.3, mengikuti §5.8): langsung membatalkan Top up milik Member
 * yang login tanpa menghubungi penyedia pembayaran, lalu Member kembali ke tab Akun. Jika kabar pembayaran
 * telah diproses, halaman menjelaskan bahwa Top up Berhasil tidak dibatalkan.
 */
export async function aksiBatalkanTopUp(
  _sebelumnya: KeadaanPembatalan,
  formData: FormData,
): Promise<KeadaanPembatalan> {
  const sesiMember = await bacaSesiMember(await headers());
  if (!sesiMember) redirect("/masuk");
  const nomor = NomorTopUp.safeParse(formData.get("nomorTopUp"));
  if (!nomor.success) return { galat: PESAN_TIDAK_DIKENAL };

  const pembatalan = await batalkanTopUp({
    nomorTopUp: nomor.data,
    idMember: sesiMember.user.id,
  });
  switch (pembatalan.hasil) {
    case "tidak-ditemukan":
      return { galat: PESAN_TIDAK_DIKENAL };
    case "dibatalkan":
      redirect("/akun");
    case "tidak-bisa-dibatalkan": {
      const topUp = await bacaTopUpMember({
        nomorTopUp: nomor.data,
        idMember: sesiMember.user.id,
      });
      if (
        topUp &&
        pesanSudahDibayarTopUpTampil({
          hasil: pembatalan.hasil,
          status: topUp.status,
        })
      ) {
        pasangPesanTopUp(await cookies(), "sudah-dibayar", nomor.data);
        redirect("/akun/riwayat-saldo", RedirectType.replace);
      }
      redirect(`/akun/top-up/${nomor.data}`);
    }
  }
}
