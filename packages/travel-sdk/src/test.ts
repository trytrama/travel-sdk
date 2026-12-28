/** A provider for your tests: it answers what you tell it, with no network. */
import {
  OutcomeUnknownError,
  type Party,
  type ProviderBooking,
  ProviderError,
  type ProviderOffer,
  type SearchRequest,
  type TravelProviderV1,
  type Vertical,
} from "@travel-sdk/provider";

export interface MockProviderOptions {
  /**
   * What a booking gets. `outcome_unknown` is the answer that never arrived:
   * the booking exists, and only `retrieveBooking` says so. Without it the
   * provider books and confirms.
   */
  book?:
    | "outcome_unknown"
    | "rejected"
    | ((call: {
        offer: ProviderOffer;
        parties: readonly Party[];
        reference: string;
      }) => ProviderBooking);
  /** The offers of every search, or what makes them from the request. */
  offers?:
    | readonly ProviderOffer[]
    | ((request: SearchRequest) => readonly ProviderOffer[]);
  /** `mock` by default. */
  provider?: string;
  /** What a recheck answers. The same offer, available, by default. */
  recheck?: (offer: ProviderOffer) => {
    available: boolean;
    offer: ProviderOffer;
  };
  /** Makes every search fail. */
  searchError?: Error;
  verticals?: readonly Vertical[];
}

export interface MockProvider extends TravelProviderV1 {
  /** Every booking it made, by reference. */
  readonly bookings: ReadonlyMap<string, ProviderBooking>;
  /** Every search it got. */
  readonly searches: readonly SearchRequest[];
}

/** Two hotels in Lisbon, for a test that needs any offer. */
export function mockStayOffer(
  overrides: { hotel?: string; total?: number } = {}
): ProviderOffer {
  const hotel = overrides.hotel ?? "Hotel Tejo";
  return {
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    policies: [{ refundable: true, type: "cancellation" }],
    price: { net: { amount: overrides.total ?? 48_200, currency: "USD" } },
    providerState: {},
    stay: {
      checkIn: "2027-03-03",
      checkOut: "2027-03-07",
      hotel: { category: 4, name: hotel },
      nights: 4,
      place: { country: "PT", name: "Lisbon" },
      rooms: [
        {
          board: "Breakfast",
          occupancy: { adults: 2, childrenAges: [] },
          roomType: "Double",
        },
      ],
    },
    supplierReference: `mock-${hotel}`,
    vertical: "stay",
  };
}

export function createMockProvider(
  options: MockProviderOptions = {}
): MockProvider {
  const name = options.provider ?? "mock";
  const offers = options.offers ?? [mockStayOffer()];
  const bookings = new Map<string, ProviderBooking>();
  const searches: SearchRequest[] = [];
  return {
    bookings,
    doBook: async (call) => {
      if (options.book === "rejected") {
        throw new ProviderError({ provider: name, reason: "rejected" });
      }
      const booking: ProviderBooking =
        typeof options.book === "function"
          ? options.book(call)
          : {
              status: "confirmed",
              supplierReference: `MOCK-${bookings.size + 1}`,
            };
      bookings.set(call.reference, booking);
      if (options.book === "outcome_unknown") {
        throw new OutcomeUnknownError({
          operation: "book",
          provider: name,
          reference: call.reference,
        });
      }
      return booking;
    },
    doCancel: async ({ reference }) => {
      const booking = bookings.get(reference);
      if (booking) {
        bookings.set(reference, { ...booking, status: "cancelled" });
      }
      return { status: "cancelled" };
    },
    doCheckCredentials: async () => undefined,
    doRecheck: async ({ offer }) =>
      options.recheck?.(offer) ?? { available: true, offer },
    doRetrieveBooking: async ({ reference }) => bookings.get(reference) ?? null,
    async *doSearch({ request }) {
      searches.push(request);
      if (options.searchError) {
        throw options.searchError;
      }
      yield {
        offers: typeof offers === "function" ? offers(request) : offers,
        type: "offers",
      };
    },
    provider: name,
    searches,
    specificationVersion: "v1",
    verticals: options.verticals ?? ["stay"],
  };
}
