import { z } from "zod";

import { isoDateSchema, isoDateTimeSchema } from "./codes.ts";
import { partyTypeSchema } from "./party.ts";
import { placeSchema } from "./place.ts";
import { supplierPriceSchema } from "./price.ts";

export const FLIGHT_MAX_SLICES = 6;

export const FLIGHT_MAX_SEGMENTS_PER_SLICE = 5;

export const FLIGHT_MAX_CONNECTIONS = 2;

const DAY_MS = 86_400_000;

export const flightCabinClassSchema = z.enum([
  "economy",
  "premium_economy",
  "business",
  "first",
]);

export const flightPricingSchema = z.enum(["whole_trip", "per_slice"]);

export const airlineCodeSchema = z.string().regex(/^[A-Z0-9]{2}$/);

export const flightPlaceSchema = placeSchema.extend({
  iataCode: z.string().regex(/^[A-Z]{3}$/),
});

const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const flightDepartureTimeSchema = z
  .object({ from: localTimeSchema, to: localTimeSchema })
  .refine((window) => window.from < window.to, {
    message: "from must be before to",
    path: ["to"],
  });

export const flightSearchSliceSchema = z
  .object({
    departureDate: isoDateSchema,
    departureTime: flightDepartureTimeSchema.optional(),
    destination: flightPlaceSchema,
    origin: flightPlaceSchema,
  })
  .refine((slice) => slice.origin.iataCode !== slice.destination.iataCode, {
    message: "a slice cannot go to where it leaves from",
    path: ["destination", "iataCode"],
  });

export type FlightSearchSlice = z.infer<typeof flightSearchSliceSchema>;

export const flightAirlineFilterSchema = z
  .object({
    exclude: z.array(airlineCodeSchema).min(1).optional(),
    include: z.array(airlineCodeSchema).min(1).optional(),
  })
  .superRefine((airlines, ctx) => {
    const included = new Set(airlines.include);
    for (const [index, code] of (airlines.exclude ?? []).entries()) {
      if (included.has(code)) {
        ctx.addIssue({
          code: "custom",
          message: "an airline cannot be both included and excluded",
          path: ["exclude", index],
        });
      }
    }
  });

export const flightBaggageFilterSchema = z.object({
  carryOnRequired: z.boolean().optional(),
  checkedRequired: z.boolean().optional(),
});

export const flightSearchFiltersSchema = z
  .object({
    airlines: flightAirlineFilterSchema.optional(),
    avoidAirportChange: z.boolean().optional(),
    avoidOvernightLayover: z.boolean().optional(),
    baggage: flightBaggageFilterSchema.optional(),
    cabinClass: flightCabinClassSchema.optional(),
    changeableOnly: z.boolean().optional(),
    maxConnections: z
      .number()
      .int()
      .min(0)
      .max(FLIGHT_MAX_CONNECTIONS)
      .optional(),
    maxDurationMinutes: z.number().int().min(1).optional(),
    pricing: flightPricingSchema.optional(),
    refundableOnly: z.boolean().optional(),
    slices: z.array(flightSearchSliceSchema).min(1).max(FLIGHT_MAX_SLICES),
  })
  .superRefine((filters, ctx) => {
    for (const [index, slice] of filters.slices.entries()) {
      const previous = filters.slices[index - 1];
      if (previous && slice.departureDate < previous.departureDate) {
        ctx.addIssue({
          code: "custom",
          message: "slices must be in date order",
          path: ["slices", index, "departureDate"],
        });
      }
    }
  });

export function flightSearchDates(
  slices: readonly Pick<FlightSearchSlice, "departureDate">[]
): { end: string; start: string } | undefined {
  const [first] = slices;
  if (
    first === undefined ||
    slices.some((slice) => !Number.isFinite(Date.parse(slice.departureDate)))
  ) {
    return undefined;
  }
  const start = first.departureDate;

  let last = start;
  for (const slice of slices) {
    if (slice.departureDate > last) {
      last = slice.departureDate;
    }
  }
  if (last > start) {
    return { end: last, start };
  }
  const nextDay = new Date(Date.parse(start) + DAY_MS);
  return { end: nextDay.toISOString().slice(0, 10), start };
}

