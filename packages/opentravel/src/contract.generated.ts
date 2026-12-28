// Generated from the contract of the API. Do not edit.

/** The activity extension of an offer. */
export interface Activity {
  date: IsoDate;
  description?: string;
  durationMinutes?: number;
  endsAt?: IsoDateTime;
  optionTitle?: string;
  /** The id of the unit (ActivityUnit.id) each party of the search went into, by party index. */
  partyUnits?: Array<string>;
  photos?: Array<string>;
  place: Place;
  rating?: ActivityRating;
  startsAt?: IsoDateTime;
  title: string;
  units: Array<ActivityUnit>;
}

/** A bookable activity. */
export interface ActivityOffer {
  activity: Activity;
  connectionId: ConnectionId;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  id: OfferId;
  object: "offer";
  /** What cancelling, changing or not showing up costs, in the price's currency. */
  policies: Array<Policy>;
  price: SupplierPrice;
  productId: ProductId | null;
  redirect?: OfferRedirect;
  searchId: SearchId;
  sell?: SellPrice;
  /** Served from an expired cache entry: shown, never booked without a recheck. */
  stale?: boolean;
  status: OfferStatus;
  supplier: {
    connector: ConnectorId;
  };
  vertical: "activity";
}

/** The activity's rating out of 5, and whose reviews it is. */
export interface ActivityRating {
  average: number;
  reviewCount: number;
  /** Who collected the reviews. Show it next to the rating. */
  source: string;
}

/** The activity filters of a search. */
export interface ActivitySearchFilters {
  /** Each connector's own ids of the activities to price, keyed by the connector's stable name. */
  supplierActivityIds?: Record<string, Array<string>>;
}

/** An activity search. */
export interface ActivitySearchRequest {
  activity?: ActivitySearchFilters;
  connections?: Array<ConnectionId>;
  dates: DateRange;
  parties: Array<Party>;
  place: Place;
  vertical: "activity";
}

/** A kind of traveller the activity is priced for, how many, and what one costs; when the supplier says them, its type and the ages it takes. */
export interface ActivityUnit {
  groupSize?: number;
  /** The supplier's stable id of the unit within the offer's option. Absent: the supplier names no unit ids. */
  id?: string;
  /** The oldest age the unit takes, in whole years, inclusive. Absent: no upper bound stated. */
  maxAge?: number;
  /** The youngest age the unit takes, in whole years, inclusive; never above maxAge. Absent: no lower bound stated. */
  minAge?: number;
  name: string;
  price?: SupplierPrice;
  quantity: number;
  type?: ActivityUnitType;
}

/** The kind of traveller a unit is, after OCTO's unit types. `adult`, `child` and `infant` match the party's age bands (`PartyType`) of the same name; the rest have no band. The unit's ages, when present, decide which travellers it takes. */
export type ActivityUnitType =
  | "adult"
  | "youth"
  | "child"
  | "infant"
  | "family"
  | "senior"
  | "student"
  | "military"
  | "other";

/** IATA airline designator, two uppercase letters or digits. */
export type AirlineCode = string;

/** Who sells the booking: the agency's name and the address the supplier answers to. Never returned. */
export interface BookingAgency {
  name: string;
  replyToEmail: string;
}

/** A document the supplier issued for a booking. */
export interface BookingDocument {
  issuedAt: IsoDateTime;
  partyIndex?: number;
  type: BookingDocumentType;
  url: string;
}

/** What a booking document is. */
export type BookingDocumentType = "voucher" | "policy" | "e_ticket";

/** Why a booking or its cancel failed. */
export interface BookingFailure {
  message?: string;
  reason: BookingFailureReason;
}

/** Why a booking or its cancel failed. `supplier_no_booking`: the supplier holds no booking by our reference after an unknown outcome. `workflow_stopped`: the booking's workflow stopped before the supplier was called. `supplier_cancelled`: the supplier holds the booking as cancelled after an unknown outcome. `hold_expired`: the booking's hold expired before it was confirmed; `message` says whether the supplier released it when asked, or was left to let it go on its own. */
export type BookingFailureReason =
  | "supplier_rejected"
  | "supplier_unavailable"
  | "supplier_timeout"
  | "invalid_credentials"
  | "response_too_large"
  | "price_changed"
  | "connection_not_usable"
  | "on_request_expired"
  | "reconciliation_exhausted"
  | "supplier_no_booking"
  | "workflow_stopped"
  | "supplier_cancelled"
  | "hold_expired";

