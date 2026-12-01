import { crc32, deflateSync } from "node:zlib";

// QR Model 2, koreksi galat tingkat M. Indeks tabel adalah versi, dari 1 sampai 40.
const KATA_KOREKSI = [
  0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26,
  26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  28, 28,
];
const JUMLAH_BLOK = [
  0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17,
  18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];
const MAKSIMUM_BYTE = 2331;
const TEPI = 4;
const SKALA = 6;

type MatriksQr = Int8Array[];
type Posisi = { x: number; y: number };

function bit(nilai: number, indeks: number) {
  return (nilai >>> indeks) & 1;
}

function panjangHitung(versi: number) {
  return versi < 10 ? 8 : 16;
}

/** Banyak kata kode yang muat setelah modul fungsi dikeluarkan. */
function jumlahKata(versi: number) {
  let modul = (16 * versi + 128) * versi + 64;
  if (versi > 1) {
    const jumlahPosisi = Math.floor(versi / 7) + 2;
    modul -= (25 * jumlahPosisi - 10) * jumlahPosisi - 55;
  }
  if (versi >= 7) modul -= 36;
  return Math.floor(modul / 8);
}

function buatKataData(
  isi: Uint8Array,
  versi: number,
  kapasitas: number,
  pakaiEci: boolean,
) {
  const data = new Uint8Array(kapasitas);
  let posisi = 0;
  function tulis(nilai: number, panjang: number) {
    for (let i = panjang - 1; i >= 0; i--, posisi++) {
      data[posisi >>> 3] |= bit(nilai, i) << (7 - (posisi & 7));
    }
  }
  if (pakaiEci) {
    tulis(0b0111, 4); // ECI
    tulis(26, 8); // Penetapan ECI untuk UTF-8.
  }
  tulis(0b0100, 4); // Modus byte, tanpa pemadatan atau perubahan teks.
  tulis(isi.length, panjangHitung(versi));
  for (const byte of isi) tulis(byte, 8);

  // Penutup sampai empat bit nol, lalu nol sampai batas kata berikutnya.
  const penutup = Math.min(4, kapasitas * 8 - posisi);
  let awalPengisi = Math.ceil((posisi + penutup) / 8);
  for (let pengisi = 0xec; awalPengisi < kapasitas; awalPengisi++) {
    data[awalPengisi] = pengisi;
    pengisi ^= 0xec ^ 0x11;
  }
  return data;
}

/** Perkalian GF(256) untuk Reed–Solomon, dengan polinomial QR 0x11d. */
function kaliMedan(a: number, b: number) {
  let hasil = 0;
  for (; b > 0; b >>>= 1) {
    if (b & 1) hasil ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
  }
  return hasil;
}

function polinomialKoreksi(derajat: number) {
  const koefisien = new Uint8Array(derajat + 1);
  koefisien[0] = 1;
  for (let i = 1, akar = 1; i <= derajat; i++, akar = kaliMedan(akar, 2)) {
    for (let j = i; j > 0; j--) {
      koefisien[j] ^= kaliMedan(koefisien[j - 1], akar);
    }
  }
  return koefisien.subarray(1);
}

function sisaKoreksi(data: Uint8Array, pembagi: Uint8Array) {
  const sisa = new Uint8Array(pembagi.length);
  for (const nilai of data) {
    const faktor = nilai ^ sisa[0];
    for (let i = 0; i < sisa.length; i++) {
      sisa[i] = (sisa[i + 1] ?? 0) ^ kaliMedan(pembagi[i], faktor);
    }
  }
  return sisa;
}

function selangSelingKata(data: Uint8Array, total: number, versi: number) {
  const jumlahBlok = JUMLAH_BLOK[versi];
  const koreksiPerBlok = KATA_KOREKSI[versi];
  const panjangPendek = Math.floor(data.length / jumlahBlok);
  const jumlahPendek = jumlahBlok - (data.length % jumlahBlok);
  const pembagi = polinomialKoreksi(koreksiPerBlok);
  const dataBlok: Uint8Array[] = [];
  const koreksiBlok: Uint8Array[] = [];
  for (let i = 0, awal = 0; i < jumlahBlok; i++) {
    const akhir = awal + panjangPendek + Number(i >= jumlahPendek);
    const blok = data.subarray(awal, akhir);
    dataBlok.push(blok);
    koreksiBlok.push(sisaKoreksi(blok, pembagi));
    awal = akhir;
  }

  const hasil = new Uint8Array(total);
  let posisi = 0;
  for (let i = 0; i <= panjangPendek; i++) {
    for (const blok of dataBlok) {
      if (i < blok.length) hasil[posisi++] = blok[i];
    }
  }
  for (let i = 0; i < koreksiPerBlok; i++) {
    for (const blok of koreksiBlok) hasil[posisi++] = blok[i];
  }
  return hasil;
}

