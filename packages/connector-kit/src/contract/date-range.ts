import { z } from "zod";

import { isoDateSchema } from "./codes.ts";

export const dateRangeSchema = z
  .object({ end: isoDateSchema, start: isoDateSchema })
  .refine((range) => range.end > range.start, {
    message: "end must be after start",
    path: ["end"],
  });

const DAY_MS = 86_400_000;

export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS);
}
