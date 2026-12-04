import { describe, expect, it } from 'vitest';
import { podClasses, refOf } from './classes';
import { RECOMMENDER_DENY, SHOP } from './fixtures/shop';
import type { CiliumPolicyObject, NetworkPolicyObject, PolicyRef } from './types';

const cartAllow = (): NetworkPolicyObject => {
  const p = SHOP.networkPolicies.find((x) => x.metadata.name === 'cart-allow');
  if (!p) throw new Error('SHOP has no NetworkPolicy cart-allow');
  return p;
};

/** Cilium's namespaced kind, which holds its rule in `spec`. */
const cartIn: CiliumPolicyObject = {
  apiVersion: 'cilium.io/v2',
  kind: 'CiliumNetworkPolicy',
  metadata: { name: 'cart-in', namespace: 'shop' },
  spec: { endpointSelector: { matchLabels: { app: 'cart' } }, ingress: [{ fromEndpoints: [{ matchLabels: { app: 'frontend' } }] }] },
};

// The cluster-wide kind has no namespace, and an object may hold only `specs`, a list of rules, with no `spec` at all.
const refuseLegacyToCart: CiliumPolicyObject = {
  apiVersion: 'cilium.io/v2',
  kind: 'CiliumClusterwideNetworkPolicy',
  metadata: { name: 'refuse-legacy-to-cart', namespace: '' },
  specs: [{ endpointSelector: { matchLabels: { app: 'cart' } }, ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }] }] }],
};

describe('refOf', () => {
  it.each<[string, () => Parameters<typeof refOf>[0], PolicyRef]>([
    ['a cluster-wide Cilium policy that holds only specs', () => refuseLegacyToCart, { kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name: 'refuse-legacy-to-cart' }],
    ['a Cilium policy in a namespace', () => cartIn, { kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'cart-in' }],
    ['a NetworkPolicy', cartAllow, { kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' }],
    ['an Istio AuthorizationPolicy', () => RECOMMENDER_DENY, { kind: 'AuthorizationPolicy', namespace: 'shop', name: 'recommender-deny' }],
  ])('names %s', (_case, policy, expected) => expect(refOf(policy())).toStrictEqual(expected));
});

describe('podClasses', () => {
  // Cilium reads a pod on the host network as its node, so two pods alike in everything else are not alike to it.
  it('keeps pods apart that differ only in running on the host network', () => {
    const cart = SHOP.pods.find((p) => p.workload.name === 'cart');
    if (!cart) throw new Error('SHOP has no cart pod');
    const classes = podClasses([
      { ...cart, name: 'cart-6d5f7c9b8-a1b2c', hostNetwork: false },
      { ...cart, name: 'cart-6d5f7c9b8-d3e4f', hostNetwork: true },
    ]);

    expect({ ids: classes.map((c) => c.id), hostNetwork: classes.map((c) => c.hostNetwork) }).toStrictEqual({
      ids: ['shop/Deployment/cart#0', 'shop/Deployment/cart#1'],
      hostNetwork: [false, true],
    });
  });
});
