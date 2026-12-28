import {
  InvalidArgumentError,
  type ProviderBooking,
  ProviderError,
  type SearchPart,
  type TravelProviderV1,
  UnsupportedOperationError,
} from "@travel-sdk/provider";
import {
  type FetchFunction,
  isBookingReference,
  withBaseURL,
} from "@travel-sdk/provider-utils";
import { Effect, Exit, Stream } from "effect";
import type { ZodType } from "zod";

import { cachedLoad, catalogOf } from "./catalog.ts";
import type { BookingId } from "./contract/ids.ts";
import { type Party, partySchema } from "./contract/party.ts";
import { type SearchRequest, searchRequestSchema } from "./contract/search.ts";
import { type RunError, toTravelError, type WriteCall } from "./errors.ts";
import {
  assertSameTravellers,
  recheckedOffer,
  toProviderOffer,
  toStoredOffer,
} from "./offers.ts";
/**
 * A connector as a provider of the Travel SDK. A connector knows one supplier's
 * API, and it is written with Effect: its deadlines, its retries and what
 * counts as «it may have booked» are the runner's. None of it shows outside.
 */
import type {
  BookResult,
  Connector,
  OperationName,
  ProductContent,
  ProviderBooking as ConnectorBooking,
} from "./runtime/connector.ts";
import {
  type ConnectorLogLine,
  createConnectorContext,
  createMemoryConnectorCache,
  type StoredProducts,
} from "./runtime/context.ts";
import {
  runIssueOffer,
  runOperation,
  runSearch,
  runSyncContent,
} from "./runtime/run.ts";

const DAY_MS = 86_400_000;

export type Environment = "live" | "test";

/** The options every provider of ours takes, on top of its credentials. */
export interface ProviderSettings {
  /** Another address for the supplier's API: a proxy, or your own mock. */
  baseURL?: string;
  /** `live` by default. `test` is the supplier's sandbox. */
  environment?: Environment;
  /** Your own `fetch`, for a proxy or a test. */
  fetch?: FetchFunction;
  /** What the provider has to say of a call. Never a traveller's data. */
  onLog?: (message: string, fields?: ConnectorLogLine["fields"]) => void;
}

export interface ConnectorProviderOptions {
  /**
   * The supplier's list of what it sells is read whole, and kept, before the
   * first search that needs it. A day by default.
   */
  catalog?: { ttlMs?: number };
  connector: Connector;
  /** Read at the first call, so a missing key does not break a build. */
  credential: () => Readonly<Record<string, string>>;
  /**
   * For a supplier that gives each account its own production address: where
   * each origin of its sandbox is, live. The connector only knows the sandbox,
   * so it runs on it and every request goes to these instead. Read at the
   * first live call; it fails with `LoadSettingError` when one is missing.
   */
  liveOrigins?: () => Readonly<Record<string, string>>;
  settings: ProviderSettings;
}

/** Ends when the app aborts; never, without a signal. */
function abortOf(signal: AbortSignal | undefined): Effect.Effect<void> {
  return signal === undefined
    ? Effect.never
    : Effect.callback<void>((resume) => {
        const onAbort = () => resume(Effect.void);
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        return Effect.sync(() => signal.removeEventListener("abort", onAbort));
      });
}

/** `value` as the contract has it, or why it can't be used. */
function parsed<T>(schema: ZodType<T>, value: unknown, argument: string): T {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  const [issue] = result.error.issues;
  const path = [argument, ...(issue?.path ?? [])].join(".");
  throw new InvalidArgumentError({
    argument: path,
    message: `\`${path}\`: ${issue?.message ?? "not valid"}.`,
  });
}

function parsedReference(reference: string): BookingId {
  if (!isBookingReference(reference)) {
    throw new InvalidArgumentError({
      argument: "reference",
      message: "`reference` must come from `createBookingReference()`.",
    });
  }
  return reference;
}

