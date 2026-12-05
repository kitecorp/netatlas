import { expect, it } from 'vitest';
import type { NotServed } from '@/model/types';
import { listedResources, notServedOf, type ServedGroup } from './served';

// A list of kinds names each kind's subresources beside it, as `<kind>/<subresource>`: those are no kind of their own.
it.each<[string, unknown, readonly string[]]>([
  ['a list with a subresource', { resources: [{ name: 'httproutes' }, { name: 'httproutes/status' }, { name: 'gateways' }] }, ['httproutes', 'gateways']],
  ['an answer with no list of kinds', {}, []],
])('the kinds an API group lists: %s', (_case, body, expected) => expect(listedResources(body)).toStrictEqual(expected));

const GATEWAY_API = 'gateway.networking.k8s.io';

/** A kind of the Gateway API at v1, the one version netatlas reads of it. */
const gatewayApiKind = (resource: string) => ({ group: GATEWAY_API, version: 'v1', resource });

/** The Gateway API served at v1 and v1beta1. */
const SERVED_AT_V1_AND_V1BETA1: readonly ServedGroup[] = [{ name: GATEWAY_API, versions: ['v1', 'v1beta1'] }];

// netatlas reads a kind where its group serves it at the version netatlas reads, and nowhere else. A cluster may serve
// a group at v1 and one of its kinds only at an older version, as Gateway API releases before 1.5 serve TLSRoute:
// netatlas then cannot read that kind, which is not the same as the kind not being installed.
it.each<[string, { group: string; version: string; resource: string }, readonly ServedGroup[], ReadonlyMap<string, readonly string[]>, NotServed | null]>([
  [
    'HTTPRoutes, listed at v1',
    gatewayApiKind('httproutes'),
    SERVED_AT_V1_AND_V1BETA1,
    new Map([[`${GATEWAY_API}/v1`, ['gateways', 'httproutes']]]),
    null,
  ],
  [
    'TLSRoutes, listed only at v1beta1',
    gatewayApiKind('tlsroutes'),
    SERVED_AT_V1_AND_V1BETA1,
    new Map([
      [`${GATEWAY_API}/v1`, ['gateways', 'httproutes']],
      [`${GATEWAY_API}/v1beta1`, ['tlsroutes']],
    ]),
    'no-v1',
  ],
  [
    'TLSRoutes, listed at no version',
    gatewayApiKind('tlsroutes'),
    SERVED_AT_V1_AND_V1BETA1,
    new Map([
      [`${GATEWAY_API}/v1`, ['gateways', 'httproutes']],
      [`${GATEWAY_API}/v1beta1`, []],
    ]),
    'not-installed',
  ],
  ['HTTPRoutes, in a cluster that serves no Gateway API', gatewayApiKind('httproutes'), [], new Map(), 'not-installed'],
  ['HTTPRoutes, in a cluster that serves the Gateway API only at v1beta1', gatewayApiKind('httproutes'), [{ name: GATEWAY_API, versions: ['v1beta1'] }], new Map(), 'no-v1'],
  // Cilium's kinds are read at v2, and a Cilium that serves its group without v2 is read as no Cilium at all.
  [
    "Cilium's policies at v2, in a cluster that serves cilium.io only at v2alpha1",
    { group: 'cilium.io', version: 'v2', resource: 'ciliumnetworkpolicies' },
    [{ name: 'cilium.io', versions: ['v2alpha1'] }],
    new Map(),
    'not-installed',
  ],
  [
    "Cilium's cluster-wide policies at v2, listed only at v2alpha1 by a cluster that serves cilium.io at both",
    { group: 'cilium.io', version: 'v2', resource: 'ciliumclusterwidenetworkpolicies' },
    [{ name: 'cilium.io', versions: ['v2', 'v2alpha1'] }],
    new Map([
      ['cilium.io/v2', ['ciliumnetworkpolicies']],
      ['cilium.io/v2alpha1', ['ciliumclusterwidenetworkpolicies']],
    ]),
    'not-installed',
  ],
])('whether netatlas can read %s, and why not', (_case, watched, groups, listed, expected) => expect(notServedOf(watched, groups, listed)).toBe(expected));
