import { expect } from '@playwright/test';
import { applyObject, ATLAS_B, kubectl } from './kube';

// One example of each way in that atlas-b can hold, for the Exposure page and the Ways in of Workloads. A namespace made
// by scripts/e2e/up.sh would change the workloads and the open ones that journeys 01, 10, 14 and 31 count in atlas-b, so
// the journeys that need these objects make them in a namespace of their own and delete it at their end, as journeys 16
// and 28 do with theirs. atlas-b has Istio in sidecar mode and no Gateway API, so the Istio route is the one route here.

/** The namespace of the example objects. */
export const EXPOSURE_NAMESPACE = 'exposure';

// The kind nodes already hold this image, so the pods start without a pull.
const IMAGE = 'registry.k8s.io/pause:3.10';

/** The IngressClass of the example Ingress. It is cluster-wide, so the namespace's deletion does not take it. */
const INGRESS_CLASS = 'exposure-example';

/** The label of the example gateway's pod, which its Service and the Istio Gateway select. */
const GATEWAY_LABELS = { istio: 'exposure-gateway' };

/** How long the Deployments may take to be available: their images are on the node, and the gateway pod waits for istiod. */
const AVAILABLE_S = 180;

/**
 * How long istiod's validation may take to answer, the bound scripts/e2e/up.sh gives its own retries of Istio's objects
 * (60 tries 5 s apart): on a node just started again, istiod's Deployment can say it is available before it answers.
 */
const ISTIO_VALIDATION_MS = 300_000;

const deployment = (name: string, labels: Readonly<Record<string, string>>, pod: object, podMetadata: object = {}) => ({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name, namespace: EXPOSURE_NAMESPACE },
  spec: {
    replicas: 1,
    selector: { matchLabels: labels },
    template: { metadata: { labels, ...podMetadata }, spec: pod },
  },
});

/** web: one pod on 8080 behind a ClusterIP Service on 80, which the Ingress and the Istio route lead to. */
const WEB = deployment('web', { app: 'web' }, { containers: [{ name: 'pause', image: IMAGE, ports: [{ containerPort: 8080 }] }] });

const WEB_SERVICE = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: 'web', namespace: EXPOSURE_NAMESPACE },
  spec: { type: 'ClusterIP', selector: { app: 'web' }, ports: [{ protocol: 'TCP', port: 80, targetPort: 8080 }] },
};

/** A ClusterIP Service with an external IP: the nodes take that address for it, whatever its type. */
const WEB_EXTERNAL = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: 'web-external', namespace: EXPOSURE_NAMESPACE },
  spec: { type: 'ClusterIP', externalIPs: ['203.0.113.10'], selector: { app: 'web' }, ports: [{ protocol: 'TCP', port: 8080 }] },
};

/**
 * db: one pod on 5432 behind a ClusterIP Service on 5432, which the Istio route's tcp route alone leads to, on the
 * gateway's TCP server. No host line names it, so its one way in is the route's address on that server's ports.
 */
const DB = deployment('db', { app: 'db' }, { containers: [{ name: 'pause', image: IMAGE, ports: [{ containerPort: 5432 }] }] });

const DB_SERVICE = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: 'db', namespace: EXPOSURE_NAMESPACE },
  spec: { type: 'ClusterIP', selector: { app: 'db' }, ports: [{ protocol: 'TCP', port: 5432, targetPort: 5432 }] },
};

/** A pod that opens a port on its node's address. */
const HOST_PORT = deployment('host-port', { app: 'host-port' }, { containers: [{ name: 'pause', image: IMAGE, ports: [{ containerPort: 8443, hostPort: 30443 }] }] });

/**
 * Lets only pods of the namespace call host-port, so host-port is the one example workload that is not open, and the
 * Exposure page's Open only has a way in to leave out.
 */
const HOST_PORT_CALLERS = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'host-port-callers', namespace: EXPOSURE_NAMESPACE },
  spec: { podSelector: { matchLabels: { app: 'host-port' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: {} }] }] },
};

/**
 * A gateway pod as Istio's page on deploying a gateway writes one (https://istio.io/latest/docs/setup/additional-setup/gateway/):
 * the injection label and the gateway template make istiod's webhook put its proxy in the container named istio-proxy,
 * whose image `auto` the webhook replaces. The namespace carries no injection label, which the pod's label allows.
 */
const PUBLIC_GW = deployment(
  'public-gw',
  GATEWAY_LABELS,
  { containers: [{ name: 'istio-proxy', image: 'auto', ports: [{ name: 'http', containerPort: 8080 }] }] },
  { labels: { ...GATEWAY_LABELS, 'sidecar.istio.io/inject': 'true' }, annotations: { 'inject.istio.io/templates': 'gateway' } },
);

/**
 * The gateway's load balancer, which also opens a node port for each of its ports: 30480 for the HTTP server's port 80
 * and 30432 for the TCP server's port 5432. No controller in kind gives it an address: the journey writes one.
 */
const PUBLIC_GW_SERVICE = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: 'public-gw', namespace: EXPOSURE_NAMESPACE },
  spec: {
    type: 'LoadBalancer',
    selector: GATEWAY_LABELS,
    ports: [
      { name: 'http', protocol: 'TCP', port: 80, targetPort: 'http', nodePort: 30480 },
      { name: 'tcp-postgres', protocol: 'TCP', port: 5432, targetPort: 5432, nodePort: 30432 },
    ],
  },
};

