import { z } from "zod";

import { isoDateTimeSchema } from "./codes.ts";
import { moneySchema } from "./money.ts";

export const policyTypeSchema = z.enum(["cancellation", "change", "no_show"]);

export const policySchema = z
  .object({
    deadline: isoDateTimeSchema.optional(),
    penalty: moneySchema.optional(),
    refundable: z.boolean(),
    type: policyTypeSchema,
  })
  .refine((policy) => (policy.penalty?.amount ?? 0) >= 0, {
    message: "a penalty cannot be negative",
    path: ["penalty", "amount"],
  });

export type Policy = z.infer<typeof policySchema>;
