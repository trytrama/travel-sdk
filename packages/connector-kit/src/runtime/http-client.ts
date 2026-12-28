import { Cause, Data, Duration, Effect, Exit, Stream } from "effect";

import type { ConnectionId } from "../contract/ids.ts";
import {
  CONNECTOR_ERROR_TAGS,
  type ConnectorError,
  InvalidCredentials,
  normalizeEgressHost,
  type OperationName,
  ResponseTooLarge,
  SupplierOutcomeUnknown,
  SupplierRejected,
  SupplierUnavailable,
  type WritePolicy,
  writePolicyOf,
} from "./connector.ts";
import {
  answerAfterSettled,
  boundLogOf,
  boundRunOf,
  LATE_ANSWER,
  logTraceDropped,
  REQUEST_AFTER_SETTLED,
  requestAfterSettled,
  type RunningOperation,
  RunningOperationRef,
  traceWhenInterrupted,
} from "./context-binding.ts";
import {
  DEFAULT_SUPPLIER_PAUSE_MS,
  MAX_SUPPLIER_PAUSE_MS,
} from "./credential-gate.ts";
import { formatTraceparent, startTrace, type TraceContext } from "./trace.ts";
import { XmlParseError } from "./xml-stream.ts";

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

const DEFAULT_RETRY: RetryPolicy = {
  baseDelayMs: 200,
  maxAttempts: 3,
  maxDelayMs: 2000,
};

const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const DEFAULT_MAX_STREAM_BYTES = 64 * 1024 * 1024;

const NEVER_SENT_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504]);

const TOO_MANY_REQUESTS = 429;

const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface ConnectorHttpRequest {
  url: string;
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array<ArrayBuffer>;

  idempotent?: boolean;

  commits?: boolean;

  label?: string;
}

export interface ConnectorHttpResponse {
  status: number;
  headers: Headers;
  text: string;
}

export interface ConnectorHttpClient {
  request: (
    req: ConnectorHttpRequest
  ) => Effect.Effect<ConnectorHttpResponse, ConnectorError>;

  stream: (
    req: ConnectorHttpRequest
  ) => Stream.Stream<Uint8Array, ConnectorError>;
}

export class EgressDenied extends Data.TaggedError("EgressDenied")<{
  reason: "invalid_url" | "scheme" | "host" | "port";
  host?: string;
}> {}

export const SDK_ERROR_TAGS: readonly string[] = [
  ...CONNECTOR_ERROR_TAGS,
  new XmlParseError({ message: "" })._tag,
  new EgressDenied({ reason: "host" })._tag,
];

const EFFECT_ERROR_TAGS: readonly string[] = [
  new Cause.UnknownError(undefined)._tag,
  new Cause.TimeoutError()._tag,
  new Cause.NoSuchElementError()._tag,
  new Cause.IllegalArgumentError()._tag,
  new Cause.ExceededCapacityError()._tag,
  new Cause.AsyncFiberError(undefined as never)._tag,

  Cause.Done()._tag,
];

export const KNOWN_ERROR_NAMES: ReadonlySet<string> = new Set([
  ...SDK_ERROR_TAGS,
  REQUEST_AFTER_SETTLED,
  LATE_ANSWER,
  ...EFFECT_ERROR_TAGS,
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "EvalError",
  "URIError",
  "AggregateError",
  "AbortError",
  "TimeoutError",
  "defect",
  "unknown",
]);

export function boundedErrorName(name: unknown): string {
  return typeof name === "string" && KNOWN_ERROR_NAMES.has(name)
    ? name
    : "other";
}

export function ownErrorName(value: unknown): unknown {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const tag: unknown = (value as { _tag?: unknown })._tag;
  if (typeof tag === "string") {
    return tag;
  }
  return value instanceof Error ? value.name : undefined;
}

function traceErrorName(failure: unknown): string {
  try {
    return boundedErrorName(ownErrorName(failure) ?? "unknown");
  } catch {
    return "unknown";
  }
}

export type ConnectorCallOutcome = "ok" | "error" | "throttled" | "aborted";

