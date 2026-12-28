import { z } from "zod";

import { countryCodeSchema, isoDateTimeSchema } from "./codes.ts";
import { connectorIdSchema } from "./connector.ts";
import { productIdSchema } from "./ids.ts";
import { orNull } from "./or-null.ts";
import { placeSchema } from "./place.ts";
import { verticalSchema } from "./vertical.ts";

export const productMappingSourceSchema = z.enum([
  "giata",
  "matching",
  "operator",
  "origin",
]);

export const productMappingSchema = z
  .object({
    confidence: z.number().min(0).max(1).nullable(),
    connector: connectorIdSchema,
    source: productMappingSourceSchema,
    supplierProductId: z.string().min(1),
  })
  .refine(
    (mapping) =>
      (mapping.source === "matching") === (mapping.confidence !== null),
    {
      message: "confidence is set exactly for a matching",
      path: ["confidence"],
    }
  );

export const productSchema = z
  .object({
    countries: z.array(countryCodeSchema),
    createdAt: isoDateTimeSchema,
    giataId: z.string().regex(/^\d+$/).optional(),
    id: productIdSchema,
    mappings: z.array(productMappingSchema).min(1),
    name: z.string().min(1),
    object: z.literal("product"),
    place: orNull(placeSchema),
    updatedAt: isoDateTimeSchema,
    vertical: verticalSchema,
  })
  .refine(
    (product) =>
      new Set(
        product.mappings.map(
          (mapping) => `${mapping.connector}\u0000${mapping.supplierProductId}`
        )
      ).size === product.mappings.length,
    {
      message: "a supplier product maps once",
      path: ["mappings"],
    }
  );
