import {
  OutcomeUnknownError,
  ProviderError,
  type ProviderErrorOptions,
  TravelSDKError,
  UnsupportedOperationError,
} from "@travel-sdk/provider";
import { Cause } from "effect";

import type { ConnectorError } from "./runtime/connector.ts";
import type { RunRefused, UndeclaredCapability } from "./runtime/run.ts";

/** Every way a run of a connector fails. */
export type RunError = ConnectorError | RunRefused | UndeclaredCapability;

/** The booking or cancellation a call was for: what may have gone through. */
export interface WriteCall {
  operation: "book" | "cancel";
  reference: string;
}

function reasonOf(
  error: Exclude<RunError, { _tag: "UndeclaredCapability" }>
): Pick<
  ProviderErrorOptions,
  "reason" | "retryAfterMs" | "status" | "supplierCode"
> {
  switch (error._tag) {
    case "InvalidCredentials": {
      return { reason: "invalid_credentials" };
    }
    case "SupplierTimeout": {
      return { reason: "timeout" };
    }
    case "SupplierUnavailable": {
      return {
        reason: "unavailable",
        retryAfterMs: error.retryAfterMs,
        status: error.status,
      };
    }
    case "SupplierRejected":
    case "SupplierBookingFailed": {
      return { reason: "rejected", supplierCode: error.supplierCode };
    }
    case "ResponseTooLarge":
    case "SupplierOutcomeUnknown": {
      return { reason: "invalid_response" };
    }
    case "HoldExpired":
    case "HoldExtensionExceeded":
    case "HoldExtensionRefused": {
      return { reason: "rejected", supplierCode: error._tag };
    }
    // Our own limits, which no provider of the SDK sets.
    case "CircuitOpen":
    case "Throttled":
    default: {
      return { reason: "unavailable" };
    }
  }
}

function isRunError(error: unknown): error is RunError {
  return typeof error === "object" && error !== null && "_tag" in error;
}

/**
 * Whether a write that failed like this may have gone through. The runner's
 * rule: a timeout says nothing, and neither does a supplier that was down
 * while it cancelled.
 */
function mayHaveActed(error: RunError, { operation }: WriteCall): boolean {
  return (
    error._tag === "SupplierOutcomeUnknown" ||
    error._tag === "SupplierTimeout" ||
    (operation === "cancel" && error._tag === "SupplierUnavailable")
  );
}

/** The SDK's error for the way a run failed. */
export function toTravelError(
  cause: Cause.Cause<RunError>,
  provider: string,
  write?: WriteCall
): TravelSDKError {
  const error = Cause.squash(cause);
  if (TravelSDKError.isInstance(error)) {
    return error;
  }
  if (isRunError(error)) {
    if (error._tag === "UndeclaredCapability") {
      return new UnsupportedOperationError({
        operation: error.capability,
        provider,
      });
    }
    if (!(write && mayHaveActed(error, write))) {
      return new ProviderError({ cause: error, provider, ...reasonOf(error) });
    }
  }
  // Not a failure the connector foresaw: on a write, it may have acted.
  return write
    ? new OutcomeUnknownError({ cause: error, provider, ...write })
    : new ProviderError({
        cause: error,
        provider,
        reason: "invalid_response",
      });
}
