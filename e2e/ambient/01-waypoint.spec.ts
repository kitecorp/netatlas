import { expect, test, type Locator, type Page } from '@playwright/test';
import { fortioCurl } from '../../test/fortio-curl';
import { applyObject, kubectl } from '../kind/kube';
import { drawnTextsOf } from '../kind/lines';

// What Istio does with a policy at a waypoint, asked of Istio itself, beside what netatlas's Policy map says of it.
// scripts/e2e/ambient.sh makes the cluster netatlas-ambient: the namespace shop in ambient mode and bound to the
// waypoint shop/waypoint, which takes service traffic only (Istio's default), and fortio's servers recommender,
// frontend and cart, each with a ServiceAccount of its own name; only recommender has a Service in shop. The namespace
// legacy, outside the mesh, holds recommender-legacy, a Service with no selector, whose EndpointSlice the last test
// makes. Each test puts its policies in place, waits until Istio answers each call as the test says, then reads the
// page. netatlas judges a call through the waypoint as Istio does, in two steps: the waypoint's policies with the
// caller's identity, then recommender's selector policies with the waypoint's.

const AMBIENT = 'kind-netatlas-ambient';
const SHOP = 'shop';

/** recommender's Service: a call to it from a pod in ambient mode passes the waypoint the Service uses. */
const SERVICE_URL = 'http://recommender.shop:8080/';

const LEGACY = 'legacy';
/** recommender-legacy's EndpointSlice, which the last test makes and the after-hook deletes. */
const LEGACY_SLICE = 'recommender-legacy-1';
/** recommender-legacy, in a namespace with no waypoint: a call to it goes to the pods its EndpointSlice names. */
const LEGACY_URL = 'http://recommender-legacy.legacy:8080/';

// Istio makes the waypoint's Deployment and its ServiceAccount for the Gateway waypoint, and names both after it ("A
// waypoint uses the service account named after its Gateway", https://istio.io/latest/docs/ambient/usage/waypoint/).
// The workload as Istio 1.32.0 in ambient mode made it on kind, in CI.
const WAYPOINT_WORKLOAD = 'shop / waypoint';
// The identity recommender's pods saw on calls through the waypoint, on kind with Istio 1.32.0 in ambient mode, in CI.
const WAYPOINT_IDENTITY = 'cluster.local/ns/shop/sa/waypoint';
/** frontend's line in recommender's panel when its calls through the waypoint get in: its workload, then the way in. */
const FRONTEND_THROUGH_WAYPOINT = 'shop / frontend (through waypoint shop / waypoint, to Service recommender)';

// An ALLOW policy attached to recommender's Service: only the waypoint the Service uses applies it, and it lets frontend
// in alone.
const RECOMMENDER_AT_SERVICE = {
  apiVersion: 'security.istio.io/v1',
  kind: 'AuthorizationPolicy',
  metadata: { name: 'recommender-at-service', namespace: SHOP },
  spec: {
    targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }],
    action: 'ALLOW',
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] }],
  },
};

// Istio's remedy for the calls that skip the waypoint ("Require traffic to traverse the waypoint", on the same page): an
// ALLOW policy with a selector, which ztunnel applies at recommender's pods, admitting the waypoint's identity alone.
const REQUIRE_WAYPOINT = {
  apiVersion: 'security.istio.io/v1',
  kind: 'AuthorizationPolicy',
  metadata: { name: 'require-waypoint', namespace: SHOP },
  spec: {
    selector: { matchLabels: { app: 'recommender' } },
    action: 'ALLOW',
    rules: [{ from: [{ source: { principals: [WAYPOINT_IDENTITY] } }] }],
  },
};

/** An answer as fortioCurl reads it: [HTTP status, why there was none]. */
type Answer = readonly [number, string];

const ANSWERED: Answer = [200, ''];
// The waypoint refuses a request its policy does not admit with 403 and the body "RBAC: access denied"
// (https://istio.io/latest/docs/ambient/getting-started/enforce-auth-policies/); fortio reads the status line, and gives
// no reason, since it connected.
// What fortio read when the waypoint refused, on kind with Istio 1.32.0 in ambient mode, in CI.
const WAYPOINT_REFUSAL: Answer = [403, ''];
// ztunnel refuses by resetting the connection: curl ends with exit code 56, a failure while receiving, on Istio's
// Layer 4 page (https://istio.io/latest/docs/ambient/usage/l4-policy/). The caller has connected by then, so fortio
// logs a read error and status -1, and no "Unable to connect" line, the only line fortioCurl takes a reason from.
// What fortio read when ztunnel refused, on kind with Istio 1.32.0 in ambient mode, in CI.
const ZTUNNEL_REFUSAL: Answer = [-1, ''];

/** How long Istio may take to answer as a test's policies say: istiod pushes a new policy to ztunnel and the waypoint a moment after the apply. */
const ISTIO_WAIT = 30_000;
/** How long recommender's box may take to show: the first test meets netatlas's first read of the cluster after its install. */
const FIRST_READ = 60_000;
/**
 * How long a page text may take to follow the policies: the reader's watch hands each event over at once, the store
 * makes its snapshot 250 ms after the first event of a burst (src/server/sources/direct.ts), and the page renders again
 * at most every 2 s (src/components/frame/LiveStatus.tsx); the rest is a bound against a hang.
 */
