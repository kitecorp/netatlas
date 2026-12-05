import { execFileSync, spawnSync } from 'node:child_process';
import { KubeConfig } from '@kubernetes/client-node';
import { expect, vi } from 'vitest';
import type { ConnectionsPoll } from '@/model/connections-status';
import { field, isRecord, text } from '@/model/is-record';
import { KUBESCAPE_API } from '@/model/kubescape';
import type { ClusterConfig } from '@/server/registry';
import { kubeGetter, kubeTextGetter, type KubeGet, type KubeTextGet } from '@/server/sources/kube-get';
import { kubescapeSource } from '@/server/sources/kubescape';
import { createToken } from '../../e2e/kind/kube';

/** The kind cluster scripts/e2e/node-agent.sh starts, the one with Kubescape's real node agent in it. */
const CLUSTER = 'netatlas-agent';
const CONTEXT = `kind-${CLUSTER}`;
/** The cluster as netatlas's sources are given it; they read it with the reader's login, never in-cluster. */
export const AGENT_CLUSTER: ClusterConfig = { name: CLUSTER, login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } };
/** Longer than any test: a source polls once, at its start. */
const ONCE = 600_000;
/** The ServiceAccount the chart makes in access mode: the login netatlas reads a cluster with. */
const READER_NAMESPACE = 'netatlas-access';
const READER = 'netatlas';

/**
 * The cluster's server and CA as kind gives them, with the reader's token as the only login: kind's admin user is
 * replaced, so every read the tests make is one the reader's role allows. The token comes from kubectl create token,
 * never from the token Secret netatlas-token; it is kept in the KubeConfig's user and nowhere else,
 * and kubectl's output is returned, never printed.
 */
export function readerConfig(): KubeConfig {
  const kubeconfig = execFileSync('kind', ['get', 'kubeconfig', '--name', CLUSTER], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const kc = new KubeConfig();
  try {
    kc.loadFromString(kubeconfig);
  } catch {
    // The YAML parser's message can quote the text it read, and kind's kubeconfig holds the admin's key.
    throw new Error(`kind get kubeconfig --name ${CLUSTER} printed no kubeconfig that client-node could read`);
  }
  const cluster = kc.getCurrentCluster();
  if (!cluster) throw new Error(`kind's kubeconfig for ${CLUSTER} names no current cluster`);
  kc.loadFromClusterAndUser(cluster, { name: READER, token: createToken(CONTEXT, READER_NAMESPACE, READER) });
  return kc;
}

/** netatlas's own GET, the one it reads Kubescape's API with, logged in as the reader. */
export function readerGet(): KubeGet {
  return kubeGetter(readerConfig());
}

/** netatlas's own text GET, the one it reads the node agent's log with, logged in as the reader. */
export function readerText(): KubeTextGet {
  return kubeTextGetter(readerConfig());
}

/** The body of one GET; any other answer stops the test with what it was. kubeGetter builds no reason from the login. */
export async function read(get: KubeGet, path: string): Promise<unknown> {
  const answer = await get.get(path);
  switch (answer.type) {
    case 'ok':
      return answer.body;
    case 'status':
      throw new Error(`GET ${path}: the API server answered ${answer.status}`);
    case 'too-large':
      throw new Error(`GET ${path}: the answer was larger than kubeGetter's cap`);
    case 'failed':
      throw new Error(`GET ${path}: ${answer.reason}`);
  }
}

/**
 * The profiles a plain list of one namespace gives, asked as netatlas asks, a page of up to 500. A namespace here holds
 * a few, so a second page means the list is not what the test thinks it read.
 */
export async function listed(get: KubeGet, namespace: string): Promise<unknown[]> {
  const path = `${KUBESCAPE_API}/namespaces/${namespace}/containerprofiles?limit=500`;
  const list = await read(get, path);
  if (text(field(field(list, 'metadata'), 'continue'))) throw new Error(`GET ${path}: the list has a second page`);
  const items = field(list, 'items');
  if (!Array.isArray(items)) throw new Error(`GET ${path}: the answer is not a list`);
  return items;
}

const SERIES = 'kubescape.io/report-series-id';
export const labelOf = (profile: unknown, label: string) => field(field(field(profile, 'metadata'), 'labels'), label);
/** A short-lived copy of a profile, which the list holds while the profile learns and netatlas skips before any GET. */
export const isSeriesCopy = (profile: unknown) => {
  const annotations = field(field(profile, 'metadata'), 'annotations');
  return isRecord(annotations) && SERIES in annotations;
};

/**
 * Whether the API server lets the reader do `verb` on `resource` in `namespace`, or on its `subresource` (a pod's log is
 * `pods` with the subresource `log`: kubectl reads `pods/log` as the pod named log). Asked with kind's admin login
 * impersonating the reader, so no token is involved. kubectl exits 1 for a "no" as it does for an error, so the answer
 * is read from what it prints, and anything else stops the test with kubectl's own error.
 */
export function asReader(verb: string, resource: string, namespace: string, subresource?: string): 'yes' | 'no' {
  const asked = [verb, resource, '--namespace', namespace, ...(subresource === undefined ? [] : [`--subresource=${subresource}`])];
  const run = spawnSync('kubectl', ['--context', CONTEXT, 'auth', 'can-i', ...asked, `--as=system:serviceaccount:${READER_NAMESPACE}:${READER}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const answer = (run.stdout ?? '').trim();
  if (answer === 'yes' || answer === 'no') return answer;
  throw new Error(`kubectl auth can-i ${asked.join(' ')} answered neither yes nor no: ${(run.stderr ?? '').trim() || run.error?.message}`);
}

/** A value scripts/e2e/node-agent.sh hands the tests, which a run without the script lacks. */
export function given(name: 'OUTSIDE_IP' | 'RECORDS'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: the tests run through bash scripts/e2e/node-agent.sh`);
  return value;
}

/** The first poll of netatlas's own Kubescape source for the connections it saw, logged in as the reader. */
export async function firstConnectionsPoll(): Promise<ConnectionsPoll | undefined> {
  const polls: ConnectionsPoll[] = [];
  const source = kubescapeSource(AGENT_CLUSTER, readerGet(), { every: ONCE, connectionsEvery: ONCE });
  await source.start({
    update: (u) => {
      if (u.kind === 'connections') polls.push(u.poll);
    },
    lost: () => {},
  });
  try {
    // The poll GETs every profile of the cluster, a few at a time.
    await vi.waitFor(() => expect(polls).toHaveLength(1), { timeout: 100_000, interval: 500 });
  } finally {
    await source.stop();
  }
  return polls[0];
}
