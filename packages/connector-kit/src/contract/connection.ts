import { z } from "zod";

export const connectionEnvironmentSchema = z.enum(["test", "live"]);

export type ConnectionEnvironment = z.infer<typeof connectionEnvironmentSchema>;
