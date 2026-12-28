import {
  Cause,
  Clock,
  Data,
  Duration,
  Effect,
  Exit,
  Option,
  Stream,
} from "effect";
import { z } from "zod";

import { countryCodeSchema } from "../contract/codes.ts";
import { placeSchema } from "../contract/place.ts";
import { productSchema } from "../contract/product.ts";
import type { SearchRequest } from "../contract/search.ts";
import { stayDestinationNoticeSchema } from "../contract/stay.ts";
import { type Vertical, verticalSchema } from "../contract/vertical.ts";
import {
  type Capability,
  CONNECTOR_ERROR_TAGS,
  type Connector,
  type ConnectorError,
  type ContentPage,
  coveredCountriesOf,
  type IssueOfferInput,
  type IssueOfferResult,
  issueMethodOf,
  type OfferDraft,
  OPERATION_CAPABILITY,
  type OperationName,
  ownTimeoutOf,
  type ProductContent,
  type SearchNotice,
  SupplierTimeout,
} from "./connector.ts";
import {
  admissionOf,
  bindContext,
  callRecorderOf,
  logBestEffort,
  preparationOf,
  reportOutcome,
  type RunningOperation,
  RunningOperationRef,
  settleRun,
  startRun,
} from "./context-binding.ts";
import type {
  AdmissionTurn,
  ConnectorContext,
  RunAdmission,
  RunReleaseDetail,
  RunVerdict,
  SupplierCallObservation,
  SupplierCallRecorder,
  ThrottleCause,
} from "./context.ts";
import { ownErrorName } from "./http-client.ts";
import {
  causeClassOf,
  logExtraCommittingRequest,
  unknownWhenMaybeActed,
} from "./run-internal.ts";

export class UndeclaredCapability extends Data.TaggedError(
  "UndeclaredCapability"
)<{
  connectorId: string;
  connectorVersion: string;
  capability: Capability;
  detail?: string;
}> {}

const OTHER_ISSUE_FORM: Readonly<Record<"issue" | "issueOffer", string>> = {
  issue:
    'issue is declared as issue (with book); call runOperation with "issue"',
  issueOffer: "issue is declared as issueOffer (no book); call runIssueOffer",
};

export class CircuitOpen extends Data.TaggedError("CircuitOpen")<{
  connectorId: string;
  retryAfterMs?: number;
}> {}

export class Throttled extends Data.TaggedError("Throttled")<{
  connectorId: string;
  cause: ThrottleCause;
  retryAfterMs?: number;
}> {}

export type RunRefused = CircuitOpen | Throttled;

const TOO_MANY_REQUESTS = 429;

const ANSWERED_TAGS: ReadonlySet<string> = new Set([
  "SupplierRejected",
  "InvalidCredentials",
  "ResponseTooLarge",
]);

export const OWN_DEADLINE_SLACK_MS = 250;

export function hadOwnDeadline(remainingMs: number, ownMs: number): boolean {
  return remainingMs + OWN_DEADLINE_SLACK_MS >= ownMs;
}

export function verdictOf(
  exit: Exit.Exit<unknown, unknown>,
  ownDeadline: boolean
): RunVerdict {
  if (Exit.isSuccess(exit)) {
    return "answered";
  }
  if (Cause.hasInterruptsOnly(exit.cause)) {
    return "neutral";
  }
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isNone(failure)) {
    return "failed";
  }
  let tag: unknown;
  try {
    tag = (failure.value as { _tag?: unknown } | null)?._tag;
  } catch {
    return "failed";
  }
  if (tag === "SupplierTimeout") {
    return ownDeadline ? "failed" : "neutral";
  }
  if (tag === "CircuitOpen" || tag === "Throttled") {
    return "neutral";
  }
  if (typeof tag === "string" && ANSWERED_TAGS.has(tag)) {
    return "answered";
  }

  if (rateLimitOf(failure.value) !== undefined) {
    return "neutral";
  }

  return "failed";
}

