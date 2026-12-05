import type { CiliumSettings, ClusterResources, Labels, NetworkPolicyObject } from './types';
import { detectEnforcer, detectIstio, detectNodeAgent, nameWorkload, type DaemonSetInfo, type OwnedObject, type RawPod } from './workloads';

/**
 * The settings of Cilium's ConfigMap that change what its policies let through. netatlas keeps no other key of it:
 * the ConfigMap holds every setting of the agent, and some may say more about the cluster than netatlas needs.
 */
export const CILIUM_SETTING_KEYS: readonly string[] = [
  'enable-policy',
  'policy-audit-mode',
  'enable-k8s-networkpolicy',
  'enable-non-default-deny-policies',
  'enable-l7-proxy',
  'enable-node-selector-labels',
  'policy-cidr-match-mode',
  'enable-host-firewall',
  'cluster-name',
  'labels',
  'label-prefix-file',
  'allow-localhost',
];

/** Cilium's settings ConfigMap as the reader keeps it: its namespace, and only the keys above. */
export interface CiliumConfig {
  readonly namespace: string;
  readonly data: Readonly<Record<string, string>>;
}

type FoundCiliumSettings = Extract<CiliumSettings, { state: 'found' }>;

/** Cilium's chart names its agent's DaemonSet and container so. */
const CILIUM_AGENT = 'cilium';
const CILIUM_AGENT_CONTAINER = 'cilium-agent';

/** Cilium's agent reads a setting from a variable of its environment that starts so. */
export const CILIUM_ENV_PREFIX = 'CILIUM_';

/** The variable that sets a setting: the prefix, then the setting's name in capitals with underscores for dashes. */
const envNameOf = (key: string): string => `${CILIUM_ENV_PREFIX}${key.toUpperCase().replaceAll('-', '_')}`;

/** Whether the agent's own arguments (`--key` or `--key=value`) or environment name this setting. */
const namesSetting = (c: DaemonSetInfo['containers'][number], key: string): boolean =>
  c.args.some((a) => a === `--${key}` || a.startsWith(`--${key}=`)) || (c.envNames ?? []).includes(envNameOf(key));

/**
 * A flag or a variable of the agent wins over the ConfigMap, so an agent that names any of these settings leaves what
 * the ConfigMap says unsure.
 */
const overridesConfig = (agents: readonly DaemonSetInfo[]): boolean =>
  agents.some((d) => d.containers.some((c) => c.name === CILIUM_AGENT_CONTAINER && CILIUM_SETTING_KEYS.some((k) => namesSetting(c, k))));

/**
 * A boolean setting, Cilium's default when the key is absent. Only the two spellings Cilium's chart writes are taken:
 * how Cilium reads any other was not checked, so it is not guessed. The same holds for `policy-cidr-match-mode`.
 */
