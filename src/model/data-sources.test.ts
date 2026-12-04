import { expect, it } from 'vitest';
import { dataSourceLines } from './data-sources';

const KUBESCAPE = { live: false, label: 'Kubescape, 1 of 2' };

// The Kubernetes API comes first, live while any cluster answers. Prometheus has a line only where a cluster names
// one, and Kubescape always has its line.
it('lists the Kubernetes API, then Prometheus, then Kubescape, each live while any of its sources answers', () => {
  expect(dataSourceLines(2, 2, { live: true, label: 'Prometheus, 1 of 1' }, KUBESCAPE)).toStrictEqual([
    { label: 'Kubernetes API, 2 of 2', live: true },
    { label: 'Prometheus, 1 of 1', live: true },
    { label: 'Kubescape, 1 of 2', live: false },
  ]);
});

it('leaves Prometheus out where no cluster names one, and shows the Kubernetes API not live while no cluster answers', () => {
  expect(dataSourceLines(0, 2, undefined, KUBESCAPE)).toStrictEqual([
    { label: 'Kubernetes API, 0 of 2', live: false },
    { label: 'Kubescape, 1 of 2', live: false },
  ]);
});
