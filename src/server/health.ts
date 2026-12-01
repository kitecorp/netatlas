import type { Store } from './store';

export type HealthBody = { status: 'ok' } | { status: 'starting' };

/**
 * `starting` until register() has made the store (`exists`); the route answers 503 for it. The probe answers without a
 * session, so it is given only whether the store exists and names no cluster: GET /api/clusters lists them to a
 * session (clustersBody).
 */
export function healthBody(exists: boolean): HealthBody {
  return exists ? { status: 'ok' } : { status: 'starting' };
}

/** Every cluster with its state, in the registry's order. */
export function clustersBody(store: Store): { clusters: { name: string; state: string }[] } {
  return { clusters: [...store.clusters.values()].map((e) => ({ name: e.config.name, state: e.status.state })) };
}
