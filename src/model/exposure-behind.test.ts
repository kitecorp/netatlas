import { describe, expect, it } from 'vitest';
import { serviceBehind } from './exposure-behind';
import type { Behind } from './exposure-types';
import { exposureResources, namespaceOf, refused, serviceOf, sliceOf, workloadPod } from './fixtures/exposure';
import { aliasOf, CLUSTER_DOMAIN } from './fixtures/exposure-gateway-cases';
import type { ServiceInfo } from './types';

const NAMESPACES = [namespaceOf('shop'), namespaceOf('payments')];

describe('serviceBehind', () => {
  it('names the workload whose pods the selector selects, once for its two pods', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'web', { app: 'web' })],
      pods: [workloadPod('shop', 'web', { name: 'web-7c9d8f6b5-k2m4x' }), workloadPod('shop', 'web', { name: 'web-7c9d8f6b5-p8q2z' })],
    });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [{ id: 'shop/Deployment/web', sure: true }], notes: [], anyWorkload: false });
  });

  // A Service without a selector reaches only the pods its EndpointSlices name, and a slice may name a pod of another namespace.
  it('names the workload of a pod that an EndpointSlice of a Service without a selector names', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'payments-api', {})],
      pods: [workloadPod('payments', 'api', { name: 'api-1' })],
      endpointSlices: [sliceOf('shop', 'payments-api-x7k2p', 'payments-api', [{ namespace: 'payments', name: 'api-1' }])],
    });
    expect(serviceBehind(r, 'shop', 'payments-api', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [{ id: 'payments/Deployment/api', sure: true }], notes: [], anyWorkload: false });
  });

  it('says a Service that does not exist leads to no workload', () => {
    const r = exposureResources({ namespaces: NAMESPACES, services: [serviceOf('shop', 'web', { app: 'web' })], pods: [workloadPod('shop', 'web')] });
    expect(serviceBehind(r, 'shop', 'gone', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [], notes: ['no workload: Service shop / gone does not exist'], anyWorkload: false });
  });

  // An ExternalName Service is an alias: a call to it goes to whatever its host resolves to. netatlas follows an alias
  // of a Service of this cluster, written as the cluster's DNS names it, one step; any other host it does not resolve.
  describe('an ExternalName Service', () => {
    /** The cluster with the Service backend/web of Deployment web, the alias shop/alias of `host`, and `more` Services. */
    const aliasCluster = (host: string, ...more: readonly ServiceInfo[]) =>
      exposureResources({
        namespaces: [...NAMESPACES, namespaceOf('backend')],
        services: [serviceOf('backend', 'web', { app: 'web' }), aliasOf('shop', 'alias', host), ...more],
        pods: [workloadPod('backend', 'web')],
      });
    const WEB: Behind = { workloads: [{ id: 'backend/Deployment/web', sure: true }], notes: [], anyWorkload: false };
    const unresolved = (host: string): Behind => ({
      workloads: [],
      notes: [`cannot tell: Service shop / alias is an alias of ${host} (type ExternalName), which netatlas does not resolve`],
      anyWorkload: true,
    });

    it.each<[string, string]>([
      ['with the namespace and svc', 'web.backend.svc'],
      ['with the cluster domain', 'web.backend.svc.cluster.local'],
      ['in upper case with a final dot', 'WEB.Backend.SVC.Cluster.Local.'],
    ])('leads to the workloads of the Service it names %s', (_case, host) => {
      expect(serviceBehind(aliasCluster(host), 'shop', 'alias', CLUSTER_DOMAIN)).toStrictEqual(WEB);
    });

    it('reads the cluster domain it is given', () => {
      expect(serviceBehind(aliasCluster('web.backend.svc.corp.internal'), 'shop', 'alias', 'corp.internal')).toStrictEqual(WEB);
    });

    it('does not follow a host under another cluster domain than the one it is given', () => {
      expect(serviceBehind(aliasCluster('web.backend.svc.cluster.local'), 'shop', 'alias', 'corp.internal')).toStrictEqual(unresolved('web.backend.svc.cluster.local'));
    });

    it('says an alias of a Service that does not exist leads to no workload', () => {
      expect(serviceBehind(aliasCluster('gone.backend.svc.cluster.local'), 'shop', 'alias', CLUSTER_DOMAIN)).toStrictEqual<Behind>({
        workloads: [],
        notes: ['no workload: Service shop / alias is an alias of Service backend / gone, which does not exist'],
        anyWorkload: false,
      });
    });

    // Following one step only keeps a loop of aliases from running forever; where the second step leads is not known.
    it('cannot tell where an alias of an alias leads', () => {
      const r = aliasCluster('hop.backend.svc.cluster.local', aliasOf('backend', 'hop', 'web.backend.svc.cluster.local'));
      expect(serviceBehind(r, 'shop', 'alias', CLUSTER_DOMAIN)).toStrictEqual(unresolved('hop.backend.svc.cluster.local'));
    });

    it.each<[string, string]>([
      ['a host outside the cluster', 'db.example.com'],
      ['a single label', 'web'],
    ])('cannot tell where an alias of %s leads', (_case, host) => {
      expect(serviceBehind(aliasCluster(host), 'shop', 'alias', CLUSTER_DOMAIN)).toStrictEqual(unresolved(host));
    });
  });

  // An endpoint of a slice may give a pod's address without naming the pod, as a slice an operator writes does; a call to
  // that address still reaches the pod.
  describe('a Service without a selector whose slice gives an address and names no pod', () => {
    const pgCluster = (sliceAddress: string) =>
      exposureResources({
        namespaces: [namespaceOf('db')],
        services: [serviceOf('db', 'pg-primary', {})],
        pods: [workloadPod('db', 'pg', { workload: { kind: 'StatefulSet', name: 'pg' }, name: 'pg-0', ips: ['10.244.1.7'] })],
        endpointSlices: [sliceOf('db', 'pg-primary-1', 'pg-primary', [], { addresses: [sliceAddress] })],
      });

    it('names the workload of the pod that holds the address', () => {
      expect(serviceBehind(pgCluster('10.244.1.7'), 'db', 'pg-primary', CLUSTER_DOMAIN)).toStrictEqual<Behind>({
        workloads: [{ id: 'db/StatefulSet/pg', sure: true }],
        notes: [],
        anyWorkload: false,
      });
    });

    it('says no running pod where no pod holds the address', () => {
      expect(serviceBehind(pgCluster('10.244.1.8'), 'db', 'pg-primary', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [], notes: ['no running pod'], anyWorkload: false });
    });
  });

  // A slice belongs to the Service of its name in its own namespace, so a Service of the same name elsewhere is not its own.
  // kube-proxy sends a Service's calls to every endpoint of the slices labelled with its name, selector or not.
  it('names the workload of a pod at an address its slice gives, where its selector does not select that pod', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'web', { app: 'web' })],
      pods: [workloadPod('shop', 'web', { name: 'web-1' }), workloadPod('shop', 'batch', { name: 'batch-0', ips: ['10.244.2.9'] })],
      endpointSlices: [sliceOf('shop', 'web-manual', 'web', [], { addresses: ['10.244.2.9'] })],
    });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({
      workloads: [
        { id: 'shop/Deployment/batch', sure: true },
        { id: 'shop/Deployment/web', sure: true },
      ],
      notes: [],
      anyWorkload: false,
    });
  });

  // Pods on the host network share their node's address, and which of them takes a call depends on its port.
  it('is sure of neither workload where two pods of two workloads hold the address its slice gives', () => {
    const onNode = { hostNetwork: true, ips: ['172.18.0.3'] };
    const r = exposureResources({
      namespaces: [namespaceOf('monitoring')],
      services: [serviceOf('monitoring', 'node-metrics', {})],
      pods: [
        workloadPod('monitoring', 'node-exporter', { name: 'node-exporter-x2k4p', workload: { kind: 'DaemonSet', name: 'node-exporter' }, ...onNode }),
        workloadPod('monitoring', 'log-agent', { name: 'log-agent-m7q9z', workload: { kind: 'DaemonSet', name: 'log-agent' }, ...onNode }),
      ],
      endpointSlices: [sliceOf('monitoring', 'node-metrics-1', 'node-metrics', [], { addresses: ['172.18.0.3'] })],
    });
    expect(serviceBehind(r, 'monitoring', 'node-metrics', CLUSTER_DOMAIN)).toStrictEqual<Behind>({
      workloads: [
        { id: 'monitoring/DaemonSet/log-agent', sure: false },
        { id: 'monitoring/DaemonSet/node-exporter', sure: false },
      ],
      notes: [],
      anyWorkload: false,
    });
  });

  // An endpoint that names no pod carries no readiness netatlas reads, so the pod reached through it may be ready.
  it('does not say none of its pods is ready where a pod is reached through an endpoint that names no pod', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'web', { app: 'web' })],
      pods: [workloadPod('shop', 'web', { name: 'web-1' }), workloadPod('shop', 'batch', { name: 'batch-0', ips: ['10.244.2.9'] })],
      endpointSlices: [sliceOf('shop', 'web-x7k2p', 'web', [{ namespace: 'shop', name: 'web-1', ready: false }], { addresses: ['10.244.2.9'] })],
    });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({
      workloads: [
        { id: 'shop/Deployment/batch', sure: true },
        { id: 'shop/Deployment/web', sure: true },
      ],
      notes: [],
      anyWorkload: false,
    });
  });

  it('reads only the slices of its own namespace where another namespace has a Service of the same name', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'api', {}), serviceOf('payments', 'api', {})],
      pods: [workloadPod('shop', 'api', { name: 'api-1' }), workloadPod('payments', 'ledger', { name: 'ledger-1' })],
      endpointSlices: [sliceOf('shop', 'api-x7k2p', 'api', [{ namespace: 'shop', name: 'api-1' }]), sliceOf('payments', 'api-q4m8z', 'api', [{ namespace: 'payments', name: 'ledger-1' }])],
    });
    expect(serviceBehind(r, 'shop', 'api', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [{ id: 'shop/Deployment/api', sure: true }], notes: [], anyWorkload: false });
  });

  // A selector reaches pods of the Service's own namespace only, so a pod labelled alike in another namespace is not behind it.
  it('says no running pod where the selector selects no pod of its namespace', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'web', { app: 'web' })],
      pods: [workloadPod('shop', 'cart'), workloadPod('payments', 'web')],
    });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [], notes: ['no running pod'], anyWorkload: false });
  });

  // Kubernetes leaves a pod that is not ready out of a Service's endpoints; that is all netatlas can say, never that requests fail.
  it('names the workload and says none of its pods is ready where its slice lists its only pod as not ready', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'web', { app: 'web' })],
      pods: [workloadPod('shop', 'web', { name: 'web-1' })],
      endpointSlices: [sliceOf('shop', 'web-x7k2p', 'web', [{ namespace: 'shop', name: 'web-1', ready: false }])],
    });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [{ id: 'shop/Deployment/web', sure: true }], notes: ['none of its pods is ready'], anyWorkload: false });
  });

  it('cannot tell where the role may not read Services', () => {
    const r = exposureResources({ namespaces: NAMESPACES, pods: [workloadPod('shop', 'web')], readErrors: refused('services') });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [], notes: ["cannot tell: netatlas's role may not read Services"], anyWorkload: true });
  });

  it('cannot tell where a Service without a selector needs EndpointSlices the role may not read', () => {
    const r = exposureResources({
      namespaces: NAMESPACES,
      services: [serviceOf('shop', 'payments-api', {})],
      pods: [workloadPod('payments', 'api', { name: 'api-1' })],
      readErrors: refused('endpointslices'),
    });
    expect(serviceBehind(r, 'shop', 'payments-api', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [], notes: ["cannot tell: netatlas's role may not read EndpointSlices"], anyWorkload: true });
  });

  it('cannot tell where the role may not read Pods', () => {
    const r = exposureResources({ namespaces: NAMESPACES, services: [serviceOf('shop', 'web', { app: 'web' })], readErrors: refused('pods') });
    expect(serviceBehind(r, 'shop', 'web', CLUSTER_DOMAIN)).toStrictEqual<Behind>({ workloads: [], notes: ["cannot tell: netatlas's role may not read Pods"], anyWorkload: true });
  });
});
