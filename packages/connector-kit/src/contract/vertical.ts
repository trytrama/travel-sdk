import { z } from "zod";

export const verticalSchema = z.enum([
  "stay",
  "insurance",
  "activity",
  "package",
  "flight",
  "car",
]);

export type Vertical = z.infer<typeof verticalSchema>;