/** Holds the booking instead of confirming it: it stays `on_hold` until you confirm it or the hold expires. 30 minutes when `expirationMinutes` is absent. Not every supplier can hold: 422 `hold_unsupported`. */
export interface BookingHoldRequest {
  /** How many minutes the supplier holds the booking, from now (OCTO's `expirationMinutes`), 1 to 1440. The supplier may grant less: `holdExpiresAt` is what it granted. */
  expirationMinutes?: number;
}

/** A booking; it travels to the supplier as our reference. TypeID with prefix `bkg_`. */
export type BookingId = string;

/** A booking found by its `clientReference`: where it stands. */
export interface BookingReference {
  /** The caller's own reference for the booking, returned as it came. Never sent to the supplier. */
  clientReference: string;
  createdAt: IsoDateTime;
  failure?: {
    reason: BookingFailureReason;
  };
  id: BookingId;
  /** Since when a person is settling this with the supplier: nobody knows yet whether it was booked or cancelled. Do not book it again. */
  manualReviewSince?: string;
  providerLocator?: string;
  status: BookingStatus;
  supplier: {
    connector: ConnectorId;
  };
}

/** The bookings whose `clientReference` starts with the prefix, newest first. */
export interface BookingReferenceList {
  data: Array<BookingReference>;
  /** Whether more bookings match than the list answers: search by a longer prefix. */
  hasMore: boolean;
  object: "list";
}

/** A booking with a supplier, its parties masked. */
export interface BookingResource {
  cancelledAt?: IsoDateTime;
  /** The caller's own reference for the booking, returned as it came. Never sent to the supplier. */
  clientReference?: string;
  confirmedAt?: IsoDateTime;
  createdAt: IsoDateTime;
  documents?: Array<BookingDocument>;
  failure?: BookingFailure;
  /** When the supplier releases the hold, as it granted it: set only while the booking is `on_hold`, null or absent otherwise. Past it, the booking is `failed` with `hold_expired`. */
  holdExpiresAt?: IsoDateTime | null;
  id: BookingId;
  /** Since when a person is settling this with the supplier: nobody knows yet whether it was booked or cancelled. Do not book it again. */
  manualReviewSince?: string;
  object: "booking";
  offer: Offer;
  offerId: OfferId;
  /** Who travels, masked; the first is the lead traveller. */
  parties: Array<MaskedParty>;
  providerLocator?: string;
  status: BookingStatus;
  supplier: {
    connector: ConnectorId;
  };
  updatedAt: IsoDateTime;
  vertical: Vertical;
}

/** Where a booking is. `on_hold`: the supplier keeps it until `holdExpiresAt`, without a confirmed sale. Past that it can't be confirmed any more, and it ends as `failed` with `hold_expired`. */
export type BookingStatus =
  | "pending"
  | "confirming"
  | "on_request"
  | "confirmed"
  | "issued"
  | "ticketed"
  | "cancel_requested"
  | "cancelled"
  | "failed"
  | "on_hold";

/** The car extension of an offer. */
export interface Car {
  deposit?: Money;
  driverAge?: {
    max?: number;
    min?: number;
  };
  dropoff: CarStop;
  dueAtPickup?: Money;
  excess?: Money;
  extras?: Array<CarExtra>;
  insurances?: Array<string>;
  mileage?: string;
  pickup: CarStop;
  rentalCompany?: string;
  rentalDays: number;
  vehicle: CarVehicle;
}

/** An extra the traveller may add, and what it costs. */
export interface CarExtra {
  name: string;
  price: Money;
  pricePerDay: Money;
}

