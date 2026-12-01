# Runbook deploy

Toko berjalan di satu server (VPS) lewat Docker Compose, dan hanya bisa dibuka lewat HTTPS (PRD §12, ADR-0001). Setiap kali CI hijau di `main`, workflow **Deploy** di GitHub Actions masuk ke server lewat SSH dan memasang versi baru. Runbook ini menjelaskan deploy pertama, pembaruan, cek kesehatan, backup, dan restore.

## Gambaran server

| Hal | Isi |
|---|---|
| Server | Ubuntu, pengguna `deploy` (anggota grup `docker`, tanpa sudo, login hanya dengan kunci deploy) |
| Alamat SSH | `deploy@akun.miwedigital.store`, karena domain toko menunjuk ke server. Alamat IP server adalah nilai secret `VPS_HOST`, dan sengaja tidak ditulis di repo publik ini. |
| Alamat toko | `https://akun.miwedigital.store` (PRD §12) |
| Repo di server | `/opt/akun-digital/repo`, salinan repo GitHub. Jangan ubah berkas di folder ini, karena deploy menggantinya. |
| Berkas env produksi | `/opt/akun-digital/produksi.env`, berisi pengaturan dan rahasia. Berkas ini tidak pernah masuk repo. |
| Skrip | `deploy/deploy.sh` (deploy), `deploy/pulihkan.sh` (restore), `deploy/cadangan.sh` (backup harian, dijalankan layanan `cadangan`) |

Layanan di `compose.prod.yml`:

| Layanan | Isi |
|---|---|
| `app` | Aplikasi toko, termasuk pekerja latar pg-boss |
| `postgres` | Database PostgreSQL 17 |
| `cadangan` | Backup harian database (`pg_dump`) dan folder unggahan (arsip `tar`) |

Data yang bertahan antar-deploy disimpan di volume Docker:

| Volume | Isi |
|---|---|
| `akun-digital_postgres-data` | Database |
| `akun-digital_unggahan` | Ikon Kategori dan Foto Produk yang diunggah Admin (`UPLOAD_DIR`) |
| `akun-digital_cadangan` | Tujuh backup database terakhir dan tujuh arsip unggahan terakhir |

Deploy tidak pernah menghapus volume. **Jangan pernah menjalankan `docker compose down -v`**, karena `-v` menghapus semua volume beserta datanya.

