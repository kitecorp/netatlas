/** The kinds netatlas reads, as `group/resource`: the direct source watches them and every reader role grants them. */
export const EXPECTED = [
  '/namespaces',
  '/pods',
  '/services',
  'apps/daemonsets',
  'apps/replicasets',
  'batch/jobs',
  'cilium.io/ciliumclusterwidenetworkpolicies',
  'cilium.io/ciliumnetworkpolicies',
  'discovery.k8s.io/endpointslices',
  'gateway.networking.k8s.io/gatewayclasses',
  'gateway.networking.k8s.io/gateways',
  'gateway.networking.k8s.io/grpcroutes',
  'gateway.networking.k8s.io/httproutes',
  'gateway.networking.k8s.io/tcproutes',
  'gateway.networking.k8s.io/tlsroutes',
  'gateway.networking.k8s.io/udproutes',
  'networking.istio.io/gateways',
  'networking.istio.io/serviceentries',
  'networking.istio.io/sidecars',
  'networking.istio.io/virtualservices',
  'networking.k8s.io/ingressclasses',
  'networking.k8s.io/ingresses',
  'networking.k8s.io/networkpolicies',
  'security.istio.io/authorizationpolicies',
];

export interface Rule {
  apiGroups: string[];
  resources: string[];
  resourceNames?: string[];
  verbs: string[];
}

/** What a role's rules grant, one `[group/resource, verbs, resourceNames]` triple per kind, so a test compares them with READER_GRANTS. */
export const grants = (rules: Rule[]): [string, string[], string[]][] =>
  rules.flatMap((r) => r.apiGroups.flatMap((g) => r.resources.map((res): [string, string[], string[]] => [`${g}/${res}`, r.verbs, r.resourceNames ?? []])));

/**
 * Kubescape's results, each kind with only the verbs netatlas uses, and never watch: a watch of them
 * carries emptied bodies. netatlas lists the summaries, gets an image's list by name after a list of it by
 * name gives its version, and gets a workload's full configuration scan by name. For a workload's
 * connections it lists the container profiles and gets one by name, and for the suggested policy it gets
 * the workload's generated network policy by name.
 */
export const KUBESCAPE_RESULTS: Rule[] = [
  { apiGroups: ['spdx.softwarecomposition.kubescape.io'], resources: ['vulnerabilitymanifestsummaries', 'workloadconfigurationscansummaries'], verbs: ['list'] },
  { apiGroups: ['spdx.softwarecomposition.kubescape.io'], resources: ['vulnerabilitymanifests', 'containerprofiles'], verbs: ['get', 'list'] },
  { apiGroups: ['spdx.softwarecomposition.kubescape.io'], resources: ['workloadconfigurationscans', 'generatednetworkpolicies'], verbs: ['get'] },
];

/**
 * The objects every reader role may read by name only: Istio's mesh config, the ConfigMap `istio`, and Cilium's
 * settings, the ConfigMap `cilium-config`.
 */
export const NAMED: [string, string[], string[]][] = [['/configmaps', ['get', 'list', 'watch'], ['istio', 'cilium-config']]];

/**
 * Every reader role grants exactly these, in its rules' order: no write verb, the ConfigMaps `istio` and
 * `cilium-config` by name, the watched kinds with watch, Kubescape's results without it, and no other kind (so no Secrets
 * and no other ConfigMap).
 */
export const READER_GRANTS: [string, string[], string[]][] = [
  ...NAMED,
  ...EXPECTED.map((k): [string, string[], string[]] => [k, ['get', 'list', 'watch'], []]),
  ...grants(KUBESCAPE_RESULTS),
];

/**
 * Every writer role grants exactly this, beside a reader role: create and update on NetworkPolicies, the
 * one kind Apply writes. No delete, no get (Apply reads the policy from netatlas's cache, and the reader
 * role grants get) and no other kind, so no Secrets.
 */
export const WRITES: [string, string[], string[]][] = [['networking.k8s.io/networkpolicies', ['create', 'update'], []]];
