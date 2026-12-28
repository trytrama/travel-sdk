import { z } from "zod";

export const bookingPartyFieldSchema = z.enum([
  "givenName",
  "familyName",
  "birthDate",
  "document.type",
  "document.number",
  "document.issuingCountry",
  "phone",
  "email",
]);

export type BookingPartyField = z.infer<typeof bookingPartyFieldSchema>;
