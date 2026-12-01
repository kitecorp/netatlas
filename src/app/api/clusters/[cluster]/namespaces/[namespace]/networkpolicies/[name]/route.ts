import { applyResponse } from '@/server/apply';
import { applyDepsFor } from '@/server/apply-deps';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * Apply: replaces one NetworkPolicy with netatlas's own account or the person's own token, for a session, which is
 * checked before anything else, the body included. Next.js answers 405 to every other method but OPTIONS, which it
 * answers itself with 204, an `Allow` header and no CORS headers
 * (next/dist/server/route-modules/app-route/helpers/auto-implement-methods.js). So a cross-site PUT never passes its
 * preflight, which is what keeps other sites from reaching Apply.
 */
export async function PUT(request: Request, ctx: { params: Promise<{ cluster: string; namespace: string; name: string }> }): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  return applyResponse(request, await ctx.params, applyDepsFor(signedIn), signedIn);
}
