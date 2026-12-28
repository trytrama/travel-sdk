import { z } from "zod";

export const destinationStatusSchema = z.enum(["ambiguous", "too_broad"]);

export const destinationOptionSchema = z.object({
  hotelCount: z.number().int().min(0).nullable(),
  id: z.string().min(1),
  kind: z.string().min(1).nullable(),
  label: z.string().min(1),
  name: z.string().min(1),
});
