import { searchRequestSchema } from "@travel-sdk/connector-kit/contract/search";
import type { Party } from "@travel-sdk/provider";
import { expect, test, vi } from "vitest";

import { toSearchRequest } from "./agent-search.ts";
import { createTravelTools, type TravelToolsOptions } from "./agent.ts";
import {
  createMockProvider,
  type MockProviderOptions,
  mockStayOffer,
} from "./test.ts";
import { createTravel } from "./travel.ts";

const LISBON = { country: "PT", iataCode: "LIS", name: "Lisbon" };
const MADRID = { country: "ES", iataCode: "MAD", name: "Madrid" };
const TRAVELLERS: Party[] = [
  {
    age: 34,
    familyName: "Sample",
    givenName: "Ada",
    residenceCountry: "AR",
    type: "adult",
  },
];
const SEARCH = {
  destination: LISBON,
  endDate: "2027-03-07",
  startDate: "2027-03-03",
  travellerAges: [34],
  vertical: "stay",
};
const SELLER_LINK = "https://seller.example/tours/1?campaign=abc";

const walk = () => ({
  activity: {
    date: "2027-03-03",
    place: { country: "PT", name: "Lisbon" },
    rating: { average: 4.8, reviewCount: 53, source: "Seller" },
    title: "Old Town walk",
    units: [{ name: "Traveler", quantity: 1 }],
  },
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  policies: [],
  price: { gross: { amount: 1850, currency: "USD" } },
  providerState: {},
  redirect: {
    priceBasis: "from_per_person" as const,
    seller: "Seller",
    url: SELLER_LINK,
  },
  supplierReference: "walk-1",
  vertical: "activity" as const,
});

function toolsOf(
  mock: MockProviderOptions = {},
  options: Partial<TravelToolsOptions> = {}
) {
  const provider = createMockProvider(mock);
  const tools = createTravelTools({
    residenceCountry: "AR",
    travel: createTravel({ providers: [provider] }),
    ...options,
  });
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) {
      throw new Error(`No tool named ${name}`);
    }
    return tool.execute(input) as Promise<Record<string, unknown>>;
  };
  const firstOffer = async () => {
    const { offers } = (await run("search_travel", SEARCH)) as {
      offers: { offerId: string }[];
    };
    return offers[0]?.offerId ?? "";
  };
  return { firstOffer, names: tools.map(({ name }) => name), provider, run };
}

const approved = { approve: () => true, travellers: () => TRAVELLERS };

test("without approval and travellers there is no booking tool", () => {
  expect(toolsOf().names).not.toContain("book_offer");
  expect(toolsOf({}, { approve: () => true }).names).not.toContain(
    "book_offer"
  );
  expect(toolsOf({}, approved).names).toContain("book_offer");
});

test.each([
  ["a stay", "child", { endDate: "2027-03-07", vertical: "stay" }],
  ["one day", "child", { endDate: "2027-03-03", vertical: "activity" }],
  ["no end", "child", { vertical: "insurance" }],
  ["a one-way flight", "adult", { origin: MADRID, vertical: "flight" }],
  [
    "a round trip",
    "adult",
    { endDate: "2027-03-07", origin: MADRID, vertical: "flight" },
  ],
  [
    "a same-day return",
    "adult",
    { endDate: "2027-03-03", origin: MADRID, vertical: "flight" },
  ],
])("the contract accepts the search of %s", (_, teenager, input) => {
  const request = toSearchRequest(
    {
      destination: LISBON,
      startDate: "2027-03-03",
      travellerAges: [34, 13, 1],
      ...input,
    },
    "AR"
  );

  expect(searchRequestSchema.safeParse(request).error).toBeUndefined();
  expect(request.parties.map((party) => party.type)).toEqual([
    "adult",
    teenager,
    "infant",
  ]);
});

test("search shows the model few offers, readable, and how many there are", async () => {
  const { run } = toolsOf(
    {
      offers: [
        mockStayOffer({ hotel: "Hotel Alfama", total: 61_000 }),
        mockStayOffer({ total: 48_200 }),
      ],
    },
    { maxOffers: 1 }
  );

  await expect(run("search_travel", SEARCH)).resolves.toMatchObject({
    complete: true,
    offers: [
      {
        price: "$482.00",
        summary: "Hotel Tejo, Double, Breakfast, 4 nights",
      },
    ],
    totalOffers: 2,
  });
});

test("a provider that failed makes the search incomplete", async () => {
  const { run } = toolsOf({ searchError: new Error("down") });

  await expect(run("search_travel", SEARCH)).resolves.toEqual({
    complete: false,
    offers: [],
    totalOffers: 0,
  });
});

test("input the model got wrong comes back as an error it can fix", async () => {
  const { provider, run } = toolsOf();

  await expect(
    run("search_travel", { ...SEARCH, vertical: "flight" })
  ).resolves.toMatchObject({ error: { code: "ToolInputError" } });
  await expect(
    run("check_offer", { offerId: "made-up" })
  ).resolves.toMatchObject({ error: { code: "ToolInputError" } });
  expect(provider.searches).toHaveLength(0);
});

