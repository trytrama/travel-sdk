/** One request, every provider at once. */
import {
  LoadSettingError,
  ProviderError,
  type SearchRequest,
  type StayDestinationNotice,
  type TravelProviderV1,
  TravelSDKError,
} from "@travel-sdk/provider";
import { createOfferId } from "@travel-sdk/provider-utils";

import { type Offer, offerPrice, type OffersFor } from "./offer.ts";

const DEFAULT_TIMEOUT_MS = 30_000;

export interface SearchOptions {
  abortSignal?: AbortSignal;
  /** Ask only these providers, by name. */
  providers?: readonly string[];
  /** When to stop waiting and return what there is. 30 seconds by default. */
  timeoutMs?: number;
}

/** The places a supplier asks to choose from. */
export interface DestinationNotice extends StayDestinationNotice {
  /** The name its places go under in `place.supplierPlaceIds`. */
  supplier: string;
}

/** What one provider answered, so «nothing found» is not «nobody answered». */
export interface ProviderOutcome {
  /** Why it failed. */
  error?: TravelSDKError;
  /** The destination was not clear: one for each supplier that asks. */
  notices?: DestinationNotice[];
  offerCount: number;
  provider: string;
  status: "answered" | "failed";
}

export interface SearchResult<O extends Offer = Offer> {
  /**
   * Every offer that arrived, cheapest first. Two currencies are not compared:
   * each one's offers go together.
   */
  offers: O[];
  /** Every provider asked. A failed one does not fail the search. */
  providers: ProviderOutcome[];
}

export type SearchEvent<O extends Offer = Offer> =
  | { offers: O[]; provider: string; type: "offers" }
  | { outcome: ProviderOutcome; type: "provider" }
  | ({ type: "finish" } & SearchResult<O>);

function sorted<O extends Offer>(offers: readonly O[]): O[] {
  const currencies = [
    ...new Set(offers.map((offer) => offerPrice(offer).currency)),
  ];
  return [...offers].sort((a, b) => {
    const left = offerPrice(a);
    const right = offerPrice(b);
    return left.currency === right.currency
      ? left.amount - right.amount
      : currencies.indexOf(left.currency) - currencies.indexOf(right.currency);
  });
}

function toOffers(
  part: readonly Omit<Offer, "id" | "provider">[],
  provider: string
): Offer[] {
  return part.map(
    (offer) => ({ ...offer, id: createOfferId(), provider }) as Offer
  );
}

/** Lets a promise end on its own: whoever would read it already left. */
function letGo(promise: Promise<unknown> | undefined): void {
  promise?.catch(() => undefined);
}

/** Waits for `promise`, or fails with the signal's reason when it aborts. */
function orAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

type ProviderEvent = Exclude<SearchEvent, { type: "finish" }>;

async function* askProvider(
  provider: TravelProviderV1,
  request: SearchRequest,
  signals: { app: AbortSignal | undefined; timeout: AbortSignal }
): AsyncGenerator<ProviderEvent> {
  const name = provider.provider;
  const outcome: ProviderOutcome = {
    offerCount: 0,
    provider: name,
    status: "answered",
  };
  const abortSignal = AbortSignal.any(
    [signals.app, signals.timeout].filter((signal) => signal !== undefined)
  );
  let parts: AsyncIterator<unknown> | undefined;
  try {
    const iterator = provider
      .doSearch({ abortSignal, request })
      [Symbol.asyncIterator]();
    parts = iterator;
    for (;;) {
      const next = await orAbort(iterator.next(), abortSignal);
      if (next.done) {
        parts = undefined;
        break;
      }
      if (next.value.type === "notice") {
        const { notice, supplier = name } = next.value;
        outcome.notices = [...(outcome.notices ?? []), { ...notice, supplier }];
      } else {
        const offers = toOffers(next.value.offers, name);
        outcome.offerCount += offers.length;
        yield { offers, provider: name, type: "offers" };
      }
    }
  } catch (error) {
    if (signals.app?.aborted) {
      throw signals.app.reason;
    }
    // A key nobody set is the app's to fix: not one provider less.
    if (LoadSettingError.isInstance(error)) {
      throw error;
    }
    outcome.status = "failed";
    if (signals.timeout.aborted) {
      outcome.error = new ProviderError({ provider: name, reason: "timeout" });
    } else {
      outcome.error = TravelSDKError.isInstance(error)
        ? error
        : new ProviderError({
            cause: error,
            provider: name,
            reason: "invalid_response",
          });
    }
  } finally {
    // Tells a provider that is still working to stop; nobody waits for it.
    letGo(parts?.return?.());
  }
  yield { outcome, type: "provider" };
}

/** The events of every source, as each one arrives. */
async function* merge<T>(sources: AsyncGenerator<T>[]): AsyncGenerator<T> {
  const advance = async (source: AsyncGenerator<T>) => ({
    result: await source.next(),
    source,
  });
  const waiting = new Map(
    sources.map((source) => [source, advance(source)] as const)
  );
  try {
    while (waiting.size > 0) {
      const { result, source } = await Promise.race(waiting.values());
      if (result.done) {
        waiting.delete(source);
      } else {
        waiting.set(source, advance(source));
        yield result.value;
      }
    }
  } finally {
    for (const [source, next] of waiting) {
      letGo(next);
      letGo(source.return(undefined));
    }
  }
}

export async function* streamSearch<const R extends SearchRequest>(
  providers: readonly TravelProviderV1[],
  request: R,
  options: SearchOptions
): AsyncGenerator<SearchEvent<OffersFor<R>>> {
  const stop = new AbortController();
  const timer = setTimeout(
    () => stop.abort(new Error("The search ran out of time.")),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );
  const signals = { app: options.abortSignal, timeout: stop.signal };
  const offers: Offer[] = [];
  const outcomes: ProviderOutcome[] = [];
  try {
    const events = merge(
      providers.map((provider) => askProvider(provider, request, signals))
    );
    for await (const event of events) {
      if (event.type === "offers") {
        offers.push(...event.offers);
      } else {
        outcomes.push(event.outcome);
      }
      yield event as SearchEvent<OffersFor<R>>;
    }
    yield {
      offers: sorted(offers) as OffersFor<R>[],
      providers: outcomes,
      type: "finish",
    };
  } finally {
    clearTimeout(timer);
    stop.abort(new Error("Nobody is reading the search."));
  }
}
