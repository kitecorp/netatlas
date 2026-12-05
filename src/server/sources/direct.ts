import {
  ApisApi,
  CoreV1Api,
  CustomObjectsApi,
  ListWatch,
  Watch,
  type KubeConfig,
  type KubernetesListObject,
  type KubernetesObject,
  type V1ConfigMap,
  type V1DaemonSet,
  type V1EndpointSlice,
  type V1Ingress,
  type V1IngressClass,
  type V1Job,
  type V1Namespace,
  type V1Pod,
  type V1ReplicaSet,
  type V1Service,
} from '@kubernetes/client-node';
import { buildResources, ciliumSettingsOf, type CiliumConfig } from '@/model/snapshot';
import type {
  AuthorizationPolicyObject,
  BindingInfo,
  CiliumPolicyObject,
  CiliumSettings,
  ClusterResources,
  EndpointSliceInfo,
  GatewayClassInfo,
  GatewayInfo,
  IngressClassInfo,
  IngressInfo,
  IstioGatewayInfo,
  Labels,
  MeshSettings,
  NetworkPolicyObject,
  NotServed,
  RbacObjects,
  RoleInfo,
  RouteInfo,
  RouteKind,
  ServiceEntryObject,
  ServiceInfo,
  SidecarObject,
  VirtualServiceInfo,
  WatchedKind,
} from '@/model/types';
import type { DaemonSetInfo, OwnedObject, RawPod } from '@/model/workloads';
import { answerReason, type KubeAnswer } from '../kube-request';
import type { ClusterConfig } from '../registry';
import { kubeGetter } from './kube-get';
import { listedResources, notServedOf, type ServedGroup } from './served';
import type { Source, SourceSink } from './source';
import {
  trimBinding,
  trimCiliumConfig,
  trimDaemonSet,
  trimEndpointSlice,
  trimGateway,
  trimGatewayClass,
  trimIngress,
  trimIngressClass,
  trimIstioGateway,
  trimMeshConfig,
  trimNamespace,
  trimOwned,
  trimPod,
  trimPolicy,
  trimRole,
  trimRoute,
  trimService,
  trimVirtualService,
} from './trim';

/**
 * Every kind the source reads, each at one version alone: v1, the version `no-v1` names, and v2 for Cilium's kinds,
 * the only version of them Cilium 1.20 stores. The chart's reader role grants read on exactly these (a test holds the
 * two together). Istio's Gateways and the Gateway API's share the resource name `gateways`, so the source keys every
 * kind by `kind`, which names Istio's apart.
 */
