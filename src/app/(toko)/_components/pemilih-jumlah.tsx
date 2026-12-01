"use client";

import { Minus, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

import {
  batasiJumlahPesanan,
  JUMLAH_PESANAN_MINIMUM,
} from "@/domain/jumlah-pesanan";

export function PemilihJumlah({
  jumlah,
  maksimum,
  ubah,
}: {
  jumlah: number;
  maksimum: number;
  ubah: (jumlah: number) => void;
}) {
  const id = useId();
  const [kosong, setKosong] = useState(false);

  return (
    <div className="flex flex-col items-start gap-2">
      <label htmlFor={id} className="text-[17px] leading-tight">
        Jumlah Item stok
      </label>
      <div className="flex max-w-full items-center gap-2">
        <button
          type="button"
          aria-label="Kurangi jumlah"
          className="tombol tombol-kedua w-13 px-0"
          disabled={jumlah <= JUMLAH_PESANAN_MINIMUM}
          onClick={() => {
            setKosong(false);
            ubah(jumlah - 1);
          }}
        >
          <Minus className="size-5" strokeWidth={2.5} aria-hidden="true" />
        </button>
        <input
          id={id}
          name="jumlah"
          type="number"
          inputMode="numeric"
          min={JUMLAH_PESANAN_MINIMUM}
          max={maksimum || undefined}
          step={1}
          value={kosong || maksimum === 0 ? "" : jumlah}
          disabled={maksimum === 0}
          onChange={({ currentTarget }) => {
            if (currentTarget.value === "") {
              setKosong(true);
            } else {
              setKosong(false);
              ubah(batasiJumlahPesanan(currentTarget.valueAsNumber, maksimum));
            }
          }}
          onBlur={() => setKosong(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && kosong) {
              event.preventDefault();
              setKosong(false);
            }
          }}
          aria-describedby={`${id}-bantuan`}
          className="isian w-24 [appearance:textfield] px-2 text-center tabular-nums [&::-webkit-inner-spin-button]:appearance-none"
        />
        <button
          type="button"
          aria-label="Tambah jumlah"
          className="tombol tombol-kedua w-13 px-0"
          disabled={jumlah >= maksimum}
          onClick={() => {
            setKosong(false);
            ubah(jumlah + 1);
          }}
        >
          <Plus className="size-5" strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
      <p id={`${id}-bantuan`} className="text-[16px] text-pensil-redup">
        {maksimum > 0
          ? `Maksimal ${maksimum} Item stok.`
          : "Belum ada jumlah yang bisa dipilih."}
      </p>
    </div>
  );
}

/** Ambil jatah terbaru bila halaman tetap terbuka sampai siklus berikutnya. */
export function useSegarkanSaatReset(resetBerikutnya?: Date) {
  const router = useRouter();
  const waktu = resetBerikutnya?.getTime();
  useEffect(() => {
    if (waktu === undefined) return;
    const id = window.setTimeout(
      () => router.refresh(),
      Math.max(0, waktu - Date.now()) + 150,
    );
    return () => window.clearTimeout(id);
  }, [router, waktu]);
}
