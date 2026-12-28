/** The part of `fetch` a provider uses, so any implementation fits. */
export type FetchFunction = (
  input: Request | URL | string,
  init?: RequestInit
) => Promise<Response>;

/**
 * `fetch` with one host replaced by another: what a `baseURL` option does. The
 * path of the request goes after the path of `baseURL`.
 */
export function withBaseURL(
  fetchFunction: FetchFunction,
  from: string | readonly string[],
  baseURL: string
): FetchFunction {
  const origins = new Set(
    (typeof from === "string" ? [from] : from).map((url) => new URL(url).origin)
  );
  const target = new URL(baseURL);
  const prefix = target.pathname.replace(/\/$/, "");
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!origins.has(url.origin)) {
      return fetchFunction(input, init);
    }
    const moved = new URL(`${prefix}${url.pathname}${url.search}`, target);
    return fetchFunction(
      input instanceof Request ? new Request(moved.href, input) : moved.href,
      init
    );
  };
}
