import { describe, expect, it } from 'vitest';
import { isPlatformRole } from './access-default-roles';

// Krane leaves the roles Kubernetes or a cloud provider made out of the rules that filter on its default roles: the
// ones Kubernetes labels as its defaults, the ones three cloud providers label as theirs, and the names nine prefixes of
// those providers begin. A ClusterRole, whose namespace is written empty, is told so by its name and labels alone.
describe('a ClusterRole Kubernetes or a cloud provider made', () => {
  it.each<[string, string, Record<string, string>, boolean]>([
    ["a role with Kubernetes' label of its default roles is one", 'admin', { 'kubernetes.io/bootstrapping': 'rbac-defaults' }, true],
    ["a role with the same label of another value is not", 'x', { 'kubernetes.io/bootstrapping': 'other' }, false],
    ["a role with EKS's label, whatever its value, is one", 'x', { 'eks.amazonaws.com/component': 'y' }, true],
    ["a role with the add-on manager's label is one", 'x', { 'addonmanager.kubernetes.io/mode': 'Reconcile' }, true],
    ["a role with AKS's label is one", 'x', { 'kubernetes.azure.com/managedby': 'aks' }, true],
    ['a name starting eks: is one', 'eks:node-manager', {}, true],
    ['a name starting aws-node is one', 'aws-node', {}, true],
    ['a name starting gce: is one', 'gce:podsecuritypolicy:calico', {}, true],
    ['a name starting system:gcp- is one', 'system:gcp-controller-manager', {}, true],
    ['a name starting system:gke- is one', 'system:gke-uas-metrics-reader', {}, true],
    ['a name starting aks- is one', 'aks-service', {}, true],
    ['a name starting system:azure- is one', 'system:azure-cloud-provider', {}, true],
    ['a name starting openshift- is one', 'openshift-sdn', {}, true],
    ['a name starting system:openshift: is one', 'system:openshift:scc:privileged', {}, true],
    // Kubernetes' own controller roles are told by the label alone: their names have no prefix of a provider.
    ['a controller role of Kubernetes without its label is not', 'system:controller:job-controller', {}, false],
    ['a name that holds a prefix after its start is not', 'my-eks:role', {}, false],
  ])('%s', (_name, name, labels, expected) => {
    expect(isPlatformRole('', name, labels)).toBe(expected);
  });
});

// Whoever may write Roles in one namespace may name one aks-reader or give it a provider's label, and would then take it
// out of most rules. Only kube-system and kube-public are out of reach of one namespace's admin, so only a Role there is
// told by its name and labels; a Role of any other namespace is never one Kubernetes or a cloud provider made.
describe('a Role of a namespace Kubernetes or a cloud provider made', () => {
  it.each<[string, string, string, Record<string, string>, boolean]>([
    ["a Role of kube-system with Kubernetes' label of its default roles is one", 'kube-system', 'system:controller:bootstrap-signer', { 'kubernetes.io/bootstrapping': 'rbac-defaults' }, true],
    ["a Role of kube-public with Kubernetes' label of its default roles is one", 'kube-public', 'system:controller:bootstrap-signer', { 'kubernetes.io/bootstrapping': 'rbac-defaults' }, true],
    ['a Role of kube-system whose name starts aks- is one', 'kube-system', 'aks-reader', {}, true],
    ['a Role of kube-system with no label and no prefix is not', 'kube-system', 'team-reader', {}, false],
    ['a Role of shop whose name starts aks- is not', 'shop', 'aks-reader', {}, false],
    ["a Role of shop with EKS's label is not", 'shop', 'reader', { 'eks.amazonaws.com/component': 'x' }, false],
    ["a Role of shop with Kubernetes' label of its default roles is not", 'shop', 'reader', { 'kubernetes.io/bootstrapping': 'rbac-defaults' }, false],
  ])('%s', (_name, namespace, name, labels, expected) => {
    expect(isPlatformRole(namespace, name, labels)).toBe(expected);
  });
});