function rateLimitOf(failure: unknown): { retryAfterMs?: number } | undefined {
  try {
    const { _tag, retryAfterMs, status } = (failure ?? {}) as {
      _tag?: unknown;
      retryAfterMs?: unknown;
      status?: unknown;
    };
    if (_tag !== "SupplierUnavailable" || status !== TOO_MANY_REQUESTS) {
      return undefined;
    }
    return typeof retryAfterMs === "number" ? { retryAfterMs } : {};
  } catch {
    return undefined;
  }
}

export function releaseDetailOf(
  exit: Exit.Exit<unknown, unknown>
): RunReleaseDetail | undefined {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isNone(failure)) {
    return undefined;
  }
  const supplierRateLimit = rateLimitOf(failure.value);
  return supplierRateLimit === undefined ? undefined : { supplierRateLimit };
}

function refusalTagOf(
  failure: unknown
): "CircuitOpen" | "Throttled" | undefined {
  if (failure instanceof CircuitOpen) {
    return "CircuitOpen";
  }
  if (failure instanceof Throttled) {
    return "Throttled";
  }
  return undefined;
}

export function supplierCallEndOf(
  exit: Exit.Exit<unknown, unknown>
): Pick<SupplierCallObservation, "errorTag" | "outcome"> {
  if (Exit.isSuccess(exit)) {
    return { outcome: "ok" };
  }
  if (Cause.hasInterruptsOnly(exit.cause)) {
    return { outcome: "aborted" };
  }
  let refusal: ReturnType<typeof refusalTagOf>;
  try {
    refusal = refusalTagOf(
      Option.getOrUndefined(Cause.findErrorOption(exit.cause))
    );
  } catch {
    refusal = undefined;
  }
  if (refusal === "CircuitOpen") {
    return { outcome: "circuit_open" };
  }
  if (refusal === "Throttled") {
    return { outcome: "throttled" };
  }
  const { tag } = causeClassOf(exit.cause);
  return tag === "SupplierTimeout"
    ? { errorTag: tag, outcome: "timeout" }
    : { errorTag: tag, outcome: "error" };
}

function reportCall(
  record: SupplierCallRecorder | undefined,
  build: () => SupplierCallObservation
): void {
  if (!record) {
    return;
  }
  try {
    record(build());
  } catch {
    return;
  }
}

export const DEADLINE_CUT_SLACK_MS = 50;

function admittedCall(
  operation: OperationName,
  admitted: Admitted,
  exit: Exit.Exit<unknown, unknown>,
  ending: { endedAt: number; deadlineAt: number; cutByCaller: boolean }
): SupplierCallObservation {
  const { cutByCaller, deadlineAt, endedAt } = ending;
  const end = supplierCallEndOf(exit);
  const cutAtDeadline =
    cutByCaller &&
    end.outcome === "aborted" &&
    endedAt + DEADLINE_CUT_SLACK_MS >= deadlineAt;
  return {
    ...(cutAtDeadline
      ? { errorTag: "SupplierTimeout", outcome: "timeout" as const }
      : end),
    endedAt: Math.max(endedAt, admitted.grantedAt),
    operation,
    ...(admitted.queueWaitMs === undefined
      ? {}
      : { queueWaitMs: admitted.queueWaitMs }),
    startedAt: admitted.grantedAt,
  };
}

interface Admitted {
  release: (verdict: RunVerdict, detail?: RunReleaseDetail) => void;

  grantedAt: number;

  queueWaitMs?: number;

  deadlineMs?: number;

  ownDeadline: boolean;
}

const UNGATED = (options: RunOptions, now: number): Admitted => ({
  deadlineMs: options.deadlineMs,
  grantedAt: now,
  ownDeadline: true,
  release: () => undefined,
});

type Release = (verdict: RunVerdict, detail?: RunReleaseDetail) => void;

function releaseOnceOf(release: Release): Release {
  let released = false;
  return (verdict, detail) => {
    if (!released) {
      released = true;

      if (detail === undefined) {
        release(verdict);
      } else {
        release(verdict, detail);
      }
    }
  };
}

