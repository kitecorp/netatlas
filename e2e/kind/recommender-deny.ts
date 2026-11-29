import { applyObject, kubectl } from './kube';

// recommender in atlas-b's shop: no NetworkPolicy selects it for ingress, and this DENY policy is its only Istio
// policy. A DENY policy allows nothing, so Istio still lets in every request the policy does not refuse, and
// recommender stays open. A journey that applies it removes it at its end, so the journeys after it count the
// shop alone.
const ATLAS_B = 'kind-atlas-b';

const DENY = {
  apiVersion: 'security.istio.io/v1',
  kind: 'AuthorizationPolicy',
  metadata: { name: 'recommender-deny', namespace: 'shop' },
  spec: {
    selector: { matchLabels: { app: 'recommender' } },
    action: 'DENY',
    rules: [{ from: [{ source: { ipBlocks: ['10.244.0.16/32'] } }], to: [{ operation: { ports: ['8078'] } }] }],
  },
};

export const applyRecommenderDeny = (): string => applyObject(ATLAS_B, DENY);

export const deleteRecommenderDeny = (): string => kubectl(ATLAS_B, '--namespace', 'shop', 'delete', 'authorizationpolicy', 'recommender-deny', '--ignore-not-found');
