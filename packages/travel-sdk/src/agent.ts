/**
 * Travel tools for an AI agent, in no framework's shape: a name, a
 * description, a JSON Schema and an `execute`. Any SDK that takes tools takes
 * these with a line of mapping.
 *
 * What the model can't do is decided here and not in a prompt:
 * - It never sees or writes a traveller's name or document. Your `travellers`
 *   callback gives them when the booking goes out.
 * - It never books on its own word. `book_offer` asks the supplier for the
 *   price now, shows it to your `approve` callback, and books with that price
 *   as the cap. Without `approve` and `travellers` the tool does not exist.
 *
 * An offer another site sells (`offer.redirect`) is never booked here: the
 * tools give its link, `buyAt`, for the traveller to buy it there.
 */
import {
  type Money,
  OfferRedirectError,
  OutcomeUnknownError,
  type Party,
  PriceChangedError,
  TravelSDKError,
  UnsupportedOperationError,
} from "@travel-sdk/provider";
import { createBookingReference } from "@travel-sdk/provider-utils";

import { isRecord, ToolInputError, toSearchRequest } from "./agent-search.ts";
import { describeOffer, formatMoney, type Offer, offerPrice } from "./offer.ts";
import type { Booking, Travel } from "./travel.ts";

const DEFAULT_MAX_OFFERS = 8;

export interface TravelTool {
  description: string;
  /** Runs the tool with the model's input. A refusal comes back as `error`. */
  execute: (input: unknown) => Promise<unknown>;
  /** JSON Schema of the input. */
  inputSchema: Record<string, unknown>;
  name: string;
}

/**
 * Where the tools keep the offers they showed and the bookings they made, so
 * that the model only handles ids. The values are plain JSON.
 */
export interface TravelToolsStore {
  get: (key: string) => Promise<unknown> | unknown;
  set: (key: string, value: unknown) => Promise<unknown> | unknown;
}

export interface BookingApproval {
  offer: Offer;
  /** One line that names what is being booked. */
  summary: string;
  /** The price the supplier confirmed a moment ago, and the booking's cap. */
  total: Money;
}

export interface TravelToolsOptions {
  /**
   * Asks a person, or your own rules, whether to book at this price. Only
   * `true` books.
   */
  approve?: (approval: BookingApproval) => Promise<boolean> | boolean;
  /** How many offers a search shows the model. 8 by default. */
  maxOffers?: number;
  /** ISO country where the travellers live. Suppliers price by it. */
  residenceCountry: string;
  /**
   * A `Map` in memory by default, which lasts as long as these tools. Pass
   * your own when the conversation goes on in another process.
   */
  store?: TravelToolsStore;
  travel: Travel;
  /** Who travels, with the data the supplier needs. The model never sees it. */
  travellers?: (offer: Offer) => Party[] | Promise<Party[]>;
}

const PLACE_SCHEMA = {
  additionalProperties: false,
  properties: {
    country: { description: "ISO 3166-1 alpha-2 code.", type: "string" },
    iataCode: {
      description: "Airport or city code. Required to search flights.",
      type: "string",
    },
    name: { description: "City or place name.", type: "string" },
  },
  required: ["name", "country"],
  type: "object",
};

const SEARCH_SCHEMA = {
  additionalProperties: false,
  properties: {
    destination: PLACE_SCHEMA,
    endDate: {
      description:
        "Last day, YYYY-MM-DD. For a flight, the return day; leave it out for a one-way.",
      type: "string",
    },
    origin: {
      ...PLACE_SCHEMA,
      description: "Where the flight leaves from. Only for flights.",
    },
    startDate: { description: "First day, YYYY-MM-DD.", type: "string" },
    travellerAges: {
      description: "The age of every traveller, one number each.",
      items: { maximum: 120, minimum: 0, type: "integer" },
      minItems: 1,
      type: "array",
    },
    vertical: {
      enum: ["stay", "flight", "activity", "package", "car", "insurance"],
      type: "string",
    },
  },
  required: ["vertical", "destination", "startDate", "travellerAges"],
  type: "object",
};

function idSchema(name: string, description: string) {
  return {
    additionalProperties: false,
    properties: { [name]: { description, type: "string" } },
    required: [name],
    type: "object",
  };
}

function readId(input: unknown, name: string): string {
  const value = isRecord(input) ? input[name] : undefined;
  if (typeof value !== "string" || value === "") {
    throw new ToolInputError(`\`${name}\` is required.`);
  }
  return value;
}

/** What the model may say of the price: a «from» is never a total. */
function showPrice(offer: Offer): string {
  const price = offerPrice(offer);
  return offer.redirect?.priceBasis === "from_per_person"
    ? `from ${formatMoney(price)} per person`
    : formatMoney(price);
}