function admit(
  connector: Connector,
  operation: OperationName,
  ctx: ConnectorContext,
  options: RunOptions
): Effect.Effect<Admitted, RunRefused> {
  const admission = admissionOf(ctx);
  if (!admission) {
    return Effect.map(Clock.currentTimeMillis, (now) => UNGATED(options, now));
  }
  const own = ownTimeoutOf(connector.manifest, operation);
  const total = Math.max(0, options.deadlineMs ?? own);
  const budget = Math.min(own, total);
  const connectorId = connector.manifest.id;

  const record = callRecorderOf(ctx);
  return Effect.suspend(() =>
    takeTurn(admission, connectorId, options, {
      budget,
      operation,
      own,
      record,
      total,
    })
  );
}

function callsOf(
  operation: OperationName,
  options: RunOptions
): { calls?: number } {
  if (operation !== "syncContent") {
    return {};
  }
  const { maxPages } = options as SyncContentOptions;
  return maxPages === undefined ? {} : { calls: maxPages };
}

function takeTurn(
  admission: RunAdmission,
  connectorId: string,
  options: RunOptions,
  turnOf: {
    budget: number;
    operation: OperationName;
    own: number;
    record: SupplierCallRecorder | undefined;
    total: number;
  }
): Effect.Effect<Admitted, RunRefused> {
  const { budget, operation, own, record, total } = turnOf;

  let held: Release | undefined;

  let abandoned = false;

  let askedAt: number | undefined;
  return Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    askedAt = startedAt;
    options.onTurn?.("waiting");
    const turn: AdmissionTurn = yield* Effect.tryPromise({
      catch: () => new Throttled({ cause: "gate_unavailable", connectorId }),
      try: (signal) =>
        admission
          .acquire({
            ...callsOf(operation, options),
            holdMs: budget,
            maxWaitMs: budget,
            operation,
            signal,
          })
          .then((answer) => {
            if (answer.granted) {
              const release = releaseOnceOf(answer.release);
              if (abandoned) {
                release("neutral");
              } else {
                held = release;
              }
            }
            return answer;
          }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(budget),
        orElse: () =>
          Effect.fail(new Throttled({ cause: "no_turn", connectorId })),
      })
    );
    if (!turn.granted) {
      return yield* Effect.fail(
        turn.refusal === "circuit_open"
          ? new CircuitOpen({
              connectorId,
              ...(turn.retryAfterMs === undefined
                ? {}
                : { retryAfterMs: turn.retryAfterMs }),
            })
          : new Throttled({
              cause: turn.cause,
              connectorId,
              ...(turn.retryAfterMs === undefined
                ? {}
                : { retryAfterMs: turn.retryAfterMs }),
            })
      );
    }
    const release = held ?? releaseOnceOf(turn.release);
    held = release;
    options.onTurn?.("granted");
    const grantedAt = yield* Clock.currentTimeMillis;
    const waited = grantedAt - startedAt;
    const deadlineMs = Math.max(0, total - waited);
    return {
      deadlineMs,
      grantedAt,
      ownDeadline: hadOwnDeadline(deadlineMs, own),
      queueWaitMs: Math.max(0, waited),
      release,
    };
  }).pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit)
        ? Effect.void
        : Effect.flatMap(Clock.currentTimeMillis, (refusedAt) =>
            Effect.sync(() => {
              abandoned = true;
              held?.("neutral");

              reportCall(record, () => ({
                ...supplierCallEndOf(exit),
                endedAt: refusedAt,
                operation,
                queueWaitMs: Math.max(0, refusedAt - (askedAt ?? refusedAt)),
                startedAt: refusedAt,
              }));
            })
          )
    )
  );
}

export interface RunOptions {
  deadlineMs?: number;

  onTurn?: (state: "waiting" | "granted") => void;

  onNotice?: (notice: SearchNotice) => void;
}

function checkedNotice(
  req: SearchRequest,
  notice: SearchNotice
): { notice: SearchNotice } | { dropped: string } {
  if (req.vertical !== "stay") {
    return { dropped: "vertical" };
  }
  const parsed = stayDestinationNoticeSchema.safeParse(notice.stay);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return { dropped: ["stay", ...(issue?.path ?? [])].join(".") };
  }
  return { notice: { stay: parsed.data } };
}