function toBooking(booking: BookResult | ConnectorBooking): ProviderBooking {
  const { status } = booking;
  if (status === "on_hold") {
    // The SDK holds nothing: one that is on hold is not booked yet.
    return { status: "on_request", supplierReference: booking.supplierRef };
  }
  return {
    status,
    ...(booking.supplierRef && { supplierReference: booking.supplierRef }),
    ...(status === "ticketed" && { tickets: booking.tickets }),
    ...("providerState" in booking &&
      booking.providerState && { providerState: booking.providerState }),
  };
}

export function createConnectorProvider(
  options: ConnectorProviderOptions
): TravelProviderV1 {
  const { connector, settings } = options;
  const { manifest } = connector;
  const provider = manifest.id;
  const environment = settings.environment ?? "live";
  const cache = createMemoryConnectorCache();
  // Read at each call: a runtime may set its `fetch` after this module loads.
  const plainFetch: FetchFunction = (input, init) =>
    (settings.fetch ?? globalThis.fetch)(input, init);
  const isMoved = environment === "live" && options.liveOrigins !== undefined;
  const connectorEnvironment = isMoved ? "test" : environment;
  const fetchOf = (): FetchFunction => {
    if (isMoved && options.liveOrigins) {
      let moved = plainFetch;
      for (const [origin, url] of Object.entries(options.liveOrigins())) {
        moved = withBaseURL(moved, origin, url);
      }
      return moved;
    }
    return settings.baseURL === undefined
      ? plainFetch
      : withBaseURL(
          plainFetch,
          manifest.egress.hosts.map((host) => `https://${host}`),
          settings.baseURL
        );
  };

  const contextOf = (storedProducts?: StoredProducts) =>
    createConnectorContext({
      cache,
      credential: options.credential(),
      emitLog: (line) => settings.onLog?.(line.message, line.fields),
      // By default it prints every call to the console, which is the app's.
      emitTrace: () => undefined,
      environment: connectorEnvironment,
      fetch: fetchOf() as typeof fetch,
      manifest,
      ...(storedProducts && { storedProducts }),
    });

  const can = (operation: OperationName | "issueOffer") =>
    connector[operation] !== undefined;

  async function run<A>(
    effect: Effect.Effect<A, RunError>,
    call: { abortSignal?: AbortSignal; write?: WriteCall } = {}
  ): Promise<A> {
    call.abortSignal?.throwIfAborted();
    const exit = await Effect.runPromiseExit(effect, {
      signal: call.abortSignal,
    });
    if (Exit.isSuccess(exit)) {
      return exit.value;
    }
    call.abortSignal?.throwIfAborted();
    throw toTravelError(exit.cause, provider, call.write);
  }

  const catalog =
    options.catalog &&
    cachedLoad(async () => {
      const items: ProductContent[] = [];
      let cursor = null as string | null;
      let start: string | null;
      // A run that reaches its deadline ends with the pages it read: the rest
      // comes from the next one. Half a list is never kept.
      do {
        start = cursor;
        await run(
          Stream.runForEach(
            runSyncContent(connector, start, contextOf()),
            (page) =>
              Effect.sync(() => {
                items.push(...page.items);
                cursor = page.nextCursor;
              })
          )
        );
        if (cursor !== null && cursor === start) {
          throw new ProviderError({ provider, reason: "invalid_response" });
        }
      } while (cursor !== null);
      return catalogOf(provider, items);
    }, options.catalog.ttlMs ?? DAY_MS);

  function assertWrites(operation: string): void {
    const { writeEnvironments } = manifest;
    if (
      writeEnvironments &&
      !writeEnvironments.includes(connectorEnvironment)
    ) {
      throw new UnsupportedOperationError({
        message: `${provider} can't ${operation} in the ${environment} environment.`,
        operation,
        provider,
      });
    }
  }

  async function* doSearch(
    request: SearchRequest,
    abortSignal: AbortSignal | undefined
  ): AsyncGenerator<SearchPart> {
    const context = contextOf(await catalog?.());
    abortSignal?.throwIfAborted();
    const notices: SearchPart[] = [];
    const offers = runSearch(connector, request, context, {
      onNotice: ({ stay }) => {
        notices.push({ notice: stay, type: "notice" });
      },
    }).pipe(
      Stream.interruptWhen(abortOf(abortSignal)),
      Stream.map((drafts) => ({
        offers: drafts.map((draft) => toProviderOffer(draft, request.parties)),
      })),
      // As an element: an iterable would throw it without its type.
      Stream.catchCause((cause) =>
        Stream.succeed({ error: toTravelError(cause, provider) })
      )
    );
    for await (const part of Stream.toAsyncIterable(offers)) {
      abortSignal?.throwIfAborted();
      yield* notices.splice(0);
      if ("error" in part) {
        throw part.error;
      }
      yield { offers: part.offers, type: "offers" };
    }
    abortSignal?.throwIfAborted();
    yield* notices;
  }

  const books = can("book") || can("issueOffer");
  return {
    ...(books && {
      doBook: async ({ offer, parties, reference }) => {
        assertWrites("book");
        const input = {
          offer: toStoredOffer(offer, "book"),
          ourReference: parsedReference(reference),
          parties: parsed(partySchema.array(), parties, "parties"),
        };
        assertSameTravellers(offer, input.parties);
        const write: WriteCall = { operation: "book", reference };
        const context = contextOf();
        if (can("book")) {
          return toBooking(
            await run(runOperation(connector, "book", input, context), {
              write,
            })
          );
        }
        const issued = await run(runIssueOffer(connector, input, context), {
          write,
        });
        return {
          documentReferences: issued.documentRefs,
          ...(issued.providerState && { providerState: issued.providerState }),
          status: "issued",
          supplierReference: issued.supplierRef,
        };
      },
    }),
    ...(can("cancel") && {
      doCancel: ({ reference, supplierReference }) => {
        assertWrites("cancel");
        return run(
          runOperation(
            connector,
            "cancel",
            { id: parsedReference(reference), supplierRef: supplierReference },
            contextOf()
          ),
          { write: { operation: "cancel", reference } }
        );
      },
    }),
    ...(can("testConnection") && {
      doCheckCredentials: ({ abortSignal }) =>
        run(runOperation(connector, "testConnection", {}, contextOf()), {
          abortSignal,
        }),
    }),
    ...(can("fetchDocuments") && {
      doGetDocuments: async (call) => {
        const parties: Party[] | undefined =
          call.parties && parsed(partySchema.array(), call.parties, "parties");
        const documents = await run(
          runOperation(
            connector,
            "fetchDocuments",
            {
              ...(parties && { parties }),
              providerState: call.providerState ?? {},
              supplierRef: call.supplierReference,
            },
            contextOf()
          ),
          { abortSignal: call.abortSignal }
        );
        return documents;
      },
    }),
    ...(can("recheck") && {
      doRecheck: async ({ abortSignal, offer }) => {
        const { available, offer: answer } = await run(
          runOperation(
            connector,
            "recheck",
            toStoredOffer(offer, "recheck"),
            contextOf(await catalog?.())
          ),
          { abortSignal }
        );
        return { available, offer: recheckedOffer(offer, answer, provider) };
      },
    }),
    ...(can("retrieveBooking") && {
      doRetrieveBooking: async ({ abortSignal, reference }) => {
        const found = await run(
          runOperation(
            connector,
            "retrieveBooking",
            parsedReference(reference),
            contextOf()
          ),
          { abortSignal }
        );
        return found && toBooking(found);
      },
    }),
    doSearch: ({ abortSignal, request }) =>
      doSearch(parsed(searchRequestSchema, request, "request"), abortSignal),
    provider,
    specificationVersion: "v1",
    verticals: manifest.verticals,
  };
}
