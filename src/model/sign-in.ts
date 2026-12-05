/** The names a port-forward is opened on. Safari before 27 drops a Secure cookie on http://localhost. */
const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether the name is exactly one of the three a port-forward is opened on: a cookie the server sets leaves out Secure
 * on these alone (cookiesSecure, src/server/hosts.ts), and the sign-in page sends a password over http to these alone. An IPv6 address
 * keeps its brackets, as a Host header and URL.hostname write it.
 */
export function isLoopbackName(name: string | null): boolean {
  return name !== null && LOOPBACK_NAMES.has(name);
}

/**
 * Whether the sign-in page may send the password: over https, or over http on a loopback name. Any other name over
 * http could be a page that gave itself that name, and the cookie it would get keeps Secure, so the browser would drop
 * it anyway.
 */
export function canSendPassword(isSecureContext: boolean, hostname: string): boolean {
  return isSecureContext || isLoopbackName(hostname);
}

/**
 * What the page does with the answer of GET /api/clusters, asked right after a 204: only a 401 says the browser did not
 * send the cookie back. Every other answer, the 503 of a netatlas still starting included, comes after the session was
 * checked, so the cookie was kept.
 */
export function afterSignIn(clustersStatus: number): 'go' | 'cookie-dropped' {
  return clustersStatus === 401 ? 'cookie-dropped' : 'go';
}

/**
 * What a page does with the answer of GET /api/clusters, asked once its live stream is closed for good, before it opens
 * another. The browser closes a stream for good on any answer but 200 and does not say which one, so the page asks: only
 * a 401 says the session ended (a sign-out in another tab, a changed password, its 12 hours), and a stream opened again
 * would be refused every time. Any other answer, a 502 while the pod restarts or the 503 of a netatlas still starting,
 * comes after the session was checked or from in front of netatlas, so the stream is opened again.
 */
export function afterStreamClosed(clustersStatus: number): 'sign-in' | 'reopen' {
  return clustersStatus === 401 ? 'sign-in' : 'reopen';
}

/**
 * Whether the first screen asks to add a cluster: when netatlas reads nothing but its own cluster, the default install,
 * or no cluster at all, an install that lists none. An install that reads any other cluster, listed in values or added
 * on the page, shows the overview as it is.
 */
export function showsAddFirst(clusters: readonly { readonly inCluster: boolean }[]): boolean {
  return clusters.length === 0 || (clusters.length === 1 && clusters[0]?.inCluster === true);
}
