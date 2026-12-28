import { z } from "zod";

import { countryCodeSchema, isoDateSchema } from "./codes.ts";

export const partyTypeSchema = z.enum(["adult", "child", "infant"]);

export const travelDocumentSchema = z.object({
  expiryDate: isoDateSchema.optional(),
  issuingCountry: countryCodeSchema,
  number: z.string().min(1),
  type: z.enum(["passport", "national_id"]),
});

export const partyGenderSchema = z.enum(["m", "f", "x"]);

export const partyPhoneSchema = z.string().regex(/^\+?[0-9]{6,15}$/);

export const partySchema = z.object({
  age: z.number().int().min(0).max(120),
  birthDate: isoDateSchema.optional(),
  document: travelDocumentSchema.optional(),
  email: z.email().optional(),
  familyName: z.string().min(1).optional(),
  gender: partyGenderSchema.optional(),
  givenName: z.string().min(1).optional(),
  phone: partyPhoneSchema.optional(),
  residenceCountry: countryCodeSchema,
  type: partyTypeSchema,
  unitId: z.string().min(1).optional(),
});

export type Party = z.infer<typeof partySchema>;

const PRICING_KEYS = ["age", "residenceCountry", "type", "unitId"] as const;

export function pricingPartyOf(party: Party): Party {
  const kept: Partial<Party> = {};
  for (const key of PRICING_KEYS) {
    if (party[key] !== undefined) {
      Object.assign(kept, { [key]: party[key] });
    }
  }
  return kept as Party;
}
