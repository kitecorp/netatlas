import { expect, test, type Locator, type Page } from '@playwright/test';
import { near } from '../kind/frame';
import { lineCheckbox, linesDropdown, linesGroup, linesSummary, openLines, openSettled, WIDE } from '../kind/map';
import { ANSWERED, type Answer, type Call, DROPPED, expectCall, expectServing, LEGACY_CLIENT, OUTSIDE, outsideServerAddress, REFUSED_BY_PROXY, SHOP_CART, SHOP_CLIENT, SHOP_FRONTEND, SHOP_PAYMENTS } from './calls';

// What netatlas's pages say of the cluster netatlas-cilium, read as cilium, beside what Cilium itself does with each call
// (e2e/cilium/policies.template.yaml holds the policies, 00-calls.spec.ts the calls alone). Each test first waits until
// Cilium answers its calls as expected, so a page is only read once the policies are in force.
//
// A spoken label names a workload by its name alone where no other workload of the cluster has that name, and with its
// namespace where one does: the cluster runs a client in shop and one in legacy, so those two are named
// `shop / client` and `legacy / client`, and frontend, cart and payments by their names.
//
// The row of a ping frontend may send cart is pinned from what netatlas's model gives only: the calls here are fortio's,
// which makes no ICMP call, so the cluster never shows Cilium letting that ping through.

/** How long the first page read may wait: the first test meets netatlas's first read of the cluster after its install. */
const FIRST_READ = 60_000;
/**
 * How long a page text may take to follow what netatlas read: the store makes its snapshot 250 ms after the first event
 * of a burst (src/server/sources/direct.ts), and the page renders again at most every 2 s
 * (src/components/frame/LiveStatus.tsx); the rest is a bound against a hang.
 */
const PAGE_WAIT = 30_000;

const LAPTOP = { width: 1280, height: 800 };

const FRONTEND_TO_CART = { from: SHOP_FRONTEND, to: SHOP_CART, method: 'GET' } as const satisfies Call;
const LEGACY_TO_CART = { from: LEGACY_CLIENT, to: SHOP_CART, method: 'GET' } as const satisfies Call;

/** Waits until Cilium answers each call as expected, in the order given. */
async function expectCalls(calls: readonly (readonly [Call, Answer])[]): Promise<void> {
  for (const [call, answer] of calls) await expectCall(call, answer);
}

/**
 * The two calls that show both kinds of policy and the cluster-wide deny in force: frontend gets into cart, which a
 * Cilium policy and a NetworkPolicy both allow, and legacy's client does not, which the cluster-wide policy refuses.
 */
const policiesInForce = () =>
  expectCalls([
    [FRONTEND_TO_CART, ANSWERED],
    [LEGACY_TO_CART, DROPPED],
  ]);

const policyMap = (page: Page) => page.getByRole('application', { name: 'Policy map of cilium', exact: true });

/** A line of the map by its whole spoken label. */
const line = (page: Page, label: string) => policyMap(page).getByLabel(label, { exact: true });

/** Opens the Policy map of cilium at 1440 by 900, with `query` after its path, and waits until its script has drawn it. */
const openMap = (page: Page, query = '') => openSettled(page, `/map/cilium${query}`, WIDE);

/** A workload's panel, the drawer the address opens with `w=<namespace>/Deployment/<name>`. */
async function openPanel(page: Page, namespace: string, name: string) {
  await openMap(page, `?w=${namespace}/Deployment/${name}`);
  const panel = page.getByRole('complementary', { name, exact: true });
  await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible({ timeout: FIRST_READ });
  return panel;
}

