import { Cause, Effect, Option } from "effect";

import {
  type ConnectorError,
  failsDefinitelyAfterCommit,
  type OperationName,
  type ReplacedCause,
  SupplierBookingFailed,
  SupplierOutcomeUnknown,
  writePolicyOf,
} from "./connector.ts";
import {
  logBestEffort,
  type RunningOperation,
  type RunSnapshot,
  snapshotReason,
} from "./context-binding.ts";
import type { ConnectorContext, ConnectorLogFields } from "./context.ts";
import { boundedErrorName, ownErrorName } from "./http-client.ts";

const httpStatusOf = (value: unknown): number | undefined =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 100 &&
  value <= 599
    ? value
    : undefined;

export function causeClassOf(cause: Cause.Cause<unknown>): ReplacedCause {
  const kind = Cause.hasFails(cause) ? "failure" : "defect";
  try {
    const original: unknown =
      kind === "failure"
        ? Option.getOrUndefined(Cause.findErrorOption(cause))
        : Cause.squash(cause);
    const tag = boundedErrorName(
      ownErrorName(original) ?? (kind === "failure" ? "unknown" : "defect")
    );
    const status =
      original && typeof original === "object"
        ? httpStatusOf((original as { status?: unknown }).status)
        : undefined;
    return status === undefined ? { kind, tag } : { kind, status, tag };
  } catch {
    return { kind, tag: "unknown" };
  }
}

function alreadyUnknown(cause: Cause.Cause<unknown>): boolean {
  try {
    const failure = Option.getOrUndefined(Cause.findErrorOption(cause));
    const tag = ownErrorName(failure);
    return tag === "SupplierOutcomeUnknown" || tag === "SupplierTimeout";
  } catch {
    return false;
  }
}

function definitelyNotBooked(cause: Cause.Cause<unknown>): boolean {
  try {
    return (
      cause.reasons.length > 0 &&
      cause.reasons.every(
        (reason) =>
          Cause.isFailReason(reason) &&
          reason.error instanceof SupplierBookingFailed
      )
    );
  } catch {
    return false;
  }
}

const failSafeSnapshot = (running: RunningOperation): RunSnapshot => ({
  ...(running.committedStatus === undefined
    ? {}
    : { committedStatus: running.committedStatus }),
  inFlight: running.inFlightCommitting > 0,
  maybeActed: true,
});

const snapshotOf = (running: RunningOperation): RunSnapshot =>
  running.snapshot ?? failSafeSnapshot(running);

const logRecord = (
  ctx: ConnectorContext,
  message: string,
  fields: ConnectorLogFields
): Effect.Effect<void> =>
  Effect.sync(() => logBestEffort(ctx.log, message, fields));

export function logExtraCommittingRequest(
  operation: OperationName,
  running: RunningOperation,
  ctx: ConnectorContext
): Effect.Effect<void> {
  if (writePolicyOf(operation)?.maybeActed !== "SupplierOutcomeUnknown") {
    return Effect.void;
  }
  const snapshot = snapshotOf(running);

  const extra = snapshotReason({
    inFlight: snapshot.inFlight,
    maybeActed: snapshot.maybeActed,
  });
  if (extra === undefined) {
    return Effect.void;
  }
  return logRecord(
    ctx,
    "succeeded while another committing request may have acted: look for a duplicate at the supplier",
    {
      ...(snapshot.committedStatus === undefined
        ? {}
        : { committedStatus: snapshot.committedStatus }),
      extraCommittingRequest: extra,
      operation,
    }
  );
}

export function unknownWhenMaybeActed(
  operation: OperationName,
  running: RunningOperation,
  ctx: ConnectorContext,
  cause: Cause.Cause<ConnectorError>
): Effect.Effect<never, ConnectorError> {
  const policy = writePolicyOf(operation);
  if (
    policy?.maybeActed !== "SupplierOutcomeUnknown" ||
    Cause.hasInterruptsOnly(cause)
  ) {
    return Effect.failCause(cause);
  }
  const snapshot = snapshotOf(running);
  const { committedStatus } = snapshot;
  const snapshotWhy = snapshotReason(snapshot);
  if (snapshotWhy === undefined) {
    return Effect.failCause(cause);
  }

  if (
    snapshotWhy === "committed" &&
    !snapshot.inFlight &&
    !snapshot.maybeActed &&
    failsDefinitelyAfterCommit(operation) &&
    definitelyNotBooked(cause)
  ) {
    return logRecord(
      ctx,
      "failed after a committing 2xx with the supplier's definite answer: SupplierBookingFailed",
      {
        ...(committedStatus === undefined ? {} : { committedStatus }),
        operation,
      }
    ).pipe(Effect.andThen(Effect.failCause(cause)));
  }

  const reason = snapshotWhy === "committed" ? undefined : snapshotWhy;
  const passThrough = reason !== undefined && alreadyUnknown(cause);
  const causeClass = causeClassOf(cause);
  const replacedCause: ReplacedCause =
    reason === undefined ? causeClass : { ...causeClass, reason };
  let message = "failed after a committing 2xx: SupplierOutcomeUnknown";
  if (passThrough) {
    message = `failed with an unknown outcome (${causeClass.tag}) while a committing request may have acted`;
  } else if (reason !== undefined) {
    message =
      "failed while a committing request may have acted: SupplierOutcomeUnknown";
  }
  const record = logRecord(ctx, message, {
    causeKind: replacedCause.kind,
    causeTag: replacedCause.tag,
    ...(replacedCause.status === undefined
      ? {}
      : { causeStatus: replacedCause.status }),
    ...(committedStatus === undefined ? {} : { committedStatus }),
    ...(reason === undefined ? {} : { reason }),
    operation,
  });
  if (passThrough) {
    return record.pipe(Effect.andThen(Effect.failCause(cause)));
  }
  return record.pipe(
    Effect.andThen(
      Effect.fail(
        new SupplierOutcomeUnknown(
          committedStatus === undefined
            ? { replacedCause }
            : { replacedCause, status: committedStatus }
        )
      )
    )
  );
}
