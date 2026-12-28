/** From what a model asks for to what a search takes. */
import {
  type PartyType,
  type SearchRequest,
  TravelSDKError,
  type Vertical,
} from "@travel-sdk/provider";

const DAY_MS = 86_400_000;
const INFANT_UNTIL = 2;
/** Airlines charge an adult fare from 12. Everyone else counts minors to 17. */
const CHILD_UNTIL = { flight: 12, other: 18 } as const;

interface PlaceInput {
  country: string;
  iataCode?: string;
  name: string;
}

interface SearchInput {
  destination: PlaceInput;
  endDate?: string;
  origin?: PlaceInput;
  startDate: string;
  travellerAges: number[];
  vertical: Vertical;
}

/** What the model sent can't be used, said so that it can fix it. */
export class ToolInputError extends TravelSDKError {
  constructor(message: string) {
    super("ToolInputError", message);
  }

  static override isInstance(error: unknown): error is ToolInputError {
    return TravelSDKError.named(error, "ToolInputError");
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPlace(value: unknown): value is PlaceInput {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.country === "string"
  );
}

/** The provider checks the values; this checks what the mapping below reads. */
function readSearch(input: unknown): SearchInput {
  if (!isRecord(input)) {
    throw new ToolInputError("The input must be an object.");
  }
  if (!isPlace(input.destination)) {
    throw new ToolInputError("`destination` needs a `name` and a `country`.");
  }
  if (
    typeof input.startDate !== "string" ||
    Number.isNaN(Date.parse(input.startDate))
  ) {
    throw new ToolInputError("`startDate` must be a YYYY-MM-DD date.");
  }
  const ages = input.travellerAges;
  if (
    !Array.isArray(ages) ||
    ages.length === 0 ||
    !ages.every((age) => Number.isInteger(age))
  ) {
    throw new ToolInputError("`travellerAges` needs one whole number each.");
  }
  return input as unknown as SearchInput;
}

function dayAfter(date: string): string {
  return new Date(Date.parse(date) + DAY_MS).toISOString().slice(0, 10);
}

function partyType(age: number, vertical: Vertical): PartyType {
  if (age < INFANT_UNTIL) {
    return "infant";
  }
  const childUntil =
    vertical === "flight" ? CHILD_UNTIL.flight : CHILD_UNTIL.other;
  return age < childUntil ? "child" : "adult";
}

function flightPlace(place: PlaceInput | undefined, field: string) {
  if (!isPlace(place) || !place.iataCode) {
    throw new ToolInputError(`A flight needs \`${field}.iataCode\`.`);
  }
  return { ...place, iataCode: place.iataCode };
}

/** What the model asked for, as a search takes it. */
export function toSearchRequest(
  input: unknown,
  residenceCountry: string
): SearchRequest {
  const search = readSearch(input);
  const { destination, startDate, vertical } = search;
  const parties = search.travellerAges.map((age) => ({
    age,
    residenceCountry,
    type: partyType(age, vertical),
  }));
  const returns = search.endDate !== undefined && search.endDate > startDate;
  const dates = {
    end: returns && search.endDate ? search.endDate : dayAfter(startDate),
    start: startDate,
  };
  if (vertical !== "flight") {
    return { dates, parties, place: destination, vertical };
  }
  const to = flightPlace(destination, "destination");
  const from = flightPlace(search.origin, "origin");
  const slices = [
    { departureDate: startDate, destination: to, origin: from },
    ...(search.endDate
      ? [{ departureDate: search.endDate, destination: from, origin: to }]
      : []),
  ];
  return { dates, flight: { slices }, parties, place: to, vertical };
}
