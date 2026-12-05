import { describe, expect, it } from 'vitest';
import { serviceWaysIn } from './exposure-services';
import type { WayIn } from './exposure-types';
import { behindOf, exposureResources, namespaceOf, refused, serviceOf, servicePort, wayIn, workloadPod } from './fixtures/exposure';
import { CLUSTER_DOMAIN } from './fixtures/exposure-gateway-cases';
import type { ClusterResources, ServiceInfo } from './types';

/** The cluster with this one Service and the one pod of Deployment `web` in `shop`. */
const withService = (service: ServiceInfo): ClusterResources =>
  exposureResources({
    namespaces: [namespaceOf('shop'), namespaceOf('istio-system')],
    services: [service],
    pods: [workloadPod('shop', 'web'), workloadPod('istio-system', 'prometheus')],
  });

/** The LoadBalancer Service `shop/web` on TCP 443, which allocated node port 31443, at 10.0.0.7, and `over` over that. */
const webLoadBalancer = (over: Partial<ServiceInfo> = {}): ServiceInfo =>
  serviceOf('shop', 'web', { app: 'web' }, { type: 'LoadBalancer', ports: [servicePort(443, { nodePort: 31443 })], loadBalancerIngress: ['10.0.0.7'], ...over });

const WEB = [behindOf('shop/Deployment/web')];

const loadBalancerWay = (over: Partial<WayIn> = {}): WayIn =>
  wayIn(
    { kind: 'load-balancer', id: 'load-balancer/shop/web', namespace: 'shop', object: 'Service shop / web' },
    { address: ['10.0.0.7, private address'], ports: ['TCP 443'], from: ['any address'], behind: WEB, ...over },
  );

const nodePortWay = (over: Partial<WayIn> = {}): WayIn =>
  wayIn(
    { kind: 'node-port', id: 'node-port/shop/web', namespace: 'shop', object: 'Service shop / web' },
    { address: ["every node's address, port 31443"], ports: ['TCP 31443'], from: ['any address'], behind: WEB, ...over },
  );