/** The centre of an element's box on the page. */
async function centreOf(page: Page, label: string): Promise<{ readonly x: number; readonly y: number }> {
  const box = (await line(page, label).boundingBox()) ?? { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN };
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("frontend's call to cart, which a Cilium policy and a NetworkPolicy both allow, is drawn as two lines apart, and legacy's client, which the cluster-wide policy refuses, gets no line", async ({ page }) => {
  await expectCalls([
    [FRONTEND_TO_CART, ANSWERED],
    [LEGACY_TO_CART, DROPPED],
    [{ from: SHOP_CLIENT, to: SHOP_CART, method: 'GET' }, DROPPED],
  ]);

  await openMap(page);
  const cilium = 'From frontend to cart, TCP 8080, allowed by a Cilium policy';
  const networkPolicy = 'From frontend to cart, TCP 8080, allowed by a NetworkPolicy';
  await expect(line(page, cilium)).toBeVisible({ timeout: FIRST_READ });
  await expect(line(page, networkPolicy)).toBeVisible();
  // Two lines between the same two boxes are drawn apart, so a person sees both.
  const [a, b] = [await centreOf(page, cilium), await centreOf(page, networkPolicy)];
  expect.soft(Math.hypot(a.x - b.x, a.y - b.y), "the distance between the centres of frontend's two lines to cart").toBeGreaterThanOrEqual(8);
  // The lines above show the map has drawn cart's callers.
  await expect.soft(policyMap(page).getByLabel(/^From legacy \/ client to cart,/)).toHaveCount(0);
  await expect.soft(policyMap(page).getByLabel(/^From shop \/ client to cart,/)).toHaveCount(0);

  const panel = await openPanel(page, 'shop', 'cart');
  await expect
    .soft(panel.getByRole('region', { name: /^Selected by / }).getByRole('link', { name: /^refuse-legacy-to-cart/ }))
    .toHaveAttribute('href', '/policies/cilium/ciliumclusterwidenetworkpolicies/refuse-legacy-to-cart', { timeout: PAGE_WAIT });
});

// cart-in also lets frontend ping cart. A ping has no port, so the map draws no line for it and cart's panel lists it apart.
test("cart's panel lists frontend's ping as allowed with no port, not drawn on the map, and frontend's panel has no such group", async ({ page }) => {
  await expectCall(FRONTEND_TO_CART, ANSWERED);

  await openMap(page);
  await expect(line(page, 'From frontend to cart, TCP 8080, allowed by a Cilium policy')).toBeVisible({ timeout: FIRST_READ });
  await expect(line(page, 'From frontend to cart, TCP 8080, allowed by a NetworkPolicy')).toBeVisible();
  await expect.soft(policyMap(page).getByLabel(/^From frontend to cart,/)).toHaveCount(2);

  const cart = await openPanel(page, 'shop', 'cart');
  const noPort = cart.getByRole('region', { name: 'Allowed with no port', exact: true });
  await expect.soft(noPort.getByRole('listitem')).toHaveText(['From shop / frontend: ICMP type 8'], { timeout: PAGE_WAIT });
  await expect.soft(noPort.getByText('Not drawn on the map.', { exact: true })).toBeVisible();

  const frontend = await openPanel(page, 'shop', 'frontend');
  // client's line in shows the panel holds frontend's calls before the group's absence is read.
  await expect(frontend.getByRole('region', { name: 'May call it', exact: true }).getByRole('listitem').filter({ hasText: /^shop \/ client\b/ })).toHaveCount(1, { timeout: PAGE_WAIT });
  await expect.soft(frontend.getByRole('region', { name: 'Allowed with no port', exact: true })).toHaveCount(0);
});

test("client's GET of / on frontend and its POST, which Cilium's proxy refuses, are one line that depends on the request, and legacy's client, whom frontend's ingress keeps out, gets no line to frontend", async ({ page }) => {
  await expectCalls([
    [{ from: SHOP_CLIENT, to: SHOP_FRONTEND, method: 'GET' }, ANSWERED],
    [{ from: SHOP_CLIENT, to: SHOP_FRONTEND, method: 'POST' }, REFUSED_BY_PROXY],
    [{ from: LEGACY_CLIENT, to: SHOP_FRONTEND, method: 'GET' }, DROPPED],
  ]);

  await openMap(page);
  const toFrontend = line(page, 'From shop / client to frontend, TCP 8080, allowed by a Cilium policy, depends on the request');
  await expect(toFrontend).toBeVisible({ timeout: FIRST_READ });
  await expect.soft(policyMap(page).getByLabel(/^From shop \/ client to frontend,/)).toHaveCount(1);
  await expect.soft(policyMap(page).getByLabel(/^From legacy \/ client to frontend,/)).toHaveCount(0);
});

// payments' server is up, so each dropped call below was dropped by a policy. No pod of the cluster may call payments, so
// no answered call stands beside them: the call that shows the server is up is payments' own, inside its pod.
test("payments takes no call, from cart whose egress is open, from client, or from frontend whom a policy denies: no line reaches it, its panel lists no caller, and its box reads restricted both ways", async ({ page }) => {
  await expectServing(SHOP_PAYMENTS);
  await expectCalls([
    [{ from: SHOP_CART, to: SHOP_PAYMENTS, method: 'GET' }, DROPPED],
    [{ from: SHOP_CLIENT, to: SHOP_PAYMENTS, method: 'GET' }, DROPPED],
    [{ from: SHOP_FRONTEND, to: SHOP_PAYMENTS, method: 'GET' }, DROPPED],
  ]);

  await openMap(page);
  const box = policyMap(page).getByRole('link', { name: /^payments\b/ });
  await expect(box).toHaveAccessibleName(/restricted both ways/, { timeout: FIRST_READ });
  // frontend's lines to cart show the map has drawn the lines of the policies.
  await expect(line(page, 'From frontend to cart, TCP 8080, allowed by a Cilium policy')).toBeVisible({ timeout: PAGE_WAIT });
  await expect.soft(policyMap(page).getByLabel(/^From .+ to payments,/)).toHaveCount(0);

  const panel = await openPanel(page, 'shop', 'payments');
  const mayCallIt = panel.getByRole('region', { name: 'May call it', exact: true });
  await expect.soft(mayCallIt.getByText('None.', { exact: true })).toBeVisible({ timeout: PAGE_WAIT });
  await expect.soft(mayCallIt.getByRole('listitem')).toHaveCount(0);
});

test("the calls out of the cluster that Cilium lets through are lines to the Internet, and each client's panel names the rule's address or entity", async ({ page }) => {
  await expectCalls([
    [{ from: SHOP_CLIENT, to: OUTSIDE, method: 'GET' }, ANSWERED],
    [{ from: LEGACY_CLIENT, to: OUTSIDE, method: 'GET' }, ANSWERED],
  ]);

  await openMap(page);
  await expect(line(page, 'From shop / client to Internet, TCP 8080, allowed by a Cilium policy')).toBeVisible({ timeout: FIRST_READ });
  await expect.soft(line(page, 'From legacy / client to Internet, TCP 8080, allowed by a Cilium policy')).toBeVisible();

  // Each panel line is its peer, the note in brackets, then the ports: shop's client may call the outside server's
  // address alone, and legacy's client anything Cilium calls world.
  for (const [namespace, note] of [
    ['shop', `${outsideServerAddress()}/32`],
    ['legacy', 'world'],
  ] as const) {
    const panel = await openPanel(page, namespace, 'client');
    await expect
      .soft(panel.getByRole('region', { name: 'It may call', exact: true }).getByRole('listitem').filter({ hasText: /^Internet\b/ }))
      .toHaveText([`Internet (${note})TCP 8080`], { timeout: PAGE_WAIT });
  }
});

// legacy-out lets legacy's client call world, which is what lies outside the cluster and holds no pod. shop's client lets
// any caller in and answers cart, so only legacy's client's own egress drops its call there, and the map draws no line.
test("legacy's client, whose rule for outside the cluster names no pod, cannot call shop's client, which answers cart, and the map draws no line between them", async ({ page }) => {
  await expectCalls([
    [{ from: SHOP_CART, to: SHOP_CLIENT, method: 'GET' }, ANSWERED],
    [{ from: LEGACY_CLIENT, to: SHOP_CLIENT, method: 'GET' }, DROPPED],
  ]);

  await openMap(page);
  await expect(line(page, 'From legacy / client to Internet, TCP 8080, allowed by a Cilium policy')).toBeVisible({ timeout: FIRST_READ });
  await expect.soft(policyMap(page).getByLabel(/^From legacy \/ client to shop \/ client,/)).toHaveCount(0);
});

test('an address saved before Cilium lines existed draws no Cilium line, and the Lines summary says so', async ({ page }) => {
  await policiesInForce();

  await openMap(page, '?show=networkpolicy,istio,observed');
  await expect(line(page, 'From frontend to cart, TCP 8080, allowed by a NetworkPolicy')).toBeVisible({ timeout: FIRST_READ });
  await expect.soft(linesSummary(page)).toHaveText('Lines: 3 of 5');
  await expect.soft(policyMap(page).getByLabel(/allowed by a Cilium policy/)).toHaveCount(0);
  await openLines(page);
  await expect.soft(lineCheckbox(page, 'Cilium')).not.toBeChecked();
});

test('the Lines dropdown starts with Cilium lines on, lists the five kinds, and the legend says what a Cilium line means', async ({ page }) => {
  await policiesInForce();

  await openMap(page);
  await expect(line(page, 'From frontend to cart, TCP 8080, allowed by a Cilium policy')).toBeVisible({ timeout: FIRST_READ });
  await expect.soft(linesSummary(page)).toHaveText('Lines: 4 of 5');
  await expect.soft(page.getByText('a Cilium policy allows it', { exact: true })).toBeVisible();

  await openLines(page);
  const boxes = linesGroup(page).getByRole('checkbox');
  await expect(boxes).toHaveCount(5);
  for (const [i, name] of ['NetworkPolicy', 'Cilium', 'Istio', 'Kubescape saw', 'Ways in'].entries()) await expect.soft(boxes.nth(i)).toHaveAccessibleName(name);
  expect.soft(await Promise.all((await boxes.all()).map((box) => box.isChecked()))).toStrictEqual([true, true, true, false, true]);

  await lineCheckbox(page, 'Kubescape saw').click();
  await expect.soft(linesSummary(page)).toHaveText('Lines: 5 of 5');
  await expect.soft.poll(() => new URL(page.url()).searchParams.get('show')).toBe('networkpolicy,cilium,istio,observed,ways-in');
  await expect.soft(linesDropdown(page)).toHaveAttribute('open', '');
});

test("at 1280 by 800, in a cluster with Cilium's five kinds of line, the Namespaces and Lines summaries share a row with the Full screen button", async ({ page }) => {
  await policiesInForce();

  await openSettled(page, '/map/cilium', LAPTOP);
  await expect(linesSummary(page)).toHaveText('Lines: 4 of 5', { timeout: FIRST_READ });
  const top = async (target: Locator) => (await target.boundingBox())?.y ?? Number.NaN;
  const full = await top(page.getByRole('button', { name: 'Full screen', exact: true }));
  const namespaces = await top(page.locator('summary').filter({ hasText: /^Namespaces: / }));
  const lines = await top(linesSummary(page));

  expect([near(namespaces - full, 0, 4), near(lines - full, 0, 4)]).toStrictEqual([0, 0]);
});

// Two NetworkPolicies, cart-allow and the chart's own, and the seven Cilium policies of the template.
test("the Overview names Cilium as the cluster's enforcer, counts its nine policies, and finds nothing it cannot read", async ({ page }) => {
  await policiesInForce();

  await page.goto('/');
  const clusters = page.getByRole('region', { name: 'Clusters' });
  const headers = clusters.getByRole('columnheader');
  await expect(headers.nth(3)).toHaveText('Policies');
  await expect(headers.nth(5)).toHaveText('Policies enforced by');
  const cells = clusters.getByRole('row', { name: /^cilium / }).getByRole('cell');
  await expect(cells.nth(5)).toHaveText('Cilium', { timeout: FIRST_READ });
  await expect.soft(cells.nth(3)).toHaveText('9');
  // The enforcer cell above shows the Overview has read Cilium's kinds and settings.
  await expect.soft(page.getByRole('region', { name: 'Cannot read', exact: true })).toHaveCount(0);
});

test("the policy list names each policy's kind, the cluster-wide one as cluster-wide, and each Cilium policy's page shows its kind, where it applies and its YAML, not edited", async ({ page }) => {
  await policiesInForce();

  await page.goto('/policies/cilium');
  const list = page.getByRole('region', { name: 'cilium', exact: true });
  const rows = list.getByRole('row').filter({ has: page.getByRole('cell') });
  await expect(rows).toHaveCount(9, { timeout: FIRST_READ });
  // Each row as its policy, namespace and kind, in the list's order: by namespace, the cluster-wide one first, then by name.
  const read = await Promise.all((await rows.all()).map(async (row) => (await row.getByRole('cell').allInnerTexts()).slice(0, 3)));
  expect.soft(read).toStrictEqual([
    ['refuse-legacy-to-cart', 'cluster-wide', 'CiliumClusterwideNetworkPolicy'],
    ['legacy-out', 'legacy', 'CiliumNetworkPolicy'],
    ['netatlas', 'netatlas', 'NetworkPolicy'],
    ['cart-allow', 'shop', 'NetworkPolicy'],
    ['cart-in', 'shop', 'CiliumNetworkPolicy'],
    ['client-out', 'shop', 'CiliumNetworkPolicy'],
    ['frontend-l7', 'shop', 'CiliumNetworkPolicy'],
    ['payments-deny-only', 'shop', 'CiliumNetworkPolicy'],
    ['payments-out', 'shop', 'CiliumNetworkPolicy'],
  ]);

  for (const [name, path, kind] of [
    ['refuse-legacy-to-cart', '/policies/cilium/ciliumclusterwidenetworkpolicies/refuse-legacy-to-cart', 'CiliumClusterwideNetworkPolicy · cluster-wide'],
    ['frontend-l7', '/policies/cilium/shop/ciliumnetworkpolicies/frontend-l7', 'CiliumNetworkPolicy · namespace shop'],
  ] as const) {
    await page.goto('/policies/cilium');
    await list.getByRole('link', { name, exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await expect.soft(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
    await expect.soft(page.getByText(kind, { exact: true })).toBeVisible();
    await expect.soft(page.getByText('Shown, not edited here.', { exact: true })).toBeVisible();
  }
});