const PAGE_WAIT = 30_000;

/** Only recommender-at-service: the waypoint decides the calls to the Service, and nothing decides those to the pod. */
function atServiceAlone() {
  applyObject(AMBIENT, RECOMMENDER_AT_SERVICE);
  kubectl(AMBIENT, '--namespace', SHOP, 'delete', 'authorizationpolicy', 'require-waypoint', '--ignore-not-found');
}

/** recommender-at-service and Istio's remedy. */
function withRemedy() {
  applyObject(AMBIENT, RECOMMENDER_AT_SERVICE);
  applyObject(AMBIENT, REQUIRE_WAYPOINT);
}

/** recommender's one pod: its name, its UID and its address. */
function recommenderPod(): { name: string; uid: string; address: string } {
  const pods = kubectl(AMBIENT, '--namespace', SHOP, 'get', 'pods', '--selector', 'app=recommender', '--output', 'jsonpath={range .items[*]}{.metadata.name} {.metadata.uid} {.status.podIP}{"\\n"}{end}')
    .split('\n')
    .filter(Boolean);
  const [name, uid, address, ...rest] = pods[0]?.split(' ').filter(Boolean) ?? [];
  if (pods.length !== 1 || name === undefined || uid === undefined || address === undefined || rest.length) {
    throw new Error(`recommender in ${SHOP} should have one pod with an address, and has: ${pods.join('; ')}`);
  }
  return { name, uid, address };
}

/** The address of recommender's one pod: a call to it skips the waypoint, which takes service traffic only. */
const podUrl = (): string => `http://${recommenderPod().address}:8080/`;

/**
 * What a pod of the Deployment `from` gets from `url` (fortioCurl), or what fortio printed when it gave no status at
 * all: expect.poll calls this outside a try of its own, so a throw would end the wait at once without saying which call.
 */