describe('serviceWaysIn', () => {
  describe('a LoadBalancer Service', () => {
    // A LoadBalancer Service allocates a node port on each of its ports unless told not to, and so opens both ways.
    it('is a load balancer way and a node port way', () => {
      expect(serviceWaysIn(withService(webLoadBalancer()), CLUSTER_DOMAIN)).toStrictEqual([loadBalancerWay(), nodePortWay()]);
    });

    it('has no address yet where its status lists none', () => {
      expect(serviceWaysIn(withService(webLoadBalancer({ loadBalancerIngress: [] })), CLUSTER_DOMAIN)).toStrictEqual([loadBalancerWay({ address: ['no address yet'] }), nodePortWay()]);
    });

    it('writes a host name in its status as a name netatlas does not resolve', () => {
      expect(serviceWaysIn(withService(webLoadBalancer({ loadBalancerIngress: ['lb-7f3a.example.net'] })), CLUSTER_DOMAIN)).toStrictEqual([
        loadBalancerWay({ address: ['lb-7f3a.example.net, a name netatlas does not resolve'] }),
        nodePortWay(),
      ]);
    });

    // Source ranges speak only of the cloud provider's load balancer, so the node ports of the same Service still take any address.
    it('admits its source ranges, if the load balancer supports them, while its node port admits any address', () => {
      expect(serviceWaysIn(withService(webLoadBalancer({ loadBalancerSourceRanges: ['10.0.0.0/8', '192.168.0.0/16'] })), CLUSTER_DOMAIN)).toStrictEqual([
        loadBalancerWay({ from: ['10.0.0.0/8, 192.168.0.0/16, if the load balancer supports source ranges'] }),
        nodePortWay(),
      ]);
    });

    it('is the load balancer way alone where none of its ports has a node port', () => {
      expect(serviceWaysIn(withService(webLoadBalancer({ ports: [servicePort(443)] })), CLUSTER_DOMAIN)).toStrictEqual([loadBalancerWay()]);
    });
  });

  describe('a NodePort Service', () => {
    it("opens its node port on every node's address", () => {
      const prometheus = serviceOf('istio-system', 'prometheus-nodeport', { app: 'prometheus' }, { type: 'NodePort', ports: [servicePort(9090, { nodePort: 30090 })] });
      expect(serviceWaysIn(withService(prometheus), CLUSTER_DOMAIN)).toStrictEqual([
        wayIn(
          { kind: 'node-port', id: 'node-port/istio-system/prometheus-nodeport', namespace: 'istio-system', object: 'Service istio-system / prometheus-nodeport' },
          { address: ["every node's address, port 30090"], ports: ['TCP 30090'], from: ['any address'], behind: [behindOf('istio-system/Deployment/prometheus')] },
        ),
      ]);
    });

    // With the traffic policy Local a node answers on the node port only where one of the Service's pods runs on it.
    it('opens its node port only on the nodes that run one of its pods where its traffic policy is Local', () => {
      const local = serviceOf('shop', 'web', { app: 'web' }, { type: 'NodePort', ports: [servicePort(80, { nodePort: 30080 })], externalTrafficPolicy: 'Local' });
      expect(serviceWaysIn(withService(local), CLUSTER_DOMAIN)).toStrictEqual([
        nodePortWay({ address: ['the address of each node that runs one of its pods, port 30080'], ports: ['TCP 30080'] }),
      ]);
    });
  });

  // Kubernetes lets a TCP and a UDP port of one Service share a node port, as a DNS Service does: one address takes both.
  describe('a NodePort Service with two ports', () => {
    const dnsCluster = (udpNodePort: number) =>
      exposureResources({
        namespaces: [namespaceOf('kube-system')],
        pods: [workloadPod('kube-system', 'coredns')],
        services: [
          serviceOf('kube-system', 'dns', { app: 'coredns' }, { type: 'NodePort', ports: [servicePort(53, { protocol: 'UDP', nodePort: udpNodePort }), servicePort(53, { nodePort: 30053 })] }),
        ],
      });
    const dnsWay = (over: Partial<WayIn>) =>
      wayIn({ kind: 'node-port', id: 'node-port/kube-system/dns', namespace: 'kube-system', object: 'Service kube-system / dns' }, { from: ['any address'], behind: [behindOf('kube-system/Deployment/coredns')], ...over });

    it('writes one address line for the node port its two ports share', () => {
      expect(serviceWaysIn(dnsCluster(30053), CLUSTER_DOMAIN)).toStrictEqual([dnsWay({ address: ["every node's address, port 30053"], ports: ['UDP 30053', 'TCP 30053'] })]);
    });

    it('writes an address line for each of two node ports', () => {
      expect(serviceWaysIn(dnsCluster(30054), CLUSTER_DOMAIN)).toStrictEqual([
        dnsWay({ address: ["every node's address, port 30054", "every node's address, port 30053"], ports: ['UDP 30054', 'TCP 30053'] }),
      ]);
    });
  });

  describe('a ClusterIP Service', () => {
    it('is an external IP way for each Service that lists external IPs', () => {
      const external = serviceOf('shop', 'web-external', { app: 'web' }, { ports: [servicePort(8080)], externalIPs: ['203.0.113.10'] });
      expect(serviceWaysIn(withService(external), CLUSTER_DOMAIN)).toStrictEqual([
        wayIn(
          { kind: 'external-ip', id: 'external-ip/shop/web-external', namespace: 'shop', object: 'Service shop / web-external' },
          { address: ['203.0.113.10, public address'], ports: ['TCP 8080'], from: ['any address'], behind: WEB },
        ),
      ]);
    });

    it('is no way in without external IPs', () => {
      expect(serviceWaysIn(withService(serviceOf('shop', 'web', { app: 'web' }, { ports: [servicePort(8080)] })), CLUSTER_DOMAIN)).toStrictEqual([]);
    });
  });

  // The line saying Services could not be read belongs to the cluster's whole list of ways in, not to this one.
  it('gives no way where the role may not read Services', () => {
    const r = exposureResources({ namespaces: [namespaceOf('shop')], pods: [workloadPod('shop', 'web')], readErrors: refused('services') });
    expect(serviceWaysIn(r, CLUSTER_DOMAIN)).toStrictEqual([]);
  });
});
