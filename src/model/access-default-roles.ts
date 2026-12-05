// Krane leaves the roles Kubernetes or a cloud provider made out of the rules that filter on its default roles, since
// a cluster cannot do without them and nobody there chose them. These are Krane's own lists, at the commit netatlas
// carries its rules from: Kubernetes labels every default role, three providers label theirs, and others are told
// only by a prefix of their name.

/** The label and value Kubernetes gives each of its default ClusterRoles and ClusterRoleBindings. */
const DEFAULT_LABEL = { key: 'kubernetes.io/bootstrapping', value: 'rbac-defaults' } as const;

/** A provider's label, present with any value. */
const PROVIDER_LABELS: readonly string[] = ['eks.amazonaws.com/component', 'addonmanager.kubernetes.io/mode', 'kubernetes.azure.com/managedby'];

const PROVIDER_PREFIXES: readonly string[] = ['eks:', 'aws-node', 'gce:', 'system:gcp-', 'system:gke-', 'aks-', 'system:azure-', 'openshift-', 'system:openshift:'];

/**
 * The namespaces where Kubernetes and the providers make their Roles, and where a person with rights in one other
 * namespace cannot write one.
 */
const PLATFORM_NAMESPACES: ReadonlySet<string> = new Set(['kube-system', 'kube-public']);

/**
 * Whether Kubernetes or a cloud provider made the role, as Krane tells it from its name and labels; `namespace` is `''`
 * for a ClusterRole. Anyone who may write a Role in a namespace may give it such a name or label and so take it out of
 * most rules, so a Role is told this way only in a namespace that person cannot write in.
 */
export function isPlatformRole(namespace: string, name: string, labels: Readonly<Record<string, string>>): boolean {
  if (namespace !== '' && !PLATFORM_NAMESPACES.has(namespace)) return false;
  return (
    labels[DEFAULT_LABEL.key] === DEFAULT_LABEL.value ||
    PROVIDER_LABELS.some((label) => Object.hasOwn(labels, label)) ||
    PROVIDER_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}
