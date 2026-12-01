import { z } from "zod";

import { tandaTanganSayaBayarSah } from "./tanda-tangan-sayabayar";

const JenisKabar = z.enum([
  "invoice.paid",
  "invoice.expired",
  "invoice.cancelled",
]);
const BentukKabar = z.object({ event: z.string().min(1), data: z.unknown() });
const RujukanTagihan = z.object({
  invoice_id: z.uuid(),
  invoice_number: z.string().min(1).optional(),
  status: z.string(),
});

const statusMenurutJenis = {
  "invoice.paid": "paid",
  "invoice.expired": "expired",
  "invoice.cancelled": "cancelled",
} satisfies Record<z.infer<typeof JenisKabar>, string>;

/** Verifikasi isi mentah lebih dulu. Nominal pada kabar tidak menjadi bukti Nominal diterima. */
export function bacaKabarSayaBayar({
  isiMentah,
  tandaTangan,
  rahasia,
}: {
  isiMentah: string;
  tandaTangan: string | null;
  rahasia: string;
}) {
  if (!tandaTanganSayaBayarSah(isiMentah, tandaTangan, rahasia)) {
    return { hasil: "tanda-tangan-tidak-sah" } as const;
  }

  let isi: unknown;
  try {
    isi = JSON.parse(isiMentah);
  } catch {
    return { hasil: "isi-tidak-sah" } as const;
  }
  const kabar = BentukKabar.safeParse(isi);
  if (!kabar.success) return { hasil: "isi-tidak-sah" } as const;

  const jenis = JenisKabar.safeParse(kabar.data.event);
  if (!jenis.success) return { hasil: "diabaikan" } as const;
  const rujukan = RujukanTagihan.safeParse(kabar.data.data);
  if (
    !rujukan.success ||
    rujukan.data.status !== statusMenurutJenis[jenis.data]
  ) {
    return { hasil: "isi-tidak-sah" } as const;
  }
  return {
    hasil: "sah",
    jenis: jenis.data,
    idTagihan: rujukan.data.invoice_id,
    nomorTagihan: rujukan.data.invoice_number,
  } as const;
}
