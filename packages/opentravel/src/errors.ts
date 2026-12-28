import type { Problem } from "./contract.generated.ts";

/** Any failure the SDK raises. Catch this one to catch them all. */
export class OpenTravelError extends Error {
  override name = "OpenTravelError";
}

/** No answer from the API: the network failed or the request timed out. */
export class OpenTravelConnectionError extends OpenTravelError {
  override name = "OpenTravelConnectionError";
}

/**
 * The API refused the request. `code` is stable and safe to branch on
 * (`price_changed`, `offer_expired`, `insufficient_scope`); `params` carries
 * what that code needs, such as the replacement `offerId`.
 */
export class OpenTravelApiError extends OpenTravelError {
  override name = "OpenTravelApiError";
  readonly code: string;
  readonly params: Record<string, unknown>;
  /** Send it with a support request. */
  readonly requestId: string | undefined;
  readonly status: number;

  constructor(problem: Problem) {
    super(problem.detail ?? problem.title);
    this.code = problem.code;
    this.params = problem.params ?? {};
    this.requestId = problem.requestId;
    this.status = problem.status;
  }
}
