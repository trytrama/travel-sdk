import { z } from "zod";

import { countryCodeSchema } from "./codes.ts";

export const geoPointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export type GeoPoint = z.infer<typeof geoPointSchema>;

export const placeKindSchema = z.enum([
  "country",
  "region",
  "city",
  "zone",
  "airport",
  "point_of_interest",
]);

export const placeSchema = z.object({
  country: countryCodeSchema,
  geo: geoPointSchema.optional(),
  iataCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  id: z.string().min(1).optional(),
  kind: placeKindSchema.optional(),
  name: z.string().min(1),
  supplierPlaceIds: z.record(z.string().min(1), z.string().min(1)).optional(),
});

export type Place = z.infer<typeof placeSchema>;
