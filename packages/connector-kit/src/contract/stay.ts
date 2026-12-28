import { z } from "zod";

import { isoDateSchema } from "./codes.ts";
import { daysBetween } from "./date-range.ts";
import {
  destinationOptionSchema,
  destinationStatusSchema,
} from "./destination.ts";
import { placeSchema } from "./place.ts";

export const STAY_PHOTO_LIMIT = 10;

export const STAY_DESTINATION_OPTION_LIMIT = 5;

export const MAX_CHILD_AGE = 17;

export const occupancySchema = z.object({
  adults: z.number().int().min(1),
  childrenAges: z.array(z.number().int().min(0).max(MAX_CHILD_AGE)),
});

export const stayHotelSchema = z.object({
  address: z.string().min(1).optional(),
  category: z.number().int().min(1).max(5).nullable(),
  city: z.string().min(1).optional(),
  giataId: z.string().regex(/^\d+$/).optional(),
  name: z.string().min(1),
  photos: z
    .array(z.url({ protocol: /^https$/ }))
    .max(STAY_PHOTO_LIMIT)
    .optional(),
});

export const stayRoomSchema = z.object({
  board: z.string().min(1).nullable(),
  occupancy: occupancySchema,
  roomType: z.string().min(1).nullable(),
});

export const stayOfferDetailsSchema = z
  .object({
    checkIn: isoDateSchema,
    checkOut: isoDateSchema,
    hotel: stayHotelSchema,
    nights: z.number().int().min(1),
    place: placeSchema,
    rooms: z.array(stayRoomSchema).min(1),
  })
  .superRefine((stay, ctx) => {
    const nights = daysBetween(stay.checkIn, stay.checkOut);
    if (nights < 1) {
      ctx.addIssue({
        code: "custom",
        message: "checkOut must be after checkIn",
        path: ["checkOut"],
      });
      return;
    }
    if (stay.nights !== nights) {
      ctx.addIssue({
        code: "custom",
        message: `nights must be the days between checkIn and checkOut (${nights})`,
        path: ["nights"],
      });
    }
  });

export type Stay = z.infer<typeof stayOfferDetailsSchema>;

export const staySearchFiltersSchema = z.object({
  rooms: z.array(occupancySchema).min(1).optional(),
});

export const stayDestinationNoticeSchema = z
  .object({
    destinationOptions: z
      .array(destinationOptionSchema)
      .max(STAY_DESTINATION_OPTION_LIMIT),
    destinationOptionsTotal: z.number().int().min(0).optional(),
    destinationStatus: destinationStatusSchema,
  })
  .refine(
    (notice) =>
      notice.destinationOptionsTotal === undefined ||
      notice.destinationOptionsTotal >= notice.destinationOptions.length,
    {
      message: "destinationOptionsTotal cannot be below the options sent",
      path: ["destinationOptionsTotal"],
    }
  );

export type StayDestinationNotice = z.infer<typeof stayDestinationNoticeSchema>;
