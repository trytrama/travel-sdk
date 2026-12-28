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

/** The activity's rating out of 5, and whose reviews it is. */
export interface ActivityRating {
  average: number;
  reviewCount: number;
  /** Who collected the reviews. Show it next to the rating. */
  source: string;
}

/** The activity filters of a search. */
export interface ActivitySearchFilters {
  /** Each provider's own ids of the activities to price, by provider name. */
  supplierActivityIds?: Record<string, Array<string>>;
}

/** An activity search. */
export interface ActivitySearchRequest {
  activity?: ActivitySearchFilters;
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
  price?: Price;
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

/** What a booking document is. */
export type BookingDocumentType = "voucher" | "policy" | "e_ticket";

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

/** The car filters of a search. */
export interface CarSearchFilters {
  dropoffPlace?: Place;
  dropoffTime?: CarTime;
  pickupTime?: CarTime;
}

/** A car rental search. */
export interface CarSearchRequest {
  car?: CarSearchFilters;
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

/** ISO-3166-1 alpha-2 country code, uppercase. */
export type CountryCode = string;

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

/** A place a flight leaves from or goes to, with its IATA code. */
export interface FlightPlace {
  country: CountryCode;
  geo?: GeoPoint;
  /** IATA airport or city code. */
  iataCode: string;
  id?: string;
  kind?: PlaceKind;
  name: string;
  /** Each provider's own id of the place, by provider name. */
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
  price?: Price;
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

/** Only on an offer another site sells: who sells it, and the link to send the traveler to, exactly as it comes. It can't be rechecked or booked here, and its price is the seller's public one. On an activity, `date` is the first day searched: the traveler picks theirs on the seller's site. */
export interface OfferRedirect {
  priceBasis: OfferRedirectPriceBasis;
  /** Who sells it, as shown to the traveler. */
  seller: string;
  /** Where the traveler buys it. Use it exactly as it comes: do not add, remove or reorder anything. */
  url: string;
}

/** What the price covers. `from_per_person`: the lowest price per person the seller publishes; it can differ for the dates and travellers searched, so show it as «from», never as a total. `total`: the whole of what was searched. */
export type OfferRedirectPriceBasis = "from_per_person" | "total";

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

/** The package filters of a search. */
export interface PackageSearchFilters {
  /** Each provider's own ids of the packages to price, by provider name. */
  supplierPackageIds?: Record<string, Array<string>>;
}

/** A package search. */
export interface PackageSearchRequest {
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
  price?: Price;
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
  /** Each provider's own id of the place, by provider name. */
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

/** What a search asks, by vertical. */
export type SearchRequest =
  | StaySearchRequest
  | InsuranceSearchRequest
  | ActivitySearchRequest
  | PackageSearchRequest
  | FlightSearchRequest
  | CarSearchRequest;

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
  dates: DateRange;
  parties: Array<Party>;
  place: Place;
  stay?: StaySearchFilters;
  vertical: "stay";
}

/** What the supplier charges, as it sent it: `net` is what your account pays, `gross` its published price, and `commission` what it recognizes to you on the published price. At least one of `net` and `gross` is there. */
export interface Price {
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
