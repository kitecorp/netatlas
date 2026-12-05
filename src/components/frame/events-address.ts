/** What a page's change stream asks for: the cluster it follows, every cluster's when absent, and the version it was rendered from. */
export interface EventsQuery {
  readonly cluster?: string;
  /** Whether the page shows traffic, so each traffic poll renders it again too. */
  readonly traffic?: boolean;
  /** Whether the page shows findings, so each findings change renders it again too. */
  readonly findings?: boolean;
  /** Whether the page shows the connections Kubescape saw, so each change of them renders it again too. */
  readonly connections?: boolean;
  /** Whether the page shows what the node agents detected, so each change of the alerts kept renders it again too. */
  readonly alerts?: boolean;
  /** The store's version the page was rendered from: the stream sends a change at once when the store has moved since. */
  readonly since?: string;
}

/** The address of GET /api/events for a page's change stream (src/server/events.ts reads it). */
export function eventsAddress({ cluster, traffic, findings, connections, alerts, since }: EventsQuery): string {
  const params = new URLSearchParams();
  if (cluster) params.set('cluster', cluster);
  if (traffic) params.set('traffic', '1');
  if (findings) params.set('findings', '1');
  if (connections) params.set('connections', '1');
  if (alerts) params.set('alerts', '1');
  if (since !== undefined) params.set('since', since);
  const query = params.toString();
  return query ? `/api/events?${query}` : '/api/events';
}