function gambarPenanda(
  matriks: MatriksQr,
  x: number,
  y: number,
  sudut: boolean,
) {
  const jariJari = sudut ? 4 : 2;
  for (let dy = -jariJari; dy <= jariJari; dy++) {
    for (let dx = -jariJari; dx <= jariJari; dx++) {
      if (!matriks[y + dy] || x + dx < 0 || x + dx >= matriks.length) continue;
      const cincin = Math.max(Math.abs(dx), Math.abs(dy));
      matriks[y + dy][x + dx] = Number(
        sudut ? cincin !== 2 && cincin !== 4 : cincin !== 1,
      );
    }
  }
}

function tulisFormat(matriks: MatriksQr, mask: number) {
  // Tingkat M memakai bit 00, diikuti tiga bit mask, BCH, lalu XOR format.
  let sisa = mask;
  for (let i = 0; i < 10; i++) sisa = (sisa << 1) ^ ((sisa >> 9) * 0x537);
  const format = ((mask << 10) | sisa) ^ 0x5412;
  for (let i = 0; i < 6; i++) matriks[i][8] = bit(format, i);
  matriks[7][8] = bit(format, 6);
  matriks[8][8] = bit(format, 7);
  matriks[8][7] = bit(format, 8);
  for (let i = 9; i < 15; i++) matriks[8][14 - i] = bit(format, i);
  const sisi = matriks.length;
  for (let i = 0; i < 8; i++) matriks[8][sisi - 1 - i] = bit(format, i);
  for (let i = 8; i < 15; i++) matriks[sisi - 15 + i][8] = bit(format, i);
  matriks[sisi - 8][8] = 1; // Modul gelap tetap.
}

function buatRangka(versi: number) {
  const sisi = 17 + 4 * versi;
  const matriks = Array.from({ length: sisi }, () =>
    new Int8Array(sisi).fill(-1),
  );
  for (let i = 8; i < sisi - 8; i++) {
    matriks[6][i] = matriks[i][6] = Number(i % 2 === 0);
  }
  gambarPenanda(matriks, 3, 3, true);
  gambarPenanda(matriks, sisi - 4, 3, true);
  gambarPenanda(matriks, 3, sisi - 4, true);

  if (versi > 1) {
    const jumlah = Math.floor(versi / 7) + 2;
    const langkah =
      versi === 32
        ? 26
        : Math.floor((versi * 4 + jumlah * 2 + 1) / (jumlah * 2 - 2)) * 2;
    const posisi = Array.from({ length: jumlah }, (_, i) =>
      i === 0 ? 6 : sisi - 7 - (jumlah - 1 - i) * langkah,
    );
    for (const y of posisi) {
      for (const x of posisi) {
        // Lewati tiga penanda sudut.
        if (
          (x === 6 && y === sisi - 7) ||
          (y === 6 && (x === 6 || x === sisi - 7))
        )
          continue;
        gambarPenanda(matriks, x, y, false);
      }
    }
  }
  if (versi >= 7) {
    let sisa = versi;
    for (let i = 0; i < 12; i++) sisa = (sisa << 1) ^ ((sisa >> 11) * 0x1f25);
    const bentukVersi = (versi << 12) | sisa;
    for (let i = 0; i < 18; i++) {
      const x = sisi - 11 + (i % 3);
      const y = Math.floor(i / 3);
      matriks[y][x] = matriks[x][y] = bit(bentukVersi, i);
    }
  }
  tulisFormat(matriks, 0);
  return matriks;
}

function tulisKata(matriks: MatriksQr, kata: Uint8Array) {
  const posisi: Posisi[] = [];
  const sisi = matriks.length;
  // Isi dua kolom sekaligus, bergantian naik dan turun, lewati kolom waktu.
  for (let kanan = sisi - 1; kanan >= 1; kanan -= 2) {
    if (kanan === 6) kanan = 5;
    const naik = ((kanan + 1) & 2) === 0;
    for (let i = 0; i < sisi; i++) {
      const y = naik ? sisi - 1 - i : i;
      for (let x = kanan; x >= kanan - 1; x--) {
        if (matriks[y][x] !== -1) continue;
        const indeks = posisi.length;
        matriks[y][x] = bit(kata[indeks >>> 3] ?? 0, 7 - (indeks & 7));
        posisi.push({ x, y });
      }
    }
  }
  return posisi;
}