function routeNotices(
  running: RunningOperation,
  req: SearchRequest,
  ctx: ConnectorContext,
  onNotice: RunOptions["onNotice"]
): void {
  running.onNotice = (notice) => {
    if (running.settled) {
      return;
    }
    const checked = checkedNotice(req, notice);
    if ("dropped" in checked) {
      ctx.log("supply.search_notice_dropped", { reason: checked.dropped });
      return;
    }
    onNotice?.(checked.notice);
  };
}

type EffectOperation = Exclude<OperationName, "search" | "syncContent">;

type OperationFn<K extends EffectOperation> = NonNullable<Connector[K]>;

export type OperationInput<K extends EffectOperation> = Parameters<
  OperationFn<K>
>[0];

export type OperationOutput<K extends EffectOperation> = Effect.Success<
  ReturnType<OperationFn<K>>
>;

function deadlineFor(
  connector: Connector,
  operation: OperationName,
  options: RunOptions
): number {
  const own = ownTimeoutOf(connector.manifest, operation);
  return Math.min(own, options.deadlineMs ?? Number.POSITIVE_INFINITY);
}

const refuseNesting = (operation: OperationName) =>
  Effect.gen(function* () {
    const running = yield* RunningOperationRef;
    if (running) {
      return yield* Effect.die(
        new TypeError(
          `runOperation: ${operation} cannot start inside ${running.operation}`
        )
      );
    }
  });

function outcomeNameOf(exit: Exit.Exit<unknown, unknown>): string | undefined {
  if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
    return undefined;
  }
  return causeClassOf(exit.cause).tag;
}

function undeclared(
  connector: Connector,
  operation: OperationName,
  method: OperationName | "issueOffer" = operation
): UndeclaredCapability | undefined {
  const capability = OPERATION_CAPABILITY[operation];
  const declared = connector.manifest.capabilities.includes(capability);
  const served =
    operation !== "issue" || issueMethodOf(connector.manifest) === method;
  if (declared && served && typeof connector[method] === "function") {
    return undefined;
  }
  return new UndeclaredCapability({
    capability,
    connectorId: connector.manifest.id,
    connectorVersion: connector.manifest.version,
    ...(declared && !served
      ? { detail: OTHER_ISSUE_FORM[issueMethodOf(connector.manifest)] }
      : {}),
  });
}

function supplierCausedOf(failure: unknown): boolean {
  try {
    const name = ownErrorName(failure);
    return (
      typeof name === "string" &&
      (CONNECTOR_ERROR_TAGS as readonly string[]).includes(name)
    );
  } catch {
    return false;
  }
}

function prepare(
  ctx: ConnectorContext,
  operation: OperationName,
  options: RunOptions
): Effect.Effect<RunOptions> {
  const preparation = preparationOf(ctx);
  if (!preparation) {
    return Effect.succeed(options);
  }
  return Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const failure = yield* Effect.promise(
      async (): Promise<{ error: unknown } | undefined> => {
        try {
          await preparation();
        } catch (error) {
          return { error };
        }
        return undefined;
      }
    );
    const endedAt = yield* Clock.currentTimeMillis;
    if (failure && supplierCausedOf(failure.error)) {
      reportCall(callRecorderOf(ctx), () => ({
        ...supplierCallEndOf(Exit.fail(failure.error)),
        endedAt,
        operation,
        startedAt: endedAt,
      }));
    }
    if (options.deadlineMs === undefined) {
      return options;
    }
    const spent = endedAt - startedAt;
    return {
      ...options,
      deadlineMs: Math.max(0, options.deadlineMs - Math.max(0, spent)),
    };
  });
}

export function runOperation<K extends EffectOperation>(
  connector: Connector,
  operation: K,
  input: OperationInput<K>,
  ctx: ConnectorContext,
  options: RunOptions = {}
): Effect.Effect<
  OperationOutput<K>,
  ConnectorError | UndeclaredCapability | RunRefused
> {
  const refusal = undeclared(connector, operation);
  if (refusal) {
    return Effect.fail(refusal);
  }

  const fn = connector[operation] as unknown as (
    input: OperationInput<K>,
    ctx: ConnectorContext
  ) => Effect.Effect<OperationOutput<K>, ConnectorError>;
  return runDeclared(connector, operation, fn, input, ctx, options);
}

