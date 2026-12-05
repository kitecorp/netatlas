// The accounts a workload runs as, read from its pods: Kubernetes writes the account in each pod's spec, so these hold
// whether or not netatlas may read the Roles and bindings. A rollout that changes the account runs as both until its
// old pods are gone, so a workload may run as more than one.
import { compareText, workloadIdOf } from './classes';
import { forbidden } from './format';
import type { ClusterResources } from './types';

const sortedUnique = (values: Iterable<string>): string[] => [...new Set(values)].sort(compareText);

// The Workloads list asks for the accounts of every workload of a cluster, so the pods are grouped once per snapshot.
const grouped = new WeakMap<ClusterResources, ReadonlyMap<string, readonly string[]>>();

function accountsByWorkload(r: ClusterResources): ReadonlyMap<string, readonly string[]> {
  const found = grouped.get(r);
  if (found !== undefined) return found;
  const accounts = new Map<string, Set<string>>();
  for (const p of r.pods) {
    const id = workloadIdOf(p);
    const held = accounts.get(id);
    if (held === undefined) accounts.set(id, new Set([p.serviceAccount]));
    else held.add(p.serviceAccount);
  }
  const sorted = new Map([...accounts].map(([id, names]) => [id, sortedUnique(names)] as const));
  grouped.set(r, sorted);
  return sorted;
}

/** The names of the accounts the workload's pods run as, each of the workload's own namespace, sorted. */
export function runsAs(r: ClusterResources, workloadId: string): readonly string[] {
  return accountsByWorkload(r).get(workloadId) ?? [];
}

// Every account row of a Findings page asks for its workloads, so the pods are grouped by account once per snapshot.
const byAccount = new WeakMap<ClusterResources, ReadonlyMap<string, readonly string[]>>();

function workloadsByAccount(r: ClusterResources): ReadonlyMap<string, readonly string[]> {
  const found = byAccount.get(r);
  if (found !== undefined) return found;
  const ids = new Map<string, Set<string>>();
  for (const p of r.pods) {
    // A namespace holds no slash, so the first one ends it.
    const key = `${p.namespace}/${p.serviceAccount}`;
    const held = ids.get(key);
    if (held === undefined) ids.set(key, new Set([workloadIdOf(p)]));
    else held.add(workloadIdOf(p));
  }
  const sorted = new Map([...ids].map(([key, workloads]) => [key, sortedUnique(workloads)] as const));
  byAccount.set(r, sorted);
  return sorted;
}

/** The ids of the workloads whose pods run as the account `namespace / name`, sorted. */
export function workloadsRunningAs(r: ClusterResources, namespace: string, name: string): readonly string[] {
  return workloadsByAccount(r).get(`${namespace}/${name}`) ?? [];
}

const SERVICE_ACCOUNTS = 'system:serviceaccounts';
const OF_NAMESPACE = `${SERVICE_ACCOUNTS}:`;

/**
 * How many workloads run as a member of a group Kubernetes puts every service account in: a count, never a list. null
 * while the pods were not read, since a count not made is never 0, and for any other group, whose members a pod's
 * account does not tell.
 */
export function workloadsInGroup(r: ClusterResources, group: string): number | null {
  if (forbidden(r, 'pods')) return null;
  const inNamespace = group.startsWith(OF_NAMESPACE) ? group.slice(OF_NAMESPACE.length) : null;
  if (inNamespace === '' || (inNamespace === null && group !== SERVICE_ACCOUNTS && group !== 'system:authenticated')) return null;
  // Every pod runs as an account, so each workload with a pod counts.
  return [...accountsByWorkload(r).keys()].filter((id) => inNamespace === null || id.startsWith(`${inNamespace}/`)).length;
}
