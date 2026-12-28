import { z } from "zod";

import { isoDateSchema } from "./codes.ts";
import { daysBetween } from "./date-range.ts";
import { placeSchema } from "./place.ts";
import { supplierPriceSchema } from "./price.ts";

export const PACKAGE_MAX_SEARCH_DAYS = 186;

export const PACKAGE_SUPPLIER_IDS_LIMIT = 20;

export const packageUnitSchema = z.object({
  groupSize: z.number().int().min(1).optional(),
  name: z.string().min(1),
  price: supplierPriceSchema.optional(),
  quantity: z.number().int().min(1),
});

export const packageLodgingSchema = z.object({
  board: z.string().min(1).optional(),
  hotel: z.string().min(1),
  placeName: z.string().min(1).optional(),
  room: z.string().min(1).optional(),
});

export const packageItineraryStopSchema = z.object({
  nights: z.number().int().min(0),
  place: placeSchema,
});

export const packageOfferDetailsSchema = z
  .object({
    days: z.number().int().min(1),
    departureDate: isoDateSchema,
    description: z.string().min(1).optional(),
    itinerary: z.array(packageItineraryStopSchema).optional(),
    lodging: z.array(packageLodgingSchema).optional(),
    nights: z.number().int().min(1),
    place: placeSchema,
    seatsAvailable: z.number().int().min(0),
    title: z.string().min(1),
    units: z.array(packageUnitSchema).min(1),
  })
  .refine((details) => details.nights <= details.days, {
    message: "a package cannot have more nights than days",
    path: ["nights"],
  });

export type Package = z.infer<typeof packageOfferDetailsSchema>;

export const packageSearchFiltersSchema = z.object({
  supplierPackageIds: z
    .record(
      z.string().min(1),
      z.array(z.string().min(1)).min(1).max(PACKAGE_SUPPLIER_IDS_LIMIT)
    )
    .optional(),
});

export function packageSearchDays(dates: { start: string; end: string }) {
  return daysBetween(dates.start, dates.end);
}