export interface ConnectorCallTrace {
  event: "supply.connector_call";
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  connectorId: string;
  connectorVersion: string;
  connectionId?: ConnectionId;
  method: string;
  host: string;
  label?: string;

  operation?: OperationName;
  attempt: number;
  status?: number;
  durationMs: number;
  outcome: ConnectorCallOutcome;

  error?: { name: string };
}

export interface ConnectorHttpClientOptions {
  connectorId: string;
  connectorVersion: string;
  egressHosts: readonly string[];
  fetch: typeof fetch;
  connectionId?: ConnectionId;
  parentTrace?: TraceContext;
  emitTrace?: (trace: ConnectorCallTrace) => void;

  maxResponseBytes?: number;

  maxStreamBytes?: number;
  retry?: Partial<RetryPolicy>;
  sleep?: (ms: number) => Effect.Effect<void>;
  now?: () => number;

  random?: () => number;
}

type AttemptResult =
  | { kind: "response"; response: Response; text?: string }
  | { kind: "status"; status: number; retryAfterMs?: number }
  | { kind: "redirection"; status: number }
  | { kind: "too_large"; status: number }
  | { kind: "network"; name: string; maybeSent: boolean; status?: number }
  | { kind: "late"; running: RunningOperation; status: number }
  | { kind: "refused"; running: RunningOperation };

interface AttemptProbe {
  sent: boolean;
  status?: number;
}

interface Attempted {
  result: AttemptResult;

  release?: () => Promise<void>;
}

async function readCapped(
  response: Response,
  limitBytes: number
): Promise<
  { text: string } | { tooLarge: true; release: () => Promise<void> }
> {
  const declared = Number(response.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > limitBytes) {
    return { release: () => dropBody(response), tooLarge: true };
  }
  if (!response.body) {
    return { text: "" };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return { text: text + decoder.decode() };
    }
    total += value.byteLength;
    if (total > limitBytes) {
      return { release: () => reader.cancel(), tooLarge: true };
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function dropBody(response: Response): Promise<void> {
  await response.body?.cancel();
}

function releaseBestEffort(release: () => Promise<void>): Effect.Effect<void> {
  return Effect.tryPromise(release).pipe(Effect.ignore);
}

function isDeltaSeconds(value: string): boolean {
  for (const char of value) {
    if (char < "0" || char > "9") {
      return false;
    }
  }
  return value.length > 0;
}

export function parseRetryAfter(
  value: string | null,
  nowMs: number
): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (isDeltaSeconds(trimmed)) {
    return Number(trimmed) * 1000;
  }
  if (!trimmed.endsWith("GMT")) {
    return undefined;
  }
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - nowMs);
}

export function parseRateLimitReset(value: string | null): number | undefined {
  const trimmed = value?.trim();
  return trimmed && isDeltaSeconds(trimmed)
    ? Number(trimmed) * 1000
    : undefined;
}

function supplierBackoffOf(retryAfterMs: number | undefined): number {
  return retryAfterMs === undefined
    ? DEFAULT_SUPPLIER_PAUSE_MS
    : Math.min(
        MAX_SUPPLIER_PAUSE_MS,
        Math.max(DEFAULT_SUPPLIER_PAUSE_MS, retryAfterMs)
      );
}

function callOutcome(status: number): ConnectorCallOutcome {
  if (status === 429) {
    return "throttled";
  }
  return status >= 400 ? "error" : "ok";
}

function exitOutcome(exit: Exit.Exit<unknown, unknown>): {
  outcome: ConnectorCallOutcome;
  error?: { name: string };
} {
  if (Exit.isSuccess(exit)) {
    return { outcome: "ok" };
  }
  if (Cause.hasInterruptsOnly(exit.cause)) {
    return { outcome: "aborted" };
  }
  return {
    error: { name: traceErrorName(Cause.squash(exit.cause)) },
    outcome: "error",
  };
}

function isFollowableRedirect(response: Response): boolean {
  return (
    response.type === "opaqueredirect" || REDIRECT_STATUSES.has(response.status)
  );
}

const isRedirection = (status: number) => status >= 300 && status < 400;

