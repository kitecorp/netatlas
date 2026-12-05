import { describe, expect, it } from 'vitest';
import { withPods, workload } from './fixtures/access';
import { refused } from './fixtures/exposure';
import { SHOP } from './fixtures/shop';
import { runsAs, workloadsInGroup, workloadsRunningAs } from './runs-as';
import type { ClusterResources } from './types';

// Which accounts a workload's pods run as, read from the pods themselves: Kubernetes names the account in each pod's
// spec, so the Workloads list and a workload's page say it whether or not netatlas may read the Roles and bindings.

/** shop's rollout, whose new template runs as the account b while a pod of the old one still runs as a. */
const ROLLOUT: ClusterResources = withPods(SHOP, workload('shop', 'rollout', 'b'), workload('shop', 'rollout', 'a').map((p) => ({ ...p, name: 'rollout-7f8e9d6c5-r5t6y' })));

describe('the accounts a workload runs as', () => {
  it.each<[string, ClusterResources, string, readonly string[]]>([
    ['a Deployment whose pods run as recommender', SHOP, 'shop/Deployment/recommender', ['recommender']],
    ["a rollout of two templates, each running as its own account, sorted", ROLLOUT, 'shop/Deployment/rollout', ['a', 'b']],
    ['a workload of two pods that run as one account, named once', SHOP, 'shop/Deployment/cart', ['cart']],
    ['a workload the cluster does not hold', SHOP, 'shop/Deployment/gone', []],
  ])('%s', (_case, r, id, expected) => {
    expect(runsAs(r, id)).toStrictEqual(expected);
  });

  // RBAC objects are another source: refusing them changes nothing the pods say.
  it('are read from the pods while the Roles and bindings are refused', () => {
    expect(runsAs({ ...SHOP, readErrors: refused('roles', 'rolebindings', 'clusterroles', 'clusterrolebindings') }, 'shop/Deployment/recommender')).toStrictEqual(['recommender']);
  });
});

describe('the workloads that run as an account', () => {
  const SHARED = withPods(SHOP, workload('shop', 'worker', 'recommender'), workload('payments', 'recommender', 'recommender'));

  // An account is one per namespace and name, so payments' recommender is another account.
  it('are every workload whose pods run as it in its namespace, by id', () => {
    expect(workloadsRunningAs(SHARED, 'shop', 'recommender')).toStrictEqual(['shop/Deployment/recommender', 'shop/Deployment/worker']);
  });

  it('are none for an account no pod runs as', () => {
    expect(workloadsRunningAs(SHOP, 'shop', 'nobody')).toStrictEqual([]);
  });

  it('count a rollout that runs as it in part', () => {
    expect([workloadsRunningAs(ROLLOUT, 'shop', 'a'), workloadsRunningAs(ROLLOUT, 'shop', 'b')]).toStrictEqual([['shop/Deployment/rollout'], ['shop/Deployment/rollout']]);
  });
});

describe('the workloads that run as a member of a group Kubernetes makes', () => {
  // SHOP's seven workloads and five more: shop then runs five.
  const TWELVE = withPods(
    SHOP,
    workload('shop', 'deployer'),
    workload('shop', 'web'),
    workload('billing', 'migrate'),
    workload('access-example', 'wide-client', 'wide'),
    workload('access-example', 'unbound-client', 'unbound'),
  );

  // Every pod runs as an account, and every account is a member of these groups: a count, never a list.
  it.each<[string, string, ClusterResources, number | null]>([
    ['every service account', 'system:serviceaccounts', TWELVE, 12],
    ['the service accounts of shop', 'system:serviceaccounts:shop', TWELVE, 5],
    ['the service accounts of a namespace no workload runs in', 'system:serviceaccounts:empty', TWELVE, 0],
    ['every signed-in user and every service account', 'system:authenticated', TWELVE, 12],
    // Without the pods netatlas cannot tell how many workloads there are, which is never 0.
    ['every service account, while the pods were not read', 'system:serviceaccounts', { ...TWELVE, readErrors: refused('pods') }, null],
    ['the service accounts of shop, while the pods were not read', 'system:serviceaccounts:shop', { ...TWELVE, readErrors: refused('pods') }, null],
  ])('%s', (_case, name, r, expected) => {
    expect(workloadsInGroup(r, name)).toBe(expected);
  });
});