const MASK = [
  (x: number, y: number) => (x + y) % 2 === 0,
  (_x: number, y: number) => y % 2 === 0,
  (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0,
  (x: number, y: number) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function penaltiGaris(matriks: MatriksQr, indeks: number, mendatar: boolean) {
  let penalti = 0;
  let terakhir = -1;
  let panjang = 0;
  let deret = 0;
  for (let i = 0; i < matriks.length; i++) {
    const warna = mendatar ? matriks[indeks][i] : matriks[i][indeks];
    panjang = warna === terakhir ? panjang + 1 : 1;
    terakhir = warna;
    if (panjang >= 5) penalti += panjang === 5 ? 3 : 1;
    deret = ((deret << 1) | warna) & 0x7ff;
    if (i >= 10 && (deret === 0b00001011101 || deret === 0b10111010000)) {
      penalti += 40; // Pola yang mirip penanda sudut.
    }
  }
  return penalti;
}

function nilaiMask(matriks: MatriksQr) {
  let penalti = 0;
  let hitam = 0;
  const sisi = matriks.length;
  for (let y = 0; y < sisi; y++) {
    penalti += penaltiGaris(matriks, y, true) + penaltiGaris(matriks, y, false);
    for (let x = 0; x < sisi; x++) {
      const warna = matriks[y][x];
      hitam += warna;
      if (
        warna === matriks[y][x + 1] &&
        warna === matriks[y + 1]?.[x] &&
        warna === matriks[y + 1]?.[x + 1]
      ) {
        penalti += 3;
      }
    }
  }
  const area = sisi * sisi;
  return penalti + 10 * Math.floor(Math.abs((20 * hitam) / area - 10));
}

function pilihMask(rangka: MatriksQr, posisi: Posisi[]) {
  let pilihan = rangka;
  let penalti = Number.POSITIVE_INFINITY;
  for (const [indeks, mask] of MASK.entries()) {
    const calon = rangka.map((baris) => baris.slice());
    for (const { x, y } of posisi) {
      if (mask(x, y)) calon[y][x] ^= 1;
    }
    tulisFormat(calon, indeks);
    const nilai = nilaiMask(calon);
    if (nilai < penalti) {
      pilihan = calon;
      penalti = nilai;
    }
  }
  return pilihan;
}

function potonganPng(jenis: string, isi: Buffer) {
  const potongan = Buffer.alloc(12 + isi.length);
  potongan.writeUInt32BE(isi.length);
  potongan.write(jenis, 4, 4, "ascii");
  isi.copy(potongan, 8);
  potongan.writeUInt32BE(crc32(potongan.subarray(4, -4)), potongan.length - 4);
  return potongan;
}

function gambarPng(matriks: MatriksQr) {
  const sisi = (matriks.length + 2 * TEPI) * SKALA;
  const panjangBaris = 1 + Math.ceil(sisi / 8);
  const piksel = Buffer.alloc(panjangBaris * sisi, 0xff);
  for (let y = 0; y < sisi; y++) {
    const awal = y * panjangBaris;
    piksel[awal] = 0; // Filter PNG: tanpa filter.
    const baris = matriks[Math.floor(y / SKALA) - TEPI];
    if (!baris) continue;
    for (let x = TEPI * SKALA; x < sisi - TEPI * SKALA; x++) {
      if (baris[Math.floor(x / SKALA) - TEPI] === 1) {
        piksel[awal + 1 + (x >>> 3)] &= ~(1 << (7 - (x & 7)));
      }
    }
  }
  const kepala = Buffer.alloc(13);
  kepala.writeUInt32BE(sisi);
  kepala.writeUInt32BE(sisi, 4);
  kepala[8] = 1; // Hitam dan putih, abu-abu satu bit per piksel.
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    potonganPng("IHDR", kepala),
    potonganPng("IDAT", deflateSync(piksel)),
    potonganPng("IEND", Buffer.alloc(0)),
  ]);
}

/** Render teks QRIS asli ke PNG tanpa mengirimkannya ke layanan lain. */
export function buatGambarQris(teks: string): string {
  if (!teks || !teks.isWellFormed()) {
    throw new Error(
      "Teks QRIS kosong atau tidak sah sebagai Unicode. Periksa jawaban penyedia pembayaran sebelum mencoba lagi.",
    );
  }
  if (teks.length <= MAKSIMUM_BYTE) {
    const isi = Buffer.from(teks, "utf8");
    const pakaiEci = isi.some((byte) => byte >= 0x80);
    for (let versi = 1; versi < JUMLAH_BLOK.length; versi++) {
      const total = jumlahKata(versi);
      const kapasitas = total - JUMLAH_BLOK[versi] * KATA_KOREKSI[versi];
      const bits =
        (pakaiEci ? 12 : 0) + 4 + panjangHitung(versi) + 8 * isi.length;
      if (bits > kapasitas * 8) continue;
      const data = buatKataData(isi, versi, kapasitas, pakaiEci);
      const kata = selangSelingKata(data, total, versi);
      const rangka = buatRangka(versi);
      const matriks = pilihMask(rangka, tulisKata(rangka, kata));
      return `data:image/png;base64,${gambarPng(matriks).toString("base64")}`;
    }
  }
  throw new Error(
    "Teks QRIS melebihi kapasitas kode QR. Periksa jawaban penyedia pembayaran sebelum mencoba lagi.",
  );
}
