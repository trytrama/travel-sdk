import { Context, Fiber } from "effect";

import type { OperationName, SearchNotice } from "./connector.ts";
import type {
  ConnectorContext,
  ConnectorLogFields,
  RunAdmission,
  SupplierCallRecorder,
} from "./context.ts";

const binders = new WeakMap<
  ConnectorContext,
  (running: RunningOperation) => ConnectorContext
>();

const bound = new WeakSet<ConnectorContext>();

export function registerUnboundContext(
  ctx: ConnectorContext,
  bind: (running: RunningOperation) => ConnectorContext
): void {
  binders.set(ctx, bind);
}

export function markBound(ctx: ConnectorContext): void {
  bound.add(ctx);
}

const admissions = new WeakMap<ConnectorContext, RunAdmission>();

export function registerAdmission(
  ctx: ConnectorContext,
  admission: RunAdmission | undefined
): void {
  if (admission) {
    admissions.set(ctx, admission);
  }
}

const preparations = new WeakMap<ConnectorContext, () => Promise<void>>();

export function registerPreparation(
  ctx: ConnectorContext,
  prepare: (() => Promise<void>) | undefined
): void {
  if (prepare) {
    preparations.set(ctx, prepare);
  }
}

export function preparationOf(
  ctx: ConnectorContext
): (() => Promise<void>) | undefined {
  return preparations.get(ctx);
}

export function admissionOf(ctx: ConnectorContext): RunAdmission | undefined {
  return admissions.get(ctx);
}

const callRecorders = new WeakMap<ConnectorContext, SupplierCallRecorder>();

export function registerCallRecorder(
  ctx: ConnectorContext,
  record: SupplierCallRecorder | undefined
): void {
  if (record) {
    callRecorders.set(ctx, record);
  }
}

export function callRecorderOf(
  ctx: ConnectorContext
): SupplierCallRecorder | undefined {
  return callRecorders.get(ctx);
}

export function bindContext(
  ctx: ConnectorContext,
  running: RunningOperation
): ConnectorContext {
  const bind = binders.get(ctx);
  if (bind) {
    return bind(running);
  }
  if (bound.has(ctx)) {
    throw new TypeError(
      `bindContext: the context is already bound to ${ctx.operation}; it cannot run ${running.operation}`
    );
  }
  throw new TypeError(
    "bindContext: the context was not built by createConnectorContext"
  );
}

const boundRuns = new WeakMap<object, RunningOperation>();

export function withRun<O extends object>(
  options: O,
  running: RunningOperation | undefined
): O {
  if (running !== undefined) {
    boundRuns.set(options, running);
  }
  return options;
}

export function boundRunOf(options: object): RunningOperation | undefined {
  return boundRuns.get(options);
}

export interface RunningOperation {
  readonly operation: OperationName;
  committedStatus?: number;

  inFlightCommitting: number;

  maybeActed: boolean;

  readonly controller: AbortController;

  settled: boolean;

  snapshot?: RunSnapshot;

  pendingTraces: ((runFailureName: string | undefined) => void)[] | undefined;

  onNotice?: (notice: SearchNotice) => void;
}

export interface StartRunOptions {
  readonly reportsOutcome?: boolean;
}

export interface RunSnapshot {
  readonly committedStatus?: number;

  readonly inFlight: boolean;
  readonly maybeActed: boolean;
}

export function snapshotReason(
  snapshot: RunSnapshot
): "committed" | "in_flight" | "maybe_acted" | undefined {
  if (snapshot.committedStatus !== undefined) {
    return "committed";
  }
  if (snapshot.inFlight) {
    return "in_flight";
  }
  return snapshot.maybeActed ? "maybe_acted" : undefined;
}

export function startRun(
  operation: OperationName,
  options: StartRunOptions = {}
): RunningOperation {
  return {
    controller: new AbortController(),
    inFlightCommitting: 0,
    maybeActed: false,
    operation,
    pendingTraces: options.reportsOutcome === true ? [] : undefined,
    settled: false,
  };
}

export function settleRun(running: RunningOperation): void {
  running.settled = true;
  running.snapshot ??= {
    ...(running.committedStatus === undefined
      ? {}
      : { committedStatus: running.committedStatus }),
    inFlight: running.inFlightCommitting > 0,
    maybeActed: running.maybeActed,
  };
  running.controller.abort();
}

export function traceWhenInterrupted(
  runs: readonly RunningOperation[],
  trace: (runFailureName: string | undefined) => void
): boolean {
  const run = runs.find((candidate) => candidate.pendingTraces !== undefined);
  run?.pendingTraces?.push(trace);
  return run !== undefined;
}

export function reportOutcome(
  running: RunningOperation,
  runFailureName: string | undefined
): void {
  const pending = running.pendingTraces ?? [];
  running.pendingTraces = undefined;
  for (const trace of pending) {
    try {
      trace(runFailureName);
    } catch {}
  }
}

export const REQUEST_AFTER_SETTLED = "RequestAfterSettled";

export const LATE_ANSWER = "LateAnswer";

export function requestAfterSettled(running: RunningOperation): Error {
  return Object.assign(
    new Error(
      `ctx.http: request after its operation settled (${running.operation}); a request belongs to the run that handed the context over`
    ),
    { name: REQUEST_AFTER_SETTLED }
  );
}

export function answerAfterSettled(
  running: RunningOperation,
  runTracksOutcome: boolean
): Error {
  const counted = runTracksOutcome
    ? "; it marks nothing, and the run counted its request as in flight"
    : "; it is discarded";
  return Object.assign(
    new Error(
      `ctx.http: answer after its operation settled (${running.operation})${counted}`
    ),
    { name: LATE_ANSWER }
  );
}

export type ConnectorLog = ConnectorContext["log"];

export function logBestEffort(
  log: ConnectorLog | undefined,
  message: string,
  fields: ConnectorLogFields
): void {
  try {
    log?.(message, fields);
  } catch {}
}

export const TRACE_DROPPED = "trace dropped: the trace sink threw";

export function logTraceDropped(
  log: ConnectorLog | undefined,
  causeTag: string,
  operation: OperationName | undefined
): void {
  logBestEffort(log, TRACE_DROPPED, {
    causeTag,
    ...(operation === undefined ? {} : { operation }),
  });
}

const boundLogs = new WeakMap<object, ConnectorLog>();

export function withLog<O extends object>(options: O, log: ConnectorLog): O {
  boundLogs.set(options, log);
  return options;
}

export function boundLogOf(options: object): ConnectorLog | undefined {
  return boundLogs.get(options);
}

export const RunningOperationRef = Context.Reference<
  RunningOperation | undefined
>("@travel-sdk/connector-kit/RunningOperation", {
  defaultValue: () => undefined,
});

export function runningOperationNow(): RunningOperation | undefined {
  return Fiber.getCurrent()?.getRef(RunningOperationRef);
}
