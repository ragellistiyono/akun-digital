import { createHmac } from "node:crypto";

import type { APIRequestContext } from "@playwright/test";

import { idTagihanSayaBayar } from "../src/server/rujukan-sayabayar";

/** Mengirim kabar bertanda tangan menggunakan rahasia khusus .env.ci ke server Playwright. */
export function kirimKabarSayaBayar(
  request: APIRequestContext,
  qrisId: string | null,
  status: "paid" | "expired" | "cancelled",
  nominal?: number,
) {
  const id = qrisId && idTagihanSayaBayar(qrisId);
  const rahasia = process.env.SAYABAYAR_WEBHOOK_SECRET;
  if (!id || !rahasia) {
    throw new Error(
      "Tagihan Saya Bayar atau rahasia khusus uji tidak tersedia.",
    );
  }
  const body = JSON.stringify({
    event: `invoice.${status}`,
    data: {
      invoice_id: id,
      status,
      amount_unique: nominal,
      paid_at: status === "paid" ? new Date().toISOString() : undefined,
    },
  });
  return request.post("/api/webhook/sayabayar", {
    headers: {
      "Content-Type": "application/json",
      "x-webhook-signature": createHmac("sha256", rahasia)
        .update(body)
        .digest("hex"),
    },
    data: body,
  });
}
