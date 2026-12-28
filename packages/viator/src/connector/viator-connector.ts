import {
  type Connector,
  type ConnectorError,
  type ConnectorManifest,
  defineConnector,
  InvalidCredentials,
  type OfferDraft,
  SupplierRejected,
  SupplierUnavailable,
} from "@travel-sdk/connector-kit/connector";
import type { ConnectorContext } from "@travel-sdk/connector-kit/context";
import type { ConnectorId } from "@travel-sdk/connector-kit/contract/connector";
import type { Place } from "@travel-sdk/connector-kit/contract/place";
import type { SearchRequest } from "@travel-sdk/connector-kit/contract/search";
import { Clock, Effect, Stream } from "effect";

import {
  cacheKeyOf,
  type CountryDestination,
  decodeDestinations,
  destinationFor,
  destinationsIn,
  destinationsOf,
  encodeDestinations,
  VIATOR_PLACE_KEY,
} from "./destinations.ts";
import {
  type DropReason,
  isRecord,
  parseJson,
  recordsOf,
  viatorProductOf,
} from "./viator-api.ts";

const VIATOR_CONNECTOR_ID: ConnectorId = "viator";

const TEST_BASE_URL = "https://api.sandbox.viator.com";

const LIVE_BASE_URL = "https://api.viator.com";

const PRODUCTS_PER_SEARCH = 30;

const DESTINATIONS_PER_TEXT_SEARCH = 10;

const LANGUAGE = "en-US";

const CURRENCY = "USD";

const MINUTE_MS = 60_000;

const DAY_MS = 24 * 60 * MINUTE_MS;

const OFFER_VALIDITY_MS = 60 * MINUTE_MS;

const DESTINATIONS_TTL_MS = 12 * 60 * MINUTE_MS;

const UNAUTHORIZED = 401;

const FORBIDDEN = 403;

const SERVER_ERROR = 500;

const VIATOR_MANIFEST: ConnectorManifest = {
  cache: { ttlMs: 15 * MINUTE_MS },
  capabilities: ["search"],

  credentialSchema: {
    additionalProperties: false,
    properties: {
      apiKey: {
        minLength: 1,
        type: "string",
      },
    },
    required: ["apiKey"],
    type: "object",
  },
  egress: {
    hosts: [new URL(TEST_BASE_URL).host, new URL(LIVE_BASE_URL).host],
    requiresFixedIp: false,
  },
  id: VIATOR_CONNECTOR_ID,

  limits: { maxConcurrency: 4, requestsPerSecond: 2 },
  rejectsDuplicateReference: false,

  timeouts: { bookMs: 10_000, searchMs: 10_000 },
  verticals: ["activity"],
  version: "1.0.0",
};

const rejected = (supplierCode: string) =>
  Effect.fail(new SupplierRejected({ supplierCode }));

function callViator(
  ctx: ConnectorContext,
  label: string,
  path: string,
  body?: Readonly<Record<string, unknown>>
): Effect.Effect<unknown, ConnectorError> {
  const baseUrl = ctx.environment === "test" ? TEST_BASE_URL : LIVE_BASE_URL;
  return ctx.http
    .request({
      ...(body === undefined
        ? { method: "GET" }
        : { body: JSON.stringify(body), idempotent: true, method: "POST" }),
      headers: {
        accept: "application/json;version=2.0",
        "accept-language": LANGUAGE,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        "exp-api-key": ctx.credential.apiKey ?? "",
      },
      label,
      url: `${baseUrl}/partner${path}`,
    })
    .pipe(
      Effect.flatMap(
        ({ status, text }): Effect.Effect<unknown, ConnectorError> => {
          if (status === UNAUTHORIZED || status === FORBIDDEN) {
            return Effect.fail(new InvalidCredentials());
          }
          if (status >= SERVER_ERROR) {
            return Effect.fail(new SupplierUnavailable({ status }));
          }
          return status >= 200 && status < 300
            ? Effect.succeed(parseJson(text))
            : rejected(`http_${status}`);
        }
      )
    );
}

