import { expect, it } from 'vitest';
import { exposureResources, workloadPod } from './fixtures/exposure';
import { istiodSharedMeshConfig } from './mesh-config';
import type { PodInfo } from './types';

// istiod is a pod labelled app: istiod in the namespace netatlas reads Istio's settings from. Anyone who may create a
// pod can copy the label onto it in another namespace, and its SHARED_MESH_CONFIG then names nothing istiod reads.

/** A pod labelled as the istiod chart labels its pods, in this namespace, its SHARED_MESH_CONFIG set to istio-shared. */
const istiodIn = (namespace: string): PodInfo => workloadPod(namespace, 'istiod', { labels: { app: 'istiod', istio: 'pilot' }, sharedMeshConfig: 'istio-shared' });

it.each<[string, string, string, string | undefined]>([
  ['in the root namespace', 'istio-system', 'istio-system', 'istio-shared'],
  ['in another root namespace the cluster names', 'istio-config', 'istio-config', 'istio-shared'],
  ['outside the root namespace', 'istio-system', 'other-team', undefined],
  ["in istio-system where the cluster's root namespace is another", 'istio-config', 'istio-system', undefined],
])('istiodSharedMeshConfig: a pod labelled istiod %s', (_case, rootNamespace, podNamespace, expected) => {
  const r = exposureResources({ istioSettings: { rootNamespace, trustDomain: 'cluster.local' }, pods: [istiodIn(podNamespace)] });
  expect(istiodSharedMeshConfig(r)).toBe(expected);
});