Proxy HTTPS tidak ada di `compose.prod.yml`. Server ini juga menjalankan proyek lain, jadi port 80 dan 443 dipegang [Caddy bersama](#caddy-bersama).

### Menjalankan perintah `docker compose` di server

Setiap kali membuka sesi SSH baru, jalankan dua baris ini sekali. Setelah itu perintah `docker compose …` di runbook ini bisa dijalankan apa adanya.

```bash
cd /opt/akun-digital/repo
export COMPOSE_FILE=compose.prod.yml COMPOSE_ENV_FILES=/opt/akun-digital/produksi.env
```

## Caddy bersama

Satu Caddy di `/opt/caddy-bersama` melayani HTTPS untuk semua proyek di server. Caddy ini bukan milik satu proyek, dan dikelola langsung di server, bukan lewat deploy.

| Hal | Isi |
|---|---|
| Container | `caddy-bersama`, satu-satunya yang membuka port 80 dan 443 |
| Jaringan Docker | `proxy`. Layanan `app` toko bergabung dengan alias `akun-digital-app`. `postgres` dan `cadangan` tidak bergabung. |
| Blok situs toko | `deploy/situs.caddy` di repo ini. Caddy bersama membacanya dari `/opt/akun-digital/repo/deploy`, dan setiap deploy memuat ulang Caddy. |
| Volume | `caddy-bersama_data` (sertifikat HTTPS semua situs) dan `caddy-bersama_config` |

Setiap proyek memasang folder `deploy/` repo-nya ke `/proyek/<nama proyek>` di container, dan Caddy membaca setiap `/proyek/*/situs.caddy`. Yang dipasang folder, bukan berkasnya saja, supaya berkas dari commit baru terbaca saat Caddy dimuat ulang.

### Menyiapkan Caddy bersama

Cukup sekali per server, sebagai pengguna `deploy`:

```bash
docker network create proxy
install -d /opt/caddy-bersama/etc
```

Isi `/opt/caddy-bersama/etc/Caddyfile`:

```
# Caddy bersama: satu blok situs per proyek, dari folder deploy/ repo masing-masing.
import /proyek/*/situs.caddy
```

Isi `/opt/caddy-bersama/compose.yml`:

```yaml
name: caddy-bersama

services:
  caddy:
    image: caddy:2
    container_name: caddy-bersama
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    volumes:
      - ./etc:/etc/caddy:ro
      - data:/data
      - config:/config
      # Satu baris per proyek: folder deploy/ repo-nya, yang berisi situs.caddy.
      - /opt/akun-digital/repo/deploy:/proyek/akun-digital:ro
    networks: [proxy]

networks:
  proxy:
    external: true

volumes:
  data:
  config:
```

Nyalakan dengan `docker compose --project-directory /opt/caddy-bersama up -d`. Deploy toko juga menyalakannya bila belum berjalan.

Untuk menambah proyek lain, tambahkan satu baris volume `/opt/<proyek>/repo/deploy:/proyek/<proyek>:ro`, lalu jalankan ulang perintah tadi. Caddy dibuat ulang, dan semua situs mati beberapa detik.

## Berkas env produksi

Aplikasi membaca pengaturannya dari `/opt/akun-digital/produksi.env`. Daftar di bawah memuat semua variabel di `.env.example`, ditambah satu variabel khusus server, beserta nilai produksinya.

| Variabel | Nilai produksi | Keterangan |
|---|---|---|
| `DATABASE_URL` | Jangan ditulis | Diisi `compose.prod.yml`: `postgres://app:<POSTGRES_PASSWORD>@postgres:5432/app` |
| `BETTER_AUTH_SECRET` | Rahasia acak | Buat dengan `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | `https://akun.miwedigital.store` | |
| `UPLOAD_DIR` | Jangan ditulis | Diisi `compose.prod.yml`: `/data/unggahan`, di volume `akun-digital_unggahan` |
| `ITEM_STOK_KEY` | Rahasia acak | Buat dengan `openssl rand -base64 32`. Simpan salinannya di tempat aman. Jangan pernah diganti setelah ada Item stok, karena Item stok yang tersimpan tidak bisa dibuka lagi. Restore juga membutuhkan kunci yang sama. |
| `SAYABAYAR_MODE` | `sungguhan` | Hanya mode `tiruan` yang tidak menghubungi Saya Bayar |
| `SAYABAYAR_BASE_URL` | `https://api.sayabayar.com/v1` | Alamat API Saya Bayar |
| `SAYABAYAR_API_KEY` | Rahasia | Kunci API dari dasbor merchant Saya Bayar |
| `SAYABAYAR_WEBHOOK_SECRET` | Rahasia | Rahasia penandatangan webhook dari dasbor merchant Saya Bayar |
| `SAYABAYAR_CHANNEL_PREFERENCE` | `client` | Utamakan kanal QRIS yang disiapkan merchant |
| `EMAIL_MODE` | `resend` | |
| `RESEND_API_KEY` | Rahasia dari T32 | API key Resend |
| `EMAIL_FROM` | `MIWE Digital Store <no-reply@akun.miwedigital.store>` | PRD §10.1 |
| `APP_URL` | `https://akun.miwedigital.store` | Tanpa garis miring di akhir. Alamat ini dipakai Tautan Pesanan di email, dan harus sama dengan alamat di `deploy/situs.caddy`. |
| `POSTGRES_PASSWORD` | Rahasia acak, khusus server | Password database. Buat dengan `openssl rand -hex 32`. Jangan diganti setelah deploy pertama, karena database yang sudah ada tetap memakai password lama. |

Isi berkasnya, dengan setiap `<…>` diganti nilai sungguhan:

```
BETTER_AUTH_SECRET=<hasil openssl rand -base64 32>
BETTER_AUTH_URL=https://akun.miwedigital.store
ITEM_STOK_KEY=<hasil openssl rand -base64 32>
SAYABAYAR_MODE=sungguhan
SAYABAYAR_BASE_URL=https://api.sayabayar.com/v1
SAYABAYAR_API_KEY=<kunci API Saya Bayar>
SAYABAYAR_WEBHOOK_SECRET=<rahasia webhook Saya Bayar>
SAYABAYAR_CHANNEL_PREFERENCE=client
EMAIL_MODE=resend
RESEND_API_KEY=<API key Resend>
EMAIL_FROM=MIWE Digital Store <no-reply@akun.miwedigital.store>
APP_URL=https://akun.miwedigital.store
POSTGRES_PASSWORD=<hasil openssl rand -hex 32>
```

Untuk peralihan dari Qrispy, pemilik perlu mengisi konfigurasi Saya Bayar sebelum merge
memicu deploy. Mode sungguhan menolak mulai bila alamat API, kunci API, atau rahasia webhook
belum tersedia. Variabel `QRISPY_*` tidak lagi dipakai. Jangan ubah atau hapus data lama.
Pesanan dan Top up Qrispy yang masih Menunggu Pembayaran dibiarkan kedaluwarsa secara lokal.
Sebelum beralih, cocokkan bukti pembayaran lama yang belum tercatat dengan catatan merchant.
Peralihan ini tidak menambah cara untuk melunasi tagihan Qrispy dari aplikasi.

Pembatalan di toko tidak membatalkan tagihan pada dasbor Saya Bayar. QR yang sudah disalin
masih dapat dibayar hingga ditutup oleh penyedia. Pastikan webhook aktif agar kabar pembayaran
setelah pembatalan tetap diterima dan diproses melalui alur pembayaran terlambat.

## Deploy pertama

Syaratnya, tiket T32 sudah selesai: server dan pengguna `deploy` siap, domain menunjuk ke server, port 80 dan 443 terbuka, [Caddy bersama](#menyiapkan-caddy-bersama) sudah disiapkan, dan secret `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` sudah terpasang di repo.

Workflow Deploy yang berjalan otomatis sebelum langkah 3 dan 4 di bawah selesai akan gagal, karena repo dan berkas env belum ada di server. Itu wajar: setelah langkah 4, jalankan deploy lagi lewat langkah 5.

1. Masuk ke server dengan kunci deploy:

   ```bash
   ssh -i <berkas kunci deploy> deploy@akun.miwedigital.store
   ```

2. Pastikan keempat perintah ini menampilkan versi. Bila salah satunya galat, pasang dari akun server yang punya sudo. Misalnya, bila `docker buildx version` galat, pasang dengan `sudo apt install docker-buildx`, karena `docker compose build` membutuhkannya.

   ```bash
   docker compose version
   docker buildx version
   git --version
   curl --version
   ```

3. Salin repo ke server:

   ```bash
   git clone https://github.com/ragellistiyono/akun-digital.git /opt/akun-digital/repo
   ```

4. Buat berkas env produksi yang hanya bisa dibaca pengguna `deploy`, lalu isi mengikuti bagian [Berkas env produksi](#berkas-env-produksi). Simpan dengan Ctrl+O lalu Enter, dan keluar dengan Ctrl+X.

   ```bash
   install -m 600 /dev/null /opt/akun-digital/produksi.env
   nano /opt/akun-digital/produksi.env
   ```

5. Jalankan deploy pertama dengan salah satu cara ini:
   - **Dari GitHub:** buka tab **Actions**, pilih workflow **Deploy**, klik **Run workflow**, pilih branch `main`, lalu klik **Run workflow** lagi.
   - **Dari server:** ambil dulu commit terbaru dari GitHub, lalu pasang commit teratas `main`:

     ```bash
     git -C /opt/akun-digital/repo fetch origin
     bash /opt/akun-digital/repo/deploy/deploy.sh "$(git -C /opt/akun-digital/repo rev-parse origin/main)"
     ```

   Deploy pertama butuh beberapa menit, karena image harus diunduh dan dibangun, dan Caddy mengambil sertifikat HTTPS. Deploy berhasil bila baris terakhirnya `✓ Deploy <commit> selesai.`

6. Buat akun Admin pertama. Ganti `<email>` dengan email Admin, lalu ketik password-nya dua kali saat diminta.

   ```bash
   cd /opt/akun-digital/repo
   export COMPOSE_FILE=compose.prod.yml COMPOSE_ENV_FILES=/opt/akun-digital/produksi.env
   docker compose run --rm app pnpm admin:buat <email>
   ```

7. Daftarkan `https://akun.miwedigital.store/api/webhook/sayabayar` sebagai webhook Saya Bayar
   untuk `invoice.paid`, `invoice.expired`, dan `invoice.cancelled`. Gunakan rahasia yang
   sama dengan `SAYABAYAR_WEBHOOK_SECRET`. Jangan catat nilainya di Issue atau PR.

8. Buka `https://akun.miwedigital.store` di browser. Coba juga `http://akun.miwedigital.store`: alamatnya harus berpindah ke `https://` (UAT-L1 langkah 1).

Runbook ini tidak menjalankan data seed. Perlu diketahui, `pnpm db:seed` membuat Admin `admin@miwe.example` dengan password yang tertulis di repo publik.

## Pembaruan

Setiap merge ke `main` yang membuat CI hijau otomatis memicu workflow **Deploy**. Hasilnya bisa dilihat di tab **Actions** GitHub, workflow **Deploy**. Deploy bisa juga dijalankan sendiri, misalnya setelah berkas env produksi diubah:
- **Dari GitHub:** tab **Actions** → **Deploy** → **Run workflow**, pada branch `main`.
- **Dari server:** `bash /opt/akun-digital/repo/deploy/deploy.sh <commit>`, dengan `<commit>` berupa hash commit di `main`. Jangan jalankan deploy dari server saat workflow Deploy sedang berjalan.

`deploy/deploy.sh` menjalankan lima langkah, dan berhenti di langkah pertama yang gagal:
1. Ambil commit itu dari GitHub. Commit di luar branch `main` ditolak.
2. Build image aplikasi. Image `postgres` diperbarui ke rilis terbaru di versi utamanya.
3. Jalankan migrasi database.
4. Nyalakan ulang aplikasi. Volume tidak dihapus, jadi database, unggahan, dan backup tetap ada. Caddy bersama dinyalakan bila belum berjalan, lalu pengaturannya dimuat ulang.
5. Cek kesehatan: `https://<domain>/` terbuka, dan `http://<domain>/` dialihkan ke `https://`.

Bila deploy gagal, keluarannya menampilkan keadaan layanan, perintah untuk melihat log aplikasi dan Caddy di server, serta perintah untuk kembali ke commit sebelumnya. Log GitHub Actions terbuka untuk umum karena repo ini publik, jadi log aplikasi dan galat database hanya dibaca di server, tidak pernah di log Actions. Keduanya bisa memuat email Pembeli, nomor Pesanan, dan IP pengunjung. Perintah untuk kembali ke commit sebelumnya:

```bash
bash /opt/akun-digital/repo/deploy/deploy.sh <commit sebelumnya>
```

Kembali ke commit sebelumnya tidak membatalkan migrasi database yang sudah berjalan.

## Cek kesehatan

Deploy selalu diakhiri cek kesehatan. Untuk memeriksa sendiri, jalankan di server, setelah dua baris di [Menjalankan perintah `docker compose` di server](#menjalankan-perintah-docker-compose-di-server):

| Perintah | Hasil yang benar |
|---|---|
| `docker compose ps` | `app` dan `postgres` berstatus `Up … (healthy)`, `cadangan` berstatus `Up` |
| `curl -sS -o /dev/null -w '%{http_code}\n' https://akun.miwedigital.store/` | `200` |
| `curl -sSI http://akun.miwedigital.store/` | `HTTP/1.1 308 Permanent Redirect` dengan `Location: https://akun.miwedigital.store/` |
| `docker compose logs --tail 100 app` | Log aplikasi tanpa galat berulang |
| `docker logs --tail 100 caddy-bersama` | Log Caddy, termasuk pengambilan dan pembaruan sertifikat |

Bila aplikasi bermasalah tetapi kodenya tidak berubah, nyalakan ulang aplikasinya dengan `docker compose restart app`.

## Backup

- Layanan `cadangan` membuat backup setiap hari: satu backup database dengan `pg_dump`, dan satu arsip folder unggahan (ikon Kategori dan foto Produk) bertanggal sama. Backup dibuat pada pemeriksaan pertama setelah pukul 00.00 WIB, paling lambat sekitar pukul 01.00 WIB. Bila layanan baru menyala dan backup hari itu belum ada, backup langsung dibuat.
- Isi volume `akun-digital_cadangan` (PRD §12, Keputusan #121):

  | Berkas | Isi |
  |---|---|
  | `akun-digital-<tahun>-<bulan>-<tanggal>-<jam><menit><detik>.dump` | Backup database, misalnya `akun-digital-2026-11-16-000512.dump` |
  | `akun-digital-unggahan-<tahun>-<bulan>-<tanggal>-<jam><menit><detik>.tar.gz` | Arsip folder unggahan, misalnya `akun-digital-unggahan-2026-11-16-000512.tar.gz` |

- Backup database dan arsip unggahan masing-masing menyimpan tujuh cadangan terakhir. Yang lebih lama dihapus setiap kali backup baru jenis itu selesai dibuat. Folder unggahan yang kosong tetap menghasilkan arsip kosong.
- Bila arsip unggahan gagal dibuat, backup database hari itu tetap tersimpan, dan arsip lama tidak dihapus. Galatnya tercatat di log layanan `cadangan`, dan arsip dicoba lagi pada pemeriksaan berikutnya, sekitar satu jam kemudian.
- Isi Item stok di dalam backup tetap terenkripsi. Backup hanya bisa dipakai bersama `ITEM_STOK_KEY` yang sama.

Perintah di server:

| Perintah | Kegunaan |
|---|---|
| `docker compose exec cadangan ls -l /cadangan` | Melihat daftar backup database dan arsip unggahan |
| `docker compose logs --tail 50 cadangan` | Melihat kapan backup dibuat atau gagal |

Backup di volume ikut hilang bila servernya rusak. Karena itu, sesekali, misalnya seminggu sekali, salin backup database dan arsip unggahan terbaru dari tanggal yang sama ke komputer Anda. Keduanya dibutuhkan untuk memulihkan toko seutuhnya.

1. Di server, salin kedua berkas dari volume ke folder `/opt/akun-digital`:

   ```bash
   docker compose cp cadangan:/cadangan/<nama backup> /opt/akun-digital/<nama backup>
   docker compose cp cadangan:/cadangan/<nama arsip unggahan> /opt/akun-digital/<nama arsip unggahan>
   ```

2. Di komputer Anda, ambil kedua berkas, lalu hapus salinannya di server:

   ```bash
   scp -i <berkas kunci deploy> deploy@akun.miwedigital.store:/opt/akun-digital/<nama backup> .
   scp -i <berkas kunci deploy> deploy@akun.miwedigital.store:/opt/akun-digital/<nama arsip unggahan> .
   ssh -i <berkas kunci deploy> deploy@akun.miwedigital.store rm /opt/akun-digital/<nama backup> /opt/akun-digital/<nama arsip unggahan>
   ```

## Restore

Restore mengganti seluruh isi database dengan isi satu backup database, dan seluruh isi folder unggahan dengan arsip unggahan bertanggal sama. Pesanan, perubahan, dan unggahan yang dibuat setelah backup itu hilang.

Bila arsip unggahan bertanggal sama tidak ada, misalnya untuk backup yang dibuat sebelum folder unggahan ikut dicadangkan, restore tetap memulihkan database, tetapi folder unggahan tidak disentuh. Skrip menyebut hal itu sebelum meminta konfirmasi dan lagi di akhir restore. Setelah itu, periksa ikon Kategori dan foto Produk di toko, lalu unggah ulang yang hilang lewat dasbor admin.

### Restore di server yang sama

1. Jalankan dua baris di [Menjalankan perintah `docker compose` di server](#menjalankan-perintah-docker-compose-di-server), lalu lihat daftar backup dengan `docker compose exec cadangan ls -l /cadangan`.
2. Jalankan restore dengan nama backup database yang dipilih. Arsip unggahan bertanggal sama dicari sendiri oleh skrip:

   ```bash
   bash /opt/akun-digital/repo/deploy/pulihkan.sh <nama backup>
   ```

3. Periksa pesan yang tampil: skrip menyebut arsip unggahan yang akan dipakai, atau bahwa folder unggahan tidak disentuh karena arsipnya tidak ada. Ketik `PULIHKAN` saat diminta. Skrip ini menjalankan enam langkah:
   1. menghentikan aplikasi dan layanan cadangan;
   2. menghapus database, lalu membuatnya ulang kosong;
   3. memuat isi backup database;
   4. menjalankan migrasi dari versi yang sedang terpasang;
   5. mengganti isi folder unggahan dengan isi arsip unggahan, atau melewati langkah ini bila arsipnya tidak ada;
   6. menyalakan aplikasi dan layanan cadangan lagi.

   Restore berhasil bila baris terakhirnya diawali `✓ Database dipulihkan dari <nama backup>`. Bila salah satu langkah gagal, skrip menyebut langkah yang gagal, keadaan toko saat itu, dan perintah berikutnya, misalnya mengulang restore atau menyalakan lagi aplikasi. Arsip unggahan yang rusak ditolak sebelum database dan folder unggahan diubah.
4. Buka toko dan dasbor admin, lalu periksa datanya, termasuk ikon Kategori dan foto Produk.

### Restore ke database kosong, misalnya di server baru

1. Jalankan [Deploy pertama](#deploy-pertama) langkah 1–5. Pakai `ITEM_STOK_KEY` yang sama dengan server lama. Setelah itu database berisi tabel kosong.
2. Dari komputer Anda, kirim backup database dan arsip unggahan bertanggal sama ke server. Ganti `<IP server>` dengan alamat IP server baru, karena domain toko mungkin masih menunjuk ke server lama:

   ```bash
   scp -i <berkas kunci deploy> <nama backup> <nama arsip unggahan> deploy@<IP server>:/opt/akun-digital/
   ```

3. Di server, masukkan kedua berkas itu ke volume backup:

   ```bash
   cd /opt/akun-digital/repo
   export COMPOSE_FILE=compose.prod.yml COMPOSE_ENV_FILES=/opt/akun-digital/produksi.env
   docker compose cp /opt/akun-digital/<nama backup> cadangan:/cadangan/<nama backup>
   docker compose cp /opt/akun-digital/<nama arsip unggahan> cadangan:/cadangan/<nama arsip unggahan>
   ```

4. Ikuti [Restore di server yang sama](#restore-di-server-yang-sama) langkah 2–4. Akun Admin ikut terpulihkan dari backup, jadi langkah 6 deploy pertama tidak perlu dijalankan.