test("a booking goes out with the price that was approved", async () => {
  const approve = vi.fn().mockResolvedValue(true);
  const { firstOffer, provider, run } = toolsOf(
    {
      recheck: () => ({
        available: true,
        offer: mockStayOffer({ total: 50_000 }),
      }),
    },
    { ...approved, approve }
  );

  const booked = await run("book_offer", { offerId: await firstOffer() });

  expect(approve.mock.calls[0]?.[0].total).toEqual({
    amount: 50_000,
    currency: "USD",
  });
  expect(booked).toMatchObject({ locator: "MOCK-1", status: "confirmed" });
  expect([...provider.bookings.keys()]).toEqual([booked.bookingId]);
  await expect(
    run("get_booking", { bookingId: booked.bookingId })
  ).resolves.toEqual(booked);
});

test("an offer is booked once, however many times it is asked for", async () => {
  const { firstOffer, provider, run } = toolsOf({}, approved);
  const offerId = await firstOffer();

  const [first, second] = await Promise.all([
    run("book_offer", { offerId }),
    run("book_offer", { offerId }),
  ]);
  const third = await run("book_offer", { offerId });

  expect(second).toEqual(first);
  expect(third).toEqual(first);
  expect(provider.bookings.size).toBe(1);
});

test("a booking nobody can confirm is not made again", async () => {
  const { firstOffer, provider, run } = toolsOf(
    { book: "outcome_unknown" },
    approved
  );
  const offerId = await firstOffer();

  const lost = await run("book_offer", { offerId });
  expect(lost).toMatchObject({ status: "unknown" });
  await expect(run("book_offer", { offerId })).resolves.toMatchObject({
    bookingId: lost.bookingId,
    status: "unknown",
  });
  expect(provider.bookings.size).toBe(1);
  await expect(
    run("get_booking", { bookingId: lost.bookingId })
  ).resolves.toMatchObject({ status: "confirmed" });
});

test("what the supplier refused can be tried again", async () => {
  const approve = vi.fn().mockResolvedValue(true);
  const { firstOffer, run } = toolsOf(
    { book: "rejected" },
    { ...approved, approve }
  );
  const offerId = await firstOffer();

  const refused = { error: { code: "ProviderError" } };
  await expect(run("book_offer", { offerId })).resolves.toMatchObject(refused);
  await expect(run("book_offer", { offerId })).resolves.toMatchObject(refused);
  expect(approve).toHaveBeenCalledTimes(2);
});

test("a store of the app carries the offers to other tools", async () => {
  const kept = new Map<string, string>();
  const store = {
    get: (key: string) => JSON.parse(kept.get(key) ?? "null") as unknown,
    set: (key: string, value: unknown) => {
      kept.set(key, JSON.stringify(value));
    },
  };
  const offerId = await toolsOf({}, { store }).firstOffer();
  const later = toolsOf({}, { ...approved, store });

  await expect(later.run("book_offer", { offerId })).resolves.toMatchObject({
    status: "confirmed",
  });
});

test.each([[false], [undefined], ["yes"]])(
  "an approval of %s books nothing",
  async (answer) => {
    const { firstOffer, provider, run } = toolsOf(
      {},
      { ...approved, approve: () => answer as boolean }
    );

    await expect(
      run("book_offer", { offerId: await firstOffer() })
    ).resolves.toEqual({ status: "not_approved" });
    expect(provider.bookings.size).toBe(0);
  }
);

test("an offer that sold out is not taken to approval", async () => {
  const approve = vi.fn().mockResolvedValue(true);
  const { firstOffer, run } = toolsOf(
    { recheck: (offer) => ({ available: false, offer }) },
    { ...approved, approve }
  );

  await expect(
    run("book_offer", { offerId: await firstOffer() })
  ).resolves.toEqual({ status: "not_available" });
  expect(approve).not.toHaveBeenCalled();
});

test("an offer bought elsewhere comes with its link and is never booked", async () => {
  const approve = vi.fn().mockResolvedValue(true);
  const { provider, run } = toolsOf(
    { offers: [walk()], verticals: ["activity"] },
    { ...approved, approve }
  );
  const { offers } = (await run("search_travel", {
    ...SEARCH,
    vertical: "activity",
  })) as { offers: { offerId: string }[] };

  expect(offers).toMatchObject([
    {
      buyAt: { seller: "Seller", url: SELLER_LINK },
      price: "from $18.50 per person",
      rating: "4.8 out of 5 (53 reviews, Seller)",
      // No day: the traveller picks it on the seller's site.
      summary: "Old Town walk",
    },
  ]);
  for (const name of ["book_offer", "check_offer"]) {
    await expect(run(name, { offerId: offers[0]?.offerId })).resolves.toEqual({
      buyAt: { seller: "Seller", url: SELLER_LINK },
      status: "bought_elsewhere",
    });
  }
  expect(approve).not.toHaveBeenCalled();
  expect(provider.bookings.size).toBe(0);
});