export const WATCHED = [
  { group: '', version: 'v1', resource: 'namespaces', kind: 'namespaces' },
  { group: '', version: 'v1', resource: 'pods', kind: 'pods' },
  { group: '', version: 'v1', resource: 'services', kind: 'services' },
  { group: 'apps', version: 'v1', resource: 'daemonsets', kind: 'daemonsets' },
  { group: 'apps', version: 'v1', resource: 'replicasets', kind: 'replicasets' },
  { group: 'batch', version: 'v1', resource: 'jobs', kind: 'jobs' },
  { group: 'cilium.io', version: 'v2', resource: 'ciliumclusterwidenetworkpolicies', kind: 'ciliumclusterwidenetworkpolicies' },
  { group: 'cilium.io', version: 'v2', resource: 'ciliumnetworkpolicies', kind: 'ciliumnetworkpolicies' },
  { group: 'discovery.k8s.io', version: 'v1', resource: 'endpointslices', kind: 'endpointslices' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'gatewayclasses', kind: 'gatewayclasses' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'gateways', kind: 'gateways' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'grpcroutes', kind: 'grpcroutes' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'httproutes', kind: 'httproutes' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'tcproutes', kind: 'tcproutes' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'tlsroutes', kind: 'tlsroutes' },
  { group: 'gateway.networking.k8s.io', version: 'v1', resource: 'udproutes', kind: 'udproutes' },
  { group: 'networking.istio.io', version: 'v1', resource: 'gateways', kind: 'istiogateways' },
  { group: 'networking.istio.io', version: 'v1', resource: 'serviceentries', kind: 'serviceentries' },
  { group: 'networking.istio.io', version: 'v1', resource: 'sidecars', kind: 'sidecars' },
  { group: 'networking.istio.io', version: 'v1', resource: 'virtualservices', kind: 'virtualservices' },
  { group: 'networking.k8s.io', version: 'v1', resource: 'ingressclasses', kind: 'ingressclasses' },
  { group: 'networking.k8s.io', version: 'v1', resource: 'ingresses', kind: 'ingresses' },
  { group: 'networking.k8s.io', version: 'v1', resource: 'networkpolicies', kind: 'networkpolicies' },
  { group: 'rbac.authorization.k8s.io', version: 'v1', resource: 'clusterrolebindings', kind: 'clusterrolebindings' },
  { group: 'rbac.authorization.k8s.io', version: 'v1', resource: 'clusterroles', kind: 'clusterroles' },
  { group: 'rbac.authorization.k8s.io', version: 'v1', resource: 'rolebindings', kind: 'rolebindings' },
  { group: 'rbac.authorization.k8s.io', version: 'v1', resource: 'roles', kind: 'roles' },
  { group: 'security.istio.io', version: 'v1', resource: 'authorizationpolicies', kind: 'authorizationpolicies' },
] as const satisfies readonly { group: string; version: 'v1' | 'v2'; resource: string; kind: WatchedKind }[];

type Watched = (typeof WATCHED)[number];

/** Each route kind of the Gateway API by the name the source keys it by. */
const ROUTE_KINDS = { grpcroutes: 'GRPCRoute', httproutes: 'HTTPRoute', tcproutes: 'TCPRoute', tlsroutes: 'TLSRoute', udproutes: 'UDPRoute' } as const satisfies Record<string, RouteKind>;
type RouteKey = keyof typeof ROUTE_KINDS;

/**
 * The groups a cluster serves only while something installs them: Istio's, Cilium's, and the Gateway API's, whose CRDs
 * many clusters leave out. Every other group is always there.
 */
const OPTIONAL_GROUPS: ReadonlySet<string> = new Set(['security.istio.io', 'networking.istio.io', 'gateway.networking.k8s.io', 'cilium.io']);
/** The mesh config is the ConfigMap `istio` in Istio's root namespace, read while Istio's networking group is served, and not otherwise. */
const MESH_CONFIG_GROUP = 'networking.istio.io';
/** The reader role may read no ConfigMap but `istio`, and RBAC lets a list or watch read a named object only with this selector. */
const MESH_CONFIG_SELECTOR = 'metadata.name=istio';
/** Cilium's settings, read while Cilium's group is served at the version of its kinds, and not otherwise. */
const CILIUM_GROUP = 'cilium.io';
const CILIUM_VERSION = 'v2';
/**
 * Cilium's settings ConfigMap is in whichever namespace Cilium was installed in, so it is read across all of them. The
 * reader role names it, and RBAC lets a list or watch read a named object only with this selector.
 */
const CILIUM_CONFIG_SELECTOR = 'metadata.name=cilium-config';
/** The pause after the first event of a burst before the snapshot, so a rollout's many events make one snapshot. */
const SNAPSHOT_DELAY_MS = 250;

/** What the source reads: the watched kinds, the mesh config and Cilium's settings, each a ConfigMap and no kind of its own. */
type ReadKind = WatchedKind | 'meshconfig' | 'ciliumconfig';

