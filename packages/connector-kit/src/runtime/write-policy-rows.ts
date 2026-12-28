import type { OperationName, WritePolicy } from "./connector.ts";

export const WRITE_POLICY_ROWS: Readonly<
  Partial<Record<OperationName, WritePolicy>>
> = {
  book: {
    maybeActed: "SupplierOutcomeUnknown",
    repeatsMarkedIdempotent: false,
    strictness: 2,
  },
  cancel: {
    maybeActed: "SupplierUnavailable",
    repeatsMarkedIdempotent: true,
    strictness: 1,
  },

  confirmHold: {
    maybeActed: "SupplierOutcomeUnknown",
    repeatsMarkedIdempotent: false,
    strictness: 2,
  },

  extendHold: {
    maybeActed: "SupplierUnavailable",
    repeatsMarkedIdempotent: true,
    strictness: 1,
  },

  hold: {
    maybeActed: "SupplierOutcomeUnknown",
    repeatsMarkedIdempotent: false,
    strictness: 2,
  },
  issue: {
    maybeActed: "SupplierOutcomeUnknown",
    repeatsMarkedIdempotent: false,
    strictness: 2,
  },
};
