import {
  InvalidArgumentError,
  type Money,
  OfferRedirectError,
  OfferUnavailableError,
  OutcomeUnknownError,
  type Party,
  PriceChangedError,
  type ProviderBooking,
  type ProviderDocument,
  type SearchRequest,
  type TravelProviderV1,
  TravelSDKError,
  UnsupportedOperationError,
  type Vertical,
} from "@travel-sdk/provider";
import { createBookingReference } from "@travel-sdk/provider-utils";

import { type Offer, offerPrice, type OffersFor } from "./offer.ts";
import {
  type SearchEvent,
  type SearchOptions,
  type SearchResult,
  streamSearch,
} from "./search.ts";

export interface TravelOptions {
  /** Who to search and book with. Each one uses your own account. */
  providers: readonly TravelProviderV1[];
}

export interface CallOptions {
  abortSignal?: AbortSignal;
}

export interface Recheck<O extends Offer = Offer> {
  available: boolean;
  /** The offer at its price of now. Book this one. */
  offer: O;
  priceChanged: boolean;
}

export interface BookRequest {
  /**
   * The most you agreed to pay, in the offer's currency. Over it nothing is
   * booked and `PriceChangedError` brings the new price.
   */
  maxTotal: Money;
  offer: Offer;
  /** Who travels, with the data the supplier needs. */
  parties: readonly Party[];
  /**
   * From `createBookingReference()`. Store it before you book: it finds the
   * booking when an answer is lost. The SDK makes one when you pass none.
   */
  reference?: string;
}

/** A booking, as plain JSON. Store it: the SDK keeps nothing. */
export interface Booking extends ProviderBooking {
  provider: string;
  reference: string;
}

/** What names a booking. A stored `Booking` is one. */
export type BookingKey = Pick<Booking, "provider" | "reference">;

export interface Cancellation {
  /** What the supplier gives back, when it says. */
  refund?: Money;
  status: "cancelled";
}

export interface CredentialCheck {
  error?: TravelSDKError;
  /** `unchecked`: this provider has no way to tell without a search. */
  status: "failed" | "ok" | "unchecked";
  provider: string;
}

export interface Travel {
  /**
   * Books an offer. The SDK asks for the price again when the provider can,
   * and books only up to `maxTotal`.
   *
   * On `OutcomeUnknownError` the booking may exist: never book again before
   * you check.
   */
  book: (request: BookRequest) => Promise<Booking>;
  cancel: (booking: Booking) => Promise<Cancellation>;
  /** Whether each provider accepts your credentials. */
  checkCredentials: (options?: CallOptions) => Promise<CredentialCheck[]>;
  /** The vouchers, policies or tickets of a booking, as files. */
  getDocuments: (
    booking: Booking,
    options?: CallOptions & { parties?: readonly Party[] }
  ) => Promise<readonly ProviderDocument[]>;
  /** The providers of this instance, in the order you passed them. */
  readonly providers: readonly TravelProviderV1[];
  /** The price and the availability of now. */
  recheck: <O extends Offer>(
    offer: O,
    options?: CallOptions
  ) => Promise<Recheck<O>>;
  /** Reads a booking from its supplier. `null`: it has none like that. */
  retrieveBooking: (
    booking: BookingKey,
    options?: CallOptions
  ) => Promise<Booking | null>;
  /** Asks every provider that sells this and waits for their answers. */
  search: <const R extends SearchRequest>(
    request: R,
    options?: SearchOptions
  ) => Promise<SearchResult<OffersFor<R>>>;
  /** The same search, with the offers as each provider sends them. */
  streamSearch: <const R extends SearchRequest>(
    request: R,
    options?: SearchOptions
  ) => AsyncIterable<SearchEvent<OffersFor<R>>>;
}

/** A method the provider has, or the error that says it has none. */
function supported<K extends keyof TravelProviderV1>(
  provider: TravelProviderV1,
  method: K,
  operation: string
): NonNullable<TravelProviderV1[K]> {
  const found = provider[method];
  if (!found) {
    throw new UnsupportedOperationError({
      operation,
      provider: provider.provider,
    });
  }
  return found;
}

/** A failure the provider did not foresee may have come after it acted. */
function writeError(
  error: unknown,
  write: { operation: "book" | "cancel"; provider: string; reference: string }
): TravelSDKError {
  return TravelSDKError.isInstance(error)
    ? error
    : new OutcomeUnknownError({ ...write, cause: error });
}

function samePrice(a: Money, b: Money): boolean {
  return a.amount === b.amount && a.currency === b.currency;
}

