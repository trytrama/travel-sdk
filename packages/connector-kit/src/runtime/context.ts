import type { Effect } from "effect";

import type { CountryCode } from "../contract/codes.ts";
import type { ConnectionEnvironment } from "../contract/connection.ts";
import type { ConnectionId } from "../contract/ids.ts";
import type { Place } from "../contract/place.ts";
import type {
  ConnectorManifest,
  OperationName,
  SearchNotice,
} from "./connector.ts";
import {
  markBound,
  registerAdmission,
  registerCallRecorder,
  registerPreparation,
  registerUnboundContext,
  type RunningOperation,
  runningOperationNow,
  withLog,
  withRun,
} from "./context-binding.ts";
import {
  type ConnectorCallTrace,
  type ConnectorHttpClient,
  createConnectorHttpClient,
  type RetryPolicy,
} from "./http-client.ts";
import type { TraceContext } from "./trace.ts";

export interface ConnectorContext {
  readonly credential: Readonly<Record<string, string>>;
  readonly http: ConnectorHttpClient;
  readonly cache: ConnectorCache;

  readonly operation?: OperationName;

  readonly environment?: ConnectionEnvironment;

  readonly buyerOrganizationId?: string;

  readonly log: (message: string, fields?: ConnectorLogFields) => void;

  readonly notice?: (notice: SearchNotice) => void;

  readonly storedProducts?: StoredProducts;
}

export interface StoredProduct {
  supplierProductRef: string;

  productId: string;
  name: string;

  content: Readonly<Record<string, unknown>>;
}

export interface StoredProductsQuery {
  country: string;

  supplierPlaceId?: string;

  limit: number;
}

export interface StoredProducts {
  inSupplierPlace: (
    query: StoredProductsQuery
  ) => Promise<readonly StoredProduct[]>;

  nearPoint?: (
    query: StoredProductsNearPointQuery
  ) => Promise<readonly StoredProductNearPoint[]>;
}

export interface StoredProductsNearPointQuery {
  country: CountryCode;

  lat: number;
  lng: number;

  radiusKm: number;

  limit: number;
}

export interface StoredProductNearPoint extends StoredProduct {
  place: Place;

  distanceKm: number;
}

export type ConnectorLogFields = Readonly<
  Record<string, string | number | boolean>
>;

export interface ConnectorCache {
  get: (key: string) => string | undefined;
  set: (key: string, value: string, ttlMs: number) => void;
}

export interface ConnectorLogLine {
  event: "supply.connector_log";
  connectorId: string;
  connectorVersion: string;
  connectionId?: ConnectionId;
  message: string;
  fields?: ConnectorLogFields;
}

export type RunVerdict = "answered" | "failed" | "neutral";

export interface RunReleaseDetail {
  supplierRateLimit?: { retryAfterMs?: number };
}

export type ThrottleCause =
  | "no_turn"
  | "queue_full"
  | "limits_unavailable"
  | "gate_unavailable"
  | "supplier_backoff"
  | "sync_budget"
  | "sync_over_share";

export interface AdmissionRequest {
  operation: OperationName;

  calls?: number;

  maxWaitMs: number;

  holdMs: number;

  signal: AbortSignal;
}

export type AdmissionTurn =
  | {
      granted: true;
      release: (verdict: RunVerdict, detail?: RunReleaseDetail) => void;
    }
  | { granted: false; refusal: "circuit_open"; retryAfterMs?: number }
  | {
      granted: false;
      refusal: "throttled";
      cause: ThrottleCause;

      retryAfterMs?: number;
    };

export interface RunAdmission {
  acquire: (request: AdmissionRequest) => Promise<AdmissionTurn>;
}

export type SupplierCallOutcome =
  | "ok"
  | "error"
  | "timeout"
  | "throttled"
  | "aborted"
  | "circuit_open";

export interface SupplierCallObservation {
  operation: OperationName;
  outcome: SupplierCallOutcome;

  errorTag?: string;

  startedAt: number;

  endedAt: number;

  queueWaitMs?: number;
}

export type SupplierCallRecorder = (call: SupplierCallObservation) => void;

