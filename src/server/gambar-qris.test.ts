import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { buatGambarQris } from "./gambar-qris";

const AWAL_DATA_URL = "data:image/png;base64,";
const TEKS_UJI =
  "00020101021226680016COM.SIMULASI.QRIS01189360000000000000005204000053033605405123455802ID5907TOKOUJI6007JAKARTA";

function contoh(panjang: number) {
  return TEKS_UJI.repeat(Math.ceil(panjang / TEKS_UJI.length)).slice(
    0,
    panjang,
  );
}

function bacaPng(dataUrl: string) {
  expect(dataUrl).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
  const png = Buffer.from(dataUrl.slice(AWAL_DATA_URL.length), "base64");
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(png.toString("ascii", 12, 16)).toBe("IHDR");
  const sisi = png.readUInt32BE(16);
  expect(png.readUInt32BE(20)).toBe(sisi);
  expect([...png.subarray(24, 29)]).toEqual([1, 0, 0, 0, 0]);

  const data: Buffer[] = [];
  const jenis: string[] = [];
  for (let posisi = 8; posisi < png.length;) {
    const panjang = png.readUInt32BE(posisi);
    const tipe = png.toString("ascii", posisi + 4, posisi + 8);
    jenis.push(tipe);
    if (tipe === "IDAT") {
      data.push(png.subarray(posisi + 8, posisi + 8 + panjang));
    }
    posisi += panjang + 12;
  }
  expect(jenis).toEqual(["IHDR", "IDAT", "IEND"]);
  const piksel = inflateSync(Buffer.concat(data));
  const langkah = 1 + Math.ceil(sisi / 8);
  expect(piksel.length).toBe(sisi * langkah);
  expect(piksel.every((byte, i) => i % langkah !== 0 || byte === 0)).toBe(true);

  const hitam = (x: number, y: number) =>
    Number((piksel[y * langkah + 1 + (x >>> 3)] & (128 >>> (x % 8))) === 0);
  return { sisi, hitam };
}

function sidikJariModul(teks: string, jumlahModul: number) {
  const { sisi, hitam } = bacaPng(buatGambarQris(teks));
  expect(sisi).toBe(jumlahModul * 6 + 48);
  const modul = Buffer.alloc(jumlahModul ** 2);
  for (let y = 0; y < jumlahModul; y++) {
    for (let x = 0; x < jumlahModul; x++) {
      modul[y * jumlahModul + x] = hitam(27 + x * 6, 27 + y * 6);
    }
  }
  return createHash("sha256").update(modul).digest("hex");
}

describe("gambar QRIS", () => {
  // Sidik jari matriks dari enkoder independen OpenCV 4.13, QR tingkat M dan modus byte.
  it.each([
    {
      teks: " QRIS uji \n",
      jumlahModul: 21,
      sidikJari:
        "44ec091ad60765f6ea1383937974435ad3fc4ea10214862afffda671d8144efe",
    },
    {
      teks: contoh(123),
      jumlahModul: 49,
      sidikJari:
        "2967e2182b7cef145bf8db2a87d5d245ccb5ab4fdf916187a90d5a05c9e8f231",
    },
    {
      teks: contoh(183),
      jumlahModul: 57,
      sidikJari:
        "1ad9b997109a1e0797d62e5a8286fcf9b3e1abc0bcbce310d76d63a0192136b4",
    },
    {
      teks: contoh(2331),
      jumlahModul: 177,
      sidikJari:
        "eb298ea18171fddcf08e1bce57690900289d836d5898e05dbf8fc13b5cf72623",
    },
  ])(
    "cocok dengan simbol rujukan QR berukuran $jumlahModul modul",
    ({ teks, jumlahModul, sidikJari }) => {
      expect(sidikJariModul(teks, jumlahModul)).toBe(sidikJari);
    },
  );

  it("menyimpan byte UTF-8 termasuk spasi, aksara non-ASCII, dan akhir baris", () => {
    // Simbol ECI 26 ini dipindai hingga byte aslinya oleh dekoder independen OpenCV.
    expect(sidikJariModul("  QRIS \u00c9 \u65e5\u672c \u{1f349}\n", 25)).toBe(
      "d0af88939db0bd39b2e9fccf4335f5a80c95aeab5a051864a176264948543eab",
    );
  });

  it("membuat zona senyap putih selebar empat modul pada seluruh tepi PNG", () => {
    const { sisi, hitam } = bacaPng(buatGambarQris("uji tepi"));
    const dalamTepi = (p: number) => p >= 24 && p < sisi - 24;
    let hitamDiTepi = 0;
    for (let y = 0; y < sisi; y++) {
      for (let x = 0; x < sisi; x++) {
        if (!dalamTepi(x) || !dalamTepi(y)) hitamDiTepi += hitam(x, y);
      }
    }
    expect(hitamDiTepi).toBe(0);
    expect(hitam(24, 24)).toBe(1);
    expect(hitam(23, 24)).toBe(0);
  });

  it("menolak teks kosong dan Unicode yang tidak dapat dienkode utuh", () => {
    expect(() => buatGambarQris("")).toThrow("Teks QRIS kosong");
    expect(() => buatGambarQris("\ud800")).toThrow("Unicode");
  });

  it("mengukur kapasitas dari jumlah byte, bukan jumlah karakter", () => {
    expect(() => buatGambarQris(contoh(2332))).toThrow("melebihi kapasitas");
    expect(() => buatGambarQris("\u00e9".repeat(1166))).toThrow(
      "melebihi kapasitas",
    );
  });
});
