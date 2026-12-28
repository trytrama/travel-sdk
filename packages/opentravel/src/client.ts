import type {
  BookingReferenceList,
  BookingResource,
  BookingStatus,
  CreateBookingRequest,
  Offer,
  OfferList,
  OfferRecheck,
  OfferRecheckRequest,
  SearchRequest,
  SearchSession,
  SearchStreamEvent,
} from "./contract.generated.ts";
import { type ClientOptions, HttpClient, type RequestOptions } from "./http.ts";
import { readEvents } from "./sse.ts";

/** The longest the API holds a search open in one request. */
const MAX_WAIT_SECONDS = 30;
const DEFAULT_SEARCH_MS = 30_000;
const DEFAULT_SETTLE_MS = 120_000;
const BOOKING_POLL_MS = 2000;

/** The states a booking leaves without anybody doing anything. */
const MOVING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  "cancel_requested",
  "confirming",
  "pending",
]);

export interface WaitOptions extends RequestOptions {
  /** Seconds to hold the answer while suppliers respond, from 0 to 30. */
  wait?: number;
}

export interface IdempotencyOptions extends RequestOptions {
  /**
   * The same key and body return the same result for 24 hours. The SDK makes
   * one per call; pass your own to survive a restart of your process.
   */
  idempotencyKey?: string;
}

export interface TimeoutOptions extends RequestOptions {
  /** When to stop waiting and return what there is. */
  timeoutMs?: number;
}

export interface SearchResult {
  /** Every offer that arrived, cheapest first. */
  offers: Offer[];
  /** The search, with what each supplier answered. */
  search: SearchSession;
}

function idempotencyHeader(options: IdempotencyOptions | undefined) {
  return {
    "idempotency-key": options?.idempotencyKey ?? crypto.randomUUID(),
  };
}

function secondsLeft(deadline: number): number {
  return Math.min(
    MAX_WAIT_SECONDS,
    Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  );
}

class Searches {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Starts a search. Without `wait` it answers at once, still running. */
  create(
    request: SearchRequest,
    options?: IdempotencyOptions & WaitOptions
  ): Promise<SearchSession> {
    return this.#http.json({
      body: request,
      headers: idempotencyHeader(options),
      method: "POST",
      path: "/v1/supply/searches",
      query: { wait: options?.wait },
      signal: options?.signal,
    });
  }

  /**
   * Reads a search. With `wait` the answer is held until something new
   * arrives, the search completes, or the seconds pass.
   */
  get(id: string, options?: WaitOptions): Promise<SearchSession> {
    return this.#http.json({
      method: "GET",
      path: `/v1/supply/searches/${encodeURIComponent(id)}`,
      query: { wait: options?.wait },
      signal: options?.signal,
    });
  }

  /** One page of offers, cheapest first. */
  listOffers(
    id: string,
    options?: RequestOptions & { cursor?: string; limit?: number }
  ): Promise<OfferList> {
    return this.#http.json({
      method: "GET",
      path: `/v1/supply/searches/${encodeURIComponent(id)}/offers`,
      query: { cursor: options?.cursor, limit: options?.limit },
      signal: options?.signal,
    });
  }

  /** Every offer of a search, page by page. */
  async *offers(id: string, options?: RequestOptions): AsyncGenerator<Offer> {
    let cursor: string | undefined;
    do {
      const page = await this.listOffers(id, { ...options, cursor });
      yield* page.data;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  /**
   * The search as it happens: `offers.batch`, `provider.status` and a last
   * `search.completed`. `lastEventId` resumes after an event.
   */
  async *stream(
    id: string,
    options?: RequestOptions & { lastEventId?: string }
  ): AsyncGenerator<SearchStreamEvent> {
    const headers: Record<string, string> = { accept: "text/event-stream" };
    if (options?.lastEventId) {
      headers["last-event-id"] = options.lastEventId;
    }
    const response = await this.#http.send({
      headers,
      method: "GET",
      path: `/v1/supply/searches/${encodeURIComponent(id)}/events`,
      signal: options?.signal,
      stream: true,
    });
    if (response.body) {
      yield* readEvents(response.body);
    }
  }
}

class Offers {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  get(id: string, options?: RequestOptions): Promise<Offer> {
    return this.#http.json({
      method: "GET",
      path: `/v1/supply/offers/${encodeURIComponent(id)}`,
      signal: options?.signal,
    });
  }

  /**
   * Asks the supplier for the price now. Over `maxTotal` it throws
   * `price_changed`, with the replacement in `params.offerId`.
   */
  recheck(
    id: string,
    request: OfferRecheckRequest = {},
    options?: RequestOptions
  ): Promise<OfferRecheck> {
    return this.#http.json({
      body: request,
      method: "POST",
      path: `/v1/supply/offers/${encodeURIComponent(id)}/recheck`,
      signal: options?.signal,
    });
  }
}

