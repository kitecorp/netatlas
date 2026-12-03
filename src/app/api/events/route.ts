import { eventsResponse } from '@/server/events';
import { requireSession, stillSignedIn } from '@/server/signed-in';
import { getStore } from '@/server/store';

export const dynamic = 'force-dynamic';

/** The change stream, to a session, which it asks after again while it runs. */
export async function GET(request: Request): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  // With login.type proxy, a stream is cut once it is 30 s old, counted from here: it ends at its second ping, 50 s on
  // (stillSignedIn).
  const openedAt = Date.now();
  return eventsResponse(getStore(signedIn), request.url, request.signal, () => stillSignedIn(request, openedAt));
}
