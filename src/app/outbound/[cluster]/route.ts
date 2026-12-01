import type { NextRequest } from 'next/server';
import { outboundHref } from '@/model/traffic-page';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * The old address of one cluster's Outbound, which is now the last part of its Traffic page: to a session, it answers
 * 308 to that part, with the search it carried. Without one it answers 401 like every route, before it reads the name,
 * so the answer never says which names exist. The Location is relative, so no host the request names is read into it.
 * A name the registry does not list redirects too, and the Traffic page then answers 404, as this address did.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ cluster: string }> }): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  const { cluster } = await params;
  return new Response(null, { status: 308, headers: { Location: outboundHref(cluster, request.nextUrl.search) } });
}
