import { LoadSettingError } from "@travel-sdk/provider";
import { afterEach, expect, test, vi } from "vitest";

import {
  createBookingReference,
  createOfferId,
  isBookingReference,
  loadOptionalSetting,
  loadSetting,
  withBaseURL,
} from "./index.ts";

const SETTING = {
  description: "The key",
  environmentVariableName: "TRAVEL_TEST_KEY",
  settingName: "apiKey",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("a setting comes from the app, then from its variable", () => {
  vi.stubEnv("TRAVEL_TEST_KEY", "from-env");
  expect(loadSetting({ ...SETTING, settingValue: "passed" })).toBe("passed");
  expect(loadSetting({ ...SETTING, settingValue: undefined })).toBe("from-env");
});

test("a missing setting says how to set it", () => {
  vi.stubEnv("TRAVEL_TEST_KEY", "");
  expect(
    loadOptionalSetting({ ...SETTING, settingValue: undefined })
  ).toBeUndefined();
  expect(() => loadSetting({ ...SETTING, settingValue: undefined })).toThrow(
    LoadSettingError
  );
});

test("references are unique, sort by time and are told from anything else", () => {
  vi.useFakeTimers();
  const first = createBookingReference();
  vi.advanceTimersByTime(2);
  const second = createBookingReference();

  expect(isBookingReference(first)).toBe(true);
  expect(first < second).toBe(true);
  expect(isBookingReference(createOfferId())).toBe(false);
  expect(isBookingReference("bkg_order-1042")).toBe(false);
});

test("a base URL takes the place of the supplier's and of nothing else", async () => {
  const asked: string[] = [];
  const moved = withBaseURL(
    async (input) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return new Response();
    },
    "https://api.supplier.example",
    "https://proxy.example/travel/"
  );

  await moved("https://api.supplier.example/v1/search?page=2");
  await moved(new Request("https://api.supplier.example/v1/book"));
  await moved("https://other.example/v1");

  expect(asked).toEqual([
    "https://proxy.example/travel/v1/search?page=2",
    "https://proxy.example/travel/v1/book",
    "https://other.example/v1",
  ]);
});
