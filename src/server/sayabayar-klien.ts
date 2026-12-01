import { z } from "zod";

const Rupiah = z.int().nonnegative();
const RupiahPositif = z.int().positive();
const IdTagihan = z.uuid();
function alamatTanpaKredensial(teks: string) {
  if (!URL.canParse(teks)) return false;
  const alamat = new URL(teks);
  return !alamat.username && !alamat.password;
}

const AlamatPembayaran = z
  .url({ protocol: /^https$/ })
  .refine(alamatTanpaKredensial);
const Instan = z.iso
  .datetime({ offset: true })
  .transform((waktu) => new Date(waktu))
  .pipe(z.date());
const StatusTagihan = z.enum([
  "pending",
  "user_confirmed",
  "paid",
  "expired",
  "cancelled",
]);

// Teks QRIS dipertahankan apa adanya. Mengubah isinya dapat membatalkan pemeriksaan CRC.
const TeksQris = z.string().refine((teks) => teks.trim().length > 0);

const MasukanTagihan = z.object({
  namaPembeli: z.string().trim().min(1),
  emailPembeli: z.email(),
  nominal: RupiahPositif,
  deskripsi: z.string().trim().min(1),
  alamatKembali: z.url({ protocol: /^https?$/ }).refine(alamatTanpaKredensial),
});

const JawabanTagihanBaru = z.object({
  data: z.object({
    id: IdTagihan,
    invoice_number: z.string().min(1),
    amount: RupiahPositif,
    amount_to_pay: RupiahPositif.nullish(),
    unique_code: Rupiah.nullish(),
    payment_url: AlamatPembayaran,
    status: StatusTagihan,
    expired_at: Instan.nullish(),
    payment_channel: z.object({
      amount_to_pay: RupiahPositif.nullish(),
      unique_code: Rupiah.nullish(),
      expired_at: Instan.nullish(),
      qris_string: TeksQris,
    }),
  }),
});

const JawabanDetailTagihan = z.object({
  data: z
    .object({
      status: StatusTagihan,
      paid_at: Instan.nullish(),
      amount: RupiahPositif,
      amount_unique: Rupiah.nullish(),
      amount_to_pay: RupiahPositif.nullish(),
      unique_code: Rupiah.nullish(),
      transactions: z
        .array(z.object({ match_status: z.string(), amount: Rupiah.nullish() }))
        .nullish(),
      payment_channel: z.object({ qris_string: TeksQris.nullish() }).nullish(),
    })
    .refine((data) => data.status !== "paid" || data.paid_at != null),
});

const JawabanGalat = z.object({
  error: z
    .object({
      code: z.union([z.string(), z.int()]).nullish().catch(null),
      message: z.string().nullish().catch(null),
    })
    .nullish()
    .catch(null),
  meta: z
    .object({ request_id: z.string().nullish().catch(null) })
    .nullish()
    .catch(null),
});

const BATAS_TUNGGU_MS = 10_000;
const BATAS_TEKS_LOG = 250;
const DISAMARKAN = "[disamarkan]";

type JenisGalat = "http" | "jaringan" | "waktu-habis" | "jawaban-tidak-sah";

type RincianGalat = {
  tindakan: string;
  jenis: JenisGalat;
  statusHttp: number | null;
  kode: string | null;
  pesan: string | null;
  idPermintaan: string | null;
};

type BahanKlienSayaBayar = {
  alamatDasar: string;
  kunciApi: string;
  preferensiKanal?: string;
  /** Hanya untuk menyaring log, tidak dikirim ke Saya Bayar. */
  rahasiaWebhook: string;
  fetch?: typeof fetch;
  batasTungguMs?: number;
  catatGalat?: (rincian: RincianGalat) => void;
};

export class GalatSayaBayar extends Error {
  override name = "GalatSayaBayar";

  constructor(
    pesan: string,
    readonly statusHttp: number | null,
  ) {
    super(pesan);
  }
}

function bacaJson(isi: string): unknown {
  try {
    return JSON.parse(isi);
  } catch {
    return undefined;
  }
}

function alamatApi(alamatDasar: string) {
  let alamat: URL | undefined;
  try {
    alamat = new URL(alamatDasar);
  } catch {
    // Jangan meneruskan galat URL karena galatnya bisa membawa isi alamat.
  }
  if (
    !alamat ||
    alamat.protocol !== "https:" ||
    alamat.username ||
    alamat.password ||
    alamat.search ||
    alamat.hash
  ) {
    throw new Error(
      "Alamat API Saya Bayar tidak sah. Isi SAYABAYAR_BASE_URL dengan alamat HTTPS tanpa kredensial, parameter, atau fragmen, lalu coba lagi.",
    );
  }
  return alamat.href.replace(/\/+$/, "");
}

