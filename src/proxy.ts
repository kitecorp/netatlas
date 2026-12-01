import { NextResponse, type NextRequest } from 'next/server';
import { misdirectedRequest } from '@/server/hosts';
import { serverSettings } from '@/server/settings';

/** The kubelet's probe, which netatlas answers for every host name. */
const PROBE = '/api/health';

/**
 * Runs before every request, static files included: the file exports no config, and Next.js runs a proxy without a
 * matcher on every path (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md, "Matcher").
 * netatlas answers only to the host names the chart knows; any other gets 421. The names come from settings.json,
 * which serverSettings reads once.
 */
export function proxy(request: NextRequest): NextResponse | Response {
  if (request.nextUrl.pathname === PROBE) return NextResponse.next();
  return misdirectedRequest(request, serverSettings().hosts) ?? NextResponse.next();
}
