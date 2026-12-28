import { z } from "zod";

import { isoDateSchema } from "./codes.ts";
import { daysBetween } from "./date-range.ts";
import { moneySchema } from "./money.ts";

export const INSURANCE_REGIONS = [
  "africa_oceania",
  "argentina",
  "asia",
  "central_america_caribbean",
  "europe",
  "north_america",
  "south_america",
] as const;

export const insuranceRegionSchema = z.enum(INSURANCE_REGIONS);

export const insurancePlanSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
});

export const insuranceCoverageSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/),
  label: z.string().min(1).optional(),
  limit: moneySchema.optional(),
});

export const insuredTravellerSchema = z.object({
  age: z.number().int().min(0).max(120),
});

export const voucherSupportSchema = z.enum(["per_traveller", "per_booking"]);

export const insuranceOfferDetailsSchema = z
  .object({
    coverageEnd: isoDateSchema,
    coverageStart: isoDateSchema,
    coverages: z.array(insuranceCoverageSchema),
    days: z.number().int().min(1),
    plan: insurancePlanSchema,
    region: insuranceRegionSchema,
    travellers: z.array(insuredTravellerSchema).min(1),
    voucherSupport: voucherSupportSchema,
  })
  .superRefine((insurance, ctx) => {
    const days =
      daysBetween(insurance.coverageStart, insurance.coverageEnd) + 1;
    if (days < 1) {
      ctx.addIssue({
        code: "custom",
        message: "coverageEnd cannot be before coverageStart",
        path: ["coverageEnd"],
      });
      return;
    }
    if (insurance.days !== days) {
      ctx.addIssue({
        code: "custom",
        message: `days must count both ends of the coverage (${days})`,
        path: ["days"],
      });
    }
  });

export type Insurance = z.infer<typeof insuranceOfferDetailsSchema>;

export const insuranceSearchFiltersSchema = z.object({
  region: insuranceRegionSchema.optional(),
});