const mayHaveActedStatus = (status: number) => status === 429 || status >= 500;

const strictness = (operation: OperationName | undefined): number =>
  writePolicyOf(operation)?.strictness ?? 0;

function effectiveOperation(
  bound: OperationName | undefined,
  running: OperationName | undefined
): OperationName | undefined {
  return strictness(bound) > strictness(running) ? bound : (running ?? bound);
}

function mayHaveBeenSent(error: unknown): boolean {
  try {
    const cause: unknown = error instanceof Error ? error.cause : undefined;
    const code: unknown =
      cause && typeof cause === "object" && "code" in cause
        ? cause.code
        : undefined;
    return typeof code !== "string" || !NEVER_SENT_CODES.has(code);
  } catch {
    return true;
  }
}

const settledRunOf = (runs: readonly RunningOperation[]) =>
  runs.find((run) => run.settled);

function linkAbort(
  target: AbortController,
  sources: readonly AbortSignal[]
): () => void {
  const abort = () => target.abort();
  for (const source of sources) {
    if (source.aborted) {
      abort();
    } else {
      source.addEventListener("abort", abort, { once: true });
    }
  }
  return () => {
    for (const source of sources) {
      source.removeEventListener("abort", abort);
    }
  };
}

const isSuccess = (status: number) => status >= 200 && status < 300;

function statusError(status: number): ConnectorError {
  if (status === 401 || status === 403) {
    return new InvalidCredentials();
  }
  if (status >= 400 && status < 500) {
    return new SupplierRejected({ supplierCode: `http_${status}` });
  }
  return new SupplierUnavailable({ status });
}

const cancelBody = (response: Response): Effect.Effect<void> =>
  releaseBestEffort(() => dropBody(response));

