import { isIP } from 'node:net';

/**
 * The name a Host header gives (or a URL's host): lower case, as names compare, without the port. An IPv6 address
 * keeps its brackets, and a trailing dot stays, so the cookie's `Secure` rule treats `localhost.` as another name;
 * answersTo compares without it. Null for none.
 */
export function hostName(host: string | null): string | null {
  const lower = (host ?? '').trim().toLowerCase();
  const close = lower.indexOf(']');
  const name = lower.startsWith('[') && close !== -1 ? lower.slice(0, close + 1) : lower.split(':')[0];
  return name ? name : null;
}

/** A name as answersTo compares it: lower case, one trailing dot removed, as DNS reads `a.example.` as `a.example`. */
const comparable = (name: string): string => name.toLowerCase().replace(/\.$/, '');

/** An IPv4 address, or an IPv6 address in the brackets a Host header writes it in. */
function isIpLiteral(name: string): boolean {
  return name.startsWith('[') && name.endsWith(']') ? isIP(name.slice(1, -1)) === 6 : isIP(name) === 4;
}

/**
 * Whether netatlas answers to the Host name `name`: any IP address, which a port-forward and the kubelet's probe send,
 * `localhost`, or one of `hosts`, the names of its Service, its ingress and allowedHosts, which the chart writes into
 * settings.json. A request without a Host header has no name and is answered by none.
 */
export function answersTo(name: string | null, hosts: readonly string[]): boolean {
  if (name === null) return false;
  const asked = comparable(name);
  return asked === 'localhost' || isIpLiteral(asked) || hosts.some((host) => comparable(host) === asked);
}

/** The answer to a request for a name netatlas does not answer to. No cache keeps it. */
export function misdirected(name: string | null): Response {
  const message = name === null ? 'netatlas does not answer to a request without a Host header.' : `netatlas does not answer to ${name}.`;
  return Response.json({ message }, { status: 421, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * The 421 for a request whose Host name is not one of the names answersTo takes, or null for one it answers to. It
 * reads the Host header and never the URL: Next.js builds the URL it hands its proxy from the address the server
 * listens on (runMiddleware in node_modules/next/dist/server/next-server.js), not from the name the browser asked for.
 */
export function misdirectedRequest(request: Request, hosts: readonly string[]): Response | null {
  const name = hostName(request.headers.get('host'));
  return answersTo(name, hosts) ? null : misdirected(name);
}
