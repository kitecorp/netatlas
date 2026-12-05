import { describe, expect, it } from 'vitest';
import { groupStartsOpen } from './panel-groups';

describe('groupStartsOpen', () => {
  // Kubescape saw is the longest group and the one least asked: folded while the map draws none of its lines, open
  // while it does. A choice the person made wins either way; every other group starts open.
  it('starts Kubescape saw folded while its lines are off, keeps a remembered choice, and opens every other group', () => {
    expect([
      groupStartsOpen('kubescape-saw', undefined, false),
      groupStartsOpen('kubescape-saw', undefined, true),
      groupStartsOpen('kubescape-saw', 'open', false),
      groupStartsOpen('findings', undefined, false),
      groupStartsOpen('may-call-it', 'folded', true),
      groupStartsOpen('waypoint', undefined, false),
    ]).toStrictEqual([false, true, true, true, false, true]);
  });

  it('starts Ways in open, and folded when the person folded it', () => {
    expect([groupStartsOpen('ways-in', undefined, false), groupStartsOpen('ways-in', 'folded', true)]).toStrictEqual([true, false]);
  });
});