function answer(from: string, url: string): Answer | string {
  try {
    return fortioCurl(AMBIENT, SHOP, `deployment/${from}`, url);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Waits until `from` gets `expected` from `url`. Soft, so that a wrong answer is reported and the test still reads
 * the page: one run then shows every answer and every text, and each failure names its call and the answer awaited.
 */
async function expectAnswer(from: string, url: string, expected: Answer, awaited: string) {
  await expect.soft.poll(() => answer(from, url), { message: `${from} to ${url} gets ${awaited}`, timeout: ISTIO_WAIT, intervals: [1_000] }).toStrictEqual(expected);
}

/** The Policy map of the cluster ambient, once recommender's box is on it, and that box. */
async function recommenderBox(page: Page): Promise<Locator> {
  await page.goto('/map/ambient');
  const box = page.getByRole('link', { name: /^recommender\b/ });
  await expect(box, "recommender's box on the Policy map of the cluster ambient").toBeVisible({ timeout: FIRST_READ });
  return box;
}

/** Each text a sighted person reads in the box once, in the order drawnTextsOf sorts them: the name, the line under it and the marks. */
const boxTexts = async (box: Locator) => (await drawnTextsOf(box)).map(([text]) => text);

/** recommender's side panel, opened from its box. */
async function recommenderPanel(page: Page, box: Locator): Promise<Locator> {
  await box.click();
  const panel = page.getByRole('complementary', { name: 'recommender' });
  await expect(panel.getByRole('heading', { name: 'recommender', exact: true })).toBeVisible();
  return panel;
}

test.afterAll(() => {
  kubectl(AMBIENT, '--namespace', SHOP, 'delete', 'authorizationpolicy', 'recommender-at-service', 'require-waypoint', '--ignore-not-found');
  // A rerun starts without the slice, as the cluster was made.
  kubectl(AMBIENT, '--namespace', LEGACY, 'delete', 'endpointslice', LEGACY_SLICE, '--ignore-not-found');
});

test("a call through the waypoint that its policy refuses: Istio refuses cart and lets frontend in, and the map draws frontend's line through the waypoint alone", async ({ page }) => {
  atServiceAlone();
  await expectAnswer('cart', SERVICE_URL, WAYPOINT_REFUSAL, "the waypoint's refusal, status 403");
  await expectAnswer('frontend', SERVICE_URL, ANSWERED, 'status 200');

  const panel = await recommenderPanel(page, await recommenderBox(page));
  // The waypoint's policy counts among recommender's policies, so this heading shows once the page has read it: the
  // event that also brings frontend's line through the waypoint.
  await expect(panel.getByRole('heading', { name: 'Selected by 1 policy', exact: true })).toBeVisible({ timeout: PAGE_WAIT });
  await expect
    .soft(panel.getByText(
      `Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, ${WAYPOINT_IDENTITY}.`,
      { exact: true },
    ))
    .toBeVisible({ timeout: PAGE_WAIT });
  // Through the waypoint recommender-at-service admits frontend alone, and no selector policy of recommender then
  // refuses the waypoint. Straight to the pod nothing decides the calls, so no line says who gets in that way. The
  // cluster has no NetworkPolicy, so the list holds Istio's lines alone.
  await expect
    .soft(panel.getByRole('region', { name: 'May call it', exact: true }).getByRole('listitem'))
    .toHaveText([`${FRONTEND_THROUGH_WAYPOINT}any request`], { timeout: PAGE_WAIT });
});

test('a call straight to the pod that nothing refuses: Istio lets cart in, and the box reads open except through its waypoint', async ({ page }) => {
  atServiceAlone();
  await expectAnswer('cart', podUrl(), ANSWERED, 'status 200');

  const box = await recommenderBox(page);
  await expect
    .soft.poll(() => boxTexts(box), { message: "recommender's box: one policy, and open to any caller not through its waypoint", timeout: PAGE_WAIT })
    .toStrictEqual(['1 pod · 1 policy', 'any caller not through its waypoint', 'may call anything', 'recommender']);
});

test("with Istio's remedy only the waypoint reaches the pod: ztunnel refuses cart there, the waypoint refuses cart and lets frontend in, and the map draws frontend's line through the waypoint and the waypoint's own", async ({ page }) => {
  withRemedy();
  await expectAnswer('cart', podUrl(), ZTUNNEL_REFUSAL, "ztunnel's refusal, a reset connection, status -1");
  await expectAnswer('frontend', SERVICE_URL, ANSWERED, 'status 200');
  await expectAnswer('cart', SERVICE_URL, WAYPOINT_REFUSAL, "the waypoint's refusal, status 403");

  const box = await recommenderBox(page);
  // require-waypoint admits the waypoint alone, so recommender is not open: the network still lets any caller through.
  await expect
    .soft.poll(() => boxTexts(box), { message: "recommender's box: two policies, and not open", timeout: PAGE_WAIT })
    .toStrictEqual(['1 pod · 2 policies', 'any caller on the network', 'may call anything', 'recommender']);
  const panel = await recommenderPanel(page, box);
  // require-waypoint admits the waypoint's identity, so recommender's own policies let the calls through it in, and the
  // line says nothing more.
  await expect
    .soft(panel.getByText('Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service.', { exact: true }))
    .toBeVisible({ timeout: PAGE_WAIT });
  // frontend gets in through the waypoint: recommender-at-service admits it, then require-waypoint admits the waypoint's
  // identity, which netatlas reads from the service account of the pods carrying the Gateway's name. The waypoint calls
  // recommender straight, with that identity, and its pod runs Istio's proxy outside ambient mode, so its line says no
  // way in. cart gets no line: it is refused both ways. Each line is sorted by its workload's id, frontend's first.
  await expect
    .soft(panel.getByRole('region', { name: 'May call it', exact: true }).getByRole('listitem'))
    .toHaveText([`${FRONTEND_THROUGH_WAYPOINT}any request`, `${WAYPOINT_WORKLOAD}any request`], { timeout: PAGE_WAIT });
});

test("a Service of another namespace with no selector, whose EndpointSlice names recommender's pod: Istio sends cart's calls straight past the waypoint, and the panel names that Service among the calls that skip it", async ({ page }) => {
  atServiceAlone();
  const pod = recommenderPod();
  // The slice names the pod with its UID: Istio 1.32.0 lists a Service among a pod's Services through an EndpointSlice
  // only when the endpoint's Pod targetRef carries that pod's UID (pilot/pkg/serviceregistry/ambient/workloads.go), and
  // ztunnel sends a call to the Service only to the pods listed so.
  applyObject(AMBIENT, {
    apiVersion: 'discovery.k8s.io/v1',
    kind: 'EndpointSlice',
    metadata: { name: LEGACY_SLICE, namespace: LEGACY, labels: { 'kubernetes.io/service-name': 'recommender-legacy' } },
    addressType: 'IPv4',
    ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
    endpoints: [{ addresses: [pod.address], targetRef: { kind: 'Pod', namespace: SHOP, name: pod.name, uid: pod.uid } }],
  });
  // Read from Istio's code at 1.32.0, not yet measured: recommender-legacy uses no waypoint, so ztunnel sends cart's
  // call to recommender's pod, where no policy decides it. The ambient job in CI confirms it.
  await expectAnswer('cart', LEGACY_URL, ANSWERED, 'status 200');
  await expectAnswer('cart', SERVICE_URL, WAYPOINT_REFUSAL, "the waypoint's refusal, status 403");

  const panel = await recommenderPanel(page, await recommenderBox(page));
  await expect
    .soft(panel.getByText(
      `Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls to its Service legacy / recommender-legacy, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, ${WAYPOINT_IDENTITY}.`,
      { exact: true },
    ))
    .toBeVisible({ timeout: PAGE_WAIT });
  // The sentence above shows once the page has read the slice. netatlas reads the pod the slice names, so it can tell
  // which way the calls take, and gives no reason why it cannot.
  await expect.soft(panel.getByText(/^netatlas cannot tell/)).toHaveCount(0);
});
