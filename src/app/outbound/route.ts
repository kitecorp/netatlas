import type { NextRequest } from 'next/server';
import { outboundHref } from '@/model/traffic-page';

export const dynamic = 'force-dynamic';

/**
 * The old address of every cluster's Outbound, which is now the last part of the Traffic page: it answers 308 to that
 * part, with the search it carried. The Location is relative, so no host the request names is read into it.
 */
export function GET(request: NextRequest): Response {
  return new Response(null, { status: 308, headers: { Location: outboundHref(undefined, request.nextUrl.search) } });
}
