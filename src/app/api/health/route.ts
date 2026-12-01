import { healthBody } from '@/server/health';
import { storeExists } from '@/server/store';

export const dynamic = 'force-dynamic';

/** The probe, which the kubelet asks with no session: whether the store exists, and nothing of a cluster. */
export function GET(): Response {
  const body = healthBody(storeExists());
  return Response.json(body, { status: body.status === 'ok' ? 200 : 503 });
}
