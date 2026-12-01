import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bayarQrisTiruan,
  sayaBayarTiruan,
  tolakPembatalanTiruan,
} from "./sayabayar-tiruan";

// ADR-0004 dan issue T14: Saya Bayar tiruan menerbitkan QRIS dengan Kode unik acak Rp 1–499, waktu
// kedaluwarsa 15 menit dari sekarang, dan gambar QR contoh. Bentuk datanya mengikuti respons Saya Bayar di
// acak. Gambar contoh tidak dapat dibayar.
describe("Saya Bayar tiruan", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("menerbitkan QRIS dengan Kode unik Rp 1–499 yang ditambahkan ke nominal dari toko", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });

    expect(qris.requestedAmount).toBe(50000);
    expect(qris.uniqueId).toBeGreaterThanOrEqual(1);
    expect(qris.uniqueId).toBeLessThanOrEqual(499);
    expect(qris.amount - qris.requestedAmount).toBe(qris.uniqueId);
  });

  it("Kode unik-nya acak", async () => {
    const kodeUnik = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const qris = await sayaBayarTiruan.buatQris({
        amount: 1000,
        paymentReference: "MIWE-7K3P9Q",
      });
      kodeUnik.add(qris.uniqueId);
    }
    expect(kodeUnik.size).toBeGreaterThan(1);
  });

  it("kedaluwarsa 15 menit sejak QRIS diterbitkan", async () => {
    // Contoh PRD §5.8: QRIS terbit pukul 10.00.00 dan kedaluwarsa pukul 10.15.00.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T10:00:00+07:00"));

    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });

    expect(qris.expiredAt).toEqual(new Date("2026-11-11T10:15:00+07:00"));
  });

  it("setiap QRIS punya qris_id sendiri dan gambar QR contoh berupa PNG", async () => {
    const [a, b] = await Promise.all(
      [1, 2].map(() =>
        sayaBayarTiruan.buatQris({
          amount: 50000,
          paymentReference: "MIWE-7K3P9Q",
        }),
      ),
    );

    expect(a.qrisId).not.toBe(b.qrisId);
    expect(a.gambarQr).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
    const png = Buffer.from(a.gambarQr.split(",")[1], "base64");
    // Tanda tangan berkas PNG.
    expect([...png.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });
});

// Issue T16 — Saya Bayar tiruan menjawab cek status QRIS. QRIS
// berstatus `paid` setelah pembayarannya dipicu, dengan nominal yang diatur pemicunya sebagai `amount`.
describe("cek status Saya Bayar tiruan", () => {
  it("QRIS yang belum dibayar dijawab pending", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });

    expect(await sayaBayarTiruan.cekStatusQris(qris.qrisId)).toEqual({
      paymentStatus: "pending",
    });
  });

  it("setelah pembayaran Total bayar dipicu, QRIS dijawab paid dengan nominal dan waktu bayarnya", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });
    const waktuBayar = new Date("2026-11-11T10:05:00+07:00");

    bayarQrisTiruan(
      { qrisId: qris.qrisId, amount: qris.amount },
      { sekarang: waktuBayar },
    );

    expect(await sayaBayarTiruan.cekStatusQris(qris.qrisId)).toEqual({
      paymentStatus: "paid",
      amount: qris.amount,
      paidAt: waktuBayar,
    });
  });

  it("nominal yang dibayar bisa kurang dari Total bayar", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 45000,
      paymentReference: "MIWE-7K3P9Q",
    });

    bayarQrisTiruan({ qrisId: qris.qrisId, amount: 45000 });

    expect(await sayaBayarTiruan.cekStatusQris(qris.qrisId)).toMatchObject({
      paymentStatus: "paid",
      amount: 45000,
    });
  });
});

// Issue T20 dan Saya Bayar tiruan mendukung pembatalan QRIS, dan bisa
// diatur supaya pembatalannya gagal.
describe("pembatalan Saya Bayar tiruan", () => {
  it("QRIS yang dibatalkan dijawab cancelled saat statusnya ditanyakan", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });

    await sayaBayarTiruan.batalkanQris(qris.qrisId);

    expect(await sayaBayarTiruan.cekStatusQris(qris.qrisId)).toEqual({
      paymentStatus: "cancelled",
    });
  });

  it("bila diatur menolak pembatalan QRIS itu, pembatalannya gagal dan QRIS tetap pending", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });

    tolakPembatalanTiruan(qris.qrisId);

    await expect(sayaBayarTiruan.batalkanQris(qris.qrisId)).rejects.toThrow();
    expect(await sayaBayarTiruan.cekStatusQris(qris.qrisId)).toEqual({
      paymentStatus: "pending",
    });
  });

  it("penolakan hanya berlaku untuk QRIS yang diatur", async () => {
    const [ditolak, biasa] = await Promise.all(
      [1, 2].map(() =>
        sayaBayarTiruan.buatQris({
          amount: 50000,
          paymentReference: "MIWE-7K3P9Q",
        }),
      ),
    );

    tolakPembatalanTiruan(ditolak.qrisId);

    await expect(sayaBayarTiruan.batalkanQris(biasa.qrisId)).resolves.toBe(
      undefined,
    );
  });

  // PRD §5.8: Saya Bayar menolak pembatalan karena tagihannya sudah dibayar.
  it("QRIS yang sudah dibayar tidak bisa dibatalkan, dan statusnya tetap paid", async () => {
    const qris = await sayaBayarTiruan.buatQris({
      amount: 50000,
      paymentReference: "MIWE-7K3P9Q",
    });
    bayarQrisTiruan({ qrisId: qris.qrisId, amount: qris.amount });

    await expect(sayaBayarTiruan.batalkanQris(qris.qrisId)).rejects.toThrow();
    expect(await sayaBayarTiruan.cekStatusQris(qris.qrisId)).toMatchObject({
      paymentStatus: "paid",
      amount: qris.amount,
    });
  });
});
