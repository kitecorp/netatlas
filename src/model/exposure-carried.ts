// Which ports of an Istio Gateway's pods something outside the cluster carries. A gateway's pods listen on ports a
// Service in front of them may translate, and a load balancer, node port, external IP, host port or host network
// reaches them on ports of its own, so a route on a port none of them carries leads nowhere from outside. The Istio
// Gateway that picks its pods by a selector is the one rule that reads this.
import { compareText, workloadIdOf } from './classes';
import { unique } from './exposure-behind';
import type { WayIn } from './exposure-types';
import { joinNames, workloadText } from './format';
import { servesIstiod } from './istio-proxies';
import type { ClusterResources, PodInfo, ServiceInfo, ServicePortInfo } from './types';
import { selects } from './waypoints';

/** What the cluster gives every proxy's ports: its objects and the ways in to any pod. */
export interface Carriers {
  readonly r: ClusterResources;
  readonly clusterDomain: string;
  /** The load balancers, node ports, external IPs, host ports and host networks of the cluster. */
  readonly outside: readonly WayIn[];
  /** The Service of each load balancer, node port and external IP way, by the way's id. */
  readonly serviceOfWay: ReadonlyMap<string, ServiceInfo>;
}

/** The carriers of a cluster from its load balancer, node port, external IP, host port and host network ways. */
export function carriersOf(r: ClusterResources, clusterDomain: string, outside: readonly WayIn[]): Carriers {
  const serviceOfWay = new Map<string, ServiceInfo>(r.services.flatMap((s) => ['load-balancer', 'node-port', 'external-ip'].map((kind) => [`${kind}/${s.namespace}/${s.name}`, s] as const)));
  return { r, clusterDomain, outside, serviceOfWay };
}

/** Whether istiod scopes a Gateway to the pods of its own namespace. */
export type Scope = 'scoped' | 'unscoped' | 'unknown';

// Istio's default is not to scope; only the literal words netatlas reads decide, anything else it cannot tell.
const scopeOf = (value: string | undefined): Scope => (value === 'true' ? 'scoped' : value === undefined || value === 'false' ? 'unscoped' : 'unknown');

/** How each istiod pod of the mesh sets PILOT_SCOPE_GATEWAY_TO_NAMESPACE; none where netatlas sees no istiod. */
export const istiodScopes = (r: ClusterResources): ReadonlySet<Scope> => new Set(r.pods.filter((p) => servesIstiod(p, r)).map((p) => scopeOf(p.scopeGatewayToNamespace)));

export const NO_WAY_IN: readonly string[] = ['no way in'];

// A Service labelled so tells istiod not to translate a server port through it (pilot/pkg/model/gateway.go, resolvePorts).
const TRANSLATION_OFF = 'experimental.istio.io/disable-gateway-port-translation';

/** The ports a Service port sends to on these pods: its target port, by number or through a container port's name. */
export function targetsOf(p: ServicePortInfo, pods: readonly PodInfo[]): number[] {
  const target = p.targetPort ?? p.port;
  return typeof target === 'number' ? [target] : unique(pods.flatMap((pod) => pod.ports.flatMap((cp) => (cp.name === target ? [cp.port] : []))));
}

/** What the pods listen on for one server port. */
export interface PortPlan {
  /** Each workload of the pods with every port its pods listen on for it, which tells whether a way that reaches the workload carries it. */
  readonly byWorkload: ReadonlyMap<string, ReadonlySet<number>>;
  /** The one port every pod listens on; absent where they do not all agree on one, so netatlas cannot tell. */
  readonly single?: number;
  /** Why the Services in front of some pods give them several ports, in words, where they do. */
  readonly why?: string;
}

/** Pods of one workload with the same Services in front of them, which therefore listen on the same ports. */
interface Group {
  readonly workload: string;
  readonly pods: PodInfo[];
  readonly inFront: readonly ServiceInfo[];
}

