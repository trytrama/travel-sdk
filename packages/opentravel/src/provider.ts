/** OpenTravel as a provider: its API behind the interface of the Travel SDK. */
import {
  InvalidArgumentError,
  type Money,
  OfferRedirectError,
  OutcomeUnknownError,
  type ProviderBooking,
  type ProviderBookingStatus,
  ProviderError,
  type ProviderErrorReason,
  type ProviderOffer,
  type SearchPart,
  type SearchRequest,
  type TravelProviderV1,
  TravelSDKError,
} from "@travel-sdk/provider";
import { type FetchFunction, loadSetting } from "@travel-sdk/provider-utils";

import { OpenTravel } from "./client.ts";
import type {
  BookingResource,
  BookingStatus,
  Offer,
  SearchSession,
} from "./contract.generated.ts";
import { OpenTravelApiError, OpenTravelConnectionError } from "./errors.ts";

const PROVIDER = "opentravel";
/** How many times a stream that drops is picked up where it was. */
const MAX_STREAMS = 3;

/** The API's «no» that means the offer can't be bought any more. */
const GONE: ReadonlySet<string> = new Set([
  "offer_expired",
  "offer_unavailable",
]);

export interface OpenTravelSettings {
  /** Your key. `OPENTRAVEL_API_KEY` by default. */
  apiKey?: string;
  /** Another address for the API: a proxy, or your own mock. */
  baseURL?: string;
  /** Your own `fetch`, for a proxy or a test. */
  fetch?: FetchFunction;
}

/** Where a booking of the API stands, for an app that only books. */
const STATUSES: Record<BookingStatus, ProviderBookingStatus> = {
  // Until the supplier cancels it, it is booked.
  cancel_requested: "confirmed",
  cancelled: "cancelled",
  confirmed: "confirmed",
  confirming: "on_request",
  failed: "failed",
  issued: "issued",
  on_hold: "on_request",
  on_request: "on_request",
  pending: "on_request",
  ticketed: "ticketed",
};

function reasonOf({ code, status }: OpenTravelApiError): ProviderErrorReason {
  if (status === 401 || status === 403) {
    return "invalid_credentials";
  }
  if (code === "unexpected_response") {
    return "invalid_response";
  }
  return status === 429 || status >= 500 ? "unavailable" : "rejected";
}

interface WriteCall {
  operation: "book" | "cancel";
  reference: string;
}

/** The SDK's error for the way a call to the API failed. */
function toTravelError(error: unknown, write?: WriteCall): unknown {
  if (TravelSDKError.isInstance(error)) {
    return error;
  }
  if (error instanceof OpenTravelApiError) {
    const { seller, url } = error.params;
    if (
      error.code === "offer_redirect_only" &&
      typeof seller === "string" &&
      typeof url === "string"
    ) {
      return new OfferRedirectError({ seller, url });
    }
    const reason = reasonOf(error);
    // A «no» books nothing. A failure of its own may come after it did.
    if (!write || reason === "rejected" || reason === "invalid_credentials") {
      return new ProviderError({
        cause: error,
        provider: PROVIDER,
        reason,
        status: error.status,
        supplierCode: error.code,
      });
    }
  }
  if (write) {
    return new OutcomeUnknownError({
      cause: error,
      provider: PROVIDER,
      ...write,
    });
  }
  return error instanceof OpenTravelConnectionError
    ? new ProviderError({
        cause: error,
        provider: PROVIDER,
        reason: "unavailable",
      })
    : error;
}

async function attempt<T>(
  call: () => Promise<T>,
  write?: WriteCall
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw toTravelError(error, write);
  }
}

function totalOf({ price, sell }: Offer): Money {
  const total = sell ?? price.gross ?? price.net;
  if (!total) {
    throw new ProviderError({
      message: "OpenTravel answered an offer without a price.",
      provider: PROVIDER,
      reason: "invalid_response",
    });
  }
  return { amount: total.amount, currency: total.currency };
}

function toProviderOffer(offer: Offer): ProviderOffer {
  const { vertical } = offer;
  return {
    [vertical]: (offer as unknown as Record<string, unknown>)[vertical],
    expiresAt: offer.expiresAt,
    policies: offer.policies,
    price: { gross: totalOf(offer) },
    providerState: { connector: offer.supplier.connector },
    ...(offer.redirect && { redirect: offer.redirect }),
    supplierReference: offer.id,
    vertical,
  } as unknown as ProviderOffer;
}

function toBooking(
  booking: Pick<BookingResource, "id" | "providerLocator" | "status">
): ProviderBooking {
  return {
    // The API is asked by its own id, never by the supplier's locator.
    providerState: { bookingId: booking.id },
    status: STATUSES[booking.status],
    ...(booking.status !== "failed" && {
      supplierReference: booking.providerLocator ?? booking.id,
    }),
  };
}

function bookingIdOf(
  providerState: Readonly<Record<string, unknown>> | undefined
): string {
  const bookingId = providerState?.bookingId;
  if (typeof bookingId !== "string") {
    throw new InvalidArgumentError({
      argument: "booking.providerState",
      message: "The booking is not the one `book` returned.",
    });
  }
  return bookingId;
}

/** A search nobody answered is a failure, not an empty result. */
function assertAnswered({ offers, suppliers }: SearchSession): void {
  if (
    suppliers.length > 0 &&
    offers.data.length === 0 &&
    suppliers.every(
      ({ offerCount, reason }) => offerCount === 0 && reason !== undefined
    )
  ) {
    throw new ProviderError({ provider: PROVIDER, reason: "unavailable" });
  }
}