/** A bookable car rental. */
export interface CarOffer {
  car: Car;
  connectionId: ConnectionId;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  id: OfferId;
  object: "offer";
  /** What cancelling, changing or not showing up costs, in the price's currency. */
  policies: Array<Policy>;
  price: SupplierPrice;
  productId: ProductId | null;
  redirect?: OfferRedirect;
  searchId: SearchId;
  sell?: SellPrice;
  /** Served from an expired cache entry: shown, never booked without a recheck. */
  stale?: boolean;
  status: OfferStatus;
  supplier: {
    connector: ConnectorId;
  };
  vertical: "car";
}

/** The car filters of a search. */
export interface CarSearchFilters {
  dropoffPlace?: Place;
  dropoffTime?: CarTime;
  pickupTime?: CarTime;
}

/** A car rental search. */
export interface CarSearchRequest {
  car?: CarSearchFilters;
  connections?: Array<ConnectionId>;
  dates: DateRange;
  parties: Array<Party>;
  place: Place;
  vertical: "car";
}

/** Where and when the car is handed over or returned. */
export interface CarStop {
  address?: string;
  date: IsoDate;
  officeName?: string;
  phone?: string;
  place: Place;
  time: CarTime;
}

/** A local time of day, HH:mm, in the place of the office. */
export type CarTime = string;

/** The car the rental is for. */
export interface CarVehicle {
  category?: string;
  description?: string;
  imageUrl?: string;
  name: string;
}

/** A connection to a supplier. TypeID with prefix `con_`. */
export type ConnectionId = string;

/** A connector's stable name, snake_case. */
export type ConnectorId = string;

/** ISO-3166-1 alpha-2 country code, uppercase. */
export type CountryCode = string;

/** What booking an offer asks. */
export interface CreateBookingRequest {
  agency?: BookingAgency;
  /** The caller's own reference for the booking, returned as it came. Never sent to the supplier. */
  clientReference?: string;
  hold?: BookingHoldRequest;
  knownBookings?: KnownBookings;
  /** The most you accept of the offer's `sell`, or of its price when it has none. Over it nothing is booked: 409 `price_changed`. */
  maxTotal?: {
    /** Integer amount in the currency's minor units (cents for USD). */
    amount: number;
    currency: CurrencyCode;
  };
  /** Free text for the supplier (a late check-in). Passed on when the supplier takes it; not returned. */
  notes?: string;
  offerId: OfferId;
  /** Who travels. The first is the lead traveller, an adult; every party carries `givenName` and `familyName`, and there is one per passenger the offer was priced for. */
  parties: Array<Party>;
}

/** ISO-4217 alphabetic currency code, uppercase. */
export type CurrencyCode = string;

/** A span of calendar days; `end` is strictly after `start`. */
export interface DateRange {
  end: IsoDate;
  start: IsoDate;
}

/** A place to pick instead of one the supplier skipped. */
export interface DestinationOption {
  hotelCount: number | null;
  id: string;
  kind: string | null;
  label: string;
  name: string;
}

/** Why a supplier skipped the search for a place. */
export type DestinationStatus = "ambiguous" | "too_broad";

/** How many minutes from now the supplier should keep holding the booking. */
export interface ExtendBookingHoldRequest {
  /** How many minutes the supplier holds the booking, from now (OCTO's `expirationMinutes`), 1 to 1440. The supplier may grant less: `holdExpiresAt` is what it granted. */
  expirationMinutes: number;
}

/** The flight extension of an offer. */
export interface Flight {
  conditions?: FlightConditions;
  /** Which slice of the search a per_slice offer prices, 0-based. Only on a per_slice offer. */
  pricedSliceIndex?: number;
  pricing: FlightPricing;
  slices: Array<FlightSlice>;
  /** The last instant the ticket can be issued. */
  ticketingDeadline?: string;
  units: Array<FlightUnit>;
}

/** The airlines a flight search keeps or drops. */
export interface FlightAirlineFilter {
  exclude?: Array<AirlineCode>;
  include?: Array<AirlineCode>;
}

/** The pieces of a kind of baggage each passenger of a type gets on a slice. */
export interface FlightBaggage {
  maximumWeightKg?: number;
  passengerType: PartyType;
  quantity: number;
  type: FlightBaggageType;
}