/**
 * The pods split by the Services in front of each that name one of `serverPorts`, pod by pod: two pods of one workload
 * that different Services select listen on different ports. A Service that names none of them cannot change the port
 * a pod listens on for them, so it splits nothing.
 *
 * In front of a pod are only the Services of its own namespace that select it by label, the ones istiod reads for it
 * (GetProxyServiceTargets in pilot/pkg/serviceregistry/kube/controller/controller.go). An ExternalName Service, a
 * Service of another namespace and one with no selector are never among them, whatever they lead to: anyone who may
 * write such a Service, in any namespace, could otherwise decide the port the gateway pods are taken to listen on.
 */
function groupsOf(ctx: Carriers, pods: readonly PodInfo[], serverPorts: readonly number[]): Group[] {
  const asked = new Set(serverPorts);
  // The pods by namespace and by each label they carry, so a Service is matched against the pods that carry the first
  // label it selects by rather than against every pod.
  const byLabel = new Map<string, PodInfo[]>();
  for (const pod of pods) {
    for (const [key, value] of Object.entries(pod.labels)) {
      const at = JSON.stringify([pod.namespace, key, value]);
      const known = byLabel.get(at);
      if (known) known.push(pod);
      else byLabel.set(at, [pod]);
    }
  }
  const fronts = new Map<PodInfo, ServiceInfo[]>();
  for (const s of ctx.r.services) {
    if (Object.hasOwn(s.labels, TRANSLATION_OFF) || !s.ports.some((port) => asked.has(port.port))) continue;
    const first = Object.entries(s.selector)[0];
    if (first === undefined) continue;
    for (const pod of byLabel.get(JSON.stringify([s.namespace, ...first])) ?? []) {
      if (!selects(s, pod.labels)) continue;
      const own = fronts.get(pod);
      if (own) own.push(s);
      else fronts.set(pod, [s]);
    }
  }
  const groups = new Map<string, Group>();
  for (const pod of pods) {
    const workload = workloadIdOf(pod);
    const inFront = fronts.get(pod) ?? [];
    const key = JSON.stringify([workload, inFront.map((s) => `${s.namespace}/${s.name}`)]);
    const group = groups.get(key) ?? { workload, pods: [], inFront };
    group.pods.push(pod);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * What the pods listen on for each server port, worked out pod by pod from the Services in front of each, as istiod
 * resolves each proxy from its own Services (pilot/pkg/model/gateway.go, resolvePorts, at 1.32.0). A Service labelled
 * to turn translation off is skipped, and with no Service naming the port the pods listen on it as written. A Service
 * in front of one pod must never change the port another is taken to listen on: a pod anyone may make, with a Service
 * of its own, would then decide it for all.
 */
export function listening(ctx: Carriers, pods: readonly PodInfo[], serverPorts: readonly number[]): ReadonlyMap<number, PortPlan> {
  const groups = groupsOf(ctx, pods, serverPorts);
  const plans = new Map<number, PortPlan>();
  for (const server of serverPorts) {
    const byWorkload = new Map<string, Set<number>>();
    const each: (readonly number[])[] = [];
    let why: string | undefined;
    for (const group of groups) {
      const named: { readonly s: ServiceInfo; readonly target: number }[] = [];
      for (const s of group.inFront) for (const port of s.ports) if (port.port === server) for (const target of targetsOf(port, group.pods)) named.push({ s, target });
      const targets = unique(named.map((n) => n.target));
      const listens = targets.length ? targets : [server];
      each.push(listens);
      const known = byWorkload.get(group.workload);
      if (known) for (const port of listens) known.add(port);
      else byWorkload.set(group.workload, new Set(listens));
      if (targets.length > 1 && why === undefined) {
        const services = unique(named.map((n) => workloadText(n.s.namespace, n.s.name))).sort(compareText);
        // One Service alone gives several numbers where its target port is a name its pods give different ports.
        why = services.length === 1 ? `Service ${services[0]} names it with a target port that its pods give different numbers` : `Services ${joinNames(services)} name it with different target ports`;
      }
    }
    const first = each[0]?.[0];
    const single = first !== undefined && each.every((targets) => targets.length === 1 && targets[0] === first) ? first : undefined;
    plans.set(server, { byWorkload, ...(single === undefined ? {} : { single }), ...(why === undefined ? {} : { why }) });
  }
  return plans;
}

/** One pod port a way from outside reaches on a workload, and the port it opens outside; null for both on the node's network, where every port is reached as itself. */
interface Carry {
  readonly workload: string;
  readonly target: number | null;
  readonly outside: number | null;
}

/** Each way from outside that leads to the pods, with what it carries to them. */
type Carriage = readonly { readonly way: WayIn; readonly carries: readonly Carry[] }[];

const carriages = new WeakMap<Carriers, WeakMap<readonly PodInfo[], Carriage>>();

/**
 * What each way from outside carries to these pods, worked out once per way however many ports are then asked about.
 * A Service port carries the pod port its target names, by number or by name on the pods of each workload it leads to.
 */
function carriageOf(ctx: Carriers, pods: readonly PodInfo[]): Carriage {
  let byPods = carriages.get(ctx);
  if (!byPods) {
    byPods = new WeakMap();
    carriages.set(ctx, byPods);
  }
  const known = byPods.get(pods);
  if (known) return known;
  const ofWorkload = Map.groupBy(pods, workloadIdOf);
  const hostPorts = Map.groupBy(
    pods.filter((p) => !p.hostNetwork),
    (p) => `host-port/${workloadIdOf(p)}`,
  );
  // A target named, not numbered, is looked up on the pods of a workload once, whichever ways name it.
  const named = new Map<string, readonly number[]>();
  const targets = (port: ServicePortInfo, workload: string): readonly number[] => {
    const target = port.targetPort ?? port.port;
    if (typeof target === 'number') return [target];
    const key = JSON.stringify([workload, target]);
    let found = named.get(key);
    if (!found) {
      found = targetsOf(port, ofWorkload.get(workload) ?? []);
      named.set(key, found);
    }
    return found;
  };
  const carriage: { way: WayIn; carries: Carry[] }[] = [];
  for (const way of ctx.outside) {
    const reached = way.behind.filter((b) => ofWorkload.has(b.id));
    if (!reached.length) continue;
    const carries: Carry[] = [];
    if (way.kind === 'host-network') {
      for (const b of reached) carries.push({ workload: b.id, target: null, outside: null });
    } else if (way.kind === 'host-port') {
      for (const pod of hostPorts.get(way.id) ?? []) {
        for (const cp of pod.ports) if (cp.hostPort !== undefined) carries.push({ workload: workloadIdOf(pod), target: cp.port, outside: cp.hostPort });
      }
    } else {
      for (const port of ctx.serviceOfWay.get(way.id)?.ports ?? []) {
        const outside = way.kind === 'node-port' ? port.nodePort : port.port;
        if (outside === undefined) continue;
        for (const b of reached) for (const target of targets(port, b.id)) carries.push({ workload: b.id, target, outside });
      }
    }
    carriage.push({ way, carries });
  }
  byPods.set(pods, carriage);
  return carriage;
}

const NO_PORT: ReadonlySet<number> = new Set();

/**
 * Each way from outside that leads to the pods, with the server ports it carries and the port it opens outside for
 * each. A way carries a server port where it reaches a pod on the port that pod's workload listens on for it.
 */
export function carrying(ctx: Carriers, pods: readonly PodInfo[], plans: ReadonlyMap<number, PortPlan>): { readonly way: WayIn; readonly pairs: readonly { readonly outside: number; readonly server: number }[] }[] {
  return carriageOf(ctx, pods).map(({ way, carries }) => {
    const pairs: { outside: number; server: number }[] = [];
    for (const c of carries) {
      for (const [server, plan] of plans) {
        const listens = plan.byWorkload.get(c.workload) ?? NO_PORT;
        if (c.target === null) for (const port of listens) pairs.push({ outside: port, server });
        else if (c.outside !== null && listens.has(c.target)) pairs.push({ outside: c.outside, server });
      }
    }
    return { way, pairs };
  });
}
