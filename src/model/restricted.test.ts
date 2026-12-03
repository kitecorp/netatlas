import { describe, expect, it } from 'vitest';
import { restrictedState } from './restricted';
import type { PolicyRef } from './types';

const POLICY: PolicyRef = { kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' };
/** Policies restrict calls in and out, and no rule lets any caller in or lets it call anything on some port. */
const BOTH_WAYS = { open: false, restrictedBy: { ingress: [POLICY], egress: [POLICY] }, anyCaller: [], anyPeer: [] };

describe('restrictedState', () => {
  // Green says only what the policies do, so a known critical or high vulnerability takes it away.
  it('is restricted when policies restrict both ways with nothing loose, and vulnerable when it has a known vulnerability', () => {
    expect([restrictedState(BOTH_WAYS, false), restrictedState(BOTH_WAYS, true)]).toStrictEqual(['restricted', 'vulnerable']);
  });

  // A workload whose policies cannot be read restricts neither side as far as netatlas knows, so it is never green.
  it('is restricted in part when a side is not restricted or a rule leaves a port to anyone, and open when anyone may call it', () => {
    expect([
      restrictedState({ ...BOTH_WAYS, restrictedBy: { ingress: [POLICY], egress: [] } }, false),
      restrictedState({ ...BOTH_WAYS, anyPeer: [{ side: 'egress', ports: 'UDP 53' }] }, false),
      restrictedState({ ...BOTH_WAYS, anyCaller: [POLICY] }, false),
      restrictedState({ ...BOTH_WAYS, open: true }, false),
      restrictedState({ ...BOTH_WAYS, restrictedBy: { ingress: [], egress: [] } }, false),
    ]).toStrictEqual(['part', 'part', 'part', 'open', 'part']);
  });
});