/** Only fares that include the baggage required. */
export interface FlightBaggageFilter {
  carryOnRequired?: boolean;
  checkedRequired?: boolean;
}

/** The kind of baggage. */
export type FlightBaggageType = "carry_on" | "checked";

/** The cabin of a flight. */
export type FlightCabinClass =
  | "economy"
  | "premium_economy"
  | "business"
  | "first";

/** An airline of a segment. */
export interface FlightCarrier {
  iataCode: AirlineCode;
  name?: string;
}

/** Whether the fare can be changed or refunded before departure; the penalty is in the offer's policies. */
export interface FlightConditions {
  changeAllowed?: boolean;
  refundAllowed?: boolean;
}

/** The window a slice may depart in, `HH:MM` local times at the origin; `from` is before `to`. */
export interface FlightDepartureTime {
  from: string;
  to: string;
}

/** A bookable flight. */
export interface FlightOffer {
  connectionId: ConnectionId;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  flight: Flight;
  id: OfferId;
  object: "offer";
  /** What cancelling, changing or not showing up costs, in the price's currency. */
  policies: Array<Policy>;
  price: SupplierPrice;
  productId: ProductId | null;
  redirect?: OfferRedirect;
  searchId: SearchId;
  sell?: SellPrice;
  /** Served from an expired cache entry: shown, never booked without a recheck. */
  stale?: boolean;
  status: OfferStatus;
  supplier: {
    connector: ConnectorId;
  };
  vertical: "flight";
}

/** A place a flight leaves from or goes to, with its IATA code. */
export interface FlightPlace {
  country: CountryCode;
  geo?: GeoPoint;
  /** IATA airport or city code. */
  iataCode: string;
  id?: string;
  kind?: PlaceKind;
  name: string;
  /** Each connector's own id of the place, keyed by the connector's stable name. */
  supplierPlaceIds?: Record<string, string>;
}

/** whole_trip: one price and one ticket for the whole trip. per_slice: each slice is a separate booking and ticket, with no protection if a delay misses the next slice. */
export type FlightPricing = "whole_trip" | "per_slice";

/** The flight filters of a search. A filter absent is not applied; pricing absent is whole_trip. */
export interface FlightSearchFilters {
  airlines?: FlightAirlineFilter;
  /** Drop itineraries that land at one airport and leave from another of the same city. */
  avoidAirportChange?: boolean;
  avoidOvernightLayover?: boolean;
  baggage?: FlightBaggageFilter;
  cabinClass?: FlightCabinClass;
  changeableOnly?: boolean;
  /** The most connections per slice; 0 is direct flights only. */
  maxConnections?: number;
  /** The longest slice accepted, connections included. */
  maxDurationMinutes?: number;
  pricing?: FlightPricing;
  refundableOnly?: boolean;
  slices: Array<FlightSearchSlice>;
}

/** A flight search. */
export interface FlightSearchRequest {
  connections?: Array<ConnectionId>;
  dates: DateRange;
  flight: FlightSearchFilters;
  parties: Array<Party>;
  place: Place;
  vertical: "flight";
}

/** A slice of a flight search: origin, destination and day. */
export interface FlightSearchSlice {
  departureDate: IsoDate;
  departureTime?: FlightDepartureTime;
  destination: FlightPlace;
  origin: FlightPlace;
}

/** One flight of a slice. */
export interface FlightSegment {
  /** Local time at the destination, with its UTC offset. */
  arrivingAt: string;
  /** The booking class (RBD). */
  bookingClass?: string;
  cabinClass: FlightCabinClass;
  /** The airline's name for the cabin. */
  cabinClassMarketingName?: string;
  /** Local time at the origin, with its UTC offset. */
  departingAt: string;
  destination: FlightPlace;
  durationMinutes?: number;
  fareBasisCode?: string;
  marketingCarrier: FlightCarrier;
  marketingCarrierFlightNumber: string;
  operatingCarrier?: FlightCarrier;
  operatingCarrierFlightNumber?: string;
  origin: FlightPlace;
}

