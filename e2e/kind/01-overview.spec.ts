import { expect, test } from '@playwright/test';
import { linesOf } from './lines';
import { WIDE } from './map';

// Each cluster runs the 6 shop workloads plus kind's own (coredns, kube-proxy, kindnet,
// local-path-provisioner and the 4 control-plane pods), and netatlas in atlas-a or istiod in atlas-b:
// 15 workloads. The shop's 5 NetworkPolicies select 5 of them. In atlas-a the chart's own NetworkPolicy,
// netatlas/netatlas, selects netatlas too, so atlas-a has 6 policies and 9 open workloads. atlas-b also runs
// the traffic namespace's client and server, Istio's sample Prometheus and Kubescape's storage, 19 workloads,
// and has the NetworkPolicies server-allow and storage (Kubescape's chart restricts who may call storage) and
// the 2 AuthorizationPolicies: 9 policies, with 12 open workloads, which no NetworkPolicy and no ALLOW
// AuthorizationPolicy restricts who may call. kind's own enforcer is not one netatlas names. atlas-a has no
// Kubescape; atlas-b's results (scripts/e2e/kubescape.sh) count 0 critical and 9 high vulnerabilities and
// 0 critical and 25 high failed controls in its workloads. The first Kubescape read can take up to 90 s.
const UPDATED = /^\d+ s ago$/;

test('the overview lists both clusters with their counts', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('row', { name: /^atlas-a/ }).getByRole('cell')).toHaveText(
    ['atlas-a', '1.37', '15', '6', '9', 'none found: policies may not be enforced', 'none', 'Kubescape is not installed', UPDATED],
    { timeout: 90_000 },
  );
  await expect(page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell')).toHaveText(
    ['atlas-b', '1.37', '19', '9', '12', 'none found: policies may not be enforced', 'sidecars', '0 · 9', '0 · 25', UPDATED],
    { timeout: 90_000 },
  );
  await expect(page.getByRole('navigation', { name: 'Views' })).toContainText('Kubernetes API, 2 of 2');
});

test('the overview says where policies may do nothing', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('region', { name: 'Policies not enforced' }).getByRole('listitem')).toHaveText([
    'atlas-a has 6 NetworkPolicies, but no enforcer was found, so they may do nothing.',
    'atlas-b has 7 NetworkPolicies, but no enforcer was found, so they may do nothing.',
  ]);
});

test('at 1440 by 900 every cluster name in the table is on one line', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/');
  // The other cells' texts share the table's width with the names, so the lines are counted once both rows hold their data.
  for (const cluster of [/^atlas-a/, /^atlas-b/]) {
    await expect(page.getByRole('row', { name: cluster }).getByRole('cell').last()).toHaveText(UPDATED, { timeout: 30_000 });
  }

  // A cluster's name is the one link in its row. The section's Add cluster link sits beside its heading, outside the
  // table, so only the links in the table's rows are read.
  expect(await linesOf(page.getByRole('region', { name: 'Clusters' }).getByRole('row').getByRole('link'))).toStrictEqual([
    ['atlas-a', 1],
    ['atlas-b', 1],
  ]);
});
