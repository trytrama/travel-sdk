/**
 * The errors of the Travel SDK. Each one has an `isInstance` that works across
 * copies of this package, which `instanceof` does not: a provider may bring
 * its own copy.
 */
import type { Money } from "./travel.generated.ts";

const MARKER = "trytrama.travel-sdk.error";

function hasMarker(error: unknown, marker: string): boolean {
  const key = Symbol.for(marker);
  return (
    typeof error === "object" &&
    error !== null &&
    key in error &&
    (error as Record<symbol, unknown>)[key] === true
  );
}

/** Any failure the SDK raises. Catch this one to catch them all. */
export class TravelSDKError extends Error {
  constructor(name: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = name;
    for (const marker of [MARKER, `${MARKER}.${name}`]) {
      Object.defineProperty(this, Symbol.for(marker), { value: true });
    }
  }

  static isInstance(error: unknown): error is TravelSDKError {
    return hasMarker(error, MARKER);
  }

  protected static named(error: unknown, name: string): boolean {
    return hasMarker(error, `${MARKER}.${name}`);
  }
}

/** A credential is missing: neither passed nor in its environment variable. */
export class LoadSettingError extends TravelSDKError {
  constructor(message: string) {
    super("LoadSettingError", message);
  }

  static override isInstance(error: unknown): error is LoadSettingError {
    return TravelSDKError.named(error, "LoadSettingError");
  }
}

/** Something you passed can't be used. `argument` says what. */
export class InvalidArgumentError extends TravelSDKError {
  readonly argument: string;

  constructor(options: { argument: string; cause?: unknown; message: string }) {
    super("InvalidArgumentError", options.message, options.cause);
    this.argument = options.argument;
  }

  static override isInstance(error: unknown): error is InvalidArgumentError {
    return TravelSDKError.named(error, "InvalidArgumentError");
  }
}

/** The provider does not do this: many only search. */
export class UnsupportedOperationError extends TravelSDKError {
  readonly operation: string;
  readonly provider: string;

  constructor(options: {
    message?: string;
    operation: string;
    provider: string;
  }) {
    super(
      "UnsupportedOperationError",
      options.message ??
        `${options.provider} does not support ${options.operation}.`
    );
    this.operation = options.operation;
    this.provider = options.provider;
  }

  static override isInstance(
    error: unknown
  ): error is UnsupportedOperationError {
    return TravelSDKError.named(error, "UnsupportedOperationError");
  }
}

/**
 * Why a call to a provider failed:
 * - `invalid_credentials`: it did not accept yours.
 * - `rejected`: it answered no. `supplierCode` has its own code.
 * - `timeout`: it did not answer in time.
 * - `unavailable`: it is down, or it is limiting you. Try again later.
 * - `invalid_response`: it answered something that can't be read.
 */
export type ProviderErrorReason =
  | "invalid_credentials"
  | "invalid_response"
  | "rejected"
  | "timeout"
  | "unavailable";

export interface ProviderErrorOptions {
  cause?: unknown;
  message?: string;
  provider: string;
  reason: ProviderErrorReason;
  /** When to ask again, if the provider said. */
  retryAfterMs?: number;
  /** The HTTP status it answered with. */
  status?: number;
  /** The provider's own code for the refusal. */
  supplierCode?: string;
}

/** A call to a provider failed, and nothing was booked by it. */
export class ProviderError extends TravelSDKError {
  readonly provider: string;
  readonly reason: ProviderErrorReason;
  readonly retryAfterMs: number | undefined;
  readonly status: number | undefined;
  readonly supplierCode: string | undefined;

  constructor(options: ProviderErrorOptions) {
    const { provider, reason, supplierCode } = options;
    super(
      "ProviderError",
      options.message ??
        `${provider}: ${reason.replaceAll("_", " ")}${supplierCode ? ` (${supplierCode})` : ""}.`,
      options.cause
    );
    this.provider = provider;
    this.reason = reason;
    this.retryAfterMs = options.retryAfterMs;
    this.status = options.status;
    this.supplierCode = supplierCode;
  }

  static override isInstance(error: unknown): error is ProviderError {
    return TravelSDKError.named(error, "ProviderError");
  }
}

/**
 * The provider may have acted, and nobody can tell from its answer: the
 * booking may exist. Don't book again. Read it with `retrieveBooking` and this
 * `reference` when the provider can, or ask the supplier.
 */
export class OutcomeUnknownError extends TravelSDKError {
  readonly operation: "book" | "cancel";
  readonly provider: string;
  readonly reference: string;

  constructor(options: {
    cause?: unknown;
    operation: "book" | "cancel";
    provider: string;
    reference: string;
  }) {
    super(
      "OutcomeUnknownError",
      `${options.provider} did not say whether it did the ${options.operation} of ${options.reference}. Check before you try again.`,
      options.cause
    );
    this.operation = options.operation;
    this.provider = options.provider;
    this.reference = options.reference;
  }

  static override isInstance(error: unknown): error is OutcomeUnknownError {
    return TravelSDKError.named(error, "OutcomeUnknownError");
  }
}

/** Another site sells this offer: send the traveler to `url`. */
export class OfferRedirectError extends TravelSDKError {
  readonly seller: string;
  readonly url: string;

  constructor(options: { seller: string; url: string }) {
    super(
      "OfferRedirectError",
      `${options.seller} sells this offer. Send the traveler to its link.`
    );
    this.seller = options.seller;
    this.url = options.url;
  }

  static override isInstance(error: unknown): error is OfferRedirectError {
    return TravelSDKError.named(error, "OfferRedirectError");
  }
}

/** The offer can't be booked any more: it expired or it sold out. */
export class OfferUnavailableError extends TravelSDKError {
  readonly provider: string;
  readonly reason: "expired" | "sold_out";

  constructor(options: { provider: string; reason: "expired" | "sold_out" }) {
    super(
      "OfferUnavailableError",
      options.reason === "expired"
        ? "The offer expired. Search again."
        : "The offer is no longer available."
    );
    this.provider = options.provider;
    this.reason = options.reason;
  }

  static override isInstance(error: unknown): error is OfferUnavailableError {
    return TravelSDKError.named(error, "OfferUnavailableError");
  }
}

/** The price is over your `maxTotal`. Nothing was booked. */
export class PriceChangedError<Offer = unknown> extends TravelSDKError {
  readonly maxTotal: Money;
  /** The offer at its price of now, to show and to book again. */
  readonly offer: Offer;
  readonly total: Money;

  constructor(options: { maxTotal: Money; offer: Offer; total: Money }) {
    super(
      "PriceChangedError",
      "The offer costs more than the `maxTotal` you agreed to. Nothing was booked."
    );
    this.maxTotal = options.maxTotal;
    this.offer = options.offer;
    this.total = options.total;
  }

  static override isInstance(error: unknown): error is PriceChangedError {
    return TravelSDKError.named(error, "PriceChangedError");
  }
}
