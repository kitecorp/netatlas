import type { NextRequest } from 'next/server';
import { outboundHref } from '@/model/traffic-page';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * The old address of every cluster's Outbound, which is now the last part of the Traffic page: to a session, it answers
 * 308 to that part, with the search it carried, and 401 without one, like every route. The Location is relative, so no
 * host the request names is read into it.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  return new Response(null, { status: 308, headers: { Location: outboundHref(undefined, request.nextUrl.search) } });
}
