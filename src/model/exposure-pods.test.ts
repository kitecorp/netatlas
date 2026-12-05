import { describe, expect, it } from 'vitest';
import { podWaysIn } from './exposure-pods';
import type { WayIn } from './exposure-types';
import { behindOf, exposureResources, namespaceOf, wayIn, workloadPod } from './fixtures/exposure';
import type { ClusterResources, PodInfo } from './types';

const withPods = (...pods: PodInfo[]): ClusterResources =>
  exposureResources({ namespaces: [namespaceOf('legacy'), namespaceOf('monitoring'), namespaceOf('kube-system')], pods });

const legacyClient = (hostIP?: string): PodInfo =>
  workloadPod('legacy', 'client', { name: 'client-6d9f7c', ports: [{ port: 8443, protocol: 'TCP', hostPort: 8443, ...(hostIP === undefined ? {} : { hostIP }) }] });

const legacyClientWay = (over: Partial<WayIn> = {}): WayIn =>
  wayIn(
    { kind: 'host-port', id: 'host-port/legacy/Deployment/client', namespace: 'legacy', object: 'Pod legacy / client-6d9f7c' },
    { address: ["its node's address, port 8443"], ports: ['TCP 8443'], from: ['any address'], behind: [behindOf('legacy/Deployment/client')], ...over },
  );

const daemonSetPod = (namespace: string, daemonSet: string, name: string, over: Partial<PodInfo> = {}): PodInfo =>
  workloadPod(namespace, daemonSet, { name, workload: { kind: 'DaemonSet', name: daemonSet }, ...over });

/** What names a way in and where it is, without who may connect and what is behind it, which these rows do not decide. */
const placeOf = (w: WayIn) => ({ kind: w.kind, id: w.id, object: w.object, address: w.address, ports: w.ports, hosts: w.hosts });

describe('podWaysIn', () => {
  describe('host ports', () => {
    it("opens a pod's host port on its node's address", () => {
      expect(podWaysIn(withPods(legacyClient()))).toStrictEqual([legacyClientWay()]);
    });

    it('is one way for the pods of one workload, on the address of each node that runs one of them', () => {
      const exporter = (name: string) => daemonSetPod('monitoring', 'exporter', name, { ports: [{ port: 9100, protocol: 'TCP', hostPort: 9100 }] });
      expect(podWaysIn(withPods(exporter('exporter-7xk2p'), exporter('exporter-m4q9z')))).toStrictEqual([
        wayIn(
          { kind: 'host-port', id: 'host-port/monitoring/DaemonSet/exporter', namespace: 'monitoring', object: '2 pods of DaemonSet monitoring / exporter' },
          {
            address: ['the address of each node that runs one of its pods, port 9100'],
            ports: ['TCP 9100'],
            from: ['any address'],
            behind: [behindOf('monitoring/DaemonSet/exporter')],
          },
        ),
      ]);
    });

    // A host port bound to one address of the node opens on that address alone.
    it('opens on the host address it is bound to', () => {
      expect(podWaysIn(withPods(legacyClient('10.1.2.3')))).toStrictEqual([legacyClientWay({ address: ['10.1.2.3, private address, port 8443'] })]);
    });
  });

  describe('host networking', () => {
    // Kubernetes sets the host port of each declared port of a pod on its node's network to the port itself, and such a pod
    // listens on its node's addresses on any port it opens, so its declared ports are not a host port way of their own.
    it("is one way on its node's address, with its declared ports and any other it listens on, and no host port way", () => {
      const kubeProxy = daemonSetPod('kube-system', 'kube-proxy', 'kube-proxy-7xk2p', { hostNetwork: true, ports: [{ port: 10249, protocol: 'TCP', hostPort: 10249 }] });
      expect(podWaysIn(withPods(kubeProxy)).map(placeOf)).toStrictEqual([
        {
          kind: 'host-network',
          id: 'host-network/kube-system/DaemonSet/kube-proxy',
          object: 'Pod kube-system / kube-proxy-7xk2p',
          address: ["its node's address"],
          ports: ['TCP 10249', 'and any other port it listens on'],
          hosts: [],
        },
      ]);
    });

    // A static pod is its own workload, as the kubelet runs it from a file on the node and no controller owns it.
    it('opens any port it listens on where a static pod declares none', () => {
      const apiServer = workloadPod('kube-system', 'kube-apiserver', {
        name: 'kube-apiserver-atlas-a-control-plane',
        workload: { kind: 'Pod', name: 'kube-apiserver-atlas-a-control-plane' },
        hostNetwork: true,
      });
      expect(podWaysIn(withPods(apiServer)).map(placeOf)).toStrictEqual([
        {
          kind: 'host-network',
          id: 'host-network/kube-system/Pod/kube-apiserver-atlas-a-control-plane',
          object: 'Pod kube-system / kube-apiserver-atlas-a-control-plane',
          address: ["its node's address"],
          ports: ['any port it listens on'],
          hosts: [],
        },
      ]);
    });
  });
});
