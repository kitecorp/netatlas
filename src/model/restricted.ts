import type { WorkloadNode } from './graph';
import type { WatchedKind } from './types';

/**
 * How far a workload's policies restrict it: both ways with nothing loose (`restricted`), the same but with a known
 * critical or high vulnerability (`vulnerable`), some of the way (`part`), or not at all for its callers (`open`).
 */
export type RestrictedState = 'restricted' | 'vulnerable' | 'part' | 'open';

/**
 * What the green rests on: the policies of the network's layer, and the Namespaces whose labels their selectors match.
 * Cilium's settings are not among them: where netatlas cannot read them, every side of every workload says it cannot
 * tell, which takes the green away.
 */
const VERDICT_READS: readonly WatchedKind[] = ['namespaces', 'networkpolicies', 'ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies'];

/**
 * Restricted both ways means each side of every one of its pods is in default deny, by a policy that asks for it or by
 * Cilium's mode always, and no rule lets in, or out to, more than its panel can list: no rule with no peers on some port
 * (`anyCaller`, `anyPeer`), no rule whose peers are every address on every port or every pod of every namespace
 * (`allowAll`). Nothing on its sides may rest on a rule or a setting netatlas did not evaluate (`cannotTell`); rules on
 * requests only narrow what a line lets through, so they keep the green. It also needs netatlas to read what the verdict
 * rests on (`unreadable`): unread Namespaces make a selector select fewer namespaces than it does, and unread policies
 * restrict nothing netatlas knows of. Where Cilium enforces nothing the workload is open, so it never gets here. The
 * state says only what the policies do, so a known critical or high vulnerability takes it away from being shown as
 * restricted.
 */
export function restrictedState(
  w: Pick<WorkloadNode, 'open' | 'restrictedBy' | 'anyCaller' | 'anyPeer' | 'allowAll' | 'partlyRestricted' | 'cannotTell' | 'allRestrictedByMode'>,
  vulnerable: boolean,
  unreadable: readonly WatchedKind[] = [],
): RestrictedState {
  if (w.open) return 'open';
  const restricts = (side: 'ingress' | 'egress') => !!w.allRestrictedByMode || w.restrictedBy[side].length > 0;
  const bothWays =
    restricts('ingress') &&
    restricts('egress') &&
    // Mode always restricts each of its pods (the graph sets the mark only where none runs on its node's network), so
    // pods that policies select unalike are restricted alike.
    (!!w.allRestrictedByMode || !w.partlyRestricted) &&
    w.anyCaller.length === 0 &&
    w.anyPeer.length === 0 &&
    !w.allowAll &&
    w.cannotTell.length === 0 &&
    !VERDICT_READS.some((k) => unreadable.includes(k));
  if (!bothWays) return 'part';
  return vulnerable ? 'vulnerable' : 'restricted';
}
