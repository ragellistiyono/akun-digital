import { z } from "zod";

import { jumlahPesananSah } from "@/domain/jumlah-pesanan";

export const JumlahForm = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine(jumlahPesananSah);
