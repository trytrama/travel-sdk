import {
  LoadSettingError,
  type Party,
  ProviderError,
  type SearchRequest,
  type TravelProviderV1,
} from "@travel-sdk/provider";
import { createBookingReference } from "@travel-sdk/provider-utils";
import { expect, test, vi } from "vitest";

import { offerPrice } from "./offer.ts";
import { createMockProvider, mockStayOffer } from "./test.ts";
import { createTravel } from "./travel.ts";

const PARTIES: Party[] = [
  {
    age: 34,
    familyName: "Sample",
    givenName: "Ada",
    residenceCountry: "AR",
    type: "adult",
  },
];
const REQUEST = {
  dates: { end: "2027-03-07", start: "2027-03-03" },
  parties: PARTIES,
  place: { country: "PT", name: "Lisbon" },
  vertical: "stay",
} satisfies SearchRequest;

/** A provider that never answers and says when it was told to stop. */
function silentProvider(provider: string) {
  let stopped = false;
  const silent: TravelProviderV1 = {
    async *doSearch({ abortSignal }) {
      yield { offers: [mockStayOffer({ hotel: "First" })], type: "offers" };
      await new Promise((_, reject) => {
        abortSignal?.addEventListener("abort", () => {
          stopped = true;
          reject(abortSignal.reason);
        });
      });
    },
    provider,
    specificationVersion: "v1",
    verticals: ["stay"],
  };
  return { silent, wasStopped: () => stopped };
}

async function anOffer(provider: TravelProviderV1) {
  const travel = createTravel({ providers: [provider] });
  const { offers } = await travel.search(REQUEST);
  const [offer] = offers;
  if (!offer) {
    throw new Error("The search found nothing.");
  }
  return { offer, travel };
}

test("one search asks every provider that sells it and sorts by price", async () => {
  const cars = createMockProvider({ provider: "cars", verticals: ["car"] });
  const travel = createTravel({
    providers: [
      createMockProvider({
        offers: [mockStayOffer({ total: 900 })],
        provider: "a",
      }),
      createMockProvider({
        offers: [mockStayOffer({ total: 500 })],
        provider: "b",
      }),
      cars,
    ],
  });

  const { offers, providers } = await travel.search(REQUEST);

  expect(
    offers.map(({ price, provider }) => [provider, price.net?.amount])
  ).toEqual([
    ["b", 500],
    ["a", 900],
  ]);
  expect(new Set(offers.map(({ id }) => id)).size).toBe(2);
  expect(providers).toHaveLength(2);
  expect(cars.searches).toHaveLength(0);
});

test("a provider that fails is reported and the rest still answer", async () => {
  const travel = createTravel({
    providers: [
      createMockProvider(),
      createMockProvider({
        provider: "down",
        searchError: new ProviderError({
          provider: "down",
          reason: "unavailable",
        }),
      }),
    ],
  });

  const { offers, providers } = await travel.search(REQUEST);

  expect(offers).toHaveLength(1);
  expect(providers.find(({ provider }) => provider === "down")).toMatchObject({
    error: { reason: "unavailable" },
    status: "failed",
  });
});

test("a missing key fails the search, so it is not taken for no results", async () => {
  const travel = createTravel({
    providers: [
      createMockProvider({ searchError: new LoadSettingError("No key.") }),
    ],
  });

  await expect(travel.search(REQUEST)).rejects.toThrow("No key.");
});

test("past the time the offers that arrived come back and the provider is told to stop", async () => {
  const { silent, wasStopped } = silentProvider("slow");
  const travel = createTravel({ providers: [silent, createMockProvider()] });

  const { offers, providers } = await travel.search(REQUEST, { timeoutMs: 30 });

  expect(offers).toHaveLength(2);
  expect(providers.find(({ provider }) => provider === "slow")).toMatchObject({
    error: { reason: "timeout" },
    offerCount: 1,
    status: "failed",
  });
  expect(wasStopped()).toBe(true);
});

test("who stops reading a stream stops the providers", async () => {
  const { silent, wasStopped } = silentProvider("slow");
  const travel = createTravel({ providers: [silent] });

  for await (const event of travel.streamSearch(REQUEST)) {
    expect(event.type).toBe("offers");
    break;
  }

  await vi.waitFor(() => expect(wasStopped()).toBe(true));
});

test("the app's abort rejects with its own reason", async () => {
  const { silent } = silentProvider("slow");
  const travel = createTravel({ providers: [silent] });
  const reason = new Error("The user left.");
  const app = new AbortController();
  setTimeout(() => app.abort(reason), 10);

  await expect(
    travel.search(REQUEST, { abortSignal: app.signal })
  ).rejects.toBe(reason);
});