function bentukRahasia(nilai: string) {
  if (!nilai) return [];
  const baku = nilai.toWellFormed().normalize("NFKC");
  const byte = Buffer.from(baku, "utf8");
  const heksa = byte.toString("hex");
  return [
    ...new Set([
      nilai,
      baku,
      encodeURIComponent(baku),
      JSON.stringify(baku).slice(1, -1),
      byte.toString("base64"),
      byte.toString("base64url"),
      heksa,
      heksa.toUpperCase(),
    ]),
  ];
}

function saringTeks(
  nilai: string | number | null | undefined,
  rahasia: readonly string[],
  sebagaiRujukan = false,
) {
  if (nilai == null) return null;
  let disaring = String(nilai).normalize("NFKC");
  for (const bentuk of rahasia) {
    disaring = disaring.replaceAll(bentuk, DISAMARKAN);
  }
  // Teks penyedia dengan pelolosan atau karakter kendali tidak disalin ke log.
  if (/[\\]|%[\da-f]{2}|&#|&[a-z]+;|\p{C}/iu.test(disaring)) return DISAMARKAN;
  disaring = disaring.trim();
  if (sebagaiRujukan && IdTagihan.safeParse(disaring).success) return disaring;
  // Teks panjang tanpa pemisah bisa berisi data yang dienkode, bukan pesan.
  return (
    disaring
      .replace(/[-A-Za-z0-9+/_=]{24,}/g, DISAMARKAN)
      .slice(0, BATAS_TEKS_LOG) || null
  );
}

function pesanUntukPemanggil(
  tindakan: string,
  jenis: JenisGalat,
  statusHttp: number | null,
) {
  if (jenis === "waktu-habis") {
    return `Saya Bayar tidak menjawab saat ${tindakan} sebelum batas waktu. Periksa sambungan server dan coba lagi beberapa saat kemudian.`;
  }
  if (jenis === "jaringan") {
    return `Sambungan ke Saya Bayar gagal saat ${tindakan}. Periksa sambungan server dan coba lagi beberapa saat kemudian.`;
  }
  if (jenis === "jawaban-tidak-sah") {
    return `Jawaban Saya Bayar saat ${tindakan} tidak lengkap atau tidak sah. Periksa catatan server sebelum mencoba lagi.`;
  }
  if (statusHttp === 401) {
    return "Saya Bayar menolak autentikasi. Periksa SAYABAYAR_API_KEY di server sebelum mencoba lagi.";
  }
  if (statusHttp === 422) {
    return `Saya Bayar menolak isian saat ${tindakan}. Periksa isian dan catatan server sebelum mencoba lagi.`;
  }
  if (statusHttp === 429) {
    return "Saya Bayar membatasi jumlah permintaan. Coba lagi beberapa saat kemudian.";
  }
  return `Saya Bayar tidak berhasil ${tindakan}. Periksa catatan server dan coba lagi beberapa saat kemudian.`;
}

/** Klien HTTP untuk kontrak tagihan QRIS Saya Bayar. Alamat dasar sudah memuat versi API. */
export function buatKlienSayaBayar({
  alamatDasar,
  kunciApi,
  preferensiKanal = "client",
  rahasiaWebhook,
  fetch: ambil = globalThis.fetch,
  batasTungguMs = BATAS_TUNGGU_MS,
  catatGalat = (rincian) =>
    console.error("Permintaan Saya Bayar gagal.", rincian),
}: BahanKlienSayaBayar) {
  const dasar = alamatApi(alamatDasar);
  if (!kunciApi.trim() || !rahasiaWebhook.trim()) {
    throw new Error(
      "Setelan kunci Saya Bayar belum lengkap. Isi SAYABAYAR_API_KEY dan SAYABAYAR_WEBHOOK_SECRET di server, lalu coba lagi.",
    );
  }
  const rahasia = [
    ...bentukRahasia(kunciApi),
    ...bentukRahasia(rahasiaWebhook),
  ].sort((a, b) => b.length - a.length);

  function tolak(
    tindakan: string,
    jenis: JenisGalat,
    statusHttp: number | null,
    jawaban?: unknown,
  ): never {
    const galat = JawabanGalat.safeParse(jawaban).data;
    catatGalat({
      tindakan,
      jenis,
      statusHttp,
      kode: saringTeks(galat?.error?.code, rahasia),
      pesan: saringTeks(galat?.error?.message, rahasia),
      idPermintaan: saringTeks(galat?.meta?.request_id, rahasia, true),
    });
    throw new GalatSayaBayar(
      pesanUntukPemanggil(tindakan, jenis, statusHttp),
      statusHttp,
    );
  }

  async function minta(
    tindakan: string,
    jalur: string,
    opsi: {
      metode: "GET" | "POST";
      isi?: Record<string, string | number>;
      statusHarapan?: number;
      tanpaHasil?: boolean;
    },
  ) {
    const sinyal = AbortSignal.timeout(batasTungguMs);
    let statusHttp: number | null = null;
    let diterima: boolean;
    let jawaban: unknown;
    try {
      const respons = await ambil(`${dasar}${jalur}`, {
        method: opsi.metode,
        headers: {
          "X-API-Key": kunciApi,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: opsi.isi === undefined ? undefined : JSON.stringify(opsi.isi),
        // Jangan ikuti pengalihan agar kunci API tidak dikirim ke alamat lain.
        redirect: "manual",
        signal: sinyal,
      });
      statusHttp = respons.status;
      diterima =
        respons.ok && (opsi.statusHarapan ?? statusHttp) === statusHttp;
      const pengalihan = statusHttp >= 300 && statusHttp < 400;
      if (!pengalihan && (!diterima || !opsi.tanpaHasil))
        jawaban = bacaJson(await respons.text());
    } catch (galat) {
      const waktunyaHabis =
        sinyal.aborted ||
        (galat instanceof Error && galat.name === "TimeoutError");
      // Penyebab fetch dapat memuat isi permintaan. Jangan menyimpan atau mencetaknya.
      return tolak(
        tindakan,
        waktunyaHabis ? "waktu-habis" : "jaringan",
        statusHttp,
      );
    }
    if (!diterima) {
      return tolak(tindakan, "http", statusHttp, jawaban);
    }
    return { jawaban, statusHttp };
  }

  function jalurTagihan(id: string) {
    if (!IdTagihan.safeParse(id).success) {
      throw new GalatSayaBayar(
        "Referensi tagihan Saya Bayar tidak sah. Periksa referensi yang tersimpan sebelum mencoba lagi.",
        null,
      );
    }
    return `/invoices/${encodeURIComponent(id)}`;
  }

  return {
    async buatTagihan(masukan: z.input<typeof MasukanTagihan>) {
      const isian = MasukanTagihan.safeParse(masukan);
      if (!isian.success) {
        throw new GalatSayaBayar(
          "Isian untuk membuat QRIS tidak sah. Periksa nama dan email Pembeli, nominal Rupiah, serta alamat kembali sebelum mencoba lagi.",
          null,
        );
      }
      const dataIsian = isian.data;
      const tindakan = "membuat QRIS";
      const { jawaban, statusHttp } = await minta(tindakan, "/invoices", {
        metode: "POST",
        statusHarapan: 201,
        isi: {
          customer_name: dataIsian.namaPembeli,
          customer_email: dataIsian.emailPembeli,
          amount: dataIsian.nominal,
          description: dataIsian.deskripsi,
          channel_preference: preferensiKanal,
          payment_method: "qris",
          redirect_url: dataIsian.alamatKembali,
        },
      });
      const hasil = JawabanTagihanBaru.safeParse(jawaban);
      if (!hasil.success)
        return tolak(tindakan, "jawaban-tidak-sah", statusHttp, jawaban);

      const { data } = hasil.data;
      const kanal = data.payment_channel;
      // Ikuti urutan field pengganti dari kontrak penyedia, tanpa menafsirkan Nominal diterima.
      const totalBayar =
        data.amount_to_pay ?? kanal.amount_to_pay ?? data.amount;
      const kodeUnik =
        data.unique_code ??
        kanal.unique_code ??
        Math.max(0, totalBayar - data.amount);
      const kedaluwarsaPada = data.expired_at ?? kanal.expired_at;
      if (!kedaluwarsaPada)
        return tolak(tindakan, "jawaban-tidak-sah", statusHttp, jawaban);

      return {
        id: data.id,
        nomorTagihan: data.invoice_number,
        nominal: data.amount,
        totalBayar,
        kodeUnik,
        alamatPembayaran: data.payment_url,
        status: data.status,
        kedaluwarsaPada,
        teksQris: kanal.qris_string,
      };
    },
    async bacaTagihan(id: string) {
      const tindakan = "membaca status QRIS";
      const { jawaban, statusHttp } = await minta(tindakan, jalurTagihan(id), {
        metode: "GET",
      });
      const hasil = JawabanDetailTagihan.safeParse(jawaban);
      if (!hasil.success)
        return tolak(tindakan, "jawaban-tidak-sah", statusHttp, jawaban);

      const { data } = hasil.data;
      return {
        status: data.status,
        dibayarPada: data.paid_at ?? null,
        nominal: data.amount,
        nominalUnikApi: data.amount_unique ?? null,
        totalBayar: data.amount_to_pay ?? null,
        kodeUnik: data.unique_code ?? null,
        catatanPembayaran: (data.transactions ?? []).map((catatan) => ({
          statusPemadanan: catatan.match_status,
          nominal: catatan.amount ?? null,
        })),
        teksQris: data.payment_channel?.qris_string ?? null,
      };
    },
    async konfirmasiTagihan(id: string) {
      await minta("meminta konfirmasi QRIS", `${jalurTagihan(id)}/confirm`, {
        metode: "POST",
        tanpaHasil: true,
      });
    },
  };
}
