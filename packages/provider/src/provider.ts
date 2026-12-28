/**
 * What a provider implements. The Travel SDK calls it; an app never does.
 *
 * A provider keeps nothing: what it needs to recheck or book an offer goes in
 * the offer's `providerState`, which the SDK gives back untouched. An app may
 * store the offer and book it from another process.
 */
import type {
  Activity,
  BookingDocumentType,
  Car,
  Flight,
  Insurance,
  Money,
  OfferRedirect,
  Package,
  Party,
  Policy,
  Price,
  SearchRequest,
  Stay,
  StayDestinationNotice,
  Vertical,
} from "./travel.generated.ts";

/** Data of the provider's own, JSON only. The SDK never reads it. */
export type ProviderState = Readonly<Record<string, unknown>>;

/** What is being sold, under the name of its vertical. */
export type OfferDetails =
  | { activity: Activity; vertical: "activity" }
  | { car: Car; vertical: "car" }
  | { flight: Flight; vertical: "flight" }
  | { insurance: Insurance; vertical: "insurance" }
  | { package: Package; vertical: "package" }
  | { stay: Stay; vertical: "stay" };

export type ProviderOffer = OfferDetails & {
  /** When the price stops being valid, ISO 8601. */
  expiresAt: string;
  /** Cancellation, change and no-show terms. Empty when it did not say. */
  policies: readonly Policy[];
  price: Price;
  providerState: ProviderState;
  /** Set when another site sells it: it can't be booked here. */
  redirect?: OfferRedirect;
  /** The provider's own id of the offer. */
  supplierReference: string;
};

export interface CallOptions {
  /** Cancels the call. A booking on its way can't be cancelled with it. */
  abortSignal?: AbortSignal;
}

export interface SearchCallOptions extends CallOptions {
  request: SearchRequest;
}

/** A search answers in parts, as they arrive. */
export type SearchPart =
  | {
      /** The destination was not clear: the provider's own options. */
      notice: StayDestinationNotice;
      /**
       * Whose places they are, for a provider that sells several suppliers: the
       * name `place.supplierPlaceIds` has them under. The provider's own name
       * without it.
       */
      supplier?: string;
      type: "notice";
    }
  | { offers: readonly ProviderOffer[]; type: "offers" };

export interface RecheckCallOptions extends CallOptions {
  offer: ProviderOffer;
}

export interface RecheckResult {
  available: boolean;
  /** The offer at its price of now. */
  offer: ProviderOffer;
}

export interface BookCallOptions {
  offer: ProviderOffer;
  /**
   * The app's own reference of the booking. The provider gives it to its
   * supplier, so that `doRetrieveBooking` finds the booking when an answer is
   * lost.
   */
  reference: string;
  /** Who travels, with the data the supplier needs. */
  parties: readonly Party[];
}

/**
 * Where a booking stands:
 * - `confirmed`: it is booked.
 * - `ticketed`: booked, with its flight tickets.
 * - `issued`: the policy or the voucher is out.
 * - `on_request`: the supplier has it and has not confirmed yet.
 * - `cancelled` and `failed`: there is no booking.
 */
export type ProviderBookingStatus =
  | "cancelled"
  | "confirmed"
  | "failed"
  | "issued"
  | "on_request"
  | "ticketed";

export interface FlightTicket {
  number: string;
  /** Whose it is, by position in `parties`. */
  partyIndex: number;
}

export interface ProviderBooking {
  /** Voucher or policy numbers, as the supplier writes them. */
  documentReferences?: readonly string[];
  providerState?: ProviderState;
  status: ProviderBookingStatus;
  /** The supplier's locator. Absent only on a booking that failed. */
  supplierReference?: string;
  tickets?: readonly FlightTicket[];
}

export interface RetrieveBookingCallOptions extends CallOptions {
  reference: string;
}

export interface CancelCallOptions {
  providerState?: ProviderState;
  reference: string;
  supplierReference: string;
}

export interface CancelResult {
  /** What the supplier gives back, when it says. */
  refund?: Money;
  status: "cancelled";
}

export interface DocumentsCallOptions extends CallOptions {
  providerState?: ProviderState;
  supplierReference: string;
  parties?: readonly Party[];
}

export interface ProviderDocument {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  /** Whose it is, by position in `parties`. Absent: everybody's. */
  partyIndex?: number;
  type: BookingDocumentType;
}

/**
 * A provider of travel, version 1. Only `doSearch` is required: leave out what
 * the supplier can't do, and the SDK says so to the app.
 *
 * Every method fails with the errors of this package: `ProviderError` when
 * nothing happened, and `OutcomeUnknownError` when a booking or a
 * cancellation may have gone through.
 */
export interface TravelProviderV1 {
  /** Books. It is called once per booking and never repeated by the SDK. */
  doBook?: (options: BookCallOptions) => Promise<ProviderBooking>;
  doCancel?: (options: CancelCallOptions) => Promise<CancelResult>;
  /** Fails with `invalid_credentials` when the account does not work. */
  doCheckCredentials?: (options: CallOptions) => Promise<void>;
  /** The vouchers, policies or tickets of a booking, as files. */
  doGetDocuments?: (
    options: DocumentsCallOptions
  ) => Promise<readonly ProviderDocument[]>;
  /** The price and the availability of now, for the same offer. */
  doRecheck?: (options: RecheckCallOptions) => Promise<RecheckResult>;
  /** Finds a booking by the app's reference. `null`: there is none. */
  doRetrieveBooking?: (
    options: RetrieveBookingCallOptions
  ) => Promise<ProviderBooking | null>;
  doSearch: (options: SearchCallOptions) => AsyncIterable<SearchPart>;
  /** Its stable name, such as `viator`. It signs the offers. */
  readonly provider: string;
  readonly specificationVersion: "v1";
  /** What it sells. The SDK only asks it for these. */
  readonly verticals: readonly Vertical[];
}