/** The address the load balancer's status says it has, as a cloud's controller would write it. */
const LOAD_BALANCER_STATUS = { status: { loadBalancer: { ingress: [{ ip: '10.0.0.7' }] } } };

/** An IngressClass whose controller does not run, so no address is ever written into the Ingress. */
const EXAMPLE_CLASS = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'IngressClass',
  metadata: { name: INGRESS_CLASS },
  spec: { controller: 'example.com/no-controller' },
};

const STOREFRONT_INGRESS = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: { name: 'storefront', namespace: EXPOSURE_NAMESPACE },
  spec: {
    ingressClassName: INGRESS_CLASS,
    rules: [{ host: 'shop.example.com', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'web', port: { number: 80 } } } }] } }],
  },
};

/**
 * Istio's Gateway on the example gateway's pod. Its HTTP server port is the Service's port 80, as Istio's default install
 * pairs them: istiod makes the pod listen on that Service port's target port, http (8080), so the load balancer's port
 * 80 and the node port 30480 both reach the server. Its TCP server port 5432 is the Service's port 5432, which the load
 * balancer's port 5432 and the node port 30432 reach.
 */
const ISTIO_GATEWAY = {
  apiVersion: 'networking.istio.io/v1',
  kind: 'Gateway',
  metadata: { name: 'public', namespace: EXPOSURE_NAMESPACE },
  spec: {
    selector: GATEWAY_LABELS,
    servers: [
      { port: { number: 80, name: 'http', protocol: 'HTTP' }, hosts: ['shop.example.com'] },
      { port: { number: 5432, name: 'tcp-postgres', protocol: 'TCP' }, hosts: ['*'] },
    ],
  },
};

/**
 * One path to the shop's recommender, one by a regular expression to web, which netatlas cannot follow for sure, and a
 * tcp route on port 5432 to db, which writes no host and path.
 */
const STOREFRONT_VIRTUAL_SERVICE = {
  apiVersion: 'networking.istio.io/v1',
  kind: 'VirtualService',
  metadata: { name: 'storefront', namespace: EXPOSURE_NAMESPACE },
  spec: {
    hosts: ['shop.example.com'],
    gateways: ['public'],
    http: [
      { match: [{ uri: { prefix: '/recommend' } }], route: [{ destination: { host: 'recommender.shop.svc.cluster.local', port: { number: 8080 } } }] },
      { match: [{ uri: { regex: '^/v[0-9]+/' } }], route: [{ destination: { host: 'web.exposure.svc.cluster.local', port: { number: 80 } } }] },
    ],
    tcp: [{ match: [{ port: 5432 }], route: [{ destination: { host: 'db.exposure.svc.cluster.local', port: { number: 5432 } } }] }],
  },
};

/** Applies Istio's two objects, and gives what kubectl printed when istiod's validation refused them, or '' once it took them. */
function applyIstioObjects(): string {
  try {
    applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'List', items: [ISTIO_GATEWAY, STOREFRONT_VIRTUAL_SERVICE] });
    return '';
  } catch (err) {
    // The poll below prints the last refusal when it ends without the objects. kubectl's message names the webhook, never a credential.
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Makes the example objects in atlas-b and waits until the four Deployments are available and istiod took Istio's
 * objects. It applies, so a run stopped before its cleanup leaves nothing that makes a second call fail.
 */
export async function makeExposureObjects(): Promise<void> {
  applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: EXPOSURE_NAMESPACE } });
  applyObject(ATLAS_B, {
    apiVersion: 'v1',
    kind: 'List',
    items: [WEB, WEB_SERVICE, WEB_EXTERNAL, DB, DB_SERVICE, HOST_PORT, HOST_PORT_CALLERS, PUBLIC_GW, PUBLIC_GW_SERVICE, EXAMPLE_CLASS, STOREFRONT_INGRESS],
  });
  kubectl(
    ATLAS_B,
    'patch',
    'service',
    'public-gw',
    '--namespace',
    EXPOSURE_NAMESPACE,
    '--subresource=status',
    '--type=merge',
    '--patch',
    JSON.stringify(LOAD_BALANCER_STATUS),
  );
  kubectl(ATLAS_B, 'wait', '--for=condition=Available', 'deployment', '--all', '--namespace', EXPOSURE_NAMESPACE, `--timeout=${AVAILABLE_S}s`);
  await expect.poll(applyIstioObjects, { message: "istiod's validation takes the example Gateway and VirtualService", timeout: ISTIO_VALIDATION_MS, intervals: [5_000] }).toBe('');
}

/**
 * Deletes the example objects and waits until they are gone: the namespace, and the IngressClass, which lives outside
 * it. Nothing has to exist, so it also clears what a run stopped inside a journey left.
 */
export function deleteExposureObjects(): void {
  kubectl(ATLAS_B, 'delete', 'namespace', EXPOSURE_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
  kubectl(ATLAS_B, 'delete', 'ingressclass', INGRESS_CLASS, '--ignore-not-found', '--wait=true', '--timeout=60s');
}

/** The longest deleteExposureObjects and makeExposureObjects may take together, for a hook's time limit. */
export const EXPOSURE_OBJECTS_MS = (120 + 60 + AVAILABLE_S) * 1_000 + ISTIO_VALIDATION_MS;
