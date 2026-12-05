import { servesIstiod } from './istio-proxies';
import type { ClusterResources, MeshSettings } from './types';

// What the views read of the mesh config's settings, the Outbound view for sidecars, the waypoint model for the
// ServiceEntries ztunnel sends calls to and the ways in through Istio's Gateways, in one place, so all read a setting alike.

/** The mesh config's settings as netatlas read them from the ConfigMap istio. */
export type FoundMesh = Extract<MeshSettings, { state: 'found' }>;

/** Why netatlas has no settings from the mesh config, by the state the reader found it in; each view words it its own way. */
export const UNREAD_MESH: Readonly<Record<Exclude<MeshSettings['state'], 'found'>, string>> = {
  missing: 'the ConfigMap istio is missing',
  forbidden: "netatlas's role may not read the ConfigMap istio",
  unparsable: 'the mesh config is not valid YAML',
  'not-installed': 'the cluster serves no networking.istio.io API',
};

/** The default visibilities that leave every ServiceEntry public: unspecified, or left out, resolves to PUBLIC (config.proto:1796-1797, 1823-1825). */
export const PUBLIC_VISIBILITY: ReadonlySet<string | undefined> = new Set([undefined, 'VISIBILITY_UNSPECIFIED', 'PUBLIC']);

/**
 * The ConfigMap a non-empty `SHARED_MESH_CONFIG` of istiod names, which netatlas does not read: istiod applies it under
 * the ConfigMap istio, so it sets whatever the latter leaves out (pilot/pkg/features/pilot.go:219-220,
 * bootstrap/mesh.go:112-114). Only istiod loads a mesh config, and a pod labelled like istiod elsewhere is not it.
 */
export const istiodSharedMeshConfig = (r: ClusterResources): string | undefined => r.pods.find((p) => servesIstiod(p, r) && p.sharedMeshConfig)?.sharedMeshConfig;

/**
 * The mesh config istiod applies to pods of Istio revision `revision`, or why netatlas does not know it. `subject` names
 * those pods, with its verb, as the sentence that gives the reason needs them: `the pod runs`, `its gateway pods run`.
 * A pod of another revision reads the ConfigMap istio-<revision>, which the reader does not watch.
 */
export function meshSettingsOf(r: ClusterResources, revision: string | undefined, subject: string): FoundMesh | string {
  if (revision !== undefined && revision !== 'default') return `${subject} Istio revision ${revision}, whose mesh config netatlas does not read`;
  if (r.meshConfig.state !== 'found') return UNREAD_MESH[r.meshConfig.state];
  const shared = istiodSharedMeshConfig(r);
  return shared ? `istiod also reads the ConfigMap ${shared}, which netatlas does not read` : r.meshConfig;
}
