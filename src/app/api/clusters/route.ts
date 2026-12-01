import { clustersBody, healthBody } from '@/server/health';
import { setupResponse } from '@/server/setup';
import { setupDepsFor } from '@/server/setup-deps';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';

export const dynamic = 'force-dynamic';

/** Every cluster's name and state, to a session: 503 `starting` until register() has made the store, as the probe answers. */
export async function GET(request: Request): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  const store = getStore(signedIn);
  return store ? Response.json(clustersBody(store)) : Response.json(healthBody(false), { status: 503 });
}

/**
 * Sets a cluster up from a pasted kubeconfig, for a session, which is checked before anything else; setupResponse then
 * checks the Host before it reads the body. It takes only application/json, which a page of another site cannot send
 * without a preflight, and the preflight gets no CORS headers (Next.js answers OPTIONS itself, as for the policy routes).
 */
export async function POST(request: Request): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  return setupResponse(request, signedIn, setupDepsFor(signedIn));
}