/** What the cache keeps of each kind. */
interface Held {
  namespaces: { name: string; labels: Labels };
  pods: RawPod;
  services: ServiceInfo;
  daemonsets: DaemonSetInfo;
  replicasets: OwnedObject;
  jobs: OwnedObject;
  endpointslices: EndpointSliceInfo;
  gatewayclasses: GatewayClassInfo;
  gateways: GatewayInfo;
  grpcroutes: RouteInfo;
  httproutes: RouteInfo;
  tcproutes: RouteInfo;
  tlsroutes: RouteInfo;
  udproutes: RouteInfo;
  istiogateways: IstioGatewayInfo;
  virtualservices: VirtualServiceInfo;
  ingressclasses: IngressClassInfo;
  ingresses: IngressInfo;
  serviceentries: ServiceEntryObject;
  sidecars: SidecarObject;
  networkpolicies: NetworkPolicyObject;
  authorizationpolicies: AuthorizationPolicyObject;
  ciliumnetworkpolicies: CiliumPolicyObject;
  ciliumclusterwidenetworkpolicies: CiliumPolicyObject;
  roles: RoleInfo;
  clusterroles: RoleInfo;
  rolebindings: BindingInfo;
  clusterrolebindings: BindingInfo;
  meshconfig: MeshSettings;
  ciliumconfig: CiliumConfig;
}

