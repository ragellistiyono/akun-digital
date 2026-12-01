import { bacaKabarSayaBayar } from "@/server/kabar-sayabayar";
import { teruskanKabarWebhookSayaBayar } from "@/server/webhook-sayabayar";

export async function POST(request: Request) {
  const kabar = bacaKabarSayaBayar({
    isiMentah: await request.text(),
    tandaTangan: request.headers.get("x-webhook-signature"),
    rahasia: process.env.SAYABAYAR_WEBHOOK_SECRET?.trim() ?? "",
  });
  if (kabar.hasil === "tanda-tangan-tidak-sah") {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  if (kabar.hasil === "isi-tidak-sah") {
    return Response.json(
      {
        error:
          "Isi webhook Saya Bayar tidak sah. Periksa jenis kabar, ID tagihan, dan statusnya sebelum mengirim lagi.",
      },
      { status: 400 },
    );
  }
  if (
    kabar.hasil === "sah" &&
    (await teruskanKabarWebhookSayaBayar(kabar)) === "coba-lagi"
  ) {
    return Response.json(
      {
        error:
          "Kabar Saya Bayar belum bisa dikonfirmasi atau disimpan. Coba kirim lagi beberapa saat kemudian.",
      },
      { status: 503 },
    );
  }
  return Response.json({ received: true });
}
