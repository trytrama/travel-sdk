import { Data, type Effect, Result, SemVer, type Stream } from "effect";

import type { Activity, ActivityUnit } from "../contract/activity.ts";
import {
  BOOKING_HOLD_MAX_EXPIRATION_MINUTES,
  type BookingDocument,
} from "../contract/booking.ts";
import {
  type BookingPartyField,
  bookingPartyFieldSchema,
} from "../contract/bookings-api.ts";
import type { Car } from "../contract/car.ts";
import type { CountryCode } from "../contract/codes.ts";
import {
  type ConnectionEnvironment,
  connectionEnvironmentSchema,
} from "../contract/connection.ts";
import { type ConnectorId, connectorIdSchema } from "../contract/connector.ts";
import type { Flight } from "../contract/flight.ts";
import type { BookingId, OfferId } from "../contract/ids.ts";
import type { Insurance } from "../contract/insurance.ts";
import type { Money } from "../contract/money.ts";
import type { OfferRedirect } from "../contract/offer.ts";
import type { Package } from "../contract/package.ts";
import type { Party } from "../contract/party.ts";
import type { Place } from "../contract/place.ts";
import type { Policy } from "../contract/policy.ts";
import type { SearchRequest } from "../contract/search.ts";
import type { Stay, StayDestinationNotice } from "../contract/stay.ts";
import type { Vertical } from "../contract/vertical.ts";
import type { ConnectorContext } from "./context.ts";
import { WRITE_POLICY_ROWS } from "./write-policy-rows.ts";

