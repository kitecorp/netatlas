// network.ts is this file's first import of the modules that translate network policies, as it is for any module a
// bundler loads before cilium.ts and netpol.ts: what they share must be there whichever of them loads first. Keep this
// import first; the order is what the file tests.
import { evaluateNetwork, networkEvaluator } from './network';
import { describe, expect, it } from 'vitest';
import { CILIUM, classIn, cnp, withCilium } from './fixtures/cilium';
import { app } from './fixtures/shop';
import { formatPorts } from './ports';

describe('the network policies when network.ts loads first', () => {
  // A rule with ports and no peer lets every peer in on those ports.
  it('lets every caller into client on the ports of a Cilium rule that names no peer', () => {
    const r = withCilium(CILIUM, cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ toPorts: [{ ports: [{ port: '8080', protocol: 'TCP' }] }] }] } }));
    const e = networkEvaluator(r), fromRecommender = e.ingress(classIn(r, 'shop/client'), classIn(r, 'shop/recommender'));
    expect({
      fromRecommender: { ports: formatPorts(fromRecommender.ports), maybe: formatPorts(fromRecommender.maybe) },
      anyPeer: evaluateNetwork(r).anyPeer.map((m) => ({ workload: m.workload, side: m.side, ports: formatPorts(m.ports), via: m.via.map((p) => p.name) })),
    }).toStrictEqual({
      fromRecommender: { ports: 'TCP 8080', maybe: '' },
      anyPeer: [{ workload: 'shop/Deployment/client', side: 'ingress', ports: 'TCP 8080', via: ['client-in'] }],
    });
  });
});
