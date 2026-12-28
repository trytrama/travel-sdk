import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, test } from "vitest";

import { travelTools } from "./ai.ts";
import { createMockProvider } from "./test.ts";
import { createTravel } from "./travel.ts";

const USAGE = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};

test("generateText runs a search and gives the model the offers", async () => {
  const model = new MockLanguageModelV3({
    doGenerate: [
      {
        content: [
          {
            input: JSON.stringify({
              destination: { country: "PT", name: "Lisbon" },
              endDate: "2027-03-07",
              startDate: "2027-03-03",
              travellerAges: [34],
              vertical: "stay",
            }),
            toolCallId: "call-1",
            toolName: "search_travel",
            type: "tool-call",
          },
        ],
        finishReason: { raw: undefined, unified: "tool-calls" },
        usage: USAGE,
        warnings: [],
      },
      {
        content: [{ text: "Here is one.", type: "text" }],
        finishReason: { raw: undefined, unified: "stop" },
        usage: USAGE,
        warnings: [],
      },
    ],
  });

  const { steps, text } = await generateText({
    model,
    prompt: "Four nights in Lisbon",
    stopWhen: stepCountIs(3),
    tools: travelTools({
      residenceCountry: "AR",
      travel: createTravel({ providers: [createMockProvider()] }),
    }),
  });

  expect(steps[0]?.toolResults[0]?.output).toMatchObject({
    complete: true,
    offers: [{ price: "$482.00" }],
  });
  expect(text).toBe("Here is one.");
});
