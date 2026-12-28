import type { Problem } from "./contract.generated.ts";
import {
  OpenTravelApiError,
  OpenTravelConnectionError,
  OpenTravelError,
} from "./errors.ts";

const DEFAULT_BASE_URL = "https://api.trama.so";
const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_RETRIES = 2;
const BASE_RETRY_MS = 500;
const MAX_RETRY_MS = 8000;

/** Answers worth asking again: the request did not go through, or not yet. */
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

/** The part of `fetch` the SDK uses, so any implementation fits. */
export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface ClientOptions {
  /** Your key. On a server only: a browser would show it to everyone. */
  apiKey: string;
  baseUrl?: string;
  /** Your own `fetch`, for a proxy or a test. */
  fetch?: FetchLike;
  /** How many times a failed request is asked again. 2 by default. */
  maxRetries?: number;
  /** How long one request may take. 45 seconds by default. */
  timeoutMs?: number;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface HttpRequest extends RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  method: "GET" | "POST";
  path: string;
  query?: Record<string, number | string | undefined>;
  /** The body arrives over time: no timeout, only the caller's signal. */
  stream?: boolean;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryDelay(attempt: number, response: Response | undefined): number {
  const seconds = Number(response?.headers.get("retry-after"));
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, MAX_RETRY_MS);
  }
  const ceiling = Math.min(BASE_RETRY_MS * 2 ** attempt, MAX_RETRY_MS);
  return ceiling / 2 + Math.random() * (ceiling / 2);
}

function isProblem(value: unknown): value is Problem {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string" &&
    "title" in value
  );
}

/** The typed error of an answer, also when a proxy answered something else. */
async function errorOf(response: Response): Promise<OpenTravelApiError> {
  const body: unknown = await response.json().catch(() => null);
  return new OpenTravelApiError(
    isProblem(body)
      ? { ...body, status: response.status }
      : {
          code: "unexpected_response",
          status: response.status,
          title: `The API answered ${response.status}`,
          type: "about:blank",
        }
  );
}

export class HttpClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: FetchLike;
  readonly #maxRetries: number;
  readonly #timeoutMs: number;

  constructor(options: ClientOptions) {
    if (!options.apiKey) {
      throw new OpenTravelError("OpenTravel needs an `apiKey`.");
    }
    this.#apiKey = options.apiKey;
    this.#baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    // Bound: a bare `fetch` called as a field throws «Illegal invocation».
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async json<T>(request: HttpRequest): Promise<T> {
    const response = await this.send(request);
    return (await response.json()) as T;
  }

  /**
   * One request with its retries. Every write goes with an idempotency key or
   * is safe to repeat by contract, so asking again never books twice.
   */
  async send(request: HttpRequest): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      const last = attempt >= this.#maxRetries;
      let response: Response | undefined;
      try {
        response = await this.#attempt(request);
      } catch (error) {
        if (request.signal?.aborted) {
          throw request.signal.reason;
        }
        if (last) {
          throw new OpenTravelConnectionError("The API did not answer.", {
            cause: error,
          });
        }
      }
      if (response?.ok) {
        return response;
      }
      if (response && (last || !RETRYABLE_STATUS.has(response.status))) {
        throw await errorOf(response);
      }
      await sleep(retryDelay(attempt, response), request.signal);
    }
  }

  #attempt(request: HttpRequest): Promise<Response> {
    const url = new URL(request.path, this.#baseUrl);
    for (const [name, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(name, String(value));
      }
    }
    const headers: Record<string, string> = {
      accept: "application/json",
      ...request.headers,
      authorization: `Bearer ${this.#apiKey}`,
    };
    if (request.body !== undefined) {
      headers["content-type"] = "application/json";
    }
    const signals = [
      request.signal,
      request.stream ? undefined : AbortSignal.timeout(this.#timeoutMs),
    ].filter((signal) => signal !== undefined);
    return this.#fetch(url, {
      body:
        request.body === undefined ? undefined : JSON.stringify(request.body),
      headers,
      method: request.method,
      signal: AbortSignal.any(signals),
    });
  }
}
