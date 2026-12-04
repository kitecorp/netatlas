import type { NextRequest } from 'next/server';
import { oldFindingsLocation } from '@/model/workloads-page';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * The old address of a workload's findings, which are now the Findings tab of its own page: to a session, it answers 308
 * to that tab, with the search it carried, so a kept link opens with its filters. Without one it answers 401 like every
 * route, before it reads a name, so the answer never says which names exist. The Location is relative, so no host the
 * request names is read into it. A name the registry does not list redirects too, and the tab then answers 404, as
 * this address did.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ cluster: string; namespace: string; kind: string; name: string }> }): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  const { cluster, namespace, kind, name } = await params;
  return new Response(null, { status: 308, headers: { Location: oldFindingsLocation(cluster, namespace, kind, name, request.nextUrl.search) } });
}
