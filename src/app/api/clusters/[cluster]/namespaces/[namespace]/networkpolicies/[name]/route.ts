import { applyResponse } from '@/server/apply';
import { applyDeps } from '@/server/apply-deps';

export const dynamic = 'force-dynamic';

/**
 * Apply: replaces one NetworkPolicy with the person's own token. Next.js answers 405 to every other
 * method but OPTIONS, which it answers itself with 204, an `Allow` header and no CORS headers
 * (next/dist/server/route-modules/app-route/helpers/auto-implement-methods.js). So a cross-site PUT
 * never passes its preflight, which is what keeps other sites from reaching Apply.
 */
export async function PUT(request: Request, ctx: { params: Promise<{ cluster: string; namespace: string; name: string }> }): Promise<Response> {
  return applyResponse(request, await ctx.params, applyDeps);
}
