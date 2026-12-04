import { test } from '@playwright/test';
import { ANSWERED, DROPPED, expectCall, expectServing, LEGACY_CLIENT, OUTSIDE, REFUSED_BY_PROXY, SHOP_CART, SHOP_CLIENT, SHOP_FRONTEND, SHOP_PAYMENTS } from './calls';

// What Cilium itself does with each call the journey holds netatlas to, before any page is read. When the cilium job
// fails, read this file's results first: a row here that fails says the cluster or its policies are not what the
// journey assumes (e2e/cilium/policies.template.yaml), and the page rows that follow it then prove nothing.

test('shop / frontend calls shop / cart on TCP 8080, and Cilium lets it through', async () => {
  await expectCall({ from: SHOP_FRONTEND, to: SHOP_CART, method: 'GET' }, ANSWERED);
});

// cart-allow, a NetworkPolicy, lets the namespace legacy in and legacy-out lets the call out, but the cluster-wide
// refuse-legacy-to-cart denies it, and in Cilium a deny wins over any allow.
test('legacy / client calls shop / cart on TCP 8080, and Cilium drops it, since a deny wins over the NetworkPolicy that lets legacy in', async () => {
  await expectCall({ from: LEGACY_CLIENT, to: SHOP_CART, method: 'GET' }, DROPPED);
});

test('shop / client calls shop / cart on TCP 8080, and Cilium drops it', async () => {
  await expectCall({ from: SHOP_CLIENT, to: SHOP_CART, method: 'GET' }, DROPPED);
});

// frontend-l7 lets client in on 8080 for GET / alone, which Cilium's proxy decides request by request.
test("shop / client's GET of / on shop / frontend, TCP 8080, gets through Cilium's proxy", async () => {
  await expectCall({ from: SHOP_CLIENT, to: SHOP_FRONTEND, method: 'GET' }, ANSWERED);
});

test("shop / client's POST to / on shop / frontend, TCP 8080, is refused by Cilium's proxy with status 403", async () => {
  await expectCall({ from: SHOP_CLIENT, to: SHOP_FRONTEND, method: 'POST' }, REFUSED_BY_PROXY);
});

// No policy lets any pod call payments, so no call in the cluster can show its server is up. The call it makes to itself
// on 127.0.0.1 never leaves its pod, where no policy reaches, so it shows that: a call to payments that gets no answer
// below was dropped by a policy, not by a server that is down.
test('shop / payments answers a call from inside its own pod, which no policy reaches', async () => {
  await expectServing(SHOP_PAYMENTS);
});

// payments-deny-only only denies frontend, yet a deny selects payments as an allow does, which puts its ingress in
// default deny: it is closed to every caller no policy allows. No policy restricts cart's egress, so only payments'
// ingress can drop cart's call.
test("shop / cart calls shop / payments on TCP 8080, and Cilium drops it, since a deny alone closes payments' ingress", async () => {
  await expectCall({ from: SHOP_CART, to: SHOP_PAYMENTS, method: 'GET' }, DROPPED);
});

// client-out does not let shop's client call payments.
test('shop / client calls shop / payments on TCP 8080, and Cilium drops it', async () => {
  await expectCall({ from: SHOP_CLIENT, to: SHOP_PAYMENTS, method: 'GET' }, DROPPED);
});

test('shop / frontend calls shop / payments on TCP 8080, and Cilium drops it, since a policy denies frontend there', async () => {
  await expectCall({ from: SHOP_FRONTEND, to: SHOP_PAYMENTS, method: 'GET' }, DROPPED);
});

// client-out lets client call the outside server's address alone, as a /32.
test('shop / client calls the server outside the cluster on TCP 8080, and Cilium lets it through', async () => {
  await expectCall({ from: SHOP_CLIENT, to: OUTSIDE, method: 'GET' }, ANSWERED);
});

// legacy-out lets legacy's client call anything outside the cluster on 8080, which Cilium calls world.
test('legacy / client calls the server outside the cluster on TCP 8080, and Cilium lets it through', async () => {
  await expectCall({ from: LEGACY_CLIENT, to: OUTSIDE, method: 'GET' }, ANSWERED);
});

// frontend-l7 lets in shop's client alone, and legacy-out does not name frontend either.
test("legacy / client calls shop / frontend on TCP 8080, and Cilium drops it, since frontend's ingress lets in shop's client alone", async () => {
  await expectCall({ from: LEGACY_CLIENT, to: SHOP_FRONTEND, method: 'GET' }, DROPPED);
});

// No policy restricts shop's client's ingress or cart's egress, so cart's call gets in: it shows shop's client serves
// and lets callers in, for the row after it.
test('shop / cart calls shop / client on TCP 8080, and Cilium lets it through', async () => {
  await expectCall({ from: SHOP_CART, to: SHOP_CLIENT, method: 'GET' }, ANSWERED);
});

// legacy-out's world is what is outside the cluster: it names no pod. shop's client lets any caller in, so only
// legacy's client's own egress can drop this call.
test("legacy / client calls shop / client on TCP 8080, and Cilium drops it, since the world legacy's client may call holds no pod", async () => {
  await expectCall({ from: LEGACY_CLIENT, to: SHOP_CLIENT, method: 'GET' }, DROPPED);
});