/** One slice of a flight offer. */
export interface FlightSlice {
  baggages?: Array<FlightBaggage>;
  destination: FlightPlace;
  durationMinutes?: number;
  /** The fare's brand, in the airline's words. */
  fareBrandName?: string;
  origin: FlightPlace;
  segments: Array<FlightSegment>;
}

/** The passengers of a type the flight is priced for, how many, and what one costs. */
export interface FlightUnit {
  passengerType: PartyType;
  price?: SupplierPrice;
  quantity: number;
}

/** WGS 84 coordinates in decimal degrees. */
export interface GeoPoint {
  lat: number;
  lng: number;
}

/** The insurance extension of an offer. */
export interface Insurance {
  coverageEnd: IsoDate;
  coverageStart: IsoDate;
  coverages: Array<InsuranceCoverage>;
  days: number;
  plan: InsurancePlan;
  region: InsuranceRegion;
  travellers: Array<InsuredTraveller>;
  voucherSupport: VoucherSupport;
}

/** One coverage of a plan. */
export interface InsuranceCoverage {
  code: string;
  label?: string;
  limit?: Money;
}

/** A bookable insurance plan. */
export interface InsuranceOffer {
  connectionId: ConnectionId;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  id: OfferId;
  insurance: Insurance;
  object: "offer";
  /** What cancelling, changing or not showing up costs, in the price's currency. */
  policies: Array<Policy>;
  price: SupplierPrice;
  productId: ProductId | null;
  redirect?: OfferRedirect;
  searchId: SearchId;
  sell?: SellPrice;
  /** Served from an expired cache entry: shown, never booked without a recheck. */
  stale?: boolean;
  status: OfferStatus;
  supplier: {
    connector: ConnectorId;
  };
  vertical: "insurance";
}

/** An insurer's plan. */
export interface InsurancePlan {
  code: string;
  name: string;
}

/** The destination region an insurer prices by. */
export type InsuranceRegion =
  | "africa_oceania"
  | "argentina"
  | "asia"
  | "central_america_caribbean"
  | "europe"
  | "north_america"
  | "south_america";

/** The insurance filters of a search. */
export interface InsuranceSearchFilters {
  region?: InsuranceRegion;
}

/** An insurance search. */
export interface InsuranceSearchRequest {
  connections?: Array<ConnectionId>;
  dates: DateRange;
  insurance?: InsuranceSearchFilters;
  parties: Array<Party>;
  place: Place;
  vertical: "insurance";
}

/** An insured traveller. */
export interface InsuredTraveller {
  age: number;
}

/** Calendar date (RFC 3339 full-date), no time or zone. */
export type IsoDate = string;

/** Instant (RFC 3339 date-time) with its UTC offset. */
export type IsoDateTime = string;

/** The bookings the client knows under its own reference. While another one under the prefix is live (any status but `failed` and `cancelled`), nothing is booked: 409 `booking_reference_conflict`. It is not part of what the `Idempotency-Key` compares. */
export interface KnownBookings {
  /** How this booking's `clientReference`, and those of the bookings it is checked against, start, as text. Always send the same prefix for the same bookings: requests with different prefixes are not checked against each other while they are being written. */
  clientReferencePrefix: string;
  /** Every booking `GET /v1/supply/bookings` listed under the prefix, in any status. */
  ids: Array<BookingId>;
}

/** A booked party, masked: the initials of the names only. */
export interface MaskedParty {
  age: number;
  /** The name's first letter, uppercase. */
  familyNameInitial?: string;
  /** The name's first letter, uppercase. */
  givenNameInitial?: string;
  residenceCountry: CountryCode;
  type: PartyType;
}

/** An amount in minor units with its ISO-4217 currency. */
export interface Money {
  /** Integer amount in the currency's minor units (cents for USD). */
  amount: number;
  currency: CurrencyCode;
}

/** Who sleeps in a room: adults and each child's age. */
export interface Occupancy {
  adults: number;
  childrenAges: Array<number>;
}

