DROP INDEX "item_stok_pesanan_id_unik";--> statement-breakpoint
ALTER TABLE "pesanan" ALTER COLUMN "harga_jual" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "pesanan" ALTER COLUMN "potongan_voucher" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "pesanan" ALTER COLUMN "total_bayar" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "pesanan" ADD COLUMN "jumlah" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "item_stok_pesanan_id_idx" ON "item_stok" USING btree ("pesanan_id");--> statement-breakpoint
ALTER TABLE "pesanan" ADD CONSTRAINT "pesanan_jumlah_positif" CHECK ("pesanan"."jumlah" >= 1);