export const flightCarrierSchema = z.object({
  iataCode: airlineCodeSchema,
  name: z.string().min(1).optional(),
});

const flightNumberSchema = z.string().regex(/^\d{1,4}[A-Z]?$/);

export const flightSegmentSchema = z
  .object({
    arrivingAt: isoDateTimeSchema,
    bookingClass: z
      .string()
      .regex(/^[A-Z]$/)
      .optional(),
    cabinClass: flightCabinClassSchema,
    cabinClassMarketingName: z.string().min(1).optional(),
    departingAt: isoDateTimeSchema,
    destination: flightPlaceSchema,
    durationMinutes: z.number().int().min(1).optional(),
    fareBasisCode: z.string().min(1).optional(),
    marketingCarrier: flightCarrierSchema,
    marketingCarrierFlightNumber: flightNumberSchema,
    operatingCarrier: flightCarrierSchema.optional(),
    operatingCarrierFlightNumber: flightNumberSchema.optional(),
    origin: flightPlaceSchema,
  })
  .refine(
    (segment) =>
      Date.parse(segment.arrivingAt) > Date.parse(segment.departingAt),
    {
      message: "arrivingAt must be after departingAt",
      path: ["arrivingAt"],
    }
  );

export const flightBaggageTypeSchema = z.enum(["carry_on", "checked"]);

export const flightBaggageSchema = z.object({
  maximumWeightKg: z.number().positive().optional(),
  passengerType: partyTypeSchema,
  quantity: z.number().int().min(0),
  type: flightBaggageTypeSchema,
});

export const flightSliceSchema = z
  .object({
    baggages: z.array(flightBaggageSchema).optional(),
    destination: flightPlaceSchema,
    durationMinutes: z.number().int().min(1).optional(),
    fareBrandName: z.string().min(1).optional(),
    origin: flightPlaceSchema,
    segments: z
      .array(flightSegmentSchema)
      .min(1)
      .max(FLIGHT_MAX_SEGMENTS_PER_SLICE),
  })
  .superRefine((slice, ctx) => {
    const [first] = slice.segments;

    const [last] = slice.segments.slice(-1);
    if (
      first &&
      slice.origin.kind !== "city" &&
      slice.origin.iataCode !== first.origin.iataCode
    ) {
      ctx.addIssue({
        code: "custom",
        message: "a slice leaves from its first segment's origin",
        path: ["origin", "iataCode"],
      });
    }
    if (
      last &&
      slice.destination.kind !== "city" &&
      slice.destination.iataCode !== last.destination.iataCode
    ) {
      ctx.addIssue({
        code: "custom",
        message: "a slice arrives at its last segment's destination",
        path: ["destination", "iataCode"],
      });
    }
    for (const [index, segment] of slice.segments.entries()) {
      const previous = slice.segments[index - 1];
      if (
        previous &&
        Date.parse(segment.departingAt) < Date.parse(previous.arrivingAt)
      ) {
        ctx.addIssue({
          code: "custom",
          message: "a segment cannot depart before the previous one arrives",
          path: ["segments", index, "departingAt"],
        });
      }
    }
  });

export const flightUnitSchema = z.object({
  passengerType: partyTypeSchema,
  price: supplierPriceSchema.optional(),
  quantity: z.number().int().min(1),
});

export const flightConditionsSchema = z.object({
  changeAllowed: z.boolean().optional(),
  refundAllowed: z.boolean().optional(),
});

export const flightOfferDetailsSchema = z
  .object({
    conditions: flightConditionsSchema.optional(),
    pricedSliceIndex: z
      .number()
      .int()
      .min(0)
      .max(FLIGHT_MAX_SLICES - 1)
      .optional(),
    pricing: flightPricingSchema,
    slices: z.array(flightSliceSchema).min(1).max(FLIGHT_MAX_SLICES),
    ticketingDeadline: isoDateTimeSchema.optional(),
    units: z.array(flightUnitSchema).min(1),
  })
  .refine(
    (flight) =>
      flight.pricedSliceIndex === undefined || flight.pricing === "per_slice",
    {
      message: "only a per_slice offer prices one slice",
      path: ["pricedSliceIndex"],
    }
  );

export type Flight = z.infer<typeof flightOfferDetailsSchema>;
