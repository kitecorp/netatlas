import type { NextRequest } from 'next/server';
import { outboundHref } from '@/model/traffic-page';

export const dynamic = 'force-dynamic';

/**
 * The old address of one cluster's Outbound, which is now the last part of its Traffic page: it answers 308 to that
 * part, with the search it carried. The Location is relative, so no host the request names is read into it. A name the
 * registry does not list redirects too, and the Traffic page then answers 404, as this address did.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ cluster: string }> }): Promise<Response> {
  const { cluster } = await params;
  return new Response(null, { status: 308, headers: { Location: outboundHref(cluster, request.nextUrl.search) } });
}
