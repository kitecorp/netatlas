// The ways in an Ingress opens, followed as networking.k8s.io/v1 defines them: each rule's host and paths to its backend
// Services, and the default backend for every request no rule takes. Kubernetes leaves the matching of an
// ImplementationSpecific path, a rule that names no path, and the choice of a controller to the controllers, so netatlas
// says so beside the workloads it can name, and never closes the way for it.
import { addressWords, NO_ADDRESS_YET } from './address-words';
import { hostsBehindOf, mergeBehind, type Reached, serviceBehind } from './exposure-behind';
import type { BehindWorkload, WayIn } from './exposure-types';
import { forbidden, workloadText } from './format';
import type { ClusterResources, IngressBackendInfo, IngressInfo, IngressPathInfo } from './types';

/** `shop.example.com/cart`, or `any host, /cart` for a rule or match that names no host. */
export function hostPath(host: string | undefined, path: string): string {
  return host ? `${host}${path}` : `any host, ${path}`;
}

const PATH_TYPE_WORDS: Readonly<Record<IngressPathInfo['pathType'], string>> = {
  Prefix: '',
  Exact: ' (exact)',
  ImplementationSpecific: ' (as its controller reads it)',
};

/**
 * The note on an Ingress's class, or none. Unread IngressClasses could hold the one it names or a default, so then
 * netatlas says nothing here: the cluster's own line says they were not read.
 */
function classNote(r: ClusterResources, ingress: IngressInfo): string | null {
  if (forbidden(r, 'ingressclasses')) return null;
  if (ingress.className !== undefined) {
    return r.ingressClasses.some((c) => c.name === ingress.className) ? null : `Its class ${ingress.className} is no IngressClass of this cluster, so maybe no controller serves it.`;
  }
  return r.ingressClasses.some((c) => c.isDefault) ? null : 'It names no class and no IngressClass is the default, so which controller serves it, if any, is up to the controllers.';
}

function ingressWay(r: ClusterResources, clusterDomain: string, ingress: IngressInfo): WayIn {
  const { namespace, name } = ingress;
  const hosts: string[] = [];
  const notes: string[] = [];
  const reached: Reached[] = [];
  let anyWorkload = false;

  // serviceBehind keeps its answer per Service, so several paths to one Service cost one look; the notes are kept once below.
  const follow = (backend: IngressBackendInfo): readonly BehindWorkload[] => {
    if ('resource' in backend) {
      notes.push(`cannot tell: a backend is ${backend.resource}, which is no Service`);
      anyWorkload = true;
      return [];
    }
    const behind = serviceBehind(r, namespace, backend.service, clusterDomain);
    notes.push(...behind.notes.map((note) => `Service ${workloadText(namespace, backend.service)}: ${note}`));
    anyWorkload ||= behind.anyWorkload;
    return behind.workloads;
  };
  const line = (text: string, backend: IngressBackendInfo) => {
    hosts.push(text);
    reached.push([text, follow(backend)]);
  };

  for (const rule of ingress.rules) {
    if (rule.paths === null) {
      // Its controller decides where these requests go, so the line leads to no workload netatlas can name.
      const host = rule.host || 'any host';
      hosts.push(`${host}, any path`);
      notes.push(`cannot tell: its rule for ${host} names no path, so its controller decides where requests go`);
      anyWorkload = true;
      continue;
    }
    for (const path of rule.paths) line(`${hostPath(rule.host, path.path)}${PATH_TYPE_WORDS[path.pathType]}`, path.backend);
  }
  if (ingress.defaultBackend) line(ingress.rules.length ? 'any other host or path' : 'any host or path', ingress.defaultBackend);
  const cls = classNote(r, ingress);
  if (cls !== null) notes.push(cls);
  const lines = [...new Set(hosts)];

  return {
    kind: 'ingress',
    id: `ingress/${namespace}/${name}`,
    namespace,
    object: `Ingress ${workloadText(namespace, name)}`,
    address: ingress.addresses.length ? ingress.addresses.map(addressWords) : [NO_ADDRESS_YET],
    // An Ingress takes HTTP on port 80, and HTTPS on port 443 once it names TLS.
    ports: ingress.tls ? ['HTTP 80', 'HTTPS 443'] : ['HTTP 80'],
    hosts: lines,
    hostsBehind: hostsBehindOf(lines, reached),
    from: ['any address'],
    behind: mergeBehind(reached.map(([, workloads]) => workloads)),
    notes: [...new Set(notes)],
    anyWorkload,
    // A class with no controller netatlas can see is a note, not a verdict: a controller may serve it all the same.
    opens: true,
  };
}

/**
 * One way in per Ingress, in the order the cluster lists them. Where Ingresses cannot be read there is no way to list;
 * the line saying so belongs to the cluster's whole list.
 */
export function ingressWaysIn(r: ClusterResources, clusterDomain: string): readonly WayIn[] {
  if (forbidden(r, 'ingresses')) return [];
  return r.ingresses.map((ingress) => ingressWay(r, clusterDomain, ingress));
}