export function runIssueOffer(
  connector: Connector,
  input: IssueOfferInput,
  ctx: ConnectorContext,
  options: RunOptions = {}
): Effect.Effect<
  IssueOfferResult,
  ConnectorError | UndeclaredCapability | RunRefused
> {
  const refusal = undeclared(connector, "issue", "issueOffer");
  if (refusal) {
    return Effect.fail(refusal);
  }
  const fn = connector.issueOffer as NonNullable<Connector["issueOffer"]>;
  return runDeclared(connector, "issue", fn, input, ctx, options);
}

function runDeclared<A, I>(
  connector: Connector,
  operation: EffectOperation,
  fn: (input: I, ctx: ConnectorContext) => Effect.Effect<A, ConnectorError>,
  input: I,
  ctx: ConnectorContext,
  options: RunOptions
): Effect.Effect<A, ConnectorError | RunRefused> {
  return refuseNesting(operation).pipe(
    Effect.andThen(prepare(ctx, operation, options)),
    Effect.flatMap((prepared) =>
      Effect.uninterruptibleMask((restore) =>
        restore(admit(connector, operation, ctx, prepared)).pipe(
          Effect.flatMap((admitted) =>
            restore(
              runAdmitted(connector, operation, fn, input, ctx, {
                deadlineMs: admitted.deadlineMs,
              })
            ).pipe(
              Effect.onExit((exit) =>
                Effect.flatMap(Clock.currentTimeMillis, (endedAt) =>
                  Effect.sync(() => {
                    admitted.release(
                      verdictOf(exit, admitted.ownDeadline),
                      releaseDetailOf(exit)
                    );
                    reportCall(callRecorderOf(ctx), () =>
                      admittedCall(operation, admitted, exit, {
                        cutByCaller: true,
                        deadlineAt:
                          admitted.grantedAt +
                          deadlineFor(connector, operation, {
                            deadlineMs: admitted.deadlineMs,
                          }),
                        endedAt,
                      })
                    );
                  })
                )
              )
            )
          )
        )
      )
    )
  );
}

function runAdmitted<A, I>(
  connector: Connector,
  operation: EffectOperation,
  fn: (input: I, ctx: ConnectorContext) => Effect.Effect<A, ConnectorError>,
  input: I,
  ctx: ConnectorContext,
  options: RunOptions
): Effect.Effect<A, ConnectorError> {
  return Effect.suspend(() => {
    const running = startRun(operation, { reportsOutcome: true });
    return Effect.suspend(() => fn(input, bindContext(ctx, running))).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(deadlineFor(connector, operation, options)),
        orElse: () => Effect.fail(new SupplierTimeout()),
      }),

      Effect.ensuring(Effect.sync(() => settleRun(running))),
      Effect.tap(() => logExtraCommittingRequest(operation, running, ctx)),
      Effect.catchCause((cause) =>
        unknownWhenMaybeActed(operation, running, ctx, cause)
      ),

      Effect.onExit((exit) =>
        Effect.sync(() => reportOutcome(running, outcomeNameOf(exit)))
      ),
      Effect.provideService(RunningOperationRef, running)
    );
  });
}

interface AdmittedStream extends Admitted {
  finish: (
    verdict: RunVerdict,
    detail: RunReleaseDetail | undefined,
    exit: Exit.Exit<unknown, unknown>,
    cutByCaller: boolean
  ) => Effect.Effect<void>;
}

function finishOnceOf(
  ctx: ConnectorContext,
  operation: StreamOperation,
  admitted: Admitted,
  deadlineAt: () => number
): AdmittedStream["finish"] {
  let finished = false;
  return (verdict, detail, exit, cutByCaller) =>
    Effect.flatMap(Clock.currentTimeMillis, (endedAt) =>
      Effect.sync(() => {
        if (finished) {
          return;
        }
        finished = true;
        admitted.release(verdict, detail);
        reportCall(callRecorderOf(ctx), () =>
          admittedCall(operation, admitted, exit, {
            cutByCaller,
            deadlineAt: deadlineAt(),
            endedAt,
          })
        );
      })
    );
}

function interruptedOnly(exit: Exit.Exit<unknown, unknown>): boolean {
  try {
    return Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
  } catch {
    return false;
  }
}