export const CAPABILITIES = [
  "search",
  "search.streaming",
  "recheck",
  "book",
  "book.on_request",
  "booking.retrieve_by_reference",
  "cancel",
  "issue",
  "content.sync",
  "connection.test",
  "documents.fetch",
  "hold",
  "hold.extend",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type JsonSchema = Readonly<Record<string, unknown>>;

export interface ConnectorManifest {
  id: ConnectorId;

  version: string;
  verticals: readonly Vertical[];
  capabilities: readonly Capability[];

  credentialSchema: JsonSchema;

  egress: { hosts: readonly string[]; requiresFixedIp: boolean };

  limits: {
    requestsPerSecond: number;
    maxConcurrency: number;

    documentsResponseBytes?: number;

    window?: { calls: number; seconds: number };
  };

  timeouts: {
    searchMs: number;
    bookMs: number;
    documentsMs?: number;

    syncMs?: number;
  };

  rejectsDuplicateReference: boolean;

  noBookingLookup?: { reason: string };

  writeEnvironments?: readonly ConnectionEnvironment[];

  cache?: { ttlMs: number };

  offlineBooking?: OfflineBooking;

  hold?: HoldTerms;
}

export interface HoldTerms {
  maxExpirationMinutes: number;
}

export interface OfflineBooking {
  requiredPartyFields: {
    every: readonly BookingPartyField[];
    lead: readonly BookingPartyField[];
  };
  supplierNotice: "email";
}

export const MAX_CACHE_TTL_MS = 15 * 60_000;

export const DEFAULT_SYNC_TIMEOUT_MS = 60_000;

export const MAX_SYNC_TIMEOUT_MS = 15 * 60_000;

export const MAX_LIMIT_WINDOW_SECONDS = 86_400;

export const MIN_LIMIT_WINDOW_CALLS = 3;

export const MAX_DOCUMENTS_RESPONSE_BYTES = 32 * 1024 * 1024;

export class SupplierTimeout extends Data.TaggedError("SupplierTimeout")<
  Record<never, never>
> {}

export class SupplierUnavailable extends Data.TaggedError(
  "SupplierUnavailable"
)<{ retryAfterMs?: number; status?: number }> {}

export class SupplierOutcomeUnknown extends Data.TaggedError(
  "SupplierOutcomeUnknown"
)<{ status?: number; replacedCause?: ReplacedCause }> {}

export interface ReplacedCause {
  readonly kind: "failure" | "defect";
  readonly tag: string;
  readonly status?: number;
  readonly reason?: "in_flight" | "maybe_acted";
}

export class InvalidCredentials extends Data.TaggedError("InvalidCredentials")<
  Record<never, never>
> {}

export class SupplierRejected extends Data.TaggedError("SupplierRejected")<{
  supplierCode: string;
}> {}

export class SupplierBookingFailed extends Data.TaggedError(
  "SupplierBookingFailed"
)<{ supplierCode: string; supplierReference?: string }> {}

export class ResponseTooLarge extends Data.TaggedError("ResponseTooLarge")<{
  limitBytes: number;
}> {}

export class HoldExpired extends Data.TaggedError("HoldExpired")<
  Record<never, never>
> {}

export class HoldExtensionRefused extends Data.TaggedError(
  "HoldExtensionRefused"
)<Record<never, never>> {}

export class HoldExtensionExceeded extends Data.TaggedError(
  "HoldExtensionExceeded"
)<{ maxExpirationMinutes: number }> {}

export type HoldError =
  | HoldExpired
  | HoldExtensionRefused
  | HoldExtensionExceeded;

export type ConnectorError =
  | SupplierTimeout
  | SupplierUnavailable
  | SupplierOutcomeUnknown
  | InvalidCredentials
  | SupplierRejected
  | SupplierBookingFailed
  | ResponseTooLarge
  | HoldError;

const CONNECTOR_ERRORS: {
  readonly [T in ConnectorError["_tag"]]: Extract<ConnectorError, { _tag: T }>;
} = {
  HoldExpired: new HoldExpired(),
  HoldExtensionExceeded: new HoldExtensionExceeded({ maxExpirationMinutes: 1 }),
  HoldExtensionRefused: new HoldExtensionRefused(),
  InvalidCredentials: new InvalidCredentials(),
  ResponseTooLarge: new ResponseTooLarge({ limitBytes: 0 }),
  SupplierBookingFailed: new SupplierBookingFailed({ supplierCode: "" }),
  SupplierOutcomeUnknown: new SupplierOutcomeUnknown({}),
  SupplierRejected: new SupplierRejected({ supplierCode: "" }),
  SupplierTimeout: new SupplierTimeout(),
  SupplierUnavailable: new SupplierUnavailable({}),
};

export const CONNECTOR_ERROR_TAGS: readonly ConnectorError["_tag"][] =
  Object.values(CONNECTOR_ERRORS).map((error) => error._tag);

export const BOOKING_FAILED_OPERATIONS: {
  readonly SupplierBookingFailed: readonly OperationName[];
} = Object.freeze({
  SupplierBookingFailed: Object.freeze(["book"] as const),
});

export function failsDefinitelyAfterCommit(
  operation: OperationName | undefined
): boolean {
  return (
    operation !== undefined &&
    BOOKING_FAILED_OPERATIONS.SupplierBookingFailed.includes(operation)
  );
}

export interface OfferCore {
  vertical: Vertical;

  supplierRef: string;

  net: Money;

  commission?: Money;

  gross?: Money;

  expiresAt: string;

  providerState: Readonly<Record<string, unknown>>;
}

interface OfferDetailsOf {
  activity: { vertical: "activity"; activity: Activity };
  car: { vertical: "car"; car: Car };
  flight: { vertical: "flight"; flight: Flight };
  insurance: { vertical: "insurance"; insurance: Insurance };
  package: { vertical: "package"; package: Package };
  stay: {
    vertical: "stay";
    stay: Stay;

    supplierProductRef?: string;
  };
}

type OfferDetails = OfferDetailsOf[Vertical];

export type OfferDraft = OfferCore & {
  policies: readonly Policy[];

  productId?: string;

  redirect?: OfferRedirect;
} & OfferDetails;

export interface SearchNotice {
  stay: StayDestinationNotice;
}

export interface StoredOffer extends OfferCore {
  id: OfferId;

  stay?: Stay;
  insurance?: Insurance;
  activity?: Activity;
  package?: Package;
  flight?: Flight;
  car?: Car;

  parties?: readonly Party[];

  partyUnits?: readonly string[];
}

export type UnassignedReason =
  | "cart_mismatch"
  | "no_fitting_unit"
  | "no_parties"
  | "no_unit_ids"
  | "unit_without_id"
  | "unknown_unit_id";

export type UnitAssignment =
  | { partyUnits: string[] }
  | { unassigned: UnassignedReason };

const OLDEST_AGE = 120;

const lowestAge = (unit: ActivityUnit) => unit.minAge ?? 0;

const highestAge = (unit: ActivityUnit) => unit.maxAge ?? OLDEST_AGE;

function unitForAge(
  units: readonly ActivityUnit[],
  age: number
): ActivityUnit | undefined {
  let narrowest: ActivityUnit | undefined;
  for (const unit of units) {
    if (
      unit.groupSize !== undefined ||
      age < lowestAge(unit) ||
      age > highestAge(unit)
    ) {
      continue;
    }
    if (
      narrowest === undefined ||
      highestAge(unit) - lowestAge(unit) <
        highestAge(narrowest) - lowestAge(narrowest)
    ) {
      narrowest = unit;
    }
  }
  return narrowest;
}

export function assignUnits(
  parties: readonly Party[],
  units: readonly ActivityUnit[]
): UnitAssignment {
  if (!units.some((unit) => unit.id !== undefined)) {
    return { unassigned: "no_unit_ids" };
  }
  const partyUnits: string[] = [];
  for (const party of parties) {
    if (party.unitId !== undefined) {
      if (!units.some((unit) => unit.id === party.unitId)) {
        return { unassigned: "unknown_unit_id" };
      }
      partyUnits.push(party.unitId);
      continue;
    }
    const unit = unitForAge(units, party.age);
    if (unit === undefined) {
      return { unassigned: "no_fitting_unit" };
    }
    if (unit.id === undefined) {
      return { unassigned: "unit_without_id" };
    }
    partyUnits.push(unit.id);
  }
  return { partyUnits };
}

export interface RecheckedOffer extends OfferCore {
  policies?: readonly Policy[];
  stay?: Stay;
  insurance?: Insurance;
  activity?: Activity;
  package?: Package;
  flight?: Flight;
  car?: Car;
}

export interface RecheckResult {
  available: boolean;
  offer: RecheckedOffer;
}

export interface BookInput {
  offer: StoredOffer;
  parties: readonly Party[];

  ourReference: BookingId;
}

export interface FlightTicket {
  partyIndex: number;
  number: string;
}

export type BookResult =
  | { status: "confirmed" | "on_request"; supplierRef: string }
  | {
      status: "ticketed";
      supplierRef: string;
      tickets: readonly FlightTicket[];
    };

export type ProviderBooking =
  | {
      status: "confirmed" | "on_request" | "cancelled" | "on_hold";
      supplierRef: string;
      holdExpiresAt?: string;

      providerState?: BookingProviderState;
    }
  | {
      status: "ticketed";
      supplierRef: string;
      tickets: readonly FlightTicket[];

      providerState?: BookingProviderState;
    }
  | { status: "failed"; supplierRef?: string };

export interface StoredBooking {
  id: BookingId;
  supplierRef: string;
}

export interface CancelResult {
  status: "cancelled";
  refund?: Money;
}

export interface HoldInput extends BookInput {
  expirationMinutes: number;
}

export interface HoldResult {
  supplierRef: string;
  holdExpiresAt: string;
  providerState: BookingProviderState;
}

export interface HeldBooking extends StoredBooking {
  providerState: BookingProviderState;
  offer?: StoredOffer;
}

export type ConfirmHoldResult = BookResult & {
  providerState?: BookingProviderState;
};

export interface ExtendHoldInput extends HeldBooking {
  expirationMinutes: number;
}

export interface ExtendHoldResult {
  holdExpiresAt: string;
  providerState?: BookingProviderState;
}

export type BookingProviderState = Readonly<Record<string, unknown>>;

export interface IssueResult {
  documentRefs: readonly string[];

  providerState?: BookingProviderState;
}

export type IssueOfferInput = BookInput;

export interface IssueOfferResult extends IssueResult {
  supplierRef: string;
}

export interface FetchDocumentsInput {
  supplierRef: string;
  providerState: BookingProviderState;
  parties?: readonly Party[];
}

export interface FetchedDocument {
  type: BookingDocument["type"];
  partyIndex?: number;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ProductContent {
  supplierProductRef: string;
  vertical: Vertical;
  name: string;
  place: Place | null;

  countries?: readonly CountryCode[];
  giataId?: string;
  content: Readonly<Record<string, unknown>>;
}

export function coveredCountriesOf(
  item: Pick<ProductContent, "place" | "countries">
): CountryCode[] {
  const all = new Set<CountryCode>(item.countries ?? []);
  if (item.place !== null) {
    all.add(item.place.country);
  }
  return [...all].sort();
}

export interface ContentPage {
  items: readonly ProductContent[];
  nextCursor: string | null;

  dropped: number;
}

export type ConnectorContentPage = Pick<ContentPage, "items" | "nextCursor">;

type Op<A> = Effect.Effect<A, ConnectorError>;

export interface Connector {
  readonly manifest: ConnectorManifest;
  readonly search?: (
    req: SearchRequest,
    ctx: ConnectorContext
  ) => Stream.Stream<readonly OfferDraft[], ConnectorError>;
  readonly recheck?: (
    offer: StoredOffer,
    ctx: ConnectorContext
  ) => Op<RecheckResult>;

  readonly book?: (input: BookInput, ctx: ConnectorContext) => Op<BookResult>;
  readonly retrieveBooking?: (
    ourReference: BookingId,
    ctx: ConnectorContext
  ) => Op<ProviderBooking | null>;
  readonly cancel?: (
    booking: StoredBooking,
    ctx: ConnectorContext
  ) => Op<CancelResult>;

  readonly issue?: (
    booking: StoredBooking,
    ctx: ConnectorContext
  ) => Op<IssueResult>;

  readonly issueOffer?: (
    input: IssueOfferInput,
    ctx: ConnectorContext
  ) => Op<IssueOfferResult>;

  readonly syncContent?: (
    cursor: string | null,
    ctx: ConnectorContext
  ) => Stream.Stream<ConnectorContentPage, ConnectorError>;

  readonly testConnection?: (
    input: TestConnectionInput,
    ctx: ConnectorContext
  ) => Op<void>;

  readonly fetchDocuments?: (
    booking: FetchDocumentsInput,
    ctx: ConnectorContext
  ) => Op<readonly FetchedDocument[]>;

  readonly hold?: (input: HoldInput, ctx: ConnectorContext) => Op<HoldResult>;

  readonly confirmHold?: (
    booking: HeldBooking,
    ctx: ConnectorContext
  ) => Op<ConfirmHoldResult>;

  readonly extendHold?: (
    input: ExtendHoldInput,
    ctx: ConnectorContext
  ) => Op<ExtendHoldResult>;
}

export type TestConnectionInput = Readonly<Record<string, never>>;

export type OperationName = Exclude<keyof Connector, "manifest" | "issueOffer">;

export function issueMethodOf(
  manifest: Pick<ConnectorManifest, "capabilities">
): "issue" | "issueOffer" {
  return manifest.capabilities.includes("book") ? "issue" : "issueOffer";
}

export const OPERATION_CAPABILITY: Readonly<Record<OperationName, Capability>> =
  {
    book: "book",
    cancel: "cancel",

    confirmHold: "hold",
    extendHold: "hold.extend",
    fetchDocuments: "documents.fetch",
    hold: "hold",
    issue: "issue",
    recheck: "recheck",
    retrieveBooking: "booking.retrieve_by_reference",
    search: "search",
    syncContent: "content.sync",
    testConnection: "connection.test",
  };

export interface WritePolicy {
  readonly maybeActed: "SupplierOutcomeUnknown" | "SupplierUnavailable";

  readonly repeatsMarkedIdempotent: boolean;

  readonly strictness: number;
}

function freezeWritePolicies(
  rows: Readonly<Partial<Record<OperationName, WritePolicy>>>
): Readonly<Partial<Record<OperationName, WritePolicy>>> {
  const frozen: Partial<Record<OperationName, WritePolicy>> = {};
  for (const [operation, row] of Object.entries(rows) as [
    OperationName,
    WritePolicy,
  ][]) {
    if (
      row.maybeActed === "SupplierOutcomeUnknown" &&
      row.repeatsMarkedIdempotent
    ) {
      throw new TypeError(
        `WRITE_OPERATIONS.${operation}: a row whose «may have acted» is SupplierOutcomeUnknown cannot repeat a request (repeatsMarkedIdempotent must be false)`
      );
    }
    frozen[operation] = Object.freeze({ ...row });
  }
  return Object.freeze(frozen);
}

export const WRITE_OPERATIONS: Readonly<
  Partial<Record<OperationName, WritePolicy>>
> = freezeWritePolicies(WRITE_POLICY_ROWS);

export const WRITE_CAPABILITIES: readonly Capability[] = Object.freeze([
  ...new Set<Capability>([
    ...Object.keys(WRITE_OPERATIONS).map(
      (operation) => OPERATION_CAPABILITY[operation as OperationName]
    ),
    "book.on_request",
  ]),
]);

export function writePolicyOf(
  operation: OperationName | undefined
): WritePolicy | undefined {
  return operation !== undefined && Object.hasOwn(WRITE_OPERATIONS, operation)
    ? WRITE_OPERATIONS[operation]
    : undefined;
}

export function normalizeEgressHost(entry: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(`https://${entry}`);
  } catch {
    return undefined;
  }
  const bare =
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === "/" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    parsed.port !== "0" &&
    !entry.includes("/") &&
    !entry.includes("@");
  return bare ? parsed.host : undefined;
}

const isPositiveInteger = (value: number) =>
  Number.isInteger(value) && value > 0;

export const CREDENTIAL_ANNOTATION_KEYWORDS = [
  "$schema",
  "description",
  "title",
] as const;

const CREDENTIAL_ROOT_ENFORCED = ["additionalProperties", "required"] as const;

const CREDENTIAL_PROPERTY_ENFORCED = [
  "const",
  "enum",
  "maxLength",
  "minLength",
  "pattern",
] as const;

const CREDENTIAL_ROOT_KEYWORDS = new Set<string>([
  ...CREDENTIAL_ANNOTATION_KEYWORDS,
  ...CREDENTIAL_ROOT_ENFORCED,
  "properties",
  "type",
]);

const CREDENTIAL_PROPERTY_KEYWORDS = new Set<string>([
  "description",
  "title",
  ...CREDENTIAL_PROPERTY_ENFORCED,
  "type",
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const isLength = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

function propertyValueProblems(
  name: string,
  property: Record<string, unknown>
): string[] {
  const problems: string[] = [];
  for (const keyword of ["minLength", "maxLength"] as const) {
    if (keyword in property && !isLength(property[keyword])) {
      problems.push(
        `property "${name}": ${keyword} must be a non-negative integer`
      );
    }
  }
  const { maxLength, minLength } = property;
  if (isLength(minLength) && isLength(maxLength) && minLength > maxLength) {
    problems.push(`property "${name}": minLength must not exceed maxLength`);
  }
  if ("pattern" in property) {
    const { pattern } = property;
    let compiles = false;
    if (typeof pattern === "string") {
      try {
        new RegExp(pattern).test("");
        compiles = true;
      } catch {
        compiles = false;
      }
    }
    if (!compiles) {
      problems.push(
        `property "${name}": pattern must be a regular expression that compiles`
      );
    }
  }
  if (
    "enum" in property &&
    !(
      Array.isArray(property.enum) &&
      property.enum.length > 0 &&
      property.enum.every((value) => typeof value === "string")
    )
  ) {
    problems.push(
      `property "${name}": enum must be a non-empty array of strings`
    );
  }
  if ("const" in property && typeof property.const !== "string") {
    problems.push(`property "${name}": const must be a string`);
  }
  return problems;
}

export function credentialSchemaProblems(schema: unknown): string[] {
  const problems: string[] = [];
  const say = (problem: string) =>
    problems.push(`credentialSchema: ${problem}`);
  if (!isPlainObject(schema)) {
    say("must be an object");
    return problems;
  }
  for (const keyword of Object.keys(schema)) {
    if (!CREDENTIAL_ROOT_KEYWORDS.has(keyword)) {
      say(`"${keyword}" is not enforced by the credential validator`);
    }
  }
  if (schema.type !== "object") {
    say('the root must be type "object"');
  }
  const { additionalProperties, properties = {}, required = [] } = schema;
  if (
    additionalProperties !== undefined &&
    typeof additionalProperties !== "boolean"
  ) {
    say("additionalProperties must be true or false");
  }
  if (!isPlainObject(properties)) {
    say("properties must be an object");
    return problems;
  }
  for (const [name, property] of Object.entries(properties)) {
    if (!isPlainObject(property)) {
      say(`property "${name}" must be a schema`);
      continue;
    }
    for (const keyword of Object.keys(property)) {
      if (!CREDENTIAL_PROPERTY_KEYWORDS.has(keyword)) {
        say(
          `property "${name}": "${keyword}" is not enforced by the credential validator`
        );
      }
    }
    if (property.type !== "string") {
      say(`property "${name}" must be type "string"`);
    }
    for (const problem of propertyValueProblems(name, property)) {
      say(problem);
    }
  }
  if (
    !Array.isArray(required) ||
    required.some(
      (key) => typeof key !== "string" || !Object.hasOwn(properties, key)
    )
  ) {
    say("required must be an array naming declared properties");
  }
  return problems;
}

export function ownTimeoutOf(
  manifest: Pick<ConnectorManifest, "timeouts">,
  operation: OperationName
): number {
  const { timeouts } = manifest;
  if (writePolicyOf(operation)) {
    return timeouts.bookMs;
  }
  if (operation === "syncContent") {
    return timeouts.syncMs ?? DEFAULT_SYNC_TIMEOUT_MS;
  }
  return operation === "fetchDocuments"
    ? (timeouts.documentsMs ?? timeouts.searchMs)
    : timeouts.searchMs;
}

function syncProblems(manifest: ConnectorManifest): string[] {
  const { syncMs } = manifest.timeouts;
  if (syncMs === undefined) {
    return [];
  }
  const problems: string[] = [];
  if (!(isPositiveInteger(syncMs) && syncMs <= MAX_SYNC_TIMEOUT_MS)) {
    problems.push(
      `timeouts.syncMs must be an integer from 1 to ${MAX_SYNC_TIMEOUT_MS}`
    );
  }
  if (!manifest.capabilities.includes("content.sync")) {
    problems.push('timeouts.syncMs needs "content.sync" declared');
  }
  return problems;
}

function documentsProblems(manifest: ConnectorManifest): string[] {
  const problems: string[] = [];
  const { documentsMs } = manifest.timeouts;
  const { documentsResponseBytes } = manifest.limits;
  if (documentsMs !== undefined && !isPositiveInteger(documentsMs)) {
    problems.push("timeouts.documentsMs must be a positive integer");
  }
  if (
    documentsResponseBytes !== undefined &&
    !(
      isPositiveInteger(documentsResponseBytes) &&
      documentsResponseBytes <= MAX_DOCUMENTS_RESPONSE_BYTES
    )
  ) {
    problems.push(
      `limits.documentsResponseBytes must be an integer from 1 to ${MAX_DOCUMENTS_RESPONSE_BYTES}`
    );
  }
  if (
    (documentsMs !== undefined || documentsResponseBytes !== undefined) &&
    !manifest.capabilities.includes("documents.fetch")
  ) {
    problems.push(
      'timeouts.documentsMs and limits.documentsResponseBytes need "documents.fetch" declared'
    );
  }
  return problems;
}

function windowProblems(manifest: ConnectorManifest): string[] {
  if (!("window" in manifest.limits) || manifest.limits.window === undefined) {
    return [];
  }
  const window: unknown = manifest.limits.window;
  const calls: unknown = (window as { calls?: unknown } | null)?.calls;
  const seconds: unknown = (window as { seconds?: unknown } | null)?.seconds;
  return typeof calls === "number" &&
    typeof seconds === "number" &&
    isPositiveInteger(calls) &&
    isPositiveInteger(seconds) &&
    seconds <= MAX_LIMIT_WINDOW_SECONDS &&
    calls >= MIN_LIMIT_WINDOW_CALLS
    ? []
    : [
        `limits.window must be { calls, seconds }: positive integers, calls at least ${MIN_LIMIT_WINDOW_CALLS} (40 % of it is the sync's share, at least 1), seconds at most ${MAX_LIMIT_WINDOW_SECONDS}`,
      ];
}

function writeEnvironmentsProblems(manifest: ConnectorManifest): string[] {
  const { writeEnvironments } = manifest;
  if (writeEnvironments === undefined) {
    const writes: string[] = manifest.capabilities.filter((capability) =>
      WRITE_CAPABILITIES.includes(capability)
    );

    if (manifest.offlineBooking !== undefined) {
      writes.push("offlineBooking");
    }
    return writes.length === 0
      ? []
      : [
          `declares writes (${writes.join(", ")}) but not writeEnvironments: name the environments the core books, cancels and issues on (["test", "live"], or ["live"] when its test reaches production)`,
        ];
  }
  const sound =
    Array.isArray(writeEnvironments) &&
    writeEnvironments.length > 0 &&
    writeEnvironments.every(
      (environment: unknown) =>
        connectionEnvironmentSchema.safeParse(environment).success
    );
  return sound
    ? []
    : ['writeEnvironments must be a non-empty list of "test" and "live"'];
}

function noBookingLookupProblems(manifest: ConnectorManifest): string[] {
  const { capabilities, noBookingLookup } = manifest;
  if (noBookingLookup === undefined) {
    return [];
  }
  const problems: string[] = [];
  const reason: unknown = (noBookingLookup as { reason?: unknown } | null)
    ?.reason;
  if (typeof reason !== "string" || reason.trim() === "") {
    problems.push(
      "noBookingLookup.reason must say why the supplier finds no booking by our reference"
    );
  }
  if (!capabilities.includes("book")) {
    problems.push('noBookingLookup needs "book" declared');
  }
  if (capabilities.includes("booking.retrieve_by_reference")) {
    problems.push(
      'noBookingLookup excludes "booking.retrieve_by_reference": the supplier finds a booking by our reference or it does not'
    );
  }
  return problems;
}

const OFFLINE_BOOKING_EXCLUDES: readonly Capability[] = [
  "book",
  "book.on_request",
  "booking.retrieve_by_reference",
];

function offlineBookingProblems(manifest: ConnectorManifest): string[] {
  const offline = manifest.offlineBooking as
    | { requiredPartyFields?: unknown; supplierNotice?: unknown }
    | null
    | undefined;
  if (offline === undefined) {
    return [];
  }
  const problems: string[] = [];
  const fields = offline?.requiredPartyFields as
    | { every?: unknown; lead?: unknown }
    | undefined;
  const soundList = (list: unknown) =>
    Array.isArray(list) &&
    list.every((field) => bookingPartyFieldSchema.safeParse(field).success);
  if (!(fields && soundList(fields.every) && soundList(fields.lead))) {
    problems.push(
      "offlineBooking.requiredPartyFields must be { every, lead }: lists of BookingPartyField"
    );
  }
  if (offline?.supplierNotice !== "email") {
    problems.push('offlineBooking.supplierNotice must be "email"');
  }
  for (const capability of OFFLINE_BOOKING_EXCLUDES) {
    if (manifest.capabilities.includes(capability)) {
      problems.push(
        `offlineBooking excludes "${capability}": the core makes the booking, the supplier is never called to book`
      );
    }
  }
  if (manifest.rejectsDuplicateReference) {
    problems.push(
      "offlineBooking excludes rejectsDuplicateReference: no book is ever sent"
    );
  }
  return problems;
}

function holdProblems(manifest: ConnectorManifest): string[] {
  const range = `an integer from 1 to ${BOOKING_HOLD_MAX_EXPIRATION_MINUTES}`;
  const declared = manifest.capabilities.includes("hold");
  if (manifest.hold === undefined) {
    return declared
      ? [
          `declares "hold" without hold.maxExpirationMinutes: the supplier's longest hold, ${range}`,
        ]
      : [];
  }
  if (!declared) {
    return ['hold.maxExpirationMinutes needs "hold" declared'];
  }
  const max: unknown = (manifest.hold as { maxExpirationMinutes?: unknown })
    ?.maxExpirationMinutes;
  return typeof max === "number" &&
    isPositiveInteger(max) &&
    max <= BOOKING_HOLD_MAX_EXPIRATION_MINUTES
    ? []
    : [`hold.maxExpirationMinutes must be ${range}`];
}

const MODIFIER_BASE: Partial<Record<Capability, Capability>> = {
  "book.on_request": "book",
  "hold.extend": "hold",
  "search.streaming": "search",
};

export function connectorProblems(connector: Connector): string[] {
  const { manifest } = connector;
  const problems: string[] = [];
  if (!connectorIdSchema.safeParse(manifest.id).success) {
    problems.push(`id "${manifest.id}" is not a snake_case connector id`);
  }
  if (Result.isFailure(SemVer.parse(manifest.version))) {
    problems.push(`version "${manifest.version}" is not semver`);
  }
  const { maxConcurrency, requestsPerSecond } = manifest.limits;
  if (
    !isPositiveInteger(maxConcurrency) ||
    !isPositiveInteger(requestsPerSecond)
  ) {
    problems.push("limits must be positive integers");
  }
  problems.push(...windowProblems(manifest));
  problems.push(...documentsProblems(manifest));
  problems.push(...syncProblems(manifest));
  problems.push(...writeEnvironmentsProblems(manifest));
  problems.push(...noBookingLookupProblems(manifest));
  problems.push(...offlineBookingProblems(manifest));
  problems.push(...holdProblems(manifest));

  if ("cache" in manifest && manifest.cache !== undefined) {
    const ttlMs: unknown = (manifest.cache as { ttlMs?: unknown } | null)
      ?.ttlMs;
    if (
      typeof ttlMs !== "number" ||
      !Number.isInteger(ttlMs) ||
      ttlMs < 0 ||
      ttlMs > MAX_CACHE_TTL_MS
    ) {
      problems.push(
        `cache.ttlMs must be an integer from 0 to ${MAX_CACHE_TTL_MS}`
      );
    }
  }
  for (const host of manifest.egress.hosts) {
    if (normalizeEgressHost(host) === undefined) {
      problems.push(`egress host "${host}" is not a host or host:port`);
    }
  }
  problems.push(...credentialSchemaProblems(manifest.credentialSchema));
  const declared = new Set<string>(manifest.capabilities);
  const known = new Set<string>(CAPABILITIES);
  for (const capability of manifest.capabilities) {
    if (!known.has(capability)) {
      problems.push(`unknown capability "${capability}"`);
    }
    const base = MODIFIER_BASE[capability];
    if (base && !declared.has(base)) {
      problems.push(`"${capability}" needs "${base}" declared`);
    }
  }
  const issueMethod = issueMethodOf(manifest);
  const offerIssuing = typeof connector.issueOffer === "function";
  if (offerIssuing && issueMethod === "issue") {
    problems.push(
      'has issueOffer() but declares "book": it issues the booking with issue()'
    );
  }
  if (offerIssuing && !declared.has("issue")) {
    problems.push('has issueOffer() but does not declare "issue"');
  }
  for (const [operation, capability] of Object.entries(OPERATION_CAPABILITY)) {
    if (operation === "issue" && issueMethod === "issueOffer") {
      if (typeof connector.issue === "function") {
        problems.push(
          'has issue() without "book": with no booking to issue, it implements issueOffer()'
        );
      }
      if (declared.has("issue") && !offerIssuing) {
        problems.push(
          'declares "issue" without "book" but has no issueOffer()'
        );
      }
      continue;
    }
    const implemented =
      typeof connector[operation as OperationName] === "function";
    if (declared.has(capability) && !implemented) {
      problems.push(`declares "${capability}" but has no ${operation}()`);
    }
    if (implemented && !declared.has(capability)) {
      problems.push(`has ${operation}() but does not declare "${capability}"`);
    }
  }
  return problems;
}

export function defineConnector<const C extends Connector>(connector: C): C {
  const problems = connectorProblems(connector);
  if (problems.length > 0) {
    throw new TypeError(
      `connector ${connector.manifest.id}@${connector.manifest.version}: ${problems.join("; ")}`
    );
  }
  return connector;
}
