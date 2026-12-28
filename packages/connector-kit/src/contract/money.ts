import { z } from "zod";

import { currencyCodeSchema } from "./codes.ts";

export const moneySchema = z.object({
  amount: z.number().int(),
  currency: currencyCodeSchema,
});

export type Money = z.infer<typeof moneySchema>;
