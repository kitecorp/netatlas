import { describe, expect, it } from 'vitest';
import type { FlowEdge } from './flow';
import { startingView } from './map-view';

/** One line of each kind the Policy map draws, between two workloads or from the Internet; only its kind matters here. */
const POLICY: FlowEdge = { id: 'edge-0', source: 'shop/Deployment/frontend', target: 'shop/Deployment/cart', kind: 'networkpolicy', label: 'TCP 8080', ariaLabel: 'From frontend to cart, TCP 8080, allowed by a NetworkPolicy' };
const SEEN: FlowEdge = { id: 'edge-1', source: 'shop/Deployment/frontend', target: 'shop/Deployment/cart', kind: 'observed', mark: 'uncovered', label: 'TCP 8080', ariaLabel: 'From frontend to cart, Kubescape saw it, TCP 8080, covered by no policy' };
const WAY_IN: FlowEdge = { id: 'edge-2', source: 'outside', target: 'shop/Deployment/web', kind: 'ways-in', label: '203.0.113.10, public address', ariaLabel: 'From Internet to web, ways in from outside: 203.0.113.10, public address' };

describe('startingView', () => {
  // A map with no line is boxes in namespaces, which the Grid lists more densely; a remembered view always wins.
  it('starts in the Map when the map has a line and in the Grid when it has none, unless a view is remembered', () => {
    expect([startingView(undefined, [POLICY]), startingView(undefined, []), startingView('grid', [POLICY]), startingView('map', [])]).toStrictEqual(['map', 'grid', 'grid', 'map']);
  });

  // Which view a map opens in stays as it was before the Internet's lines to the ways in were drawn: those lines do not
  // count, and every line that counted before still does, the lines Kubescape saw among them.
  it.each<[string, readonly FlowEdge[], 'map' | 'grid']>([
    ['only lines from the Internet to what a way in reaches', [WAY_IN], 'grid'],
    ['a way-in line and a policy line', [WAY_IN, POLICY], 'map'],
    ['only lines Kubescape saw', [SEEN], 'map'],
  ])('starts a map with %s in the view it started in before', (_case, edges, expected) => {
    expect(startingView(undefined, edges)).toBe(expected);
  });
});
