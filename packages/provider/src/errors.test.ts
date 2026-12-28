import { expect, test } from "vitest";

import {
  OfferRedirectError,
  OutcomeUnknownError,
  ProviderError,
  TravelSDKError,
} from "./index.ts";

const error = new ProviderError({
  provider: "acme",
  reason: "rejected",
  supplierCode: "E42",
});

test("isInstance tells each error from the others", () => {
  expect(ProviderError.isInstance(error)).toBe(true);
  expect(TravelSDKError.isInstance(error)).toBe(true);
  expect(OutcomeUnknownError.isInstance(error)).toBe(false);
  expect(OfferRedirectError.isInstance(new Error("no"))).toBe(false);
  expect(TravelSDKError.isInstance(null)).toBe(false);
});

test("isInstance works on an error of another copy of the package", () => {
  const foreign = new Error("acme: rejected.");
  for (const marker of ["", ".ProviderError"]) {
    Object.defineProperty(
      foreign,
      Symbol.for(`trytrama.travel-sdk.error${marker}`),
      { value: true }
    );
  }

  expect(foreign).not.toBeInstanceOf(ProviderError);
  expect(ProviderError.isInstance(foreign)).toBe(true);
});

test("a provider's failure says who and why", () => {
  expect(error.message).toBe("acme: rejected (E42).");
});