/** Something bookable with a price, by vertical. */
export type Offer =
  | StayOffer
  | InsuranceOffer
  | ActivityOffer
  | PackageOffer
  | FlightOffer
  | CarOffer;

/** A bookable offer. TypeID with prefix `off_`. */
export type OfferId = string;

/** A page of offers, cheapest first: by `sell`, or by their price when they have none. */
export interface OfferList {
  data: Array<Offer>;
  nextCursor: string | null;
  object: "list";
}

/** The offer priced again: its `price` and its `sell` of now, and whether the price moved. */
export interface OfferRecheck {
  object: "offer_recheck";
  offer: Offer;
  priceChanged: boolean;
}

/** What a recheck asks. */
export interface OfferRecheckRequest {
  /** The most you accept of the offer's `sell`, or of its price when it has none. Over it nothing is booked: 409 `price_changed`. */
  maxTotal?: {
    /** Integer amount in the currency's minor units (cents for USD). */
    amount: number;
    currency: CurrencyCode;
  };
}

/** Only on an offer bought on another site: who sells it, and the link to send the traveler to. It cannot be rechecked, held or booked here (`offer_redirect_only`). Its `price` is the seller's public price (`gross` alone) and it has no `sell`. On an activity, `date` is the first day searched: the traveler picks theirs on the seller's site. Without a `redirect`, the offer is booked on Trama. */
export interface OfferRedirect {
  priceBasis: OfferRedirectPriceBasis;
  /** Who sells it, as shown to the traveler. */
  seller: string;
  /** Where the traveler buys it. Use it exactly as it comes: do not add, remove or reorder anything. */
  url: string;
}

/** What the price covers. `from_per_person`: the lowest price per person the seller publishes; it can differ for the dates and travellers searched, so show it as «from», never as a total. `total`: the whole of what was searched. */
export type OfferRedirectPriceBasis = "from_per_person" | "total";

/** Where an offer is in its life. */
export type OfferStatus =
  | "priced"
  | "rechecked"
  | "superseded"
  | "booking"
  | "booked"
  | "expired";

/** SSE `offers.batch`: offers from one supplier. */
export interface OffersBatchEvent {
  data: {
    connectionId: ConnectionId;
    offers: Array<Offer>;
    searchId: SearchId;
  };
  event: "offers.batch";
  /** Monotonic per session; `Last-Event-ID` resumes after it. */
  id: string;
}

/** The package extension of an offer. */
export interface Package {
  days: number;
  departureDate: IsoDate;
  description?: string;
  itinerary?: Array<PackageItineraryStop>;
  lodging?: Array<PackageLodging>;
  nights: number;
  place: Place;
  seatsAvailable: number;
  title: string;
  units: Array<PackageUnit>;
}

/** A stop of a package's itinerary and its nights. */
export interface PackageItineraryStop {
  nights: number;
  place: Place;
}

/** A lodging option of a package, in the supplier's words. */
export interface PackageLodging {
  board?: string;
  hotel: string;
  placeName?: string;
  room?: string;
}

/** A bookable package departure. */
export interface PackageOffer {
  connectionId: ConnectionId;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  id: OfferId;
  object: "offer";
  package: Package;
  /** What cancelling, changing or not showing up costs, in the price's currency. */
  policies: Array<Policy>;
  price: SupplierPrice;
  productId: ProductId | null;
  redirect?: OfferRedirect;
  searchId: SearchId;
  sell?: SellPrice;
  /** Served from an expired cache entry: shown, never booked without a recheck. */
  stale?: boolean;
  status: OfferStatus;
  supplier: {
    connector: ConnectorId;
  };
  vertical: "package";
}

/** The package filters of a search. */
export interface PackageSearchFilters {
  /** Each connector's own ids of the packages to price, keyed by the connector's stable name. */
  supplierPackageIds?: Record<string, Array<string>>;
}

/** A package search. */
export interface PackageSearchRequest {
  connections?: Array<ConnectionId>;
  dates: DateRange;
  package?: PackageSearchFilters;
  parties: Array<Party>;
  place: Place;
  vertical: "package";
}

