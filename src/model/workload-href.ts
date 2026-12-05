// The address of a workload's page and its tabs, on its own so that the page models that link to a workload (the
// Workloads list, the Alerts page) need not import each other.

export type WorkloadTab = 'summary' | 'findings' | 'behaviour' | 'alerts' | 'ways-in' | 'access';

export type WorkloadAddress = { readonly namespace: string; readonly kind: string; readonly name: string };

/** A workload's page, or one of its tabs; each part is a path segment of its own, so no name is read as two. */
export function workloadHref(cluster: string, w: WorkloadAddress, tab: WorkloadTab = 'summary'): string {
  const path = `/workloads/${[cluster, w.namespace, w.kind, w.name].map(encodeURIComponent).join('/')}`;
  return tab === 'summary' ? path : `${path}/${tab}`;
}