function booleanSetting(data: Readonly<Record<string, string>>, key: string, fallback: boolean): boolean | undefined {
  const value = data[key];
  if (value === undefined) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

const MODES: ReadonlySet<string> = new Set<FoundCiliumSettings['mode']>(['default', 'always', 'never']);

/**
 * `allow-localhost` as the agent reads it, in lower case: `auto`, its default, is `always` in Kubernetes, and an agent
 * given any other value than these three does not start, so netatlas does not guess one.
 */
const LOCALHOST: ReadonlyMap<string, FoundCiliumSettings['allowLocalhost']> = new Map([
  ['auto', 'always'],
  ['always', 'always'],
  ['policy', 'policy'],
]);

/** The settings a ConfigMap gives, each absent key at Cilium 1.20's default; undefined when a value is not one netatlas knows Cilium to mean. */
function settingsOf(data: Readonly<Record<string, string>>): FoundCiliumSettings | undefined {
  // Cilium lowers the enforcement mode before it reads it.
  const mode = (data['enable-policy'] ?? 'default').toLowerCase();
  const cidrMatch = data['policy-cidr-match-mode'] ?? '';
  // Cilium's chart writes the cluster's name, "default" unless set, so an empty one is no name netatlas can match.
  const clusterName = data['cluster-name'] ?? 'default';
  const allowLocalhost = LOCALHOST.get((data['allow-localhost'] ?? 'auto').toLowerCase());
  const flags = {
    audit: booleanSetting(data, 'policy-audit-mode', false),
    k8sNetworkPolicy: booleanSetting(data, 'enable-k8s-networkpolicy', true),
    nonDefaultDeny: booleanSetting(data, 'enable-non-default-deny-policies', true),
    l7Proxy: booleanSetting(data, 'enable-l7-proxy', true),
    nodeSelectorLabels: booleanSetting(data, 'enable-node-selector-labels', false),
    hostFirewall: booleanSetting(data, 'enable-host-firewall', false),
  };
  if (!MODES.has(mode) || (cidrMatch !== '' && cidrMatch !== 'nodes') || clusterName === '' || allowLocalhost === undefined || Object.values(flags).includes(undefined)) return undefined;
  return {
    state: 'found',
    mode: mode as FoundCiliumSettings['mode'],
    ...(flags as Record<keyof typeof flags, boolean>),
    cidrMatchNodes: cidrMatch === 'nodes',
    // A filter of the cluster's own, written out or in a file netatlas cannot read, changes which labels selectors see.
    customLabels: Boolean(data.labels) || Boolean(data['label-prefix-file']),
    clusterName,
    allowLocalhost,
  };
}

/**
 * Cilium's settings from what the reader read of its ConfigMap, and the DaemonSets, whose agent's flags and environment
 * can override it. The agent reads the ConfigMap of its own namespace, so where an agent is found only that one counts.
 * Where none is found, nothing tells which namespace Cilium runs in: a single ConfigMap is taken, and several leave the
 * settings unknown.
 */
export function ciliumSettingsOf(read: 'not-installed' | 'forbidden' | readonly CiliumConfig[], ds: readonly DaemonSetInfo[]): CiliumSettings {
  if (read === 'not-installed' || read === 'forbidden') return { state: read };
  const agents = ds.filter((d) => d.name === CILIUM_AGENT);
  const [config, ...others] = agents.length === 0 ? read : read.filter((c) => agents.some((a) => a.namespace === c.namespace));
  if (!config) return { state: 'missing' };
  if (others.length > 0) return { state: 'unparsable' };
  if (overridesConfig(agents)) return { state: 'overridden' };
  return settingsOf(config.data) ?? { state: 'unparsable' };
}

/** What a source's caches hold at one moment, before the workloads, enforcer and Istio mode are worked out. */
export interface ResourcesInput {
  readonly namespaces: readonly { readonly name: string; readonly labels: Labels }[];
  readonly pods: readonly RawPod[];
  readonly replicaSets: readonly OwnedObject[];
  readonly jobs: readonly OwnedObject[];
  readonly daemonSets: readonly DaemonSetInfo[];
  readonly networkPolicies: readonly NetworkPolicyObject[];
  readonly authorizationPolicies: ClusterResources['authorizationPolicies'];
  readonly readErrors: ClusterResources['readErrors'];
  readonly istioSettings: ClusterResources['istioSettings'];
  readonly serviceEntries: ClusterResources['serviceEntries'];
  readonly sidecars: ClusterResources['sidecars'];
  readonly meshConfig: ClusterResources['meshConfig'];
  readonly services: ClusterResources['services'];
  readonly gateways: ClusterResources['gateways'];
  readonly gatewayClasses: ClusterResources['gatewayClasses'];
  readonly endpointSlices: ClusterResources['endpointSlices'];
  readonly ciliumPolicies: ClusterResources['ciliumPolicies'];
  readonly ciliumSettings: ClusterResources['ciliumSettings'];
  readonly ingresses: ClusterResources['ingresses'];
  readonly ingressClasses: ClusterResources['ingressClasses'];
  readonly routes: ClusterResources['routes'];
  readonly istioGateways: ClusterResources['istioGateways'];
  readonly virtualServices: ClusterResources['virtualServices'];
  readonly rbac: ClusterResources['rbac'];
}

const FINISHED = new Set(['Succeeded', 'Failed']);

export function buildResources(input: ResourcesInput): ClusterResources {
  return {
    namespaces: input.namespaces,
    // A pod that finished (a Job's, mostly) runs nothing, so it is neither a workload nor a peer. The
    // owner only leads to the workload; the model never reads it, so it is not carried on.
    pods: input.pods.filter((raw) => !FINISHED.has(raw.phase)).map((raw) => {
      const { owner: _owner, ...pod } = raw;
      return { ...pod, workload: nameWorkload(raw, input.replicaSets, input.jobs) };
    }),
    networkPolicies: input.networkPolicies,
    authorizationPolicies: input.authorizationPolicies,
    readErrors: input.readErrors,
    enforcer: detectEnforcer(input.daemonSets),
    istio: detectIstio(input.daemonSets, input.pods),
    istioSettings: input.istioSettings,
    serviceEntries: input.serviceEntries,
    sidecars: input.sidecars,
    meshConfig: input.meshConfig,
    nodeAgent: detectNodeAgent(input.daemonSets),
    services: input.services,
    gateways: input.gateways,
    gatewayClasses: input.gatewayClasses,
    endpointSlices: input.endpointSlices,
    ciliumPolicies: input.ciliumPolicies,
    ciliumSettings: input.ciliumSettings,
    ingresses: input.ingresses,
    ingressClasses: input.ingressClasses,
    routes: input.routes,
    istioGateways: input.istioGateways,
    virtualServices: input.virtualServices,
    rbac: input.rbac,
  };
}