function showRating(offer: Offer): string | undefined {
  const rating =
    offer.vertical === "activity" ? offer.activity.rating : undefined;
  return (
    rating &&
    `${rating.average} out of 5 (${rating.reviewCount} reviews, ${rating.source})`
  );
}

function showOffer(offer: Offer) {
  const cancellation = offer.policies.find(
    (policy) => policy.type === "cancellation"
  );
  return {
    // Only on an offer another site sells.
    ...(offer.redirect && {
      buyAt: { seller: offer.redirect.seller, url: offer.redirect.url },
    }),
    cancellation: cancellation && {
      penalty: cancellation.penalty && formatMoney(cancellation.penalty),
      refundable: cancellation.refundable,
      until: cancellation.deadline,
    },
    offerId: offer.id,
    price: showPrice(offer),
    rating: showRating(offer),
    summary: describeOffer(offer),
    validUntil: offer.expiresAt,
  };
}

/** What is booked here first; each group keeps its order, cheapest first. */
function bookableFirst(offers: Offer[]): Offer[] {
  return [
    ...offers.filter((offer) => !offer.redirect),
    ...offers.filter((offer) => offer.redirect),
  ];
}

/** What the store has of a booking the tools made. */
interface KeptBooking {
  booking: Pick<Booking, "provider" | "reference"> & Partial<Booking>;
  /** `unknown`: it may exist. Nobody books it again before checking. */
  status: Booking["status"] | "unknown";
  summary: string;
}

const offerKey = (id: string) => `offer:${id}`;
const bookingKey = (reference: string) => `booking:${reference}`;
/** The booking an offer became, so that it is booked once. */
const bookedKey = (offerId: string) => `booked:${offerId}`;

function showBooking({ booking, status, summary }: KeptBooking) {
  return {
    bookingId: booking.reference,
    locator: booking.supplierReference,
    status,
    summary,
  };
}

/** A refusal is an answer the model can work with, so it is not thrown. */
function runnable(
  run: (input: unknown) => Promise<unknown>
): TravelTool["execute"] {
  return async (input) => {
    try {
      return await run(input);
    } catch (error) {
      if (OfferRedirectError.isInstance(error)) {
        const { seller, url } = error;
        return { buyAt: { seller, url }, status: "bought_elsewhere" };
      }
      if (PriceChangedError.isInstance(error)) {
        return {
          error: {
            code: "PriceChangedError",
            message: error.message,
            price: formatMoney(error.total),
          },
        };
      }
      if (TravelSDKError.isInstance(error)) {
        return { error: { code: error.name, message: error.message } };
      }
      throw error;
    }
  };
}

interface ToolContext {
  store: TravelToolsStore;
  travel: Travel;
}

async function readOffer(
  { store }: ToolContext,
  input: unknown
): Promise<Offer> {
  const offer = await store.get(offerKey(readId(input, "offerId")));
  if (!offer) {
    throw new ToolInputError("There is no offer with that id. Search again.");
  }
  return offer as Offer;
}

/** The offer at its price of now, or as it was when nobody can say. */
async function priced({ store, travel }: ToolContext, offer: Offer) {
  try {
    const now = await travel.recheck(offer);
    await store.set(offerKey(offer.id), now.offer);
    return { ...now, checked: true };
  } catch (error) {
    if (UnsupportedOperationError.isInstance(error)) {
      return { available: true, checked: false, offer, priceChanged: false };
    }
    throw error;
  }
}