/** A kind of traveller the package is priced for, how many, and what one costs. */
export interface PackageUnit {
  groupSize?: number;
  name: string;
  price?: SupplierPrice;
  quantity: number;
}

/** A passenger or holder. */
export interface Party {
  age: number;
  birthDate?: IsoDate;
  document?: TravelDocument;
  email?: string;
  familyName?: string;
  gender?: PartyGender;
  givenName?: string;
  phone?: PartyPhone;
  residenceCountry: CountryCode;
  type: PartyType;
  /** The supplier's id of the unit (ActivityUnit.id) this traveller goes into. Absent: the unit is inferred from the age. */
  unitId?: string;
}

/** The traveller's gender as the travel document states it (ICAO 9303): m, f or x (unspecified). An airline asks it to book. */
export type PartyGender = "m" | "f" | "x";

/** Phone number: 6 to 15 digits with an optional leading +, no spaces or separators (E.164 style). */
export type PartyPhone = string;

/** The passenger's age band. */
export type PartyType = "adult" | "child" | "infant";

/** A place on the map. */
export interface Place {
  country: CountryCode;
  geo?: GeoPoint;
  /** IATA city or airport code. */
  iataCode?: string;
  id?: string;
  kind?: PlaceKind;
  name: string;
  /** Each connector's own id of the place, keyed by the connector's stable name. */
  supplierPlaceIds?: Record<string, string>;
}

/** The kind of place. */
export type PlaceKind =
  | "country"
  | "region"
  | "city"
  | "zone"
  | "airport"
  | "point_of_interest";

/** A rule with consequences: doing `type` up to `deadline` costs `penalty`. */
export interface Policy {
  deadline?: IsoDateTime;
  penalty?: Money;
  refundable: boolean;
  type: PolicyType;
}

/** What the policy rules over. */
export type PolicyType = "cancellation" | "change" | "no_show";

/** RFC 9457 problem details. */
export interface Problem {
  /** Stable machine-readable code. */
  code: string;
  detail?: string;
  instance?: string;
  params?: Record<string, unknown>;
  requestId?: RequestId;
  status: number;
  title: string;
  /** URI reference that identifies the problem type. */
  type: string;
}

/** A master product. TypeID with prefix `prd_`. */
export type ProductId = string;

/** SSE `provider.status`: a supplier changed state. */
export interface ProviderStatusEvent {
  data: {
    searchId: SearchId;
    supplier: SearchSupplierStatus;
  };
  event: "provider.status";
  /** Monotonic per session; `Last-Event-ID` resumes after it. */
  id: string;
}

/** A request. TypeID with prefix `req_`. */
export type RequestId = string;

/** SSE `search.completed`: the last event of the stream. */
export interface SearchCompletedStreamEvent {
  data: {
    search: SearchSession;
  };
  event: "search.completed";
  /** Monotonic per session; `Last-Event-ID` resumes after it. */
  id: string;
}

/** A search. TypeID with prefix `srch_`. */
export type SearchId = string;

/** What a search asks, by vertical. */
export type SearchRequest =
  | StaySearchRequest
  | InsuranceSearchRequest
  | ActivitySearchRequest
  | PackageSearchRequest
  | FlightSearchRequest
  | CarSearchRequest;

/** A search session. */
export interface SearchSession {
  completedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  deadlineAt: IsoDateTime;
  id: SearchId;
  object: "search";
  offers: OfferList;
  /** On a completed session: true when some supplier did not answer in full. */
  partial?: boolean;
  status: SearchStatus;
  suppliers: Array<SearchSupplierStatus>;
  vertical: Vertical;
}

/** Where a search session is. */
export type SearchStatus = "running" | "completed";

/** One SSE event of a search session. */
export type SearchStreamEvent =
  | OffersBatchEvent
  | ProviderStatusEvent
  | SearchCompletedStreamEvent;

/** Set to stale when the supplier failed and its offers came from an expired answer of the credential's availability cache. */
export type SearchSupplierCache = "stale";

/** Where one supplier is in a search session. */
export type SearchSupplierPhase = "pending" | "streaming" | "settled";

