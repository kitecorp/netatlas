import { isIstiod } from './istio-proxies';
import type { ClusterResources } from './types';

// What the views read of the mesh config's settings, the Outbound view for sidecars and the waypoint model for the
// ServiceEntries ztunnel sends calls to, in one place, so both read a setting alike.

/** The default visibilities that leave every ServiceEntry public: unspecified, or left out, resolves to PUBLIC (config.proto:1796-1797, 1823-1825). */
export const PUBLIC_VISIBILITY: ReadonlySet<string | undefined> = new Set([undefined, 'VISIBILITY_UNSPECIFIED', 'PUBLIC']);

/**
 * The ConfigMap a non-empty `SHARED_MESH_CONFIG` of istiod names, which netatlas does not read: istiod applies it under
 * the ConfigMap istio, so it sets whatever the latter leaves out (pilot/pkg/features/pilot.go:219-220,
 * bootstrap/mesh.go:112-114). Only istiod loads a mesh config.
 */
export const istiodSharedMeshConfig = (r: ClusterResources): string | undefined => r.pods.find((p) => isIstiod(p) && p.sharedMeshConfig)?.sharedMeshConfig;
