import type {
  Money,
  ProviderOffer,
  SearchRequest,
  Vertical,
} from "@travel-sdk/provider";

/**
 * Something a provider sells, at a price. It is plain JSON: store it and book
 * it later, from another process. Keep it on your server, since the price you
 * book with is in it.
 */
export type Offer = ProviderOffer & {
  id: string;
  /** Who sells it, by the provider's name. */
  provider: string;
};

/** The offers of one vertical, such as `OfferOf<"stay">`. */
export type OfferOf<V extends Vertical> = Extract<Offer, { vertical: V }>;

export type StayOffer = OfferOf<"stay">;
export type FlightOffer = OfferOf<"flight">;
export type ActivityOffer = OfferOf<"activity">;
export type PackageOffer = OfferOf<"package">;
export type CarOffer = OfferOf<"car">;
export type InsuranceOffer = OfferOf<"insurance">;

/** The offers a request gets. */
export type OffersFor<R extends SearchRequest> = OfferOf<R["vertical"]>;

/**
 * The price of an offer: the one its supplier publishes, or what your account
 * pays when it publishes none. It is what `maxTotal` is compared with. On an
 * offer another site sells, `redirect.priceBasis` says whether it is a total
 * or a «from, per person».
 */
export function offerPrice(offer: Pick<ProviderOffer, "price">): Money {
  const price = offer.price.gross ?? offer.price.net;
  if (!price) {
    throw new TypeError("The offer has no price.");
  }
  return price;
}

/** `$1,284.00` from minor units, in the currency's own decimals. */
export function formatMoney(money: Money, locale = "en-US"): string {
  const format = new Intl.NumberFormat(locale, {
    currency: money.currency,
    style: "currency",
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(money.amount / 10 ** digits);
}

function join(parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(", ");
}

/** One line a person can read, whatever the offer is for. */
export function describeOffer(offer: ProviderOffer): string {
  switch (offer.vertical) {
    case "activity": {
      const { date, optionTitle, title } = offer.activity;
      // Bought elsewhere, the date is the first day searched, not the day.
      return join([title, optionTitle, offer.redirect ? undefined : date]);
    }
    case "car": {
      const { pickup, rentalCompany, rentalDays, vehicle } = offer.car;
      return join([
        vehicle.name,
        rentalCompany,
        `${rentalDays} days from ${pickup.place.name}`,
      ]);
    }
    case "flight": {
      const slices = offer.flight.slices.map(
        ({ destination, origin, segments }) =>
          `${origin.iataCode} to ${destination.iataCode} (${segments
            .map(
              (segment) =>
                `${segment.marketingCarrier.iataCode}${segment.marketingCarrierFlightNumber}`
            )
            .join(", ")})`
      );
      return slices.join(", then ");
    }
    case "insurance": {
      const { coverageEnd, coverageStart, plan } = offer.insurance;
      return join([plan.name, `${coverageStart} to ${coverageEnd}`]);
    }
    case "package": {
      const { departureDate, nights, title } = offer.package;
      return join([title, `${nights} nights`, `leaves ${departureDate}`]);
    }
    case "stay": {
      const { hotel, nights, rooms } = offer.stay;
      const [room] = rooms;
      return join([
        hotel.name,
        room?.roomType,
        room?.board,
        `${nights} nights`,
      ]);
    }
    default: {
      const unknown: never = offer;
      return String(unknown);
    }
  }
}