/** Why a supplier did not answer in full: a typed code, never a message. */
export type SearchSupplierReason =
  | "supplier_unavailable"
  | "supplier_timeout"
  | "invalid_credentials"
  | "supplier_rejected"
  | "response_too_large"
  | "connector_error"
  | "connection_unusable"
  | "circuit_open";

/** One supplier's state in a search session. */
export interface SearchSupplierStatus {
  cache?: SearchSupplierCache;
  connectionId: ConnectionId;
  connector: ConnectorId;
  offerCount: number;
  outcome: SupplierOutcomeStatus | null;
  phase: SearchSupplierPhase;
  reason?: SearchSupplierReason;
  /** Only with a throttled outcome: the milliseconds left, when the status is read, of the pause the supplier asked for (its 429), so the client knows how long to wait; 0 once it is over. `retryAt` is the instant it ends. */
  retryAfterMs?: number;
  retryAt?: IsoDateTime;
  stay?: StayDestinationNotice;
}

/** What you pay for the offer. `maxTotal` is compared with it. */
export interface SellPrice {
  /** Integer amount in the currency's minor units (cents for USD); never negative. */
  amount: number;
  currency: CurrencyCode;
}

/** The stay extension of an offer. */
export interface Stay {
  checkIn: IsoDate;
  checkOut: IsoDate;
  hotel: StayHotel;
  nights: number;
  place: Place;
  rooms: Array<StayRoom>;
}

/** Why a hotel wholesaler skipped the place, with the places to pick instead. */
export interface StayDestinationNotice {
  destinationOptions: Array<DestinationOption>;
  /** How many places the supplier has there in all; `destinationOptions` are the first few. */
  destinationOptionsTotal?: number;
  destinationStatus: DestinationStatus;
}

/** The hotel of a stay offer. */
export interface StayHotel {
  address?: string;
  category: number | null;
  /** The name of the city the hotel is in, as the supplier spells it; it may differ from the searched place. */
  city?: string;
  /** GIATA code of the hotel. */
  giataId?: string;
  name: string;
  photos?: Array<string>;
}

/** A bookable stay. */
export interface StayOffer {
  connectionId: ConnectionId;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  id: OfferId;
  object: "offer";
  /** What cancelling, changing or not showing up costs, in the price's currency. */
  policies: Array<Policy>;
  price: SupplierPrice;
  productId: ProductId | null;
  redirect?: OfferRedirect;
  searchId: SearchId;
  sell?: SellPrice;
  /** Served from an expired cache entry: shown, never booked without a recheck. */
  stale?: boolean;
  status: OfferStatus;
  stay: Stay;
  supplier: {
    connector: ConnectorId;
  };
  vertical: "stay";
}

/** A priced room of a stay offer. */
export interface StayRoom {
  board: string | null;
  occupancy: Occupancy;
  roomType: string | null;
}

/** The stay filters of a search. */
export interface StaySearchFilters {
  rooms?: Array<Occupancy>;
}

/** A stay search. */
export interface StaySearchRequest {
  connections?: Array<ConnectionId>;
  dates: DateRange;
  parties: Array<Party>;
  place: Place;
  stay?: StaySearchFilters;
  vertical: "stay";
}

/** How one supplier's call ended. */
export type SupplierOutcomeStatus =
  | "quoted"
  | "no_plans"
  | "provider_error"
  | "timeout"
  | "unconfigured"
  | "aborted"
  | "throttled";

/** The supplier's price, in its currency: `gross` is the published one, `net` and `commission` are there when your account can see them. */
export interface SupplierPrice {
  commission?: Money;
  gross?: Money;
  net?: Money;
}

/** An identity document, sent only to book. */
export interface TravelDocument {
  /** When the document expires. An airline asks it to issue a ticket. */
  expiryDate?: string;
  issuingCountry: CountryCode;
  number: string;
  type: "passport" | "national_id";
}

/** The vertical of a search or offer. */
export type Vertical =
  | "stay"
  | "insurance"
  | "activity"
  | "package"
  | "flight"
  | "car";

/** One voucher per traveller or one per booking. */
export type VoucherSupport = "per_traveller" | "per_booking";