export function createTravel({ providers }: TravelOptions): Travel {
  const byName = new Map<string, TravelProviderV1>();
  for (const provider of providers) {
    if (byName.has(provider.provider)) {
      throw new InvalidArgumentError({
        argument: "providers",
        message: `\`${provider.provider}\` is there twice. Pass each provider once.`,
      });
    }
    byName.set(provider.provider, provider);
  }

  function providerNamed(name: string): TravelProviderV1 {
    const provider = byName.get(name);
    if (!provider) {
      throw new InvalidArgumentError({
        argument: "provider",
        message: `There is no \`${name}\` among your providers: ${[...byName.keys()].join(", ") || "none"}.`,
      });
    }
    return provider;
  }

  function providersFor(
    vertical: Vertical,
    names: readonly string[] | undefined
  ): TravelProviderV1[] {
    const asked = names?.map(providerNamed) ?? [...byName.values()];
    const selling = asked.filter(({ verticals }) =>
      verticals.includes(vertical)
    );
    if (selling.length === 0) {
      throw new InvalidArgumentError({
        argument: "request.vertical",
        message: `None of your providers sells \`${vertical}\`.`,
      });
    }
    return selling;
  }

  function streamed<const R extends SearchRequest>(
    request: R,
    options: SearchOptions = {}
  ) {
    return streamSearch(
      providersFor(request.vertical, options.providers),
      request,
      options
    );
  }

  /** What can never be booked, before anybody is asked. */
  function assertBookable(offer: Offer): void {
    if (offer.redirect) {
      throw new OfferRedirectError(offer.redirect);
    }
    if (Date.parse(offer.expiresAt) <= Date.now()) {
      throw new OfferUnavailableError({
        provider: offer.provider,
        reason: "expired",
      });
    }
  }

  async function recheck<O extends Offer>(
    offer: O,
    { abortSignal }: CallOptions = {}
  ): Promise<Recheck<O>> {
    if (offer.redirect) {
      throw new OfferRedirectError(offer.redirect);
    }
    const doRecheck = supported(
      providerNamed(offer.provider),
      "doRecheck",
      "recheck"
    );
    const answer = await doRecheck({ abortSignal, offer });
    const { id, provider } = offer;
    return {
      available: answer.available,
      offer: { ...answer.offer, id, provider } as O,
      priceChanged: !samePrice(offerPrice(offer), offerPrice(answer.offer)),
    };
  }

  /** The offer to book: at its price of now, when the provider can say. */
  async function confirmed(offer: Offer): Promise<Offer> {
    if (!providerNamed(offer.provider).doRecheck) {
      return offer;
    }
    const now = await recheck(offer);
    if (!now.available) {
      throw new OfferUnavailableError({
        provider: offer.provider,
        reason: "sold_out",
      });
    }
    return now.offer;
  }

  async function book(request: BookRequest): Promise<Booking> {
    const { maxTotal, parties } = request;
    const provider = providerNamed(request.offer.provider);
    assertBookable(request.offer);
    const doBook = supported(provider, "doBook", "book");
    const offer = await confirmed(request.offer);
    const total = offerPrice(offer);
    if (total.currency !== maxTotal.currency) {
      throw new InvalidArgumentError({
        argument: "maxTotal.currency",
        message: `The offer is in ${total.currency}, so \`maxTotal\` must be too.`,
      });
    }
    if (total.amount > maxTotal.amount) {
      throw new PriceChangedError({ maxTotal, offer, total });
    }
    const reference = request.reference ?? createBookingReference();
    try {
      const booking = await doBook({ offer, parties, reference });
      return { ...booking, provider: provider.provider, reference };
    } catch (error) {
      throw writeError(error, {
        operation: "book",
        provider: provider.provider,
        reference,
      });
    }
  }

  return {
    book,
    cancel: async ({
      provider,
      providerState,
      reference,
      supplierReference,
    }) => {
      const doCancel = supported(providerNamed(provider), "doCancel", "cancel");
      if (!supplierReference) {
        throw new InvalidArgumentError({
          argument: "booking.supplierReference",
          message: "The booking has no locator: there is nothing to cancel.",
        });
      }
      try {
        return await doCancel({ providerState, reference, supplierReference });
      } catch (error) {
        throw writeError(error, {
          operation: "cancel",
          provider,
          reference,
        });
      }
    },
    checkCredentials: (options = {}) =>
      Promise.all(
        providers.map(async (provider): Promise<CredentialCheck> => {
          const name = provider.provider;
          if (!provider.doCheckCredentials) {
            return { provider: name, status: "unchecked" };
          }
          try {
            await provider.doCheckCredentials(options);
            return { provider: name, status: "ok" };
          } catch (error) {
            if (TravelSDKError.isInstance(error)) {
              return { error, provider: name, status: "failed" };
            }
            throw error;
          }
        })
      ),
    getDocuments: async (booking, options = {}) => {
      const doGetDocuments = supported(
        providerNamed(booking.provider),
        "doGetDocuments",
        "getDocuments"
      );
      if (!booking.supplierReference) {
        throw new InvalidArgumentError({
          argument: "booking.supplierReference",
          message: "The booking has no locator, so it has no documents.",
        });
      }
      return await doGetDocuments({
        ...options,
        providerState: booking.providerState,
        supplierReference: booking.supplierReference,
      });
    },
    providers,
    recheck,
    retrieveBooking: async ({ provider, reference }, options = {}) => {
      const doRetrieveBooking = supported(
        providerNamed(provider),
        "doRetrieveBooking",
        "retrieveBooking"
      );
      const booking = await doRetrieveBooking({ ...options, reference });
      return booking && { ...booking, provider, reference };
    },
    search: async <const R extends SearchRequest>(
      request: R,
      options?: SearchOptions
    ): Promise<SearchResult<OffersFor<R>>> => {
      for await (const event of streamed(request, options)) {
        if (event.type === "finish") {
          return { offers: event.offers, providers: event.providers };
        }
      }
      throw new TypeError("The search ended without a result.");
    },
    streamSearch: streamed,
  };
}