type StreamOperation = Extract<OperationName, "search" | "syncContent">;

interface StreamedHooks<A, B> {
  shape: (
    stream: Stream.Stream<A, ConnectorError>,
    bound: ConnectorContext
  ) => Stream.Stream<B, ConnectorError>;

  atDeadline?: () => "timeout" | "partial";
}

function runStreamed<A, B = A>(
  connector: Connector,
  operation: StreamOperation,
  ctx: ConnectorContext,
  options: RunOptions,
  open: (
    running: RunningOperation,
    bound: ConnectorContext
  ) => Stream.Stream<A, ConnectorError>,
  hooks: StreamedHooks<A, B> = {
    shape: (stream) => stream as unknown as Stream.Stream<B, ConnectorError>,
  }
): Stream.Stream<B, ConnectorError | RunRefused> {
  return Stream.unwrap(
    refuseNesting(operation).pipe(
      Effect.andThen(prepare(ctx, operation, options)),

      Effect.flatMap((prepared) =>
        Effect.uninterruptibleMask((restore) =>
          restore(admit(connector, operation, ctx, prepared)).pipe(
            Effect.map((admitted): AdmittedStream => ({
              ...admitted,
              finish: finishOnceOf(
                ctx,
                operation,
                admitted,
                () =>
                  admitted.grantedAt +
                  deadlineFor(connector, operation, {
                    deadlineMs: admitted.deadlineMs,
                  })
              ),
            })),
            Effect.tap((admitted) =>
              Effect.addFinalizer((scopeExit) =>
                admitted.finish(
                  "neutral",
                  undefined,
                  Exit.interrupt(),
                  interruptedOnly(scopeExit)
                )
              )
            )
          )
        )
      ),

      Effect.map((admitted) => {
        const deadline = Duration.millis(
          deadlineFor(connector, operation, {
            deadlineMs: admitted.deadlineMs,
          })
        );
        const running = startRun(operation);
        const bound = bindContext(ctx, running);
        return hooks
          .shape(
            Stream.suspend(() => open(running, bound)).pipe(
              Stream.provideService(RunningOperationRef, running)
            ),
            bound
          )
          .pipe(
            Stream.interruptWhen(
              Effect.sleep(deadline).pipe(
                Effect.andThen(
                  Effect.suspend(() =>
                    hooks.atDeadline?.() === "partial"
                      ? Effect.void
                      : Effect.fail(new SupplierTimeout())
                  )
                )
              )
            ),

            Stream.ensuring(Effect.sync(() => settleRun(running))),

            Stream.tapCause((cause) => {
              const exit = Exit.failCause(cause);
              return admitted.finish(
                verdictOf(exit, admitted.ownDeadline),
                releaseDetailOf(exit),
                exit,
                true
              );
            }),
            Stream.onEnd(
              admitted.finish("answered", undefined, Exit.void, true)
            )
          );
      })
    )
  );
}

export function runSearch(
  connector: Connector,
  req: SearchRequest,
  ctx: ConnectorContext,
  options: RunOptions = {}
): Stream.Stream<
  readonly OfferDraft[],
  ConnectorError | UndeclaredCapability | RunRefused
> {
  const refusal = undeclared(connector, "search");
  if (refusal) {
    return Stream.fail(refusal);
  }
  const search = connector.search as NonNullable<Connector["search"]>;
  return runStreamed(connector, "search", ctx, options, (running, bound) => {
    routeNotices(running, req, ctx, options.onNotice);
    return search(req, bound);
  });
}

export type SyncRunEnd =
  | "complete"
  | "max_pages"
  | "deadline"
  | "failed"
  | "interrupted";

export interface SyncRunSummary {
  startCursor: string | null;
  lastCursor: string | null;
  pages: number;
  items: number;
  dropped: number;
  complete: boolean;
  end: SyncRunEnd;
}

export interface SyncContentOptions extends RunOptions {
  maxPages?: number;

  onRunEnd?: (summary: SyncRunSummary) => void;
}

const productContentSchema = z.object({
  content: z.unknown(),
  countries: z.array(countryCodeSchema).optional(),
  giataId: productSchema.shape.giataId,
  name: z.string().min(1),
  place: placeSchema.nullable(),
  supplierProductRef: z.string().min(1),
  vertical: verticalSchema,
});

