import { createResponse } from '@/server/apply';
import { applyDepsFor } from '@/server/apply-deps';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * Creates one NetworkPolicy with netatlas's own account or the person's own token, for a session, which is checked
 * before anything else, the body included. Next.js answers 405 to every other method but OPTIONS, which it answers
 * itself with 204, an `Allow` header and no CORS headers
 * (next/dist/server/route-modules/app-route/helpers/auto-implement-methods.js). Unlike a PUT, a POST from another site's
 * page needs no preflight when its body is text/plain, a form, multipart or untyped, so createResponse reads only
 * application/json, which does need one: that check keeps other sites out.
 */
export async function POST(request: Request, ctx: { params: Promise<{ cluster: string; namespace: string }> }): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  return createResponse(request, await ctx.params, applyDepsFor(signedIn), signedIn);
}
