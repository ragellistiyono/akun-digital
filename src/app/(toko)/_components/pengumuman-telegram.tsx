"use client";

import { Send, X } from "lucide-react";
import { useEffect, useRef } from "react";

export const KUNCI_PENGUMUMAN_TELEGRAM = "miwe-pengumuman-telegram";

export function PengumumanTelegram() {
  const modal = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = modal.current;
    if (!dialog || dialog.open) return;

    try {
      if (sessionStorage.getItem(KUNCI_PENGUMUMAN_TELEGRAM)) return;
    } catch {
      // Toko tetap dapat menampilkan pengumuman bila browser membatasi penyimpanan.
    }

    dialog.showModal();
    try {
      sessionStorage.setItem(KUNCI_PENGUMUMAN_TELEGRAM, "1");
    } catch {
      // Kerangka toko tetap terpasang selama navigasi di dalam toko.
    }
  }, []);

  return (
    <dialog
      ref={modal}
      aria-labelledby="judul-pengumuman-telegram"
      aria-describedby="isi-pengumuman-telegram"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-coret-md border-2 border-pensil bg-permukaan p-0 text-pensil shadow-coret backdrop:bg-bayang/65"
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="relative grid gap-4 p-4 sm:p-6">
        <button
          type="button"
          aria-label="Tutup pengumuman"
          className="tombol tombol-kedua tombol-kecil absolute top-4 right-4 w-10 px-0"
          onClick={() => modal.current?.close()}
        >
          <X aria-hidden="true" className="size-5" strokeWidth={2.5} />
        </button>
        <span
          aria-hidden="true"
          className="grid size-12 place-items-center rounded-coret-bulat border-2 border-pensil bg-postit text-teks-postit shadow-coret-kecil"
        >
          <Send className="size-6" strokeWidth={2.5} />
        </span>
        <h2
          id="judul-pengumuman-telegram"
          className="max-w-[22ch] text-[24px] leading-tight"
        >
          GRUP TELEGRAM MIWE DIGITAL STORE
        </h2>
        <p id="isi-pengumuman-telegram">
          Ada kendala, punya pertanyaan, atau ingin bergabung dengan komunitas?
          Mari bergabung ke grup Telegram resmi MIWE Digital Store.
        </p>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <a
            className="tombol text-center"
            href="https://t.me/+EjRke9Bmtao3MDA1"
            target="_blank"
            rel="noopener noreferrer"
          >
            Buka grup Telegram
          </a>
          <button
            type="button"
            className="tombol tombol-kedua"
            onClick={() => modal.current?.close()}
          >
            Nanti saja
          </button>
        </div>
      </div>
    </dialog>
  );
}
