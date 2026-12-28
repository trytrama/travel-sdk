import { z } from "zod";

export const offerRedirectPriceBasisSchema = z.enum([
  "from_per_person",
  "total",
]);

const REDIRECT_URL_MAX_LENGTH = 2048;

export const offerRedirectSchema = z.object({
  priceBasis: offerRedirectPriceBasisSchema,
  seller: z.string().trim().min(1).max(100),
  url: z.url({ protocol: /^https$/ }).max(REDIRECT_URL_MAX_LENGTH),
});

export type OfferRedirect = z.infer<typeof offerRedirectSchema>;
