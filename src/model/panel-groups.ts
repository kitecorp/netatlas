import type { GroupState, PanelGroupId } from './layout-choices';

/**
 * Whether a group of the workload's panel starts open. A choice the person made, remembered for the group and not for
 * the workload, wins. Otherwise every group starts open but `Kubescape saw`, the longest and the one least asked, which
 * starts open only while the map draws the lines Kubescape saw.
 */
export function groupStartsOpen(id: PanelGroupId, remembered: GroupState | undefined, observedShown: boolean): boolean {
  if (remembered !== undefined) return remembered === 'open';
  return id === 'kubescape-saw' ? observedShown : true;
}