class Bookings {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /**
   * Books an offer. It answers with the booking `pending` while the supplier
   * is asked: `waitUntilSettled` gives you the outcome. `maxTotal` is required
   * here so that no booking goes out without a price you agreed to.
   */
  create(
    request: CreateBookingRequest &
      Required<Pick<CreateBookingRequest, "maxTotal">>,
    options?: IdempotencyOptions
  ): Promise<BookingResource> {
    return this.#http.json({
      body: request,
      headers: idempotencyHeader(options),
      method: "POST",
      path: "/v1/supply/bookings",
      signal: options?.signal,
    });
  }

  get(id: string, options?: RequestOptions): Promise<BookingResource> {
    return this.#http.json({
      method: "GET",
      path: `/v1/supply/bookings/${encodeURIComponent(id)}`,
      signal: options?.signal,
    });
  }

  /** Your bookings whose `clientReference` starts with this text. */
  findByReference(
    clientReferencePrefix: string,
    options?: RequestOptions
  ): Promise<BookingReferenceList> {
    return this.#http.json({
      method: "GET",
      path: "/v1/supply/bookings",
      query: { clientReferencePrefix },
      signal: options?.signal,
    });
  }

  /** Asks the supplier to cancel, or releases a hold. Safe to repeat. */
  cancel(id: string, options?: RequestOptions): Promise<BookingResource> {
    return this.#action(id, "cancel", undefined, options);
  }

  /** Turns a hold into a booking, before its `holdExpiresAt`. */
  confirm(id: string, options?: RequestOptions): Promise<BookingResource> {
    return this.#action(id, "confirm", undefined, options);
  }

  /** Asks the supplier to keep a hold for this many minutes from now. */
  extendHold(
    id: string,
    expirationMinutes: number,
    options?: RequestOptions
  ): Promise<BookingResource> {
    return this.#action(id, "extend", { expirationMinutes }, options);
  }

  /** The bytes of one of the booking's `documents`, by its position. */
  async document(
    id: string,
    index: number,
    options?: RequestOptions
  ): Promise<Blob> {
    const response = await this.#http.send({
      headers: { accept: "*/*" },
      method: "GET",
      path: `/v1/supply/bookings/${encodeURIComponent(id)}/documents/${index}`,
      signal: options?.signal,
    });
    return response.blob();
  }

  /**
   * Waits while the supplier answers and returns the booking where it stopped:
   * `confirmed`, `failed`, `on_request` or another state that waits for
   * somebody. Past `timeoutMs` (2 minutes) it returns the booking as it is, so
   * read its `status` before telling anyone it is booked.
   */
  async waitUntilSettled(
    id: string,
    options?: TimeoutOptions
  ): Promise<BookingResource> {
    const deadline = Date.now() + (options?.timeoutMs ?? DEFAULT_SETTLE_MS);
    let booking = await this.get(id, options);
    while (MOVING_STATUSES.has(booking.status) && Date.now() < deadline) {
      await new Promise((resolve) => {
        setTimeout(resolve, Math.min(BOOKING_POLL_MS, deadline - Date.now()));
      });
      booking = await this.get(id, options);
    }
    return booking;
  }

  #action(
    id: string,
    action: "cancel" | "confirm" | "extend",
    body: unknown,
    options: RequestOptions | undefined
  ): Promise<BookingResource> {
    return this.#http.json({
      body,
      method: "POST",
      path: `/v1/supply/bookings/${encodeURIComponent(id)}/${action}`,
      signal: options?.signal,
    });
  }
}

/** Search and book travel. One client per API key, on your server. */
export class OpenTravel {
  readonly bookings: Bookings;
  readonly offers: Offers;
  readonly searches: Searches;

  constructor(options: ClientOptions) {
    const http = new HttpClient(options);
    this.bookings = new Bookings(http);
    this.offers = new Offers(http);
    this.searches = new Searches(http);
  }

  /**
   * Searches and waits for the suppliers, up to `timeoutMs` (30 seconds). A
   * search that runs out of time comes back with the offers it has and
   * `search.status` in `running`.
   */
  async search(
    request: SearchRequest,
    options?: IdempotencyOptions & TimeoutOptions
  ): Promise<SearchResult> {
    const deadline = Date.now() + (options?.timeoutMs ?? DEFAULT_SEARCH_MS);
    let search = await this.searches.create(request, {
      idempotencyKey: options?.idempotencyKey,
      signal: options?.signal,
      wait: secondsLeft(deadline),
    });
    while (search.status === "running" && Date.now() < deadline) {
      search = await this.searches.get(search.id, {
        signal: options?.signal,
        wait: secondsLeft(deadline),
      });
    }
    const offers: Offer[] = [];
    for await (const offer of this.searches.offers(search.id, options)) {
      offers.push(offer);
    }
    return { offers, search };
  }
}
