import { z } from "zod";

import {
  ACTIVITY_MAX_SEARCH_DAYS,
  activitySearchDays,
  activitySearchFiltersSchema,
} from "./activity.ts";
import {
  CAR_MAX_SEARCH_DAYS,
  carSearchDays,
  carSearchFiltersSchema,
} from "./car.ts";
import { dateRangeSchema } from "./date-range.ts";
import { flightSearchDates, flightSearchFiltersSchema } from "./flight.ts";
import { connectionIdSchema } from "./ids.ts";
import { insuranceSearchFiltersSchema } from "./insurance.ts";
import {
  PACKAGE_MAX_SEARCH_DAYS,
  packageSearchDays,
  packageSearchFiltersSchema,
} from "./package.ts";
import { partySchema } from "./party.ts";
import { placeSchema } from "./place.ts";
import { staySearchFiltersSchema } from "./stay.ts";

const searchRequestShape = {
  connections: z.array(connectionIdSchema).min(1).optional(),
  dates: dateRangeSchema,
  parties: z.array(partySchema).min(1),
  place: placeSchema,
};

export const staySearchRequestSchema = z
  .strictObject({
    ...searchRequestShape,
    stay: staySearchFiltersSchema.optional(),
    vertical: z.literal("stay"),
  })
  .superRefine((request, ctx) => {
    const rooms = request.stay?.rooms;
    if (!rooms) {
      return;
    }
    let guests = 0;
    for (const room of rooms) {
      guests += room.adults + room.childrenAges.length;
    }
    if (guests !== request.parties.length) {
      ctx.addIssue({
        code: "custom",
        message: `the rooms must hold every party (${request.parties.length})`,
        path: ["stay", "rooms"],
      });
    }
  });

export const insuranceSearchRequestSchema = z.strictObject({
  ...searchRequestShape,
  insurance: insuranceSearchFiltersSchema.optional(),
  vertical: z.literal("insurance"),
});

export const activitySearchRequestSchema = z
  .strictObject({
    ...searchRequestShape,
    activity: activitySearchFiltersSchema.optional(),
    vertical: z.literal("activity"),
  })
  .superRefine((request, ctx) => {
    if (activitySearchDays(request.dates) > ACTIVITY_MAX_SEARCH_DAYS) {
      ctx.addIssue({
        code: "custom",
        message: `an activity search spans at most ${ACTIVITY_MAX_SEARCH_DAYS} days`,
        path: ["dates", "end"],
      });
    }
  });

export const packageSearchRequestSchema = z
  .strictObject({
    ...searchRequestShape,
    package: packageSearchFiltersSchema.optional(),
    vertical: z.literal("package"),
  })
  .superRefine((request, ctx) => {
    if (packageSearchDays(request.dates) > PACKAGE_MAX_SEARCH_DAYS) {
      ctx.addIssue({
        code: "custom",
        message: `a package search spans at most ${PACKAGE_MAX_SEARCH_DAYS} days`,
        path: ["dates", "end"],
      });
    }
  });

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  }
  return value;
}

export const flightSearchRequestSchema = z
  .strictObject({
    ...searchRequestShape,
    flight: flightSearchFiltersSchema,
    vertical: z.literal("flight"),
  })
  .superRefine((request, ctx) => {
    const [first] = request.flight.slices;
    if (
      first &&
      JSON.stringify(canonical(request.place)) !==
        JSON.stringify(canonical(first.destination))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "place must be the first slice's destination",
        path: ["place"],
      });
    }
    const dates = flightSearchDates(request.flight.slices);
    if (dates === undefined) {
      return;
    }
    if (request.dates.start !== dates.start) {
      ctx.addIssue({
        code: "custom",
        message: `dates.start must be ${dates.start}, derived from the slices`,
        path: ["dates", "start"],
      });
    }
    if (request.dates.end !== dates.end) {
      ctx.addIssue({
        code: "custom",
        message: `dates.end must be ${dates.end}, derived from the slices`,
        path: ["dates", "end"],
      });
    }
  });

export const carSearchRequestSchema = z
  .strictObject({
    ...searchRequestShape,
    car: carSearchFiltersSchema.optional(),
    vertical: z.literal("car"),
  })
  .superRefine((request, ctx) => {
    if (carSearchDays(request.dates) > CAR_MAX_SEARCH_DAYS) {
      ctx.addIssue({
        code: "custom",
        message: `a car search spans at most ${CAR_MAX_SEARCH_DAYS} days`,
        path: ["dates", "end"],
      });
    }
  });

export const searchRequestSchema = z.discriminatedUnion("vertical", [
  staySearchRequestSchema,
  insuranceSearchRequestSchema,
  activitySearchRequestSchema,
  packageSearchRequestSchema,
  flightSearchRequestSchema,
  carSearchRequestSchema,
]);

export type SearchRequest = z.infer<typeof searchRequestSchema>;
