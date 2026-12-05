import { describe, expect, it } from 'vitest';
import { exportedTo, hostsMatch } from './istio-hosts';

// Istio matches a Gateway's server hosts and a VirtualService's hosts both ways: either may be the wildcard. The rows are
// the examples of Istio's own host matching (pkg/config/host/name.go, Istio 1.32.0).
describe('hostsMatch', () => {
  it.each([
    ['foo.com', 'foo.com', true],
    ['foo.com', 'bar.com', false],
    ['*.com', 'foo.com', true],
    ['bar.com', '*.com', true],
    // A wildcard stands for at least one label, so `*.foo.com` never takes `foo.com` itself.
    ['*.foo.com', 'foo.com', false],
    ['*', 'foo.com', true],
    ['*', '*.com', true],
  ])('matches %s and %s: %s', (a, b, expected) => {
    expect(hostsMatch(a, b)).toBe(expected);
  });
});

describe('exportedTo', () => {
  it.each([
    ['no exportTo and no mesh default exports to every namespace', undefined, 'shop', 'istio-ingress', undefined, true],
    ['`.` does not export to another namespace', ['.'], 'shop', 'istio-ingress', undefined, false],
    ['`.` exports to its own namespace', ['.'], 'shop', 'shop', undefined, true],
    ['a namespace named exports to that namespace', ['istio-ingress'], 'shop', 'istio-ingress', undefined, true],
    ['`~` exports to no namespace, not even its own', ['~'], 'shop', 'shop', undefined, false],
    ["no exportTo takes the mesh's default", undefined, 'shop', 'istio-ingress', ['.'], false],
    ["an empty exportTo takes the mesh's default too", [], 'shop', 'edge', ['*'], true],
  ] as const)('%s', (_case, exportTo, own, namespace, meshDefault, expected) => {
    expect(exportedTo(exportTo, own, namespace, meshDefault)).toBe(expected);
  });
});