function countryDestinations(
  ctx: ConnectorContext,
  country: string
): Effect.Effect<CountryDestination[], ConnectorError> {
  return Effect.gen(function* () {
    const key = cacheKeyOf(country);
    const cached = decodeDestinations(ctx.cache.get(key));
    if (cached !== undefined) {
      return cached;
    }
    const all = destinationsOf(
      yield* callViator(ctx, "destinations", "/destinations")
    );
    if (all === undefined || all.length === 0) {
      return yield* rejected("destinations_unreadable");
    }
    const inCountry = destinationsIn(all, country);
    if (inCountry.length === 0) {
      ctx.log("viator.country_unmapped", { country });
    }
    ctx.cache.set(key, encodeDestinations(inCountry), DESTINATIONS_TTL_MS);
    return inCountry;
  });
}

type Destination = Pick<CountryDestination, "id" | "name">;

function destinationOf(
  ctx: ConnectorContext,
  place: Place
): Effect.Effect<Destination | undefined, ConnectorError> {
  return Effect.gen(function* () {
    const known = place.supplierPlaceIds?.[VIATOR_PLACE_KEY];
    if (known !== undefined) {
      return { id: known, name: place.name };
    }
    const inCountry = yield* countryDestinations(ctx, place.country);
    const listed = destinationFor(inCountry, place);
    return listed !== undefined || inCountry.length === 0
      ? listed
      : yield* searchedDestination(ctx, place.name, inCountry);
  });
}

function searchedDestination(
  ctx: ConnectorContext,
  name: string,
  inCountry: readonly CountryDestination[]
): Effect.Effect<Destination | undefined, ConnectorError> {
  return Effect.map(
    callViator(ctx, "destination-search", "/search/freetext", {
      currency: CURRENCY,
      searchTerm: name,
      searchTypes: [
        {
          pagination: { count: DESTINATIONS_PER_TEXT_SEARCH, start: 1 },
          searchType: "DESTINATIONS",
        },
      ],
    }),
    (body) => {
      const answer =
        isRecord(body) && isRecord(body.destinations)
          ? recordsOf(body.destinations.results)
          : [];
      const byId = new Map(inCountry.map((item) => [item.id, item]));
      return answer
        .map(({ id }) => byId.get(String(id)))
        .find((destination) => destination !== undefined);
    }
  );
}

const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) - DAY_MS)
    .toISOString()
    .slice(0, 10);

function searchActivities(
  req: SearchRequest,
  ctx: ConnectorContext
): Stream.Stream<readonly OfferDraft[], ConnectorError> {
  return Stream.unwrap(
    Effect.gen(function* () {
      if (req.vertical !== "activity") {
        return yield* rejected("vertical_unsupported");
      }
      const destination = yield* destinationOf(ctx, req.place);
      if (destination === undefined) {
        ctx.log("viator.destination_unmapped", { country: req.place.country });
        return Stream.empty;
      }
      const answer = yield* callViator(ctx, "search", "/products/search", {
        currency: CURRENCY,
        filtering: {
          destination: destination.id,

          endDate: dayBefore(req.dates.end),
          startDate: req.dates.start,
        },
        pagination: { count: PRODUCTS_PER_SEARCH, start: 1 },
        sorting: { sort: "DEFAULT" },
      });
      if (!(isRecord(answer) && Array.isArray(answer.products))) {
        return yield* rejected("search_unreadable");
      }
      const now = yield* Clock.currentTimeMillis;
      const expiresAt = new Date(now + OFFER_VALIDITY_MS).toISOString();
      const place: Place = {
        country: req.place.country,
        name: destination.name,
        supplierPlaceIds: { [VIATOR_PLACE_KEY]: destination.id },
      };
      const drafts: OfferDraft[] = [];
      const dropped = new Map<DropReason, number>();
      for (const item of recordsOf(answer.products)) {
        const product = viatorProductOf(item);
        if (typeof product === "string") {
          dropped.set(product, (dropped.get(product) ?? 0) + 1);
          continue;
        }
        drafts.push({
          activity: {
            ...product.activity,
            date: req.dates.start,
            place,
            units: [{ name: "Traveler", quantity: req.parties.length }],
          },
          expiresAt,
          gross: product.price,
          net: product.price,
          policies: product.policies,
          providerState: { productCode: product.code },
          redirect: product.redirect,
          supplierRef: product.code,
          vertical: "activity",
        });
      }
      for (const [reason, products] of dropped) {
        ctx.log("viator.products_dropped", { products, reason });
      }
      return drafts.length === 0 ? Stream.empty : Stream.make(drafts);
    })
  );
}

export function createViatorConnector(): Connector {
  return defineConnector({
    manifest: VIATOR_MANIFEST,
    search: searchActivities,
  });
}