const TRIM: { [K in ReadKind]: (o: KubernetesObject) => Held[K] } = {
  namespaces: (o) => trimNamespace(o as V1Namespace),
  pods: (o) => trimPod(o as V1Pod),
  services: (o) => trimService(o as V1Service),
  daemonsets: (o) => trimDaemonSet(o as V1DaemonSet),
  replicasets: (o) => trimOwned(o as V1ReplicaSet),
  jobs: (o) => trimOwned(o as V1Job),
  endpointslices: (o) => trimEndpointSlice(o as V1EndpointSlice),
  gatewayclasses: (o) => trimGatewayClass(o),
  gateways: (o) => trimGateway(o),
  grpcroutes: (o) => trimRoute(ROUTE_KINDS.grpcroutes, o),
  httproutes: (o) => trimRoute(ROUTE_KINDS.httproutes, o),
  tcproutes: (o) => trimRoute(ROUTE_KINDS.tcproutes, o),
  tlsroutes: (o) => trimRoute(ROUTE_KINDS.tlsroutes, o),
  udproutes: (o) => trimRoute(ROUTE_KINDS.udproutes, o),
  istiogateways: (o) => trimIstioGateway(o),
  virtualservices: (o) => trimVirtualService(o),
  ingressclasses: (o) => trimIngressClass(o as V1IngressClass),
  ingresses: (o) => trimIngress(o as V1Ingress),
  serviceentries: (o) => trimPolicy(o as ServiceEntryObject, { apiVersion: 'networking.istio.io/v1', kind: 'ServiceEntry' }),
  sidecars: (o) => trimPolicy(o as SidecarObject, { apiVersion: 'networking.istio.io/v1', kind: 'Sidecar' }),
  networkpolicies: (o) => trimPolicy(o as NetworkPolicyObject, { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' }),
  authorizationpolicies: (o) => trimPolicy(o as AuthorizationPolicyObject, { apiVersion: 'security.istio.io/v1', kind: 'AuthorizationPolicy' }),
  ciliumnetworkpolicies: (o) => trimPolicy(o as CiliumPolicyObject, { apiVersion: 'cilium.io/v2', kind: 'CiliumNetworkPolicy' }),
  // The API gives a cluster-wide object no namespace, and the model names it by the empty one.
  ciliumclusterwidenetworkpolicies: (o) => {
    const p = trimPolicy(o as CiliumPolicyObject, { apiVersion: 'cilium.io/v2', kind: 'CiliumClusterwideNetworkPolicy' });
    return { ...p, metadata: { ...p.metadata, namespace: '' } };
  },
  roles: (o) => trimRole(o, 'Role'),
  clusterroles: (o) => trimRole(o, 'ClusterRole'),
  rolebindings: (o) => trimBinding(o, 'RoleBinding'),
  clusterrolebindings: (o) => trimBinding(o, 'ClusterRoleBinding'),
  // A ConfigMap istio with no data is Istio's defaults; only an absent one is missing.
  meshconfig: (o) => trimMeshConfig((o as V1ConfigMap).data ?? {}),
  ciliumconfig: (o) => trimCiliumConfig(o.metadata?.namespace ?? '', (o as V1ConfigMap).data),
};

/** A cache entry: the keys ListWatch files and resumes by, and the trimmed object. */
interface Cached {
  metadata: { name?: string; namespace?: string; resourceVersion?: string };
  value: unknown;
}

/** Watch events that carry an object; ERROR carries a Status and BOOKMARK only a resourceVersion, which pass as they are. */
const OBJECT_EVENTS = new Set(['ADDED', 'MODIFIED', 'DELETED']);

/**
 * ListWatch has no hook to transform what it caches, so the trimming happens in the watch it reads
 * from (and in its list function): only trimmed objects ever reach the cache.
 */
class TrimmingWatch extends Watch {
  constructor(
    kc: KubeConfig,
    private readonly trim: (o: KubernetesObject) => Cached,
  ) {
    super(kc);
  }

  override watch(...[path, query, callback, done]: Parameters<Watch['watch']>): ReturnType<Watch['watch']> {
    return super.watch(path, query, (phase, obj) => callback(phase, OBJECT_EVENTS.has(phase) ? this.trim(obj) : obj), done);
  }
}

const pathOf = (w: Watched) => (w.group === '' ? `/api/${w.version}/${w.resource}` : `/apis/${w.group}/${w.version}/${w.resource}`);

type Lister = () => Promise<KubernetesListObject<KubernetesObject>>;

/**
 * The typed clients turn objects into classes and drop fields they do not know, which would lose a
 * newer NetworkPolicy field the editor must keep, or an Istio field. So every grouped kind is listed
 * as plain JSON, the form the watch delivers too; the core kinds are trimmed to known fields, so the
 * typed client serves.
 */
function lister(kc: KubeConfig, w: Watched): Lister {
  if (w.group === '') {
    const core = kc.makeApiClient(CoreV1Api);
    const lists = {
      namespaces: () => core.listNamespace(),
      pods: () => core.listPodForAllNamespaces(),
      services: () => core.listServiceForAllNamespaces(),
    };
    return lists[w.resource];
  }
  const custom = kc.makeApiClient(CustomObjectsApi);
  return () => custom.listClusterCustomObject({ group: w.group, version: w.version, plural: w.resource });
}

/** A list that fails carries the HTTP status as `code` (ApiException); a watch that fails, as `statusCode`. */
const hasStatus = (err: unknown, status: number) => {
  const e = err as { code?: unknown; statusCode?: unknown } | undefined;
  return e?.code === status || e?.statusCode === status;
};
const isForbidden = (err: unknown) => hasStatus(err, 403);

/**
 * The kinds of an optional group, whose group a cluster may serve without one of them: a managed dataplane can serve
 * cilium.io with one Cilium policy kind and add the other only once a feature is turned on.
 */
const OPTIONAL_KINDS: ReadonlySet<ReadKind> = new Set(WATCHED.filter((w) => OPTIONAL_GROUPS.has(w.group)).map((w) => w.kind));
const isOptionalKind = (kind: ReadKind): kind is Watched['kind'] => OPTIONAL_KINDS.has(kind);

/**
 * Why a list of kinds came back without one: its status alone when the API server answered, as the reason of a failed
 * list of groups reads, else why there was no answer. Neither carries anything of the request.
 */
const kindsReason = (answer: Exclude<KubeAnswer, { type: 'ok' }>): string => (answer.type === 'status' ? String(answer.status) : answerReason(answer));

/** The `<group>/<version>` of each optional group a watched kind is read at, in the order the source reads its kinds. */
const WATCHED_VERSIONS: readonly { group: string; version: string }[] = [
  ...new Map(WATCHED.filter((w) => OPTIONAL_GROUPS.has(w.group)).map((w) => [`${w.group}/${w.version}`, { group: w.group, version: w.version }])).values(),
];

/** One run of the source, from start to stop. A restart makes a new one, so nothing carries over. */
class Session {
  private stopped = false;
  private ready = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly informers = new Map<ReadKind, ListWatch<Cached>>();
  private readonly forbidden = new Set<ReadKind>();
  /** The kinds of an optional group the cluster does not serve at their version, which the source does not read, and why. */
  private readonly notServed = new Map<WatchedKind, NotServed>();

  constructor(
    private readonly kc: KubeConfig,
    private readonly c: ClusterConfig,
    private readonly sink: SourceSink,
  ) {}

  async start(): Promise<void> {
    const { groups } = await this.kc.makeApiClient(ApisApi).getAPIVersions();
    if (this.stopped) return;
    const servedGroups: ServedGroup[] = groups.map((g) => ({ name: g.name, versions: g.versions.map((v) => v.version) }));
    const served = (group: string, version: string) => servedGroups.some((g) => g.name === group && g.versions.includes(version));
    const listed = await this.listedKinds(servedGroups);
    if (this.stopped) return;
    for (const w of WATCHED) {
      const notServed = OPTIONAL_GROUPS.has(w.group) ? notServedOf(w, servedGroups, listed) : null;
      if (notServed) {
        this.notServed.set(w.kind, notServed);
        continue;
      }
      this.informers.set(w.kind, this.informer(w.kind, pathOf(w), lister(this.kc, w)));
    }
    if (served(MESH_CONFIG_GROUP, 'v1')) this.informers.set('meshconfig', this.meshConfigInformer());
    if (served(CILIUM_GROUP, CILIUM_VERSION)) this.informers.set('ciliumconfig', this.ciliumConfigInformer());
    // Each start resolves once its first list is in, so the first snapshot holds every kind at once.
    await Promise.all([...this.informers.values()].map((i) => i.start()));
    // ListWatch opens its watch after the list even when stopped during it, so a stop that came
    // meanwhile has to be repeated now that the watches exist.
    if (this.stopped) return this.stopInformers();
    this.ready = true;
    this.schedule();
  }

  /**
   * The kinds each optional group lists at the version netatlas reads it at, and, only where one of its watched kinds is
   * missing there, at each other version the group serves, so that a kind served at an older version alone is told
   * from one not installed. A group that went away meanwhile (404) lists nothing; any other failure stops the start, as
   * a failed list of groups does, since netatlas could not tell which kinds it can read.
   */
  private async listedKinds(groups: readonly ServedGroup[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const get = kubeGetter(this.kc);
    const listed = new Map<string, readonly string[]>();
    const read = async (group: string, version: string) => {
      const answer = await get.get(`/apis/${group}/${version}`);
      if (answer.type === 'ok') listed.set(`${group}/${version}`, listedResources(answer.body));
      else if (!(answer.type === 'status' && answer.status === 404)) throw new Error(`cannot read the list of kinds of ${group}/${version}: ${kindsReason(answer)}`);
    };
    await Promise.all(
      WATCHED_VERSIONS.map(async ({ group, version }) => {
        const versions = groups.find((g) => g.name === group)?.versions ?? [];
        if (!versions.includes(version)) return;
        await read(group, version);
        const here = listed.get(`${group}/${version}`) ?? [];
        if (WATCHED.every((w) => w.group !== group || w.version !== version || here.includes(w.resource))) return;
        await Promise.all(versions.filter((v) => v !== version).map((v) => read(group, v)));
      }),
    );
    return listed;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.stopInformers();
  }

  private async stopInformers() {
    await Promise.all([...this.informers.values()].map((i) => i.stop()));
  }

  /** The ConfigMap `istio` alone: the list and the watch both select it by name, as the role requires. */
  private meshConfigInformer(): ListWatch<Cached> {
    const namespace = this.c.istio.rootNamespace;
    const core = this.kc.makeApiClient(CoreV1Api);
    return this.informer(
      'meshconfig',
      `/api/v1/namespaces/${namespace}/configmaps`,
      () => core.listNamespacedConfigMap({ namespace, fieldSelector: MESH_CONFIG_SELECTOR }),
      MESH_CONFIG_SELECTOR,
    );
  }

  /** The ConfigMaps `cilium-config` of every namespace: the list and the watch both select them by name, as the role requires. */
  private ciliumConfigInformer(): ListWatch<Cached> {
    const core = this.kc.makeApiClient(CoreV1Api);
    return this.informer('ciliumconfig', '/api/v1/configmaps', () => core.listConfigMapForAllNamespaces({ fieldSelector: CILIUM_CONFIG_SELECTOR }), CILIUM_CONFIG_SELECTOR);
  }

  private informer(kind: ReadKind, path: string, list: Lister, fieldSelector?: string): ListWatch<Cached> {
    const trim = TRIM[kind];
    const keep = (o: KubernetesObject): Cached => ({
      metadata: { name: o.metadata?.name, namespace: o.metadata?.namespace, resourceVersion: o.metadata?.resourceVersion },
      value: trim(o),
    });
    const informer = new ListWatch<Cached>(
      path,
      new TrimmingWatch(this.kc, keep),
      async () => {
        const l = await list();
        return { metadata: l.metadata, items: l.items.map(keep) };
      },
      false,
      undefined,
      fieldSelector,
    );
    informer.on('change', () => this.schedule());
    informer.on('error', (err) => this.failed(kind, informer, err));
    return informer;
  }

  /**
   * A kind netatlas may not read is reported as such and the other kinds go on. A kind of an optional group the API
   * server does not know (404) is not installed, which differs from having none, and the cluster is read without it.
   * Any other failure ends the session. Stopping an informer aborts its watch, which reports an error too: ignored.
   */
  private failed(kind: ReadKind, informer: ListWatch<Cached>, err: unknown) {
    if (this.stopped || this.forbidden.has(kind) || this.informers.get(kind) !== informer) return;
    if (isOptionalKind(kind) && hasStatus(err, 404)) {
      this.informers.delete(kind);
      this.notServed.set(kind, 'not-installed');
    } else if (isForbidden(err)) {
      this.forbidden.add(kind);
    } else {
      return this.sink.lost(err);
    }
    void informer.stop();
    this.schedule();
  }

  private schedule() {
    if (!this.ready || this.stopped || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.stopped) this.sink.update({ kind: 'resources', resources: this.snapshot(), at: new Date() });
    }, SNAPSHOT_DELAY_MS);
    this.timer.unref();
  }

  /** What the cache holds of a kind; nothing for a kind that became forbidden, whose stopped informer still holds the old objects. */
  private held<K extends ReadKind>(kind: K): Held[K][] {
    if (this.forbidden.has(kind)) return [];
    return (this.informers.get(kind)?.list() ?? []).map((o) => o.value as Held[K]);
  }

  /** A kind of an optional group that the cluster does not serve is not installed, which is not the same as having none. */
  private installed<K extends WatchedKind>(kind: K): Held[K][] | 'not-installed' {
    return this.informers.has(kind) ? this.held(kind) : 'not-installed';
  }

  /**
   * A kind of the Gateway API or of Istio's networking group keeps why it is not read: a group served without v1, or a
   * kind it serves only at an older version, is still there, which a page must not call absent.
   */
  private servedOrHeld<K extends WatchedKind>(kind: K): Held[K][] | NotServed {
    return this.notServed.get(kind) ?? this.held(kind);
  }

  /** Each route kind on its own, since a cluster may serve some of them at v1 and others not. */
  private routes(): ClusterResources['routes'] {
    const of = (key: RouteKey) => this.servedOrHeld(key);
    return { HTTPRoute: of('httproutes'), GRPCRoute: of('grpcroutes'), TLSRoute: of('tlsroutes'), TCPRoute: of('tcproutes'), UDPRoute: of('udproutes') };
  }

  /**
   * Both of Cilium's kinds in one list, in the order the source reads them. A refused kind adds nothing to it, and its
   * read error says so, so the list never reads as having none.
   */
  private ciliumPolicies(): ClusterResources['ciliumPolicies'] {
    const kinds = ['ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies'] as const;
    if (!kinds.some((k) => this.informers.has(k))) return 'not-installed';
    return kinds.flatMap((k) => this.held(k));
  }

  private meshConfig(): MeshSettings {
    if (!this.informers.has('meshconfig')) return { state: 'not-installed' };
    if (this.forbidden.has('meshconfig')) return { state: 'forbidden' };
    return this.held('meshconfig')[0] ?? { state: 'missing' };
  }

  /**
   * Cilium's settings are no kind of their own: a refusal to read them shows here. The agent's flags, read from its
   * DaemonSet, can override the ConfigMap, so without DaemonSets the settings are not known either.
   */
  private ciliumSettings(): CiliumSettings {
    if (!this.informers.has('ciliumconfig')) return { state: 'not-installed' };
    const read = this.forbidden.has('ciliumconfig') || this.forbidden.has('daemonsets') ? 'forbidden' : this.held('ciliumconfig');
    return ciliumSettingsOf(read, this.held('daemonsets'));
  }

  /**
   * The four kinds that say who may do what. A refused kind adds nothing, and its read error says so: a page that showed
   * the other three alone would show grants as the whole of them when they are not.
   */
  private rbac(): RbacObjects {
    return { roles: this.held('roles'), clusterRoles: this.held('clusterroles'), roleBindings: this.held('rolebindings'), clusterRoleBindings: this.held('clusterrolebindings') };
  }

  private snapshot(): ClusterResources {
    return buildResources({
      namespaces: this.held('namespaces'),
      pods: this.held('pods'),
      replicaSets: this.held('replicasets'),
      jobs: this.held('jobs'),
      daemonSets: this.held('daemonsets'),
      networkPolicies: this.held('networkpolicies'),
      authorizationPolicies: this.installed('authorizationpolicies'),
      // The mesh config is no kind of its own: a refusal to read it shows in meshConfig instead.
      readErrors: WATCHED.filter((w) => this.forbidden.has(w.kind)).map((w) => ({ kind: w.kind, reason: 'forbidden' as const })),
      istioSettings: this.c.istio,
      serviceEntries: this.installed('serviceentries'),
      sidecars: this.installed('sidecars'),
      meshConfig: this.meshConfig(),
      services: this.held('services'),
      gateways: this.servedOrHeld('gateways'),
      gatewayClasses: this.servedOrHeld('gatewayclasses'),
      endpointSlices: this.held('endpointslices'),
      ciliumPolicies: this.ciliumPolicies(),
      ciliumSettings: this.ciliumSettings(),
      // Every cluster serves networking.k8s.io/v1: a refusal reads as none, beside its read error.
      ingresses: this.held('ingresses'),
      ingressClasses: this.held('ingressclasses'),
      routes: this.routes(),
      istioGateways: this.servedOrHeld('istiogateways'),
      virtualServices: this.servedOrHeld('virtualservices'),
      rbac: this.rbac(),
    });
  }
}

/** Reads one cluster through its Kubernetes API with an informer per watched kind. */
export function directSource(kc: KubeConfig, c: ClusterConfig): Source {
  let session: Session | undefined;
  return {
    label: 'Kubernetes API',
    // The session is replaced before anything is awaited, so a stop that comes during a start stops the new one.
    async start(sink) {
      const previous = session;
      const next = new Session(kc, c, sink);
      session = next;
      await previous?.stop();
      await next.start();
    },
    async stop() {
      const current = session;
      session = undefined;
      await current?.stop();
    },
  };
}
