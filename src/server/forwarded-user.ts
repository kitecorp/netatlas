// With login.type proxy, oauth2-proxy runs beside netatlas in its pod, deletes this header from every request the
// browser sends and sets it from its own session, so it names the person. This module is the only one that reads it,
// and the only one that names it: a second reader would be a second thing to trust. No other header names anyone. The
// proxy's e-mail header is no longer set, and so no longer stripped, once the proxy prefers the e-mail for the user, so
// a browser's own value would then pass; the user header of the proxy's auth endpoint is an answer to an auth
// subrequest, not a header the proxy forwards.
const HEADER = 'x-forwarded-user';

/**
 * 1 to 256 characters of visible ASCII and no comma, the rule the chart's login.proxy.writers takes. No comma, because
 * two values of one header arrive joined by a comma, which is what a proxy that stopped stripping the browser's own
 * would pass on; 256, because an e-mail address is at most 254 characters and an OIDC subject at most 255.
 */
const NAME = /^[\x21-\x2b\x2d-\x7e]{1,256}$/;

/** The headers of a request, a route's or a page's (next/headers). */
type RequestHeaders = { get(name: string): string | null };

/** The person the proxy named, or undefined when the request names nobody netatlas can read. */
export function forwardedUser(headers: RequestHeaders): string | undefined {
  const value = headers.get(HEADER);
  return value !== null && NAME.test(value) ? value : undefined;
}

/**
 * Whether the request carries the header at all, so a value forwardedUser refused can be counted. Its value is not
 * given: it comes from the request, and nothing logs it.
 */
export function carriesForwardedUser(headers: RequestHeaders): boolean {
  return headers.get(HEADER) !== null;
}
