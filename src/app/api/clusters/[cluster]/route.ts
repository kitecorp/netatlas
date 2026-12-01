import { removeDepsFor, removeResponse } from '@/server/remove-cluster';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * Removes a cluster added on the page, for a session, which is checked before anything else, so a request without one
 * gets the same 401 for a cluster that exists and for one that does not. As for the other write routes, Next.js answers
 * OPTIONS itself with no CORS headers, and a DELETE from a page of another site needs a preflight, so it never passes.
 */
export async function DELETE(request: Request, ctx: { params: Promise<{ cluster: string }> }): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  const { cluster } = await ctx.params;
  return removeResponse(request, cluster, signedIn, removeDepsFor(signedIn));
}