test("the wrong providers are said before anybody is asked", async () => {
  const mock = createMockProvider();
  expect(() => createTravel({ providers: [mock, mock] })).toThrow("twice");
  const travel = createTravel({ providers: [mock] });

  await expect(
    travel.search(REQUEST, { providers: ["other"] })
  ).rejects.toThrow("There is no `other`");
  await expect(
    travel.search({ ...REQUEST, vertical: "activity" })
  ).rejects.toThrow("sells `activity`");
});

test("an offer survives JSON and is booked by its provider", async () => {
  const mock = createMockProvider();
  const { offer, travel } = await anOffer(mock);
  const reference = createBookingReference();

  const booking = await travel.book({
    maxTotal: offerPrice(offer),
    offer: JSON.parse(JSON.stringify(offer)) as typeof offer,
    parties: PARTIES,
    reference,
  });

  expect(booking).toEqual({
    provider: "mock",
    reference,
    status: "confirmed",
    supplierReference: "MOCK-1",
  });
  await expect(travel.retrieveBooking(booking)).resolves.toEqual(booking);
  await expect(travel.cancel(booking)).resolves.toEqual({
    status: "cancelled",
  });
});

test("over maxTotal nothing is booked and the new price comes back", async () => {
  const mock = createMockProvider({
    recheck: () => ({
      available: true,
      offer: mockStayOffer({ total: 50_000 }),
    }),
  });
  const { offer, travel } = await anOffer(mock);

  await expect(
    travel.book({ maxTotal: offerPrice(offer), offer, parties: PARTIES })
  ).rejects.toMatchObject({
    name: "PriceChangedError",
    offer: { id: offer.id },
    total: { amount: 50_000, currency: "USD" },
  });
  await expect(
    travel.book({
      maxTotal: { amount: 9_999_999, currency: "EUR" },
      offer,
      parties: PARTIES,
    })
  ).rejects.toMatchObject({ argument: "maxTotal.currency" });
  expect(mock.bookings.size).toBe(0);
});

test.each([
  [
    "expired",
    { expiresAt: "2020-01-01T00:00:00Z" },
    { name: "OfferUnavailableError", reason: "expired" },
  ],
  [
    "sold by another site",
    {
      redirect: {
        priceBasis: "total" as const,
        seller: "Seller",
        url: "https://seller.example",
      },
    },
    { name: "OfferRedirectError", url: "https://seller.example" },
  ],
])("an offer %s is not booked", async (_, change, error) => {
  const mock = createMockProvider();
  const { offer, travel } = await anOffer(mock);

  await expect(
    travel.book({
      maxTotal: offerPrice(offer),
      offer: { ...offer, ...change },
      parties: PARTIES,
    })
  ).rejects.toMatchObject(error);
  expect(mock.bookings.size).toBe(0);
});

test("a failure the provider did not foresee leaves the booking unknown", async () => {
  const mock = createMockProvider({
    book: () => {
      throw new TypeError("fetch failed");
    },
  });
  const { offer, travel } = await anOffer(mock);
  const reference = createBookingReference();

  await expect(
    travel.book({
      maxTotal: offerPrice(offer),
      offer,
      parties: PARTIES,
      reference,
    })
  ).rejects.toMatchObject({ name: "OutcomeUnknownError", reference });
});

test("a failure the provider did not foresee leaves the cancellation unknown", async () => {
  const { offer, travel } = await anOffer({
    ...createMockProvider(),
    doCancel: () => Promise.reject(new TypeError("fetch failed")),
  });
  const booking = await travel.book({
    maxTotal: offerPrice(offer),
    offer,
    parties: PARTIES,
  });

  await expect(travel.cancel(booking)).rejects.toMatchObject({
    name: "OutcomeUnknownError",
    operation: "cancel",
    reference: booking.reference,
  });
});

test("what a provider can't do is an error that says so", async () => {
  const { provider, specificationVersion, verticals, doSearch } =
    createMockProvider();
  const { offer, travel } = await anOffer({
    doSearch,
    provider,
    specificationVersion,
    verticals,
  });

  await expect(travel.recheck(offer)).rejects.toMatchObject({
    name: "UnsupportedOperationError",
    operation: "recheck",
  });
  await expect(travel.checkCredentials()).resolves.toEqual([
    { provider: "mock", status: "unchecked" },
  ]);
});
