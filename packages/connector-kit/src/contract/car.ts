import { z } from "zod";

import { isoDateSchema } from "./codes.ts";
import { daysBetween } from "./date-range.ts";
import { moneySchema } from "./money.ts";
import { placeSchema } from "./place.ts";

export const CAR_MAX_SEARCH_DAYS = 45;

export const carTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export const carSearchFiltersSchema = z.strictObject({
  dropoffPlace: placeSchema.optional(),
  dropoffTime: carTimeSchema.optional(),
  pickupTime: carTimeSchema.optional(),
});

export const carStopSchema = z.object({
  address: z.string().min(1).optional(),
  date: isoDateSchema,
  officeName: z.string().min(1).optional(),
  phone: z.string().min(1).optional(),
  place: placeSchema,
  time: carTimeSchema,
});

export const carVehicleSchema = z.object({
  category: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  imageUrl: z.url().optional(),
  name: z.string().min(1),
});

export const carExtraSchema = z.object({
  name: z.string().min(1),
  price: moneySchema,
  pricePerDay: moneySchema,
});

export const carOfferDetailsSchema = z
  .object({
    deposit: moneySchema.optional(),
    driverAge: z
      .object({
        max: z.number().int().min(0).max(120).optional(),
        min: z.number().int().min(0).max(120).optional(),
      })
      .optional(),
    dropoff: carStopSchema,
    dueAtPickup: moneySchema.optional(),
    excess: moneySchema.optional(),
    extras: z.array(carExtraSchema).optional(),
    insurances: z.array(z.string().min(1)).optional(),
    mileage: z.string().min(1).optional(),
    pickup: carStopSchema,
    rentalCompany: z.string().min(1).optional(),
    rentalDays: z.number().int().min(1),
    vehicle: carVehicleSchema,
  })
  .superRefine((car, ctx) => {
    const picked = `${car.pickup.date}T${car.pickup.time}`;
    const returned = `${car.dropoff.date}T${car.dropoff.time}`;
    if (returned <= picked) {
      ctx.addIssue({
        code: "custom",
        message: "the drop-off must be after the pick-up",
        path: ["dropoff"],
      });
    }
    const { max, min } = car.driverAge ?? {};
    if (max !== undefined && min !== undefined && max < min) {
      ctx.addIssue({
        code: "custom",
        message: "the maximum age cannot be below the minimum",
        path: ["driverAge", "max"],
      });
    }
  });

export type Car = z.infer<typeof carOfferDetailsSchema>;

export function carSearchDays(dates: { start: string; end: string }) {
  return daysBetween(dates.start, dates.end);
}