export interface ConnectorContextOptions {
  manifest: ConnectorManifest;
  credential: Readonly<Record<string, string>>;

  fetch: typeof fetch;
  connectionId?: ConnectionId;

  environment?: ConnectionEnvironment;

  buyerOrganizationId?: string;

  storedProducts?: StoredProducts;

  parentTrace?: TraceContext;

  cache: ConnectorCache;

  admission?: RunAdmission;

  beforeOperation?: () => Promise<void>;

  recordCall?: SupplierCallRecorder;
  emitTrace?: (trace: ConnectorCallTrace) => void;
  emitLog?: (line: ConnectorLogLine) => void;
  maxResponseBytes?: number;
  maxStreamBytes?: number;
  retry?: Partial<RetryPolicy>;
  sleep?: (ms: number) => Effect.Effect<void>;
  random?: () => number;
}

export function createMemoryConnectorCache(
  now: () => number = Date.now
): ConnectorCache {
  const entries = new Map<string, { value: string; expiresAt: number }>();
  return {
    get: (key) => {
      const entry = entries.get(key);
      if (!entry) {
        return;
      }
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return;
      }
      return entry.value;
    },
    set: (key, value, ttlMs) => {
      entries.set(key, { expiresAt: now() + ttlMs, value });
    },
  };
}

function maxResponseBytesOf(
  options: ConnectorContextOptions,
  operation: OperationName | undefined
): number | undefined {
  const documents = options.manifest.limits.documentsResponseBytes;
  return operation === "fetchDocuments" && documents !== undefined
    ? documents
    : options.maxResponseBytes;
}

function buildContext(
  options: ConnectorContextOptions,
  running: RunningOperation | undefined
): ConnectorContext {
  const { manifest } = options;
  const operation = running?.operation;
  const emitLog = options.emitLog ?? ((line) => console.info(line));
  const log: ConnectorContext["log"] = (message, fields) =>
    emitLog({
      connectionId: options.connectionId,
      connectorId: manifest.id,
      connectorVersion: manifest.version,
      event: "supply.connector_log",
      fields,
      message,
    });
  const ctx: ConnectorContext = {
    cache: options.cache,
    credential: options.credential,
    ...(options.environment === undefined
      ? {}
      : { environment: options.environment }),
    ...(options.buyerOrganizationId === undefined
      ? {}
      : { buyerOrganizationId: options.buyerOrganizationId }),
    ...(options.storedProducts === undefined
      ? {}
      : { storedProducts: options.storedProducts }),
    http: createConnectorHttpClient(
      withRun(
        withLog(
          {
            connectionId: options.connectionId,
            connectorId: manifest.id,
            connectorVersion: manifest.version,
            egressHosts: manifest.egress.hosts,
            emitTrace: options.emitTrace,
            fetch: options.fetch,
            maxResponseBytes: maxResponseBytesOf(options, operation),
            maxStreamBytes: options.maxStreamBytes,
            parentTrace: options.parentTrace,
            random: options.random,
            retry: options.retry,
            sleep: options.sleep,
          },
          log
        ),
        running
      )
    ),
    log,

    ...(running?.operation === "search"
      ? {
          notice: (notice: SearchNotice) => {
            running.onNotice?.(notice);
          },
        }
      : {}),
    operation,
  };
  if (running === undefined) {
    registerUnboundContext(ctx, (next) => buildContext(options, next));
    registerAdmission(ctx, options.admission);
    registerPreparation(ctx, options.beforeOperation);
    registerCallRecorder(ctx, options.recordCall);
  } else {
    markBound(ctx);
  }
  return ctx;
}

export function createConnectorContext(
  options: ConnectorContextOptions
): ConnectorContext {
  const running = runningOperationNow();
  if (running) {
    throw new TypeError(
      `createConnectorContext: called inside a running operation (${running.operation}); a connector uses the context it is handed`
    );
  }

  if (!options.cache) {
    throw new TypeError(
      "createConnectorContext: pass the connection's cache (one per connection)"
    );
  }
  return buildContext(options, undefined);
}
