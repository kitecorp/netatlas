import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';
import { fortioCurl } from '../../test/fortio-curl';
import { kubectl } from '../kind/kube';

// Real calls in the cluster netatlas-cilium (scripts/e2e/cilium.sh), and what Cilium does with each one. Every call is
// fortio curl from the caller's pod to the callee's pod address on 8080, never to a name: a call that needed a DNS
// answer would also depend on the DNS rules under test. The journeys wait on these calls before they read a page, so a
// page is only ever compared once Cilium itself has shown that the policies are in force.

/** The kubectl context kind gives the cluster netatlas-cilium. Named on every command, since a machine's current context can be any cluster. */
export const CILIUM = 'kind-netatlas-cilium';

/** The fortio server cilium.sh runs outside the cluster, on the docker network kind made. */
const OUTSIDE_CONTAINER = 'netatlas-cilium-outside';

/** The one port every fortio server of the cluster, and the one outside it, serves HTTP on. */
export const PORT = 8080;

/** A workload of e2e/cilium/workloads.yaml: a Deployment of one pod, labelled app with the Deployment's name. */
export interface Workload {
  readonly namespace: 'shop' | 'legacy';
  readonly name: string;
}

export const SHOP_FRONTEND: Workload = { namespace: 'shop', name: 'frontend' };
export const SHOP_CART: Workload = { namespace: 'shop', name: 'cart' };
export const SHOP_PAYMENTS: Workload = { namespace: 'shop', name: 'payments' };
export const SHOP_CLIENT: Workload = { namespace: 'shop', name: 'client' };
export const LEGACY_CLIENT: Workload = { namespace: 'legacy', name: 'client' };

/** The fortio server outside the cluster, which Cilium sees as world. */
export const OUTSIDE = 'outside';

/** One call: who makes it, to whom, and with which method. Every call asks for the path / on PORT. */
export interface Call {
  readonly from: Workload;
  readonly to: Workload | typeof OUTSIDE;
  readonly method: 'GET' | 'POST';
}

/** An answer as fortioCurl reads it, [HTTP status, why there was none], and the words a failure says it in. */
export interface Answer {
  readonly read: readonly [number, string];
  readonly words: string;
}

/** The callee's fortio server answered. */
export const ANSWERED: Answer = { read: [200, ''], words: 'status 200' };
/**
 * Cilium dropped the call. A denied call is dropped with no reply at v1.20.5 (the chart's policyDenyResponse is none by
 * default), so fortio's connection waits out its 5 s timeout: status -1 and the reason "i/o timeout".
 */
export const DROPPED: Answer = { read: [-1, 'i/o timeout'], words: 'no answer, the call dropped' };
/**
 * Cilium's proxy refused the request under an HTTP rule: Envoy's Cilium filter answers 403 Forbidden with the body
 * "Access denied" (cilium/l7policy.cc in cilium/proxy, at the commit the pinned cilium-envoy image names). fortio
 * connected, so it gives no reason.
 */
export const REFUSED_BY_PROXY: Answer = { read: [403, ''], words: "the refusal of Cilium's proxy, status 403" };

/** How long Cilium may take to answer a call as expected: the agent applies a policy a moment after it is written. */
const CILIUM_WAIT = 60_000;

/** The body a POST carries. fortio sends POST when a payload is set and no other method is named. */
const POST_BODY = 'netatlas';

const who = (workload: Workload) => `${workload.namespace} / ${workload.name}`;

/** A call in words, as each failure names it: `shop / client POST shop / frontend:8080/`. */
export const callName = ({ from, to, method }: Call): string =>
  `${who(from)} ${method} ${to === OUTSIDE ? 'the server outside the cluster' : who(to)}:${PORT}/`;

/** Each pod's address by `namespace / name`, read once for the whole run: the pods are not restarted while it lasts. */
let podAddresses: Map<string, string> | undefined;

function readPodAddresses(): Map<string, string> {
  const addresses = new Map<string, string>();
  for (const namespace of ['shop', 'legacy']) {
    const lines = kubectl(CILIUM, '--namespace', namespace, 'get', 'pods', '--output', 'jsonpath={range .items[*]}{.metadata.labels.app} {.status.podIP}{"\\n"}{end}')
      .split('\n')
      .filter(Boolean);
    for (const line of lines) {
      const [name, address, ...rest] = line.split(' ').filter(Boolean);
      const key = `${namespace} / ${name ?? ''}`;
      if (name === undefined || address === undefined || rest.length || addresses.has(key)) {
        throw new Error(`each workload in ${namespace} should have one pod with an address, and the pods read: ${lines.join('; ')}`);
      }
      addresses.set(key, address);
    }
  }
  return addresses;
}

/** The address of the server outside the cluster, read once, the way cilium.sh reads it to write the policies. */
let outsideAddress: string | undefined;

/** The address of the fortio server outside the cluster on kind's docker network. */
export function outsideServerAddress(): string {
  outsideAddress ??= execFileSync('docker', ['inspect', '--format', '{{(index .NetworkSettings.Networks "kind").IPAddress}}', OUTSIDE_CONTAINER], { encoding: 'utf8' }).trim();
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(outsideAddress)) throw new Error(`${OUTSIDE_CONTAINER} should have an IPv4 address on the docker network kind, and has '${outsideAddress}'`);
  return outsideAddress;
}

/** The address a call goes to. */
function addressOf(to: Call['to']): string {
  if (to === OUTSIDE) return outsideServerAddress();
  podAddresses ??= readPodAddresses();
  const address = podAddresses.get(who(to));
  if (address === undefined) throw new Error(`no pod of ${who(to)} has an address; the pods read: ${[...podAddresses.keys()].join(', ')}`);
  return address;
}

/**
 * What the caller gets, or what went wrong when there is no answer to compare: expect.poll calls this outside a try of
 * its own, so a throw would end the wait at once without naming the call.
 */
function answer(call: Call): readonly [number, string] | string {
  try {
    const flags = call.method === 'POST' ? ['-payload', POST_BODY] : [];
    return fortioCurl(CILIUM, call.from.namespace, `deployment/${call.from.name}`, `http://${addressOf(call.to)}:${PORT}/`, flags);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Waits until the workload's own fortio server answers a call from inside its pod to 127.0.0.1:8080, up to 60 s. That call
 * never leaves the pod, so no policy reaches it: it shows the server is up, so that a call to the workload that gets no
 * answer was dropped by a policy and not by a server that is down. It is for a workload no pod of the cluster may call.
 */
export async function expectServing(workload: Workload): Promise<void> {
  const own = () => {
    try {
      return fortioCurl(CILIUM, workload.namespace, `deployment/${workload.name}`, `http://127.0.0.1:${PORT}/`);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };
  await expect.poll(own, { message: `${who(workload)} answers itself on 127.0.0.1:${PORT}/ with ${ANSWERED.words}`, timeout: CILIUM_WAIT, intervals: [1_000] }).toStrictEqual(ANSWERED.read);
}

/** Waits until Cilium answers `call` with `expected`, up to 60 s; the failure names the call and the answer awaited. */
export async function expectCall(call: Call, expected: Answer): Promise<void> {
  await expect
    .poll(() => answer(call), { message: `${callName(call)} gets ${expected.words}`, timeout: CILIUM_WAIT, intervals: [1_000] })
    .toStrictEqual(expected.read);
}
