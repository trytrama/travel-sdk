/**
 * The travel tools in the shape of the AI SDK (`ai` on the registry), ready for
 * `generateText`, `streamText` and `ToolLoopAgent`. The rules are the ones of
 * `createTravelTools`: this file only changes the shape.
 */
import { jsonSchema, tool, type ToolSet } from "ai";

import { createTravelTools, type TravelToolsOptions } from "./agent.ts";

export function travelTools(options: TravelToolsOptions): ToolSet {
  return Object.fromEntries(
    createTravelTools(options).map(
      ({ description, execute, inputSchema, name }) => [
        name,
        tool({
          description,
          execute: (input: unknown) => execute(input),
          inputSchema: jsonSchema(inputSchema),
        }),
      ]
    )
  );
}
