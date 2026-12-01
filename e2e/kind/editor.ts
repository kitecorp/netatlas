import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { kubectl } from './kube';

/** cart-allow in atlas-a's shop, which the editor journeys open. */
export const CART_ALLOW = '/policies/atlas-a/shop/networkpolicies/cart-allow';

// Playwright loads this file as CommonJS, so __dirname is this folder.
const SHOP_POLICIES = join(__dirname, '../manifests/network-policies.yaml');

/** The app labels cart-allow's ingress rules let in, in one cluster's shop, as kubectl prints them: `frontend` as up.sh leaves it. */
export const cartAllowIngress = (context: string): string =>
  kubectl(context, '--namespace', 'shop', 'get', 'networkpolicy', 'cart-allow', '-o', 'jsonpath={.spec.ingress[*].from[*].podSelector.matchLabels.app}');

/**
 * Puts cart-allow back in one cluster's shop as scripts/e2e/up.sh restores it: the changed policy goes, and the shop's
 * policies are applied again with up.sh's field manager. Applying the same policies again starts no pod, so none of
 * atlas-b's sidecars is kept from istiod.
 */
export function restoreCartAllow(context: string): void {
  kubectl(context, '--namespace', 'shop', 'delete', 'networkpolicy', 'cart-allow', '--ignore-not-found');
  kubectl(context, 'apply', '--server-side', '--force-conflicts', '--field-manager', 'netatlas-e2e', '-f', SHOP_POLICIES);
}

/** The line under the YAML pane's title that counts the changes. */
export const changesLine = (page: Page) => page.getByText(/^(No changes\. This is what the cluster has now\.|\d+ lines? changed, not saved)$/);

/** Adds a calls-in rule for the pods with these labels in the policy's own namespace, through Add rule and its form. */
export async function allowPodsIn(page: Page, labels: string, ports: string): Promise<void> {
  await page.getByRole('button', { name: 'Add rule: calls in from namespace shop' }).click();
  await page.getByRole('button', { name: /^Pods with labels/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Pods with labels' });
  await dialog.getByLabel('Pod labels').fill(labels);
  await dialog.getByLabel(/^Ports/).fill(ports);
  await dialog.getByRole('button', { name: 'Add rule' }).click();
  await expect(dialog).toHaveCount(0);
}