function bookingTool(
  context: ToolContext,
  approve: NonNullable<TravelToolsOptions["approve"]>,
  travellers: NonNullable<TravelToolsOptions["travellers"]>
): TravelTool {
  const { store, travel } = context;
  /** Two calls at once for one offer are one booking. */
  const inFlight = new Map<string, Promise<unknown>>();

  async function book(shown: Offer): Promise<unknown> {
    const before = (await store.get(bookedKey(shown.id))) as
      | KeptBooking
      | undefined;
    if (before && before.status !== "failed") {
      return showBooking(before);
    }
    const { available, offer } = await priced(context, shown);
    if (!available) {
      return { status: "not_available" };
    }
    const summary = describeOffer(offer);
    const total = offerPrice(offer);
    if ((await approve({ offer, summary, total })) !== true) {
      return { status: "not_approved" };
    }
    const reference = createBookingReference();
    const parties = await travellers(offer);
    const keep = async (kept: Omit<KeptBooking, "summary">) => {
      const entry = { ...kept, summary };
      await store.set(bookingKey(reference), entry);
      await store.set(bookedKey(shown.id), entry);
      return entry;
    };
    const key = { provider: offer.provider, reference };
    // Kept before the call: a process that dies halfway may have booked.
    await keep({ booking: key, status: "unknown" });
    try {
      const booking = await travel.book({
        maxTotal: total,
        offer,
        parties,
        reference,
      });
      return showBooking(await keep({ booking, status: booking.status }));
    } catch (error) {
      if (OutcomeUnknownError.isInstance(error)) {
        return {
          ...showBooking({ booking: key, status: "unknown", summary }),
          message:
            "The supplier did not say whether it booked. Do not book again: read it with get_booking, or a person has to ask the supplier.",
        };
      }
      await keep({ booking: key, status: "failed" });
      throw error;
    }
  }

  return {
    description:
      "Books an offer the traveller chose. It confirms the price with the supplier and asks for approval before booking, so call it once per choice. An offer with `buyAt` is not booked here: this returns `bought_elsewhere` and the link to give the traveller. Only a `confirmed`, `issued` or `ticketed` status means it is booked; `unknown` means it may be, and nobody should book it again.",
    execute: runnable(async (input) => {
      const offer = await readOffer(context, input);
      if (offer.redirect) {
        throw new OfferRedirectError(offer.redirect);
      }
      const running = inFlight.get(offer.id);
      if (running) {
        return await running;
      }
      const booking = book(offer).finally(() => inFlight.delete(offer.id));
      inFlight.set(offer.id, booking);
      return await booking;
    }),
    inputSchema: idSchema("offerId", "The `offerId` of a search result."),
    name: "book_offer",
  };
}

/** Where a booking the tools made stands, asked to its supplier. */
async function readBooking(
  { store, travel }: ToolContext,
  input: unknown
): Promise<unknown> {
  const key = bookingKey(readId(input, "bookingId"));
  const kept = (await store.get(key)) as KeptBooking | undefined;
  if (!kept) {
    throw new ToolInputError("There is no booking with that id.");
  }
  try {
    const booking = await travel.retrieveBooking(kept.booking);
    if (!booking) {
      return showBooking(kept);
    }
    const now = {
      ...kept,
      booking: { ...kept.booking, ...booking },
      status: booking.status,
    };
    await store.set(key, now);
    return showBooking(now);
  } catch (error) {
    if (UnsupportedOperationError.isInstance(error)) {
      return showBooking(kept);
    }
    throw error;
  }
}

/** The tools to hand to your agent. */
export function createTravelTools(options: TravelToolsOptions): TravelTool[] {
  const { approve, residenceCountry, travel, travellers } = options;
  const maxOffers = options.maxOffers ?? DEFAULT_MAX_OFFERS;
  const context: ToolContext = {
    store: options.store ?? new Map<string, unknown>(),
    travel,
  };
  const tools: TravelTool[] = [
    {
      description:
        "Searches travel: hotels (stay), flights, activities, packages, car rental and travel insurance. Returns the cheapest offers with their price and cancellation terms. An offer with `buyAt` is sold by another site: say who sells it, and give the traveller its `url` exactly as it comes to buy it there. A price `from … per person` is the lowest that site publishes, never the total.",
      execute: runnable(async (input) => {
        const { offers, providers } = await travel.search(
          toSearchRequest(input, residenceCountry)
        );
        const shown = bookableFirst(offers).slice(0, maxOffers);
        for (const offer of shown) {
          await context.store.set(offerKey(offer.id), offer);
        }
        return {
          // Tells «nothing available» from «somebody did not answer».
          complete: providers.every(({ status }) => status === "answered"),
          offers: shown.map(showOffer),
          totalOffers: offers.length,
        };
      }),
      inputSchema: SEARCH_SCHEMA,
      name: "search_travel",
    },
    {
      description:
        "Asks the supplier whether an offer is still available and at what price. Use it before you tell the traveller a final price. `checked: false` means this supplier can't be asked.",
      execute: runnable(async (input) => {
        const { available, checked, offer, priceChanged } = await priced(
          context,
          await readOffer(context, input)
        );
        return { ...showOffer(offer), available, checked, priceChanged };
      }),
      inputSchema: idSchema("offerId", "The `offerId` of a search result."),
      name: "check_offer",
    },
    {
      description: "Reads where a booking stands.",
      execute: runnable((input) => readBooking(context, input)),
      inputSchema: idSchema("bookingId", "The `bookingId` of a booking."),
      name: "get_booking",
    },
  ];
  if (approve && travellers) {
    tools.push(bookingTool(context, approve, travellers));
  }
  return tools;
}