const LOCATIONLESS_VERTICALS: ReadonlySet<Vertical> = new Set(["insurance"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

function jsonOf(
  value: unknown,
  path: string
): { json: unknown } | { invalidAt: string } {
  if (value === null || typeof value === "string") {
    return { json: value };
  }
  if (typeof value === "boolean") {
    return { json: value };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { invalidAt: path };
    }
    return { json: Object.is(value, -0) ? 0 : value };
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      return { invalidAt: path };
    }
    const json: unknown[] = [];
    for (const [index, entry] of value.entries()) {
      if (entry === undefined) {
        return { invalidAt: `${path}.${index}` };
      }
      const inner = jsonOf(entry, `${path}.${index}`);
      if ("invalidAt" in inner) {
        return inner;
      }
      json.push(inner.json);
    }
    return { json };
  }
  if (!isPlainObject(value) || Object.getOwnPropertySymbols(value).length > 0) {
    return { invalidAt: path };
  }
  const json: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      continue;
    }
    const inner = jsonOf(entry, `${path}.${key}`);
    if ("invalidAt" in inner) {
      return inner;
    }
    json[key] = inner.json;
  }
  return { json };
}

function checkedContent(
  connector: Connector,
  item: unknown
): { item: ProductContent } | { dropped: string } {
  const parsed = productContentSchema.safeParse(item);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return { dropped: issue?.path.join(".") || "(root)" };
  }
  const { data } = parsed;
  if (!connector.manifest.verticals.includes(data.vertical)) {
    return { dropped: "vertical" };
  }
  if (!isPlainObject(data.content)) {
    return { dropped: "content" };
  }
  const content = jsonOf(data.content, "content");
  if ("invalidAt" in content) {
    return { dropped: content.invalidAt };
  }
  const place = jsonOf(data.place, "place");
  if ("invalidAt" in place) {
    return { dropped: place.invalidAt };
  }
  const countries = coveredCountriesOf(data);
  if (countries.length === 0 && !LOCATIONLESS_VERTICALS.has(data.vertical)) {
    return { dropped: "no_location" };
  }
  return {
    item: {
      content: content.json as Record<string, unknown>,
      countries,
      ...(data.giataId === undefined ? {} : { giataId: data.giataId }),
      name: data.name,
      place: place.json as ProductContent["place"],
      supplierProductRef: data.supplierProductRef,
      vertical: data.vertical,
    },
  };
}

const MAX_LOGGED_REF_LENGTH = 128;

function loggedRefOf(item: unknown): { supplierProductRef?: string } {
  try {
    const ref = (item as { supplierProductRef?: unknown } | null)
      ?.supplierProductRef;
    return typeof ref === "string" && ref !== ""
      ? { supplierProductRef: ref.slice(0, MAX_LOGGED_REF_LENGTH) }
      : {};
  } catch {
    return {};
  }
}

interface SyncRunState {
  readonly startCursor: string | null;

  previousCursor: string | null;
  lastCursor: string | null;
  pages: number;
  items: number;
  dropped: number;
  complete: boolean;
  cutAtDeadline: boolean;
}

const nonAdvancing = (detail: string) =>
  Effect.die(
    new TypeError(
      `syncContent: nextCursor must advance; it repeated ${detail}, which would loop the pass`
    )
  );

