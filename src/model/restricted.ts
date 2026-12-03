import type { WorkloadNode } from './graph';
import type { WatchedKind } from './types';

/**
 * How far a workload's policies restrict it: both ways with nothing loose (`restricted`), the same but with a known
 * critical or high vulnerability (`vulnerable`), some of the way (`part`), or not at all for its callers (`open`).
 */
export type RestrictedState = 'restricted' | 'vulnerable' | 'part' | 'open';

/** What the green rests on: the policies themselves, and the Namespaces whose labels their namespaceSelectors match. */
const VERDICT_READS: readonly WatchedKind[] = ['namespaces', 'networkpolicies'];

/**
 * Restricted both ways means NetworkPolicies restrict the calls in and the calls out of every one of its pods, and no
 * rule lets in, or out to, more than its panel can list: no rule with no peers on some port (`anyCaller`, `anyPeer`), no
 * rule whose peers are every address on every port or every pod of every namespace (`allowAll`). It also needs netatlas
 * to read what the verdict rests on (`unreadable`): unread Namespaces make a namespaceSelector select fewer namespaces
 * than it does, and unread NetworkPolicies restrict nothing netatlas knows of. The state says only what the policies do,
 * so a known critical or high vulnerability takes it away from being shown as restricted.
 */
export function restrictedState(
  w: Pick<WorkloadNode, 'open' | 'restrictedBy' | 'anyCaller' | 'anyPeer' | 'allowAll' | 'partlyRestricted'>,
  vulnerable: boolean,
  unreadable: readonly WatchedKind[] = [],
): RestrictedState {
  if (w.open) return 'open';
  const bothWays =
    w.restrictedBy.ingress.length > 0 &&
    w.restrictedBy.egress.length > 0 &&
    !w.partlyRestricted &&
    w.anyCaller.length === 0 &&
    w.anyPeer.length === 0 &&
    !w.allowAll &&
    !VERDICT_READS.some((k) => unreadable.includes(k));
  if (!bothWays) return 'part';
  return vulnerable ? 'vulnerable' : 'restricted';
}
