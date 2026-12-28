import { z } from "zod";

export const connectorIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);

export type ConnectorId = z.infer<typeof connectorIdSchema>;
