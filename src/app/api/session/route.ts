import { sessionDeps } from '@/server/session-deps';
import { signInResponse, signOutResponse } from '@/server/sign-in';

export const dynamic = 'force-dynamic';

/**
 * Signs in, the one route but the probe that answers without a session. It reads only application/json, which a page
 * of another site sends only after a preflight, and Next.js answers that OPTIONS itself with no CORS headers
 * (next/dist/server/route-modules/app-route/helpers/auto-implement-methods.js), so no other site signs a browser in.
 */
export function POST(request: Request): Promise<Response> {
  return signInResponse(request, sessionDeps);
}

/** Signs out: a DELETE from another site's page needs a preflight too, and the cookie is SameSite=Strict. */
export function DELETE(request: Request): Promise<Response> {
  return signOutResponse(request, sessionDeps);
}
