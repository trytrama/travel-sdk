import { z } from "zod";

export const TYPE_ID_PREFIXES = {
  booking: "bkg",
  connection: "con",
  event: "evt",
  fxRate: "fxr",
  offer: "off",
  product: "prd",
  quote: "quo",

  quoteItem: "qli",

  quoteOption: "qop",
  request: "req",
  search: "srch",
  webhookEndpoint: "we",
} as const;

export type TypeIdPrefix =
  (typeof TYPE_ID_PREFIXES)[keyof typeof TYPE_ID_PREFIXES];

export const TYPE_ID_SUFFIX = "[0-7][0-9a-hjkmnp-tv-z]{25}";

function typeIdSchema<const Brand extends string>(
  prefix: TypeIdPrefix,
  id: Brand,
  description: string
) {
  return z.string().regex(new RegExp(`^${prefix}_${TYPE_ID_SUFFIX}$`));
}

export const offerIdSchema = typeIdSchema(
  TYPE_ID_PREFIXES.offer,
  "OfferId",
  "A bookable offer."
);

export const bookingIdSchema = typeIdSchema(
  TYPE_ID_PREFIXES.booking,
  "BookingId",
  "A booking; it travels to the supplier as our reference."
);

export const productIdSchema = typeIdSchema(
  TYPE_ID_PREFIXES.product,
  "ProductId",
  "A master product."
);

export const connectionIdSchema = typeIdSchema(
  TYPE_ID_PREFIXES.connection,
  "ConnectionId",
  "A connection to a supplier."
);

export type OfferId = z.infer<typeof offerIdSchema>;

export type BookingId = z.infer<typeof bookingIdSchema>;

export type ConnectionId = z.infer<typeof connectionIdSchema>;
