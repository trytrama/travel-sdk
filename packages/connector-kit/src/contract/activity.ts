import { z } from "zod";

import { isoDateSchema, isoDateTimeSchema } from "./codes.ts";
import { daysBetween } from "./date-range.ts";
import { placeSchema } from "./place.ts";
import { supplierPriceSchema } from "./price.ts";

export const ACTIVITY_MAX_SEARCH_DAYS = 31;

export const ACTIVITY_SUPPLIER_IDS_LIMIT = 20;

export const activityUnitTypeSchema = z.enum([
  "adult",
  "youth",
  "child",
  "infant",
  "family",
  "senior",
  "student",
  "military",
  "other",
]);

const unitAgeSchema = z.number().int().min(0).max(120);

export const activityUnitSchema = z
  .object({
    groupSize: z.number().int().min(1).optional(),
    id: z.string().min(1).optional(),
    maxAge: unitAgeSchema.optional(),
    minAge: unitAgeSchema.optional(),
    name: z.string().min(1),
    price: supplierPriceSchema.optional(),
    quantity: z.number().int().min(1),
    type: activityUnitTypeSchema.optional(),
  })
  .refine(
    (unit) =>
      unit.minAge === undefined ||
      unit.maxAge === undefined ||
      unit.minAge <= unit.maxAge,
    { message: "minAge cannot be above maxAge", path: ["minAge"] }
  );

export type ActivityUnit = z.infer<typeof activityUnitSchema>;

export const ACTIVITY_PHOTO_LIMIT = 10;

export const activityRatingSchema = z.object({
  average: z.number().min(0).max(5),
  reviewCount: z.number().int().min(1),
  source: z.string().min(1),
});

export type ActivityRating = z.infer<typeof activityRatingSchema>;

export const activityOfferDetailsSchema = z
  .object({
    date: isoDateSchema,
    description: z.string().min(1).optional(),
    durationMinutes: z.number().int().min(1).optional(),
    endsAt: isoDateTimeSchema.optional(),
    optionTitle: z.string().min(1).optional(),
    partyUnits: z.array(z.string().min(1)).min(1).optional(),
    photos: z
      .array(z.url({ protocol: /^https$/ }))
      .max(ACTIVITY_PHOTO_LIMIT)
      .optional(),
    place: placeSchema,
    rating: activityRatingSchema.optional(),
    startsAt: isoDateTimeSchema.optional(),
    title: z.string().min(1),
    units: z.array(activityUnitSchema).min(1),
  })
  .superRefine((activity, ctx) => {
    const unitIds = new Set<string>();
    for (const [index, unit] of activity.units.entries()) {
      if (unit.id === undefined) {
        continue;
      }
      if (unitIds.has(unit.id)) {
        ctx.addIssue({
          code: "custom",
          message: "unit ids must be unique within the offer",
          path: ["units", index, "id"],
        });
      }
      unitIds.add(unit.id);
    }
    for (const [index, unitId] of (activity.partyUnits ?? []).entries()) {
      if (!unitIds.has(unitId)) {
        ctx.addIssue({
          code: "custom",
          message: "partyUnits must name a unit of the offer",
          path: ["partyUnits", index],
        });
      }
    }
    if (activity.endsAt !== undefined && activity.startsAt === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "endsAt needs startsAt",
        path: ["endsAt"],
      });
    }
    if (activity.startsAt === undefined) {
      return;
    }

    if (activity.startsAt.slice(0, 10) !== activity.date) {
      ctx.addIssue({
        code: "custom",
        message: "startsAt must fall on date, in the place's local time",
        path: ["startsAt"],
      });
    }
    if (
      activity.endsAt !== undefined &&
      Date.parse(activity.endsAt) < Date.parse(activity.startsAt)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "endsAt cannot be before startsAt",
        path: ["endsAt"],
      });
    }
  });

export type Activity = z.infer<typeof activityOfferDetailsSchema>;

export const activitySearchFiltersSchema = z.object({
  supplierActivityIds: z
    .record(
      z.string().min(1),
      z.array(z.string().min(1)).min(1).max(ACTIVITY_SUPPLIER_IDS_LIMIT)
    )
    .optional(),
});

export function activitySearchDays(dates: { start: string; end: string }) {
  return daysBetween(dates.start, dates.end);
}