async function* searchParts(
  client: OpenTravel,
  request: SearchRequest,
  signal: AbortSignal | undefined
): AsyncGenerator<SearchPart> {
  const { id } = await client.searches.create(request, { signal });
  let lastEventId: string | undefined;
  for (let streams = 0; streams < MAX_STREAMS; streams += 1) {
    for await (const event of client.searches.stream(id, {
      lastEventId,
      signal,
    })) {
      lastEventId = event.id;
      if (event.event === "offers.batch") {
        yield {
          offers: event.data.offers.map(toProviderOffer),
          type: "offers",
        };
      } else if (event.event === "provider.status") {
        const { connector, stay } = event.data.supplier;
        if (stay) {
          yield { notice: stay, supplier: connector, type: "notice" };
        }
      } else {
        assertAnswered(event.data.search);
        return;
      }
    }
  }
  throw new ProviderError({ provider: PROVIDER, reason: "timeout" });
}

/**
 * Every supplier Trama has an agreement with, on one key.
 *
 * ```ts
 * const travel = createTravel({ providers: [opentravel()] });
 * ```
 */
export function opentravel(
  settings: OpenTravelSettings = {}
): TravelProviderV1 {
  let kept: OpenTravel | undefined;
  /** Made at the first call, so a missing key does not break a build. */
  const client = () => {
    kept ??= new OpenTravel({
      apiKey: loadSetting({
        description: "OpenTravel's API key",
        environmentVariableName: "OPENTRAVEL_API_KEY",
        settingName: "apiKey",
        settingValue: settings.apiKey,
      }),
      baseUrl: settings.baseURL,
      fetch: settings.fetch,
    });
    return kept;
  };

  return {
    doBook: ({ offer, parties, reference }) => {
      const write: WriteCall = { operation: "book", reference };
      return attempt(async () => {
        const { gross } = offer.price;
        if (!gross) {
          throw new InvalidArgumentError({
            argument: "offer.price",
            message: "The offer has no price.",
          });
        }
        const { bookings } = client();
        const created = await bookings.create(
          {
            clientReference: reference,
            maxTotal: gross,
            offerId: offer.supplierReference,
            parties: [...parties],
          },
          // The same reference twice is the same booking.
          { idempotencyKey: reference }
        );
        const booking = await bookings.waitUntilSettled(created.id);
        if (booking.status === "failed") {
          throw new ProviderError({
            message: booking.failure?.message,
            provider: PROVIDER,
            reason: "rejected",
            supplierCode: booking.failure?.reason,
          });
        }
        if (booking.status === "pending" || booking.status === "confirming") {
          throw new OutcomeUnknownError({ provider: PROVIDER, ...write });
        }
        return toBooking(booking);
      }, write);
    },
    doCancel: ({ providerState, reference }) => {
      const write: WriteCall = { operation: "cancel", reference };
      return attempt(async () => {
        const id = bookingIdOf(providerState);
        const { bookings } = client();
        await bookings.cancel(id);
        const { status } = await bookings.waitUntilSettled(id);
        if (status === "cancelled") {
          return { status };
        }
        if (status === "cancel_requested") {
          throw new OutcomeUnknownError({ provider: PROVIDER, ...write });
        }
        throw new ProviderError({
          message: "The supplier did not cancel the booking.",
          provider: PROVIDER,
          reason: "rejected",
        });
      }, write);
    },
    doGetDocuments: ({ abortSignal, providerState }) =>
      attempt(async () => {
        const id = bookingIdOf(providerState);
        const { bookings } = client();
        const { documents = [] } = await bookings.get(id, {
          signal: abortSignal,
        });
        return await Promise.all(
          documents.map(async ({ partyIndex, type }, index) => {
            const file = await bookings.document(id, index, {
              signal: abortSignal,
            });
            const mimeType = file.type || "application/pdf";
            return {
              bytes: new Uint8Array(await file.arrayBuffer()),
              filename: `${type}-${index + 1}.${mimeType.split("/").at(-1)}`,
              mimeType,
              ...(partyIndex !== undefined && { partyIndex }),
              type,
            };
          })
        );
      }),
    doRecheck: ({ abortSignal, offer }) =>
      attempt(async () => {
        const recheck = async (id: string) => {
          const answer = await client().offers.recheck(
            id,
            {},
            { signal: abortSignal }
          );
          return { available: true, offer: toProviderOffer(answer.offer) };
        };
        try {
          return await recheck(offer.supplierReference);
        } catch (error) {
          if (error instanceof OpenTravelApiError) {
            const { offerId } = error.params;
            // Priced again since: the newer offer is the one that counts.
            if (
              error.code === "offer_superseded" &&
              typeof offerId === "string"
            ) {
              return await recheck(offerId);
            }
            // Its supplier can't be asked: the price stands until it expires.
            if (error.code === "recheck_unsupported") {
              return { available: true, offer };
            }
            if (GONE.has(error.code)) {
              return { available: false, offer };
            }
          }
          throw error;
        }
      }),
    doRetrieveBooking: ({ abortSignal, reference }) =>
      attempt(async () => {
        const { data } = await client().bookings.findByReference(reference, {
          signal: abortSignal,
        });
        const found = data.find(
          ({ clientReference }) => clientReference === reference
        );
        return found ? toBooking(found) : null;
      }),
    async *doSearch({ abortSignal, request }) {
      try {
        yield* searchParts(client(), request, abortSignal);
      } catch (error) {
        abortSignal?.throwIfAborted();
        throw toTravelError(error);
      }
    },
    provider: PROVIDER,
    specificationVersion: "v1",
    verticals: ["activity", "car", "flight", "insurance", "package", "stay"],
  };
}