function checkedPage(
  connector: Connector,
  bound: ConnectorContext,
  state: SyncRunState,
  page: unknown
): Effect.Effect<ContentPage> {
  if (
    !isPlainRecord(page) ||
    !Array.isArray(page.items) ||
    !(
      page.nextCursor === null ||
      (typeof page.nextCursor === "string" && page.nextCursor !== "")
    )
  ) {
    return Effect.die(
      new TypeError(
        "syncContent: each page must be { items: ProductContent[], nextCursor: non-empty string | null }"
      )
    );
  }
  const nextCursor = page.nextCursor;
  if (nextCursor !== null && nextCursor === state.startCursor) {
    return nonAdvancing("the cursor the run started from");
  }
  if (nextCursor !== null && nextCursor === state.previousCursor) {
    return nonAdvancing("the previous page's cursor");
  }
  const ordinal = state.pages + 1;
  const items: ProductContent[] = [];
  let dropped = 0;
  for (const [index, entry] of (page.items as unknown[]).entries()) {
    const checked = checkedContent(connector, entry);
    if ("dropped" in checked) {
      dropped += 1;
      logBestEffort(bound.log, "supply.content_item_dropped", {
        index,
        operation: "syncContent",
        page: ordinal,
        reason: checked.dropped,
        ...(state.startCursor === null
          ? {}
          : { startCursor: state.startCursor }),
        ...loggedRefOf(entry),
      });
      continue;
    }
    items.push(checked.item);
  }
  state.previousCursor = nextCursor;
  state.lastCursor = nextCursor;
  state.pages = ordinal;
  state.items += items.length;
  state.dropped += dropped;
  state.complete = nextCursor === null;
  return Effect.succeed({ dropped, items, nextCursor });
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function syncRunEndOf(
  state: SyncRunState,
  exit: Exit.Exit<unknown, unknown> | undefined,
  maxPages: number | undefined
): SyncRunEnd {
  if (exit === undefined || Exit.isFailure(exit)) {
    return exit !== undefined && !Cause.hasInterruptsOnly(exit.cause)
      ? "failed"
      : "interrupted";
  }
  if (state.complete) {
    return "complete";
  }
  if (state.cutAtDeadline) {
    return "deadline";
  }
  return maxPages !== undefined && state.pages >= maxPages
    ? "max_pages"
    : "interrupted";
}

export function runSyncContent(
  connector: Connector,
  cursor: string | null,
  ctx: ConnectorContext,
  options: SyncContentOptions = {}
): Stream.Stream<
  ContentPage,
  ConnectorError | UndeclaredCapability | RunRefused
> {
  const refusal = undeclared(connector, "syncContent");
  if (refusal) {
    return Stream.fail(refusal);
  }
  const { maxPages, onRunEnd } = options;
  if (maxPages !== undefined && !(Number.isInteger(maxPages) && maxPages > 0)) {
    return Stream.die(
      new TypeError("runSyncContent: maxPages must be a positive integer")
    );
  }
  const syncContent = connector.syncContent as NonNullable<
    Connector["syncContent"]
  >;
  return Stream.suspend(() => {
    const state: SyncRunState = {
      complete: false,
      cutAtDeadline: false,
      dropped: 0,
      items: 0,
      lastCursor: cursor,
      pages: 0,
      previousCursor: cursor,
      startCursor: cursor,
    };
    let reported = false;
    const report = (exit: Exit.Exit<unknown, unknown> | undefined) =>
      Effect.sync(() => {
        if (reported || onRunEnd === undefined) {
          return;
        }
        reported = true;
        try {
          onRunEnd({
            complete: state.complete,
            dropped: state.dropped,
            end: syncRunEndOf(state, exit, maxPages),
            items: state.items,
            lastCursor: state.lastCursor,
            pages: state.pages,
            startCursor: state.startCursor,
          });
        } catch {
          return;
        }
      });
    let ended: Exit.Exit<unknown, unknown> | undefined;
    return runStreamed(
      connector,
      "syncContent",
      ctx,
      options,
      (_running, bound) => syncContent(cursor, bound),
      {
        atDeadline: () => {
          if (state.pages === 0) {
            return "timeout";
          }
          state.cutAtDeadline = true;
          return "partial";
        },
        shape: (stream, bound) => {
          const pages = stream.pipe(
            Stream.mapEffect((page) =>
              checkedPage(connector, bound, state, page)
            ),
            Stream.takeUntil((page) => page.nextCursor === null)
          );
          return maxPages === undefined ? pages : Stream.take(pages, maxPages);
        },
      }
    ).pipe(
      Stream.onEnd(
        Effect.sync(() => {
          ended = Exit.void;
        })
      ),
      Stream.tapCause((cause) =>
        Effect.sync(() => {
          ended = Exit.failCause(cause);
        })
      ),
      Stream.ensuring(Effect.suspend(() => report(ended)))
    );
  });
}