export function createConnectorHttpClient(
  options: ConnectorHttpClientOptions
): ConnectorHttpClient {
  const retry = { ...DEFAULT_RETRY, ...options.retry };
  const maxResponseBytes =
    options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const maxStreamBytes = options.maxStreamBytes ?? DEFAULT_MAX_STREAM_BYTES;
  const egressHosts = new Set<string>();
  const egressHostnames = new Set<string>();
  for (const entry of options.egressHosts) {
    const host = normalizeEgressHost(entry);
    if (host !== undefined) {
      egressHosts.add(host);
      egressHostnames.add(new URL(`https://${host}`).hostname);
    }
  }
  const boundRun = boundRunOf(options);
  const boundOperation = boundRun?.operation;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => Effect.sleep(Duration.millis(ms)));
  const emitTrace = options.emitTrace ?? ((trace) => console.info(trace));
  const contextLog = boundLogOf(options);
  const parentHeader = options.parentTrace
    ? formatTraceparent(options.parentTrace)
    : undefined;

  const checkEgress = (url: string): Effect.Effect<URL> => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return Effect.die(new EgressDenied({ reason: "invalid_url" }));
    }
    if (parsed.protocol !== "https:") {
      return Effect.die(
        new EgressDenied({ host: parsed.hostname, reason: "scheme" })
      );
    }

    if (!egressHosts.has(parsed.host)) {
      const reason = egressHostnames.has(parsed.hostname) ? "port" : "host";
      return Effect.die(new EgressDenied({ host: parsed.hostname, reason }));
    }
    return Effect.succeed(parsed);
  };

  const tracer = (
    url: URL,
    req: ConnectorHttpRequest,
    attempt: number,
    operation: OperationName | undefined
  ) => {
    const span = startTrace(parentHeader);
    const startedAt = now();
    return (
      fields: {
        outcome: ConnectorCallOutcome;
        status?: number;
        error?: { name: string };
      },
      endedAt = now()
    ) => {
      try {
        emitTrace({
          attempt,
          connectionId: options.connectionId,
          connectorId: options.connectorId,
          connectorVersion: options.connectorVersion,
          durationMs: Math.max(0, endedAt - startedAt),
          event: "supply.connector_call",
          host: url.hostname,
          label: req.label,
          method: req.method ?? "GET",
          operation,
          parentSpanId: span.parentSpanId,
          spanId: span.spanId,
          traceId: span.traceId,
          ...fields,
        });
      } catch (error) {
        logTraceDropped(contextLog, traceErrorName(error), operation);
      }
    };
  };

  const attemptOnce = (
    url: URL,
    req: ConnectorHttpRequest,
    readBody: boolean,
    committing: boolean,
    runs: readonly RunningOperation[],
    probe: AttemptProbe,
    linked?: AbortController
  ): Effect.Effect<AttemptResult> => {
    let answeredStatus: number | undefined;

    const committingRuns = committing ? runs : [];

    const markMaybeActed = () => {
      for (const run of committingRuns) {
        run.maybeActed = true;
      }
    };

    let tracking = false;
    const endTracking = () => {
      if (tracking) {
        tracking = false;
        for (const run of committingRuns) {
          run.inFlightCommitting -= 1;
        }
      }
    };
    const readAnswer = async (signal: AbortSignal): Promise<Attempted> => {
      const response = await options.fetch(url, {
        body: req.body,
        headers: req.headers,
        method: req.method ?? "GET",
        redirect: "manual",
        signal,
      });
      const { status } = response;
      answeredStatus = status;
      probe.status = status;

      const settledOnAnswer = settledRunOf(runs);
      if (settledOnAnswer) {
        markMaybeActed();
        return {
          release: () => dropBody(response),
          result: { kind: "late", running: settledOnAnswer, status },
        };
      }

      if (committing && isSuccess(status)) {
        for (const run of runs) {
          run.committedStatus ??= status;
        }
      }
      const release = () => dropBody(response);
      if (
        isFollowableRedirect(response) ||
        (committing && isRedirection(status))
      ) {
        markMaybeActed();
        return { release, result: { kind: "redirection", status } };
      }
      if (
        RETRYABLE_STATUSES.has(status) ||
        (committing && mayHaveActedStatus(status))
      ) {
        if (mayHaveActedStatus(status)) {
          markMaybeActed();
        }
        const retryAfterMs =
          parseRetryAfter(response.headers.get("retry-after"), now()) ??
          (status === TOO_MANY_REQUESTS
            ? parseRateLimitReset(response.headers.get("ratelimit-reset"))
            : undefined);
        return {
          release,
          result: { kind: "status", retryAfterMs, status },
        };
      }
      if (!readBody) {
        return { result: { kind: "response", response } };
      }
      const read = await readCapped(response, maxResponseBytes);
      if ("tooLarge" in read) {
        return { release: read.release, result: { kind: "too_large", status } };
      }

      const settledOnRead = settledRunOf(runs);
      if (settledOnRead) {
        markMaybeActed();
        return { result: { kind: "late", running: settledOnRead, status } };
      }
      return { result: { kind: "response", response, text: read.text } };
    };

    const fetchAttempt = async (signal: AbortSignal): Promise<Attempted> => {
      for (const run of committingRuns) {
        run.inFlightCommitting += 1;
      }
      tracking = true;
      probe.sent = true;
      try {
        return await readAnswer(signal);
      } catch (error) {
        if (answeredStatus !== undefined || mayHaveBeenSent(error)) {
          markMaybeActed();
        }
        throw error;
      } finally {
        endTracking();
      }
    };
    return Effect.tryPromise({
      catch: (error): Attempted => ({
        result: {
          kind: "network",
          maybeSent:
            answeredStatus === undefined
              ? mayHaveBeenSent(error)
              : committing || isSuccess(answeredStatus),
          name: traceErrorName(error),
          status: answeredStatus,
        },
      }),
      try: async (signal): Promise<Attempted> => {
        const settledBefore = settledRunOf(runs);
        if (settledBefore) {
          return { result: { kind: "refused", running: settledBefore } };
        }

        const controller = linked ?? new AbortController();
        const unlink = linkAbort(controller, [
          signal,
          ...runs.map((run) => run.controller.signal),
        ]);
        let keepLinked = false;
        try {
          const attempted = await fetchAttempt(controller.signal);
          keepLinked =
            linked !== undefined &&
            !linked.signal.aborted &&
            attempted.result.kind === "response";
          return attempted;
        } finally {
          if (keepLinked) {
            linked?.signal.addEventListener("abort", unlink, { once: true });
          } else {
            unlink();
          }
        }
      },
    }).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          if (tracking) {
            markMaybeActed();
            endTracking();
          }
        })
      ),
      Effect.catch((attempted) => Effect.succeed(attempted)),
      Effect.flatMap(({ release, result }) =>
        release
          ? releaseBestEffort(release).pipe(Effect.as(result))
          : Effect.succeed(result)
      )
    );
  };

  const rulesOf = (
    req: ConnectorHttpRequest,
    running: OperationName | undefined
  ) => {
    const operation = effectiveOperation(boundOperation, running);
    const policy: WritePolicy | undefined =
      req.commits === false ? undefined : writePolicyOf(operation);
    const canRepeat = policy
      ? policy.repeatsMarkedIdempotent && req.idempotent === true
      : (req.idempotent ??
        IDEMPOTENT_METHODS.has((req.method ?? "GET").toUpperCase()));
    const actedError = (
      status: number | undefined,
      retryAfterMs?: number
    ): ConnectorError =>
      policy?.maybeActed === "SupplierOutcomeUnknown"
        ? new SupplierOutcomeUnknown({ status })
        : new SupplierUnavailable({ retryAfterMs, status });

    const tooLarge = (status: number, limitBytes: number): ConnectorError =>
      policy && isSuccess(status)
        ? actedError(status)
        : new ResponseTooLarge({ limitBytes });

    const redirected = (status: number): ConnectorError =>
      policy
        ? actedError(status)
        : new SupplierRejected({ supplierCode: `redirect_${status}` });
    return {
      actedError,
      canRepeat,
      committing: policy !== undefined,
      operation,
      policy,
      redirected,
      tooLarge,
    };
  };

  const send = (
    req: ConnectorHttpRequest,
    readBody: boolean,
    linked?: AbortController
  ) =>
    Effect.gen(function* () {
      const running = yield* RunningOperationRef;

      const runs = [
        ...new Set([boundRun, running].filter((run) => run !== undefined)),
      ];
      const rules = rulesOf(req, running?.operation);
      const { actedError, canRepeat, committing, operation } = rules;

      const egress = yield* Effect.exit(checkEgress(req.url));
      const settledEarly = settledRunOf(runs);
      if (settledEarly && Exit.isFailure(egress)) {
        return yield* Effect.die(requestAfterSettled(settledEarly));
      }
      const url = yield* egress;

      const runTracksOutcome =
        committing && rules.policy?.maybeActed === "SupplierOutcomeUnknown";
      for (let attempt = 1; ; attempt += 1) {
        const finish = tracer(url, req, attempt, operation);
        const probe: AttemptProbe = { sent: false };
        const result = yield* attemptOnce(
          url,
          req,
          readBody,
          committing,
          runs,
          probe,
          linked
        ).pipe(
          Effect.onExit((exit) => {
            if (Exit.isSuccess(exit)) {
              return Effect.void;
            }
            if (!(
              runTracksOutcome &&
              probe.sent &&
              Cause.hasInterruptsOnly(exit.cause)
            )) {
              return Effect.sync(() => finish(exitOutcome(exit)));
            }
            const status = probe.status;
            return Effect.sync(() => {
              const endedAt = now();
              const traceAborted = (runFailureName: string | undefined) =>
                finish(
                  {
                    ...(runFailureName === undefined
                      ? {}
                      : { error: { name: runFailureName } }),
                    outcome: "aborted",
                    ...(status === undefined ? {} : { status }),
                  },
                  endedAt
                );
              if (!traceWhenInterrupted(runs, traceAborted)) {
                traceAborted(undefined);
              }
            });
          })
        );
        if (result.kind === "response") {
          return { finish, result, rules };
        }
        if (result.kind === "refused") {
          finish({
            error: { name: REQUEST_AFTER_SETTLED },
            outcome: "aborted",
          });
          return yield* Effect.die(requestAfterSettled(result.running));
        }
        if (result.kind === "late") {
          finish({
            error: { name: LATE_ANSWER },
            outcome: "aborted",
            status: result.status,
          });
          return yield* Effect.die(
            answerAfterSettled(result.running, runTracksOutcome)
          );
        }
        if (result.kind === "too_large" || result.kind === "redirection") {
          const error =
            result.kind === "too_large"
              ? rules.tooLarge(result.status, maxResponseBytes)
              : rules.redirected(result.status);
          finish({
            error: { name: error._tag },
            outcome: "error",
            status: result.status,
          });
          return yield* Effect.fail(error);
        }
        const { status } = result;
        const retryAfterMs =
          result.kind === "status" ? result.retryAfterMs : undefined;

        const mayHaveActed =
          committing &&
          (result.kind === "status"
            ? mayHaveActedStatus(result.status)
            : result.maybeSent);

        const waitMs = () =>
          retryAfterMs ??
          Math.floor(
            random() *
              Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (attempt - 1))
          );

        const repeats =
          canRepeat &&
          !(
            committing && rules.policy?.maybeActed === "SupplierOutcomeUnknown"
          );

        const toGate =
          !committing &&
          result.kind === "status" &&
          result.status === TOO_MANY_REQUESTS;
        const wait =
          repeats && !toGate && attempt < retry.maxAttempts
            ? waitMs()
            : undefined;

        const traceAttempt = (error?: ConnectorError) => {
          if (error?._tag === "SupplierOutcomeUnknown") {
            finish({ error: { name: error._tag }, outcome: "error", status });
          } else if (result.kind === "status") {
            finish({ outcome: callOutcome(result.status), status });
          } else {
            finish({ error: { name: result.name }, outcome: "error", status });
          }
        };
        if (wait === undefined || wait > retry.maxDelayMs) {
          const carriedMs =
            result.kind === "status" && result.status === TOO_MANY_REQUESTS
              ? supplierBackoffOf(retryAfterMs)
              : retryAfterMs;
          const error = mayHaveActed
            ? actedError(status, carriedMs)
            : new SupplierUnavailable({ retryAfterMs: carriedMs, status });
          traceAttempt(error);
          return yield* Effect.fail(error);
        }
        traceAttempt();
        yield* sleep(wait);
      }
    });

  return {
    request: (req) =>
      send(req, true).pipe(
        Effect.map(({ finish, result }) => {
          const { response } = result;
          finish({
            outcome: callOutcome(response.status),
            status: response.status,
          });
          return {
            headers: response.headers,
            status: response.status,
            text: result.text ?? "",
          };
        })
      ),
    stream: (req) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const controller = new AbortController();
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => controller.abort())
          );
          const { finish, result, rules } = yield* send(req, false, controller);
          const { response } = result;
          const { status } = response;
          if (!response.ok) {
            finish({ outcome: callOutcome(status), status });
            yield* cancelBody(response);
            return yield* Effect.fail(statusError(status));
          }
          if (!response.body) {
            finish({ outcome: "ok", status });
            return Stream.empty;
          }
          const declared = Number(
            response.headers.get("content-length") ?? Number.NaN
          );
          if (Number.isFinite(declared) && declared > maxStreamBytes) {
            const error = rules.tooLarge(status, maxStreamBytes);
            finish({ error: { name: error._tag }, outcome: "error", status });
            yield* cancelBody(response);
            return yield* Effect.fail(error);
          }
          const body = response.body;

          const lostMidway = (): ConnectorError =>
            rules.committing
              ? rules.actedError(status)
              : new SupplierUnavailable({ status });
          let total = 0;
          return Stream.fromReadableStream({
            evaluate: () => body,
            onError: lostMidway,
          }).pipe(
            Stream.mapEffect((chunk) => {
              total += chunk.byteLength;
              if (total > maxStreamBytes) {
                return Effect.fail(rules.tooLarge(status, maxStreamBytes));
              }
              return Effect.succeed(chunk);
            }),
            Stream.onExit((exit) =>
              Effect.sync(() =>
                finish({
                  ...exitOutcome(exit),
                  status: response.status,
                })
              )
            )
          );
        })
      ),
  };
}
