import type { Page } from '@playwright/test';
import { applyObject, ATLAS_B, kubectl } from './kube';

// Journey 08's example of an egress policy that cuts a sidecar off from istiod, made in a namespace of its own on
// atlas-b, which the journey and the demo's walk make before they read it and delete after: the shop's own policies let
// its sidecars reach istiod (e2e/manifests/network-policies.yaml), so without it atlas-b needs nothing here.

/** The example's namespace, which global setup also clears of a run that stopped before deleting it. */
export const MESH_EGRESS_NAMESPACE = 'mesh-egress';

/** The example's NetworkPolicy, which the demo opens in the editor. */
export const PROBE_POLICY = 'probe-egress';

/** Lets every pod of the namespace call kube-dns and nothing else, which leaves out istiod. */
const PROBE_EGRESS = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: PROBE_POLICY, namespace: MESH_EGRESS_NAMESPACE },
  spec: {
    podSelector: {},
    policyTypes: ['Egress'],
    egress: [
      {
        to: [{ namespaceSelector: {}, podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }],
        ports: [
          { protocol: 'UDP', port: 53 },
          { protocol: 'TCP', port: 53 },
        ],
      },
    ],
  },
};

/** The longest makeMeshEgressObjects may take, with a deletion first; the sidecar's image may have to be pulled. */
export const MAKE_MESH_EGRESS_MS = 330_000;
/** The longest deleteMeshEgressObjects may take. */
export const DELETE_MESH_EGRESS_MS = 150_000;

/** Deletes the example's namespace, with everything in it, if it is there. */
export const deleteMeshEgressObjects = (): void => {
  kubectl(ATLAS_B, 'delete', 'namespace', MESH_EGRESS_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
};

/** Makes the example afresh: the namespace may first have to go, a run having stopped before deleting it. */
export function makeMeshEgressObjects(): void {
  deleteMeshEgressObjects();
  kubectl(ATLAS_B, 'create', 'namespace', MESH_EGRESS_NAMESPACE);
  kubectl(ATLAS_B, 'label', 'namespace', MESH_EGRESS_NAMESPACE, 'istio-injection=enabled');
  kubectl(ATLAS_B, '--namespace', MESH_EGRESS_NAMESPACE, 'create', 'deployment', 'probe', '--image=registry.k8s.io/pause:3.10', '--replicas=1');
  // A sidecar that starts under the policy never gets its first configuration from istiod, so the
  // policy comes only once the pod is ready, which its sidecar is only once configured.
  kubectl(ATLAS_B, '--namespace', MESH_EGRESS_NAMESPACE, 'rollout', 'status', 'deployment/probe', '--timeout=180s');
  applyObject(ATLAS_B, PROBE_EGRESS);
}

/** The Overview's line of the example under "Egress the mesh needs". atlas-b's shop could list its own workloads there too, so the probe's line is picked out. */
export const probeEgressLine = (page: Page) => page.getByRole('region', { name: 'Egress the mesh needs' }).getByRole('listitem').filter({ hasText: 'mesh-egress / probe' });

/** What the Overview says of the example, as journey 08 reads it. */
export const PROBE_EGRESS_TEXT =
  'atlas-b: mesh-egress / probe cannot reach istiod on TCP 15012 (probe-egress). New pods do not become ready while these policies apply: their sidecar waits for configuration from istiod.';

/** How long the Overview may take to list the example once it is made, as journey 08 waits. */
export const PROBE_EGRESS_WAIT = 60_000;
