import { describe, expect, test } from 'vitest';
import { tokenDestination } from './token-destination';

describe('tokenDestination', () => {
  // A token of the person's own goes to the API server of the cluster's login: the address of a cluster listed in
  // values or added on the page, or the cluster netatlas runs in, whose address is the pod's own. A cluster added on
  // the page says so as well, since anyone signed in may remove it and add another server under its name. Each cluster
  // holds only the fields of the registry's entry that the sentence reads; the page passes the sentence, never the login.
  test.each<[string, { name: string; server?: string; login: { type: string } }, string]>([
    ['a cluster listed in values with a token', { name: 'atlas-b', server: 'https://172.18.0.3:6443', login: { type: 'token' } }, 'Your token goes to https://172.18.0.3:6443.'],
    ['an EKS cluster', { name: 'prod-eu', server: 'https://x.eks.amazonaws.com', login: { type: 'eks' } }, 'Your token goes to https://x.eks.amazonaws.com.'],
    [
      'a cluster added on the page',
      { name: 'atlas-b-added', server: 'https://172.18.0.3:6443', login: { type: 'added' } },
      'Your token goes to https://172.18.0.3:6443. atlas-b-added was added on the page.',
    ],
    ['the cluster netatlas runs in', { name: 'atlas-a', login: { type: 'inCluster' } }, 'Your token goes to the API server of the cluster netatlas runs in.'],
  ])('names where the token goes for %s', (_name, cluster, expected) => {
    expect(tokenDestination(cluster)).toBe(expected);
  });
});
