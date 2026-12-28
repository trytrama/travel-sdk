import { z } from "zod";

import { isoDateTimeSchema } from "./codes.ts";

export const bookingDocumentTypeSchema = z.enum([
  "voucher",
  "policy",
  "e_ticket",
]);

export const bookingDocumentSchema = z.object({
  issuedAt: isoDateTimeSchema,
  partyIndex: z.number().int().min(0).optional(),
  type: bookingDocumentTypeSchema,
  url: z.url({ protocol: /^https$/ }),
});

export type BookingDocument = z.infer<typeof bookingDocumentSchema>;

export const BOOKING_HOLD_MAX_EXPIRATION_MINUTES = 1440;
