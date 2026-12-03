import { applyObject, ATLAS_A, kubectl } from './kube';

/** The namespace of the fixture: 30 workloads and no line between them, the kind of cluster the map has to start readable on. */
export const MANY_NAMESPACE = 'many';

const COUNT = 30;
const FIRST = 'app-01';
// The kind nodes already hold this image, so the workloads start without a pull.
const IMAGE = 'registry.k8s.io/pause:3.10';

const names = Array.from({ length: COUNT }, (_, i) => `app-${String(i + 1).padStart(2, '0')}`);

const deployment = (name: string) => ({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name, namespace: MANY_NAMESPACE },
  spec: {
    // One workload has several pods, so a box has to show more than one pod; the rest have one.
    replicas: name === FIRST ? 8 : 1,
    selector: { matchLabels: { app: name } },
    template: { metadata: { labels: { app: name } }, spec: { containers: [{ name: 'pause', image: IMAGE }] } },
  },
});

// A policy with no rules selects the first workload for ingress and allows nothing.
const CLOSED = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: `${FIRST}-allow`, namespace: MANY_NAMESPACE },
  spec: { podSelector: { matchLabels: { app: FIRST } }, policyTypes: ['Ingress'] },
};

/**
 * Applies the namespace, the 30 Deployments and the one NetworkPolicy to atlas-a, then waits until every Deployment is
 * available. It applies, so a run stopped before its cleanup leaves nothing that makes a second call fail.
 */
export function ensureManyWorkloads(): void {
  applyObject(ATLAS_A, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: MANY_NAMESPACE } });
  applyObject(ATLAS_A, { apiVersion: 'v1', kind: 'List', items: [...names.map(deployment), CLOSED] });
  kubectl(ATLAS_A, 'wait', '--for=condition=Available', 'deployment', '--all', '-n', MANY_NAMESPACE, '--timeout=180s');
}

/** Deletes the namespace and waits until it is gone, so the next file starts from a cluster without it. */
export function removeManyWorkloads(): void {
  kubectl(ATLAS_A, 'delete', 'namespace', MANY_NAMESPACE, '--ignore-not-found', '--wait=true');
}
